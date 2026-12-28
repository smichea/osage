#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

"""Check ordered oak meshes before comparing paired native batch timings."""

import argparse
import json
import os
from pathlib import Path
import statistics
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[3] / "bench/out/blood-pilot"
DATA = ROOT / "rust-data"
SEEDS = (*range(64), 1253, 0xFFFFFFFF)
CASES = ("all", "one", "sparse")
FIELDS = ("ns", "vertices", "indices", "evals", "allocs", "copies")


def corpus():
    header, *lines = (DATA / "manifest.tsv").read_text(encoding="ascii").splitlines()
    rows = [tuple(map(int, line.split("\t"))) for line in lines]
    wanted = [(seed, level) for seed in SEEDS for level in range(6)]
    if header != "seed\tlevel\tvertices\tindices\tbytes" or [r[:2] for r in rows] != wanted:
        raise ValueError("Expected the complete ordered Rust manifest")
    for seed, level, nv, ni, size in rows:
        if min(nv, ni) <= 0 or ni % 3 or size != 48 * nv + 4 * ni or (DATA / f"{seed}-{level}.bin").stat().st_size != size:
            raise ValueError(f"Bad Rust counts or file size for seed {seed} level {level}")
    return rows


def select(rows, case):
    selected, finest = [], {}
    for rank, row in enumerate(rows):
        seed, level, nv, _, _ = row
        i = rank // 6
        mask = {"all": 63, "one": 1 << (i % 6), "sparse": 1 + i % 63}[case]
        if mask & (1 << level):
            selected.append(row)
            finest[seed] = nv
    counts = dict(zip(("vertices", "indices", "bytes"), map(sum, zip(*(r[2:] for r in selected)))))
    return selected, dict(counts, meshes=len(selected), reuse_evals=sum(finest.values()))


def command(action, case, variant):
    host, mode = variant.split(".")
    return [ROOT / "build" / f"{host}-batch", action, case, mode]


def verify(case, variant, rows):
    # Read one mesh at a time. Preserve float bits, signed zeros and local index order.
    offset = 0
    with subprocess.Popen(command("dump", case, variant), stdout=subprocess.PIPE) as process:
        for seed, level, nv, _, size in rows:
            expected = (DATA / f"{seed}-{level}.bin").read_bytes()
            got = process.stdout.read(size)
            if expected != got:
                pos = next((i for i, (a, b) in enumerate(zip(expected, got)) if a != b), len(got))
                word = pos // 4
                if word < 12 * nv:
                    attr = ("x", "y", "z", "nx", "ny", "nz", "u", "v", "tx", "ty", "tz", "tw")[word % 12]
                    where = f"vertex {word // 12} {attr}"
                else:
                    where = f"index {word - 12 * nv}"
                actual = f"{got[pos]:02x}" if pos < len(got) else "EOF"
                raise ValueError(f"{case} {variant} seed {seed} level {level} {where}, byte {pos} "
                                 f"(stream {offset + pos}), expected {expected[pos]:02x}, got {actual}")
            offset += size
        if process.stdout.read(1):
            raise ValueError(f"{case} {variant} trailing data at byte {offset}")
        if process.wait():
            raise subprocess.CalledProcessError(process.returncode, process.args)


def measure(case, variant, counts):
    raw = subprocess.check_output(command("bench", case, variant))
    fields = raw.removesuffix(b"\n").split(b" ")
    if len(fields) != (6 if variant.startswith("blood.") else 4) or not all(
        field.isdigit() for field in fields
    ):
        raise ValueError(f"{case} {variant} malformed timing record {raw[:160]!r}")
    result = dict(zip(FIELDS, map(int, fields)))
    evals = counts["reuse_evals" if variant.endswith((".reuse", ".simd")) else "vertices"]
    expected = [counts["vertices"], counts["indices"], evals]
    if result["ns"] <= 0 or [result[k] for k in FIELDS[1:4]] != expected:
        raise ValueError(f"{case} {variant} inconsistent timing {result}, expected counts {expected}")
    if variant.startswith("blood.") and (result["allocs"] or result["copies"]):
        raise ValueError(f"{case} {variant} warm-pass allocation or runtime buffer copy: {result}")
    return result


def order(variants, run):
    # A balanced Latin square. Pair each row with its reverse. Every variant
    # occupies every position once in a complete block of 4 or 6 rounds.
    n = len(variants)
    start = run // 2 + (run % 2) * (n // 2)
    offsets = (i // 2 + 1 if i % 2 else -i // 2 for i in range(n))
    return [variants[(start + d) % n] for d in offsets]


def summary(values):
    q1, median, q3 = statistics.quantiles(values, n=4, method="inclusive") if len(values) > 1 else values * 3
    return {"median": median, "q1": q1, "q3": q3, "min": min(values), "max": max(values)}


def benchmark(case, variants, counts, runs):
    rounds = []
    for run in range(runs):
        sequence = order(variants, run)
        results = {v: measure(case, v, counts) for v in sequence}
        rounds.append({"order": sequence, "results": results})
    times = {v: [r["results"][v]["ns"] for r in rounds] for v in variants}
    pairs = [("blood.direct", "rust.direct"), ("blood.reuse", "rust.reuse"),
             ("rust.reuse", "rust.direct"), ("blood.reuse", "blood.direct"),
             ("blood.vector", "rust.direct"), ("blood.simd", "rust.reuse"),
             ("blood.vector", "blood.direct"), ("blood.simd", "blood.reuse"), ("blood.simd", "blood.vector")]
    ratios = {}
    for left, right in pairs:
        if left in times and right in times:
            values = [a / b for a, b in zip(times[left], times[right])]
            ratios[f"{left}/{right}"] = dict(summary(values), below_one=sum(r < 1 for r in values))
    counts.update(rounds=rounds, ns={v: summary(t) for v, t in times.items()}, ratios=ratios)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=int, default=0, help="paired rounds per timed case, default verification only")
    parser.add_argument("--cpu", type=int, help="pin this process and its children to one logical CPU")
    parser.add_argument("--no-simd", action="store_true", help="omit both Blood vector variants")
    parser.add_argument("--cases", nargs="+", choices=CASES, default=CASES, help="cases to verify")
    parser.add_argument("--bench-cases", nargs="+", choices=CASES, help="subset to time, default all verified cases")
    args = parser.parse_args()
    timed = args.bench_cases or args.cases
    if args.runs < 0 or not set(timed) <= set(args.cases):
        parser.error("runs must be nonnegative and timed cases must be verified")
    if args.cpu is not None:
        if not hasattr(os, "sched_setaffinity") or args.cpu not in os.sched_getaffinity(0):
            parser.error("requested CPU unavailable")
        os.sched_setaffinity(0, {args.cpu})
    variants = ["rust.direct", "rust.reuse", "blood.direct", "blood.reuse"]
    if not args.no_simd:
        variants.extend(["blood.vector", "blood.simd"])
    rows, cases = corpus(), {}
    for case in dict.fromkeys(args.cases):
        selected, counts = select(rows, case)
        for variant in variants:
            verify(case, variant, selected)
        cases[case] = dict(counts, verified=variants)
    if args.runs:
        for case in dict.fromkeys(timed):
            benchmark(case, variants, cases[case], args.runs)
    print(json.dumps({"cpu": args.cpu, "runs": args.runs, "cases": cases}, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
