#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

"""Check shared vertex and index banks against the original Rust meshes."""

import argparse
import json
import os
import struct
import subprocess
import sys
from itertools import groupby

import compare


PAGE = struct.Struct("<4I")
VERTEX = struct.Struct("<48s")


def layout(rows, intervals):
    # Logical pages keep their order. The physical index patterns can be
    # packed in any order and are identified by their complete grid shape.
    groups, patterns = [], {}
    vertices = 0
    for seed, group in groupby(rows, key=lambda row: row[0]):
        pages = list(group)
        _, finest, nv, _, _ = pages[-1]
        groups.append((vertices, pages))
        vertices += nv
        for _, level, _, ni, _ in pages:
            key = intervals[seed], finest, level
            if patterns.setdefault(key, ni) != ni:
                raise ValueError(f"Rust index counts disagree for grid {key}")
    indices = sum(patterns.values())
    page_bytes = len(rows) * PAGE.size
    geometry_bytes = vertices * VERTEX.size + indices * 4
    return groups, dict(vertices=vertices, indices=indices, evals=vertices, patterns=len(patterns),
                        page_bytes=page_bytes, geometry_bytes=geometry_bytes, bytes=page_bytes + geometry_bytes)


def vertices(blob, count):
    return [v for v, in VERTEX.iter_unpack(blob[:count * VERTEX.size])]


def check_bank(data, groups, intervals, counts):
    if len(data) != counts["bytes"]:
        raise ValueError(f"expected {counts['bytes']} bytes, got {len(data)}")
    bank = counts["page_bytes"]
    indices = bank + VERTEX.size * counts["vertices"]
    cursor, patterns = 0, {}
    for base, pages in groups:
        seed, finest, fine_nv, _, _ = pages[-1]
        fine = (compare.DATA / f"{seed}-{finest}.bin").read_bytes()
        start = bank + VERTEX.size * base
        limit = fine_nv * VERTEX.size
        actual = data[start:start + limit]
        if actual != fine[:limit]:
            pos = next(i for i, (a, b) in enumerate(zip(actual, fine)) if a != b)
            raise ValueError(f"seed {seed} level {finest} vertex {pos // 48} byte {pos % 48}, "
                             f"expected {fine[pos]:02x}, got {actual[pos]:02x}")
        # Match all 12 words exactly, including signed zeros. Derive the
        # correspondence from the oracle independently of grid arithmetic.
        lookup = {v: i for i, v in enumerate(vertices(fine, fine_nv))}
        if len(lookup) != fine_nv:
            raise ValueError(f"seed {seed} ambiguous reference vertices")
        for _, level, nv, ni, _ in pages:
            where = f"seed {seed} level {level}"
            at, size, first, count = PAGE.unpack_from(data, cursor)
            cursor += PAGE.size
            if (at, size, count) != (base, fine_nv, ni) or first + count > counts["indices"]:
                raise ValueError(f"{where} invalid page {(at, size, first, count)}")
            key = intervals[seed], finest, level
            if patterns.setdefault(key, (first, count)) != (first, count):
                raise ValueError(f"{where} duplicated index pattern {key}")
            reference = fine if level == finest else (compare.DATA / f"{seed}-{level}.bin").read_bytes()
            try:
                remap = [lookup[v] for v in vertices(reference, nv)]
            except KeyError:
                raise ValueError(f"{where} reference vertex missing from level {finest}") from None
            source = struct.unpack_from(f"<{ni}I", reference, nv * VERTEX.size)
            if max(source) >= nv or len(set(source)) != nv:
                raise ValueError(f"{where} invalid or unused source vertex")
            draw = struct.unpack_from(f"<{ni}I", data, indices + first * 4)
            for i, (local, got) in enumerate(zip(source, draw)):
                if remap[local] != got:
                    raise ValueError(f"{where} index {i} (bank {first + i}), expected {remap[local]}, got {got}")
    end = 0
    for first, count in sorted(patterns.values()):
        if first != end:
            raise ValueError(f"index bank gap or overlap at {end}, next pattern starts at {first}")
        end += count
    if end != counts["indices"] or cursor != bank:
        raise ValueError("unreferenced data in compact dump")


def benchmark(case, variants, report, runs):
    rounds = []
    for run in range(runs):
        order = compare.order(variants, run)
        results = {}
        for v in order:
            counts = report["compact" if v.endswith(".compact") else "logical"]
            results[v] = compare.measure(case, v, counts)
        rounds.append({"order": order, "results": results})
    times = {v: [r["results"][v]["ns"] for r in rounds] for v in variants}
    rust, blood, rust_compact, blood_compact = variants
    ratios = {}
    for a, b in [(blood_compact, rust_compact), (blood, rust), (rust_compact, rust), (blood_compact, blood)]:
        values = [x / y for x, y in zip(times[a], times[b])]
        ratios[f"{a}/{b}"] = dict(compare.summary(values), below_one=sum(r < 1 for r in values))
    report.update(rounds=rounds, ns={v: compare.summary(t) for v, t in times.items()}, ratios=ratios)


def requests(rows, intervals):
    # The CLI accepts arbitrary masks in caller order. Check a repeated
    # identity with a different highest level and a level-zero-only grid.
    binary = compare.ROOT / "build" / "blood-batch"
    pairs = [(1253, 9), (42, 32), (1253, 1), (0, 3)]
    selected = [r for seed, mask in pairs for r in rows if r[0] == seed and mask & (1 << r[1])]
    groups, counts = layout(selected, intervals)
    args = [str(x) for pair in pairs for x in pair]
    check_bank(subprocess.check_output([binary, "generate", *args]), groups, intervals, counts)
    for refused in [[], ["1"], ["1", "0"], ["1", "1", "2", "64"], ["oops", "1"]]:
        trial = subprocess.run([binary, "generate", *refused], capture_output=True)
        if trial.returncode <= 0 or trial.stdout:
            raise ValueError(f"invalid request failed to reject cleanly: {refused}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=int, default=0, help="paired rounds, default verification only")
    parser.add_argument("--cpu", type=int, help="pin this process and its children to one logical CPU")
    parser.add_argument("--cases", nargs="+", choices=compare.CASES, default=compare.CASES)
    parser.add_argument("--bench-cases", nargs="+", choices=compare.CASES, help="subset to time after verification")
    args = parser.parse_args()
    timed = args.bench_cases or args.cases
    if args.runs < 0 or not set(timed) <= set(args.cases):
        parser.error("runs must be nonnegative and timed cases must be verified")
    if args.cpu is not None:
        if not hasattr(os, "sched_setaffinity") or args.cpu not in os.sched_getaffinity(0):
            parser.error("requested CPU unavailable")
        os.sched_setaffinity(0, {args.cpu})
    variants = ["rust.direct", "blood.vector", "rust.compact", "blood.compact"]
    rows, cases = compare.corpus(), {}
    # At level 1 there are three vertices per interior row and two tips.
    intervals = {seed: (nv - 2) // 3 + 1 for seed, level, nv, _, _ in rows if level == 1}
    requests(rows, intervals)
    for case in dict.fromkeys(args.cases):
        selected, logical = compare.select(rows, case)
        groups, compact = layout(selected, intervals)
        for variant in variants:
            if variant.endswith(".compact"):
                try:
                    check_bank(subprocess.check_output(compare.command("dump", case, variant)), groups, intervals, compact)
                except ValueError as error:
                    raise ValueError(f"{case} {variant} {error}") from None
            else:
                compare.verify(case, variant, selected)
        cases[case] = {"logical": logical, "compact": compact, "verified": variants}
    if args.runs:
        for case in dict.fromkeys(timed):
            benchmark(case, variants, cases[case], args.runs)
    print(json.dumps({"cpu": args.cpu, "runs": args.runs, "cases": cases}, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
