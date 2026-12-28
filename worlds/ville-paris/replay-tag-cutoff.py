#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Replay one shared admission deadline against paired, locally timestamped channel sends."""
import argparse
from itertools import product
import json
from pathlib import Path
import runpy

LINKED = runpy.run_path(str(Path(__file__).with_name("check-tag-linked-clock.py")))


def outcomes(sends, baseline, deadline, hold):
    """True admits the view on interval six. Unknown endpoint order allows either answer."""
    for choices in product((False, True), repeat=2):
        low, high = deadline
        for (start, end), accepted, choice in zip(sends, baseline, choices):
            if hold and accepted:
                if not choice:
                    break
            elif choice:
                low = max(low, start)
            else:
                high = min(high, end)
        else:
            # One deadline must work for both sends, including when its time is uncertain.
            if low <= high:
                yield choices


def compare(pair, delay, hold):
    rows = (pair[pair["receiver"]], pair["R"])
    baseline = tuple(r["extra_ticks"] == 0 for r in rows)
    sends = [r["enqueue_us"] for r in rows]
    polls = [r["cutoff_unix_us"] for r in rows]
    for row, accepted, (start, end), (before, after) in zip(rows, baseline, sends, polls):
        assert row["extra_ticks"] in (0, 1)
        assert accepted == (row["status"] == "Ok")
        assert start <= end and before <= after
        assert end < before if accepted else start > after
    low, high = [stamp + delay for stamp in pair["releases"][0]]
    assert 0 <= delay and low <= high < pair["releases"][1][0]
    possible = list(outcomes(sends, baseline, (low, high), hold))
    assert possible
    split = baseline[0] != baseline[1]
    result = []
    for choices in possible:
        different = choices[0] != choices[1]
        result.append(dict(split=int(different), resolved=int(split and not different),
                           introduced=int(not split and different),
                           late=sum(not v for v in choices),
                           deferred=sum(old and not new for old, new in zip(baseline, choices)),
                           recovered=sum(not old and new for old, new in zip(baseline, choices))))
    counts = {k: [min(item[k] for item in result), max(item[k] for item in result)] for k in result[0]}
    waits = [(max(0, low-after), max(0, high-before)) for before, after in polls]
    return counts, waits


def sweep(pairs, delay, hold):
    counts, waits = zip(*(compare(pair, delay, hold) for pair in pairs))
    result = {k: [sum(r[k][i] for r in counts) for i in (0, 1)] for k in counts[0]}
    samples = [w for pair in waits for w in pair]
    rank = (95*len(samples)+99)//100 - 1
    result.update(delay_us=delay, mode="hold" if hold else "timestamp",
                  additional_wait_p95_us=[sorted(w[i] for w in samples)[rank] for i in (0, 1)],
                  additional_wait_max_us=[max(w[i] for w in samples) for i in (0, 1)])
    return result


def replay(folders):
    reports = [LINKED["audit"](folder) for folder in folders]
    assert len({r["inputs"]["sdk.json"] for r in reports}) == len(reports)
    pairs = [p for r in reports for p in r["pairs"]]
    return dict(inputs=[r["inputs"] for r in reports], comparisons=len(pairs),
                original_splits=sum(bool(r["decision_delta"]) for r in pairs),
                original_late=sum(r[k]["extra_ticks"] for r in pairs for k in (r["receiver"], "R")),
                trials=[sweep(pairs, delay, hold) for hold in (False, True) for delay in range(0, 8001, 250)])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folders", type=Path, nargs="+")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    args.output.write_text(json.dumps(replay(args.folders), indent=2) + "\n")
