#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Prepare regional survey polygons and an evidence worksheet for the two southern Grenelle levels."""

import argparse
import hashlib
import itertools
import json
import math
import runpy
import subprocess
from pathlib import Path

import pilot_crop
from pilot_scene import VisitFrame, read_manifest

COVERAGE = runpy.run_path(str(Path(__file__).with_name("check-quay-coverage.py")))
JUNCTION = COVERAGE["junction"]
GEOMETRY = runpy.run_path(str(Path(__file__).with_name("check-s6-route-geometry.py")))


def closest(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    length2 = dx * dx + dy * dy
    t = max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2)) if length2 else 0
    return a[0] + t * dx, a[1] + t * dy


def distance_to_line(point, vertices):
    return min(math.dist(point, closest(point, a, b)) for a, b in itertools.pairwise(vertices))


def hull(points):
    def turn(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

    def chain(points):
        result = []
        for p in points:
            while len(result) >= 2 and turn(result[-2], result[-1], p) <= 0:
                result.pop()
            result.append(p)
        return result[:-1]

    ordered = sorted(set(points))
    ring = chain(ordered) + chain(reversed(ordered))
    return ring + [ring[0]]


def in_ring(point, ring):
    x, y = point
    within = False
    for (a, b), (c, d) in itertools.pairwise(ring):
        if (b > y) != (d > y) and x < a + (y - b) * (c - a) / (d - b):
            within = not within
    return within


def inside(point, rings):
    return in_ring(point, rings[0]) and not any(in_ring(point, hole) for hole in rings[1:])


def write(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False) + "\n")


def source(path):
    raw = path.read_bytes()
    return json.loads(raw), hashlib.sha256(raw).hexdigest()


def support_heights(shapes, point, origin, name):
    """Retain every support face at an anchor, including shared edges and stacked floors."""
    hits = []
    for shape_index, shape in enumerate(shapes):
        if shape["name"] != name:
            continue
        vertices = list(zip(*[iter(shape["positions"])] * 3, strict=True))
        for triangle, indices in enumerate(zip(*[iter(shape["indices"])] * 3, strict=True)):
            (x, y, z), (bx, by, bz), (cx, cy, cz) = (vertices[i] for i in indices)
            bx, bz, cx, cz = bx - x, bz - z, cx - x, cz - z
            det = bx * cz - bz * cx
            if abs(det) <= 1e-10:
                continue
            dx, dz = point[0] - x, point[1] - z
            u, v = (dx * cz - dz * cx) / det, (bx * dz - bz * dx) / det
            if min(u, v, 1 - u - v) >= -1e-9:
                height = origin + y + u * (by - y) + v * (cy - y)
                hits.append(dict(shape_index=shape_index, triangle_index=triangle, height_m=height,
                                 winding_y="up" if det < 0 else "down"))
    return hits


def triangle_edges(faces):
    for x, z, bx, bz, cx, cz, _ in faces:
        tri = [(x, z), (x + bx, z + bz), (x + cx, z + cz)]
        yield from zip(tri, tri[1:] + tri[:1])


def deck_spans(a, b, triangles):
    """Closed distances from a along a finite planar chord in metres, including isolated contacts."""
    cross, delta = GEOMETRY["cross"], GEOMETRY["delta"]
    length = math.dist(a, b)
    spans = []
    for tri in triangles:
        p, q, r = tri
        det = cross(delta(q, p), delta(r, p))
        if abs(det) <= 1e-10:
            continue
        lo, hi = 0., 1.
        for u, v in ((p, q), (q, r), (r, p)):
            edge = delta(v, u)
            # Signed barycentric coordinate opposite this edge, for either winding.
            left = cross(edge, delta(a, u)) / det
            right = cross(edge, delta(b, u)) / det
            if left < 0 and right < 0:
                break
            if left < 0:
                lo = max(lo, left / (left - right))
            elif right < 0:
                hi = min(hi, left / (left - right))
        else:
            if lo <= hi:
                spans.append((lo * length, hi * length))
    merged = []
    for lo, hi in sorted(spans):
        if merged and lo <= merged[-1][1] + 1e-8:
            merged[-1][1] = max(merged[-1][1], hi)
        else:
            merged.append([lo, hi])
    return merged


def model_access(contact, origin, grid, route, support):
    """Trace the direct chord inside the published visit, ending at the nearest quay point."""
    def anchor(point):
        cell = grid.value(point)
        col, row = (math.floor((x - start) / grid.cell) for x, start in zip(point, grid.origin))
        return dict(
            xz_m=point,
            grid=cell,
            grid_height_m=None if cell == "no_ground" else origin + grid.heights[row * grid.cols + col],
            quay_faces=support_heights(contact["shapes"], point, origin, "collider/quay"),
            road_faces=support_heights(contact["shapes"], point, origin, "collider/road"),
        )

    def intervals(name):
        faces = JUNCTION["triangles"](contact, {name})
        cuts = [] if route == support else [
            t for a, b in triangle_edges(faces) for t in GEOMETRY["intersects"](route, support, a, b)
        ]
        return GEOMETRY["pieces"](route, support, cuts, lambda p: JUNCTION["mesh_at"](p, faces))

    return dict(
        vertical="NGF-IGN69",
        origin_height_m=origin,
        published_walk=anchor(route),
        nearest_support=anchor(support),
        chord_m=math.dist(route, support),
        grid_intervals=grid.trace(route, support),
        quay_intervals=intervals("collider/quay"),
        road_intervals=intervals("collider/road"),
    )


def walk_access(model, route, contact, grid, frame, *, steer=False):
    """Probe the full chord and retrace the continuously clear prefix without a reset at the turn."""
    start = model["published_walk"]
    target = model["nearest_support"]["xz_m"]
    if start["grid"] != "clear_3x3":
        return dict(excluded="unclear start", tie=None)
    request = dict(route=route, contact=contact, target=target, steer=steer,
                   start=dict(xz_m=start["xz_m"], y=start["grid_height_m"] - model["origin_height_m"]))

    def replay(**options):
        process = subprocess.run(
            ["node", str(Path(__file__).parent / "visit/route/check-quay-access.mjs")],
            input=json.dumps({**request, **options}, allow_nan=False), text=True, capture_output=True,
        )
        if process.returncode:
            raise ValueError(f"quay capsule replay failed: {process.stderr[-1200:]}")
        return json.loads(process.stdout)

    def check(samples):
        previous = start["xz_m"]
        for tick, sample in enumerate(samples):
            point = (sample["x"], sample["z"])
            state = grid.value(point)
            if (state != "clear_3x3" or not sample["grounded"]
                    or sample["support"] not in {"collider/road", "collider/quay"}
                    or any(r["value"] != "clear_3x3" for r in grid.trace(previous, point))):
                return dict(tick=tick, grid=state, sample=sample)
            previous = point
        return None

    trial = replay()
    samples = trial["samples"]
    failure = check(samples)
    turn = failure["tick"] - 1 if failure else len(samples) - 1
    result = dict(rapier=trial["rapier"], step_s=trial["step_s"], outbound_steps=len(samples)-1,
                  first_failure=failure, last_sample=samples[-1], tie=None)
    if turn <= 0:
        return result
    trip = replay(turn=turn)
    repeat = trip["samples"]
    if trip["outbound"] != turn or repeat[:turn+1] != samples[:turn+1]:
        raise ValueError("quay replay changed before the turn")
    pivot = repeat[turn]
    point = pivot["x"], pivot["z"]
    drift = math.dist(start["xz_m"], (repeat[-1]["x"], repeat[-1]["z"]))
    result.update(turn_tick=turn, return_steps=len(repeat)-turn-1, return_error_m=drift,
                  round_trip_failure=check(repeat), distance_to_support_m=math.dist(point, target))
    stride = 1.4 * trial["step_s"]
    if (result["round_trip_failure"] is None and drift <= stride and result["return_steps"] > 0
            and result["distance_to_support_m"] < model["chord_m"]
            and (failure or result["distance_to_support_m"] <= stride)):
        result["tie"] = dict(en_m=frame.scene_to_en(*point), sample=pivot)
    return result


def package(manifest_path, cache, out, *, walk=False):
    manifest = read_manifest(manifest_path)
    frame = VisitFrame(manifest["frame"])
    out.mkdir(parents=True, exist_ok=True)
    receipt = COVERAGE["check"](manifest_path, cache, out / "transects.geojson")
    survey, survey_sha = source(out / "transects.geojson")
    block, block_hash = source(JUNCTION["REFERENCE"])
    if block_hash != survey["road_extract_sha256"]:
        raise ValueError("BD TOPO input changed after preparing transects")
    roads = {
        f["id"]: [pilot_crop.projected(*p) for p in f["geometry"]["coordinates"]]
        for f in block["features"]
        if f["geometry"]["type"] == "LineString"
    }
    tile_path = cache / "grenelle-route/altimetry/lidar-tile.json"
    metadata, metadata_sha = source(tile_path)
    (tile,) = metadata["features"]
    props = tile["properties"]
    if tile["geometry"]["type"] != "MultiPolygon" or props["systeme_planimetrique"] != "LAMB93":
        raise ValueError("expected a local Lambert-93 tile catalogue footprint")
    polygons = [
        [[pilot_crop.projected(*p) for p in ring] for ring in poly] for poly in tile["geometry"]["coordinates"]
    ]

    def tile_at(en):
        return any(inside(en, poly) for poly in polygons)

    terrain = {}
    for name in COVERAGE["cache_dirs"]:
        for path in sorted((cache / name).glob("*.json")):
            data, sha = source(path)
            for row in data.get("elevations", []):
                for m in row.get("measures", []):
                    if " - MNT - " in m["title"] and m["z"] > -9999:
                        xy = pilot_crop.projected(row["lon"], row["lat"])
                        terrain.setdefault(xy, {"response_sha256": sha, "xy_en_m": xy, "reported_z_m": m["z"]})
    sources = {k: receipt["axes"][k]["segments"] for k in COVERAGE["axes"] if k.startswith(("upper_", "lower_"))}
    axes = {k: [] for k in sources}
    for f in survey["features"]:
        props_f = f["properties"]
        if props_f["role"] != "search_transect":
            continue
        axis = props_f["axis"]
        xy = pilot_crop.projected(*props_f["centre_wgs84"])
        a, b = [pilot_crop.projected(*q) for q in f["geometry"]["coordinates"]]
        sample = min(terrain, key=lambda q: math.dist(q, closest(q, a, b)))

        road = min((r for r, _ in sources[axis]), key=lambda r: distance_to_line(xy, roads[r]))
        axes[axis].append(
            {
                "station_m": props_f["station_m"],
                "center_en_m": xy,
                "transect_en_m": [a, b],
                "source_axis_id": road,
                "catalogue_id": tile["id"] if tile_at(xy) else None,
                "transect_ends_in_catalogue": all(tile_at(q) for q in (a, b)),
                "road_deck_overlap": props_f["centre_overlaps_published_road"],
                "nearest_cached_mnt": {
                    **terrain[sample],
                    "distance_to_transect_m": math.dist(sample, closest(sample, a, b)),
                },
            }
        )

    assets = manifest["files"]
    contact, contact_sha = source(manifest_path.parent.parent / assets["contact"]["path"])
    if contact_sha != assets["contact"]["sha256"]:
        raise ValueError("contact geometry differs from the visit manifest")
    origin = manifest["frame"]["origin_height_m"]
    if manifest["frame"]["vertical"] != "NGF-IGN69" or not math.isfinite(origin):
        raise ValueError("quay access requires a finite NGF-IGN69 origin")

    def read_asset(role):
        raw = (manifest_path.parent.parent / assets[role]["path"]).read_bytes()
        if hashlib.sha256(raw).hexdigest() != assets[role]["sha256"]:
            raise ValueError(f"{role} differs from the visit manifest")
        return raw

    grid = GEOMETRY["Grid"](json.loads(read_asset("walkHeader")), read_asset("walkHeights"))
    faces = JUNCTION["triangles"](contact, {"collider/quay"})
    edges = list(triangle_edges(faces))
    route = next(f for f in survey["features"] if f["properties"]["role"] == "published_walk")
    walk_line = [pilot_crop.projected(*p) for p in route["geometry"]["coordinates"]]
    requests, geo = [], []

    def window(axis, role, points):
        ring = hull(points)
        xs, ys = zip(*ring)
        w = {
            "axis": axis,
            "role": role,
            "bbox_en_m": [min(xs), min(ys), max(xs), max(ys)],
            "area_m2": pilot_crop.area(ring),
            "wkt_epsg2154": "POLYGON ((" + ", ".join(f"{x:.6f} {y:.6f}" for x, y in ring) + "))",
        }
        requests.append(w)
        geo.append(pilot_crop.polygon(f"{axis}/{role}", [pilot_crop.geographic(*p) for p in ring], w))

    deck = [
        [frame.scene_to_en(*point) for point in tri]
        for shape in contact["shapes"] if shape["name"] == "collider/road"
        for tri in GEOMETRY["shape_polygons"](shape)
    ]
    if not deck:
        raise ValueError("missing road deck footprint")
    overlaps = []
    transitions = {}
    for axis, rows in axes.items():
        if [r["station_m"] for r in rows] != list(range(101)):
            raise ValueError("expected stations 0 through 100 on each alignment")
        window(axis, "pavement_and_floor", [tuple(p) for row in rows for p in row["transect_en_m"]])
        for row in rows:
            a, b = row["transect_en_m"]
            length = math.dist(a, b)
            spans = row["road_deck_spans_m"] = deck_spans(a, b, deck)
            for i, (lo, hi) in enumerate(spans):
                points = [pilot_crop.geographic(*GEOMETRY["point"](a, b, d / length)) for d in (lo, hi)]
                geometry = (dict(type="Point", coordinates=points[0]) if lo == hi
                            else dict(type="LineString", coordinates=points))
                overlaps.append(dict(type="Feature", id=f"{axis}/{row['station_m']}/{i}", geometry=geometry,
                                     properties=dict(axis=axis, station_m=row["station_m"], start_m=lo, end_m=hi,
                                                     centre_overlaps_published_road=row["road_deck_overlap"])))
        start = rows[0]["center_en_m"]
        xz = frame.en_to_scene(*start)
        foot = (
            xz
            if JUNCTION["mesh_at"](xz, faces)
            else min((closest(xz, a, b) for a, b in edges), key=lambda p: math.dist(p, xz))
        )
        anchor = frame.scene_to_en(*foot)
        route_anchor = min(
            (closest(start, a, b) for a, b in itertools.pairwise(walk_line)), key=lambda p: math.dist(start, p)
        )
        transitions[axis] = {
            "station_m": 0,
            "existing_support": "collider/quay",
            "support_anchor_en_m": anchor,
            "published_walk_anchor_en_m": route_anchor,
            "distance_to_support_m": math.dist(foot, xz),
            "model_access": model_access(
                contact, origin, grid, frame.en_to_scene(*route_anchor), foot
            ),
        }
        if walk:
            route_data = json.loads(read_asset("route"))
            transitions[axis]["capsule"] = {
                name: walk_access(transitions[axis]["model_access"], route_data, contact, grid, frame, steer=steer)
                for name, steer in (("fixed", False), ("steered", True))
            }
        points = list(rows[0]["transect_en_m"])
        for x, y in (anchor, route_anchor):
            points.extend((x + dx, y + dy) for dx in (-5, 5) for dy in (-5, 5))
        window(axis, "access_search", points)

    plan = {
        "manifest_sha256": manifest_path.stem,
        "road_extract_sha256": survey["road_extract_sha256"],
        "transects_sha256": survey_sha,
        "projected_crs": "EPSG:2154",
        "contact_sha256": assets["contact"]["sha256"],
        "road_deck_faces_en_m": deck,
        "grid_sha256": {role: assets[role]["sha256"] for role in ("walkHeader", "walkHeights")},
        "terrain_catalogue": dict(
            feature_id=tile["id"],
            catalogue_sha256=metadata_sha,
            **{
                k: props[k]
                for k in (
                    "code_mission",
                    "date_debut_acquisition",
                    "date_fin_acquisition",
                    "date_edition",
                    "systeme_planimetrique",
                    "systeme_altimetrique",
                    "url_mnt",
                    "url_npl",
                )
            },
        ),
        "cached_mnt_sample_count": len(terrain),
        "windows": requests,
        "transitions": transitions,
        "stations": axes,
    }
    write(out / "deck-overlaps.geojson", dict(type="FeatureCollection", features=overlaps,
          visit_manifest_sha256=manifest_path.stem, contact_sha256=contact_sha, transects_sha256=survey_sha,
          attribution="IGN BD TOPO, archived 2026-12-07, Licence Ouverte 2.0; Osage mapped visit"))
    write(out / "acquisition.json", plan)
    write(
        out / "search.geojson",
        {
            "type": "FeatureCollection",
            "features": geo,
            "visit_manifest_sha256": manifest_path.stem,
            "road_extract_sha256": survey["road_extract_sha256"],
            "contact_sha256": assets["contact"]["sha256"],
            "attribution": "IGN BD TOPO, archived 2026-12-07, Licence Ouverte 2.0; Osage mapped visit",
        },
    )
    return plan


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("cache", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--walk-access", action="store_true", help="replay both static approaches with Node and Rapier")
    args = parser.parse_args()
    plan = package(args.manifest, args.cache, args.out, walk=args.walk_access)
    for name, rows in plan["stations"].items():
        print(
            f"{name}: {len(rows)} stations, {sum(r['catalogue_id'] is not None for r in rows)} in tile catalogue, "
            f"{sum(r['road_deck_overlap'] for r in rows)} centres and "
            f"{sum(bool(r['road_deck_spans_m']) for r in rows)} transects overlap the deck"
        )


if __name__ == "__main__":
    main()
