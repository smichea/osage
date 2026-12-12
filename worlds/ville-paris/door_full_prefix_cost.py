# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Reprice suppressed full prefixes on the candidate's own predictor and ACK schedule."""

import runpy
from collections import Counter, defaultdict
from pathlib import Path


def checked(condition, why):
    if not condition:
        raise ValueError(why)


def cut_cost(trace, cost):
    policy = runpy.run_path(str(Path(__file__).with_name("check-door-walk-bytes.py")))
    calls = trace["sendCalls"]
    actor, session = cost["actor"], cost["session"]
    rows = [r for r in trace["walkWrites"] if r.get("first") and r["actor"] == actor]
    control = policy["check_calls"](rows, calls, "paced-full-prefix", actor, session)[
        "full_prefix_cadence"
    ]
    checked(
        control == cost["full_prefix_cadence"],
        "inconsistent full-prefix cadence receipt",
    )
    checked(
        not control.get("unclassified_pre_arm_calls"), "first saturation not captured"
    )
    return measure(
        calls,
        rows,
        cost["windows"]["cut_first_2s"],
        cost["host_minus_predictor_clock_ms"],
        control,
    )


def measure(calls, rows, window, offset, control):
    start, end = window["start_unix_ms"], window["end_unix_ms"]
    lo, hi = offset
    checked(
        end - start == 2000
        and lo <= hi
        and calls[0]["atUnixMs"] + hi < start
        and calls[-1]["doneUnixMs"] + lo >= end,
        "window outside observed calls",
    )
    writes = {}
    sizes = defaultdict(set)
    for row in rows:
        tag = row.get("predictor")
        if tag is None:
            continue
        cycle = tag["generation"], tag["cycle"]
        checked(cycle not in writes, "unexpected second native packet")
        writes[cycle] = row
        if row["count"] == 24:
            key = tag["generation"], row["first"], row["last"]
            sizes[key].add((row["lane"], row["wireBytes"]))

    certain = Counter()
    possible = Counter()
    last_offer = None
    skipped = 0
    for call in calls:
        if call["pending"] != 48:
            continue
        key = (
            call["generation"],
            str(int(call["applied"]) + 1),
            str(int(call["applied"]) + 24),
        )
        checked(
            len(sizes[key]) == 1,
            "no unique emitted length and lane for this exact prefix",
        )
        _, size = next(iter(sizes[key]))
        row = writes.get((call["generation"], call["cycle"]))
        if row is not None:
            last_offer = key
            continue
        checked(
            last_offer == key, "suppression has no preceding offer of this full prefix"
        )
        skipped += 1
        # The time of the hypothetical send is bracketed by entry and return
        # of the actual call. Both wall-clock offset and edge calls can vary.
        before = call["atUnixMs"] + lo
        after = call["doneUnixMs"] + hi
        if start <= before and after < end:
            certain.update(calls=1, bytes=size)
        if after >= start and before < end:
            possible.update(calls=1, bytes=size)
    checked(
        skipped == control.get("identical_suppressed", 0), "suppression count mismatch"
    )
    repeats = skipped + control.get("identical_retried", 0)
    return {
        "observed_full_window_calls": sum(c["pending"] == 48 for c in calls),
        "observed_identical_repeats": repeats,
        "suppressed_calls_in_cut": [certain["calls"], possible["calls"]],
        "extra_default_api_bytes_at_same_calls_in_cut": [
            certain["bytes"],
            possible["bytes"],
        ],
        "modeled_default_api_bytes_in_cut": [
            window["clock_aligned_bytes_lower"] + certain["bytes"],
            window["clock_aligned_bytes_upper"] + possible["bytes"],
        ],
    }
