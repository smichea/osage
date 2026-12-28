#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Reconcile full journal replacements, co-commits and exact worker completions."""

import argparse
import hashlib
import json
import re
from pathlib import Path
from statistics import median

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


def confirmation_work(traces, ticks, actor=None):
    """Account for each home and mirror save over the released backlog."""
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

    if actor is not None:
        assert all(who == actor for _, who, _ in worker)
    return rows, direct, folds, worker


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
    rows, direct, folds, worker = confirmation_work(traces, ticks)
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


def deadline_comparison(path):
    """Check the serial six-round mirror deadline fixture before comparing pairs."""
    raw = path.read_bytes()
    log = raw.decode()
    for test in ("delayed_home_or_expiry_commits_the_mirror_once",
                 "live_offer_binds_every_field_and_a_failed_owner_save_does_not_confirm_it"):
        if log.count(f"test handoff::runtime::settled::tests::{test} ... ok\n") != 1:
            raise ValueError(f"missing deadline control {test}")
    if log.count("test result: ok. 3 passed; 0 failed; 0 ignored;") != 1:
        raise ValueError("incomplete deadline trial")
    modes = ("late", "locked", "sleeping")
    expected = [(i, mode, budget) for i in range(6) for mode in modes
                for budget in ((50, 33) if i % 2 else (33, 50))]
    rows = {}
    pattern = (r"deadline round=(\d+) mode=(\w+) budget_ms=(\d+) "
               r"direct=(true|false) elapsed_us=(\d+)$")
    for line in log.splitlines():
        if "deadline round=" not in line:
            continue
        match = re.search(pattern, line)
        if not match:
            raise ValueError("malformed deadline row")
        index, mode, budget, direct, elapsed = match.groups()
        key = (int(index), mode, int(budget))
        if key in rows or (mode == "sleeping" and direct != "true"):
            raise ValueError(f"duplicate row or missing independent progress at {key}")
        if direct == "true" and int(elapsed) < int(budget)*1000:
            raise ValueError(f"premature independent save at {key}")
        rows[key] = (direct == "true", int(elapsed))
    if list(rows) != expected:
        raise ValueError("incomplete or unordered deadline pairs")
    summary = {}
    for mode in modes:
        pairs = [(rows[i, mode, 33], rows[i, mode, 50]) for i in range(6)]
        summary[mode] = {
            "independent": [sum(pair[j][0] for pair in pairs) for j in (0, 1)],
            "median_us": [median(pair[j][1] for pair in pairs) for j in (0, 1)],
            "median_paired_delta_us": median(b[1]-a[1] for a, b in pairs),
        }
    return dict(log_sha256=hashlib.sha256(raw).hexdigest(), budgets_ms=[33, 50], modes=summary)


def joint_comparison(path):
    """Match complete movement histories before comparing cumulative tick costs."""
    raw = path.read_bytes()
    log = raw.decode()
    if (log.count("both_deadlines_preserve_the_entire_walk ... ok\n") != 1
            or log.count("test result: ok. 2 passed; 0 failed; 0 ignored;") != 1):
        raise ValueError("missing joint movement control or failed run")
    schedule = ("normal", "late", "normal", "locked", "normal", "sleeping") * 2
    expected = [(i, budget, t) for i in range(6) for budget in ((50, 33) if i % 2 else (33, 50))
                for t in range(17, 29)]
    pattern = (r"joint round=(\d+) budget_ms=(\d+) tick=(\d+) mode=(\w+) direct=(true|false) "
               r"mirror_us=(\d+) home_us=(\d+) joint_us=(\d+) image=([0-9a-f]{64})$")
    rows, images = {}, {}
    for line in log.splitlines():
        if "joint round=" not in line:
            continue
        match = re.search(pattern, line)
        if not match:
            raise ValueError("malformed joint completion")
        i, budget, tick, mode, direct, mirror, home, joint, image = match.groups()
        key = (int(i), int(budget), int(tick))
        if (len(rows) >= len(expected) or key != expected[len(rows)] or mode != schedule[key[2]-17]
                or images.setdefault(key[2], image) != image):
            raise ValueError(f"unmatched movement history at {key}")
        mirror, home, joint = map(int, (mirror, home, joint))
        if (min(mirror, home) <= 0 or joint != max(home, mirror)
                or (direct == "true" and mirror < key[1]*1000)
                or (mode == "sleeping" and (direct != "true" or home <= mirror))
                or (mode in ("locked", "late") and home < 40000)):
            raise ValueError(f"inconsistent joint timing at {key}")
        rows[key] = (joint, direct == "true")
    if len(rows) != len(expected) or len(set(images.values())) != len(schedule):
        raise ValueError("incomplete joint comparison or repeated checkpoint")

    groups = {}
    for mode in ("normal", "late", "locked", "sleeping", "active", "all"):
        ticks = [t for t, name in enumerate(schedule, 17)
                 if mode in (name, "all") or (mode == "active" and name != "sleeping")]
        totals = [[sum(rows[i, b, t][0] for t in ticks) for i in range(6)] for b in (33, 50)]
        differences = [b-a for a, b in zip(*totals, strict=True)]
        groups[mode] = dict(ticks_per_round=len(ticks), joint_us=totals,
                            independent=[sum(rows[i, b, t][1] for i in range(6) for t in ticks) for b in (33, 50)],
                            median_us=list(map(median, totals)), median_paired_delta_us=median(differences),
                            faster_at_50=sum(delta < 0 for delta in differences))
    return dict(log_sha256=hashlib.sha256(raw).hexdigest(), budgets_ms=[33, 50], images=images, groups=groups)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cells", type=Path, nargs="+")
    parser.add_argument("--output", type=Path, required=True)
    logs = parser.add_mutually_exclusive_group()
    logs.add_argument("--joint-log", action="store_true", help="check paired home and mirror completion times")
    logs.add_argument("--deadline-log", action="store_true", help="check a serial mirror deadline log")
    args = parser.parse_args()
    if args.deadline_log or args.joint_log:
        if len(args.cells) != 1:
            parser.error("expected one cargo test log")
        check = joint_comparison if args.joint_log else deadline_comparison
        args.output.write_text(json.dumps(check(args.cells[0]), indent=2) + "\n")
        raise SystemExit
    data = [reduce(p) for p in args.cells]
    assert len({r["sdk_sha256"] for r in data}) == len({r["manifest_sha256"] for r in data}) == 1
    for stop in {r["stopped_at"] for r in data if "same_state_sha256" in r}:
        assert len({r["same_state_sha256"] for r in data if r.get("stopped_at") == stop}) == 1
    args.output.write_text(json.dumps(data, indent=2) + "\n")
