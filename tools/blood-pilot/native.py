#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

"""Check a trusted native oak library against the Rust dumps. Print one JSON report."""

import argparse
import ctypes as c
import json
import statistics
import struct
import sys
from pathlib import Path
from time import perf_counter_ns as now


def manifest(directory):
    header, *lines = (directory / "manifest.tsv").read_text().splitlines()
    rows = [tuple(map(int, row.split("\t"))) for row in lines]
    cases = [(seed, level) for seed in (*range(64), 1253, 0xffffffff) for level in range(6)]
    if header != "seed\tlevel\tvertices\tindices\tbytes" or [row[:2] for row in rows] != cases:
        raise ValueError("Expected the complete ordered Rust manifest")
    for seed, level, vertices, indices, size in rows:
        if min(vertices, indices) <= 0 or indices % 3 or size != 48 * vertices + 4 * indices:
            raise ValueError(f"Bad Rust counts for {seed}-{level}")
    return rows


def bind(lib, name, result, *args):
    fn = getattr(lib, name)
    fn.restype = result
    fn.argtypes = args
    return fn


def compare(directory, row, vertices, indices):
    seed, level, nv, ni, size = row
    expected = (directory / f"{seed}-{level}.bin").read_bytes()
    if len(expected) != size:
        raise ValueError(f"Wrong Rust file size for {seed}-{level}")
    actual = c.string_at(vertices, 48 * nv) + c.string_at(indices, 4 * ni)
    if actual != expected:
        offset = next(i for i, (a, b) in enumerate(zip(expected, actual)) if a != b)
        word = offset // 4
        if word < 12 * nv:
            attr = ("x", "y", "z", "nx", "ny", "nz", "u", "v", "tx", "ty", "tz", "tw")[word % 12]
            where = f"vertex {word // 12} {attr}"
        else:
            where = f"index {word - 12 * nv}"
        rust, blood = (struct.unpack_from("<I", data, word * 4)[0] for data in (expected, actual))
        raise ValueError(f"seed {seed} level {level} byte {offset} {where} Rust {rust:#010x} Blood {blood:#010x}")


def pilot(lib, directory, rows, runs):
    u32, u64, size = c.c_uint32, c.c_uint64, c.c_size_t
    cost = bind(lib, "osage_cost", u64, u64, u32)
    leaf = bind(lib, "osage_leaf", u32, u64, u32, c.POINTER(c.c_float), size, c.POINTER(u32), size)
    trap = bind(lib, "blood_last_trap_code", c.c_int32) if hasattr(lib, "blood_last_trap_code") else lambda: 0

    # Separate caller-owned spans with one sentinel word at each end.
    vbuf = (u32 * (2 + 12 * max(r[2] for r in rows)))()
    ibuf = (u32 * (2 + max(r[3] for r in rows)))()
    vertices = c.cast(c.byref(vbuf, 4), c.POINTER(c.c_float))
    indices = c.cast(c.byref(ibuf, 4), c.POINTER(u32))

    def generate(row):
        seed, level, nv, ni, _ = row
        quote = cost(seed, level)
        code = trap()
        if code or quote != (nv << 32 | ni):
            raise ValueError(f"cost({seed},{level}) = {quote:#x}, expected {nv} vertices and {ni} indices, trap {code}")
        status = leaf(seed, level, vertices, nv * 12, indices, ni)
        code = trap()
        if code or status != 1:
            raise ValueError(f"leaf({seed},{level}) returned {status}, trap {code}")

    start = now()
    generate(rows[0])
    first_ns = now() - start

    # Fixtures from crates/osage-procedural/src/lineage.rs.
    lineage = [
        (0x0123456789abcdef, 1, 7, 0x55f147f98f47dd30),
        (0x55f147f98f47dd30, 2, 127, 0x3715a55e80a65f50),
        (0x3715a55e80a65f50, 3, 0, 0x67ed5c61efb75b99),
        (0, 0, 0, 0x48218226ff3cd4bf),
        (0xffffffffffffffff, 0xffffffff, 0xffffffff, 0x4650bc0eb3312e23),
    ]
    child = bind(lib, "osage_child", u64, u64, u32, u32)
    for parent, domain, slot, expected in lineage:
        got = child(parent, domain, slot)
        code = trap()
        if code or got != expected:
            raise ValueError(f"child({parent},{domain},{slot}) returned {got:#x}, trap {code}")

    for buf in (vbuf, ibuf):
        c.memset(buf, 0xa5, c.sizeof(buf))
    before = bytes(vbuf), bytes(ibuf)
    seed, _, nv, ni, _ = rows[0]
    for level in (6, 0xffffffff):
        result = cost(seed, level)
        if trap() or result:
            raise ValueError(f"Invalid cost request at level {level} did not return zero normally")
    refused = [(6, nv * 12, ni), (0xffffffff, nv * 12, ni), (0, nv * 12 - 1, ni), (0, nv * 12, ni - 1)]
    for level, vlen, ilen in refused:
        status = leaf(seed, level, vertices, vlen, indices, ilen)
        code = trap()
        if code or status or before != (bytes(vbuf), bytes(ibuf)):
            raise ValueError(f"Invalid leaf request ({level},{vlen},{ilen}) changed memory or failed, trap {code}")

    for row in rows:
        for buf, words in ((vbuf, row[2] * 12), (ibuf, row[3])):
            c.memset(buf, 0xa5, (words + 2) * 4)
        generate(row)
        for buf, words in ((vbuf, row[2] * 12), (ibuf, row[3])):
            if buf[0] != 0xa5a5a5a5 or buf[words + 1] != 0xa5a5a5a5:
                raise ValueError(f"Output crossed a buffer boundary for {row[:2]}")
        compare(directory, row, vertices, indices)

    # One untimed warmup. Each measured pass includes Python, ctypes,
    # the quote, the fill and both status checks. No file reads or copies.
    timings = []
    for run in range(runs + 1):
        start = now()
        for row in rows:
            generate(row)
        elapsed = now() - start
        if run:
            timings.append(elapsed)
    return {
        "identical_meshes": len(rows), "vertices": sum(r[2] for r in rows),
        "indices": sum(r[3] for r in rows), "bytes": sum(r[4] for r in rows),
        "lineage_cases": len(lineage), "invalid_cases": len(refused) + 2,
        "trap_checks": hasattr(lib, "blood_last_trap_code"), "first_cost_leaf_ns": first_ns,
        "buffer_bytes": c.sizeof(vbuf) + c.sizeof(ibuf) - 16,
        "cost_leaf_ns": timings, "median_ns": statistics.median(timings),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("library", type=Path)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--runs", type=int, default=9)
    args = parser.parse_args()
    if args.runs < 1 or sys.byteorder != "little":
        parser.error("Expected a positive run count and a little-endian host")
    rows = manifest(args.directory)
    start = now()
    lib = c.CDLL(str(args.library.resolve()))
    load_ns = now() - start
    enter = getattr(lib, "blood_thread_enter", None)
    if enter and enter() != 0:
        raise RuntimeError("Blood thread registration failed")
    try:
        report = pilot(lib, args.directory, rows, args.runs)
    finally:
        if enter:
            bind(lib, "blood_thread_leave", None)()
    print(json.dumps({"load_ns": load_ns, **report}))


if __name__ == "__main__":
    main()
