# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Extend the pinned Bir-Hakeim district visually between its two Grenelle edges."""
import argparse
from collections import defaultdict
import hashlib
import json
import math
from pathlib import Path
import runpy
import struct
import subprocess
import tomllib
import sys
from types import SimpleNamespace
import zlib

from pack_contact import collision_shapes

WORLD = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(WORLD))
from pilot_scene import VisitFrame, shoreline_controls
from visit_bundle import copy_visit_manifest, encoded, immutable

COOK = runpy.run_path(str(WORLD / "cook-pages.py"))
WATER = "SURF_EAU0000000000144775"
PORT = "TRONROUT0000002341415441"
S6_MANIFEST = "a71b45c200ba6287e36a6c254e7257483d7af8ac3b02f0021fb88309798594b6"
S6_VISUAL = "ef2478d8d2bc91fbc845b8ea27fdd9ab8fa79d5996ca9470d7b8b56d7ee2affa"
SOURCE = "c5c5819ad581a1e8431bdaaf2494a391b9c80e528d298e093e5891955769c237"


def interpolate(line, s):
    for (a, y), (b, z) in zip(line, line[1:]):
        if a <= s <= b:
            return y + (z - y) * (s - a) / (b - a)
    raise ValueError(f"uncovered bank station {s}")


def masonry(scene):
    """Eight staggered courses in one 2.56 metre square, generated at cook time."""
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    rows = bytearray()
    for y in range(256):
        rows.append(0)
        row, dy = divmod(y, 32)
        for x in range(256):
            col, dx = divmod((x + 32 * (row % 2)) % 256, 64)
            shade = (row * 29 + col * 19 + col * row * 7) % 35
            value = 205 + shade + ((x * 7 + y * 23 + x * y) % 9)
            if dx < 2 or dy < 2:
                value = 128
            elif dy == 2:
                value = 252
            elif dy == 31:
                value = 177
            rows.extend((value, value, value))

    header = struct.pack(">IIBBBBB", 256, 256, 8, 2, 0, 0, 0)
    png = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) +
           chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b""))
    images = scene.doc.setdefault("images", [])
    textures = scene.doc.setdefault("textures", [])
    images.append(dict(scene.embed_image(SimpleNamespace(data=png, mime="image/png")),
                       name="Quay courses", extras=dict(source="build_riverbank.py#masonry",
                       license="MIT OR Apache-2.0", sha256=hashlib.sha256(png).hexdigest())))
    textures.append(dict(source=len(images)-1))
    materials = scene.doc["materials"]
    materials.append(dict(name="Grenelle embankment", pbrMetallicRoughness=dict(
        baseColorFactor=[.57, .47, .36, 1], metallicFactor=0, roughnessFactor=.93,
        baseColorTexture=dict(index=len(textures)-1))))
    return len(materials)-1


def broadleaf(scene, placements, leaf_patches=False):
    root = WORLD.parents[1]
    manifest = tomllib.loads((root / "assets/manifest.toml").read_text())
    records = {row["path"]: row for row in manifest["asset"]}
    files = []
    hashes = {}
    for name in ("island_tree_02_1k.gltf", "island_tree_02.bin"):
        relative = "assets/polyhaven/island_tree_02/" + name
        record = records[relative]
        path = root / relative
        if record["licence"] != "CC0-1.0" or hashlib.sha256(path.read_bytes()).hexdigest() != record["sha256"]:
            raise ValueError(f"unverified {name}")
        files.append(path)
        hashes[relative] = record["sha256"]
    script = Path(__file__).with_name("riverbank-tree.mjs")
    args = ["--leaf-patches"] if leaf_patches else []
    source = json.loads(subprocess.check_output(["node", script, *files, *args]))
    pos, normals, colors, indices, comparisons = [], [], [], [], []
    for part in source:
        base = len(pos)
        foliage = part["name"].endswith("_leaves")
        for point, normal in zip(part["points"], part["normals"], strict=True):
            pos.append(point)
            normals.append(normal)
            light = .44 + .45 * point[1]/3.4 + .11 * normal[1]
            rgb = (.18, .31, .073) if foliage else (.165, .114, .064)
            colors.append(tuple(light*c for c in rgb))
        indices.extend(base + i for i in part["indices"])
        if foliage and leaf_patches:
            held = part["held"]
            if (part["method"] != "patches" or len(held) != 4
                    or any(row["patches"] <= row["cluster"] for row in held)
                    or len(part["indices"]) != 13476 * 3):
                raise ValueError("leaf patch coverage or budget regression")
        comparisons.append({key: part[key] for key in ("name", "source", "method", "comparison")})
        if "held" in part:
            comparisons[-1]["held"] = part["held"]
    if len(indices) >= 72000 or len(comparisons) != 3:
        raise ValueError("unexpected tree budget")
    material = len(scene.doc["materials"])
    scene.doc["materials"].append(dict(name="Bank foliage and wood", doubleSided=True,
                                      pbrMetallicRoughness=dict(metallicFactor=0, roughnessFactor=.9)))
    parts = [(material, pos, normals, indices, {"COLOR_0": COOK["Channel"]("VEC3", 5126, colors)})]
    for i, (x, y, z) in enumerate(placements):
        # Keep the trunk foot on the apron. Rotate copies around the vertical.
        angle = (i * 2.4) % math.tau
        size = 1.8 + (i % 3)*.13
        extras = {"illustrative": True}
        if i == 0:
            extras.update(inputs=hashes, reduction=comparisons)
        scene.node("broadleaf", parts, dict(name=f"visual/Grenelle-tree-{i}", extras=extras,
                   translation=[x, y-min(p[1] for p in pos)*size, z], scale=[size]*3,
                   rotation=[0, math.sin(angle/2), 0, math.cos(angle/2)]))


def dress(path, route, frame, detailed, facades, roof_skin, landmark, island, canopy, *, entrance=None, link=False, leaf_patches=False):
    doc, meshes, digest = COOK["source"](path)
    if digest != (S6_VISUAL if entrance else SOURCE) or route["scene_sha256"] != digest:
        raise ValueError("expected the registered Grenelle deck and upper bank")
    scene = COOK["Glb"]([])
    scene.doc = doc
    raw = path.read_bytes()
    scene.bin = bytearray(raw[28 + struct.unpack_from("<I", raw, 12)[0]:])
    nodes = {n["name"]: n for n in doc["nodes"]}
    river = nodes["water/" + WATER]
    level = river["translation"][1]
    bank = meshes[nodes["visual/Grenelle-bank"]["mesh"]][0].positions
    ex, ez = route["bridge_end_xz"]
    u, v = route["bridge_direction_xz"]
    if abs(math.hypot(u, v) - 1) > 1e-8:
        raise ValueError("invalid bridge axis")

    def local(x, z):
        x, z = x - ex, z - ez
        return x * v - z * u, x * u + z * v

    def world(s, t, y):
        return ex + s * v + t * u, y, ez - s * u + t * v

    features = json.loads((WORLD / "visit/reference/block.geojson").read_bytes())["features"]
    ring = next(f for f in features if f["id"] == WATER)["geometry"]["coordinates"][0][0]
    shore = [local(*frame.geographic_to_scene(*p[:2])) for p in ring[19:9:-1]]
    upper = [(local(x, z)[0], y) for x, y, z in bank[1::2]]
    axis = next(f for f in features if f["id"] == PORT)["geometry"]["coordinates"]
    road = [local(*frame.geographic_to_scene(*p[:2])) for p in reversed(axis)]
    for line in (shore, upper, road):
        if any(a[0] >= b[0] for a, b in zip(line, line[1:])):
            raise ValueError("folded bank profile")
    stations = sorted(set(range(-80, 81, 4)) | {s for s, _ in shore + upper + road if -80 < s < 80} | {-14, 14})
    materials = {m.get("name"): i for i, m in enumerate(doc["materials"])}
    materials["quay"] = masonry(scene)
    batches = defaultdict(lambda: ([], [], []))

    def quad(material, a, b, c, d):
        pos, normal, indices = batches[materials[material]]
        x, y, z = (j - i for i, j in zip(a, b))
        l, m, n = (j - i for i, j in zip(a, d))
        axis = y*n-z*m, z*l-x*n, x*m-y*l
        length = math.hypot(*axis)
        if length < 1e-7:
            raise ValueError("degenerate bank face")
        base = len(pos)
        pos.extend((a, b, c, d))
        normal.extend([tuple(i / length for i in axis)] * 4)
        indices.extend(base + i for i in (0, 1, 2, 0, 2, 3))

    # Height and width assumptions are purely scenic. Keep the abutment
    # beneath the deck and leave its entire 24.7 m approach clear.
    def profile(s):
        t = interpolate(shore, s)
        y = interpolate(upper, s)
        if t >= -6 or y <= level + 2:
            raise ValueError("insufficient space between bank edges")
        return [world(s, *pair) for pair in [
            (t, level-.18), (t, level+1.12), (t, level+1.28),
            (t+.55, level+1.28), (t+.55, level+1.18), (t+3.8, level+1.18),
            (-.85, level+1.18), (-.85, level+1.62), (-.3, level+1.62),
            (-.3, y-.34), (-.3, y), (-.3, y+.74), (-.3, y+.90),
            (.12, y+.90), (.12, y-.03)
        ]]

    # Track paint phase in metres along the polyline, including at bends.
    chain = [0.]
    for start, end in zip(road, road[1:]):
        chain.append(chain[-1] + math.dist(start, end))
    distances = [(s, d) for (s, _), d in zip(road, chain)]
    inverse = [(d, s) for s, d in distances]
    breaks = [interpolate(inverse, d) for k in range(math.ceil(chain[-1]/8))
              for d in (8*k, 8*k+3) if 0 < d < chain[-1]]

    def street(s):
        t = interpolate(road, s)
        if not interpolate(shore, s) + 3.8 < t - 3 < t + 3 < -.85:
            raise ValueError("Port de Suffren does not fit the lower apron")
        return [world(s, t + offset, level + (1.18 if i in (0, 9) else 1.06))
                for i, offset in enumerate((-3, -3, -2.80, -2.65, -.075, .075, 2.65, 2.80, 3, 3))]

    finishes = ["quay", "limestone", "limestone", "quay", "path", "ground", "quay",
                "limestone", "quay", "limestone", "quay", "limestone", "limestone", "quay"]
    for left, right in zip(stations, stations[1:]):
        a, b = profile(left), profile(right)
        raised = right <= -14 or left >= 14
        for i, material in enumerate(finishes[:14 if raised else 10]):
            if i == 5 and left >= road[0][0]:
                cuts = [left, *(s for s in breaks if left < s < right), right]
                for start, end in zip(cuts, cuts[1:]):
                    lo, hi = street(start), street(end)
                    centre = "mark" if interpolate(distances, (start+end)/2) % 8 < 3 else "tarmac"
                    bands = ("limestone", "tarmac", "mark", "tarmac", centre,
                             "tarmac", "mark", "tarmac", "limestone")
                    for j, finish in enumerate(bands):
                        quad(finish, lo[j], lo[j+1], hi[j+1], hi[j])
                    if start == road[0][0]:
                        quad("limestone", lo[0], lo[1], lo[-2], lo[-1])
                quad("path", a[i], street(left)[0], street(right)[0], b[i])
                quad("ground", street(left)[-1], a[i+1], b[i+1], street(right)[-1])
            else:
                quad(material, a[i], a[i+1], b[i+1], b[i])
        if left == 14 or right == -14:
            edge = a if left == 14 else b
            corners = [edge[i] for i in (10, 12, 13, 14)]
            quad("limestone", *(reversed(corners) if left == 14 else corners))
    kit, shapes, sha = COOK["source"](WORLD / "fixtures/bir-hakeim.glb")
    if route["fixture_sha256"] != sha:
        raise ValueError("unexpected tree kit")
    assets = {m["name"]: shapes[i][0] for i, m in enumerate(kit["meshes"])}
    placements = []
    for number, station in enumerate(range(20, 76, 10)):
        offset = interpolate(road, station) + 13
        if offset + 4 >= -.85:
            raise ValueError("planting reaches the retaining wall")
        x, y, z = world(station, offset, level+1.18)
        if detailed:
            placements.append((x, y, z))
            continue
        crown = ("leaf", "lightleaf")[number % 2]
        for name, finish, height, scale in [
            ("trunk", "trunk", 2.5, (.52, 5, .55)),
            (crown+"-crown", crown, 6.5, (5+number%3, 6, 5.4)),
        ]:
            part = assets[name]
            pts, normals, ix = batches[materials[finish]]
            base = len(pts)
            for point, normal in zip(part.positions, part.normals, strict=True):
                pts.append(tuple(a+b*k for a, b, k in zip((x, y+height, z), point, scale)))
                inv = [n/k for n, k in zip(normal, scale)]
                length = math.hypot(*inv)
                normals.append(tuple(n/length for n in inv))
            ix.extend(base+i for i in part.indices)
    parts = []
    for mat, data in sorted(batches.items()):
        pos, normal, indices = data
        channels = {}
        if mat == materials["quay"]:
            uv = [(local(x, z)[0] / 2.56, (level - y) / 2.56) for x, y, z in pos]
            channels["TEXCOORD_0"] = COOK["Channel"]("VEC2", 5126, uv)
        # Occlusion at the foot of the wall and staining near the waterline.
        colors = []
        for x, y, z in pos:
            _, t = local(x, z)
            light = .51 if y <= level else .65 if t > -1 and y < level + 1.65 else 1.
            colors.append((light, light, light))
        channels["COLOR_0"] = COOK["Channel"]("VEC3", 5126, colors)
        parts.append((mat, pos, normal, indices, channels))
    name = "visual/Grenelle-riverbank"
    scene.node(name, parts, dict(name=name, extras=dict(
        sourceId=WATER, roadAxis=PORT, roadTransverseWidthM=6,
        markings="illustrative edge lines and 3 m centre strokes with 5 m gaps", treeKit="island_tree_02" if detailed else sha,
        planting="six illustrative trees, transverse stations 20 to 70 m every 10 m",
        outerRing=[19, 10], stationRangeM=[-80, 80],
        role="visual only, illustrative quay levels and parapet", sourceScene=digest)))
    if detailed:
        broadleaf(scene, placements, leaf_patches)
    if facades or roof_skin:
        from riverfront import frontages
        frontages(scene, meshes, COOK["Channel"], exclude=entrance)
    if roof_skin:
        from river_roofs import roofs
        roofs(scene, meshes, COOK["Channel"])
    if landmark:
        from eiffel import build as add_tower
        add_tower(scene, COOK["Channel"], frame, ring, local, world, interpolate(shore, 80))
    if island:
        from cygnes import build as add_island
        add_island(scene, meshes, COOK["Channel"], frame, ring, features, local, world, level,
                   interpolate(shore, -80), canopy, grade=bool(entrance), link=link)
    if entrance:
        from passy_blocks import junction
        approach = None
        if link:
            road = meshes[nodes["collider/road"]["mesh"]]
            end = min(local(x,z)[1] for part in road for x,_,z in part.positions)
            approach = (world, end)
        junction(scene, frame, approach=approach)
    return scene.bytes()


def build(source, output, detailed=False, facades=False, roof_skin=False, landmark=False, island=False, canopy=False, *, s6=False, link=False, leaf_patches=False):
    detailed = detailed or leaf_patches
    s6 = s6 or link
    if s6 and hashlib.sha256(source.read_bytes()).hexdigest() != S6_MANIFEST:
        raise ValueError("expected the pinned dressed S6 courtyard")
    manifest = copy_visit_manifest(source, output)
    files = manifest["files"]
    frame = VisitFrame(manifest["frame"])
    shoreline_controls(source, manifest, frame)
    allowed = {"visual", "contact", "route", "door", "walkHeader", "walkHeights", "districtWalkers",
               "roadVehicle", "bollard", "bollardModel"}
    entrance = None
    if s6:
        allowed.add("courtyard")
        entrance = json.loads((output / files["courtyard"]["path"]).read_bytes())["building"]
        detailed = facades = roof_skin = landmark = island = canopy = True
    if any(k not in allowed and not k.startswith("district/") for k in files):
        raise ValueError("unexpected visit binding, check scene dependencies")
    route, contact = [json.loads((output / files[k]["path"]).read_bytes()) for k in ("route", "contact")]
    blob = dress(output / files["visual"]["path"], route, frame, detailed or canopy, facades, roof_skin, landmark, island or canopy, canopy,
                 entrance=entrance, link=link, leaf_patches=leaf_patches)
    visual = immutable(output, "objects", ".glb", blob)
    shapes, digest = collision_shapes(output / visual["path"])
    if contact["scene_sha256"] != (S6_VISUAL if s6 else SOURCE) or shapes != contact["shapes"] or digest != visual["sha256"]:
        raise ValueError("visual addition changed the registered collision scene")
    if "bollard" in files:
        bollard = json.loads((output / files["bollard"]["path"]).read_bytes())
        if bollard["contact_sha256"] != files["contact"]["sha256"]:
            raise ValueError("unbound source bollard")

    files["visual"] = visual
    for key, data in (("route", route), ("contact", contact)):
        data["scene_sha256"] = digest
        files[key] = immutable(output, "objects", ".json", encoded(data))
    if "bollard" in files:
        bollard["contact_sha256"] = files["contact"]["sha256"]
        files["bollard"] = immutable(output, "objects", ".json", encoded(bollard))
    return output / immutable(output, "manifests", ".json", encoded(manifest))["path"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--broadleaf", action="store_true", help="use the installed CC0 Island Tree 02")
    parser.add_argument("--frontages", action="store_true", help="add illustrative building relief")
    parser.add_argument("--roofs", action="store_true", help="include frontages and illustrative zinc roofs")
    parser.add_argument("--eiffel", action="store_true", help="include the distant tower and upstream terrain")
    parser.add_argument("--canopy", action="store_true", help="use bank broadleaves for the first four Cygnes pairs (implies --cygnes --broadleaf)")
    parser.add_argument("--cygnes", action="store_true", help="add the archived island reach and banks")
    parser.add_argument("--s6-link", action="store_true", help="include the visual bridge approach in S6")
    parser.add_argument("--s6", action="store_true", help="dress both banks of the pinned playable courtyard circuit")
    parser.add_argument("--leaf-patches", action="store_true", help="use area-stratified broadleaf patches")
    args = parser.parse_args()
    print(build(args.source, args.output, args.broadleaf, args.frontages, args.roofs, args.eiffel, args.cygnes, args.canopy, s6=args.s6, link=args.s6_link, leaf_patches=args.leaf_patches))
