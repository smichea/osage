#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

"""Summarize two independent invocations of each offline reliable suffix benchmark."""
import hashlib
import json
import math
import statistics
import sys
from pathlib import Path

root = Path(sys.argv[1])
report = {"cells": [], "sha256": {}}
capture = json.loads((root / "capture.json").read_text())
for name in ("capture.json", "rust.jsonl", "rust-repeat.jsonl", "node.jsonl", "node-repeat.jsonl"):
    report["sha256"][name] = hashlib.sha256((root / name).read_bytes()).hexdigest()


for form in ("source", "compact"):
    corpus = hashlib.sha256()
    for stream in sorted((root / form).glob("*.pb")):
        corpus.update(stream.name.encode() + b"\0" + hashlib.sha256(stream.read_bytes()).digest())
    report["sha256"][form + "_streams"] = corpus.hexdigest()


def frames(path):
    data = path.read_bytes()
    pos = 0
    sizes = []
    while pos < len(data):
        size = 0
        shift = 0
        while True:
            byte = data[pos]
            pos += 1
            size |= (byte & 127) << shift
            if byte < 128:
                break
            shift += 7
            assert shift < 35
        pos += size
        assert pos <= len(data)
        sizes.append(size)
    return sizes


def distribution(values):
    ordered = sorted(values)
    return {
        "median": statistics.median(ordered),
        "p10": ordered[math.ceil(len(ordered) * 0.1) - 1],
        "p90": ordered[math.ceil(len(ordered) * 0.9) - 1],
    }


for case in capture["cells"]:
    sockets = case["sockets"]
    messages = 0
    sizes = {"source": 0, "compact": 0}
    for socket in sockets:
        assert socket["complete_frames"] == case["ticks"]
        info = socket["corpus"]
        per_file = {k: frames(root / k / info["file"]) for k in sizes}
        assert len(per_file["source"]) == len(per_file["compact"])
        assert sum(per_file["source"]) == socket["reliable_bytes"]["sum"]
        messages += len(per_file["source"]) - info["seed_messages"]
        for k in sizes:
            sizes[k] += sum(per_file[k][info["seed_messages"]:])
    ticks = case["ticks"] - 1
    cell = {"scope": case["scope"], "players": case["players"], "receivers": len(sockets),
            "ticks": ticks, "messages": messages, "payload_bytes": sizes, "results": {}}
    for runtime in ("rust", "node"):
        phases = ("encode", "write") if runtime == "rust" else ("expand", "read")
        pairs = {stage: [] for stage in phases}
        for stem in (runtime, runtime + "-repeat"):
            items = [json.loads(line) for line in (root / (stem + ".jsonl")).read_text().splitlines()]
            for stage in phases:
                rows = [r for r in items if r["scope"] == cell["scope"] and r["players"] == cell["players"] and r["case"] == stage]
                assert len(rows) == 14
                for r in rows:
                    assert r["messages"] * ticks == messages * r["ticks"]
                    if stage == "write":
                        assert r["consumed"] * ticks == sizes["compact" if r["compact"] else "source"] * r["ticks"]
                for i in range(7):
                    current = {r["compact"]: r for r in rows if r["round"] == i}
                    assert len(current) == 2
                    pairs[stage].append((current[False], current[True]))
        for stage, samples in pairs.items():
            result = {}
            for index, mode in enumerate(("absolute", "compact")):
                records = [pair[index] for pair in samples]
                result[mode] = {
                    "thread_ns_per_message": distribution([r["cpu_ns"] / r["messages"] for r in records]),
                    "thread_us_per_tick": distribution([r["cpu_ns"] / (r["ticks"] * 1000) for r in records]),
                    "elapsed_ns_per_message": distribution([r["wall_ns"] / r["messages"] for r in records]),
                }
                if runtime == "node":
                    result[mode]["process_ns_per_message"] = distribution([r["process_cpu_ns"] / r["messages"] for r in records])
            result["paired_extra_thread_us_per_tick"] = distribution([
                (b["cpu_ns"] / b["ticks"] - a["cpu_ns"] / a["ticks"]) / 1000 for a, b in samples])
            cell["results"][stage] = result
    report["cells"].append(cell)
print(json.dumps(report, indent=2))
