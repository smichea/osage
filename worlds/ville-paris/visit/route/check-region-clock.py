#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Measure the live region clock and command stages across a controlled S5 interruption."""
import argparse
import json
import math
import runpy
from collections import defaultdict
from pathlib import Path

QUEUE = runpy.run_path(str(Path(__file__).with_name("check-walk-queue.py")))
stats = QUEUE["stats"]


def stages(samples, events, origin):
    inputs = {s["n"]: {"local": s["t"], "moving": bool(s["forward"])}
              for s in samples if s["kind"] == "physical" and s["numbered"]}
    last = 0
    for sample in samples:
        if sample["kind"] == "send":
            for n in range(last + 1, sample["n"] + 1):
                inputs[n]["send"] = sample["t"]
            last = max(last, sample["n"])
        elif sample["kind"] == "server" and sample["n"] in inputs:
            inputs[sample["n"]].setdefault("stamp", sample["server"])

    gateway = admitted = applied = 0
    ticks = defaultdict(list)
    for event in events:
        stamp = event["time"] - origin
        last = event["last"]
        if event["stage"] == "gateway":
            for n in range(gateway + 1, last + 1):
                inputs[n]["gateway"] = stamp
            gateway = max(gateway, last)
        elif event["stage"] == "queued":
            tail = event["applied"] + event["pending"]
            assert admitted <= tail <= max(admitted, last)
            for n in range(admitted + 1, tail + 1):
                inputs[n]["queued"] = stamp
                inputs[n]["depth"] = n - event["applied"] - 1
            admitted = tail
        elif event["stage"] == "applied":
            ticks[event["tick"]].append(stamp)
            assert event["first"] == applied + 1 and last - applied in (0, 1)
            if last > applied:
                inputs[last]["applied"] = stamp
                applied = last
    assert all(len(t) == 2 for t in ticks.values())
    assert sorted(inputs) == list(range(1, applied + 1)), "some numbered inputs never reached authority"
    return inputs, ticks


def phase(left, right, inputs, ticks):
    # Group latency by first local issuance; allow application after the phase ends.
    issued = [s for s in inputs.values() if left <= s["local"] < right and s["moving"]]
    ends = [times[-1] for _, times in sorted(ticks.items()) if left <= times[-1] < right]
    assert len(ends) > 2
    durations = [b - a for a, b in zip(ends, ends[1:])]
    durations_sorted = sorted(durations)

    def elapsed(a, b):
        return stats([s[b] - s[a] for s in issued if b in s])
    return dict(wall_s=round((right - left) / 1000, 3), ticks=len(ends),
                hz=round((len(ends) - 1) * 1000 / (ends[-1] - ends[0]), 3),
                tick_interval_ms=stats(durations),
                tick_interval_p99_ms=round(durations_sorted[math.ceil(.99 * len(durations)) - 1], 2),
                under_20ms=sum(d < 20 for d in durations), over_40ms=sum(d > 40 for d in durations),
                issued_moving=len(issued),
                send_to_gateway_ms=elapsed("send", "gateway"), gateway_to_queue_ms=elapsed("gateway", "queued"),
                queue_to_apply_ms=elapsed("queued", "applied"), send_to_stamp_ms=elapsed("send", "stamp"),
                ahead=stats([s["depth"] for s in issued]))


def analyse(directory, run, actors):
    oracle = run["oracle"]
    pose_file = directory / (oracle["transport"] + "-poses.json")
    assert QUEUE["digest"](pose_file) == run["samples_sha256"]
    trace = json.loads(pose_file.read_text())
    inputs, ticks = stages(trace["samples"], actors[int(oracle["actor"])], trace["timeOrigin"])
    start, = trace["starts"]
    cut, restored, released = (trace[k] for k in ("beforeCut", "restored", "released"))
    bounds = {"first_walk": (start["started"] + 500, start["stopped"] - 300),
              "restarted_walk": (start["restarted"] + 500, cut - 300),
              "interruption": (cut, restored), "recovery": (restored, released)}
    assert max(inputs) == oracle["final_ack"]
    held = [s for s in trace["samples"] if s["kind"] == "physical" and s["forward"]]
    cap = next(s for s in held if cut <= s["t"] < restored and s["n"] - s["ack"] == 48)
    resumed = next(s for s in held if s["t"] >= restored and s["n"] > cap["n"])
    return dict(transport=oracle["transport"], final_ack=max(inputs), stages_verified=len(inputs),
                phases={name: phase(a, b, inputs, ticks) for name, (a, b) in bounds.items()},
                restore_to_new_movement_ms=round(resumed["t"] - restored, 2),
                recovery_simultaneous_p95_m=oracle["recovery_same_time_p95_m"],
                final_capsule_error_m=oracle["final_capsule_error_m"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    directory = parser.parse_args().directory
    receipt = json.loads((directory / "receipt.json").read_text())
    assert receipt["complete"] and receipt["scope"]["fixed_walk_substeps"] == 2
    assert receipt["scope"]["long_walk"] and not receipt["scope"]["deadline_clock"]
    log = directory / "gateway.log"
    actors = QUEUE["server_trace"](log)
    runs = [analyse(directory, run, actors) for run in receipt["runs"]]
    print(json.dumps(dict(receipt_sha256=QUEUE["digest"](directory / "receipt.json"),
                          log_sha256=QUEUE["digest"](log), absolute=receipt["scope"].get("absolute_region_deadlines"),
                          runs=runs), indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
