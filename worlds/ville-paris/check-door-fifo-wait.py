#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Reconstruct the fixed walker FIFO between network restoration and matched agreement."""

import argparse
import hashlib
import json
import math
import re
import runpy
from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
TRACE = runpy.run_path(str(HERE / "check-door-network-trace.py"))
FIELDS = re.compile(r'(\w+)=("[^"]*"|\S+)')
require = TRACE["require"]


def read(p):
    return json.loads(p.read_bytes())


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def regional(path, actor, session, *, slots=None):
    events = []
    with path.open() as source:
        for line in source:
            if "osage_input_timing:" not in line:
                continue
            row = dict(FIELDS.findall(line))
            if row["actor"] == actor:
                require(
                    row.get("session", session) == session,
                    "region actor changed session",
                )
                at = datetime.fromisoformat(line.split()[0]).timestamp() * 1000
                events.append((at, row))
    return reconstruct(events, slots=slots)


def reconstruct(events, *, slots=None):
    # State is sampled AFTER each successful receive or each of the two scheduled
    # substeps. A duplicate accepted packet can leave the tail unchanged.
    head = tail = 0
    fifo, applied, snapshots, gateway = {}, {}, [], []
    ticks = Counter()
    previous_tick = cutoff_lo = cutoff_hi = None
    idle = defaultdict(list)
    for at, row in events:
        stage, last = row["stage"].strip('"'), int(row["last"])
        if stage == "gateway":
            gateway.append((at, last))
            continue
        tick, pending = int(row["tick"]), int(row["pending"])
        require(
            not snapshots or snapshots[-1][0] <= at, "region writer clock regressed"
        )
        if slots is not None:
            if tick != previous_tick:
                require(previous_tick is None or (tick == previous_tick + 1 and ticks[previous_tick] == 2),
                        "unordered input ticks")
                cutoff_lo = snapshots[-1][0] if snapshots else None
                cutoff_hi = at
                previous_tick = tick
            require(stage != "queued" or not ticks[tick], "admission after start of service")
        if stage == "queued":
            end = head + pending
            require(
                int(row["applied"]) == head
                and head < last <= end
                and 0 <= end - tail <= 24
                and pending <= 48,
                "invalid FIFO extension or head",
            )
            if end > tail:
                require(end == last, "unexplained FIFO tail")
                for n in range(tail + 1, end + 1):
                    fifo[n] = at
                tail = end
        else:
            require(
                stage == "applied" and int(row["first"]) == head + 1,
                "wrong substep or head",
            )
            require(
                last == head + int(tail > head) and pending == tail - last,
                "lost or fabricated substep",
            )
            ticks[tick] += 1
            if slots is not None:
                slots.append((tick, ticks[tick], cutoff_lo, cutoff_hi, at, head, last, tail))
            if last == head:
                idle[head + 1].append(at)
            else:
                head = last
                applied[head] = at
        snapshots.append((at, head, tail))
    require(
        ticks
        and set(ticks.values()) == {2}
        and len(ticks) == max(ticks) - min(ticks) + 1,
        "incomplete fixed two-substep trace",
    )
    require(gateway == sorted(gateway, key=lambda e: e[0]), "gateway clock regressed")
    return fifo, applied, idle, snapshots, gateway


def packet_ranges(writes, gateway, clock_lo, cap):
    # A gateway record has an endpoint, not an identifier of a unique send.
    # Keep ALL possibly preceding offers with that endpoint. min/max first
    # bound the union/intersection; previously considered duplicates stay possible.
    offers = defaultdict(list)
    for w in writes:
        first, last, count = int(w["first"]), int(w["last"]), w["count"]
        require(
            1 <= count <= 24 and first == last - count + 1, "malformed walking packet"
        )
        require(
            not offers[last] or offers[last][-1][0] <= w["atUnixMs"] + clock_lo,
            "offer clock regressed",
        )
        offers[last].append((w["atUnixMs"] + clock_lo, first))
    progress = {}
    first_possible, first_certain, ranges = {}, {}, []
    for at, last in gateway:
        if at > cap:
            break
        group = offers[last]
        i, low, high = progress.get(last, (0, last + 1, 0))
        while i < len(group) and group[i][0] <= at:
            low, high = min(low, group[i][1]), max(high, group[i][1])
            i += 1
        require(i, "gateway endpoint has no preceding offered range")
        progress[last] = i, low, high
        ranges.append((at, low, high, last))
        for n in range(low, last + 1):
            first_possible.setdefault(n, at)
            if n >= high:
                first_certain.setdefault(n, at)
    return ranges, first_possible, first_certain


def inbox_prefix(ranges, index, head, tail, lo, hi):
    """Continue a batch in gateway order with the same applied head and 48-step limit."""
    lower = upper = tail
    for i in range(index, len(ranges)):
        at, first, latest, last = ranges[i]
        if at > hi:
            break
        if last > head + 48:
            continue
        # A gap rejects this whole packet. A later receipt cannot make it
        # eligible retroactively. Equal timestamps leave the order open.
        if first <= upper + 1:
            upper = max(upper, last)
        if at < lo and latest <= lower + 1:
            lower = max(lower, last)
    return [lower, upper]


def inbox_batches(path, actor, session, slots, ranges, stop):
    """Join the in-process gateway's ordered intent stream to each final empty poll."""
    polls, received = {}, defaultdict(list)
    with path.open() as source:
        for line in source:
            if "osage_input_cutoff:" not in line:
                continue
            row = dict(FIELDS.findall(line))
            tick = int(row["tick"])
            if "actor" in row:
                if row["actor"] == actor:
                    require(row["session"] == session and tick not in polls, "misplaced inbox intent")
                    received[tick].append(int(row["last"]))
                continue
            lo, hi = int(row["before_us"]) / 1000, int(row["after_us"]) / 1000
            require(lo <= hi and (not polls or (tick == next(reversed(polls)) + 1 and polls[tick - 1][1] <= lo)),
                    "invalid inbox poll order")
            polls[tick] = lo, hi
            if lo > stop:
                break
    batches = []
    index = tail = 0
    for i, (tick, step, previous, first, at, head, _, admitted) in enumerate(slots):
        if step != 1:
            continue
        require(tick in polls, "missing inbox cutoff")
        lo, hi = polls[tick]
        if lo > stop:
            break
        require((previous is None or previous <= lo) and hi <= first, "poll outside service bracket")
        require(i + 1 < len(slots) and slots[i + 1][:2] == (tick, 2), "missing paired service")
        tails = {tail}
        for last in received[tick]:
            require(index < len(ranges) and ranges[index][0] <= hi and ranges[index][3] == last,
                    "gateway and inbox order differ")
            _, low, high, _ = ranges[index]
            if last <= head + 48:
                tails = {max(n, last) if first <= n + 1 else n for n in tails for first in (low, high)}
            index += 1
        require(admitted in tails, "inbox cannot explain admission")
        tail = admitted
        batches.append(dict(tick=tick, cutoff_ms=[lo, hi], first_ms=at, second_ms=slots[i + 1][4],
                            receipts=index, head=head, admitted=tail,
                            gateway_prefix=inbox_prefix(ranges, index, head, tail, lo, hi)))
    require(batches and next(reversed(polls)) == batches[-1]["tick"] + 1
            and polls[batches[-1]["tick"] + 1][0] > stop, "incomplete inbox coverage")
    return batches


def duration(start, end):
    """Elapsed interval from two brackets, clipped at zero."""
    return [round(max(0, end[0] - start[1]), 3), round(max(0, end[1] - start[0]), 3)]


def timeline(
    fifo, applied, idle, snapshots, ranges, possible, certain, start, end, target
):
    times = [r[0] for r in snapshots]

    def state(at):
        index = bisect_right(times, at) - 1
        require(index >= 0, "no preceding regional sample")
        return snapshots[index][1:]

    def budget(a, b):
        head, tail = state(a)
        require(
            a <= b and target in applied and applied[target] <= b,
            "agreement outside application interval",
        )
        mid = applied[target]
        if mid <= a:
            return 0.0, 0.0, b - a, 0.0
        busy = 0.0
        backlog = 0.0
        last = a
        for stamp, h, t in snapshots[bisect_right(times, a) : bisect_right(times, mid)]:
            if tail > head:
                busy += stamp - last
            if tail - head >= 2:
                backlog += stamp - last
            last, head, tail = stamp, h, t
        require(
            last == mid and busy <= mid - a + 1e-7, "invalid FIFO occupancy integration"
        )
        return busy, mid - a - busy, b - mid, backlog

    lower = budget(start[1], end[0])
    upper = budget(start[0], end[1])
    name = (
        "nonempty_fifo_before_target",
        "empty_fifo_before_target",
        "applied_target_to_public_ack",
        "subset_fifo_depth_at_least_two",
    )
    components = {k: [round(x, 3), round(y, 3)] for k, x, y in zip(name, lower, upper)}
    start_states = [state(t) for t in start]
    counts = [0 if h >= target else min(t, target) - h for h, t in start_states]
    # Require a common head/tail throughout the restoration bracket for this
    # cohort. Otherwise the queue occupancy integrations remain valid.
    at_restore = None
    if start_states[0] == start_states[1]:
        h, t = start_states[0]
        at_restore = {
            "applied": h,
            "tail": t,
            "pending_to_target": counts[0],
            "drain_ms": duration(start, [applied[min(t, target)]] * 2)
            if counts[0]
            else [0, 0],
        }

    witnessed, uncertain = {}, set()
    for at, lo, hi, last in ranges:
        if at > end[1]:
            break
        if at < times[0]:
            continue
        head, tail = state(at)
        n = tail + 1
        # All candidates start past the next admissible input, and at least
        # one bounded future number was certainly in the packet (its endpoint).
        if (
            last - head > 48
            or hi <= n
            or n > target
            or n not in fifo
            or fifo[n] <= start[0]
        ):
            continue
        if lo <= n:
            uncertain.add(n)
            continue
        if n in witnessed:
            continue
        require(
            n in possible and possible[n] <= fifo[n],
            "covering gateway arrival missing before FIFO",
        )
        witness = {
            "missing": n,
            "future_last": last,
            "future_first_bounds": [lo, hi],
            "gateway_future_ms": at,
            "head_at_future": head,
            "tail_at_future": tail,
            "gateway_missing_ms": [possible[n], min(certain.get(n, fifo[n]), fifo[n])],
            "fifo_missing_ms": fifo[n],
            "applied_missing_ms": applied.get(n),
            "fifo_future_endpoint_ms": fifo.get(last),
            "applied_future_endpoint_ms": applied.get(last),
        }
        # Confirm the region actually spent a substep empty AFTER the future
        # dequeue, while the missing input could not yet have reached gateway.
        # A pre-existing possible covering dequeue cannot prove that wait.
        slots = idle.get(n, [])
        i = bisect_right(slots, at)
        when = slots[i] if i < len(slots) else None
        witness["first_empty_after_future_ms"] = when
        witnessed[n] = witness
        if when is None:
            continue
        left = max(start[1], when)
        right = min(end[0], possible[n])
        witness["proven_empty_without_cover_ms"] = round(max(0, right - left), 3)
        witness["missed_substeps_before_any_possible_cover"] = sum(
            left <= s < right for s in slots
        )

    older = target - 1 - state(fifo[target])[0]
    require(older >= 0, "target applied before its admission")
    ready = max(fifo[target], applied.get(target - 1, fifo[target]))
    return {
        "duration_ms": duration(start, end),
        "start_state": at_restore,
        "time_budget_ms": components,
        "older_commands_ahead_at_target_admission": older,
        "target_wait_for_predecessors_ms": round(ready - fifo[target], 3),
        "target_at_head_to_application_ms": round(applied[target] - ready, 3),
        "target_sequence": target,
        "target_fifo_ms": fifo.get(target),
        "target_applied_ms": applied[target],
        "target_fifo_residence_ms": round(applied[target] - fifo[target], 3),
        "ambiguous_future_only_heads": sorted(uncertain - witnessed.keys()),
        "gap_witnesses": list(witnessed.values()),
    }


def ingress_at_call(n, first, last, cap, possible, certain, fifo, applied):
    earliest = possible.get(n)
    lower = cap if earliest is None else earliest
    uppers = [m[n] for m in (certain, fifo) if n in m]
    latest = min(uppers) if uppers else None
    require(last <= cap and (latest is None or lower <= latest),
            "unbounded capture or conflicting gateway/FIFO evidence")
    if applied.get(n, float("inf")) <= first:
        location = "already_applied"
    elif fifo.get(n, float("inf")) <= first:
        location = "already_admitted"
    elif latest is not None and latest <= first:
        location = "already_at_gateway"
    elif earliest is None or earliest > last:
        location = "not_yet_at_gateway"
    else:
        location = "clock_or_packet_ambiguity"
    return location, [math.floor((lower - last) * 1000) / 1000,
                      None if latest is None else math.ceil((latest - first) * 1000) / 1000]


def call_window(first, last, cut, restore, end):
    if cut["start_unix_ms"] <= first and last < cut["end_unix_ms"]:
        return "cut_first_2s"
    if restore[1] <= first and last <= end[0]:
        return "restored_to_settled"
    return None


def full_prefix_heads(calls, writes, possible, certain, fifo, applied, clock, cap, cut, restore, end):
    """Locate the repeated 24-command prefix of each saturated 48-command window."""
    transmitted = {(w["predictor"]["generation"], w["predictor"]["cycle"]) for w in writes if w.get("predictor")}
    offers = defaultdict(list)
    for w in writes:
        for sequence in range(int(w["first"]), int(w["last"]) + 1):
            offers[sequence].append(w["atUnixMs"])
    previous = None
    observations = []
    for call in calls:
        key = (call["generation"], int(call["applied"]) + 1) if call["pending"] == 48 else None
        repeated, previous = key is not None and key == previous, key
        if not repeated:
            continue
        first = call["atUnixMs"] + clock[0]
        last = call["doneUnixMs"] + clock[1]
        phase = call_window(first, last, cut, restore, end)
        if phase is None:
            continue
        head = key[1]
        positions = [ingress_at_call(n, first, last, cap, possible, certain, fifo, applied)
                     for n in range(head, head + 24)]
        missing = next((i for i, (where, _) in enumerate(positions) if where == "not_yet_at_gateway"), None)
        wrote = (call["generation"], call["cycle"]) in transmitted
        missing_case = None
        if missing is not None:
            sequence = head + missing
            missing_case = {"sequence": sequence, "gateway_minus_call_ms": positions[missing][1]}
            if not wrote:
                # Even a write with an overlapping timestamp could have been sent after the call.
                times = offers[sequence]
                i = bisect_left(times, first - clock[1])
                next_lower = times[i] + clock[0] if i < len(times) else cap
                upper = min((m[sequence] for m in (certain, fifo) if sequence in m), default=None)
                missing_case["arrived_from_a_prior_write"] = i > 0 and upper is not None and upper < next_lower
        observations.append(dict(
            phase=phase, cycle=call["cycle"], head=head, location=positions[0][0],
            write=wrote,
            gateway_minus_call_ms=positions[0][1],
            prefix_members=dict(Counter(where for where, _ in positions)),
            first_definitely_missing=missing_case,
        ))
    return observations


def received_fifo_tails(rows, calls, acks, snapshots, identity, clock, cut, restore, end):
    """Sample a hypothetical FIFO tail only at the pose's application substep."""
    tails = {}
    previous = 0
    for _, applied, tail in snapshots:
        if applied > previous:
            require(applied == previous + 1 and applied <= tail <= applied + 48,
                    "invalid application snapshot for pose hint")
            tails[applied] = tail
            previous = applied

    def binding(event):
        return (event["actor"], event["session"], event["realm"], event["generation"])

    delivered = {}
    for ack in acks:
        require(binding(ack) == identity, "pose hint crossed predictor identity")
        if ack["accepted"]:
            number = int(ack["seq"])
            require(number in tails or number == 0, "accepted ACK lacks application substep")
            # Repeated delivery of a pose keeps its original FIFO sample.
            delivered[number] = min(ack["doneUnixMs"], delivered.get(number, float("inf")))
    repeated = {row["cycle"]: row for row in rows}
    consumed = set()
    offers = []
    prior_shift = None
    ambiguous = set()
    last_cycle = 0
    for call in calls:
        cycle = call["cycle"]
        require(binding(call) == identity and cycle > last_cycle, "unbound or unordered send cycle")
        last_cycle = cycle
        if call["pending"] != 48:
            prior_shift = None
            continue
        applied = int(call["applied"])
        seen = delivered.get(applied)
        row = repeated.get(cycle)
        shift = tails.get(applied, applied) - applied
        if row is not None:
            require(row["head"] == applied + 1, "pose hint joined to the wrong call")
            row["pose_hint"] = None
        if not applied or seen is None or seen > call["atUnixMs"]:
            continue
        require(0 <= shift <= call["pending"], "FIFO hint beyond local history")
        if seen == call["atUnixMs"]:
            # The callback may already have consumed the opportunity at this call.
            if shift:
                consumed.add(applied)
                ambiguous.add(applied)
            continue
        age = round(call["atUnixMs"] - seen, 6)
        if row is not None:
            row["pose_hint"] = dict(shift=shift, age_ms=age)
        if not 0 < shift < 48 or applied in ambiguous:
            prior_shift = None
            continue
        once = applied not in consumed
        alternating = prior_shift != applied
        prior_shift = applied if alternating else None
        consumed.add(applied)
        phase = call_window(call["atUnixMs"] + clock[0], call["doneUnixMs"] + clock[1],
                            cut, restore, end)
        if phase is not None and (once or alternating):
            offers.append(dict(phase=phase, cycle=cycle, applied=applied,
                               first=applied+shift+1, count=min(24, 48-shift), age_ms=age,
                               once=once, alternating=alternating))
    return offers


def hint_totals(cells):
    totals = defaultdict(Counter)
    for cell in cells:
        for row in cell["full_prefix_heads"]:
            kind = "written" if row["write"] else "suppressed"
            arm = "single" if cell["cell"].endswith("-single") else "paced-full-prefix"
            counts = totals[(row["phase"], arm, kind)]
            counts["calls"] += 1
            hint = row["pose_hint"]
            if hint is None:
                counts["unmatched"] += 1
                continue
            shift = hint["shift"]
            counts["exact_pose"] += 1
            if shift:
                counts["advances_start"] += 1
                counts["old_prefix_commands_skipped"] += min(24, shift)
                counts["new_commands_offered"] += min(shift, 24, 48 - shift)
                counts["all_pending_already_in_fifo"] += shift == 48
                counts["advances_within_50ms_of_receipt"] += hint["age_ms"] < 50
                missing = row["first_definitely_missing"]
                if missing:
                    require(missing["sequence"] >= row["head"] + shift,
                            "delivered FIFO tail skips a provably missing input")
                    counts["starts_at_first_definitely_missing"] += missing["sequence"] == row["head"] + shift
    return [dict(phase=phase, sender=arm, offer=kind, **counts)
            for (phase, arm, kind), counts in sorted(totals.items())]


def prefix_totals(cells):
    groups = {}
    for cell in cells:
        arm = "single" if cell["cell"].endswith("-single") else "paced-full-prefix"
        for row in cell["full_prefix_heads"]:
            phase = groups.setdefault(row["phase"], {})
            arm_counts = phase.setdefault(arm, {})
            counts = arm_counts.setdefault("written" if row["write"] else "suppressed", Counter())
            counts["calls"] += 1
            counts["head_already_applied"] += row["location"] == "already_applied"
            counts["all_24_already_applied"] += row["prefix_members"].get("already_applied") == 24
            counts["all_24_already_at_gateway"] += sum(
                row["prefix_members"].get(key, 0) for key in ("already_at_gateway", "already_admitted", "already_applied")
            ) == 24
            missing = row["first_definitely_missing"]
            if missing is not None:
                counts["contains_a_definitely_missing_command"] += 1
                counts["missing_for_at_least_50_ms_more"] += missing["gateway_minus_call_ms"][0] >= 50
                if not row["write"]:
                    counts["missing_but_arrived_from_a_prior_write"] += missing["arrived_from_a_prior_write"]
    return groups


def reduce(folder, trial, comparison, inspect_prefix=False, inspect_hints=False):
    net, client, trace, cost, positions = (
        read(folder / p)
        for p in (
            "network.json",
            "network-client.json",
            "network-trace.json",
            "walk-bytes.json",
            "positions-and-latency.json",
        )
    )
    raw = {
        p: digest(folder / p)
        for p in (
            "network.json",
            "network-client.json",
            "network-trace.json",
            "region.log",
        )
    }
    require(
        raw == positions["files"]
        and raw["region.log"] == net["region_log_sha256"]
        and raw["network-client.json"] == net["network_client_sha256"]
        and raw["network-trace.json"] == trial["trace_sha256"] == cost["trace_sha256"]
        and raw["network.json"] == trial["network_sha256"] == cost["network_sha256"],
        "raw input hash mismatch",
    )
    for name in ("positions-and-latency.json", "walk-bytes.json"):
        raw[name] = digest(folder / name)
        require(raw[name] == comparison["evidence"][name], "modified derived receipt")
    actor, session = client["actor"], client["sessions"]["walker"]
    require(
        net["transport"] == trial["transport"] == cost["transport"]
        and positions["mode"] == trial["mode"] == cost["mode"]
        and positions["manifest"] == net["manifest_sha256"] == cost["manifest"],
        "mismatched transport, mode or visit",
    )
    require(
        net["complete"]
        and net["gateway_sessions"]["walker"] == [session]
        and session not in net["gateway_sessions"]["operator"]
        and (cost["actor"], cost["session"], cost["sender"])
        == (actor, session, trial["sender"] or "single"),
        "mismatched actor, session or sender",
    )
    steps = trace["steps"]
    keys = {
        (s["actor"], s["session"], s["realm"], s["generation"])
        for s in steps + trace["acks"]
    }
    require(
        len(keys) == 1 and next(iter(keys))[:2] == (actor, session),
        "predictor identity changed",
    )
    realm = next(iter(keys))[2]
    clock = cost["host_minus_predictor_clock_ms"]
    rounds = [r for c in trace["clocks"] for r in c["rounds"] if r["realm"] == realm]
    times = net["outage"]
    anchor = times["clock_after_install"]
    err = (anchor["after_ns"] - anchor["before_ns"]) / 1e6 + 0.2
    expected = [
        max(r["hostBeforeUnixMs"] - r["atUnixMs"] for r in rounds) - err,
        min(r["hostAfterUnixMs"] - r["atUnixMs"] for r in rounds) + err,
    ]
    require(clock == expected and clock[0] <= clock[1], "invalid predictor/host clock")
    clock = [
        clock[0] - 1,
        clock[1] + 1,
    ]  # Same log tolerance as the suffix-admission oracle.
    anchor = times["clock_after_removal"]
    start = [
        (anchor["unix_ns"] + times[op] - anchor[k]) / 1e6
        for op, k in (("remove_start_ns", "after_ns"), ("removed_ns", "before_ns"))
    ]
    require(start[0] <= start[1], "inverted filter bracket")
    court = positions["phases"][1]
    eligible = [
        s
        for s in court["samples"]
        if s["ack_ms"] is not None
        and s["ack_accepted"]
        and str(s["revision"]) == "3"
        and s["panel"] == "Open"
    ]
    cert = TRACE["convergence"](eligible, court["walker_observation_unix_ms"])
    require(
        cert is not None and cert == court["settled_after_walker_observation"],
        "unverified settled run",
    )
    target = cert["first_seq"]
    acks = [a for a in trace["acks"] if int(a["seq"]) == target and a["accepted"]]
    require(
        len(acks) == 1
        and acks[0]["atUnixMs"]
        == next(s["ack_ms"] for s in eligible if s["seq"] == target),
        "settlement is not an actual delivered ACK",
    )
    end = [acks[0]["atUnixMs"] + clock[0], acks[0]["doneUnixMs"] + clock[1]]
    writes = [
        w for w in trace["walkWrites"] if w["message"] == 2 and w["actor"] == actor
    ]
    require(
        writes
        and all(
            w["component"] == client["walk_steps_type"] and not w.get("threw")
            for w in writes
        )
        and len({(w["realm"], w["connection"]) for w in writes}) == 1
        and [w["atUnixMs"] for w in writes] == sorted(w["atUnixMs"] for w in writes),
        "unbound or unordered movement writes",
    )
    cap = writes[-1]["atUnixMs"] + clock[0]
    require(cap >= end[1], "partial write capture")
    fifo, applied, idle, snapshots, gateway = regional(
        folder / "region.log", actor, session
    )
    ranges, possible, certain = packet_ranges(writes, gateway, clock[0], cap)
    recovery = timeline(
        fifo, applied, idle, snapshots, ranges, possible, certain, start, end, target
    )
    if inspect_prefix:
        recovery["full_prefix_heads"] = full_prefix_heads(
            trace["sendCalls"], writes, possible, certain, fifo, applied, clock, cap,
            cost["windows"]["cut_first_2s"], start, end,
        )
    if inspect_hints:
        recovery["sampled_hint_offers"] = received_fifo_tails(
            recovery["full_prefix_heads"], trace["sendCalls"], trace["acks"], snapshots,
            next(iter(keys)), clock, cost["windows"]["cut_first_2s"], start, end,
        )
    # The counting interval below is the predictor's own clock with uncertain
    # start aligned to the kernel; its endpoint is the actual ACK in this realm.
    endpoint = acks[0]["atUnixMs"]
    costs = []
    for boundary, offset in [(start[1], clock[0]), (start[0], clock[1])]:
        offered = [
            w
            for w in writes
            if w["atUnixMs"] + offset >= boundary and w["atUnixMs"] < endpoint
        ]
        require(
            all(w.get("predictor", {}).get("packetIndex") in (1, 2) for w in offered),
            "unattributed offered bytes",
        )
        costs.append(
            {
                k: sum(
                    w["wireBytes"]
                    for w in offered
                    if w["predictor"]["packetIndex"] == slot
                )
                for k, slot in (("prefix", 1), ("suffix", 2))
            }
        )
    return dict(
        cell=folder.name,
        actor=actor,
        session=session,
        sha256=raw,
        start_host_ms=start,
        settled_ack_host_ms=end,
        clock_offset_ms=clock,
        offered_recovery_bytes=[costs[0], costs[1]],
        **recovery,
    )


def totals(cells):
    def bounds(pairs):
        pairs = list(pairs)
        return [round(sum(pair[i] for pair in pairs), 3) for i in (0, 1)]

    return {
        "visits": len(cells),
        "duration_ms": bounds(c["duration_ms"] for c in cells),
        "time_budget_ms": {
            metric: bounds(c["time_budget_ms"][metric] for c in cells)
            for metric in cells[0]["time_budget_ms"]
        },
        "offered_recovery_bytes": {
            kind: bounds(
                [c["offered_recovery_bytes"][i][kind] for i in (0, 1)] for c in cells
            )
            for kind in ("prefix", "suffix")
        },
        "ahead_arrivals": sum(len(c["gap_witnesses"]) for c in cells),
        "proven_empty_without_cover_ms": round(
            sum(
                w.get("proven_empty_without_cover_ms", 0)
                for c in cells
                for w in c["gap_witnesses"]
            ),
            3,
        ),
        "target_wait_for_predecessors_ms": round(
            sum(c["target_wait_for_predecessors_ms"] for c in cells), 3
        ),
    }


def shifted_refill(offers, gateway, tail, head, extra, start, stop, clock_lo, *, distinct=False):
    """Bound contiguous receipt under every compatible original offer."""
    require(start[0] <= start[1] < stop and extra in (0, 1) and tail < head <= head + extra <= tail + 48,
            "invalid refill window")
    by_end = defaultdict(list)
    for offer in offers:
        for key in ("old", "updated"):
            if key in offer:
                first, count = offer[key]
                require(first >= 1 and 1 <= count <= 24 and first + count - 1 <= head + (extra if key == "updated" else 0),
                        "invalid refill packet")
        if "old" in offer:
            first, count = offer["old"]
            by_end[first + count - 1].append(offer)
    require(all(a["cycle"] < b["cycle"] and a["at"] <= b["at"] for a, b in zip(offers, offers[1:])),
            "unordered refill offers")
    require(gateway == sorted(gateway, key=lambda x: x[0]), "unordered gateway receipts")
    seen, forced = Counter(), Counter()
    tails = {tail}
    rows = []
    for at, last in gateway:
        if at < start[0]:
            continue
        require(at > start[1], "gateway receipt overlaps filter removal")
        if at >= stop:
            break
        matches = [o for o in by_end[last] if o["at"] + clock_lo <= at]
        require(matches, "gateway endpoint has no refill write")
        if distinct:
            # Nested timestamp eligibility sets. Once the number of receipts
            # equals the number of eligible writes, every one has been used.
            # Leave every other ambiguous assignment in the envelope.
            seen[last] += 1
            require(seen[last] <= len(matches), "more receipts than eligible writes")
            eligible = len(matches)
            matches = matches[forced[last]:]
            if seen[last] == eligible:
                forced[last] = eligible
        # A suppressed projected repeat contributes no range. Never join
        # several alternative packets into a single hypothetical dequeue.
        choices = {tuple(o.get("updated", ())) for o in matches}
        following = set()
        for prior in tails:
            for packet in choices:
                end = prior
                if packet and packet[0] <= prior + 1:
                    end = max(prior, sum(packet) - 1)
                following.add(end)
        tails = following
        rows.append({"at_ms": at, "last": last, "matching_writes": len(matches),
                     "ranges": [list(r) for r in sorted(choices)],
                     "first_missing": [min(tails) + 1, max(tails) + 1]})
    require(rows, "no gateway refill before recorded release")
    return rows


def refill_feedback(trace, head, release, opportunity):
    """First captured pose callback that could cover the extra service slot."""
    tick, _, _, _, when, *_ = opportunity
    actual = next(a for a in trace["acks"] if a["accepted"] and int(a["seq"]) >= head)
    require(int(actual["seq"]) == head and actual["doneUnixMs"] == release
            and not actual["window"]["draining"], "unmatched drain release")
    candidate = next(a for a in trace["acks"] if int(a["packet"]["tick"]) >= tick)
    require(int(candidate["packet"]["preparedUs"]) / 1000 >= when
            and candidate["doneUnixMs"] >= release, "pose predates refill slot")
    inputs = [s for s in trace["steps"] if head <= int(s["seq"]) <= head + 1]
    require(len(inputs) == 2 and all(inputs[0][key] == inputs[1][key]
                                    for key in ("forward", "right", "heading", "run")),
            "held movement changed across drain")
    return {"original_tick": int(actual["packet"]["tick"]), "candidate_tick": int(candidate["packet"]["tick"]),
            "release_delay_ms": candidate["doneUnixMs"] - release,
            "original_steps_until_callback": sum(actual["window"]["ordinal"] < s["window"]["ordinal"]
                                                 < candidate["window"]["ordinal"] for s in trace["steps"]),
            "sample_revision": inputs[0]["revision"], "resume_revision": inputs[1]["revision"],
            "callback_revision": candidate["revision"]}


def refill_pressure(calls, writes, start, gateway, clock):
    """Count possible and definite calls after restoration but before first receipt."""
    require(start[0] <= start[1] < gateway and clock[0] <= clock[1], "unordered refill clocks")
    counts = {name: [0, 0] for name in ("calls", "writes", "nonpositive", "suppressed")}
    audit = runpy.run_path(str(HERE / "check-door-walk-bytes.py"))
    retries, moved = audit["retry_cycles"](calls), audit["moved_cycles"](calls)

    def count(name, at):
        counts[name][0] += start[1] <= at + clock[0] and at + clock[1] < gateway
        counts[name][1] += start[0] <= at + clock[1] and at + clock[0] < gateway

    for call in calls:
        at = call["atUnixMs"]
        write = writes.get(call["cycle"])
        if write:
            count("writes", write["atUnixMs"])
        if at + clock[1] < start[0] or at + clock[0] >= gateway:
            continue
        repeat = int(call["offeredEnd"]) == int(call["applied"]) + min(24, call["pending"])
        pressure = call["desiredSize"] <= 0
        suppressed = call["cycle"] in moved or (pressure and repeat and call["cycle"] not in retries)
        require(call["deferRepeats"] and call["pending"] and (write is None) == suppressed,
                "unexpected refill suppression")
        count("calls", at)
        if pressure:
            count("nonpositive", at)
        if not write:
            count("suppressed", at)
    return counts


def removal_bracket(net):
    times = net["outage"]
    anchor = times["clock_after_removal"]
    start = [(anchor["unix_ns"] + times[op] - anchor[k]) / 1e6
             for op, k in (("remove_start_ns", "after_ns"), ("removed_ns", "before_ns"))]
    return start


def refill_visit(root, trial):
    folder = root / (trial["matrix"] + "-" + trial["turn"]) / (trial["matrix"] + "-" + trial["arm"])
    net, trace, cost, positions = (read(folder / name) for name in
        ("network.json", "network-trace.json", "walk-bytes.json", "positions-and-latency.json"))
    require(set(positions["files"]) == {"network.json", "network-client.json", "network-trace.json", "region.log"}
            and all(digest(folder / name) == sha for name, sha in positions["files"].items())
            and cost["trace_sha256"] == positions["files"]["network-trace.json"]
            and cost["network_sha256"] == positions["files"]["network.json"], "changed refill capture")
    actor, session = cost["actor"], cost["session"]
    slots = []
    admissions, applied, _, snapshots, gateway = regional(folder / "region.log", actor, session, slots=slots)
    start = removal_bracket(net)
    lo = cost["host_minus_predictor_clock_ms"][0] - 1
    _, consumed, tail = next(s for s in reversed(snapshots) if s[0] < start[0])
    require(consumed == tail and all(a == b == tail for at, a, b in snapshots if start[0] <= at <= start[1]),
            "ambiguous or nonempty queue at restoration")
    head, extra = trial["head"], trial["extra"]
    writes = {w["predictor"]["cycle"]: w for w in trace["walkWrites"] if w.get("predictor")}
    offers = trial["offers"]
    for offer in offers:
        if "old" in offer:
            write = writes[offer["cycle"]]
            require(write["atUnixMs"] == offer["at"] and offer["old"] == [int(write["first"]), write["count"]],
                    "changed original refill write")
    stop = trial["release"] + lo
    require(all(int(w["last"]) <= tail for c, w in writes.items() if c < offers[0]["cycle"])
            and all(w["atUnixMs"] + lo >= stop for c, w in writes.items() if c > offers[-1]["cycle"]),
            "unaccounted refill write")
    rows = shifted_refill(offers, gateway, tail, head, extra, start, stop, lo)
    distinct = shifted_refill(offers, gateway, tail, head, extra, start, stop, lo, distinct=True)
    target = head + extra
    # Compare coverage with the first real opportunity after the original
    # head. Receipt alone does not establish admission or physical contact.
    i = next(i for i, s in enumerate(slots) if s[5] == head - 1 and s[6] == head)
    slot = slots[i + 1]
    require(slot[5] == slot[6] == head and applied[head] < stop and admissions[tail + 1] >= rows[0]["at_ms"],
            "missing idle slot after recorded head")

    def reached(sequence):
        return [next((r["at_ms"] for r in sequence if r["first_missing"][k] > target), None) for k in (1, 0)]

    feedback = None
    if extra and reached(rows)[0] is not None and reached(rows)[0] < slot[2]:
        feedback = refill_feedback(trace, head, trial["release"], slot)
        feedback["application_advance_ms"] = applied[head + 1] - slot[4]
        physical, decisions = TRACE["regional"](folder / "region.log")
        prior, following = (physical[actor, n] for n in (head, head + 1))
        require(prior[2] == following[2] == "Open" and decisions[3][0] < prior[0] <= slot[4]
                < following[0] < decisions[4][0], "refill crosses a regional door change")
        feedback["regional_feet"] = [prior[3], following[3]]
    for row, restricted in zip(rows, distinct):
        row["distinct_first_missing"] = restricted["first_missing"]
        row["distinct_matching_writes"] = restricted["matching_writes"]
    return {**{k: trial[k] for k in ("matrix", "turn", "arm", "head", "extra")},
            "trace_sha256": cost["trace_sha256"], "manifest_sha256": net["manifest_sha256"],
            "kernel_sha256": net["served_assets"]["/route/bollard-motion.wasm"],
            "pressure": refill_pressure(trace["sendCalls"], writes, start, rows[0]["at_ms"],
                                        [lo, cost["host_minus_predictor_clock_ms"][1] + 1]),
            "restore_ms": start, "next": tail + 1, "gateway": rows, "through_target_ms": reached(rows),
            "distinct_through_target_ms": reached(distinct), "conditional_feedback": feedback,
            "first_idle": {"tick": slot[0], "slot": slot[1], "cutoff_ms": list(slot[2:4]), "at_ms": slot[4]},
            "release_lower_ms": stop, "new_offers_without_original": sum("updated" in o and "old" not in o for o in offers)}


def refill_matrix(root):
    import subprocess
    replay = HERE / "visit/route/check-walk-feedback.mjs"
    trials = json.loads(subprocess.check_output(["node", str(replay), str(root), "--refill"]))
    expected = {(matrix, turn, arm) for matrix, other in (("frame", "wake"), ("partial", "partial"))
                for turn in ("now", "settled") for arm in ("frame", other)}
    require(len(trials) == 8 and {(t["matrix"], t["turn"], t["arm"]) for t in trials} == expected,
            "missing or duplicate refill trial")
    return {"sender_sha256": digest(replay), "oracle_sha256": digest(Path(__file__)),
            "visits": [refill_visit(root, trial) for trial in trials]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("matrix", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--admission-hints", action="store_true",
                        help="measure FIFO tails available through the poses actually received")
    parser.add_argument("--refill", action="store_true", help="replay shifted packets through the recorded drain")
    args = parser.parse_args()
    if args.refill:
        require(not args.admission_hints, "incompatible refill and hint studies")
        args.output.write_text(json.dumps(refill_matrix(args.matrix), indent=2, allow_nan=False) + "\n")
        return
    matrix = read(args.matrix / "paired-trials.json")
    comparison = read(args.matrix / "comparison.json")
    inspect_prefix = matrix.get("comparison") == "full-prefix-balanced"
    require(not args.admission_hints or inspect_prefix, "pose hint study requires full-prefix visits")
    candidate = "paced-full-prefix" if inspect_prefix else "paced-suffix"
    require(
        comparison["matrix_sha256"] == digest(args.matrix / "paired-trials.json")
        and len(matrix["trials"]) == 16
        and all(t["complete"] for t in matrix["trials"]),
        "complete bound 16-cell matrix required",
    )
    expected = {
        f"{mode}-{transport}-{order}-{arm}"
        for mode in ("page", "worker")
        for transport in ("websocket", "webtransport")
        for order in ("ab", "ba")
        for arm in ("single", candidate)
    }
    require(
        {t["name"] for t in matrix["trials"]} == expected,
        "unexpected or duplicate visit",
    )
    cells = []
    for t in matrix["trials"]:
        pair = f"{t['mode']}-{t['transport']}-{t['order']}"
        cells.append(
            reduce(
                args.matrix / t["name"],
                t,
                comparison["pairs"][pair][t["sender"] or "single"],
                inspect_prefix, args.admission_hints,
            )
        )
    args.output.write_text(
        json.dumps(
            {
                "matrix_sha256": comparison["matrix_sha256"],
                "comparison_sha256": digest(args.matrix / "comparison.json"),
                "totals": totals(cells),
                "by_transport": {
                    t: totals([c for c in cells if f"-{t}-" in c["cell"]])
                    for t in ("websocket", "webtransport")
                },
                **({"repeated_full_prefix": prefix_totals(cells)} if inspect_prefix else {}),
                **({"received_fifo_tails": hint_totals(cells)} if args.admission_hints else {}),
                "cells": cells,
            },
            indent=2,
            allow_nan=False,
        )
        + "\n"
    )


if __name__ == "__main__":
    main()
