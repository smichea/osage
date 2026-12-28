# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Cook and selectively read distant building silhouettes from a pinned visit."""
import argparse
from collections import defaultdict
from hashlib import sha256
import json
import math
from pathlib import Path
import runpy
import struct
import zlib

from city_index import EDGE, SIDE, ORIGIN, encode
import paging_affine
from pilot_scene import VisitFrame, read_manifest

FORMAT = "osage.paris.skyline/1"
WIDTH = EDGE * SIDE


def extent(points):
    x, y, z = zip(*points)
    return [min(x), min(y), min(z), max(x), max(y), max(z)]


def union(boxes):
    return extent(p for b in boxes for p in (b[:3], b[3:]))


def normal(vertices, face):
    a, b, c = (vertices[i] for i in face)
    x, y, z = (u-v for u, v in zip(b, a))
    i, j, k = (u-v for u, v in zip(c, a))
    return y*k-z*j, z*i-x*k, x*j-y*i


def pack(name, triangles):
    if not triangles or len(triangles) % 3 or not all(math.isfinite(v) for p in triangles for v in p):
        raise ValueError("invalid building geometry")
    vertices = list(dict.fromkeys(triangles))
    indices = {v: i for i, v in enumerate(vertices)}
    order = [indices[v] for v in triangles]
    faces = [order[i:i+3] for i in range(0, len(order), 3)]
    normals = [normal(vertices, f) for f in faces]
    for scale in (100, 1000, 10000, 100000, 1000000):
        points = [tuple(round(x*scale) for x in v) for v in vertices]
        if len(set(points)) != len(points):
            continue
        if any(sum(a*b for a, b in zip(n, normal(points, face))) <= 0
               for n, face in zip(normals, faces) if any(n)):
            continue
        decoded = [tuple(q/scale for q in p) for p in points]
        error = max(abs(a-b) for v, p in zip(vertices, decoded) for a, b in zip(v, p))
        return [name, scale, points, order], union([extent(vertices), extent(decoded)]), error
    raise ValueError(f"{name} cannot preserve skyline topology")


def publish(buildings, source, out, *, cells=False):
    return SkylineCook(out, cells=cells)._publish(buildings, source, retain=False)


def _snapshot(triangles):
    # VisitFrame projects to binary64 triples. Preserve signed zero and
    # keep integer fixtures exact even outside the binary64 integer range.
    if all(len(p) == 3 and all(type(v) is float for v in p) for p in triangles):
        return b"d"+struct.pack(f"<{3*len(triangles)}d", *(v for p in triangles for v in p))
    return b"j"+encode(triangles)


class SkylineCook:
    """Retain the previous successful cook for successive complete scene snapshots."""

    def __init__(self, out, *, cells=False):
        self._cells = cells
        self.out = out
        self._packed = {}
        self._pages = {}

    def _store(self, data, suffix):
        path = self.out / (sha256(data).hexdigest()+suffix)
        if not path.exists() or path.read_bytes() != data:
            path.write_bytes(data)
        return path

    def publish(self, buildings, source):
        return self._publish(buildings, source, retain=True)

    def _publish(self, buildings, source, retain):
        groups = defaultdict(list)
        maximum = 0
        packed = {}
        changed = set()
        for name, triangles in sorted(buildings.items()):
            # A caller may edit a list in place. Keep immutable input bytes.
            snapshot = _snapshot(triangles) if retain else None
            prior = self._packed.get(name)
            if prior is None or prior[0] != snapshot:
                prior = snapshot, pack(name, triangles)
                changed.add(name)
            packed[name] = prior
            _, box, error = prior[1]
            maximum = max(maximum, error)
            owner = tuple(math.floor((box[i]+box[i+3]) / (2*WIDTH)) for i in (0, 2))
            cell = tuple(math.floor((box[i]+box[i+3]) / (2*EDGE)) for i in (0, 2)) if self._cells else None
            groups[owner, cell].append(name)
        if not groups:
            raise ValueError("no building meshes")
        self.out.mkdir(parents=True, exist_ok=True)
        pages = []
        current = {}
        for (owner, cell), names in sorted(groups.items()):
            old = self._pages.get((owner, cell))
            if old is not None and names == old[0] and changed.isdisjoint(names):
                _, data, bounds = old
            else:
                rows, boxes, _ = zip(*(packed[name][1] for name in names))
                data = zlib.compress(encode(rows), 9)
                bounds = union(boxes)
            current[owner, cell] = names, data, bounds
            path = self._store(data, ".z")
            pages.append(dict(owner=owner, bounds=bounds, buildings=len(names),
                              sha256=path.stem, bytes=len(data)))
            if cell is not None:
                pages[-1]["cell"] = cell
        root = encode(dict(format=FORMAT, source=source, origin_en_m=ORIGIN, page_m=WIDTH,
                           horizontal="EPSG:2154", vertical="NGF-IGN69", axes=["east","up","south"],
                           bounds=union(p["bounds"] for p in pages), pages=pages))
        path = self._store(root, ".json")
        if retain:
            self._packed, self._pages = packed, current
        return path, maximum


class Skyline:
    def __init__(self, path):
        self.base = path.parent
        self.header = h = read_manifest(path)
        if (h["format"], h["origin_en_m"], h["page_m"], h["horizontal"], h["vertical"], h["axes"]) != (
                FORMAT, list(ORIGIN), WIDTH, "EPSG:2154", "NGF-IGN69", ["east","up","south"]):
            raise ValueError("incompatible skyline frame")
        if h["bounds"] != union(p["bounds"] for p in h["pages"]):
            raise ValueError("invalid skyline bounds")

    def read(self, window=None):
        """Return whole pages intersecting a closed XZ window in local metres."""
        return {name: mesh for _, name, mesh in self.meshes(window)}

    def meshes(self, window=None):
        """Yield the verified page, building identity and decoded mesh together."""
        seen = set()
        for page in self.header["pages"]:
            x, _, z, end_x, _, end_z = page["bounds"]
            if window is not None and (x > window[2] or z > window[3]
                                       or end_x < window[0] or end_z < window[1]):
                continue
            key = page["sha256"]
            if len(key) != 64 or any(c not in "0123456789abcdef" for c in key):
                raise ValueError("invalid skyline page key")
            data = (self.base / (key + ".z")).read_bytes()
            if len(data) != page["bytes"] or sha256(data).hexdigest() != key:
                raise ValueError("skyline digest mismatch")
            rows = json.loads(zlib.decompress(data))
            if len(rows) != page["buildings"]:
                raise ValueError("skyline count mismatch")
            for name, scale, points, indices in rows:
                if (name in seen or not indices or len(indices) % 3
                        or any(i < 0 or i >= len(points) for i in indices)):
                    raise ValueError("invalid skyline mesh")
                seen.add(name)
                yield page, name, ([tuple(v/scale for v in p) for p in points], indices)


def visit_geometry(path, *, with_textures=False):
    manifest = read_manifest(path)
    frame = VisitFrame(manifest["frame"])
    if manifest["frame"]["vertical"] != "NGF-IGN69":
        raise ValueError("unknown elevation datum")
    base = manifest["frame"]["origin_height_m"]
    visual = manifest["files"]["visual"]
    key = visual["sha256"]
    if len(key) != 64 or any(c not in "0123456789abcdef" for c in key) or visual["path"] != f"objects/{key}.glb":
        raise ValueError("invalid visual path")
    glb = path.parent.parent / visual["path"]
    source = runpy.run_path(str(Path(__file__).with_name("cook-pages.py")))["source"]
    doc, meshes, digest, *textures = source(glb, with_textures=with_textures)
    if digest != key or visual["bytes"] != glb.stat().st_size:
        raise ValueError("visual differs from manifest")
    return (frame, base, doc, meshes, *textures)


def extract(path):
    frame, base, doc, meshes = visit_geometry(path)
    buildings, streams, geometry = {}, bytearray(), bytearray()
    placements = paging_affine.world_placements(doc)
    seen = set()
    for i, (_, matrix) in placements.items():
        node = doc["nodes"][i]
        meta = node.get("extras", {})
        if meta.get("layer") != "batiment":
            continue
        name = meta["sourceId"]
        if not name or name in buildings:
            raise ValueError("missing or duplicate building ID")
        triangles = buildings[name] = []
        mesh = node["mesh"]
        for part, primitive in zip(meshes[mesh], doc["meshes"][mesh]["primitives"], strict=True):
            vertices = []
            for v in part.positions:
                x, y, z = paging_affine.apply(matrix, v)
                e, n = frame.scene_to_en(x, z)
                vertices.append((e-ORIGIN[0], base+y, ORIGIN[1]-n))
            triangles.extend(vertices[j] for j in part.indices)
            for attr, values in (("POSITION", part.positions), ("NORMAL", part.normals), (None, part.indices)):
                if not values:
                    continue
                accessor = primitive["attributes"][attr] if attr else primitive["indices"]
                if accessor in seen:
                    continue
                seen.add(accessor)
                kind = doc["accessors"][accessor]["componentType"]
                fmt = {5121:"B",5123:"H",5125:"I",5126:"f"}[kind]
                raw = [v for p in values for v in p] if attr else values
                packed = struct.pack(f"<{len(raw)}{fmt}", *raw)
                streams.extend(packed)
                if attr != "NORMAL":
                    geometry.extend(packed)
    return buildings, streams, geometry, len(placements) - len(buildings)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--cells", action="store_true", help="Split editable skyline pages by 81 m centre cell")
    args = parser.parse_args()
    buildings, streams, geometry, excluded = extract(args.manifest)
    path, error = publish(buildings, args.manifest.stem, args.out, cells=args.cells)
    directory = Skyline(path)
    restored = directory.read()
    if restored.keys() != buildings.keys():
        raise ValueError("building inventory mismatch")
    for name, expected in buildings.items():
        points, order = restored[name]
        for vertex, i in zip(expected, order, strict=True):
            if any(abs(a-b) > 0.005000001 for a, b in zip(vertex, points[i])):
                raise ValueError("skyline position mismatch")
    print(json.dumps(dict(manifest=str(path), buildings=len(buildings), excluded_nodes=excluded,
                          triangles=sum(len(t)//3 for t in buildings.values()), max_axis_error_m=error,
                          pages=len(directory.header["pages"]), directory_bytes=path.stat().st_size,
                          page_bytes=sum(p["bytes"] for p in directory.header["pages"]),
                          geometry_deflated=len(zlib.compress(geometry,9)),
                          source_bytes=len(streams), source_deflated=len(zlib.compress(streams,9)))))


if __name__ == "__main__":
    main()
