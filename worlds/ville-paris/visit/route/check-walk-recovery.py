#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare the physical hold and catch-up of two real browser S5 runs."""
import argparse
import hashlib
import json
import math
from bisect import bisect_right
from pathlib import Path


def quantile(values):
    return sorted(values)[math.ceil(.95 * len(values)) - 1] if values else None


def measure(directory, row, require_drain):
    oracle = row["oracle"]
    path = directory / (oracle["transport"] + "-poses.json")
    raw = path.read_bytes()
    assert hashlib.sha256(raw).hexdigest() == row["samples_sha256"]
    trace = json.loads(raw)
    samples = trace["samples"]
    feet = [s for s in samples if s["kind"] == "physical"]
    poses = [s for s in samples if s["kind"] == "server"]
    display = [s for s in samples if s["kind"] == "display"]
    times = [s["t"] for s in feet]
    cut, restored, release = (trace[k] for k in ("beforeCut", "restored", "released"))
    cap = next(s for s in feet if s["t"] >= cut and s["n"] - s["ack"] == 48)
    new = next(s for s in feet if s["t"] > cap["t"] and s["n"] > cap["n"])
    physical_move = next((s for s in feet if s["t"] > cap["t"] and math.dist(s["p"], cap["p"]) > .012), None)
    shown_cap = next(s for s in display if s["t"] >= cap["t"])
    shown_move = next((s for s in display if s["t"] > shown_cap["t"] and math.dist(s["p"], shown_cap["p"]) > .012), None)
    full_ack = next(s for s in poses if s["n"] >= cap["n"])
    partial = {s["n"] for s in poses if cap["t"] < s["t"] < full_ack["t"] and cap["ack"] < s["n"] < cap["n"]}
    assert partial
    if require_drain:
        assert new["ack"] == cap["n"] and full_ack["t"] <= new["t"]
        assert all(s["n"] == cap["n"] for s in feet if cap["t"] < s["t"] < full_ack["t"])
    error = []
    previous = None
    for pose in poses:
        if previous == pose["n"]:
            continue
        previous = pose["n"]
        # Source times and arrival times are already relative to the tab's time origin.
        if not max(restored, new["t"]) <= pose["server"] < release:
            continue
        i = bisect_right(times, pose["server"]) - 1
        if i >= 0 and feet[i]["forward"]:
            error.append(math.dist(feet[i]["p"], pose["p"]))
    return dict(transport=oracle["transport"], cap_input=cap["n"], ack_on_first_new_step=new["ack"],
                partial_ack_count=len(partial), full_ack_after_link_ms=full_ack["t"]-restored,
                new_step_after_link_ms=new["t"]-restored, new_step_hold_ms=new["t"]-cap["t"],
                physical_hold_ms=physical_move and physical_move["t"]-cap["t"],
                camera_hold_ms=shown_move and shown_move["t"]-shown_cap["t"],
                resumed_walking_samples=len(error), resumed_same_time_p95_m=quantile(error),
                recovery_same_time_p95_m=oracle["recovery_same_time_p95_m"],
                ordinary_same_time_p95_m=oracle["same_time_p95_m"], final_ack=oracle["final_ack"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path, help="Single drained run or the baseline of a pair")
    parser.add_argument("after", type=Path, nargs="?", help="Drained run for a matched before/after comparison")
    args = parser.parse_args()
    directories = {"after": args.before} if args.after is None else {"before": args.before, "after": args.after}
    receipts = {name: json.loads((path / "receipt.json").read_bytes()) for name, path in directories.items()}
    if args.after is not None:
        for key in ("server_binary_sha256", "manifest_sha256", "seed", "browser", "scope"):
            assert receipts["before"][key] == receipts["after"][key], key
    comparison = {}
    for name, directory in directories.items():
        receipt = receipts[name]
        assert receipt["complete"] and len(receipt["runs"]) == 2
        rows = [measure(directory, row, name == "after") for row in receipt["runs"]]
        assert {row["transport"] for row in rows} == {"websocket", "webtransport"}
        comparison[name] = rows
    print(json.dumps(comparison, indent=2))


if __name__ == "__main__":
    main()
