#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check delivered, source-identified pavement polygons and ground points at each Grenelle transect."""

import argparse
import hashlib
import itertools
import json
import math
from pathlib import Path

from pilot_crop import projected
from quay_acquisition import closest, deck_spans, inside, write

SURVEYED = {"classified-floor", "surveyed-floor"}


def en(p):
    if len(p) != 2:
        raise ValueError("expected horizontal coordinate pair; use height_m for normal heights")
    lon, lat = p
    if not (-180 <= lon <= 180 and -90 < lat < 90):
        raise ValueError("invalid geographic position")
    return projected(lon, lat)


def intervals(a, b, rings):
    """Interior intervals with two observed edges on the *finite* transect. Respect polygon holes."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    cuts = set()
    for ring in rings:
        for p, q in itertools.pairwise(ring):
            ex, ey = q[0] - p[0], q[1] - p[1]
            det = dx * ey - dy * ex
            if abs(det) < 1e-10:
                continue
            px, py = p[0] - a[0], p[1] - a[1]
            t = (px * ey - py * ex) / det
            u = (px * dy - py * dx) / det
            if 0 <= u <= 1 and 0 <= t <= 1:
                cuts.add(round(t, 12))
    hits = sorted(cuts)
    return [
        (p, q)
        for p, q in itertools.pairwise(hits)
        if inside((a[0] + dx * (p + q) / 2, a[1] + dy * (p + q) / 2), rings)
    ]


def parse_package(index_path, plan):
    index = json.loads(index_path.read_bytes())
    if index["visit_manifest_sha256"] != plan["manifest_sha256"]:
        raise ValueError("delivery belongs to a different visit")
    surfaces, samples, ids = {}, [], set()
    for ds in index["datasets"]:
        if not all(isinstance(ds.get(k), str) and ds[k].strip() for k in ("source", "edition", "licence")):
            raise ValueError("source, edition and licence are required")
        if ds["horizontal"] != "OGC:CRS84" or ds["role"] not in {"pavement", "height"}:
            raise ValueError("expected OGC:CRS84 source geometry and a pavement or height role")
        if ds["role"] == "height" and ds.get("vertical") != "NGF-IGN69":
            raise ValueError("height delivery needs an explicit NGF-IGN69 vertical reference")
        base = index_path.parent.resolve()
        path = (base / ds["file"]).resolve()
        if not path.is_relative_to(base):
            raise ValueError("source file outside delivery")
        raw = path.read_bytes()
        if hashlib.sha256(raw).hexdigest() != ds["sha256"]:
            raise ValueError("delivery digest mismatch")
        features = json.loads(raw)
        if features["type"] != "FeatureCollection" or "crs" in features:
            raise ValueError("delivery requires RFC 7946 longitude/latitude geometries")
        for f in features["features"]:
            key, props, g = f["id"], f["properties"], f["geometry"]
            identity = (ds["sha256"], key)
            if not isinstance(key, str) or identity in ids:
                raise ValueError("duplicate or invalid feature ID within source")
            ids.add(identity)
            axis = props["alignment"]
            if not key.strip() or axis not in plan["stations"]:
                raise ValueError("source ID or target alignment missing")

            if ds["role"] == "pavement":
                if props["pedestrian_access"] is not True or g["type"] not in ("Polygon", "MultiPolygon"):
                    raise ValueError("expected a distinct, source-supported pedestrian surface")
                polygons = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
                if not polygons:
                    raise ValueError("empty pavement geometry")
                for poly in polygons:
                    if not poly or any(
                        len(r) < 4 or r[0] != r[-1] or len({tuple(p) for p in r}) < 3 for r in poly
                    ):
                        raise ValueError("incomplete pavement ring")
                surfaces[identity] = (axis, [[[en(p) for p in ring] for ring in poly] for poly in polygons])
            else:
                if (
                    g["type"] != "Point"
                    or not math.isfinite(props["height_m"])
                    or props["height_m"] in (-9999, ds.get("nodata"))
                    or props["method"] not in SURVEYED | {"raster-MNT"}
                ):
                    raise ValueError("expected a finite normal height on a declared floor sample")
                if "access_order" in props and (type(props["access_order"]) is not int or props["access_order"] < 0):
                    raise ValueError("access_order must be a nonnegative integer")
                samples.append(
                    {
                        "id": key,
                        "axis": axis,
                        "xy": en(g["coordinates"]),
                        "surface": (props["surface_sha256"], props["surface_id"]),
                        "method": props["method"],
                        "height_m": props["height_m"],
                        "dataset_sha256": ds["sha256"],
                        "level_reference": props.get("level_reference"),
                        "access_order": props.get("access_order"),
                    }
                )
    return surfaces, samples


def section_samples(ends, hits, radius):
    a, b = ends
    width = math.dist(a, b)
    targets = (a, ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), b)
    near = []
    for target in targets:
        located = {}
        for h in hits:
            distance = math.dist(h["xy_en_m"], target)
            if distance <= radius:
                located.setdefault(tuple(h["xy_en_m"]), dict(**h, distance_to_target_m=distance))
        near.append(sorted(located.values(), key=lambda h: h["distance_to_target_m"]))

    # Three different observed locations must run in transect order. Keep at most three alternatives per target.
    def along(h):
        x, y = h["xy_en_m"]
        return ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / width

    choices = (
        triple
        for triple in itertools.product(*(ns[:3] for ns in near))
        if along(triple[0]) < along(triple[1]) < along(triple[2])
    )
    triple = min(choices, key=lambda t: sum(h["distance_to_target_m"] for h in t), default=None)
    selected = triple or [ns[0] if ns else None for ns in near]
    section = {
        name: {"target_en_m": point, "observation": h}
        for name, point, h in zip(("edge_0", "midpoint", "edge_1"), targets, selected)
    }
    values = {}
    for h in hits:
        values.setdefault(tuple(h["xy_en_m"]), set()).add(h["height_m"])
    crossfall = (
        None
        if triple is None or any(len(levels) > 1 for levels in values.values())
        else (triple[2]["height_m"] - triple[0]["height_m"]) / (along(triple[2]) - along(triple[0]))
    )
    return section, crossfall


def identified_floor(h):
    ref = h.get("level_reference")
    return h["method"] in SURVEYED and isinstance(ref, str) and bool(ref.strip())


def longitudinal(previous, current, surfaces, deck=()):
    """Measure a forward chord between two qualified midpoint observations."""
    if current["station_m"] != previous["station_m"] + 1:
        return {"state": "station-gap"}
    if any(row["state"] != "three-point-section" for row in (previous, current)):
        return {"state": "incomplete-sections"}
    left, right = previous["candidates"][0], current["candidates"][0]

    def key(candidate):
        return candidate["surface_dataset_sha256"], candidate["surface_id"], candidate["polygon_index"]

    if key(left) != key(right):
        return {"state": "different-pavement"}
    digest, feature, index = key(left)
    rings = surfaces[digest, feature][1][index]
    start, end = (c["section_samples"]["midpoint"] for c in (left, right))
    a, b = start["observation"], end["observation"]
    p, q = a["xy_en_m"], b["xy_en_m"]
    direction = [y - x for x, y in zip(start["target_en_m"], end["target_en_m"])]
    if sum((y - x) * d for x, y, d in zip(p, q, direction)) <= 0:
        return {"state": "no-forward-run"}

    if deck_spans(p, q, deck) and not all(map(identified_floor, (a, b))):
        return {"state": "unidentified-floor"}
    return measured_chord(a, b, rings)


def measured_chord(a, b, rings):
    p, q = a["xy_en_m"], b["xy_en_m"]
    if math.dist(p, q) == 0:
        return {"state": "no-horizontal-run"}
    # A chord touching any ring (including a hole or collinear edge)
    # cannot establish a strictly interior pavement segment.
    def side(u, v, point):
        return (v[0] - u[0]) * (point[1] - u[1]) - (v[1] - u[1]) * (point[0] - u[0])

    for ring in rings:
        for u, v in itertools.pairwise(ring):
            if any(max(p[k], q[k]) < min(u[k], v[k]) or max(u[k], v[k]) < min(p[k], q[k]) for k in (0, 1)):
                continue
            if side(p, q, u) * side(p, q, v) <= 0 and side(u, v, p) * side(u, v, q) <= 0:
                return {"state": "boundary-contact"}
    if not all(inside(point, rings) for point in (p, q)):
        return {"state": "outside-pavement"}
    run = math.dist(p, q)
    rise = b["height_m"] - a["height_m"]
    return {
        "state": "measured-chord",
        "horizontal_m": run,
        "rise_m": rise,
        "grade_m_per_m": rise / run,
        "observations": [{"dataset_sha256": h["dataset_sha256"], "id": h["id"]} for h in (a, b)],
    }


def access_profile(transition, first, surfaces, samples, radius):
    """Report source-backed chords from a tested approach to the station-zero midpoint."""
    ordered = [s for s in samples if s["axis"] == first["alignment"] and s.get("access_order") is not None]
    ordered.sort(key=lambda s: s["access_order"])
    ties = {mode: replay["tie"] for mode, replay in transition.get("capsule", {}).items() if replay.get("tie")}
    report = dict(point_count=len(ordered), available_ties=list(ties), chords=[])
    if not ordered:
        return dict(report, state="missing-access-observations")
    if len(ordered) < 2 or [s["access_order"] for s in ordered] != list(range(len(ordered))):
        return dict(report, state="incomplete-or-ambiguous-order")
    if first["station_m"] != 0 or first["state"] != "three-point-section":
        return dict(report, state="missing-start-section")
    candidate, = first["candidates"]
    surface = candidate["surface_dataset_sha256"], candidate["surface_id"]
    rings = surfaces[surface][1][candidate["polygon_index"]]
    midpoint = candidate["section_samples"]["midpoint"]["observation"]
    last = ordered[-1]
    if (last["dataset_sha256"], last["id"]) != (midpoint["dataset_sha256"], midpoint["id"]):
        return dict(report, state="different-midpoint")

    heights = {}
    for h in samples:
        if h["axis"] == first["alignment"] and h["surface"] == surface and h["method"] in SURVEYED:
            heights.setdefault(tuple(h["xy"]), set()).add(h["height_m"])
    for h in ordered:
        if h["surface"] != surface:
            return dict(report, state="different-pavement", order=h["access_order"])
        if not identified_floor(h):
            return dict(report, state="unidentified-floor", order=h["access_order"])
        if len(heights[tuple(h["xy"])]) != 1:
            return dict(report, state="conflicting-heights", order=h["access_order"])

    points = [dict(xy_en_m=h["xy"], height_m=h["height_m"], id=h["id"], dataset_sha256=h["dataset_sha256"],
                   level_reference=h["level_reference"], method=h["method"]) for h in ordered]
    report["points"] = points
    for i, (a, b) in enumerate(itertools.pairwise(points)):
        chord = measured_chord(a, b, rings)
        report["chords"].append(dict(from_order=i, to_order=i+1, **chord))
        if chord["state"] != "measured-chord":
            return dict(report, state=chord["state"], order=i)
    report["longest_chord_m"] = max(c["horizontal_m"] for c in report["chords"])
    report["horizontal_m"] = sum(c["horizontal_m"] for c in report["chords"])
    if not ties:
        return dict(report, state="missing-model-tie")
    comparisons = {}
    for mode, tie in ties.items():
        sample = tie["sample"]
        if sample["clearance"] is None:
            continue
        model_height = transition["model_access"]["origin_height_m"] + sample["y"] - sample["clearance"]
        comparisons[mode] = dict(horizontal_m=math.dist(tie["en_m"], points[0]["xy_en_m"]),
                                 support=sample["support"], model_height_m=model_height,
                                 observed_minus_model_m=points[0]["height_m"] - model_height)
    report["tie_comparisons"] = comparisons
    if not any(row["horizontal_m"] <= radius for row in comparisons.values()):
        return dict(report, state="outside-tie-radius")
    return dict(report, state="profile-for-review")


def assess(plan, surfaces, samples, radius_m):
    if not math.isfinite(radius_m) or radius_m <= 0:
        raise ValueError("a positive ground search radius is required")
    if samples and "road_deck_faces_en_m" not in plan:
        raise ValueError("regenerate the acquisition worksheet with road deck faces before assessing heights")
    deck = plan.get("road_deck_faces_en_m", [])
    on_deck = {tuple(h["xy"]) for h in samples if deck_spans(h["xy"], h["xy"], deck)}
    rows, access = [], {}
    for axis, stations in plan["stations"].items():
        previous = None
        for s in stations:
            a, b = s["transect_en_m"]
            candidates = []
            for identity, (level, polygons) in surfaces.items():
                if level != axis:
                    continue
                for index, poly in enumerate(polygons):
                    for lo, hi in intervals(a, b, poly):
                        ends = [(a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])) for t in (lo, hi)]
                        # Keep the original centre rule. A separate side interval can
                        # intersect the bridge even when the centre misses it.
                        spans = deck_spans(*ends, deck)
                        require_level = s["road_deck_overlap"] or bool(spans)
                        hits = []
                        for obs in samples:
                            if obs["axis"] != axis or obs["surface"] != identity:
                                continue
                            at_edge = any(
                                math.dist(obs["xy"], closest(obs["xy"], u, v)) < 1e-6
                                for ring in poly
                                for u, v in itertools.pairwise(ring)
                            )
                            if not inside(obs["xy"], poly) and not at_edge:
                                continue
                            if (require_level or tuple(obs["xy"]) in on_deck) and not identified_floor(obs):
                                continue
                            distance = math.dist(obs["xy"], closest(obs["xy"], *ends))
                            if distance <= radius_m:
                                hits.append(
                                    {
                                        "id": obs["id"],
                                        "xy_en_m": obs["xy"],
                                        "height_m": obs["height_m"],
                                        "method": obs["method"],
                                        "distance_m": distance,
                                        "dataset_sha256": obs["dataset_sha256"],
                                        "level_reference": obs["level_reference"],
                                    }
                                )
                        section, crossfall = section_samples(ends, hits, radius_m)
                        if crossfall is not None:
                            triple = [point["observation"] for point in section.values()]
                            require_level = require_level or any(
                                deck_spans(p["xy_en_m"], q["xy_en_m"], deck)
                                for p, q in itertools.combinations(triple, 2)
                            )
                            if require_level and not all(map(identified_floor, triple)):
                                crossfall = None
                        candidates.append(
                            {
                                "surface_id": identity[1],
                                "surface_dataset_sha256": identity[0],
                                "polygon_index": index,
                                "edges_en_m": ends,
                                "transect_width_m": math.dist(*ends),
                                "road_deck_spans_m": spans,
                                "level_reference_required": require_level,
                                "height_evidence": hits,
                                "section_samples": section,
                                "crossfall_estimate_m_per_m": crossfall,
                            }
                        )
            state = (
                "missing-edges"
                if not candidates
                else "ambiguous-edges"
                if len(candidates) > 1
                else (
                    "three-point-section"
                    if candidates[0]["crossfall_estimate_m_per_m"] is not None
                    else "partial-floor"
                    if candidates[0]["height_evidence"]
                    else "missing-floor"
                )
            )
            row = {"alignment": axis, "station_m": s["station_m"], "state": state, "candidates": candidates}
            row["longitudinal_from_previous"] = longitudinal(previous, row, surfaces, deck) if previous else None
            rows.append(row)
            previous = row
            if s["station_m"] == 0:
                access[axis] = access_profile(plan.get("transitions", {}).get(axis, {}), row, surfaces, samples, radius_m)
    return {
        "visit_manifest_sha256": plan["manifest_sha256"],
        "height_search_radius_m": radius_m,
        "stations": rows,
        "access_transitions": access,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path)
    parser.add_argument("delivery", type=Path, help="local JSON dataset index")
    parser.add_argument("out", type=Path)
    parser.add_argument("--radius-m", type=float, default=0.5, help="ground sample search radius (default 0.5 m)")
    args = parser.parse_args()
    plan = json.loads(args.plan.read_bytes())
    surfaces, samples = parse_package(args.delivery, plan)
    write(args.out, assess(plan, surfaces, samples, args.radius_m))


if __name__ == "__main__":
    main()
