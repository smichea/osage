#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Attribute same-time walking error to numbered commands still in transit or awaiting service."""
import argparse
from bisect import bisect_right
from collections import Counter
import json
import math
from pathlib import Path
import runpy
from statistics import mean

REGION = runpy.run_path(str(Path(__file__).with_name("check-region-clock.py")))
QUEUE = REGION["QUEUE"]
SPEED = 1.4
STEP_CM = 100 * SPEED / 60
STAGES = ("local", "network", "poll", "fifo", "applied_after_snapshot")


def p95(values):
    return sorted(values)[math.ceil(.95 * len(values)) - 1]


def measure(snapshot, at, issued, inputs, latest_state):
    n, stamp = snapshot["n"], snapshot["server"]
    local, arrival = at(stamp), at(snapshot["t"])
    if n > local["n"] or n not in issued or arrival["n"] < local["n"]:
        return None
    # W is the only translation key in this fixture. Reject stops and turns
    # anywhere on either comparison path, including the published sequence.
    heading = issued[n]["heading"]
    if not all(issued[i]["forward"] == 1 and issued[i]["heading"] == heading
               for i in range(n, arrival["n"] + 1)):
        return None
    counts = Counter()
    for i in range(n + 1, local["n"] + 1):
        command = inputs[i]
        stage = next((name for name, end in zip(STAGES, ("send", "gateway", "queued", "applied"))
                      if command[end] > stamp), "applied_after_snapshot")
        counts[stage] += 1
    ahead = local["n"] - n
    assert sum(counts.values()) == ahead
    dx, dy, dz = (a - b for a, b in zip(local["p"], snapshot["p"]))
    unit_x, unit_z = -math.sin(heading), -math.cos(heading)
    projected_cm = 100 * (dx * unit_x + dz * unit_z)
    seq_cm = ahead * STEP_CM
    age_ms = stamp - issued[n]["t"]
    revised = latest_state(stamp)
    revised_error = 100 * math.dist(revised["p"], snapshot["p"])
    arrival_count = arrival["n"] - local["n"]
    return dict(error_cm=100 * math.hypot(dx, dy, dz), projected_cm=projected_cm,
                sequence_cm=seq_cm, wall_cm=age_ms * SPEED / 10, latest_state_cm=revised_error,
                vector_residual_cm=100 * math.hypot(dx - unit_x * seq_cm / 100, dy, dz - unit_z * seq_cm / 100),
                historical_cm=100 * math.dist(issued[n]["p"], snapshot["p"]),
                sequence=n,
                arrival_cm=100 * math.dist(arrival["p"], snapshot["p"]),
                arrival_extra_cm=arrival_count * STEP_CM, return_ms=snapshot["t"] - stamp,
                local_sample_age_ms=stamp - local["t"], published_input_age_ms=age_ms,
                counts=counts)


def summary(rows):
    cutoff = p95([r["error_cm"] for r in rows])
    tail = [r for r in rows if r["error_cm"] >= cutoff]
    def times(key):
        return QUEUE["stats"]([r[key] for r in rows])
    tail_stages = {stage: round(mean(r["counts"][stage] * STEP_CM for r in tail), 3) for stage in STAGES}
    return dict(samples=len(rows), error_cm=times("error_cm"), projected_cm=times("projected_cm"),
                sequence_cm=times("sequence_cm"), wall_cm=times("wall_cm"),
                latest_state_cm=times("latest_state_cm"),
                over_3cm=[r["sequence"] for r in rows if r["vector_residual_cm"] > 3 or r["historical_cm"] > 3],
                vector_error_ratio_pct=QUEUE["stats"]([100 * r["vector_residual_cm"] / r["error_cm"]
                                                      for r in rows if r["error_cm"] > 0]),
                wall_abs_residual_cm=QUEUE["stats"]([abs(r["wall_cm"] - r["error_cm"]) for r in rows]),
                vector_residual_cm=times("vector_residual_cm"), historical_cm=times("historical_cm"),
                arrival_cm=times("arrival_cm"), arrival_extra_cm=times("arrival_extra_cm"),
                local_sample_age_ms=times("local_sample_age_ms"), return_ms=times("return_ms"),
                published_input_age_ms=times("published_input_age_ms"), tail_samples=len(tail),
                tail_projected_mean_cm=round(mean(r["projected_cm"] for r in tail), 3),
                tail_error_mean_cm=round(mean(r["error_cm"] for r in tail), 3),
                tail_stages_cm=tail_stages)


def analyse(directory, run, actors):
    oracle = run["oracle"]
    path = directory / (oracle["transport"] + "-poses.json")
    assert QUEUE["digest"](path) == run["samples_sha256"]
    trace = json.loads(path.read_text())
    samples = trace["samples"]
    inputs, _ = REGION["stages"](samples, actors[int(oracle["actor"])], trace["timeOrigin"])
    physical = [s for s in samples if s["kind"] == "physical"]
    issued = {s["n"]: s for s in physical if s["numbered"]}
    times = [s["t"] for s in physical]
    states = [s for s in samples if s["kind"] in ("physical", "replay")]
    state_times = [s["t"] for s in states]

    def latest_state(t):
        return states[bisect_right(state_times, t) - 1]

    def at(t):
        i = bisect_right(times, t) - 1
        assert i >= 0
        return physical[i]

    start, = trace["starts"]
    phases, legs, commands = [], [], []
    for left, right in ((start["started"], start["stopped"]), (start["restarted"], trace["beforeCut"])):
        snapshots = {s["n"]: s for s in samples if s["kind"] == "server" and left+500 <= s["server"] < right-300}
        rows = [row for s in snapshots.values() if (row := measure(s, at, issued, inputs, latest_state)) is not None]
        phase = summary(rows)
        phase["excluded"] = len(snapshots) - len(rows)
        numbers = [n for n,v in inputs.items() if v["moving"] and left+500 <= v["local"] < right-300]
        section_commands = [inputs[n] for n in numbers]
        phase["input_delays_ms"] = input_delays(section_commands)
        commands.extend(section_commands)
        phases.append(phase)
        legs.extend(rows)
    return dict(transport=oracle["transport"], legs=phases), legs, commands


def input_delays(commands):
    intervals = (("local", "local", "send"), ("network", "send", "gateway"),
                 ("poll", "gateway", "queued"), ("fifo", "queued", "applied"))
    return {name: QUEUE["stats"]([s[b] - s[a] for s in commands]) for name, a, b in intervals}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directories", type=Path, nargs="+")
    args = parser.parse_args()
    report, observations, commands = [], [], []
    for directory in args.directories:
        receipt = json.loads((directory / "receipt.json").read_text())
        assert receipt["complete"] and receipt["scope"]["fixed_walk_substeps"] == 2
        log = directory / "gateway.log"
        actors = QUEUE["server_trace"](log)
        runs = []
        for run in receipt["runs"]:
            result, rows, section_commands = analyse(directory, run, actors)
            commands.extend(section_commands)
            runs.append(result)
            observations.extend(rows)
        report.append(dict(trial=directory.name, receipt_sha256=QUEUE["digest"](directory / "receipt.json"),
                           log_sha256=QUEUE["digest"](log), runs=runs))
    print(json.dumps(dict(trials=report, pooled=summary(observations), input_delays_ms=input_delays(commands)), indent=2))


if __name__ == "__main__":
    main()
