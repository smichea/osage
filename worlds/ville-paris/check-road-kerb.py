#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Audit the admitted bridge surface and independently replay the engineering strip contacts."""

import argparse
import json
import math
import runpy
from itertools import combinations
from pathlib import Path

HERE = Path(__file__).resolve().parent
triangle_error = runpy.run_path(str(HERE / "check-road-braking.py"))["triangle_error"]
load_manifest = runpy.run_path(str(HERE / "check-road-wheel-view.py"))["load_manifest"]


def require(value, message):
    if not value:
        raise ValueError(message)


def cross(a, b):
    return a[0] * b[1] - a[1] * b[0]


def sub(a, b):
    return a[0] - b[0], a[1] - b[1]


def edges(points):
    return zip(points, points[1:] + points[:1], strict=True)


def weights(p, face):
    a, b, c = face
    u, v, w = sub(b, a), sub(c, a), sub(p, a)
    area = cross(u, v)
    s, t = cross(w, v) / area, cross(u, w) / area
    return 1 - s - t, s, t


def overlaps(a, b):
    # The height difference between two planar facets is affine. Its extrema
    # over their convex intersection occur at these vertices or edge crossings.
    for source, other in ((a, b), (b, a)):
        for p in source:
            if min(weights(p, other)) >= -1e-8:
                yield p
    for p, q in edges(a):
        for r, s in edges(b):
            u, v = sub(q, p), sub(s, r)
            det = cross(u, v)
            if abs(det) < 1e-10:
                continue
            t = cross(sub(r, p), v) / det
            f = cross(sub(r, p), u) / det
            if 0 <= t <= 1 and 0 <= f <= 1:
                yield p[0] + t * u[0], p[1] + t * u[1]


def max_seam(faces):
    projections = [[(x, z) for x, _, z in face] for face in faces]
    bounds = [
        (
            min(x for x, _ in f),
            max(x for x, _ in f),
            min(z for _, z in f),
            max(z for _, z in f),
        )
        for f in projections
    ]
    largest = 0.0
    pairs = 0
    for i, j in combinations(range(len(faces)), 2):
        a, b = bounds[i], bounds[j]
        if (
            a[1] < b[0] - 1e-8
            or b[1] < a[0] - 1e-8
            or a[3] < b[2] - 1e-8
            or b[3] < a[2] - 1e-8
        ):
            continue
        corners = list(overlaps(projections[i], projections[j]))
        if corners:
            pairs += 1
        for corner in corners:
            h = [
                sum(
                    w * p[1]
                    for w, p in zip(
                        weights(corner, projections[n]), faces[n], strict=True
                    )
                )
                for n in (i, j)
            ]
            largest = max(largest, abs(h[0] - h[1]))
    return largest, pairs


def bridge(path):
    inputs = load_manifest(path)
    source = json.loads(inputs["contact"])
    role = json.loads(inputs["roadVehicle"])["collider"]
    require(role == "collider/road", "unexpected vehicle surface")
    (mesh,) = [s for s in source["shapes"] if s["name"] == role]
    points = list(zip(*[iter(mesh["positions"])] * 3, strict=True))
    faces = [
        [points[n] for n in f] for f in zip(*[iter(mesh["indices"])] * 3, strict=True)
    ]
    tops = []
    sides = []
    undersides = 0
    max_grade = 0.0
    for face in faces:
        a, b, c = face
        u = [x - y for x, y in zip(b, a, strict=True)]
        v = [x - y for x, y in zip(c, a, strict=True)]
        nx, ny, nz = (
            u[1] * v[2] - u[2] * v[1],
            u[2] * v[0] - u[0] * v[2],
            u[0] * v[1] - u[1] * v[0],
        )
        require(math.hypot(nx, ny, nz) > 0, "zero-area road facet")
        if ny > 0:
            tops.append(face)
            max_grade = max(max_grade, math.hypot(nx, nz) / ny)
        elif ny < 0:
            undersides += 1
        else:
            depth = [abs(p[1] - q[1]) for p, q in edges(face) if p[0::2] == q[0::2]]
            require(len(depth) == 1, "unrecognized vertical facet")
            sides.extend(depth)
    jump, pairs = max_seam(tops)
    require(
        (len(tops), undersides, len(sides)) == (228, 20, 44),
        "road triangulation changed; review coverage",
    )
    require(
        all(abs(d - 1.60) < 1e-5 for d in sides) and max_grade < 0.063 and jump < 0.001,
        "unclassified vertical relief",
    )
    return {
        "manifest": path.stem,
        "scene": source["scene_sha256"],
        "top_faces": len(tops),
        "undersides": undersides,
        "vertical_faces": len(sides),
        "vertical_depth_range_m": [min(sides), max(sides)],
        "top_pairs_with_common_projected_points": pairs,
        "max_seam_m": jump,
        "max_grade_percent": 100 * max_grade,
    }


def engineering(data):
    require(
        data["fixed_hz"] == 60 and data["fresh_admissions_identical"] is True,
        "missing repeat",
    )
    start, end, height = data["profile_z_start_end_height_m"]
    require(
        max(
            abs(start - 2.15),
            abs(end - 4.65),
            abs(height - 0.15),
            abs(data["width_x_m"] - 4),
        )
        < 1e-5,
        "incorrect strip",
    )
    cases = data["cases"]
    require(
        [(c["raised"], c["approach_angle_deg"]) for c in cases]
        == [(False, 0), (True, 0), (True, 5)],
        "incorrect controls",
    )
    results = []
    for case in cases:
        raised = case["raised"]
        faces = case["triangles_m"]
        require(len(faces) == (12 if raised else 2), "incorrect fixture triangle count")
        states = case["states"]
        require(
            len(states) > 302
            and [s["tick"] for s in states] == list(range(len(states))),
            "incomplete physical trace",
        )
        require(
            math.hypot(*states[120]["velocity_m_s"]) < 0.005
            and states[-181]["center_m"][2] > 7,
            "incomplete drive",
        )
        require(
            all(
                math.hypot(*s["velocity_m_s"]) < 0.005 and all(s["wheel_contacts"])
                for s in states[-60:]
            ),
            "did not settle",
        )
        first = [None] * 4
        last = [None] * 4
        hit_error = 0.0
        hits = 0
        for s in states:
            slots = [
                s[key]
                for key in (
                    "support_triangles",
                    "wheel_contacts",
                    "wheel_points_m",
                    "wheel_loads_n",
                )
            ]
            require(all(len(v) == 4 for v in slots), "omitted wheel")
            for i, (index, contact, p, load) in enumerate(zip(*slots, strict=True)):
                require(
                    len(p) == 3
                    and all(map(math.isfinite, p))
                    and math.isfinite(load)
                    and load >= 0,
                    "invalid wheel point/load",
                )
                require((index is not None) == contact, "inconsistent wheel contact")
                if index is None:
                    continue
                require(
                    index in range(4 if raised else 2), "wheel recorded a vertical face"
                )
                error = triangle_error(p, faces[index])
                require(error < 0.001, "wheel outside its finite triangle")
                hit_error = max(error, hit_error)
                hits += 1
                if index >= 2:
                    require(
                        start - 0.001 <= p[2] <= end + 0.001
                        and abs(p[1] - height) < 0.001
                        and last[i] is None,
                        "invalid raised contact",
                    )
                    if first[i] is None:
                        first[i] = s["tick"]
                else:
                    require(abs(p[1]) < 0.001, "invalid road height")
                    if first[i] is not None and last[i] is None and p[2] > end:
                        last[i] = s["tick"]
        require(
            first == case["top_first_tick"] and last == case["road_after_top_tick"],
            "wheel entry/exit mismatch",
        )
        if raised:
            require(
                all(t is not None for t in first + last)
                and max(first[:2]) < min(first[2:])
                and max(last[:2]) < min(last[2:]),
                "incomplete axle sequence",
            )
        drive = states[121:-180]
        rise = max(s["center_m"][1] for s in drive) - states[120]["center_m"][1]
        require(
            abs(rise - case["max_chassis_rise_m"]) < 1e-5, "incorrect chassis excursion"
        )
        results.append(
            {
                "angle_deg": case["approach_angle_deg"],
                "raised": raised,
                "hits": hits,
                "max_hit_error_m": hit_error,
                "rise_m": rise,
                "first_top_ticks": first,
                "first_road_after_ticks": last,
            }
        )
    return results


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("vehicle_manifest", type=Path)
    ap.add_argument("engineering_trace", type=Path)
    args = ap.parse_args()
    # Adjacent tops at unequal elevations: a missing riser must not hide a step.
    low = [(0, 0, 0), (0, 0, 1), (1, 0, 0)]
    high = [(1, 0.15, 0), (0, 0.15, 1), (1, 0.15, 1)]
    jump, pairs = max_seam([low, high])
    require(pairs == 1 and abs(jump - 0.15) < 1e-10, "discontinuity control failed")
    print(
        json.dumps(
            {
                "bridge": bridge(args.vehicle_manifest),
                "engineering": engineering(
                    json.loads(args.engineering_trace.read_text())
                ),
            },
            indent=2,
            allow_nan=False,
        )
    )
