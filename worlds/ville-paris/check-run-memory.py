# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check continuous municipal playback coverage and recompute sampled peaks."""
import argparse
from hashlib import sha256
import json
from math import isfinite
from pathlib import Path


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def integer(value, minimum=0):
    return type(value) is int and value >= minimum


def finite(value):
    return type(value) in (float, int) and isfinite(value)


def audit(result, walk):
    width = walk["width"]
    require(walk["format"] == "osage.paris.walk-pages/1" and width == 600
            and result["width"] == width and walk["step_s"] == 1/60
            and result["run"] == 1, "wrong playback input")
    run = walk["runs"][1]
    end = run["ticks"]
    require(run["route"] == "grid-run" and run["direction"] == "forward"
            and len(run["pages"]) == 1+end//width, "wrong run")
    elapsed = result["elapsed"]
    require(finite(elapsed) and end*1000/60-100 <= elapsed <= end*1000/60+40000,
            "wrong duration")
    blocks = result["blocks"]
    gap = result["maxGap"]
    require(len(blocks) == len(run["pages"]) and result["regressions"] == 0
            and integer(gap, 1) and gap <= end, "incomplete playback")

    def size(i):
        return 24*(min(end+1, (i+1)*width+3)-max(0, i*width-3))

    previous = 0
    staged = largest_possible_gap = 0
    for i, block in enumerate(blocks):
        require(block and block["block"] == run["pages"][i][0], "wrong trace block")
        first, last = block["first"], block["last"]
        require(integer(first) and integer(last) and first//width == last//width == i
                and first <= last <= end and first-previous <= gap
                and integer(block["frames"], 1) and last-first <= gap*(block["frames"]-1),
                "invalid frame interval")
        largest_possible_gap = max(largest_possible_gap, first-previous, last-first)
        previous = last
        require(integer(block["bytes"], 1) and block["bytes"] > block["trace"]
                and integer(block["geometries"], 1) and integer(block["textures"]),
                "invalid allocation counts")
        if block["trace"] != size(i):
            require(i+1 < len(blocks) and block["trace"] == size(i)+size(i+1),
                    "wrong staged bytes")
            staged += 1
    require(blocks[0]["first"] == 0 and previous == end, "missing endpoint")
    require(gap <= largest_possible_gap, "impossible gap")
    require(len(result["districts"]) == len(run["districts"]), "missing district")
    previous = -1
    for (tick, district), (start, expected) in zip(result["districts"], run["districts"]):
        require(integer(tick) and previous < tick <= end and district == expected
                and start <= tick <= start+gap and (start or tick == 0), "district mismatch")
        block = blocks[tick//width]
        require(block["first"] <= tick <= block["last"], "district outside frame interval")
        previous = tick

    samples = result["samples"]
    misses = result["misses"]
    missing = {row["second"]: row for row in misses}
    require(len(missing) == len(misses) and all(integer(i) and i < len(samples)+len(misses)
            for i in missing), "bad sampling schedule")
    covered = set()
    sets = []
    browser_pid = None
    finished = 0
    cursor = previous = 0
    peak = dict(rss=0, pss=0, anon=0)
    for second in range(len(samples)+len(misses)):
        if second in missing:
            row = missing[second]
            require(row["reason"] in ("ENOENT", "ESRCH", "ERR_ASSERTION"), "unknown loss")
        else:
            row = samples[cursor]
            cursor += 1
            require(finite(row["at"]) and finite(row["cost"]) and row["cost"] > 0
                    and second*1000-5 <= row["at"] < (second+1)*1000
                    and finished <= row["at"] and row["at"]+row["cost"] <= elapsed, "bad sampling time")
            finished = row["at"]+row["cost"]
            processes = row["processes"]
            pids = {p["pid"] for p in processes}
            roles = [p["role"] for p in processes]
            require(len(pids) == len(processes) and roles.count("browser") == 1
                    and "renderer" in roles and all(integer(p["pid"], 1)
                    and integer(p["anon"]) and integer(p["pss"]) and integer(p["rss"])
                    and p["anon"] <= p["pss"] <= p["rss"] for p in processes),
                    "invalid process list")
            pid = processes[roles.index("browser")]["pid"]
            require(browser_pid in (None, pid), "browser changed")
            browser_pid = pid
            if not sets or sets[-1] != pids:
                sets.append(pids)
            for key in peak:
                require(row[key] == sum(p[key] for p in processes), "wrong process sum")
                peak[key] = max(peak[key], row[key])
            covered.add(row["tick"]//width)
        require(integer(row["tick"]) and previous <= row["tick"] <= end, "bad sample tick")
        previous = row["tick"]
    require((len(samples)+len(misses)-1)*1000-5 <= elapsed, "sample after completion")
    require(previous == end and covered == set(range(len(blocks))), "missing process coverage")
    return dict(blocks=len(blocks), staged=staged, max_gap_ticks=gap,
                frames=sum(b["frames"] for b in blocks), elapsed_ms=elapsed,
                samples=len(samples), misses=len(misses), membership_changes=len(sets)-1,
                peak_kib=peak, peak_bytes=max(b["bytes"] for b in blocks),
                max_sample_gap_ms=max((b["at"]-a["at"] for a,b in zip(samples,samples[1:])), default=0))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("receipt", type=Path)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    raw = args.directory.read_bytes()
    require(args.directory.name == sha256(raw).hexdigest()+".json", "directory digest mismatch")
    print(json.dumps(audit(json.loads(args.receipt.read_bytes()), json.loads(raw)), sort_keys=True))
