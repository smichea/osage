#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Measure real walking speed, input batching and the two-slot FIFO bound in the fixed Paris region."""
import argparse
import json
import math
import runpy
from bisect import bisect_right
from collections import defaultdict
from pathlib import Path

QUEUE = runpy.run_path(str(Path(__file__).with_name("check-walk-queue.py")))
IDLE = runpy.run_path(str(Path(__file__).with_name("check-walk-idle.py")))


def service(events, origin, cut):
    stages = {}
    slots = defaultdict(list)
    tail = 0
    unfinished = {e["tick"] for e in events if e["stage"] == "applied" and e["time"] - origin >= cut}
    for event in events:
        stamp = event["time"] - origin
        if stamp >= cut or event.get("tick") in unfinished:
            continue
        if event["stage"] == "queued":
            last = event["applied"] + event["pending"]
            for n in range(tail + 1, last + 1):
                stages[n] = {"admitted": event["tick"]}
            tail = last
        elif event["stage"] == "applied":
            slots[event["tick"]].append(stamp)
            for n in range(event["first"], event["last"] + 1):
                stages[n]["applied"] = event["tick"]
    assert all(len(times) == 2 for times in slots.values())
    earliest = {}
    for n, stage in sorted(stages.items()):
        if "applied" in stage:
            earliest[n] = max(stage["admitted"], earliest.get(n - 2, -2) + 1)
            assert earliest[n] == stage["applied"], (n, stage, earliest[n])
    return slots, earliest


def horizontal_speed(points, time_key):
    first, last = points[0], points[-1]
    distance = math.hypot(last["p"][0] - first["p"][0], last["p"][2] - first["p"][2])
    return distance / ((last[time_key] - first[time_key]) / 1000)


def batches(samples, left, right):
    result = []
    steps = 0
    for event in samples:
        if event["t"] >= right:
            break
        if event["kind"] == "physical" and event["numbered"]:
            steps += 1
        if event["kind"] == "send":
            if left <= event["t"] and steps:
                result.append(steps)
            steps = 0
    return result


def analyse(directory, run, events):
    oracle = run["oracle"]
    path = directory / (oracle["transport"] + "-poses.json")
    assert QUEUE["digest"](path) == run["samples_sha256"]
    # A saturated trial may still be retransmitting while stationary.
    # Report this separately and require that the final issued number was acknowledged.
    idle = IDLE["analyse"](path, oracle, events, True, False)
    assert idle["final_ack"] == idle["final_issued"]
    rows = {}
    QUEUE["measure"](path, oracle, events, True, rows)
    raw = json.loads(path.read_text())
    slots, earliest = service(events, raw["timeOrigin"], raw["beforeCut"])
    samples = raw["samples"]
    physical = [s for s in samples if s["kind"] == "physical"]
    times = [s["t"] for s in physical]
    poses = [s for s in samples if s["kind"] == "server"]
    beginnings = [b for a, b in zip(physical, physical[1:])
                  if b["forward"] and not a["forward"] and b["t"] < raw["beforeCut"]]
    assert len(beginnings) == 2
    trigger, = raw["starts"]
    legs = []
    for start, end in zip(beginnings, (trigger["stopped"], raw["beforeCut"])):
        left, right = start["t"] + 500, end - 300
        seconds = (right - left) / 1000
        assert seconds > 6.5
        held = [s for s in physical if left <= s["t"] < right and s["forward"]]
        issued = [s for s in held if s["numbered"]]
        assert [s["n"] for s in issued] == list(range(issued[0]["n"], issued[0]["n"] + len(issued)))
        matched = [rows[s["n"]] for s in issued if s["n"] in rows]
        censored = [raw["beforeCut"] - s["t"] for s in issued if s["n"] not in rows]
        snapshots = list({p["n"]: p for p in poses if left <= p["server"] < right}.values())
        ticks = sum(left <= t[-1] < right for t in slots.values())
        consumed = sum(left <= slots[tick][-1] < right for tick in earliest.values())
        sizes = batches(samples, left, right)
        errors = []
        for snapshot in snapshots:
            index = bisect_right(times, snapshot["server"]) - 1
            if index >= 0 and physical[index]["forward"]:
                errors.append(math.dist(physical[index]["p"], snapshot["p"]))
        legs.append(dict(
            duration_s=round(seconds, 3), issued=len(issued), issued_per_s=round(len(issued) / seconds, 2),
            local_horizontal_mps=round(horizontal_speed(issued, "t"), 3),
            authority_horizontal_mps=round(horizontal_speed(snapshots, "server"), 3),
            region_ticks=ticks, region_hz=round(ticks / seconds, 2), service_slots=2 * ticks, consumed=consumed,
            unused_slots=2 * ticks - consumed, suppressed_moving_samples=len(held) - len(issued),
            censored_at_cut=len(censored), censored_min_age_ms=round(min(censored), 1) if censored else None,
            minimum_added_outstanding=len(issued) - 2 * ticks, actual_added_outstanding=len(issued) - consumed,
            batch=QUEUE["stats"](sizes), multi_sample_callbacks=sum(size > 1 for size in sizes), callbacks=len(sizes),
            waits=QUEUE["stats"]([s["queue_to_apply_ms"] for s in matched]),
            depth=QUEUE["stats"]([s["queued_ahead"] for s in matched]),
            send_to_stamp=QUEUE["stats"]([s["send_to_stamp_ms"] for s in matched if "send_to_stamp_ms" in s]),
            simultaneous_error_m=QUEUE["stats"](errors)))
    return dict(transport=oracle["transport"], matched_fifo_predictions=len(earliest),
                idle_windows=[dict(numbered=m["last_idle_numbered"], submissions=m["last_idle_submissions"])
                              for m in idle["movements"]],
                last_issued=idle["final_issued"], last_ack=idle["final_ack"], legs=legs)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    root = parser.parse_args().directory
    receipt = json.loads((root / "receipt.json").read_text())
    assert receipt["complete"] and receipt["scope"]["long_walk"] and receipt["scope"]["confirmed_idle"]
    assert receipt["scope"]["fixed_walk_substeps"] == 2
    events = QUEUE["server_trace"](root / "gateway.log")
    runs = [analyse(root, run, events[int(run["oracle"]["actor"])]) for run in receipt["runs"]]
    print(json.dumps(dict(receipt_sha256=QUEUE["digest"](root / "receipt.json"),
                          stage_log_sha256=QUEUE["digest"](root / "gateway.log"), runs=runs), indent=2))


if __name__ == "__main__":
    main()
