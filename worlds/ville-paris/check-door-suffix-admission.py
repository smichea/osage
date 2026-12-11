#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Join actual suffix offers to regional FIFO growth and cumulative browser ACKs."""

import argparse
import hashlib
import json
import re
from bisect import bisect_left
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

FIELDS = re.compile(r'(\w+)=("[^"]*"|\S+)')


def require(value, message):
    if not value:
        raise ValueError(message)


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def log_events(path, actor, session):
    suffix, restored_suffix = {}, {}
    for w in writes:
        predictor = w.get("predictor", {})
        if predictor.get("packetIndex") == 2:
            event = {
                "id": w["id"],
                "unix_ms": [w["atUnixMs"] + clock[0], w["doneUnixMs"] + clock[1]],
            }
            for n in range(int(w["first"]), int(w["last"]) + 1):
                require(
                    n > int(predictor["applied"]) + 24,
                    "suffix offer inside its acknowledged prefix",
                )
                suffix.setdefault(n, event)
                if event["unix_ms"][0] > removed[1]:
                    restored_suffix.setdefault(n, event)
    queued, applied, gateway = {}, {}, []
    tail = 0
    with path.open() as f:
        for line in f:
            if "osage_input_timing:" not in line:
                continue
            row = dict(FIELDS.findall(line))
            if row["actor"] != actor or row.get("session", session) != session:
                continue
            at = datetime.fromisoformat(line.split()[0]).timestamp() * 1000
            last = int(row["last"])
            stage = row["stage"].strip('"')
            if stage == "gateway":
                gateway.append((at, last))
            elif stage == "queued":
                consumed, pending = int(row["applied"]), int(row["pending"])
                end = consumed + pending
                require(
                    tail <= end and last <= end and pending <= 48, "invalid FIFO tail"
                )
                if end > tail:
                    require(
                        end == last and end - tail <= 24, "unexplained FIFO extension"
                    )
                    for n in range(tail + 1, end + 1):
                        queued[n] = {
                            "at": at,
                            "tick": int(row["tick"]),
                            "packet_last": last,
                        }
                    tail = end
            elif stage == "applied" and last >= int(row["first"]):
                require(
                    last == int(row["first"]) and last not in applied,
                    "duplicate or unnumbered substep",
                )
                applied[last] = at
    require(
        gateway and sorted(t for t, _ in gateway) == [t for t, _ in gateway],
        "unordered or empty gateway",
    )
    return queued, applied, gateway


def gateway_bounds(gateway, writes, members, clock, capture_end):
    # The gateway logs only the LAST number. A same-end duplicate can have a
    # different first number. Bound the first covering dequeue across *all*
    # time-compatible browser offers, rather than selecting a specific retry.
    by_end = defaultdict(list)
    for w in writes:
        by_end[int(w["last"])].append((w["atUnixMs"] + clock[0], int(w["first"])))
    progress = {}
    first_possible, first_definite = {}, {}
    for at, last in gateway:
        if at > capture_end or last not in by_end:
            continue
        i, low, high = progress.get(last, (0, last + 1, 0))
        candidates = by_end[last]
        while i < len(candidates) and candidates[i][0] <= at:
            first = candidates[i][1]
            low, high = min(low, first), max(high, first)
            i += 1
        progress[last] = i, low, high
        if i == 0:
            continue
        for n in range(low, last + 1):
            if n in members:
                first_possible.setdefault(n, at)
                if n >= high:
                    first_definite.setdefault(n, at)
    return first_possible, first_definite


def relation(interval):
    if interval is None:
        return "unobserved"
    if interval[1] < 0:
        return "before"
    if interval[0] > 0:
        return "after"
    return "clock_overlap"


def summary(rows):
    delta = [
        r["fifo_minus_prefix_ack_ms"]
        for r in rows
        if r["fifo_minus_prefix_ack_ms"] is not None
    ]
    return {
        "inputs": len(rows),
        "offered_as_suffix": sum(r["first_suffix_offer"] is not None for r in rows),
        "offered_as_suffix_after_restore": sum(
            r["first_post_restore_suffix_offer"] is not None for r in rows
        ),
        "gateway_vs_prefix_ack": dict(
            Counter(relation(r["gateway_minus_prefix_ack_ms"]) for r in rows)
        ),
        "fifo_vs_prefix_ack": dict(
            Counter(relation(r["fifo_minus_prefix_ack_ms"]) for r in rows)
        ),
        "fifo_minus_prefix_ack_extrema_ms": [
            min(x[0] for x in delta),
            max(x[1] for x in delta),
        ]
        if delta
        else None,
    }


def reduce(folder):
    def read(name):
        return json.loads((folder / name).read_bytes())

    net, client, trace, byte_receipt = (
        read(name)
        for name in (
            "network.json",
            "network-client.json",
            "network-trace.json",
            "walk-bytes.json",
        )
    )
    actor, session = client["actor"], client["sessions"]["walker"]
    require(
        net["complete"] and session in net["gateway_sessions"]["walker"],
        "invalid admission",
    )
    hashes = {
        name: digest(folder / name)
        for name in (
            "network.json",
            "network-client.json",
            "network-trace.json",
            "region.log",
            "walk-bytes.json",
        )
    }
    require(
        hashes["region.log"] == net["region_log_sha256"]
        and hashes["network-client.json"] == net["network_client_sha256"]
        and hashes["network-trace.json"] == byte_receipt["trace_sha256"]
        and hashes["network.json"] == byte_receipt["network_sha256"],
        "receipt hash mismatch",
    )
    require(
        (byte_receipt["actor"], byte_receipt["session"]) == (actor, session),
        "wrong walking writer",
    )
    writes = [w for w in trace["walkWrites"] if w.get("actor") == actor]
    require(
        writes
        and all(
            w.get("component") == client["walk_steps_type"] and w.get("count")
            for w in writes
        ),
        "mixed or unknown intents for this actor",
    )
    calls = (
        trace["sendCalls"]
        if "sendCalls" in trace
        else [
            w["predictor"]
            for w in writes
            if w.get("predictor", {}).get("packetIndex") == 1
        ]
    )
    require(
        calls and all((c["actor"], c["session"]) == (actor, session) for c in calls),
        "wrong predictor",
    )
    members = set()
    for c in calls:
        first = int(c["applied"]) + 1
        members.update(range(first + 24, first + c["pending"]))
    steps = {
        int(s["seq"]): s
        for s in trace["steps"]
        if (s["actor"], s["session"]) == (actor, session)
    }
    acks = [
        a
        for a in trace["acks"]
        if (a["actor"], a["session"]) == (actor, session) and a["accepted"]
    ]
    require(
        acks
        and {a["realm"] for a in acks} == {s["realm"] for s in steps.values()}
        and len({a["realm"] for a in acks}) == 1,
        "invalid predictor realm",
    )
    ack_numbers = [int(a["seq"]) for a in acks]
    require(ack_numbers == sorted(ack_numbers), "cumulative ACK regressed")
    clocks = byte_receipt["host_minus_predictor_clock_ms"]
    clock = (
        clocks[0] - 1,
        clocks[1] + 1,
    )  # ms, conservative regional log/clock comparison
    times = net["outage"]
    anchor = times["clock_after_removal"]
    removed = [
        (anchor["unix_ns"] + times[op] - anchor[k]) / 1e6
        for op, k in (("remove_start_ns", "after_ns"), ("removed_ns", "before_ns"))
    ]
    queued, applied, gateway = log_events(folder / "region.log", actor, session)
    gw_low, gw_high = gateway_bounds(
        gateway, writes, members, clock, writes[-1]["atUnixMs"] + clock[0]
    )
    result = []
    for n in sorted(members):
        threshold = n - 24
        ai = bisect_left(ack_numbers, threshold)
        ack = (
            acks[ai]
            if int(acks[0]["previousApplied"]) < threshold and ai < len(acks)
            else None
        )
        limits = (
            [ack["atUnixMs"] + clock[0], ack["doneUnixMs"] + clock[1]] if ack else None
        )
        enqueue = queued.get(n)
        t = enqueue["at"] if enqueue else None
        if t is not None and n in applied:
            require(t <= applied[n], "application predates admission")
        # FIFO admission implies some prior gateway dequeue covered this number.
        high = min(gw_high.get(n, t), t) if t is not None else gw_high.get(n)
        low = gw_low.get(n)
        require(
            low is None or high is None or low <= high,
            "inverted bounds on first covering gateway dequeue",
        )
        delta = (
            [round(t - limits[1], 3), round(t - limits[0], 3)]
            if t is not None and limits
            else None
        )
        if relation(delta) == "before" and n in steps:
            require(
                n in suffix and suffix[n]["unix_ms"][0] <= t,
                "early FIFO admission without an observed preceding suffix offer",
            )
        # Candidates in the first captures may have been created before arming.
        definite_old = n in steps and steps[n]["doneUnixMs"] + clock[1] < removed[0]
        result.append(
            {
                "sequence": n,
                "prefix_ack_required": threshold,
                "first_observed_qualifying_ack": int(ack["seq"]) if ack else None,
                "prefix_ack_unix_ms": limits,
                "first_suffix_offer": suffix.get(n),
                "first_post_restore_suffix_offer": restored_suffix.get(n),
                "fifo_admission_unix_ms": t,
                "fifo_tick": enqueue["tick"] if enqueue else None,
                "applied_unix_ms": applied.get(n),
                "first_covering_gateway_unix_ms": [low, high]
                if low is not None and high is not None
                else None,
                "gateway_minus_prefix_ack_ms": [
                    round(low - limits[1], 3),
                    round(high - limits[0], 3),
                ]
                if low is not None and high is not None and limits
                else None,
                "fifo_minus_prefix_ack_ms": delta,
                "outstanding_at_restore": definite_old
                and n in applied
                and applied[n] > removed[1],
                "prefix_locked_at_restore": bool(limits and limits[0] > removed[1]),
            }
        )
    cut = [r for r in result if r["outstanding_at_restore"]]
    return {
        "cell": folder.name,
        "sender": byte_receipt["sender"],
        "actor": actor,
        "session": session,
        "sha256": hashes,
        "browser_to_region_offset_ms": clock,
        "removal_unix_ms": removed,
        "scope": "Every unique sequence in positions 25–48 on a send while armed. Cumulative prefix ACK is from this run. End-of-capture and clock-boundary cases remain explicit.",
        "all_suffix_candidates": summary(result),
        "outstanding_at_restore": summary(cut),
        "outstanding_and_prefix_locked_at_restore": summary(
            [r for r in cut if r["prefix_locked_at_restore"]]
        ),
        "sequences": result,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cell", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    receipt = reduce(args.cell)
    args.output.write_text(json.dumps(receipt, indent=2) + "\n")
    print(receipt["cell"], receipt["outstanding_and_prefix_locked_at_restore"])
