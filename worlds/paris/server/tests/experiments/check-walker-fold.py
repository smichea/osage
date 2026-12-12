#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Reconcile full journal replacements, co-commits and exact worker completions."""

import argparse
import hashlib
import json
import re
from pathlib import Path

TRANSACTION = re.compile(
    r"durable walker transaction region=(\w+) old_start=(\d+) old_finish=(\d+) "
    r"started=(\d+) finished=(\d+) lock_us=(\d+) change_us=(\d+) save_us=(\d+)"
)
FOLD = re.compile(
    r"committed mirror receipt with home checkpoint region=A "
    r"observed_tick=(\d+) confirmed_tick=(\d+)"
)
COMPLETION = re.compile(
    r"walker checkpoint finished worker_tick=(\d+) released_tick=\d+ actor=(\d+) present=(\w+)"
)


def transactions(lines, region, ticks):
    rows = []
    for who, *fields in TRANSACTION.findall(lines):
        old_start, old_finish, start, finish, lock, change, save = map(int, fields)
        if start in ticks and (old_start, old_finish) != (start, finish):
            assert who == region
            rows.append((old_start, old_finish, start, finish, lock, change, save))
    return rows


def reduce(cell):
    sdk = (cell / "sdk.log").read_bytes()
    assert b"test result: ok. 1 passed;" in sdk
    result = re.search(rb"drained_(\d+)_us=(\d+) from_input=(\d+) to_input=24[^\n]*", sdk)
    assert result is not None
    backlog, elapsed, first_input = map(int, result.groups())
    stop_match = re.search(rb" stopped_at=(\d+)", result[0])
    stop = int(stop_match[1]) if stop_match else 107
    assert 107 <= stop <= 112 and 12 <= backlog <= 128 and first_input == 2 * (stop - 101)
    snapshot = {}
    match = re.search(rb"stop_snapshot_sha256=([0-9a-f]{64}) same_state_sha256=([0-9a-f]{64})", sdk)
    checkpoint = cell / "stopped.checkpoint"
    assert bool(match) == checkpoint.is_file(), f"incomplete stop snapshot in {cell}"
    if match:
        assert stop_match and sdk.count(b"stop_snapshot_sha256=") == 1
        raw, state = (v.decode() for v in match.groups())
        assert hashlib.sha256(checkpoint.read_bytes()).hexdigest() == raw
        snapshot = {"stop_snapshot_sha256": raw, "same_state_sha256": state}
    ticks = range(stop + 1, stop + backlog + 1)
    traces = {name: (cell / f"{name}.log").read_bytes() for name in ("A", "B")}
    a, b = (traces[name].decode() for name in ("A", "B"))
    rows = {"A": transactions(a, "A", ticks), "B": transactions(b, "B", ticks)}
    home_marks = []
    for t in ticks:
        home_marks.extend([(t - 1, t - 1, t, t - 1), (t, t - 1, t, t)])
    assert [row[:4] for row in rows["A"]] == home_marks
    direct = [row[2] for row in rows["B"]]
    assert all(row[:4] == (t - 1, t - 1, t, t) for row, t in zip(rows["B"], direct))
    folds = []
    for observed, confirmed in FOLD.findall(a):
        tick = int(observed)
        if tick in ticks:
            assert tick + 1 == int(confirmed)
            folds.append(tick)
    assert sorted(folds + direct) == list(ticks)
    worker = [(int(t), actor, present) for t, actor, present in COMPLETION.findall(b) if int(t) in ticks]
    assert [t for t, _, _ in worker] == list(ticks)
    assert len({actor for _, actor, _ in worker}) == 1
    assert all(present == "true" for _, _, present in worker)

    hashes = [line.split()[0] for line in (cell / "inputs.sha256").read_text().splitlines()]
    assert len(hashes) == 3
    return {
        "cell": cell.name,
        **({"stopped_at": stop, "released_through": stop + backlog, "applied_before_stop": first_input}
           if stop_match else {}),
        **snapshot,
        "sdk_sha256": hashes[0],
        "binary_sha256": hashes[1],
        "manifest_sha256": hashes[2],
        "trace_sha256": {name: hashlib.sha256(trace).hexdigest() for name, trace in traces.items()},
        "sdk_log_sha256": hashlib.sha256(sdk).hexdigest(),
        "contiguous_worker_ticks": len(worker),
        "drain_us": elapsed,
        "peer_standalone": direct,
        "peer_folded": folds,
        "full_journal_saves": sum(map(len, rows.values())),
        "peer_directory_syncs_after_fold": len(folds),
        "full_write_work": {
            name: {
                "count": len(region),
                "lock_us": sum(row[4] for row in region),
                "change_us": sum(row[5] for row in region),
                "save_us": sum(row[6] for row in region),
            }
            for name, region in rows.items()
        },
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cells", type=Path, nargs="+")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    data = [reduce(p) for p in args.cells]
    assert len({r["sdk_sha256"] for r in data}) == len({r["manifest_sha256"] for r in data}) == 1
    for stop in {r["stopped_at"] for r in data if "same_state_sha256" in r}:
        assert len({r["same_state_sha256"] for r in data if r.get("stopped_at") == stop}) == 1
    args.output.write_text(json.dumps(data, indent=2) + "\n")
