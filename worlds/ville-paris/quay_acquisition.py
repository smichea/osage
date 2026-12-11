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
from pathlib import Path

import pilot_crop
from pilot_scene import VisitFrame, read_manifest

COVERAGE = runpy.run_path(str(Path(__file__).with_name("check-quay-coverage.py")))
JUNCTION = COVERAGE["junction"]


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


def package(manifest_path, cache, out):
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
    faces = JUNCTION["triangles"](contact, {"collider/quay"})
    edges = []
    for x, z, bx, bz, cx, cz, _ in faces:
        tri = [(x, z), (x + bx, z + bz), (x + cx, z + cz)]
        edges.extend(zip(tri, tri[1:] + tri[:1]))
    route = next(f for f in survey["features"] if f["properties"]["role"] == "published_walk")
    walk = [pilot_crop.projected(*p) for p in route["geometry"]["coordinates"]]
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

    transitions = {}
    for axis, rows in axes.items():
        if [r["station_m"] for r in rows] != list(range(101)):
            raise ValueError("expected stations 0 through 100 on each alignment")
        window(axis, "pavement_and_floor", [tuple(p) for row in rows for p in row["transect_en_m"]])
        start = rows[0]["center_en_m"]
        xz = frame.en_to_scene(*start)
        foot = (
            xz
            if JUNCTION["mesh_at"](xz, faces)
            else min((closest(xz, a, b) for a, b in edges), key=lambda p: math.dist(p, xz))
        )
        anchor = frame.scene_to_en(*foot)
        route_anchor = min(
            (closest(start, a, b) for a, b in itertools.pairwise(walk)), key=lambda p: math.dist(start, p)
        )
        transitions[axis] = {
            "station_m": 0,
            "existing_support": "collider/quay",
            "support_anchor_en_m": anchor,
            "published_walk_anchor_en_m": route_anchor,
            "distance_to_support_m": math.dist(foot, xz),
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
    args = parser.parse_args()
    plan = package(args.manifest, args.cache, args.out)
    for name, rows in plan["stations"].items():
        print(
            f"{name}: {len(rows)} stations, {sum(r['catalogue_id'] is not None for r in rows)} in tile catalogue, "
            f"{sum(r['road_deck_overlap'] for r in rows)} deck overlaps"
        )


if __name__ == "__main__":
    main()
