# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Probe the Grenelle junction and exercise the Paris world's fixed-tick patrols."""

import argparse
from collections import defaultdict
import hashlib
import json
import math
import platform
import struct
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
REFERENCE = HERE / "visit/reference/block.geojson"
BRIDGE = "TRONROUT0000002203983064"
QUAY = "TRONROUT0000000000193945"
BOULEVARD = "TRONROUT0000000000194804"
SEED = 17
COUNT = 32
RADIUS = 0.20


def project(point, frame):
    longitude, latitude = frame["longitude_deg"], frame["latitude_deg"]
    phi = math.radians(latitude)
    eccentricity2 = 6.6943799901413165e-3
    normal = math.sqrt(1 - eccentricity2 * math.sin(phi) ** 2)
    return ((point[0] - longitude) * math.radians(6378137 / normal * math.cos(phi)),
            -(point[1] - latitude) * math.radians(6378137 * (1 - eccentricity2) / normal ** 3))


def lerp(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b, strict=True))


def route_point(nodes, distance):
    for a, b in zip(nodes, nodes[1:]):
        if a["distance_m"] <= distance <= b["distance_m"]:
            t = (distance - a["distance_m"]) / (b["distance_m"] - a["distance_m"])
            return lerp(a["xz"], b["xz"], t)
    raise ValueError(f"The measured walk does not reach {distance} m")


def quay_patrols(nodes):
    patrols = []
    for j in range(COUNT):
        k = (j * 7 + SEED) % COUNT
        offset = (k // 2) * 0.65
        ends = [route_point(nodes, s + offset) for s in (35., 66.)]
        patrols.append(dict(ends=ends[::-1] if k % 2 else ends, collision_radius_m=RADIUS))
    return patrols


def triangles(contact, supports):
    result = []
    for shape in contact["shapes"]:
        if shape["name"] not in supports:
            continue
        vertices = list(zip(*[iter(shape["positions"])] * 3, strict=True))
        for ia, ib, ic in zip(*[iter(shape["indices"])] * 3, strict=True):
            (x, _, z), (bx, _, bz), (cx, _, cz) = (vertices[i] for i in (ia, ib, ic))
            bx, bz, cx, cz = bx - x, bz - z, cx - x, cz - z
            det = bx * cz - bz * cx
            if abs(det) > 1e-10:
                result.append((x, z, bx, bz, cx, cz, det))
    return result


def mesh_at(point, faces):
    for x, z, bx, bz, cx, cz, det in faces:
        dx, dz = point[0] - x, point[1] - z
        u, v = (dx * cz - dz * cx) / det, (bx * dz - bz * dx) / det
        if min(u, v, 1.0 - u - v) >= -1e-9:
            return True
    return False


def common_endpoint(roads, ids):
    endpoints = [{tuple(roads[key][0]), tuple(roads[key][-1])} for key in ids]
    junction, = set.intersection(*endpoints)
    return junction


def height_coverage(directories, frame, nodes):
    samples = defaultdict(dict)
    sources = {}
    for directory in directories:
        if not directory.is_dir():
            raise FileNotFoundError(directory)
        for path in sorted(directory.glob("*.json")):
            raw = path.read_bytes()
            data = json.loads(raw)
            if not isinstance(data, dict):
                continue
            observations = []
            for row in data.get("elevations", []):
                for reading in row.get("measures", []):
                    if " - MNT - " in reading["title"] and reading["z"] > -9999:
                        observations.append(("terrain", (row["lon"], row["lat"]), reading["z"]))
            if path.name.startswith("municipal-etiquettes-"):
                for row in data["results"]:
                    at = row["geo_point_2d"]
                    observations.append(("city_level", (at["lon"], at["lat"]), row["altitude_en_metre"]))
            if path.name == "road-axis.json":
                for road in data["features"]:
                    observations.extend(("road_axis", (lon, lat), z) for lon, lat, z in road["geometry"]["coordinates"])
            if observations:
                key = str(path)
                sources[key] = hashlib.sha256(raw).hexdigest()
                for kind, ll, z in observations:
                    samples[kind].setdefault(ll, (z, key))

    if not samples:
        raise ValueError("No ground observations in the supplied source directories")
    coverage = {}
    for name, node in nodes.items():
        rows = {}
        for kind, locations in samples.items():
            by_distance = sorted((math.dist(node, project(ll, frame)), ll, z, key) for ll, (z, key) in locations.items())
            distance, ll, z, key = by_distance[0]
            rows[kind] = dict(distinct_locations=len(locations), within_10m=sum(d <= 10 for d, *_ in by_distance),
                              within_20m=sum(d <= 20 for d, *_ in by_distance), nearest_distance_m=distance,
                              nearest_lon_lat=ll, nearest_height_m=z, nearest_source=key)
        coverage[name] = rows
    return dict(sources=sources, nodes=coverage)


def measure(path, executable, altimetry):
    def sha(data):
        return hashlib.sha256(data).hexdigest()

    raw = path.read_bytes()
    digest = sha(raw)
    if path.stem != digest:
        raise ValueError("Visit manifest digest mismatch")
    manifest = json.loads(raw)
    root = path.parent.parent

    def read(role):
        entry = manifest["files"][role]
        data = (root / entry["path"]).read_bytes()
        if sha(data) != entry["sha256"] or len(data) != entry["bytes"]:
            raise ValueError(f"{role} differs from the selected visit")
        return data

    route = json.loads(read("route"))
    contact = json.loads(read("contact"))
    header = json.loads(read("walkHeader"))
    heights = [y for (y,) in struct.iter_unpack("<f", read("walkHeights"))]
    if len(heights) != header["rows"] * header["columns"]:
        raise ValueError("Walk grid dimensions differ")
    if route["scene_sha256"] != contact["scene_sha256"] or route["scene_sha256"] != manifest["files"]["visual"]["sha256"]:
        raise ValueError("Route, collision and visual identify different scenes")
    faces = triangles(contact, {"collider/" + name for name in route["support_ids"]})
    manifest_frame = manifest["frame"]
    if (manifest["scene"] != "grenelle-ground" or manifest_frame["horizontal"] != "WGS84-local-tangent"
            or manifest_frame["axes"] != ["east", "up", "south"] or manifest_frame["units"] != "m"):
        raise ValueError("Expected the mapped Grenelle ground frame")

    block_bytes = REFERENCE.read_bytes()
    roads = {f["id"]: f["geometry"]["coordinates"] for f in json.loads(block_bytes)["features"]
             if f["geometry"]["type"] == "LineString"}
    def grid_at(point):
        col, row = [math.floor((p - o) / header["cell"]) for p, o in zip(point, header["origin"], strict=True)]
        return (0 <= col < header["columns"] and 0 <= row < header["rows"]
                and math.isfinite(heights[row * header["columns"] + col]))

    junction = common_endpoint(roads, (BRIDGE, QUAY, BOULEVARD))
    anchor = project(junction, manifest_frame)
    branches = {}
    profiles = {}
    for key in (BRIDGE, QUAY, BOULEVARD):
        line = roads[key] if tuple(roads[key][0]) == junction else roads[key][::-1]
        direction = project(line[1], manifest_frame)
        span = min(20., math.dist(anchor, direction))
        end = lerp(anchor, direction, span / math.dist(anchor, direction))
        branches[key] = end
        intervals = math.ceil(span / 0.125)
        samples = []
        for j in range(intervals + 1):
            point = lerp(anchor, end, j / intervals)
            samples.append((mesh_at(point, faces), grid_at(point)))
        profiles[key] = dict(span_m=span, samples=len(samples), mesh_supported=sum(a for a, _ in samples),
                             grid_supported=sum(b for _, b in samples), end_xz=end,
                             first_mesh_from_junction_m=next((i * span / intervals for i, x in enumerate(samples) if x[0]), None))
    # The control uses a mapped portion of the existing walk on the bridge deck.
    a, b = route["route"][0]["xz"], route["route"][2]["xz"]
    mid = lerp(a, b, 0.5)
    pos, neg = [], []
    for j in range(COUNT):
        k = (j * 7 + SEED) % COUNT
        t = 0.07 + (k // 2) * 0.024
        if k % 2:
            t = 1. - t
        start = lerp(a, b, t)
        pos.append(dict(ends=[start, lerp(a, b, 1 - t)], collision_radius_m=RADIUS))
        neg.append(dict(ends=[start, branches[BOULEVARD]], collision_radius_m=RADIUS))

    def simulate(patrols, gate, forward):
        grid = dict(header, patrols=patrols)
        request = dict(header=grid, heights=str((root / manifest["files"]["walkHeights"]["path"]).resolve()),
                       gate=gate, forward=forward, ticks=1800)
        process = subprocess.run([str(executable)], input=json.dumps(request), text=True,
                                 stdout=subprocess.PIPE, check=True)
        return json.loads(process.stdout)

    other_ids = ["TRONROUT0000000000193944", "TRONROUT0000000000194806", "TRONROUT0000000000194810"]
    other_node = common_endpoint(roads, other_ids)
    other_xz = project(other_node, manifest_frame)
    bridge = simulate(pos, mid, [b[i] - a[i] for i in (0, 1)])
    start, end = (route_point(route["route"], s) for s in (59.5, 60.5))
    quay = simulate(quay_patrols(route["route"]), route_point(route["route"], 60.), [b - a for a, b in zip(start, end, strict=True)])
    for name, control in (("bridge", bridge), ("quay bend", quay)):
        if control["crossed"] != COUNT:
            raise ValueError(f"Known {name} control crossed by {control['crossed']} of {COUNT} walkers")
    with executable.open("rb") as binary:
        simulation_sha = hashlib.file_digest(binary, "sha256").hexdigest()
    receipt = dict(manifest_sha256=digest, reference_sha256=sha(block_bytes), seed=SEED, requested=COUNT,
                simulation_sha256=simulation_sha,
                radius_m=RADIUS, machine=platform.node(), axes=manifest_frame["axes"], datum=manifest_frame["vertical"],
                grid_bounds_xz=[header["origin"], [o + header["cell"] * n for o, n in
                                zip(header["origin"], (header["columns"], header["rows"]), strict=True)]],
                junction_lon_lat=junction, junction_xz=anchor, junction_mesh=mesh_at(anchor, faces), junction_grid=grid_at(anchor),
                opposite_node=dict(roads=other_ids, longitude_latitude=other_node, xz=other_xz,
                                   mesh_supported=mesh_at(other_xz, faces), grid_supported=grid_at(other_xz)),
                support_meshes=sorted(route["support_ids"]), profiles=profiles, bridge_deck_control=bridge,
                bridge_to_quay_control=quay,
                junction_attempt=simulate(neg, anchor, [branches[BOULEVARD][i] - anchor[i] for i in (0, 1)]))
    if altimetry:
        receipt["height_coverage"] = height_coverage(altimetry, manifest_frame, {"junction": anchor, "opposite": other_xz})
    return receipt


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("simulation", type=Path)
    parser.add_argument("--require-junction", action="store_true", help="Require all 32 crossings at the mapped junction")
    parser.add_argument("--altimetry", action="append", type=Path, default=[], help="Inspect a cached height source directory (repeatable)")
    args = parser.parse_args()
    receipt = measure(args.manifest, args.simulation.resolve(), args.altimetry)
    print(json.dumps(receipt, indent=2, allow_nan=False))
    if args.require_junction and receipt["junction_attempt"]["crossed"] != COUNT:
        raise SystemExit("The mapped junction lacks 32 completed pedestrian crossings")
