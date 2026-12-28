#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check paired state delivery against the recorded offer sizes and summarize writer delays."""
import argparse
from collections import Counter
import json
from pathlib import Path
import runpy

require = runpy.run_path(str(Path(__file__).with_name("check-door-network-trace.py")))["require"]
CONDITIONS = ((0, 0), (24, 0), (55, 0), (0, 10), (0, 30), (0, 60))


def p95(values):
    return sorted(values)[(95 * len(values) - 1) // 100] if values else None


def summarize(visits, samples):
    traffic = {v["trace"]: {row["tick"]: sum(row["parts"]) for row in v["gateway"]["states"]} for v in visits}
    require(visits and len(traffic) == len(visits), "missing or repeated input trace")
    cells = {(scoped, busy, service): [] for scoped in (False, True) for busy, service in CONDITIONS}
    for sample in samples:
        trace, row = sample["trace"], sample["result"]
        key = row["scoped"], row["busy_ms"], row["service_ms"]
        require(trace in traffic and key in cells, "unknown outbox trial")
        sizes = traffic[trace]
        displaced = row["displaced_ticks"]
        require(len(set(displaced)) == len(displaced) and set(displaced) <= sizes.keys()
                and row["displaced_bytes"] == sum(sizes[tick] for tick in displaced), "incorrect displaced bytes")
        original, candidate = row["missing_ticks"]
        for ticks, size in zip((original, candidate), row["missing_bytes"], strict=True):
            require(len(set(ticks)) == len(ticks) and set(ticks) <= sizes.keys()
                    and size == sum(sizes[tick] for tick in ticks), "inconsistent missing bytes")
        require(set(displaced) == set(candidate) - set(original), "wrong displaced state")
        paired = [tick for tick, _ in row["delay_ns"]]
        require(len(paired) == len(set(paired)) and set(paired) == sizes.keys() - set(original) - set(candidate),
                "missing paired state")
        require(all(len(pair) == 2 and min(pair) >= 0 for _, pair in row["delay_ns"]), "invalid queue delay")
        gap = row["copy_ns"]
        require((gap is None and row["reason"] in ("expired", "closed")) or
                (gap is not None and row["reason"] == "sent" and 20_000_000 <= gap <= 23_000_000
                 and not row["busy_ms"]), "invalid dispatch result")
        cells[key].append((trace, row))

    results = []
    for (scoped, busy, service), trials in cells.items():
        require(Counter(trace for trace, _ in trials) == Counter({t: 5 for t in traffic}), "unpaired trials")
        rows = [row for _, row in trials]
        pairs = [pair for row in rows for _, pair in row["delay_ns"]]
        copies = [row["copy_ns"] for row in rows if row["copy_ns"] is not None]
        results.append(dict(scoped=scoped, busy_ms=busy, service_ms=service, pairs=len(pairs),
                            dispatch=Counter(row["reason"] for row in rows), copy_p95_ns=p95(copies),
                            baseline_p95_ns=p95([a for a, _ in pairs]), candidate_p95_ns=p95([b for _, b in pairs]),
                            added_p95_ns=p95([b-a for a, b in pairs]),
                            missing_bytes=[sum(row["missing_bytes"][i] for row in rows) for i in range(2)],
                            displaced_ticks=sum(len(row["displaced_ticks"]) for row in rows),
                            displaced_bytes=sum(row["displaced_bytes"] for row in rows)))
    return results


def read_samples(source):
    # The Rust harness prefixes the first sample with the running test name.
    prefix = "admission-outbox "
    return [json.loads(line.partition(prefix)[2]) for line in source if prefix in line]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path)
    parser.add_argument("log", type=Path)
    args = parser.parse_args()
    with args.log.open() as source:
        rows = read_samples(source)
    print(json.dumps(summarize(json.loads(args.capture.read_bytes()), rows), indent=2))
