#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Reconcile full journal replacements, co-commits and exact worker completions."""

import argparse
import hashlib
import json
import re
from pathlib import Path

TICKS = list(range(108, 172))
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


def transactions(lines, region):
    rows = []
    for who, *fields in TRANSACTION.findall(lines):
        old_start, old_finish, start, finish, lock, change, save = map(int, fields)
        if start in TICKS and (old_start, old_finish) != (start, finish):
            assert who == region
            rows.append((old_start, old_finish, start, finish, lock, change, save))
    return rows


def reduce(cell):
    traces = {name: (cell / f"{name}.log").read_bytes() for name in ("A", "B")}
    a, b = (traces[name].decode() for name in ("A", "B"))
    rows = {"A": transactions(a, "A"), "B": transactions(b, "B")}
    home_marks = []
    for t in TICKS:
        home_marks.extend([(t - 1, t - 1, t, t - 1), (t, t - 1, t, t)])
    assert [row[:4] for row in rows["A"]] == home_marks
    direct = [row[2] for row in rows["B"]]
    assert all(row[:4] == (t - 1, t - 1, t, t) for row, t in zip(rows["B"], direct))
    folds = []
    for observed, confirmed in FOLD.findall(a):
        tick = int(observed)
        if tick in TICKS:
            assert tick + 1 == int(confirmed)
            folds.append(tick)
    assert sorted(folds + direct) == TICKS
    worker = [(int(t), actor, present) for t, actor, present in COMPLETION.findall(b) if int(t) in TICKS]
    assert [t for t, _, _ in worker] == TICKS
    assert len({actor for _, actor, _ in worker}) == 1
    assert all(present == "true" for _, _, present in worker)

    sdk = (cell / "sdk.log").read_bytes()
    assert b"test result: ok. 1 passed;" in sdk
    elapsed = int(re.search(rb"drained_64_us=(\d+) from_input=12 to_input=24", sdk)[1])
    hashes = [line.split()[0] for line in (cell / "inputs.sha256").read_text().splitlines()]
    assert len(hashes) == 3
    return {
        "cell": cell.name,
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
    args.output.write_text(json.dumps(data, indent=2) + "\n")
