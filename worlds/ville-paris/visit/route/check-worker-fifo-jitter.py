#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Replay the observed input FIFO and cross delivery variation with paired or spaced service."""

import argparse
import json
import math
import runpy
import statistics
from bisect import bisect_left
from pathlib import Path

FIFO = runpy.run_path(str(Path(__file__).with_name("check-causal-fifo.py")))
QUEUE = FIFO["QUEUE"]
PERIOD = 1000 / 60


def percentile(values, fraction):
    return sorted(values)[math.ceil(fraction * len(values)) - 1]


def pace(arrivals, spacing):
    released = []
    for arrival in arrivals:
        released.append(max(arrival, released[-1] + spacing) if released else arrival)
    return released


def replay(cutoffs, slots, arrival, send):
    assert (
        len(arrival) == len(send)
        and cutoffs == sorted(cutoffs)
        and slots == sorted(slots)
    )
    assert len(cutoffs) == len(slots) and all(c <= s for c, s in zip(cutoffs, slots))
    assert arrival == sorted(arrival) and all(a >= s for a, s in zip(arrival, send))
    eligible, used = FIFO["schedule"](cutoffs, arrival)
    return {
        "applied": [slots[i] for i in used],
        "first_slot": [slots[i] for i in eligible],
        "available": arrival,
    }


def suffix_for_prior_tick(index, historical, at_send):
    """Minimum consecutive inputs needing perfect delivery to reach an earlier tick."""
    earliest = -1
    for start in range(index, -1, -1):
        length = index - start + 1
        # Expand the FIFO recurrence for the suffix. All earlier applications
        # are frozen, and each improved number still needs its own real slot.
        earliest = max(earliest, at_send[start] + index - start)
        prior = historical[start - 1] if start else -1
        bound = max(earliest, prior + length)
        assert bound <= historical[index]
        if bound // 2 < historical[index] // 2:
            return length
    return None


def analyse(root, run, events):
    oracle = run["oracle"]
    file = root / (oracle["transport"] + "-poses.json")
    assert QUEUE["digest"](file) == run["samples_sha256"]
    record = json.loads(file.read_bytes())
    # The independent main-thread-stall trial follows the measured release.
    # Finish the last complete region tick for this receipt before those commands.
    final_tick = next(
        e["tick"]
        for e in events
        if e["stage"] == "applied" and e["last"] == oracle["final_ack"]
    )
    end = max(
        e["time"] for e in events if e["stage"] == "applied" and e["tick"] == final_tick
    )
    inputs, ticks = FIFO["REGION"]["stages"](
        record["samples"], [e for e in events if e["time"] <= end], record["timeOrigin"]
    )
    assert list(inputs) == list(range(1, oracle["final_ack"] + 1))
    real = [t for pair in ticks.values() for t in pair]
    assert all(len(pair) == 2 for pair in ticks.values()) and real == sorted(real)
    applied = [i["applied"] for i in inputs.values()]
    sent = [i["send"] for i in inputs.values()]
    queued = [i["queued"] for i in inputs.values()]
    observed = replay(real, real, queued, sent)
    assert observed["applied"] == applied
    eligible, historical = FIFO["schedule"](real, queued)
    # Most recent command that could take its own first eligible slot. Ties
    # choose the newest possible anchor of a continuously occupied run.
    at_send = [bisect_left(real, s) for s in sent]
    anchors = []
    for index, (first_slot, used) in enumerate(zip(eligible, historical)):
        anchors.append(index if used == first_slot else anchors[-1])
    (start,) = record["starts"]
    phases = []
    for lo, hi in (
        (start["started"], start["stopped"]),
        (start["restarted"], record["beforeCut"]),
    ):
        first = next(
            v["local"] for v in inputs.values() if v["local"] >= lo and v["moving"]
        )
        selected = [
            n - 1
            for n, v in inputs.items()
            if first + 500 <= v["local"] < hi - 300 and v["moving"]
        ]
        assert selected and selected == list(range(selected[0], selected[-1] + 1))
        phases.append(selected)
    length = phases[-1][-1] + 1
    src = list(inputs.values())[:length]
    sent = sent[:length]
    gateway = [s["gateway"] for s in src]
    assert all(
        s["local"] <= s["send"] <= s["gateway"] <= s["queued"] <= s["applied"]
        for s in src
    )
    assert all(t < record["beforeCut"] for t in applied[:length])
    lag = [g - s for g, s in zip(gateway, sent)]
    delay = statistics.mean(lag)
    ends = real[1::2]
    paired = [t for t in real[::2] for _ in range(2)]
    # The prior-endpoint construction is a sensitivity model of the physics
    # clock. Count and end of every tick are fixed, even with an irregular host.
    spaced = [
        t
        for a, b in zip([ends[0] - 2 * PERIOD] + ends[:-1], ends)
        for t in ((a + b) / 2, b)
    ]
    clocks = {"paired": (paired, real), "spaced": (spaced, spaced)}
    modes = {"actual": observed}
    for name, (reads, slots) in clocks.items():
        modes[name + "_dispatch"] = replay(reads, slots, gateway, sent)
        modes[name + "_constant"] = replay(
            reads, slots, [s + delay for s in sent], sent
        )
    # A gateway can implement this one using only its arrival times. It never
    # releases a real input before receipt and needs no client-supplied clock.
    gated = pace(gateway, PERIOD)
    assert pace(gateway, 0) == gateway
    modes["paired_paced"] = replay(paired, real, gated, sent)
    assert all(
        a >= b
        for a, b in zip(
            modes["paired_paced"]["applied"], modes["paired_dispatch"]["applied"]
        )
    )
    result = []
    for phase in phases:
        row = {}
        for name, model in modes.items():
            service = model["applied"]
            measures = {
                "fifo_ms": [service[i] - model["first_slot"][i] for i in phase],
                "ready_to_apply_ms": [
                    service[i] - model["available"][i] for i in phase
                ],
                "send_to_apply_ms": [service[i] - sent[i] for i in phase],
            }
            if name in ("paired_dispatch", "paired_paced"):
                measures["original_dispatch_to_apply_ms"] = [
                    service[i] - gateway[i] for i in phase
                ]
            row[name] = {k: round(percentile(v, 0.95), 3) for k, v in measures.items()}
        # Shifting all hypothetical deliveries over one 30-Hz tick probes the
        # relative phase, without changing send spacing, ordering or slot rate.
        sweep = {}
        for name, (reads, slots) in clocks.items():
            series = []
            for j in range(33):
                constant = delay + (j - 16) * (2 * PERIOD / 32)
                model = replay(reads, slots, [s + constant for s in sent], sent)
                series.append(
                    percentile(
                        [model["applied"][i] - model["first_slot"][i] for i in phase],
                        0.95,
                    )
                )
            sweep[name] = [round(min(series), 3), round(max(series), 3)]
        # Give one tail input perfect delivery all the way to physics at its
        # real first send. The observed application of every predecessor is
        # fixed in this bound. Each input is a separate intervention.
        threshold = percentile([applied[i] - sent[i] for i in phase], 0.95)
        tails = []
        for i in phase:
            if applied[i] - sent[i] < threshold:
                continue
            earliest = max(
                bisect_left(real, sent[i]), historical[i - 1] + 1 if i else 0
            )
            assert earliest <= historical[i] and real[earliest] >= sent[i]
            suffix_length = suffix_for_prior_tick(i, historical, at_send)
            # Check the closed form at its boundary against a literal FIFO.
            for k in (
                [suffix_length, suffix_length - 1]
                if suffix_length is not None
                else [i + 1]
            ):
                if k == 0:
                    continue
                start_index = i + 1 - k
                cursor = historical[start_index - 1] if start_index else -1
                for known in at_send[start_index : i + 1]:
                    cursor = max(cursor + 1, known)
                assert (cursor // 2 < historical[i] // 2) == (k == suffix_length)
            tails.append(
                {
                    "sequence": i + 1,
                    "anchor": anchors[i] + 1,
                    "minimum_perfect_suffix_for_earlier_tick": suffix_length,
                    "slots_saved": historical[i] - earliest,
                    "ms_saved": round(applied[i] - real[earliest], 3),
                }
            )
        result.append(
            {
                "tail_individual_perfect_delivery": tails,
                "first": phase[0] + 1,
                "last": phase[-1] + 1,
                "count": len(phase),
                "p95": row,
                "constant_phase_sweep_fifo_p95_ms": sweep,
                "paced_earlier_commands": sum(
                    modes["paired_paced"]["applied"][i]
                    < modes["paired_dispatch"]["applied"][i]
                    for i in phase
                ),
                "paced_later_commands": sum(
                    modes["paired_paced"]["applied"][i]
                    > modes["paired_dispatch"]["applied"][i]
                    for i in phase
                ),
            }
        )
    return {
        "transport": oracle["transport"],
        "samples_sha256": run["samples_sha256"],
        "verified_real_inputs": len(inputs),
        "verified_real_slots": len(real),
        "modelled_prefix": length,
        "constant_lag_ms": round(delay, 3),
        "observed_lag_p05_p95_ms": [round(percentile(lag, p), 3) for p in (0.05, 0.95)],
        "phases": result,
    }


def main():
    assert suffix_for_prior_tick(2, [2, 3, 4], [0, 0, 0]) == 3
    assert suffix_for_prior_tick(2, [0, 1, 2], [0, 0, 0]) is None
    assert pace([0, 20, 40], PERIOD) == [0, 20, 40]
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("directories", nargs="+", type=Path)
    args = p.parse_args()
    captures = []
    for root in args.directories:
        receipt, gateway = root / "receipt.json", root / "gateway.log"
        data = json.loads(receipt.read_bytes())
        scope = data["scope"]
        assert (
            data["complete"]
            and scope["fixed_walk_substeps"] == 2
            and scope["confirmed_idle"]
            and scope["walk_start_stop"]
        )
        events = QUEUE["server_trace"](gateway)
        captures.append(
            {
                "receipt_sha256": QUEUE["digest"](receipt),
                "gateway_sha256": QUEUE["digest"](gateway),
                "server_sha256": data["server_binary_sha256"],
                "manifest_sha256": data["manifest_sha256"],
                "source_commit": data["source_commit"],
                "worker": scope["walk_worker"],
                "sessions": [
                    analyse(root, r, events[int(r["oracle"]["actor"])])
                    for r in data["runs"]
                ],
            }
        )
    assert len({c["receipt_sha256"] for c in captures}) == len(captures)
    for k in ("server_sha256", "manifest_sha256", "source_commit"):
        assert len({c[k] for c in captures}) == 1
    pooled = {}
    for worker in {c["worker"] for c in captures}:
        runs = [s for c in captures if c["worker"] == worker for s in c["sessions"]]
        phases = [p for s in runs for p in s["phases"]]
        tails = [t for p in phases for t in p["tail_individual_perfect_delivery"]]
        lengths = [
            t["minimum_perfect_suffix_for_earlier_tick"]
            for t in tails
            if t["minimum_perfect_suffix_for_earlier_tick"] is not None
        ]
        pooled["worker" if worker else "page"] = {
            "verified_inputs": sum(s["verified_real_inputs"] for s in runs),
            "verified_slots": sum(s["verified_real_slots"] for s in runs),
            "interior_inputs": sum(p["count"] for p in phases),
            "tail_inputs": len(tails),
            "tail_inputs_perfect_individual_saved_slot": sum(
                t["slots_saved"] > 0 for t in tails
            ),
            "paced_later_commands": sum(p["paced_later_commands"] for p in phases),
            "paced_earlier_commands": sum(p["paced_earlier_commands"] for p in phases),
            "earlier_tick_possible": len(lengths),
            "perfect_suffix_min_median_max": [
                min(lengths),
                statistics.median(lengths),
                max(lengths),
            ]
            if lengths
            else None,
        }
    print(
        json.dumps(
            {
                "format": "osage/walk-fifo-delivery/1",
                "pooled": pooled,
                "captures": captures,
            },
            indent=2,
            allow_nan=False,
        )
    )


if __name__ == "__main__":
    main()
