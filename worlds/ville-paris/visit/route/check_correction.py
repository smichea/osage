# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Verify the revised bridge cross-section and roof against spatially reserved controls."""
import argparse
import hashlib
import json
import math
from pathlib import Path
from statistics import median
from urllib.parse import urlencode

from height_controls import ALTI, EAST, NORTH, ORIGIN, PRODUCT, check_model, map_point, read_source

# The middle section is held back as a whole, including both of its opposite lane edges.
ROAD_FIT = ("1099370", "1098409", "1099367", "1098918")
ROAD_CHECK = ("1098406", "1098407")
ROOF_GRID_M = 6
EDGE_MARGIN_M = 3
FIT_MARGIN_M = 4


def xy(lon_lat):
    return (lon_lat[0] - ORIGIN[0]) * EAST, (ORIGIN[1] - lon_lat[1]) * NORTH


def within_ring(x, z, ring):
    inside = False
    for (a, b), (c, d) in zip(ring, ring[1:]):
        if (b > z) != (d > z) and x < a + (c - a) * (z - b) / (d - b):
            inside = not inside
    return inside


def edge_distance(point, a, b):
    dx, dz = b[0] - a[0], b[1] - a[1]
    length2 = dx * dx + dz * dz
    t = min(1, max(0, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / length2)) if length2 else 0
    return math.dist(point, (a[0] + t * dx, a[1] + t * dz))


def grid(footprint, training):
    sites = {}
    for polygon in footprint:
        rings = [[xy(point) for point in ring] for ring in polygon]
        east, south = zip(*rings[0])
        for i in range(math.ceil(min(east) / ROOF_GRID_M), math.floor(max(east) / ROOF_GRID_M) + 1):
            for j in range(math.ceil(min(south) / ROOF_GRID_M), math.floor(max(south) / ROOF_GRID_M) + 1):
                pt = (i * ROOF_GRID_M, j * ROOF_GRID_M)
                if not within_ring(*pt, rings[0]) or any(within_ring(*pt, ring) for ring in rings[1:]):
                    continue
                if math.dist(pt, training) <= FIT_MARGIN_M:
                    continue
                if min(edge_distance(pt, a, b) for ring in rings for a, b in zip(ring, ring[1:])) < EDGE_MARGIN_M:
                    continue
                sites[f"roof-grid-{i}-{j}"] = pt
    if len(sites) < 5:
        raise ValueError("Not enough disjoint interior roof sites")
    return sites


def roof_observations(directory, sites, fetch):
    offsets = [(dx, dz) for dx in (-.75, 0, .75) for dz in (-.75, 0, .75)]
    samples = [(key, tuple(round(v, 9) for v in map_point(x + dx, z + dz)))
               for key, (x, z) in sites.items() for dx, dz in offsets]
    values = {k: [] for k in sites}
    sources = {}
    for offset in range(0, len(samples), 27):
        batch = samples[offset:offset + 27]
        url = ALTI + urlencode(dict(resource=PRODUCT, measures="true", zonly="false",
                                    lon="|".join(str(p[0]) for _, p in batch),
                                    lat="|".join(str(p[1]) for _, p in batch)))
        name = "roof-check-" + hashlib.sha256(url.encode()).hexdigest()[:12]
        rows = read_source(directory, sources, fetch, name, url)["elevations"]
        for (key, point), row in zip(batch, rows, strict=True):
            if max(abs(point[0] - row["lon"]), abs(point[1] - row["lat"])) > .000001:
                raise ValueError(f"Elevation returned at wrong location: {point}")
            heights = [m["z"] for m in row["measures"] if " - MNS - France Métropolitaine" in m["title"]]
            if len(heights) != 1 or not math.isfinite(heights[0]) or heights[0] < -1000:
                raise ValueError(f"Invalid MNS sample at {key}: {heights}")
            values[key].append(heights[0])
    return {k: dict(lon_lat=map_point(*pt), local_xz_m=pt, elevations_m=values[k],
                    MNS=dict(median_m=median(values[k]), spread_m=round(max(values[k]) - min(values[k]), 3)))
            for k, pt in sites.items()}, sources


def dump(target, contents):
    target.write_text(json.dumps(contents, indent=2, ensure_ascii=False), encoding="utf-8")


def recorded(path):
    return json.loads(path.read_bytes())


def control_patches(base, city, roof):
    groups = {"covered_road": [], "roof": list(roof), "exposed_road": [], "upper_viaduct": []}
    patches = dict(roof)
    for k in ROAD_CHECK:
        p = city["points"][k]
        if not p["upper_surface_in_lidar"]:
            raise ValueError(f"No upper deck at {k}")
        n = f"road-city-{k}"
        groups["covered_road"].append(n)
        patches[n] = dict(lon_lat=p["lon_lat"], MNS=dict(median_m=p["municipal_level_m"]))
    for key, p in city["additional_surfaces"].items():
        groups["exposed_road" if key.startswith("road-") else "upper_viaduct"].append(key)
        patches[key] = dict(lon_lat=p["lon_lat"], MNS=dict(median_m=p["mns_m"]))
    # check_model uses road-70 to locate the shared vertical frame. Never score this training point.
    patches["road-70"] = base["patches"]["road-70"]
    return patches, groups


def compare_surfaces(models, patches, groups, roof):
    scores, rows = {}, {}
    for label, root in models.items():
        report = {}
        check_model(root / "altimetry", patches, report)
        scores[label] = report["collider_check"]
    if len({r["anchor_datum_IGN69_m"] for r in scores.values()}) != 1:
        raise ValueError("The vertical reference changed between model versions")
    for keys in groups.values():
        for key in keys:
            ref = patches[key]
            r = rows[key] = dict(lon_lat=ref["lon_lat"], local_xz_m=xy(ref["lon_lat"]),
                                 reference_NGF_IGN69_m=ref["MNS"]["median_m"])
            if key in roof:
                r.update(roof[key])
            for stage_name, report in scores.items():
                entry = report["results"][key]
                if entry["glb_y_m"] is None:
                    raise ValueError(f"Missing collision surface at {key} in {stage_name}")
                r[stage_name] = dict(local_y_m=entry["glb_y_m"], error_m=entry["model_minus_mns_m"])
    summary = {}
    for name, keys in groups.items():
        summary[name] = group = dict(count=len(keys))
        if not keys:
            continue
        for stage_name in scores:
            errors = [rows[k][stage_name]["error_m"] for k in keys]
            group[stage_name] = dict(median_signed_m=median(errors),
                                     median_absolute_m=median(map(abs, errors)),
                                     mean_absolute_m=round(sum(map(abs, errors))/len(keys), 3),
                                     maximum_absolute_m=max(map(abs, errors)),
                                     signed_range_m=[min(errors), max(errors)])
        differences = [abs(rows[k]["after"]["error_m"]) - abs(rows[k]["before"]["error_m"]) for k in keys]
        group["closer_points"] = sum(d < 0 for d in differences)
        group["further_points"] = sum(d > 0 for d in differences)
    return scores, rows, summary


def run(previous, out, fetch=False, stage=False):
    base = recorded(previous / "heights.json")
    city = recorded(previous / "independent-heights.json")
    sites = grid(base["references"]["roof"]["coords"], base["patches"]["roof-drop"]["local_xz_m"])
    cache = out / "altimetry"
    cache.mkdir(exist_ok=True, parents=True)
    partition = dict(road_fit=ROAD_FIT, road_test=ROAD_CHECK, roof_fit=["roof-drop"],
                     exposed_road_and_upper_checks=sorted(city["additional_surfaces"]),
                     roof_test_xz_m=sites, roof_grid_m=ROOF_GRID_M, polygon_margin_m=EDGE_MARGIN_M,
                     min_separation_from_training_centre_m=FIT_MARGIN_M, offsets_m=[-.75, 0, .75])
    dump(out / "control-sites.json", partition)
    roof, sources = roof_observations(cache, sites, fetch)
    if stage:
        print(f"Reserved {len(roof)} roof sites, {len(sources)} source requests")
        return
    patches, groups = control_patches(base, city, roof)
    scores, rows, summary = compare_surfaces({"before": previous, "after": out}, patches, groups, roof)
    report = dict(summary=summary, groups=groups, observations=rows, split=partition,
                  shared_vertical_datum_m=scores["before"]["anchor_datum_IGN69_m"],
                  scene_sha256={k:v["scene_sha256"] for k,v in scores.items()},
                  roof_sources=sources, previous_receipt_sha256={
                      name:hashlib.sha256((previous/name).read_bytes()).hexdigest()
                      for name in ("heights.json", "independent-heights.json")},
                  attribution=city["licence_by_source"],
                  caveat="Spatial holdout. All roof sites share the March 2023 IGN LiDAR acquisition and local "
                         "registration with the roof fitting site. The MNS includes objects and changes of roof level. "
                         "Each roof reference is the median of nine offset samples; all interior grid sites are retained. "
                         "The two withheld municipal marks on one section were known from the preceding baseline. "
                         "They were withheld from the corrective fit. Projected upper deck pixels give a surface proxy.")
    dump(out / "surface-check.json", report)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("previous", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--fetch", action="store_true")
    parser.add_argument("--stage-only", action="store_true", help="Freeze sites and cache source responses")
    args = parser.parse_args()
    run(args.previous, args.out, args.fetch, args.stage_only)
