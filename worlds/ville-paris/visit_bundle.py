# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Make a content-addressed bundle and server walk grid for the Grenelle ground route."""

import argparse
import hashlib
import json
import math
import marshal
import os
import struct
import sys
from pathlib import Path
from platform import machine
from tempfile import NamedTemporaryFile


# Fingerprint the loaded module, including its helpers. A change of checkout path or
# Python build can conservatively miss the cache. No later read of the script can
# accidentally associate running old code with a newly replaced file.
RECIPE = hashlib.sha256(marshal.dumps(sys._getframe().f_code)).hexdigest()


def encoded(value):
    return json.dumps(value, separators=(",", ":"), sort_keys=True, allow_nan=False).encode()


def walk_grid(route, contact, full_support=False):
    """Sample the upper skin of the road and quay colliders on a route-aligned grid."""
    cell = 0.25
    nodes = route["route"]
    points = [node["xz"] for node in nodes]
    names = {"collider/" + name for name in route["support_ids"]}
    extent = points
    if full_support:
        extent = points.copy()
        for shape in contact["shapes"]:
            if shape["name"] in names:
                coords = iter(shape["positions"])
                extent.extend((x, z) for x, _, z in zip(coords, coords, coords, strict=True))
    margin = route["width_m"] / 2 + cell
    origin = [math.floor((min(p[i] for p in extent) - margin) / cell) * cell for i in (0, 1)]
    columns, rows = [math.ceil((max(p[i] for p in extent) + margin - origin[i]) / cell) for i in (0, 1)]
    heights = [float("nan")] * (columns * rows)
    found = set()
    for shape in contact["shapes"]:
        if shape["name"] not in names:
            continue
        found.add(shape["name"])
        positions = list(zip(*[iter(shape["positions"])] * 3, strict=True))
        for ia, ib, ic in zip(*[iter(shape["indices"])] * 3, strict=True):
            (ax, ay, az), (bx, by, bz), (cx, cy, cz) = (positions[i] for i in (ia, ib, ic))
            det = (bx - ax) * (cz - az) - (bz - az) * (cx - ax)
            if abs(det) < 1e-10:
                continue
            left = max(0, math.floor((min(ax, bx, cx) - origin[0]) / cell))
            right = min(columns, math.ceil((max(ax, bx, cx) - origin[0]) / cell))
            top = max(0, math.floor((min(az, bz, cz) - origin[1]) / cell))
            bottom = min(rows, math.ceil((max(az, bz, cz) - origin[1]) / cell))
            for row in range(top, bottom):
                dz = origin[1] + (row + 0.5) * cell - az
                for col in range(left, right):
                    dx = origin[0] + (col + 0.5) * cell - ax
                    u = (dx * (cz - az) - dz * (cx - ax)) / det
                    v = ((bx - ax) * dz - (bz - az) * dx) / det
                    if min(u, v, 1 - u - v) < -1e-9:
                        continue
                    index = row * columns + col
                    height = ay + u * (by - ay) + v * (cy - ay)
                    if math.isnan(heights[index]) or height > heights[index]:
                        heights[index] = height
    if found != names:
        raise ValueError(f"Missing supports {names - found}")
    x, z = points[0]
    start = heights[int((z - origin[1]) / cell) * columns + int((x - origin[0]) / cell)]
    if not math.isfinite(start):
        raise ValueError("Route start has no ground cell")
    # Place the authored prop beside the last stop on a sampled support cell.
    x, z = points[-1]
    px, pz = points[-2]
    length = math.hypot(x - px, z - pz)
    if length == 0:
        raise ValueError("The last approach must have a direction")
    near_x, near_z = x - (z - pz) / length, z + (x - px) / length
    candidates = []
    for index, height in enumerate(heights):
        if not math.isfinite(height):
            continue
        hx = origin[0] + (index % columns + 0.5) * cell
        hz = origin[1] + (index // columns + 0.5) * cell
        distance = math.hypot(hx - x, hz - z)
        if 0.5 <= distance <= 2:
            candidates.append((math.hypot(hx - near_x, hz - near_z), hx, height, hz))
    if not candidates:
        raise ValueError("No supported door position within two metres of the last stop")
    _, hx, hy, hz = min(candidates)
    x, z = points[0]
    header = dict(cell=cell, columns=columns, rows=rows, origin=origin, start=[x, start, z], patrols=[])
    return encoded(header), struct.pack(f"<{len(heights)}f", *heights), [hx, hy, hz]


def atomic_write(dest, data):
    dest.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=dest.parent, delete=False) as tmp:
        try:
            tmp.write(data)
            tmp.close()
            os.replace(tmp.name, dest)
        finally:
            Path(tmp.name).unlink(missing_ok=True)


def verified_size(path, digest, size=None):
    try:
        with path.open("rb") as existing:
            actual = os.fstat(existing.fileno()).st_size
            if (size is None or size == actual) and hashlib.file_digest(existing, "sha256").hexdigest() == digest:
                return actual
    except FileNotFoundError:
        pass
    return None


def immutable(root, folder, suffix, data):
    digest = hashlib.sha256(data).hexdigest()
    rel = f"{folder}/{digest}{suffix}"
    if verified_size(root / rel, digest, len(data)) is None:
        atomic_write(root / rel, data)
    return dict(path=rel, sha256=digest, bytes=len(data))


def valid_digest(value):
    return isinstance(value, str) and len(value) == 64 and all(c in "0123456789abcdef" for c in value)


def copy_visit_manifest(source, output):
    """Verify and copy the existing Grenelle roles before publishing an extension."""
    data = source.read_bytes()
    if hashlib.sha256(data).hexdigest() != source.stem:
        raise ValueError("source manifest digest differs")
    manifest = json.loads(data)
    if manifest["version"] != 1 or manifest["scene"] != "grenelle-ground":
        raise ValueError("expected Grenelle visit")
    files = manifest["files"]
    for role, record in files.items():
        path = Path(record["path"])
        if not valid_digest(record["sha256"]) or path.parent != Path("objects") or path.stem != record["sha256"]:
            raise ValueError(f"invalid immutable path for {role}")
        blob = (source.parent.parent / path).read_bytes()
        if len(blob) != record["bytes"] or hashlib.sha256(blob).hexdigest() != record["sha256"]:
            raise ValueError(f"divergent source object for {role}")
        if immutable(output, "objects", path.suffix, blob) != record:
            raise ValueError(f"noncanonical source record for {role}")
    return manifest


def read_record(index, key):
    try:
        envelope = json.loads(index.read_bytes())
        record = envelope["grid"]
        if record["key"] == key and hashlib.sha256(encoded(record)).hexdigest() == envelope["sha256"]:
            return record
    except (OSError, ValueError, KeyError, TypeError, OverflowError):
        pass
    return {}


def write_record(index, record):
    try:
        atomic_write(index, encoded({"grid": record, "sha256": hashlib.sha256(encoded(record)).hexdigest()}))
    except OSError:
        # Publishing still works when only the public store is writable.
        pass


def load_grid(root, key, output):
    record = read_record(root / f"{key}.json", key)
    try:
        hinge = record["hinge"]
        if len(hinge) != 3 or not all(math.isfinite(v) for v in hinge):
            return None
        files = {}
        for role, suffix in (("walkHeader", ".json"), ("walkHeights", ".bin")):
            digest = record[role]
            if not valid_digest(digest):
                return None
            path = f"objects/{digest}{suffix}"
            size = verified_size(output / path, digest)
            if size is None:
                return None
            files[role] = dict(path=path, sha256=digest, bytes=size)
        return files, hinge
    except (OSError, ValueError, KeyError, TypeError, OverflowError):
        # The private index is optional. Rebuild from the verified source if it is unusable.
        return None


def grid_files(output, files, route, contact_bytes, full_support=False):
    store = output.resolve()
    cache = store.parent / f".{store.name}-walk-cache"
    recipe = [RECIPE, sys.version, sys.platform, machine(), full_support]
    source_hashes = [files[role]["sha256"] for role in ("visual", "route", "contact")]
    source_key = hashlib.sha256(encoded([recipe, source_hashes])).hexdigest()
    source_index = cache / "sources" / f"{source_key}.json"
    known = read_record(source_index, source_key).get("ground")
    if valid_digest(known):
        hit = load_grid(cache, known, output)
        if hit is not None:
            return hit
    contact = json.loads(contact_bytes)
    if contact["scene_sha256"] != files["visual"]["sha256"]:
        raise ValueError("Route, contact and visual revisions differ")
    # Hash and rasterize the same inputs. A change to a roof can publish a new
    # scene, route and contact export while leaving the ground profiles intact.
    supports = sorted(set(route["support_ids"]))
    names = {"collider/" + name for name in supports}
    ground = {"shapes": [{k: shape[k] for k in ("name", "positions", "indices")}
                         for shape in contact["shapes"] if shape["name"] in names]}
    path = {"width_m": route["width_m"], "support_ids": supports,
            "route": [{"xz": node["xz"]} for node in route["route"]]}
    key = hashlib.sha256(encoded([recipe, path, ground])).hexdigest()
    hit = load_grid(cache, key, output)
    if hit is None:
        header, heights, hinge = walk_grid(path, ground, full_support=full_support)
        result = {"walkHeader": immutable(output, "objects", ".json", header),
                  "walkHeights": immutable(output, "objects", ".bin", heights)}
        record = {"key": key, "hinge": hinge, **{role: entry["sha256"] for role, entry in result.items()}}
        write_record(cache / f"{key}.json", record)
        hit = result, hinge
    write_record(source_index, {"key": source_key, "ground": key})
    return hit


def pack_heights(data):
    """First-occurrence dictionary of exact little-endian 64-cell blocks."""
    if not data or len(data) % 4:
        raise ValueError("expected complete f32 height samples")
    table = bytearray()
    blocks = {}
    for offset in range(0, len(data), 256):
        block = data[offset:offset+256].ljust(256, b"\0")
        index = blocks.setdefault(block, len(blocks))
        if index > 65535:
            return None
        table.extend(struct.pack("<H", index))
    if len(table) + 256*len(blocks) >= len(data):
        return None
    return bytes(table) + b"".join(blocks)


def preserve_deck_grid(reference, stitched):
    """Keep the original samples only for a rounding-equivalent deck."""
    for (x,), (y,) in zip(struct.iter_unpack("<f", reference), struct.iter_unpack("<f", stitched), strict=True):
        if math.isnan(x) and math.isnan(y):
            continue
        if not (math.isfinite(x) and math.isfinite(y) and abs(x-y) <= 2**-23):
            raise ValueError("deck stitching changes walk support")
    return reference


def expand_grid(output, files, route, *, compact=False, fill_holes=False, grid_faces=(), original_deck=None):
    """Expand over all supports and retain the original patrols and samples."""
    header = json.loads((output / files["walkHeader"]["path"]).read_bytes())
    before = (output / files["walkHeights"]["path"]).read_bytes()
    contact = (output / files["contact"]["path"]).read_bytes()
    if (grid_faces or original_deck is not None) and not compact:
        raise ValueError("grid-only faces require a compact cook")
    if compact:
        if "height_encoding" in header:
            raise ValueError("expected a dense source grid")
        # Keep the expanded dense intermediate out of the published store.
        scene = json.loads(contact)
        scene["shapes"].extend(grid_faces)
        header_bytes, after, _ = walk_grid(route, scene, full_support=True)
        if original_deck is not None:
            deck, = [s for s in scene["shapes"] if s["name"] == "collider/road"]
            if original_deck["name"] != deck["name"]:
                raise ValueError("unexpected deck support")
            scene["shapes"][scene["shapes"].index(deck)] = original_deck
            frame, reference, _ = walk_grid(route, scene, full_support=True)
            if frame != header_bytes:
                raise ValueError("deck stitching changes the grid frame")
            after = preserve_deck_grid(reference, after)
        wide = json.loads(header_bytes)
    else:
        expanded, _ = grid_files(output, files, route, contact, full_support=True)
        wide = json.loads((output / expanded["walkHeader"]["path"]).read_bytes())
        after = (output / expanded["walkHeights"]["path"]).read_bytes()

    # Existing heights are immutable. By default this also includes holes.
    cell = wide["cell"]
    offsets = [
        (a - b) / cell for a, b in zip(header["origin"], wide["origin"], strict=True)
    ]
    if (
        header["cell"] != cell
        or len(offsets) != 2
        or not all(v.is_integer() and v >= 0 for v in offsets)
    ):
        raise ValueError("source walk grid is not aligned to the expanded grid")
    x, z = map(int, offsets)
    cols, rows = header["columns"], header["rows"]
    if (
        x + cols > wide["columns"]
        or z + rows > wide["rows"]
        or len(before) != 4 * cols * rows
        or len(after) != 4 * wide["columns"] * wide["rows"]
    ):
        raise ValueError("source walk grid does not fit on the expanded supports")
    for row in range(rows):
        start = 4 * ((z + row) * wide["columns"] + x)
        old = before[4 * row * cols : 4 * (row + 1) * cols]
        new = after[start : start + 4 * cols]
        if old == new:
            continue
        if fill_holes and all(
            old[i:i+4] == new[i:i+4] or (
                math.isnan(struct.unpack_from("<f", old, i)[0])
                and math.isfinite(struct.unpack_from("<f", new, i)[0])
            ) for i in range(0, len(old), 4)
        ):
            continue
        raise ValueError(f"expansion changes source walk heights at row {row}")

    # Keep spawn, authored patrols and any other header metadata from this visit.
    header.update({key: wide[key] for key in ("origin", "columns", "rows")})
    if compact:
        packed = pack_heights(after)
        if packed is not None:
            header["height_encoding"] = "blocks64-v1"
        files["walkHeights"] = immutable(output, "objects", ".bin", packed or after)
    else:
        files["walkHeights"] = expanded["walkHeights"]
    files["walkHeader"] = immutable(output, "objects", ".json", encoded(header))


def build(route_dir, output, full_support=False, descent_replay=None):
    files = {}
    inputs = {}
    for role, file in (("visual", "route.glb"), ("route", "route-path.json"), ("contact", "contact.json")):
        data = (route_dir / file).read_bytes()
        files[role] = immutable(output, "objects", Path(file).suffix, data)
        if role != "visual":
            inputs[role] = data
    route = json.loads(inputs["route"])
    if route["scene_sha256"] != files["visual"]["sha256"]:
        raise ValueError("Route, contact and visual revisions differ")
    door = Path(__file__).with_name("visit") / "door.json"
    spec = json.loads(door.read_bytes())
    grid, hinge = grid_files(output, files, route, inputs["contact"], full_support)
    files.update(grid)
    for key in ("eye", "target"):
        spec[key] = [at - old + new for at, old, new in zip(spec[key], spec["hinge"], hinge, strict=True)]
    spec["hinge"] = hinge
    spec["placement"] = "Authored doorway beside the last route station, on the sampled road or quay."
    files["door"] = immutable(output, "objects", ".json", encoded(spec))
    if descent_replay is not None:
        payload = descent_replay.read_bytes()
        replay = json.loads(payload)
        if not isinstance(replay, dict) or replay.get("version") != 1 or not replay.get("routes"):
            raise ValueError("Expected a native version 1 descent replay")
        supports = {s["name"] for s in json.loads(inputs["contact"])["shapes"]}
        for trajectory in replay["routes"]:
            if not isinstance(trajectory, dict) or f"collider/{trajectory.get('expected_support')}" not in supports:
                raise ValueError("Descent replay expects a surface absent from this visit")
            if any(trajectory.get(k) is not None for k in ("lift", "bonnet", "ragdoll_activation")):
                raise ValueError("The hosted descent supports one capsule and fixed terrain")
        files["descent"] = immutable(output, "objects", ".json", payload)
    frame = dict(horizontal="WGS84-local-tangent", longitude_deg=2.28755943222,
                 latitude_deg=48.8557191467, axes=["east", "up", "south"], units="m",
                 vertical="NGF-IGN69", origin_height_m=route["height_controls"]["vertical_datum_m"])
    data = encoded(dict(version=1, scene="grenelle-ground", files=files, frame=frame))
    return output / immutable(output, "manifests", ".json", data)["path"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("route_dir", type=Path)
    parser.add_argument("bundle_dir", type=Path)
    parser.add_argument("--full-walk-support", action="store_true", help="Include the full extents of the route’s declared ground colliders in the walk grid")
    parser.add_argument("--descent-replay", type=Path, help="Include this native capsule replay in the hosted visit")
    args = parser.parse_args()
    print(build(args.route_dir, args.bundle_dir, args.full_walk_support, args.descent_replay))
