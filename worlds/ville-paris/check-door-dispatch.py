#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare archived gateway opportunities with a local admission timer and price its buffers."""
import argparse
from datetime import datetime
import json
from pathlib import Path
import runpy
import subprocess

HERE = Path(__file__).resolve().parent
HELD = runpy.run_path(str(HERE / "check-door-held.py"))
FIFO = runpy.run_path(str(HERE / "check-door-fifo-wait.py"))
ADMISSION = runpy.run_path(str(HERE / "summarize-door-admission.py"))
read, digest, require = (FIFO[name] for name in ("read", "digest", "require"))
OUTAGES_US = (16667, 20000, 23000, 25000, 33000)


def window(gap_ns, next_us):
    return 17_000_000 <= gap_ns <= 23_000_000 and gap_ns < next_us * 1000


def opportunities(samples, first, next_us):
    """Offer timestamps are opportunities only, never packet departures."""
    times = [s["send_us"] for s in samples]
    require(times and times[0] <= first and times[-1] >= first + 1_000_000
            and times == sorted(times), "incomplete dispatch clock")
    offsets = [t - first for t in times if first <= t < first + 1_000_000]
    require(offsets and offsets[-1] >= 20000, "no post-timer offer")
    return dict(first_offer_us=offsets[0], after_timer_us=next(t for t in offsets if t >= 20000),
                in_window_us=[t for t in offsets if window(t * 1000, next_us)],
                state_bytes=sum(s["bytes"] for s in samples if first <= s["send_us"] < first + 1_000_000))


def state_offers(samples, events, session, first):
    """Keep the original outbox offer time and resulting state part lengths."""
    batches = {}
    for sample in samples:
        tick = sample["tick"]
        key = (int(session), tick, "state", 0)
        before, after, prepared = events[key, "offer"]
        if not first <= before < first + 100000:
            continue
        require(prepared == sample["prepared_us"] and before <= after and before <= sample["before_us"],
                "inconsistent state clock")
        batch = batches.setdefault(tick, dict(tick=tick, prepared_us=prepared, offset_us=before-first, parts=[]))
        require(sample["part"] == len(batch["parts"]) + 1 and sample["bytes"] > 0, "missing state part")
        batch["parts"].append(sample["bytes"])
    rows = list(batches.values())
    require(rows and all(a["tick"] < b["tick"] and a["offset_us"] <= b["offset_us"]
                         for a, b in zip(rows, rows[1:])), "unordered state offers")
    return rows


def buffer_history(samples, tick, first):
    """Recover the pre-offer suffix and replay inputs through an observed empty queue."""
    start = next(i for i, row in enumerate(samples) if row["tick"] == tick)
    fit = ADMISSION["pending_suffix"](samples, samples[start], 2)
    if not fit:
        return None
    empty = samples[0]["available"]
    capacity = next((n for n in (8192, 1 << 20) if 0 < n-empty <= 128), None)
    end = next((i for i in range(start+2, len(samples)-1) if samples[i]["available"] == empty), None)
    if not capacity or end is None:
        return None
    rows = samples[start:end+2]
    # The initial notice follows the first two parts. The repeat falls between
    # their send and the next counter. No later offer time informs the decision.
    if (rows[1]["tick"] != tick or rows[2]["tick"] == tick or rows[1]["after_us"] >= first+17000
            or rows[2]["before_us"] <= first+23000 or any(
                not row["available"] or row["accepted_before"] != rows[0]["accepted_before"] + i
                for i, row in enumerate(rows[:-1]))):
        return None
    accepted = [row["bytes"] for i, row in enumerate(samples[:start])
                if samples[i+1]["accepted_before"] > row["accepted_before"]]
    pending = accepted[len(accepted)-fit["pending_records"]:]
    require(len(pending) == fit["pending_records"] and sum(pending) == fit["pending_payload_bytes"],
            "invalid dispatch suffix")
    return dict(capacity=capacity, charge=fit["record_cost_bytes"], pending=pending,
                rows=[dict(bytes=row["bytes"], available=row["available"], packetized=row["packetized"],
                           before_us=row["before_us"]-first, send_us=row["send_us"]-first) for row in rows])


def restart_context(folder):
    wire = read(folder / "walk-bytes.json")
    positions = read(folder / "positions-and-latency.json")
    for name in ("network-trace.json", "network.json", "region.log"):
        require(digest(folder / name) == positions["files"][name], "changed input " + name)
    require(wire["trace_sha256"] == positions["files"]["network-trace.json"]
            and wire["network_sha256"] == positions["files"]["network.json"]
            and wire["actor"] == positions["actor"] and wire["transport"] == "webtransport",
            "different dispatch capture")
    HELD["notification_profile"](read(folder / "network.json"))
    actor, session = wire["actor"], wire["session"]
    log = folder / "region.log"
    steps, _ = HELD["AUDIT"]["regional"](log)
    seqs = sorted(n for owner, n in steps if owner == actor)
    path = [steps[actor, n] for n in seqs]
    times = [s[0] for s in path]
    require(times and times == sorted(times), "regional time regression")
    restart = seqs[HELD["movement_index"](times, path, positions["cut_removed_unix_ms"])]
    fifo, _, _, snapshots, gateway = FIFO["regional"](log, actor, session)
    event = HELD["admission_event"](HELD["movement_ingress"](restart, fifo, gateway), snapshots)
    event["gateway_last"] = next(last for at, last in gateway if at == event["gateway"] and last >= restart)
    event["movement_us"] = round(steps[actor, restart][0]*1000)
    event["movement_tick"] = steps[actor, restart][1]
    return wire, restart, fifo, event, snapshots


def capture(folder):
    wire, restart, fifo, event, _ = restart_context(folder)
    actor, session = wire["actor"], wire["session"]
    log = folder / "region.log"
    trace = read(folder / "network-trace.json")
    end = int(next(s["seq"] for s in trace["steps"] if s["window"]["draining"]))
    updates = []
    with log.open() as source:
        for line in source:
            if "osage_input_timing:" not in line or 'stage="queued"' not in line:
                continue
            row = dict(FIFO["FIELDS"].findall(line))
            if row["actor"] != actor or row["session"] != session:
                continue
            tail = min(end, int(row["last"]))
            if tail < event["tail"] or (updates and tail <= updates[-1]["tail"]):
                continue
            at = round(datetime.fromisoformat(line.split()[0]).timestamp() * 1_000_000)
            require(at == round(fifo[tail] * 1000), "wrong extension time")
            updates.append(dict(at_us=at, tick=int(row["tick"]), tail=tail))
            if tail == end:
                break
    require(len(updates) >= 2 and updates[-1]["tail"] == end, "incomplete drain")
    first = updates[0]["at_us"]
    require(first == round(event["admitted"] * 1000), "wrong admission clock")
    events = ADMISSION["MIRROR"]["read_server"](log)
    samples, *_ = ADMISSION["quic_samples"](log, session, events)
    next_us = updates[1]["at_us"] - first
    offers = opportunities(samples, first, next_us)
    offers["states"] = state_offers(samples, events, session, first)
    offers["buffer"] = buffer_history(samples, offers["states"][0]["tick"], first)
    return dict(trace=wire["trace_sha256"], next_us=next_us, gateway=offers,
                drain=dict(actor=int(actor), restart=restart, first_offer_us=offers["first_offer_us"], updates=updates))


def assess(visit, result):
    sizes = result["bytes"]
    next_us = visit["next_us"]
    require(len(sizes) == len(visit["drain"]["updates"]) and all(0 < n <= 1200 for n in sizes),
            "missing encoded notice")
    groups = {}
    for trial in result["trials"]:
        wake, dispatch = trial["wake_ns"], trial["dispatch_ns"]
        busy = trial["busy_us"]
        require(20_000_000 <= wake <= dispatch and dispatch >= busy * 1000, "early dispatch")
        groups.setdefault(busy, []).append(dispatch)
    require(set(groups) == {0, 21000, 24000} and all(len(g) == 10 for g in groups.values()), "missing timer trial")
    offset = visit["drain"]["first_offer_us"]
    require(len(result["anchored"]) == 30, "missing anchored trial")
    for j, trial in enumerate(result["anchored"]):
        name, deadline = (("admission_19", 19000), ("admission_20", 20000), ("offer_20", offset + 20000))[j % 3]
        require(trial["deadline_us"] == deadline and
                max(offset, deadline) * 1000 <= trial["wake_ns"] <= trial["dispatch_ns"], "wrong timer origin")
        groups.setdefault(name, []).append(trial["dispatch_ns"])
    summary = {}
    for busy, gaps in groups.items():
        valid = [g for g in gaps if window(g, next_us)]
        summary[busy] = dict(in_window=len(valid), cancelled=sum(g >= next_us * 1000 for g in gaps),
                             surviving={us: sum(g > us * 1000 for g in valid) for us in OUTAGES_US})
    return dict(visit, encoded_bytes=sizes, original_bytes=sum(sizes), copy_bytes=sizes[0],
                trials=result["trials"], anchored=result["anchored"], summary=summary)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("probe", type=Path)
    parser.add_argument("folders", type=Path, nargs="+")
    args = parser.parse_args()
    visits = [capture(folder) for folder in args.folders]
    require(len({v["trace"] for v in visits}) == len(visits), "duplicate visit")
    payload = json.dumps([v["drain"] for v in visits]).encode()
    results = json.loads(subprocess.check_output([args.probe.resolve()], input=payload))
    print(json.dumps([assess(v, r) for v, r in zip(visits, results, strict=True)], indent=2))


if __name__ == "__main__":
    main()
