#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

"""Compare turning feet in complete walk cycles on the lower deck of Bir-Hakeim."""
import argparse
import csv
import json
import math
import statistics


def read(path):
    with open(path, newline="") as source:
        return [
            {key: float(value) if value else None for key, value in row.items()}
            for row in csv.DictReader(source)
        ]


def quietest_speed(rows, foot):
    points = [(r[foot + "_x"], r[foot + "_z"]) for r in rows]
    distances = [math.dist(a, b) for a, b in zip(points, points[1:])]
    # Sum arc lengths. A foot that slips away and returns still counts as moving.
    return min(sum(distances[i:i + 6]) for i in range(len(distances) - 5)) / 0.1


def compare(planned, clip):
    assert len(planned) == len(clip) == 600
    roots = ["tick", "root_x", "root_y", "root_z", "deck_y"]
    assert all(p[k] == c[k] for p, c in zip(planned, clip) for k in roots)
    assert all(r["root_y"] == r["deck_y"] and r["tick"] == i for i, r in enumerate(planned, 1))
    assert all(r["planned_phase"] is None for r in clip)
    wraps = [i for i in range(10, 600) if planned[i]["planned_phase"] < planned[i - 1]["planned_phase"]]
    assert len(wraps) >= 3
    travel = sum(math.hypot(b["root_x"] - a["root_x"], b["root_z"] - a["root_z"])
                 for a, b in zip(planned, planned[1:]))
    assert abs(travel - 599 * 1.4 / 60) < 0.001
    results = {}
    for name, rows in [("clip", clip), ("planned", planned)]:
        speeds = [quietest_speed(rows[i:j], foot)
                  for i, j in zip(wraps, wraps[1:]) for foot in ("left", "right")]
        results[name] = statistics.median(speeds)
    assert results["planned"] < results["clip"]
    # Choose the low frames once from the uncorrected clip for both runs.
    # Two consecutive samples must be in the bottom quarter of that foot's heights.
    low_frame_speeds = {"clip": [], "planned": []}
    for i, j in zip(wraps, wraps[1:]):
        for foot in ("left", "right"):
            heights = [r[foot + "_y"] for r in clip[i:j]]
            low = sorted(heights)[len(heights) // 4 - 1]
            for k in range(i + 1, j):
                if max(clip[k][foot + "_y"], clip[k - 1][foot + "_y"]) <= low:
                    for name, rows in [("clip", clip), ("planned", planned)]:
                        dx = rows[k][foot + "_x"] - rows[k - 1][foot + "_x"]
                        dz = rows[k][foot + "_z"] - rows[k - 1][foot + "_z"]
                        low_frame_speeds[name].append(60 * math.hypot(dx, dz))
    p95 = {name: sorted(v)[math.ceil(0.95 * len(v)) - 1] for name, v in low_frame_speeds.items()}
    assert p95["planned"] < p95["clip"]
    return {"complete_cycles": len(wraps) - 1, "root_travel_between_samples_m": travel,
            "deck_y_m": planned[0]["deck_y"], "median_quietest_100ms_speed_m_s": results,
            "paired_low_foot_intervals": len(low_frame_speeds["clip"]), "low_foot_p95_m_s": p95}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("planned", help="CSV from --walk-bridge --trace")
    parser.add_argument("clip", help="CSV from --walk-bridge --trace-clip")
    args = parser.parse_args()
    print(json.dumps(compare(read(args.planned), read(args.clip)), indent=2))
