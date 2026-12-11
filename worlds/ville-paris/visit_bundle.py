# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Make a content-addressed bundle and server walk grid for the Grenelle ground route."""

import argparse
import hashlib
import json
import math
import os
import struct
from pathlib import Path
from tempfile import NamedTemporaryFile


def encoded(value):
    return json.dumps(value, separators=(",", ":"), sort_keys=True, allow_nan=False).encode()


def walk_grid(route, contact):
    """Sample the upper skin of the road and quay colliders in the walking corridor."""
    cell = 0.25
    nodes = route["route"]
    points = [node["xz"] for node in nodes]
    margin = route["width_m"] / 2 + cell
    origin = [math.floor((min(p[i] for p in points) - margin) / cell) * cell for i in (0, 1)]
    columns, rows = [math.ceil((max(p[i] for p in points) + margin - origin[i]) / cell) for i in (0, 1)]
    heights = [float("nan")] * (columns * rows)
    names = {"collider/" + name for name in route["support_ids"]}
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


def immutable(root, folder, suffix, data):
    digest = hashlib.sha256(data).hexdigest()
    rel = f"{folder}/{digest}{suffix}"
    entry = dict(path=rel, sha256=digest, bytes=len(data))
    dest = root / rel
    try:
        with dest.open("rb") as existing:
            if (os.fstat(existing.fileno()).st_size == len(data)
                    and hashlib.file_digest(existing, "sha256").hexdigest() == digest):
                return entry
    except FileNotFoundError:
        pass

    dest.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=dest.parent, delete=False) as tmp:
        try:
            tmp.write(data)
            tmp.close()
            os.replace(tmp.name, dest)
        finally:
            Path(tmp.name).unlink(missing_ok=True)
    return entry


def build(route_dir, output):
    files = {}
    for role, file in (("visual", "route.glb"), ("route", "route-path.json"), ("contact", "contact.json")):
        files[role] = immutable(output, "objects", Path(file).suffix, (route_dir / file).read_bytes())
    route, contact = [json.loads((output / files[role]["path"]).read_bytes()) for role in ("route", "contact")]
    if not all(x["scene_sha256"] == files["visual"]["sha256"] for x in (route, contact)):
        raise ValueError("Route, contact and visual revisions differ")
    door = Path(__file__).with_name("visit") / "door.json"
    spec = json.loads(door.read_bytes())
    header, heights, hinge = walk_grid(route, contact)
    for key in ("eye", "target"):
        spec[key] = [at - old + new for at, old, new in zip(spec[key], spec["hinge"], hinge, strict=True)]
    spec["hinge"] = hinge
    spec["placement"] = "Authored doorway beside the last route station, on the sampled road or quay."
    files["door"] = immutable(output, "objects", ".json", encoded(spec))
    files["walkHeader"] = immutable(output, "objects", ".json", header)
    files["walkHeights"] = immutable(output, "objects", ".bin", heights)
    frame = dict(horizontal="WGS84-local-tangent", longitude_deg=2.28755943222,
                 latitude_deg=48.8557191467, axes=["east", "up", "south"], units="m",
                 vertical="NGF-IGN69", origin_height_m=route["height_controls"]["vertical_datum_m"])
    data = encoded(dict(version=1, scene="grenelle-ground", files=files, frame=frame))
    return output / immutable(output, "manifests", ".json", data)["path"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("route_dir", type=Path)
    parser.add_argument("bundle_dir", type=Path)
    args = parser.parse_args()
    print(build(args.route_dir, args.bundle_dir))
