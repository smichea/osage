# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Recompute the equal-set memory gate from an accelerated pilot receipt."""
import argparse
from hashlib import sha256
import json
from pathlib import Path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def pinned(path):
    raw = path.read_bytes()
    require(sha256(raw).hexdigest()+".json" == path.name, "root digest mismatch")
    return json.loads(raw)


def audit(result, inventory, directory):
    report, walk = pinned(inventory), pinned(directory)
    require(result["format"] == "osage.paris.reader-circuit/1" and
            result["inventory"] == inventory.stem and result["directory"] == directory.stem,
            "wrong circuit inputs")
    route = Path(__file__).parent/"visit/route"
    sources = {name: sha256((route/name).read_bytes()).hexdigest() for name in
               ("check-city-circuit.mjs", "city-trace.mjs", "city-skyline.mjs", "content.js")}
    require(result["sources"] == sources, "reader source mismatch")
    require(walk["format"] == "osage.paris.walk-pages/1" and walk["width"] == 600
            and walk["step_s"] == 1/60 and walk["visit"] == report["visit"] and
            all(walk[k] == report["manifests"][k]["sha256"] for k in ("footprint", "streets")),
            "mixed controller revision")
    available = set()
    for layer in ("footprint", "buildings", "crossing"):
        path = inventory.parent/layer/(report["manifests"][layer]["sha256"]+".json")
        for page in pinned(path)["pages"]:
            available.add(page[4] if layer == "footprint" else page["sha256"])
    if "courtyard" in report:
        available.add(report["courtyard"]["sha256"])
    if "canopy" in report:
        available.add(report["canopy"]["sha256"])
        if "coarse" in report["canopy"]:
            available.add(report["canopy"]["coarse"]["sha256"])
    states = result["states"]
    require(all(state and state == sorted(set(state)) and set(state) <= available for state in states),
            "unknown or duplicate page")
    ticks = [(i,t) for i,run in enumerate(walk["runs"]) for t in range(run["ticks"]+1)]
    lap, steps = len(ticks), 7200*60
    require(result["lap"] == lap and result["steps"] == steps and lap, "wrong circuit duration")
    budget = result["cache"]["budget"]
    require(budget in (0,8192) and result["cache"]["peak"] <= budget, "invalid cache")
    rows = result["spans"]
    require(rows and rows[0]["step"] == -lap and rows[-1]["step"] < steps, "missing warm lap")
    warm = []
    peak = worst = transferred = 0
    last_block = None
    for row, end in zip(rows, [r["step"] for r in rows[1:]]+[steps]):
        start = row["step"]
        require(start < end and 0 <= row["state"] < len(states), "invalid span")
        index, tick = ticks[start % lap]
        run = walk["runs"][index]
        block = tick//600
        digest, size = run["pages"][block]
        length = min(run["ticks"]+1, 600*block+603)-max(0,600*block-3)
        require((index,tick,digest,24*length) ==
                (row["run"],row["tick"],row["block"],row["samples"]) and
                tick+end-start <= min(run["ticks"]+1,600*(block+1)), "invalid sample span")
        if last_block != (index,block) or tick == 0:
            transferred += size
            last_block = index,block
        require(0 < row["geometry"] <= result["atlas"]["peakBuffers"] and
                0 <= row["cache"] <= result["cache"]["peak"], "invalid page residency")
        total = row["geometry"]+row["cache"]+row["samples"]
        peak = max(peak,total)
        for step in range(start,end):
            if step < 0:
                warm.append((row["state"],total))
                continue
            state, reference = warm[step % lap]
            require(states[state] == states[row["state"]], f"active set changed at step {step}")
            drift = abs(total-reference)/reference
            require(drift <= .05, f"memory drift at step {step}")
            worst = max(worst,drift)
    last = rows[-1]
    require(result["trace"]["bytes"] == transferred, "sample transfer mismatch")
    require(result["atlas"]["buffers"] == last["geometry"] and
            result["atlas"]["pages"] == len(states[last["state"]]) and
            result["cache"]["retained"] == last["cache"] and
            result["trace"]["resident"] == last["samples"] and
            result["trace"]["digest"] == last["block"], "final footprint mismatch")
    require(result["released"] == [0,0,0,0] and not result["atlas"]["pending"], "incomplete teardown")
    return dict(steps=steps, lap=lap, budget=budget, max_drift=worst, peak_committed=peak,
                geometry_peak=result["atlas"]["peakBuffers"], trace_bytes=transferred,
                page_bytes=result["cache"]["readBytes"], reads=result["atlas"]["reads"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("receipt","inventory","directory"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    print(json.dumps(audit(json.loads(args.receipt.read_bytes()),args.inventory,args.directory)))
