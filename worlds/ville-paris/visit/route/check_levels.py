# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check a multilevel roof on eleven withheld neighbourhoods and the previous road controls."""
import argparse
import hashlib
import itertools
import json
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from check_correction import compare_surfaces, control_patches, dump, recorded, roof_observations, xy
from height_controls import map_point
from sample_roof import elevations_at


# Even checkerboard of the old 6 m lattice shifted by (3, 3) m, footprint margin
# 3 m, distance to the historic roof-drop site >=3 m. Frozen before MNS requests.
CENTRES = ((141,105),(147,111),(153,105),(159,111),(165,105),(165,117),
           (171,111),(177,105),(177,117),(183,111),(189,105))
MASK_HALF_WIDTH = 2.5
OFFSETS = (-.75, 0, .75)
HIGH_LOCAL_RELIEF = 1.0


def check_training(out, fit):
    positions = [(cell["x"], cell["z"]) for cell in fit["cells"]]
    checked = 0
    for source in fit["source_urls"]:
        file = out / "mns-samples" / source["file"]
        raw = file.read_bytes()
        if hashlib.sha256(raw).hexdigest() != source["sha256"]:
            raise ValueError(f"Fitting response digest differs: {file}")
        query = parse_qs(urlsplit(source["url"]).query)
        lon, lat = query["lon"][0].split("|"), query["lat"][0].split("|")
        for a, b, response in zip(lon, lat, json.loads(raw)["elevations"], strict=True):
            lon_lat = float(a), float(b)
            if checked >= len(positions) or max(abs(u-v) for u,v in zip(positions[checked], xy(lon_lat))) > .001:
                raise ValueError("Training grid and actual request coordinates differ")
            cell = fit["cells"][checked]
            if any(cell[field] != height for field, height in elevations_at(response, *lon_lat).items()):
                raise ValueError(f"Training height differs from cached response at {cell['x']}, {cell['z']}")
            checked += 1
    if checked != len(positions):
        raise ValueError("Training cell count differs from fitting responses")
    if len(positions) < 10:
        raise ValueError("Missing roof fitting coordinates")
    closest = min(max(abs(x-u),abs(z-v)) for x,z in positions for u,v in CENTRES)
    if closest <= MASK_HALF_WIDTH:
        raise ValueError(f"Roof fitting entered a reserved window ({closest} m in Chebyshev distance)")
    return dict(sample_count=len(positions), verified_fitting_response_rows=checked, nearest_fit_sample_chebyshev_m=closest,
                min_to_test_sample_lower_bound_m=closest - max(OFFSETS),
                verified_fitting_source_batches=len(fit["source_urls"]))


def level_limits(rows, groups, levels):
    """Upper bounds with freely reassigned levels; retain geography in the actual scores."""
    result = {}
    for group in ("roof", "roof_pixels"):
        reachable = 0
        outliers = {}
        for key in groups[group]:
            reference = rows[key]["reference_NGF_IGN69_m"]
            nearest = min(levels, key=lambda h: (abs(h-reference), h))
            distance = abs(nearest-reference)
            reachable += distance <= .5
            if group == "roof" and abs(rows[key]["after"]["error_m"]) > .5:
                outliers[key] = dict(reference_m=reference, nearest_level_m=nearest,
                                     minimum_absolute_error_m=round(distance, 3))
        result[group] = dict(count=len(groups[group]), maximum_within_50cm=reachable)
        if group == "roof":
            result[group]["outlying_centres"] = outliers
    return result


def run(original, flat, out, fetch, stage):
    base = recorded(original / "heights.json")
    city = recorded(original / "independent-heights.json")
    sites = {f"roof-level-{x}-{z}":(x,z) for x,z in CENTRES}
    cache = out / "reserved-altimetry"
    cache.mkdir(exist_ok=True, parents=True)
    partition = dict(road_test=("1098406", "1098407"), roof_test_xz_m=sites,
                     closed_box_half_width_m=MASK_HALF_WIDTH, offsets_m=OFFSETS,
                     high_local_relief_threshold_m=HIGH_LOCAL_RELIEF)
    dump(out / "control-sites.json", partition)
    roof, sources = roof_observations(cache, sites, fetch)
    if stage:
        print(f"Staged {len(roof)} roof windows; {len(sources)} MNS requests")
        return
    fit = recorded(out / "roof-samples.json")
    exclusion = check_training(out, fit)
    patches, groups = control_patches(base, city, roof)
    # The headline score compares the collider at the centre to the window median.
    # Separately intersect every one of the nine returned pixels at matching XY.
    # This retains breaks in highest surface which aggregation could hide.
    groups["roof_pixels"] = []
    for mode in ("locally_smooth","level_break"):
        groups[mode] = []
    for name, centre in sites.items():
        sample = roof[name]
        groups["level_break" if sample["MNS"]["spread_m"] >= HIGH_LOCAL_RELIEF else "locally_smooth"].append(name)
        for i,((dx,dz),h) in enumerate(zip(itertools.product(OFFSETS,repeat=2),sample["elevations_m"],strict=True)):
            key = f"{name}-sample-{i}"
            patches[key] = dict(lon_lat=map_point(centre[0]+dx,centre[1]+dz), MNS=dict(median_m=h))
            groups["roof_pixels"].append(key)
    versions = {"original": original, "before": flat, "after": out}
    scores, rows, summary = compare_surfaces(versions, patches, groups, roof)
    for name in roof:
        samples = [rows[f"{name}-sample-{i}"] for i in range(9)]
        for label in versions:
            heights = [row[label]["local_y_m"] for row in samples]
            rows[name][label]["window_relief_m"] = round(max(heights) - min(heights), 3)
    for group in ("roof", "locally_smooth", "level_break"):
        keys = groups[group]
        if keys:
            for label in versions:
                score = summary[group][label]
                score["mean_absolute_relief_error_m"] = round(sum(abs(
                    rows[k][label]["window_relief_m"] - roof[k]["MNS"]["spread_m"]) for k in keys)/len(keys), 3)
                score["within_50cm_count"] = sum(abs(rows[k][label]["error_m"]) <= .5 for k in keys)
    report = dict(summary=summary, groups=groups, observations=rows, split=partition, exclusion=exclusion,
                  shared_vertical_datum_m=scores["after"]["anchor_datum_IGN69_m"],
                  scene_sha256={k:v["scene_sha256"] for k,v in scores.items()},
                  roof_sources=sources, attribution=city["licence_by_source"],
                  fitting_file_sha256=hashlib.sha256((out / "roof-samples.json").read_bytes()).hexdigest(),
                  caveat="Roof MNS samples are withheld spatially from the fit and were kept undisclosed until the "
                         "profile was frozen. The need for multiple levels was identified on an earlier, separate grid. "
                         "The fit and these controls share the same roof, 2023 acquisition, and local coordinates. "
                         "The MNS describes highest visible material, including roof plant, parapets, lower terraces "
                         "or vegetation. A window spans 1.5 m. Level breaks are flagged when its range is >=1 m. "
                         "Roof pixel scores contain nine correlated samples per site; roof scores weight each site once. "
                         "Municipal and exposed surface controls are regressions using the preceding street checks.")
    profile = out / "roof-fit.json"
    if profile.exists():
        envelope = recorded(profile)
        if envelope["scene_sha256"] != report["scene_sha256"]["after"]:
            raise ValueError("Roof fitting levels refer to another checked scene")
        report["level_limits"] = level_limits(rows, groups, [r["level_IGN69_m"] for r in envelope["roof_levels"]])
    dump(out / "surface-check.json", report)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    for name in ("original", "flat", "out"):
        ap.add_argument(name,type=Path)
    ap.add_argument("--fetch",action="store_true")
    ap.add_argument("--stage-only",action="store_true")
    args = ap.parse_args()
    run(args.original, args.flat, args.out, args.fetch, args.stage_only)
