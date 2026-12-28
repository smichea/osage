#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare paired S5 builds or B walk schedules, retaining failed series in the timing population."""

import argparse
import json
from collections import Counter
from fractions import Fraction
from pathlib import Path
import runpy
import subprocess
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
AUDIT = runpy.run_path(str(HERE / "audit-mirror-s5.py"))
require = AUDIT["require"]
CELLS = runpy.run_path(str(HERE / "check-mirror-s5.py"))["CELLS"]


def read(path):
    return json.loads(path.read_bytes())


def campaign(directory, selected=CELLS):
    cells = {}
    for name, transport, order in selected:
        c = read(directory / name / "cell.json")
        require(c["complete"] and (c["transport"], c["order"]) == (transport, order), ("wrong cell", name))
        require(c["pause_b_ms"] == 1000 and c["reader_args"] in ([], ["refill"], ["refill18"], ["cadence"], ["gateway"], ["gateway", "cadence"])
                and c["release_clock"] and c["action_clocks"] and c["action_cutoffs"], ("wrong workload", name))
        cells[name] = {key: c[key] for key in ("manifest", "readers", "server", "netem_seed", "reader_args")}
        cells[name]["walk_extension"] = c.get("walk_extension", 0)
        cells[name]["selector_timers"] = c.get("selector_timers", 0)
        cells[name]["walk_repeat"] = c.get("walk_repeat", False)
        cells[name]["walk_scan"] = c.get("walk_scan", False)
        cells[name]["walk_ready"] = c.get("walk_ready", False)
        cells[name]["walk_input"] = c.get("walk_input", False)
        cells[name]["walk_delay"] = c.get("walk_delay", 0)
        cells[name]["defer_tail"] = c.get("defer_tail", False)
        cells[name]["view_lead"] = c.get("view_lead")
        cells[name]["hold_view"] = c.get("hold_view", False)
        cells[name]["datagram_receive"] = c.get("datagram_receive", False)
        cells[name]["score_receive"] = c.get("score_receive", False)
    reference = cells[selected[0][0]]
    require(all(c == reference for c in cells.values()), "mixed campaign inputs")
    return reference


def match(pairs, refill=None, cadence=False, discovery=False, view_lead=None, compare_tail=False, compare_delay=None, compare_scan=False, compare_repeat=False, compare_selector=0, compare_hold=False, compare_extension=0):
    """Match all inputs except the deliberate change and distinct network seeds."""
    require(not (refill and (cadence or discovery)), "mixed reader trials")
    mode = {None: [], 12: ["refill"], 18: ["refill18"]}[refill]
    control = ["gateway"] if discovery and cadence else []
    if discovery:
        mode = ["gateway"]
    if cadence:
        mode = control+["cadence"]
    if view_lead is not None:
        require(type(view_lead) is int and 0 <= view_lead <= 5, "invalid view lead")
        control = mode
    paired_cadence = compare_extension or compare_hold or compare_selector or compare_repeat or compare_scan or compare_tail or compare_delay is not None
    if paired_cadence:
        require(cadence and discovery and view_lead is not None, "walk trial requires paired gateway cadence")
    if compare_delay is not None:
        require(not compare_tail and type(compare_delay) is int and 0 < compare_delay < 40, "invalid delay comparison")
    seen = set()
    builds = None
    for a, b in pairs:
        require(a["netem_seed"] == b["netem_seed"] and a["netem_seed"] not in seen, "wrong or repeated seed")
        seen.add(a["netem_seed"])
        require(a["readers"] == b["readers"] and a["manifest"] == b["manifest"], "different workload")
        require(a.get("reader_args", []) == control and b.get("reader_args", []) == mode,
                "wrong reader modes")
        require(a.get("defer_tail", False) is False and b.get("defer_tail", False) is compare_tail,
                "wrong final slot pairing")
        require(a.get("view_lead") == (view_lead if paired_cadence else None) and b.get("view_lead") == view_lead,
                "wrong view lead pairing")
        require((a["server"] == b["server"]) == (bool(mode) or view_lead is not None), "wrong server pairing")
        require(a.get("walk_extension", 0) == 0 and b.get("walk_extension", 0) == compare_extension,
                "wrong State extension pairing")
        if compare_extension:
            require(compare_extension in (10, 12) and a.get("hold_view") is False and a.get("walk_ready")
                    and a.get("walk_input") and a.get("score_receive") and not (compare_hold or compare_selector
                    or compare_repeat or compare_scan or compare_tail) and compare_delay is None, "invalid State extension pair")
        if compare_hold:
            require(a.get("hold_view") is True and b.get("hold_view") is False and a.get("score_receive")
                    and not (compare_tail or compare_scan or compare_repeat or compare_selector)
                    and compare_delay is None, "invalid reader hold pair")
        else:
            require(a.get("hold_view", False) == b.get("hold_view", False), "different view delays")
        require(a.get("score_receive", False) == b.get("score_receive", False), "different score clocks")
        require(a.get("datagram_receive", False) == b.get("datagram_receive", False), "different datagram clocks")
        require(a.get("walk_scan", False) is False and b.get("walk_scan", False) is compare_scan, "wrong scan pair")
        require(a.get("walk_repeat", False) is False and b.get("walk_repeat", False) is compare_repeat,
                "wrong repeat pair")
        require(a.get("selector_timers", 0) == 0 and b.get("selector_timers", 0) == compare_selector,
                "wrong live selector pairing")
        if compare_selector:
            require(compare_selector in (1, 2) and not (compare_repeat or compare_scan or compare_tail)
                    and compare_delay is None and a.get("walk_input"), "invalid live selector trial")
        if compare_scan or compare_repeat:
            require(not (compare_scan and compare_repeat) and not compare_tail and compare_delay is None and a.get("walk_input") and a.get("walk_ready"),
                    "reader trial requires matching timed starts")
        require(a.get("walk_ready", False) == b.get("walk_ready", False), "different walk backlog clocks")
        require(a.get("walk_input", False) == b.get("walk_input", False), "different input clocks")
        if compare_delay is not None:
            require(a.get("walk_input") and a.get("walk_delay", 0) == 0 and b.get("walk_delay") == compare_delay,
                    "wrong timed walk starts")
        else:
            require(a.get("walk_delay", 0) == b.get("walk_delay", 0), "different walk starts")
        current = dict(walk_ready=a.get("walk_ready", False),
                       walk_input=a.get("walk_input", False), walk_delay=a.get("walk_delay", 0), datagram_receive=a.get("datagram_receive", False),
                       left=a["server"], right=b["server"], readers=a["readers"], manifest=a["manifest"],
                       hold_view=a.get("hold_view", False), score_receive=a.get("score_receive", False))
        require(builds is None or builds == current, "build or workload changed between seeds")
        builds = current
    return builds


def third_view_budget(pause, clocks, eligibility):
    """Intersect B's record intervals with both bounds of the third-view deadline."""
    a, b = clocks["A"], clocks["B"]
    tick = eligibility["latestThird"]
    require(a["first"] == b["first"] == eligibility["first"] and
            a["last"] == b["last"] == eligibility["last"] and
            a["first"] < tick == a["last"]-22, "wrong third-view window")
    local = a["phases"][tick-a["first"]]
    target = b["phases"][tick-1-b["first"]]
    require(local["tick"] == tick and AUDIT["previous_publication"](local, target) ==
            eligibility["previousPublication"], "wrong third-view publication")
    begin, end = local["assembly_us"]
    resume, resumed = pause["resume_us"], pause["resumed_us"]
    require(resume <= resumed <= begin, "third view precedes resume")
    spans, updates = [], []
    for t, row in enumerate(b["phases"], b["first"]):
        start, stop = row["record_span_us"]
        synced, renamed = row["publication_us"]
        flushed = synced-row["record_us"]["file_sync"]
        committed = renamed+row["record_us"]["directory_sync"]
        require(t == row["tick"] and start <= flushed <= synced <= renamed <= committed <= stop
                and (not spans or spans[-1][1] <= start), "invalid regional record intervals")
        spans.append((start, stop, flushed, synced, renamed, committed))
        opened, closed = row["update_span_us"]
        display, assembled = row["assembly_us"]
        require(opened <= start <= stop <= display <= assembled <= closed and
                (not updates or updates[-1][-1] <= opened), "overlapping update stages")
        updates.append((opened, start, stop, display, assembled, closed))
    require(spans[0][1] <= resume and spans[-1][0] >= end, "record trace does not bracket deadline")

    def intersect(left, right):
        def duration(lo, hi):
            return max(0, min(hi, right)-max(lo, left))
        record = file_sync = directory_sync = 0
        for start, stop, flushed, synced, renamed, committed in spans:
            record += duration(start, stop)
            file_sync += duration(flushed, synced)
            directory_sync += duration(renamed, committed)
        return dict(available=right-left, record=record, file_sync=file_sync, directory_sync=directory_sync,
                    other_record=record-file_sync-directory_sync, outside_record=right-left-record)

    def outside_sync(left, right, totals):
        # Clip the interrupted update and the publication tick separately.
        # The intervals between updates include any wait for operator releases.
        stages = dict(before_record=0, other_record=totals["other_record"], assembly=0, after_record_other=0)
        def duration(lo, hi):
            return max(0, min(hi, right)-max(lo, left))
        for opened, start, stop, display, assembled, closed in updates:
            stages["before_record"] += duration(opened, start)
            stages["assembly"] += duration(display, assembled)
            stages["after_record_other"] += duration(stop, display)+duration(assembled, closed)
        total = totals["outside_record"]+totals["other_record"]
        stages["between_updates"] = total-sum(stages.values())
        require(stages["between_updates"] >= 0, "negative inter-update time")
        return dict(total=total, **stages)

    # Publication is bracketed by sync completion and rename return. The
    # directory sync on the target record starts outside both bounds.
    synced, renamed = target["publication_us"]
    before = intersect(resumed, max(resumed, synced))
    after = intersect(resume, max(resume, renamed))
    publication = eligibility["previousPublication"]
    deficit = dict(min_us=publication["min_us"]-after["file_sync"]-after["directory_sync"],
                   max_us=publication["max_us"]-before["file_sync"]-before["directory_sync"])
    non_sync = dict(min_us=outside_sync(resumed, max(resumed, synced), before),
                    max_us=outside_sync(resume, max(resume, renamed), after))
    return dict(tick=tick, peer_tick=tick-1, min_us=intersect(resumed, begin), max_us=intersect(resume, end),
                outside_sync=non_sync,
                to_publication=dict(min_us=before, max_us=after), excess_over_sync=deficit)


def connection_times(rows, joins, order, gateway):
    """Match the SDK's six serial handshakes to the local gateway logs."""
    observers = ("old", "new") if order == "ab" else ("new", "old")
    labels = [f"{side}-{role}" for side in "AB" for role in ("player", *observers)]
    require(order in ("ab", "ba") and len(rows) == len(joins) == 6, "wrong discovery workload")
    lookup = connect = previous = 0
    for i, (row, join, label) in enumerate(zip(rows, joins, labels, strict=True)):
        require(row["label"] == join["label"] == label and row["port"] == (7878 if i < 3 else 7880),
                "wrong gateway or reader order")
        require(row["lookup"] is (not gateway or i in (0, 3)), "wrong discovery schedule")
        start, opened, end = (row[k] for k in ("start_us", "connect_us", "end_us"))
        require(previous <= start <= opened <= join["at_us"] <= end, "inconsistent gateway handshake")
        if row["lookup"]:
            lookup += opened-start
        connect += end-opened
        previous = end
    return dict(lookups=sum(row["lookup"] for row in rows), lookup_us=lookup, connect_us=connect,
                elapsed_us=previous-rows[0]["start_us"], join_span_us=joins[-1]["at_us"]-joins[0]["at_us"])


def display_index(writers):
    by_component = {}
    for session, rows in writers.items():
        for row in rows:
            if row["kind"] == "change" and row["lane"] == "game":
                key = (session, row["entity"], row["digest"])
                require(key not in by_component, "ambiguous display component")
                by_component[key] = row
    return by_component


def receive_stages(samples, earliest, read):
    """Measure extraction through SDK return, keeping the final chunk timestamp."""
    require(isinstance(samples, list) and len(samples) == 5 and all(type(t) is int for t in samples)
            and samples == sorted(samples) and earliest <= samples[0] and type(read) is int and samples[-1] <= read,
            "invalid SDK receive timing")
    chunk, frame, decoded, reserved, received = samples
    return dict(stamps_us=samples, frame_us=frame-chunk, decode_us=decoded-frame, capacity_us=reserved-decoded,
                delivery_us=received-reserved, consumer_us=read-received, chunk_to_read_us=read-chunk)


def link_display(item, display, capture, queue, by_component, sdk_receive):
    session, entity, tick = (display[k] for k in ("session", "entity", "tick"))
    key = (session, entity, display["digest"])
    require(key in by_component, "missing display write")
    row = by_component.pop(key)
    require(row["accepted"] == "true", "unaccepted display write")
    size = display["bytes"]
    require(size > 0 and row["end"]-row["start"] == size+(size.bit_length()+6)//7,
            "wrong length-delimited display size")
    pop_key = ((session, tick, "display", entity), "pop")
    require(pop_key in queue, "missing display pop")
    pop = queue[pop_key][0]
    dequeued, before, after = (row[k] for k in ("dequeued_us", "before_us", "after_us"))
    read = display["read_us"]
    require(capture <= pop <= dequeued <= before <= read <= item["applied_us"] and before <= after,
            "inconsistent display write timing")
    if sdk_receive:
        sdk_read = display.get("sdk_read_us", read)
        item["sdk"] = receive_stages(display.get("sdk_stream_us"), before, sdk_read)
        require(sdk_read <= read, "invalid SDK receive timing")
        chunk = item["sdk"]["stamps_us"][0]
        item["sdk"].update(return_to_chunk_us=chunk-after, reader_wait_us=read-sdk_read)
        if "poll_us" in item:
            item["sdk"]["chunk_minus_poll_us"] = [chunk-t for t in reversed(item["poll_us"])]
    # A writer can resume after the SDK read. Retain the signed difference.
    item["display"] = dict(entity=entity, digest=display["digest"], stream=row["stream"],
                           byte_range=[row["start"], row["end"]], pop_us=pop, read_us=read,
                           write_us=[before, after], capture_to_pop_us=pop-capture,
                           pop_to_dequeue_us=dequeued-pop, dequeue_to_write_us=before-dequeued,
                           in_write_us=after-before, return_to_read_us=read-after, pop_to_read_us=read-pop,
                           read_to_apply_us=item["applied_us"]-read)
    if "poll_us" in item:
        item["display"]["read_minus_poll_us"] = [read-t for t in reversed(item["poll_us"])]


def display_times(actions, displays, queue, writers, sdk_receive=False):
    """Join independently decoded trigger bytes to a single reliable game-stream write."""
    by_component = display_index(writers)
    require(len(actions) == len(displays), "missing triggering display")
    for action, display in zip(actions, displays, strict=True):
        session, tick = display["session"], display["tick"]
        require((session, tick, display["request"]) == (action["session"], action["view_tick"], action["request"]),
                "display action mismatch")
        link_display(action["immediate"], display, action["capture_unix_us"], queue, by_component, sdk_receive)


def fourth_request(events, rows, writers, frames):
    """Bound concurrent activity without treating reverse traffic as an action delivery receipt."""
    if len(events) < 4:
        return None
    require([e["request"] for e in events] == [1, 2, 3, 4], "wrong action order")
    previous, event = events[2:]
    stream = event["stream"]
    start = event["sdk_write"]["stamps_us"][-1]
    end = stream["read_us"]
    session = stream["session"]
    require(previous["stream"]["session"] == session == rows[0]["session"]
            and previous["stream"]["reader_task"] == stream["reader_task"]
            and previous["stream"]["read_us"] <= end <= event["gateway_us"], "wrong action reader")
    lo, hi = frames[event["final_tick"]][:2]
    require([lo, hi] == event["poll_us"] and lo <= hi, "wrong final action poll")
    writes = [r for r in writers[session] if r["lane"] == "game" and start < r["before_us"] <= r["after_us"] < end]
    reads = [r for r in rows if r["kind"] in ("display", "state") and start < r["read_us"] < end]
    polls = [tick for tick, (before, after, *_) in frames.items() if start < before <= after < end]
    # A sending task may resume after the remote reader. Keep that signed difference.
    return dict(write_to_read_us=end-start, read_to_gateway_us=event["gateway_us"]-end,
                write_margin_us=[lo-start, hi-start], read_margin_us=[lo-end, hi-end],
                previous_read_gap_us=end-previous["stream"]["read_us"],
                polls=sorted(t-event["view"] for t in polls),
                game_writes=len(writes), game_bytes=sum(w["end"]-w["start"] for w in writes),
                display_reads=sum(r["kind"] == "display" for r in reads),
                state_reads=sum(r["kind"] == "state" for r in reads))


def walk_gap(rows, first, resume, finish, timeline):
    """Bound a reader silence by two actual reads within the active walk."""
    reads = [r for r in rows if "read_us" in r and resume <= r["read_us"] <= finish]
    def duration(pair):
        return pair[1]["read_us"]-pair[0]["read_us"]
    pair = max(zip(reads, reads[1:]), key=duration, default=None)
    if pair is None:
        return None
    start, end = [r["read_us"] for r in pair]
    def endpoint(row):
        return dict(kind=row["kind"], offset=row["tick"]-first if "tick" in row else None, read_us=row["read_us"])
    counts = {}
    for label, ticks in timeline.items():
        def during(key):
            return [t for t in ticks if t[key] is not None and start < t[key] < end]
        states = during("state_us")
        counts[label] = dict(pops=len(during("pop_us")), displays=len(during("display_us")),
                             states=[t["offset"] for t in states],
                             ack=max((t["ack"] for t in states if t["ack"] is not None), default=None))
    return dict(start=endpoint(pair[0]), end=endpoint(pair[1]), duration_us=end-start, during=counts)


def datagram_reads(rows):
    """Use the transport read as the delivery bound, even during consumer backlog."""
    history = {}
    previous = 0
    for row in rows:
        if row["kind"] != "state":
            continue
        stamps = row.get("sdk_datagram_us")
        require(isinstance(stamps, list) and len(stamps) == 3 and all(type(t) is int for t in stamps)
                and max(previous, row["prepared_us"]) <= stamps[0] <= stamps[1] <= stamps[2] <= row["read_us"],
                "invalid SDK datagram timing")
        tick = row["tick"]
        require(tick not in history, "split or duplicate walk datagram")
        previous = stamps[0]
        history[tick] = dict(tick=tick, preparedUs=row["prepared_us"], bytes=row["bytes"],
                             readUnixMs=Fraction(previous, 1000), sdk_us=stamps, received=row["read_us"])
    return history


def walk_datagrams(work, readers, progress, first, queue):
    """The S5 fixture uses one datagram per State. Leave unseen deliveries unresolved."""
    fifo = runpy.run_path(str(HERE / "summarize-door-admission.py"))
    for label, timeline in progress["timeline"].items():
        session = readers[label]["session"]
        history = datagram_reads(json.loads(line) for line in (work / f"{label}.jsonl").read_text().splitlines())
        trace = fifo["quic_samples"](work / "target-server.log", session, queue, history.values())
        samples, offers = trace
        by_tick = {s["tick"]: s for s in samples}
        require(len(samples) == len(by_tick), "split walk submission")
        for item in timeline:
            tick = first+item["offset"]
            sample, read = by_tick.get(tick), history.get(tick)
            require((read and read["received"]) == item["state_us"], "inconsistent walk State receipt")
            if not sample:
                require(not read, "missing walk datagram offer")
                continue
            accepted = (tick, sample["prepared_us"], sample["bytes"]) in offers
            info = item["datagram"] = dict(accepted=accepted, **{k: sample[k] for k in
                ("offered", "packetized", "accepted_before", "send_us", "after_us", "bytes")})
            if read:
                bounds = fifo["packetization"](trace, read, (0, 0))
                start, end = map(int, bounds["constructed_unix_us"])
                require(accepted and sample["send_us"] <= start <= end <= read["sdk_us"][0],
                        "invalid walk packetization bounds")
                info.update(constructed_us=[start, end], sdk_us=read["sdk_us"])


def stall_input(stall, first, batches, states, polls, incoming, gateway=None, slots=None):
    """Bound the first missing step against the first empty poll after the observed prefix."""
    start, end, step = (stall[k] for k in ("start", "end", "step"))
    lo, hi = polls[first+start+1]
    result = dict(start=start, end=end, step=step, deadline_us=[lo, hi])
    # Endpoints repeat, and an earlier datagram may never have reached the gateway.
    # Retain both the first offer and first regional extension independently.
    offer = next((b for b in batches if b["through"] > step), None)
    eligible = next((st for st in states if st["applied"]+24 > step), None)
    received = next(((t-first, n) for t, n in incoming if n > step), None)
    result.update(trigger=offer, eligible_state=eligible, first_input=received)
    if offer:
        index = batches.index(offer)
        previous = batches[index-1] if index else None
        result["previous"] = previous
        result["ready_before_poll"] = [s["offset"] for s in states if s["applied"]+24 > step and s["applied_us"] < lo]
        lower = offer.get("send_us", [offer["applied_us"]])[0]
        result["offer_minus_cutoff_us"] = lower-hi
        result["late"] = ("ack" if step >= 24 and eligible and eligible["read_us"] > hi else
                          "trigger" if offer["applied_us"] > hi else "send" if lower > hi else None)
    if received:
        tick, through = received
        possible = [i for i, b in enumerate(batches) if b["through"] == through and
                    b.get("send_us", [b["applied_us"]])[0] <= polls[first+tick][1]]
        require(possible, "regional extension precedes all matching offers")
        result["candidate_batches"] = possible
    if slots is not None:
        served = next((t-first for t, (head, _) in slots.items() if head > step), None)
        stop = served if served is not None else end+1
        require(stop > end and all(slots.get(first+t) == (step, step) for t in range(start+1, stop)),
                "stalled prefix disagrees with simulator")
        result.update(first_served=served, empty_ticks=stop-start-1)
        gate = next(([stamp, n] for stamp, n in gateway if n > step), None)
        result["gateway"] = gate
        if gate:
            candidates = [b for b in batches if b["through"] == gate[1] and b["send_us"][0] <= gate[0]]
            require(candidates and received and gate[1] == received[1], "unmatched gateway extension")
            result["send_to_gateway_us"] = [gate[0]-max(b["send_us"][1] for b in candidates),
                                             gate[0]-min(b["send_us"][0] for b in candidates)]
        if offer and not result["late"]:
            if offer["send_us"][1] >= lo:
                result["late"] = "send overlap"
            elif not gate:
                result["late"] = "unobserved"
            elif gate[0] > hi:
                result["late"] = "gateway"
            elif gate[0] >= lo:
                result["late"] = "gateway overlap"
            elif received[0] > start+1:
                result["late"] = "inbox"
            else:
                result["late"] = "simulator"
    return result


def walk_service(slots, first):
    """Count all post-pause idle ticks, even when the reader missed a State."""
    start = slots[first+40][0]
    head = start
    gaps = []
    lost = 0
    for offset in range(41, 120):
        current = slots.get(first+offset)
        require(current is not None and head <= current[0] <= min(192, head+2), "invalid regional walk service")
        if head == current[0] and head < 192:
            if not gaps or gaps[-1]["last"] != offset-1:
                gaps.append(dict(first=offset, step=head))
            gaps[-1]["last"] = offset
        lost += min(2, 192-head)-(current[0]-head)
        head = current[0]
    return dict(start=start, final=head, gaps=gaps, unused_steps=lost, short=max(0, 168-head),
                idle_ticks=sum(g["last"]-g["first"]+1 for g in gaps))


def idle_stage(lo, hi, ack, sent, arrival, admission, offset):
    """Report the earliest unfinished milestone across the whole closing poll."""
    require(lo <= hi, "reversed walk cutoff")
    for label, stamp in (("ack", ack), ("send", sent), ("gateway", arrival)):
        if stamp is None:
            return "no "+label
        if stamp > hi:
            return label
        if stamp >= lo:
            return label+" overlap"
    return "inbox" if admission > offset else "simulator"


def idle_ticks(regional):
    return [dict(tick, step=g["step"], **{k: g[k] for k in ("tail_us", "ack_us", "send_us")})
            for g in regional["gaps"] for tick in g["ticks"]]


def idle_budget(ticks, delay):
    """First milestone with insufficient time at a fixed one-way delay, ignoring spacing."""
    counts = Counter()
    for tick in ticks:
        lo, hi = tick["cutoff_us"]
        for key in ("tail", "ack", "send"):
            stamp = tick[key+"_us"]
            if stamp is None or stamp+delay > hi:
                counts[key] += 1
                break
            if stamp+delay >= lo:
                counts[key+" overlap"] += 1
                break
        else:
            counts["fits"] += 1
    return dict(counts)


def classify_idle(regional, first, batches, states, polls, incoming, gateway, slots, samples):
    """Attribute every unchanged regional prefix once, independently of State sampling."""
    observed = {}
    for i, sample in enumerate(samples):
        for offset in range(sample["start"]+1, sample["end"]+1):
            require(offset not in observed, "overlapping walk samples")
            observed[offset] = (i, sample["step"])
    stages = Counter()
    matched = missed = split = 0
    for gap in regional["gaps"]:
        step = gap["step"]
        # The first batch needs no acknowledgement. A later one must cover step+1.
        state = next((s for s in states if s["applied"]+24 > step), None) if step >= 24 else None
        ack = state["read_us"] if state else (0 if step < 24 else None)
        # Optimistic bound only. Infer the admitted tail at each observed State from
        # server logs, without assuming that this reader received a queue hint.
        tail = next((s["read_us"] for s in states if slots[first+s["offset"]][1]+24 > step), None) if step >= 24 else 0
        batch = next((b for b in batches if b["through"] > step), None)
        sent = batch["send_us"][0] if batch else None
        require(not batch or (ack is not None and ack <= sent), "walk offer precedes sufficient acknowledgement")
        index = next((i for i, (_, n) in enumerate(gateway) if n > step), None)
        arrival = admission = None
        if index is not None:
            arrival, endpoint = gateway[index]
            admission = incoming[index][0]-first
            require(sent is not None and sent <= arrival and incoming[index][1] == endpoint,
                    "inconsistent idle gateway receipt")
        gap.update(tail_us=tail, ack_us=ack, send_us=sent, gateway_us=arrival, admission=admission, ticks=[])
        indices = set()
        for offset in range(gap["first"], gap["last"]+1):
            require(slots[first+offset] == (step, step), "idle tick has pending steps")
            lo, hi = polls[first+offset]
            stage = idle_stage(lo, hi, ack, sent, arrival, admission, offset)
            stages[stage] += 1
            sample, prefix = observed.pop(offset, (None, step))
            require(prefix == step, "reader and regional idle prefixes differ")
            if sample is not None:
                indices.add(sample)
                matched += 1
            gap["ticks"].append(dict(offset=offset, cutoff_us=[lo, hi], stage=stage, sample=sample))
        missed += not indices
        split += len(indices) > 1
    require(not observed and sum(stages.values()) == regional["idle_ticks"], "unmatched idle tick")
    regional.update(stages=dict(stages), sampled_ticks=matched, missed_gaps=missed, split_gaps=split)


def retry_coverage(rows, batches, gateway, deadlines, support):
    """Keep actual timestamps and remove only the extra steps from advancing retries."""
    through = 0
    stripped = []
    for row, batch in zip((r for r in rows if "sent_steps" in r), batches, strict=True):
        advanced = row.get("walk_repeat", {}).get("reason") == "advanced"
        stripped.append(dict(through=through if advanced else batch["through"], waited_us=0, reason="live"))
        through = batch["through"]
    return support(rows, stripped, gateway, deadlines, [])


def loss_stages(runs):
    """Distinguish first, terminal and pause losses on nominally complete walks."""
    stages = {name: [] for name in ("first", "pause", "terminal", "other")}
    for run in runs:
        if run["acknowledged"] != 192:
            continue
        for offer, loss in zip(run["offers"], run["losses"], strict=True):
            if loss["drop"] == 0:
                stage = "first"
            elif "window" in loss:
                stage = "terminal"
            elif 36 <= offer["offset"] <= 63:
                stage = "pause"
            else:
                stage = "other"
            stages[stage].append(loss)
    return {stage: dict(drops=len(items), complete=sum(i["acknowledged"] == 192 for i in items),
                        missed=sum(i["first_miss"] is not None for i in items),
                        both=sum(i["supported"] and i["acknowledged"] == 192 for i in items))
            for stage, items in stages.items()}


def burst_summary(runs, width):
    cases = [[item.get("bursts", {}).get(str(width), item) for item in r["losses"]] for r in runs]
    outcomes = [item for group in cases for item in group]
    return dict(starts=len(outcomes), multiple=sum("lost" in item for item in outcomes),
                incomplete=sum(item["acknowledged"] < 192 for item in outcomes),
                supported=sum(item["supported"] for item in outcomes),
                both=sum(item["supported"] and item["acknowledged"] == 192 for item in outcomes),
                first_complete=sum(group[0]["acknowledged"] == 192 for group in cases),
                always_complete=sum(r["acknowledged"] == 192 and all(item["acknowledged"] == 192 for item in group)
                                    for r, group in zip(runs, cases, strict=True)))


def start_summary(walks):
    totals = []
    for group in zip(*(w["progress"]["start_trials"] for w in walks), strict=True):
        settings = {k: group[0][k] for k in ("wait_us", "lag_us")}
        require(all(all(t[k] == v for k, v in settings.items()) for t in group), "mixed first retry clocks")
        summary = dict(settings, cases=[])
        for cases in zip(*(t["cases"] for t in group), strict=True):
            width = cases[0]["burst_us"]
            require(all(c["burst_us"] == width for c in cases), "mixed first losses")
            summary["cases"].append(dict(
                burst_us=width, retries=sum(c["retry_us"] is not None for c in cases),
                multiple=sum(c["lost"] > 1 for c in cases), supported=sum(c["supported"] for c in cases),
                complete=sum(c["acknowledged"] == 192 for c in cases),
                both=sum(c["supported"] and c["acknowledged"] == 192 for c in cases)))
        totals.append(summary)
    return totals


def feedback_budget_summary(walks):
    budgets = [w["progress"]["feedback_budget"] for w in walks]
    totals = {}
    for delay, modes in budgets[0].items():
        totals[delay] = {}
        for mode in modes:
            runs = [budget[delay][mode] for budget in budgets]
            packets = [r["packets"] for r in runs]
            summary = totals[delay][mode] = dict(
                packets=[min(packets), max(packets)], supported=sum(r["supported"] for r in runs),
                complete=sum(r["acknowledged"] == 192 for r in runs),
                both=sum(r["supported"] and r["acknowledged"] == 192 for r in runs))
            if "selector" in runs[0]:
                summary["selector"] = {key: sum(r["selector"][key] for r in runs) for key in runs[0]["selector"]}
            if "losses" in runs[0]:
                losses = [item for r in runs for item in r["losses"] if item["advancing"]]
                summary["loss_stages"] = loss_stages(runs)
                if mode.startswith("timer_") or mode.removesuffix("_spaced") in ("combined", "reachable", "save"):
                    summary["bursts"] = {str(width): burst_summary(runs, width) for width in (1000, 5000, 20000)}
                if mode.startswith("timer_") and mode.endswith(("_early", "_late", "_stall")):
                    base = mode.rsplit("_", 1)[0]
                    controls = [budget[delay][base] for budget in budgets]
                    summary["fallback"] = dict(
                        used=sum("fallback" in r for r in runs),
                        displaced=sum(len(c["offers"]) >= 2 and c["offers"][-2]["through"] == 192
                                      and not r["terminal_repeat"] for c, r in zip(controls, runs, strict=True)),
                        after_drop=sum("fallback" in item for r in runs for item in r["losses"]))
                terminal = [item for item in losses if item["endpoint"] == 192]
                summary["terminal"] = dict(
                    reached=len(terminal), available=sum(item["window"]["remaining"] > 0 for item in terminal),
                    spaced=sum(item["window"]["spaced"] > 0 for item in terminal),
                    retried=sum(item["retry"] is not None for item in terminal),
                    recovered=sum(item["acknowledged"] == 192 for item in terminal),
                    supported=sum(item["supported"] for item in terminal))
                summary["always_complete"] = sum(
                    all(item["acknowledged"] == 192 for item in [r, *r["losses"]]) for r in runs)
                summary.update(drops=sum(len(r["losses"]) for r in runs), advancing=len(losses),
                               retried=sum(item["retry"] is not None for item in losses),
                               first_retried=sum(r["losses"][0]["retry"] is not None for r in runs),
                               robust=sum(all(item["acknowledged"] == 192 and item["supported"]
                                              for item in [r, *r["losses"]]) for r in runs))
    return totals


def first_gap_summary(walks):
    """Report feasible denominators separately from failed service and endpoint checks."""
    result = []
    for group in zip(*(w["progress"]["first_gaps"] for w in walks), strict=True):
        spacing = group[0]["first_gap"]
        require(all(p["first_gap"] == spacing for p in group), "mixed first gaps")
        entry = dict(first_gap=spacing, terminal=sum(p["terminal"] for p in group),
                     capped=sum(p["packet_cap"] for p in group), delays=[])
        for trials in zip(*(p["delays"] for p in group), strict=True):
            cost = trials[0]["delay_us"]
            require(all(t["delay_us"] == cost for t in trials), "mixed first gap costs")
            valid = [t for t in trials if t["supported"] and "early" in t]
            feedback = [t["feedback"] for t in trials]
            entry["delays"].append(dict(delay_us=cost, supported=sum(t["supported"] for t in trials),
                feedback=dict(supported=sum(t["supported"] for t in feedback),
                              newly_supported=sum(not f["supported"] and f["feedback"]["supported"] for f in trials),
                              lost_support=sum(f["supported"] and not f["feedback"]["supported"] for f in trials),
                              acknowledged=sum(t["acknowledged"] == 192 for t in feedback),
                              unrestricted=sum(t["unrestricted"]["final"] == 192 for t in feedback),
                              changed=sum(t["changed"] for t in feedback),
                              samples=sum(len(t["samples"]) for t in feedback)),
                additional={mode: sum(1 for t in trials if (plan := t.get("continuations", {}).get(mode))
                                      and not plan["missed"]) for mode in ("shared", "expanded")},
                missed_prior=sum(bool(t.get("before_gap")) for t in trials),
                measured=len(valid), early=sum(t["early"] for t in valid),
                moving=sum(len(t["moving"]) for t in valid), gain=sum(t["gain"] for t in valid)))
        result.append(entry)
    return result


def walk_reachability(first, batches, incoming, gateway, slots, polls, states):
    """Replay observed admissions and bound the terminal offer even with instant future feedback."""
    planner = runpy.run_path(str(HERE / "walk-offer-replay.py"))
    require(0 < len(batches) <= 40 and all(b["through"] == min(192, b["ack"]+24) for b in batches),
            "wrong walk replay budget")
    arrivals = {}
    for (tick, through), (at, endpoint) in zip(incoming, gateway, strict=True):
        require(first <= tick and through == endpoint and at <= polls[tick][1], "wrong walk replay cutoff")
        bases = {b["ack"] for b in batches if b["through"] == through and b["send_us"][0] <= at}
        require(bases, "unmatched walk admission")
        arrivals.setdefault(tick, []).append((bases, through))
    require(arrivals and min(arrivals) == min(slots), "missing initial walk admission")
    start = min(arrivals)
    last = max(first+119, max(arrivals), first+max(s["offset"] for s in states))
    require(start <= first+119 and last <= max(slots), "truncated walk service")
    history = planner["walk_fifo"]({tick: [(min(bases), end) for bases, end in offers]
                                    for tick, offers in arrivals.items()}, start, last)
    crossing = None
    for tick, (head, tail) in history.items():
        prior = history.get(tick-1, (0, 0))[1]
        for bases, through in arrivals.get(tick, []):
            # Repeated terminal offers can have different bases. Never guess which copy arrived.
            require(max(bases) <= prior, "ambiguous or discontinuous walk admission")
            prior = max(prior, through)
        require((head, tail) == slots.get(tick), "walk service replay mismatch")
        if tick <= first+119:
            ceiling = head+2*(first+119-tick)
            if crossing is None and ceiling < 168:
                crossing = dict(offset=tick-first, applied=head, ceiling=ceiling, cutoff_us=list(polls[tick]))
    terminal = next((s["offset"] for s in states if s["applied"] >= 168), None)
    last_offer = batches[-1]
    anchor = next(b for b in reversed(batches) if not b.get("extension"))
    return dict(polls=len(history), admissions=len(incoming), spare_packets=40-len(batches),
                first_unreachable=crossing, first_terminal_state=terminal,
                last_offer=last_offer["offset"], next_offer=anchor["offset"]+3,
                missing_steps=192-last_offer["through"], applied_at_close=slots[first+119][0])


def resume_service(first, slots, polls, resumed_us):
    """Measure service across the observed failure interval, including successful visits."""
    samples = []
    for offset in range(70, 78):
        tick = first+offset
        before, prior = slots[tick-1]
        head, tail = slots[tick]
        lo, hi = polls[tick]
        samples.append(dict(offset=offset, cutoff_us=[lo, hi], after_resume_us=hi-resumed_us,
                            interval_us=hi-polls[tick-1][1], queued_before=prior-before,
                            added=tail-prior, served=head-before, queued_after=tail-head,
                            spare_steps=head+2*(119-offset)-168))
    return samples


def walk_feedback(progress, states):
    """Locate the first useful State for a service gap or the terminal offer."""
    crossing = progress["reachability"]["first_unreachable"]
    gap = None
    if crossing:
        gap = next((g for g in progress["regional"]["gaps"]
                    if g["first"] <= crossing["offset"] <= g["last"]), None)
        if gap is None:
            return dict(reason="partial service")
    step = gap["step"] if gap else 191
    state = next((s for s in states if s["applied"]+24 > step), None)
    if state is None:
        return dict(reason="no qualifying State", step=step)
    row = progress["timeline"]["B-player"][state["offset"]]
    require(row["state_us"] == state["read_us"], "wrong feedback State")
    result = dict(step=step, state=state["offset"], sdk_us=row["datagram"]["sdk_us"],
                  prepared_us=state["prepared_us"], read_us=state["read_us"], applied_us=state["applied_us"])
    if gap:
        close = crossing["cutoff_us"][1]
        hit = next(t for t in gap["ticks"] if t["offset"] == crossing["offset"])
        result.update(stage=hit["stage"], admission=gap["admission"],
                      relative_to_close_us={k: gap[k]-close if gap[k] is not None else None
                                            for k in ("ack_us", "send_us", "gateway_us")})
    else:
        last = progress["batches"][-1]
        result.update(read_after_send_us=state["read_us"]-last["send_us"][1],
                      applied_after_decision_us=state["applied_us"]-last["applied_us"])
    return result


def walk_inputs(path, rows, window, progress, timed, delay=0, ready=False, profiles=None, selector=None, live_pair=False,
                direct=False, extension_trial=False, extension_reader=None, minimum=0, hint_cases=None):
    batches = progress["batches"]
    clock = runpy.run_path(str(HERE / "check-tag-action-clock.py"))
    polls = clock["inbox_cutoffs"](path)
    session, actor = rows[0]["session"], rows[-1]["actor"]
    incoming = []
    for line in path.read_text().splitlines():
        if "osage_input_cutoff:" not in line or "session=" not in line:
            continue
        fields = clock["fields"](line)
        if int(fields["session"]) == session and int(fields["actor"]) == actor:
            incoming.append((int(fields["tick"]), int(fields["last"])))
    require(incoming and all(t in polls for t, _ in incoming)
            and all(a[0] <= b[0] for a, b in zip(incoming, incoming[1:])), "invalid regional walk inputs")
    offered = Counter(b["through"] for b in batches)
    require(Counter(n for _, n in incoming) <= offered, "regional input without walk offer")
    slots = gateway = None
    if timed:
        sent = [r for r in rows if "sent_steps" in r]
        for batch, row in zip(batches, sent, strict=True):
            stamps = row.get("walk_send_us")
            require(isinstance(stamps, list) and len(stamps) == 2 and all(type(t) is int for t in stamps)
                    and row["applied_us"] <= stamps[0] <= stamps[1] and type(row.get("walk_stream")) is bool,
                    "invalid walk send interval")
            batch.update(send_us=stamps, stream=row["walk_stream"])
        service = []
        regional = runpy.run_path(str(HERE / "check-door-fifo-wait.py"))["regional"]
        _, _, _, _, events = regional(path, str(actor), str(session), slots=service)
        gateway = [(round(at*1000), n) for at, n in events]
        require([n for _, n in gateway] == [n for _, n in incoming], "gateway and regional inputs differ")
        slots = {tick: (head, tail) for tick, sub, _, _, _, _, head, tail in service if sub == 2}
        progress["regional"] = walk_service(slots, window["first"])
        for state in window["states"]:
            tick = window["first"]+state["offset"]
            require(slots.get(tick, (0, 0))[0] == state["applied"], "State disagrees with applied input")
        seen = Counter()
        for (stamp, n), (tick, _) in zip(gateway, incoming, strict=True):
            seen[n] += 1
            require(stamp <= polls[tick][1] and seen[n] <= sum(b["through"] == n and b["send_us"][0] <= stamp
                                                               for b in batches), "impossible gateway input time")
    inputs = [stall_input(stall, window["first"], batches, window["states"], polls, incoming, gateway, slots)
              for stall in window["cadence"]["stalls"]]
    if timed:
        classify_idle(progress["regional"], window["first"], batches, window["states"], polls,
                      incoming, gateway, slots, inputs)
    if live_pair:
        progress["dispatches"] = [r["walk_selector"] for r in rows if "walk_selector" in r]
        if direct:
            progress["reachability"] = walk_reachability(window["first"], batches, incoming, gateway,
                                                         slots, polls, window["states"])
            planner = runpy.run_path(str(HERE / "walk-offer-replay.py"))
            if timed:
                progress["queue_trials"] = planner["queue_trials"](
                    rows, delay, polls, slots, batches, incoming, gateway, minimum, hint_cases)
            if extension_trial:
                if timed:
                    pause = read(path.parent / "pause.json")
                    progress["resume_service"] = resume_service(window["first"], slots, polls, pause["resumed_us"])
                return inputs
            progress["receipt_trials"] = planner["receipt_trials"](
                rows, delay, polls, slots, batches, incoming, gateway, progress["regional"]["gaps"], extension_reader)
        return inputs
    if timed and not window["cadence"]["deferred_tail"]["enabled"]:
        planner = runpy.run_path(str(HERE / "walk-offer-replay.py"))
        deadlines = planner["service_deadlines"](slots, polls, batches[-1]["through"])
        if ready:
            progress["first_gaps"] = planner["first_gap_trials"](rows, delay, slots, polls, incoming,
                                                                progress["regional"])
            progress["start_trials"] = planner["start_trials"](rows, delay, polls, slots)
            progress["feedback_budget"] = {
                str(cost): planner["feedback_budget"](rows, delay, polls, slots, cost, profiles, selector)
                for cost in (0, 30000, 40000, 50000)}
        if ready and window.get("retries") is None:
            ticks = idle_ticks(progress["regional"])
            progress["repeats"] = [planner["repeat_trial"](rows, us, deadlines, gateway, ticks, compressed=guard)
                                   for guard in (False, True) for us in (0, 500, 1000, 2000, 4000, 8000, 16000, 32000)
                                   if us or not guard]
            control = progress["repeats"][0]
            require(not control["unsupported"] and not control["overlaps"], "invalid repeat control")
        progress["idle_schedule"] = planner["idle_schedule"](
            planner["candidates"](rows, delay), deadlines, batches[-1]["through"], idle_ticks(progress["regional"]))
        for mode in ("shared", "expanded"):
            failure = progress["idle_schedule"][mode]["frontier"]
            if failure and "first_step" in failure:
                step = failure["first_step"]
                failure["service_offset"] = min(t for t, (head, _) in slots.items() if head >= step)-window["first"]
                failure["gateway_us"] = next(stamp for stamp, n in gateway if n >= step)
                failure["ack_us"] = next((s["read_us"] for s in window["states"] if s["applied"]+24 >= step),
                                         None) if step > 24 else None
        if window.get("scans") is not None or window.get("retries") is not None:
            if window.get("scans") is not None:
                require(ready and window["scans"] == AUDIT["walk_scan"](rows), "scan replay mismatch")
            else:
                require(ready and window["retries"] == AUDIT["walk_retries"](rows), "retry replay mismatch")
                progress["without_advances"] = retry_coverage(rows, batches, gateway, deadlines,
                                                              planner["gateway_support"])
            actual = [dict(waited_us=0, through=b["through"], reason="live") for b in batches]
            progress["service"] = planner["gateway_support"](rows, actual, gateway, deadlines, [])
            require(not progress["service"]["all_candidates"], "live walk lost service")
            return inputs
        replay = planner["replay"]
        progress["schedule"] = replay(rows, delay, batches[-1]["through"], inputs, slots, polls, gateway=gateway, ready=ready)
    return inputs


def walk_progress(readers, window, writers, queue, pause, rows):
    """Join the three B perspectives without imputing a missing player acknowledgement."""
    first = window["first"]
    index = display_index(writers)
    timeline, shared = {}, {}
    for label in ("B-player", "B-old", "B-new"):
        reader = readers[label]
        session = reader["session"]
        states = {s["tick"]: s for s in reader["states"]}
        displays = {d["tick"]: d for d in reader.pop("firstDisplays")}
        ticks = timeline[label] = []
        for offset in range(120):
            tick = first+offset
            key = (session, tick, "state", 0)
            pop = queue.get((key, "pop"))
            state = states.get(tick)
            item = dict(offset=offset, pop_us=pop[0] if pop else None, state_us=None, ack=None,
                        display_us=None, chunk_us=None, write_end_us=None)
            if state:
                require(pop and state["prepared"] == pop[2] <= pop[0] <= state["received"],
                        "unmatched walk State pop")
                ack = state["applied"]
                if ack is not None:
                    require(shared.setdefault(tick, ack) == ack, "conflicting walk acknowledgement")
                item.update(state_us=state["received"], ack=ack)
            display = displays.get(tick)
            if display:
                row = index.get((session, display["entity"], display["digest"]))
                require(row and row["accepted"] == "true", "missing first walk display write")
                sdk = receive_stages(display["sdk_stream_us"], row["before_us"], display["received"])
                item.update(display_us=display["received"], chunk_us=sdk["stamps_us"][0],
                            write_end_us=row["after_us"])
            ticks.append(item)
    batches = []
    latest = None
    for row in rows:
        if row["kind"] == "display":
            latest = max(row["tick"]-first, latest if latest is not None else -1)
        if row.get("sent_steps") and row["tick"] >= first:
            batches.append(dict(source=row["kind"], offset=row["tick"]-first, latest_display=latest,
                                applied_us=row["applied_us"], through=row["sent_steps"][-1]))
            if "walk_extension" in row:
                batches[-1]["extension"] = row["walk_extension"]
    require(len(batches) == len(window["offers"]), "wrong walk trigger count")
    for batch, offer in zip(batches, window["offers"], strict=True):
        require(all(batch[k] == offer[k] for k in ("offset", "applied_us", "through")), "wrong walk trigger")
        batch["ack"] = offer["ack"]
    return dict(timeline=timeline, batches=batches,
                longest_gap=walk_gap(rows, first, pause["resumed_us"], batches[-1]["applied_us"], timeline))


def walk_times(window, displays, queue, writers, frames):
    """Compare B's display-triggered batches with State in receipt order, including late arrivals."""
    index = display_index(writers)
    states = window["states"]
    offers = {(o["offset"], o["applied_us"]): o for o in window["offers"]}
    result = []
    scans = window.get("scans") if window.get("retries") is None else window["retries"]
    require(scans is None or len(scans) == len(displays), "scan count differs from display offers")
    for i, display in enumerate(displays):
        tick, read = display["tick"], display["read_us"]
        offset = tick-window["first"]
        offer = offers.pop((offset, display["applied_us"]), None)
        require(offer is not None and tick in frames, "unmatched B display offer")
        seen = states[:offer["states"]]
        advanced = scans[i]["advanced"] if scans is not None else 0
        if advanced:
            require(any((window.get("retries") is not None or s["offset"] == offset) and s["applied"] == offer["ack"]
                        for s in states[offer["states"]:]), "missing scanned State")
        require(all(s["applied_us"] <= read for s in seen) and
                max((s["applied"] for s in seen), default=0)+advanced == offer["ack"], "wrong B acknowledgement")
        item = dict(offset=offset, applied_us=offer["applied_us"], ack=offer["ack"], through=offer["through"],
                    newest_state=max((s["offset"] for s in seen), default=None), same_tick=None)
        link_display(item, display, frames[tick][2], queue, index, True)
        same = next((s for s in states if s["offset"] == offset), None)
        if same:
            item["same_tick"] = dict(**same, ahead_us=read-same["read_us"],
                                     ahead_of_chunk_us=item["sdk"]["stamps_us"][0]-same["read_us"])
        result.append(item)
    return result


def view_slots(candidates, first, limit):
    """Use receipt order only. A skipped view consumes neither a slot nor the spacing interval."""
    slots = []
    for row in candidates:
        tick, state = row["tick"], row["newestState"]
        if not first+12 <= tick <= first+119 or (slots and tick < slots[-1]["tick"]+22):
            continue
        if limit is not None and state is not None and state-tick > limit:
            continue
        slots.append(row)
        if len(slots) == 4:
            break
    return slots


def pre_pause_budget(frames, final, pause, applied):
    """Time to the earlier of history expiry and the last poll strictly before the stop tick."""
    cutoff = min(final, pause-1)
    lo, hi = frames[cutoff][:2]
    require(lo <= hi, "invalid pre-pause poll")
    return [lo-applied, hi-applied]


def pair_budget(candidates, first, pause, budgets, costs=((0, 0), (0, 0))):
    """Offline upper bound with two views before the pause and room for two further selections."""
    pairs = []
    for i, a in enumerate(candidates):
        if not first+12 <= a < pause:
            continue
        for j, b in enumerate(candidates[i+1:], i+1):
            if not a+22 <= b < pause:
                continue
            # Keep original receipt order even if the remaining ticks are reordered.
            later = [t for t in candidates[j+1:] if b+22 <= t <= first+119]
            if not any(t+22 <= u for k, t in enumerate(later) for u in later[k+1:]):
                continue
            margin = [min(budgets[a][k]-costs[0][1-k], budgets[b][k]-costs[1][1-k]) for k in (0, 1)]
            pairs.append(dict(offsets=[a-first, b-first], margin_us=margin))
    best = max(pairs, key=lambda p: p["margin_us"][0], default=None)
    return dict(pairs=len(pairs), best=best, upper_us=max((p["margin_us"][1] for p in pairs), default=None))


def pre_pause_path(action, frames, pause, hold):
    """Partition capture to lookup and bound enqueue against the earlier poll deadline."""
    event = action["immediate"]
    display, sdk = event["display"], event["sdk"]
    capture = action["capture_unix_us"]
    read, applied = display["read_us"], event["applied_us"]
    received = read-sdk["reader_wait_us"]
    if hold is None:
        require(received == read, "unexpected unheld reader delay")
        held = 0
    else:
        require(hold["first_us"] <= hold["release_us"], "reversed reader hold")
        held = max(0, min(read, hold["release_us"])-max(received, hold["first_us"]))
    start, end = event["send_us"]
    gate = event["gateway_us"]
    region, lookup = action["region_unix_us"], action["lookup_unix_us"]
    sent = min(region, action["gateway_sent_unix_us"])
    decision = event["decision"]
    require(capture == frames[event["view"]][2] and capture <= received <= read <= applied <= start <= gate
            and start <= end and gate <= sent <= region <= lookup,
            "inconsistent pre-pause clocks")
    require(frames[decision-1][1] <= sent and region <= frames[decision][0]
            and frames[decision][1] <= lookup, "wrong decision poll")
    cutoff = min(event["final_tick"], pause-1)
    lo, hi = frames[cutoff][:2]
    require(lo <= hi, "reversed cutoff")
    # SDK completion can be observed after the gateway has already read the request.
    stages = dict(display=received-capture, held=held, reader=read-received-held, apply=applied-read,
                  dispatch=start-applied, sdk_send=end-start, transit=gate-end,
                  gateway_to_region=region-gate, region_to_lookup=lookup-region)
    return dict(request=event["request"], stages_us=stages, cutoff=cutoff,
                enqueue_cost_us=[gate-applied, sent-applied], margin_us=[lo-sent, hi-gate],
                arrival="before" if sent < lo else "after" if gate > hi else "overlap",
                decision_before_pause=decision < pause)


def sdk_projection(replay, first, limit, paths, frames, evictions, pause):
    """Keep actual same-slot enqueue costs separate from projected application times."""
    slots = view_slots(replay["candidates"], first, limit)
    require([s["tick"] for s in slots] == replay["triggers"], "SDK order trigger mismatch")
    result = []
    for i, row in enumerate(slots):
        tick, state, applied = row["tick"], row["newestState"], row["applied_us"]
        require(tick in evictions and frames[tick][2] <= row["read_us"] <= applied, "invalid SDK order clock")
        final = AUDIT["final_poll"](frames, tick, evictions[tick])
        item = dict(offset=tick-first, lead=None if state is None else state-tick,
                    read_us=row["read_us"], applied_us=applied, final_offset=final-first)
        if i < 2:
            item["cutoff"] = min(final, pause-1)-first
            item["arrival"] = "missing_cost"
            if i < len(paths):
                require(paths[i]["request"] == i+1, "wrong SDK order cost")
                low, high = paths[i]["enqueue_cost_us"]
                require(0 <= low <= high, "invalid enqueue interval")
                lo, hi = pre_pause_budget(frames, final, pause, applied)
                item.update(enqueue_us=[applied+low, applied+high], margin_us=[lo-high, hi-low],
                            arrival="before" if high < lo else "after" if low > hi else "overlap")
        result.append(item)
    return dict(limit=limit, slots=result)


def view_replay(eligibility, actions, log, observed_limit=None, pause=None, trace_pair=False):
    """Price a different choice against the measured final poll without predicting its outcome."""
    clock = runpy.run_path(str(HERE / "check-tag-action-clock.py"))
    frames = clock["linked_polls"](log)
    evictions = {}
    for line in log.open():
        if "osage_tag_timing:" in line and 'stage="evict"' in line:
            event = clock["fields"](line)
            view = int(event["frame_tick"])
            require(view not in evictions, "duplicate history eviction")
            evictions[view] = int(event["tick"])
    first, candidates = eligibility["first"], eligibility["candidates"]
    require(eligibility["last"] == first+119, "wrong view window")
    if pause is not None:
        budgets = {}
        for row in candidates:
            tick = row["tick"]
            if first+12 <= tick < pause:
                require(tick in evictions and tick not in budgets and
                        frames[tick][2] <= row["read_us"] <= row["applied_us"], "invalid pre-pause candidate")
                final = AUDIT["final_poll"](frames, tick, evictions[tick])
                budgets[tick] = pre_pause_budget(frames, final, pause, row["applied_us"])
        eligibility["pair_budget"] = pair_budget([r["tick"] for r in candidates], first, pause, budgets)
        if trace_pair:
            paths = [pre_pause_path(a, frames, pause, eligibility.get("hold")) for a in actions[:2]]
            eligibility["pre_pause_paths"] = paths
            if eligibility.get("hold"):
                eligibility["sdk_order"] = sdk_projection(eligibility.pop("sdkOrder"), first, observed_limit,
                                                          paths, frames, evictions, pause)
            if len(paths) == 2:
                # Preserve the observed State lead constraint on all four selections.
                allowed = [r["tick"] for r in candidates if observed_limit is None or r["newestState"] is None
                           or r["newestState"]-r["tick"] <= observed_limit]
                eligibility["priced_pair"] = pair_budget(allowed, first, pause, budgets,
                                                         [p["enqueue_cost_us"] for p in paths])
    measured = [a["immediate"] for a in actions]
    plans = []
    for limit in (None, 0, 1, 2, 3, 4, 5):
        slots = []
        for n, row in enumerate(view_slots(candidates, first, limit)):
            tick, state = row["tick"], row["newestState"]
            require(tick in frames and tick in evictions and
                    frames[tick][2] <= row["read_us"] <= row["applied_us"], "missing view timing")
            last = AUDIT["final_poll"](frames, tick, evictions[tick])
            lo, hi = frames[last][:2]
            require(lo <= hi, "invalid view poll interval")
            if limit == observed_limit:
                require(n < len(measured) and (tick, row["applied_us"], last, [lo, hi]) ==
                        tuple(measured[n][k] for k in ("view", "applied_us", "final_tick", "poll_us")),
                        "observed view replay mismatch")
            slots.append(dict(offset=tick-first, lead=None if state is None else state-tick,
                              final_offset=last-first, read_us=row["read_us"], applied_us=row["applied_us"],
                              remaining_us=[lo-row["applied_us"], hi-row["applied_us"]]))
            if pause is not None and n < 2:
                slots[-1]["pre_pause_us"] = pre_pause_budget(frames, last, pause, row["applied_us"])
        if limit == observed_limit:
            require(len(slots) == len(measured), "missing observed view")
        plans.append(dict(limit=limit, slots=slots))
    return plans


def sdk_capture(raw, rows):
    """Reorder whole OWC1 records by SDK ordinal for the existing offline Rust predicate."""
    require(raw[:4] == b"OWC1" and len(raw) >= 8 and rows and rows[-1]["kind"] == "end", "invalid SDK capture")
    pos = 8+int.from_bytes(raw[4:8], "little")
    header = raw[:pos]
    ordered = {}
    for i, row in enumerate(rows):
        require(pos+20 <= len(raw), "truncated SDK record")
        stop = pos+20+int.from_bytes(raw[pos+16:pos+20], "little")
        read = int.from_bytes(raw[pos:pos+8], "little")
        require(stop <= len(raw) and stop > pos+20, "invalid SDK record length")
        if i == len(rows)-1:
            ordinal, received = len(rows), read
        else:
            ordinal, received, _ = row["sdk_input"]
            require(read == row["read_us"] and 0 <= received <= read, "SDK capture clock mismatch")
        require(1 <= ordinal <= len(rows) and ordinal not in ordered, "invalid SDK ordinal")
        ordered[ordinal] = received.to_bytes(8, "little")+raw[pos+8:stop]
        pos = stop
    require(pos == len(raw), "extra SDK records")
    return header+b"".join(ordered[k] for k in range(1, len(rows)+1))


def verify_extensions(reader, rows, minimum, delay):
    """Replay the B actor's raw observations, retaining the actual receipt index of every send."""
    events, sent = [], []
    first, actor = rows[0]["first"], rows[-1]["actor"]
    for row in rows:
        if row["kind"] not in ("display", "state") or row["tick"] < first:
            continue
        prefix = None
        if row["kind"] == "state":
            prefix = dict(row["acks"]).get(actor)
            if prefix is None:
                continue
        if "sent_steps" in row:
            owner, begin, end = row["sent_steps"]
            require(owner == actor, "wrong extension actor")
            sent.append([len(events), begin-1, end, "walk_extension" in row])
        events.append([row["tick"]-first, prefix])
    trace = json.dumps([minimum, delay, events])
    actual = subprocess.check_output([reader, "--replay-extensions"], input=trace+"\n", text=True)
    require(json.loads(actual) == sent, "live Rust extension mismatch")
    return dict(events=len(events), sends=len(sent))


def verify_view_plans(reader, directory, plans, sdk_order=None):
    """Match every candidate selection to the Rust World by tick and capture timestamp."""
    expected = [dict(limit=p["limit"], slots=[dict(offset=s["offset"], read_us=s["read_us"])
                                             for s in p["slots"]]) for p in plans]
    result = subprocess.run([reader, "--replay-views", directory], check=True, stdout=subprocess.PIPE)
    require(json.loads(result.stdout) == expected, "Rust view replay mismatch")
    if sdk_order is not None:
        lines = (directory / "A-player.jsonl").read_text().splitlines()
        capture = sdk_capture((directory / "A-player.world").read_bytes(), [json.loads(s) for s in lines[1:]])
        with TemporaryDirectory() as tmp:
            (Path(tmp) / "A-player.jsonl").write_text(lines[0]+"\n")
            (Path(tmp) / "A-player.world").write_bytes(capture)
            actual = json.loads(subprocess.check_output([reader, "--replay-views", tmp]))
        match = [p["slots"] for p in actual if p["limit"] == sdk_order["limit"]]
        require(match == [[dict(offset=s["offset"], read_us=s["read_us"]) for s in sdk_order["slots"]]],
                "Rust SDK order mismatch")


def score_bracket(index, session, bracket, recorded, received):
    """Bound a target score write using the surrounding reliable display messages."""
    if not bracket or not bracket.get("previous") or not bracket.get("next"):
        return None
    previous, following = bracket["previous"], bracket["next"]
    writes = []
    for display in (previous, following):
        row = index.get((session, display["entity"], display["digest"]))
        require(row and row["accepted"] == "true", "missing adjacent display write")
        writes.append(row)
    left, right = writes
    size = bracket["bytes"]
    require(left["stream"] == right["stream"] and size > 0 and
            right["start"]-left["end"] >= size+(size.bit_length()+6)//7, "no room for public score")
    start, end = left["after_us"], right["before_us"]
    require(start <= end and previous["received"] <= received <= following["received"]
            and start <= received, "inconsistent score write bracket")
    return dict(write_us=[start, end], byte_range=[left["end"], right["start"]],
                recorded_to_write_us=[start-recorded, end-recorded],
                write_to_read_us=[received-end, received-start])


def score_delivery(index, session, bracket, recorded, received, pause):
    """Bound the write independently of SDK samples on the three ordered stream messages."""
    result = score_bracket(index, session, bracket, recorded, received)
    require(result is not None, "missing score write bracket")
    start, end = result["write_us"]
    sdk = receive_stages(bracket.get("sdk_stream_us"), start, received)
    samples = sdk["stamps_us"]
    neighbours = []
    for side in ("previous", "next"):
        display = bracket[side]
        row = index[session, display["entity"], display["digest"]]
        neighbours.append(receive_stages(display.get("sdk_stream_us"), row["before_us"],
                                         display["received"])["stamps_us"])
    require(all(a <= b <= c for a, b, c in zip(neighbours[0], samples, neighbours[1], strict=True)),
            "score stream timing reversed")
    # Local writer resumption can lag the peer. Keep the signed lower bound.
    result.update(sdk=sdk, write_to_chunk_us=[samples[0]-end, samples[0]-start],
                  recorded_to_read_us=received-recorded,
                  resume_to_write_us=[start-pause["resumed_us"], end-pause["resume_us"]],
                  across_pause=recorded <= pause["before_us"] and start >= pause["resumed_us"])
    return result


def score_state_progress(delivery, states):
    """Count only State prepared after the latest possible write and read before the final chunk."""
    start = delivery["write_us"][1]
    end = delivery["sdk"]["stamps_us"][0]
    concurrent = [s for s in states if start < s["prepared"] <= s["received"] < end]
    return dict(count=len(concurrent), newest_tick=max((s["tick"] for s in concurrent), default=None),
                last_to_chunk_us=end-concurrent[-1]["received"] if concurrent else None)


def score_writes(scores, label, writers, actions, pause=None):
    index = display_index(writers)
    commits = [a["recorded_unix_us"] for a in actions if not a["reason"]]
    for name, reader in scores["readers"].items():
        if not name.startswith(label+"-"):
            continue
        def deliveries(brackets, reads):
            return [score_bracket(index, reader["session"], bracket, recorded, received) if pause is None else
                    score_delivery(index, reader["session"], bracket, recorded, received, pause)
                    for bracket, recorded, received in zip(brackets, commits, reads, strict=True)]
        reader["writes"] = deliveries(reader["brackets"], reader["tag_us"])
        states = reader.pop("states", [])
        if pause is not None:
            reader["action_writes"] = deliveries(reader["actionBrackets"], reader["action_us"])
            for sample in reader["writes"]+reader["action_writes"]:
                sample["concurrent_state"] = score_state_progress(sample, states)


def score_history(scores, actions, *, expected=4, unrecovered=False):
    """Align the two public components with each durable decision on the common host clock."""
    readers = scores["readers"]
    require(set(readers) == {f"{r}-{role}" for r in "AB" for role in ("player", "old", "new")},
            "incomplete score roster")
    require(expected in (1, 2, 3, 4) and len(actions) == len(scores["decisions"]) == expected, "incomplete score decisions")
    for label, reader in readers.items():
        if reader.get("missing"):
            require(unrecovered and label.startswith("A-") and reader["missing"] == [scores["ids"][1]]
                    and reader["visibility"][1][-1]["present"] is False, "unexpected final score absence")
        for key in ("action_us", "tag_us"):
            times = reader[key]
            require(len(times) == scores["revision"] and times == sorted(times)
                    and all(t <= reader["last_us"] for t in times), "incomplete public score timeline")
    revision = 0
    for request, (action, decision) in enumerate(zip(actions, scores["decisions"], strict=True), 1):
        reason = decision["reason"]
        require((action["actor"], action["epoch"], action["session"], action["request"], action["reason"],
                 action["status"]) == (scores["ids"][0], scores["epoch"], readers["A-player"]["session"],
                                       request, reason, "Rejected" if reason else "Ok")
                and decision["request"] == request and
                action["recorded_unix_us"] <= action["reply_queued_unix_us"] <= decision["reply_us"],
                "score action mismatch")
        if reason:
            stage = action["regional_checks"]["failed_at"]
            require((reason, stage) in (("view tick unavailable", "presence"), ("view tick expired", "history"))
                    and not action["durable_result"] and decision["outcome"] == [0]*4, "invalid rejected score")
            decision["stage"] = stage
            decision["at_reply"] = {}
            decision["reentry"] = []
            at = decision["reply_us"]
            next_success = next((a["lookup_unix_us"] for a in actions[request:] if not a["reason"]), None)
            for label, reader in readers.items():
                require(at <= reader["last_us"], "truncated score window")
                states = []
                for key, changes in zip(("action_us", "tag_us"), reader["visibility"], strict=True):
                    current = sum(t <= at for t in reader[key])
                    if next_success is None or next_success > at:
                        require(current <= revision, "uncommitted public score")
                    present = next((v["present"] for v in reversed(changes) if v["received"] <= at), False)
                    states.append(current if present else None)
                    if not present:
                        resumed = next((v["received"] for v in changes if v["received"] > at and v["present"]), None)
                        if resumed is None and key == "tag_us" and reader.get("missing"):
                            decision["reentry"].append(dict(reader=label, component=key, after_us=None, revision=None))
                            continue
                        require(resumed is not None and resumed <= reader["last_us"], "missing score re-entry")
                        seen = sum(t <= resumed for t in reader[key])
                        # A later action can legitimately commit before re-entry.
                        if next_success is None or next_success > resumed:
                            require(seen == revision, "wrong score on re-entry")
                        decision["reentry"].append(dict(reader=label, component=key, after_us=resumed-at, revision=seen))
                decision["at_reply"][label] = states
        else:
            revision += 1
            require(decision["outcome"] == [1, scores["ids"][1], revision, action["adjudication_tick"]],
                    "wrong score decision")
            times = [(r["action_us"][revision-1], r["tag_us"][revision-1]) for r in readers.values()]
            require(min(map(min, times)) >= action["lookup_unix_us"], "score precedes lookup")
            decision["all_readers_us"] = max(map(max, times))-action["recorded_unix_us"]
            decision["max_component_gap_us"] = max(abs(a-b) for a, b in times)
        require(decision["revision"] == revision, "rejection changed score revision")
    require(scores["revision"] == revision, "inconsistent score totals")


def replay(directory, name, discovery=False, reader=None, profiles=None, selector=None, live_pair=False, extension_trial=False, extension_reader=None, hint_cases=None):
    """Rebuild the audit from raw inputs, including cells without a successful audit.json."""
    source = (directory / name).resolve()
    with TemporaryDirectory() as tmp:
        work = Path(tmp) / name
        work.mkdir()
        for filename in ("server.log", "target-server.log", "cell.json", "pause.json", "releases.json",
                         "score.clock", "score.json", "*.jsonl", "*.world"):
            for path in source.glob(filename):
                (work / path.name).symlink_to(path)
        failure = None
        try:
            audit = AUDIT["summarize"](work)
        except ValueError as exc:
            if str(exc) not in ("no sustained recovery", "no complete sporting series", "unexpected rejection", "incomplete walk input",
                                "lost final walk acknowledgement", "missing accepted action across pause"):
                raise
            failure = str(exc)
        command = ["node", HERE / "check-mirror-worlds.mjs", tmp, work / "worlds.json", "--pause", name]
        cell = read(work / "cell.json")
        timed_views = cell.get("hold_view") or cell.get("score_receive")
        sdk_order = live_pair and cell.get("hold_view")
        subprocess.run([*command, "--eligibility", *(["--sdk-order"] if sdk_order else [])], check=True)
        eligibility = read(work / "worlds.json")[name]
        if failure is None:
            scored = all(s["outcome"][0] == 1 for s in audit["shots"])
            subprocess.run(command if scored else [*command, "--record-expiries"], check=True)
            worlds = read(work / "worlds.json")[name]
            require(worlds["allShotsScored"] == scored, "inconsistent score replay")
            if not scored:
                failure = "not all four requests scored"
        walks = {side: AUDIT["walk_delivery"]([json.loads(line) for line in
                 (work / f"{side}-player.jsonl").read_text().splitlines()]) for side in "AB"}
        window = read(work / "walk-window.json")
        raw = eligibility["walkB"]
        require((raw["offered"], raw["ack"], raw["lastOffer"]) ==
                (walks["B"]["offered"], walks["B"]["acknowledged"], window["first"]+window["offers"][-1]["offset"]),
                "B walk replay mismatch")
        require((raw["extra"], raw["repeated"]) == (window["refill"], window["repeated_steps"]),
                "B refill replay mismatch")
        planned = window["cadence"]["offers"]
        on_state = (sum(o["source"] == "state" for o in planned)
                    if "cadence" in read(work / "cell.json")["reader_args"] else int(window["refill"] is not None))
        require((raw["count"], raw["onState"]) == (len(window["offers"]), on_state),
                "B offer stream mismatch")
        walks["B"].update({key: value for key, value in window.items() if key != "states"})
        actions = read(work / "regional-checks.json")
        require([r["request"] for r in actions] == eligibility["replies"], "missing regional decision")
        if timed_views:
            expected = 4
            unrecovered = failure == "no sustained recovery" and eligibility["recovered"] is None
            if unrecovered:
                expected = len(eligibility["triggers"])
            elif failure == "no complete sporting series" and len(eligibility["triggers"]) == 3:
                expected = 3
            score_history(eligibility["scores"], actions, expected=expected, unrecovered=unrecovered)
        if cell.get("display_writes"):
            writers = runpy.run_path(str(HERE / "check-score-stream.py"))["writers"]
            log = work / "server.log"
            local_writes = writers(log.read_text())
            display_times(actions, eligibility["displays"], AUDIT["read_server"](log), local_writes,
                          sdk_receive=cell.get("sdk_receive", False))
        if cell.get("action_stream"):
            pause_tick = None
            if timed_views:
                pause = read(work / "pause.json")
                pause_tick = pause["target_tick"]
                require(pause_tick == pause["stopped_tick"] == eligibility["first"]+40, "wrong held trial pause")
            eligibility["view_plans"] = view_replay(eligibility, actions, work / "server.log",
                                                    cell.get("view_lead"), pause_tick, live_pair)
            if live_pair and not cell.get("hold_view"):
                clock = runpy.run_path(str(HERE / "check-tag-action-clock.py"))
                eligibility["fourth_request"] = fourth_request(
                    [a["immediate"] for a in actions],
                    [json.loads(line) for line in (work / "A-player.jsonl").read_text().splitlines()],
                    local_writes, clock["linked_polls"](log))
        if reader is not None:
            require("view_plans" in eligibility, "view replay requires action stream clocks")
            verify_view_plans(reader, work, eligibility["view_plans"], eligibility.get("sdk_order"))
        eligibility.pop("candidates")
        if cell.get("display_writes"):
            if cell.get("walk_receive") or timed_views:
                target = work / "target-server.log"
                peer_writes = writers(target.read_text())
                peer_queue = AUDIT["read_server"](target)
            if cell.get("score_receive"):
                rows = [json.loads(line) for line in (work / "B-player.jsonl").read_text().splitlines()]
                walks["B"]["progress"] = walk_progress(eligibility["scores"]["readers"], window,
                                                       peer_writes, peer_queue, pause, rows)
                if "cadence" in cell["reader_args"]:
                    progress = walks["B"]["progress"]
                    if reader and cell.get("walk_extension"):
                        progress["extension_replay"] = verify_extensions(reader, rows, cell["walk_extension"],
                                                                         cell["walk_delay"])
                    progress["inputs"] = walk_inputs(target, rows, window, progress, cell.get("walk_input"),
                                                     cell.get("walk_delay", 0), cell.get("walk_ready", False), profiles, selector, live_pair,
                                                     direct=not cell.get("hold_view"), extension_trial=extension_trial,
                                                     extension_reader=extension_reader, minimum=cell.get("walk_extension", 0),
                                                     hint_cases=hint_cases)
                if cell.get("datagram_receive"):
                    walk_datagrams(work, eligibility["scores"]["readers"], walks["B"]["progress"],
                                   window["first"], peer_queue)
                    if "resume_service" in progress:
                        progress["feedback"] = walk_feedback(progress, window["states"])
            if timed_views:
                score_writes(eligibility["scores"], "A", local_writes, actions)
                score_writes(eligibility["scores"], "B", peer_writes, actions,
                             pause if cell.get("score_receive") else None)
            if cell.get("walk_receive"):
                frames = runpy.run_path(str(HERE / "check-tag-action-clock.py"))["linked_polls"](target)
                on_timer = sum(o["source"] == "timer" for o in planned)
                require(len(raw["displays"]) == raw["count"]-on_state-on_timer, "missing B display offer")
                walks["B"]["delivery"] = walk_times(window, raw["displays"], peer_queue,
                                                   peer_writes, frames)
        rejections = [dict(request=r["request"], reason=r["reason"], checks=r["regional_checks"])
                      for r in actions if r["reason"]]
        clocks = read(work / "clock-lead.json")
        b = clocks["B"]
        if discovery:
            b["startup"]["connections"] = connection_times(
                read(source / "connections.json"), b["startup"]["joins"], cell["order"], "gateway" in cell["reader_args"])
        cycles = b["service"]["loop"]["draining"]
        require(cycles and (b["confirmed_drain"] or failure), "incomplete catch-up timing")
        require(eligibility["margin"] is not None or failure, "missing third trigger")
        require(eligibility["previousPublication"] is not None, "missing publication timing")
        return dict(strict_failure=failure, eligibility=eligibility, walks=walks, rejections=rejections,
                    immediate=[a["immediate"] for a in actions if "immediate" in a],
                    startup=b["startup"], suspension=b["suspension"],
                    third_view=third_view_budget(read(work / "pause.json"), clocks, eligibility),
                    drain_us=b["confirmed_drain"] and b["confirmed_drain"]["elapsed_us"],
                    cycles=cycles["count"], update_ns=cycles["sums"]["update_ns"],
                    gap_ns=cycles["sums"]["gap_ns"], record_us=cycles["stages_us"]["record"],
                    sync_us=sum(cycles["record_us"][k] for k in ("file_sync", "directory_sync")))


def aggregate(rows):
    timed = [r for r in rows if r["drain_us"] is not None]
    count = sum(r["cycles"] for r in timed)
    return dict(visits=len(rows), strict_passes=sum(r["strict_failure"] is None for r in rows),
                margin_ticks=[r["eligibility"]["margin"] for r in rows],
                unconfirmed_drains=len(rows)-len(timed),
                drain_ms=AUDIT["stats"]([r["drain_us"]/1000 for r in timed]), cycles=count,
                per_cycle_ms=None if not count else {key: round(sum(r[key+"_"+unit] for r in timed)/count/scale, 3)
                              for key, unit, scale in (("update", "ns", 1e6), ("gap", "ns", 1e6),
                                                       ("record", "us", 1e3), ("sync", "us", 1e3))})


def held_selection(eligibility, limit):
    """Prove that a held stream exercised the filter before crediting a trial."""
    hold = eligibility.get("hold")
    require(hold and hold["count"] > 0 and hold["release"] >= 17 and hold["wait_us"] > 0,
            "no held stream before release")
    plans = {p["limit"]: p["slots"] for p in eligibility["view_plans"]}
    ordinary, bounded = plans[None], plans[limit]
    require(ordinary and ordinary[0]["offset"] == 12 and ordinary[0]["lead"] > limit and
            ordinary[0]["read_us"] >= hold["release_us"], "no stale first candidate")
    require(bounded and bounded[0]["offset"] > ordinary[0]["offset"] and bounded[0]["lead"] <= limit,
            "view limit did not move the first selection")
    return dict(hold, skipped_ticks=bounded[0]["offset"]-ordinary[0]["offset"],
                first_margin_us=ordinary[0]["remaining_us"], bounded_margin_us=bounded[0]["remaining_us"])


def held_outcomes(visits):
    """Keep the original slot numbers even when the changed first view moves the next one."""
    result = []
    for request in range(1, 5):
        times = []
        failures = {}
        for visit in visits:
            events = [t for t in visit["immediate"] if t["request"] == request]
            if not events:
                continue
            event, = events
            first = visit["eligibility"]["first"]
            times.append([event["view"]-first, event["decision"]-first])
            if event["reason"]:
                rejection, = [r for r in visit["rejections"] if r["request"] == request]
                stage = rejection["checks"]["failed_at"]
                failures[stage] = failures.get(stage, 0)+1
        result.append(dict(request=request, missing=len(visits)-len(times), view_and_decision=times, failures=failures))
    return result


def pre_pause_summary(visits):
    """Keep absent requests and infeasible four-view schedules in the population."""
    slots = []
    for request in (1, 2):
        samples = [p for v in visits for p in v["pre_pause_paths"] if p["request"] == request]
        stages = {k: AUDIT["stats"]([p["stages_us"][k] for p in samples])
                  for k in samples[0]["stages_us"]} if samples else {}
        slots.append(dict(request=request, missing=len(visits)-len(samples), stages_us=stages,
                          arrivals=dict(Counter(p["arrival"] for p in samples)),
                          decided_before_pause=sum(p["decision_before_pause"] for p in samples)))
    outcomes = Counter()
    for visit in visits:
        pair = visit.get("priced_pair")
        if pair is None:
            outcomes["missing_cost"] += 1
        elif not pair["pairs"]:
            outcomes["no_pair"] += 1
        elif pair["best"]["margin_us"][0] > 0:
            outcomes["before"] += 1
        elif pair["upper_us"] < 0:
            outcomes["after"] += 1
        else:
            outcomes["overlap"] += 1
    return dict(slots=slots, pairs=dict(outcomes))


def receipt_summary(walks):
    """Count each visit once even when duplicate endpoints admit several assignments."""
    reports = [w["progress"]["receipt_trials"] for w in walks]
    names = reports[0]["trials"].keys()
    require(all(r["trials"].keys() == names and r["assignments"] > 0 for r in reports),
            "inconsistent receipt trials")
    trials = {}
    for name in names:
        runs = [r["trials"][name] for r in reports]
        total = {k: [sum(r[k][i] for r in runs) for i in (0, 1)] for k in ("packets", "extra", "idle")}
        total["confirmed"] = [sum(r["acknowledged"][i] == 192 for r in runs) for i in (0, 1)]
        total["max_packets"] = max(r["packets"][1] for r in runs)
        total["regressions"] = sum(w["acknowledged"] > r["acknowledged"][0]
                                   for w, r in zip(walks, runs, strict=True))
        trials[name] = total
    return dict(assignments=sum(r["assignments"] for r in reports), trials=trials)


def hold_predictions(rows):
    """Compare each held projection with its independent direct run at the same seed and order."""
    report = []
    for i in range(4):
        counts = Counter()
        arrivals = Counter()
        for pair in rows:
            held, direct = (pair[side]["eligibility"] for side in ("left", "right"))
            slots = held["sdk_order"]["slots"]
            prediction = slots[i] if i < len(slots) else None
            actual = direct["triggers"][i]-direct["first"] if i < len(direct["triggers"]) else None
            if prediction is None:
                counts["both_missing" if actual is None else "direct_only"] += 1
            elif actual is None:
                counts["projection_only"] += 1
            else:
                counts["same" if prediction["offset"] == actual else "different"] += 1
            if i < 2:
                paths = direct["pre_pause_paths"]
                require(len(paths) == min(2, len(direct["triggers"])), "unmatched direct timing")
                arrivals[prediction["arrival"] if prediction else "missing",
                         paths[i]["arrival"] if actual is not None else "missing"] += 1
        report.append(dict(request=i+1, offsets=dict(counts),
                           arrivals=[dict(projected=a, direct=b, count=n) for (a, b), n in sorted(arrivals.items())]))
    return report


def selector_pairs(rows):
    """Keep completion changes separate from service deltas on matched complete walks."""
    completions = Counter()
    changes = [Counter() for _ in range(4)]
    deltas = []
    for row in rows:
        visits = [row[side] for side in ("left", "right")]
        a, b = [v["walks"]["B"] for v in visits]
        complete = (a["acknowledged"] == 192, b["acknowledged"] == 192)
        completions[{(True, True): "both", (False, True): "trial_only",
                     (True, False): "control_only", (False, False): "neither"}[complete]] += 1
        if all(complete):
            deltas.append(dict(seed=row["seed"], cell=row["cell"],
                               packets=len(b["offers"])-len(a["offers"]),
                               repeated_steps=b["repeated_steps"]-a["repeated_steps"],
                               idle_ticks=b["progress"]["regional"]["idle_ticks"]-a["progress"]["regional"]["idle_ticks"]))
        outcomes = [{d["request"]: d["reason"] or "scored" for d in v["eligibility"]["scores"]["decisions"]}
                    for v in visits]
        for request, counts in enumerate(changes, 1):
            counts[tuple(o.get(request, "missing") for o in outcomes)] += 1
    transitions = [dict(request=i, control=a, trial=b, count=n) for i, counts in enumerate(changes, 1)
                   for (a, b), n in sorted(counts.items())]
    return dict(completions=dict(completions), completed_deltas=deltas, score_transitions=transitions)


def score_receive_summary(scores, key):
    """Report one sample per B reader and successful revision for a single component."""
    samples = []
    for score in scores:
        for label in ("B-player", "B-old", "B-new"):
            values = score["readers"][label].get(key)
            require(values is not None and len(values) == score["revision"] and all(v and "sdk" in v for v in values),
                    "missing B score timing")
            samples.extend(values)
    require(samples, "no timed scores")
    stats = AUDIT["stats"]
    return dict(count=len(samples), over_second=sum(v["recorded_to_read_us"] >= 1_000_000 for v in samples),
                across_pause=sum(v["across_pause"] for v in samples),
                second_before_chunk=sum(v["write_to_chunk_us"][0] >= 1_000_000 for v in samples),
                write_to_chunk_us=[stats([v["write_to_chunk_us"][i] for v in samples]) for i in (0, 1)],
                sdk_us={k: stats([v["sdk"][k] for v in samples]) for k in
                        ("frame_us", "decode_us", "capacity_us", "delivery_us", "consumer_us", "chunk_to_read_us")})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pair", nargs=2, metavar=("LEFT", "RIGHT"), type=Path, action="append", required=True)
    parser.add_argument("--require-immediate", action="store_true", help="require send timing for every SDK trigger")
    parser.add_argument("--require-stream", action="store_true", help="require matched WebTransport frame timings")
    parser.add_argument("--require-display", action="store_true", help="require both display writes and action reads")
    parser.add_argument("--require-sdk-receive", action="store_true", help="require SDK receiver and display timing")
    trial = parser.add_mutually_exclusive_group()
    parser.add_argument("--gateway-discovery", action="store_true", help="compare both WebTransport orders")
    trial.add_argument("--cadence-b", action="store_true", help="share B's walk clock between State and display")
    trial.add_argument("--refill-b", nargs="?", type=int, const=12, choices=(12, 18),
                        help="compare ordinary and refill readers on one build")
    parser.add_argument("--require-walk-receive", action="store_true", help="also require B walk display timing")
    parser.add_argument("--require-sdk-send", action="store_true", help="require SDK writes and server stream reads")
    parser.add_argument("--view-lead", type=int, choices=range(6),
                        help="compare unbounded and bounded A views with the same reader schedule")
    parser.add_argument("--replay-reader", type=Path, help="cross-check view plans with a Rust reader executable")
    parser.add_argument("--require-held-view", action="store_true", help="require an exercised view delay on both sides")
    parser.add_argument("--require-score-receive", action="store_true", help="time both score components on all B readers")
    parser.add_argument("--require-datagram-receive", action="store_true", help="join all B State datagrams to QUIC samples")
    parser.add_argument("--compare-walk-repeat", action="store_true", help="compare compressed display retries")
    parser.add_argument("--compare-walk-scan", action="store_true", help="compare fixed starts with a four-message scan")
    parser.add_argument("--compare-tail", action="store_true", help="compare B tail deferral at one shared view limit")
    parser.add_argument("--compare-walk-delay", type=int, choices=range(1, 40), help="compare two timed walk starts")
    parser.add_argument("--require-walk-ready", action="store_true", help="measure already published B inputs")
    parser.add_argument("--compare-extension", type=int, choices=(10, 12), default=0, help="compare direct State extensions")
    parser.add_argument("--hint-cases", type=Path, help="write new JSONL for the Rust walk authority replay")
    parser.add_argument("--extension-reader", type=Path, help="verify simulated State extensions against Rust on direct controls")
    parser.add_argument("--compare-hold", action="store_true", help="compare a held A reader to direct receipt")
    parser.add_argument("--compare-selector", type=int, choices=(1, 2), default=0, help="compare ordinary cadence with live B selector timers")
    parser.add_argument("--start-timers", type=Path, help="128 paired reader wake samples for the first two retries")
    parser.add_argument("--walk-selector", type=Path, help="check the measured timers and stall recovery with a Rust reader")
    args = parser.parse_args()
    live_pair = bool(args.compare_selector or args.compare_hold or args.compare_extension)
    if args.extension_reader and not args.compare_hold:
        parser.error("--extension-reader requires --compare-hold")
    if args.compare_extension and args.require_held_view:
        parser.error("--compare-extension requires direct readers")
    if args.compare_hold and args.require_held_view:
        parser.error("--compare-hold requires an unheld right arm")
    if live_pair and args.start_timers:
        parser.error("compare live trials separately from offline timer schedules")
    if args.walk_selector and not args.start_timers:
        parser.error("--walk-selector requires --start-timers")
    profiles = None
    if args.start_timers:
        if not args.require_walk_ready:
            parser.error("--start-timers requires --require-walk-ready")
        profiles = runpy.run_path(str(HERE / "walk-offer-replay.py"))["start_profiles"](read(args.start_timers))
    if args.require_walk_ready and not live_pair and args.compare_walk_delay is None and not args.compare_walk_scan and not args.compare_walk_repeat:
        parser.error("walk backlog comparison requires paired walk delays, retries or scans")
    if live_pair or args.compare_walk_repeat or args.compare_walk_scan or args.compare_tail or args.compare_walk_delay is not None:
        args.require_datagram_receive = args.require_walk_receive = args.require_sdk_send = True
    if args.require_datagram_receive:
        args.require_score_receive = True
    if args.require_score_receive:
        args.require_held_view = True
    if args.require_held_view:
        if args.view_lead is None or not args.gateway_discovery or not args.cadence_b:
            parser.error("held views require --view-lead, --gateway-discovery and --cadence-b")
        args.require_sdk_receive = True
    if args.view_lead is not None:
        args.require_stream = True
    if args.gateway_discovery and args.refill_b:
        parser.error("gateway discovery cannot be combined with a refill trial")
    if args.require_sdk_send:
        args.require_stream = True
    if args.require_walk_receive:
        args.require_sdk_receive = True
    if args.require_sdk_receive:
        args.require_display = True
    selected = [c for c in CELLS if c[1] == "webtransport"] if args.gateway_discovery else CELLS
    pairs = [(campaign(left, selected), campaign(right, selected)) for left, right in args.pair]
    builds = match(pairs, args.refill_b, args.cadence_b, args.gateway_discovery, args.view_lead,
                   args.compare_tail, args.compare_walk_delay, args.compare_walk_scan, args.compare_walk_repeat, args.compare_selector, args.compare_hold, args.compare_extension)
    if args.require_walk_ready:
        require(builds["walk_ready"], "missing walk backlog clocks")
    if args.require_datagram_receive:
        require(builds["datagram_receive"] and builds["score_receive"], "missing datagram timing campaign")
    rows = []
    if args.hint_cases and not (args.compare_hold or args.compare_extension):
        parser.error("--hint-cases requires --compare-hold or --compare-extension")
    from contextlib import nullcontext
    with args.hint_cases.open("x") if args.hint_cases else nullcontext() as cases:
        for (left, right), (inputs, _) in zip(args.pair, pairs, strict=True):
            for name, _, _ in selected:
                options = (name, args.gateway_discovery, args.replay_reader, profiles, args.walk_selector,
                           live_pair, args.compare_extension, args.extension_reader, cases)
                rows.append(dict(seed=inputs["netem_seed"], cell=name,
                                 left=replay(left, *options), right=replay(right, *options)))
    totals = {side: aggregate([r[side] for r in rows]) for side in ("left", "right")}
    for side, total in totals.items():
        if args.require_held_view:
            visits = [r[side] for r in rows]
            if not args.compare_extension and not (args.compare_hold and side == "right"):
                total["held_views"] = [held_selection(v["eligibility"], args.view_lead) for v in visits]
            total["held_outcomes"] = held_outcomes(visits)
            scores = [v["eligibility"]["scores"] for v in visits]
            if args.require_score_receive:
                total["score_receipt"] = {key: score_receive_summary(scores, key) for key in ("action_writes", "writes")}
            decisions = [d for score in scores for d in score["decisions"]]
            total["scores"] = dict(readers=sum(len(s["readers"]) for s in scores),
                                   revisions=sum(s["revision"] for s in scores),
                                   rejected=sum(bool(d["reason"]) for d in decisions),
                                   all_readers_us=AUDIT["stats"]([d["all_readers_us"] for d in decisions if not d["reason"]]))
        if args.require_walk_receive:
            batches = [r[side]["walks"]["B"].get("delivery") for r in rows if r["cell"].startswith("wt-")]
            require(batches and all(batches), "missing B walk timing")
            samples = [b for visit in batches for b in visit]
            total["walk_displays"] = len(samples)
            total["walk_missing_state"] = sum(b["same_tick"] is None for b in samples)
            total["walk_sdk_us"] = {k: AUDIT["stats"]([b["sdk"][k] for b in samples])
                                    for k in ("return_to_chunk_us", "chunk_to_read_us")}
        timings = [event for r in rows for event in r[side]["immediate"]]
        if args.require_immediate or args.require_stream or args.require_display:
            require(timings and all([t["request"] for t in r[side]["immediate"]] ==
                                    r[side]["eligibility"]["replies"] for r in rows), "missing immediate timing")
        if args.require_stream or args.require_display:
            wt = [t for r in rows if r["cell"].startswith("wt-") for t in r[side]["immediate"]]
            require(wt and all("stream" in t for t in wt), "missing stream timing")
            if args.require_sdk_send:
                require(all("sdk_write" in t for t in wt), "missing SDK write timing")
                total["sdk_write_us"] = {k: AUDIT["stats"]([t["sdk_write"][k] for t in wt])
                                         for k in ("entry_us", "frame_us", "write_us", "exit_us", "write_to_read_us")}
            total["stream_us"] = {k: AUDIT["stats"]([t["stream"][k] for t in wt]) for k in
                                  ("return_to_read_us", "read_to_frame_us", "decode_us", "channel_send_us",
                                   "read_to_gateway_us")}
            if args.require_display:
                require(all("display" in t for t in wt), "missing display timing")
                if args.require_sdk_receive:
                    require(all("sdk" in t for t in wt), "missing SDK receive timing")
                    total["sdk_us"] = {k: AUDIT["stats"]([t["sdk"][k] for t in wt]) for k in
                                       ("return_to_chunk_us", "frame_us", "decode_us", "capacity_us",
                                        "delivery_us", "consumer_us", "chunk_to_read_us", "reader_wait_us")}
                total["display_us"] = {k: AUDIT["stats"]([t["display"][k] for t in wt]) for k in
                                       ("capture_to_pop_us", "pop_to_dequeue_us", "dequeue_to_write_us",
                                        "in_write_us", "return_to_read_us", "pop_to_read_us", "read_to_apply_us")}
        if timings:
            total["immediate_us"] = {k: AUDIT["stats"]([t[k] for t in timings]) for k in
                                     ("apply_to_send_us", "in_send_us", "return_to_gateway_us", "apply_to_gateway_us")}
            total["gateway_vs_poll"] = {k: sum(t["arrival"] == k for t in timings)
                                        for k in ("before", "overlap", "after")}
        if args.gateway_discovery:
            starts = [r[side]["startup"] for r in rows]
            total["first_lead"] = [s["first_lead"] for s in starts]
            total["connections"] = {key: sum(s["connections"][key] for s in starts)
                                    for key in starts[0]["connections"]}
        walks = [r[side]["walks"]["B"] for r in rows]
        if live_pair:
            total["pre_pause"] = pre_pause_summary([r[side]["eligibility"] for r in rows])
            dispatches = [d for w in walks for d in w["progress"]["dispatches"]]
            require(len(dispatches) == (sum(len(w["offers"]) for w in walks) if args.compare_selector and side == "right" else 0),
                    "wrong live selector dispatch count")
            total["live_selector"] = dict(timers=args.compare_selector if side == "right" else 0,
                                          triggers=dict(Counter(d["trigger"] for d in dispatches)),
                                          wakes_us=[d["elapsed_us"] for d in dispatches if d["trigger"] == "timer"])
        elif args.compare_walk_repeat and side == "right":
            deferred = [r for walk in walks for r in walk["retries"] if r["reason"] != "immediate"]
            total["repeat_live"] = dict(slots=len(deferred), reasons=dict(Counter(r["reason"] for r in deferred)),
                dependent_steps=sum(len(w["progress"]["without_advances"]["any_candidate"]) for w in walks),
                max_hold_us=max((r["held_us"] for r in deferred), default=0),
                max_overshoot_us=max((r["overshoot_us"] for r in deferred), default=0),
                min_next_us=min((r["next_send_us"] for r in deferred if "next_send_us" in r), default=None))
        elif args.compare_walk_scan and side == "right":
            scans = [s for walk in walks for s in walk["scans"] if s["consumed"]]
            total["scan"] = dict(slots=len(scans), messages=sum(s["consumed"] for s in scans),
                                 advanced=sum(s["advanced"] > 0 for s in scans),
                                 max_us=max((s["elapsed_us"] for s in scans), default=0))
        elif builds["walk_input"] and not args.compare_tail:
            schedules = [w["progress"]["schedule"] for w in walks]
            planner = runpy.run_path(str(HERE / "walk-offer-replay.py"))
            if builds["walk_ready"]:
                total["walk_ready"] = planner["ready_summary"](schedules)
            total["schedule"] = dict(waits=planner["wait_summary"](schedules), measured=sum(s["measured"] for s in schedules),
                                     unsupported={name: sum(s["trials"][name]["unsupported"] is not None
                                                            for s in schedules) for name in schedules[0]["trials"]},
                                     modes={name: {key: {bound: sum(s["modes"][name][key][bound]["met"]
                                                                   for s in schedules)
                                                        for bound in ("capped", "unlimited")}
                                                  for key in ("early", "possible")}
                                            for name in schedules[0]["modes"]})
        if builds["walk_input"]:
            if builds["walk_ready"] and not live_pair and not args.compare_tail:
                total["first_gaps"] = first_gap_summary(walks)
                total["feedback_budget"] = feedback_budget_summary(walks)
                if args.walk_selector:
                    checked = total["feedback_budget"]["40000"]
                    require(sum("selector" in r for r in checked.values()) == 8, "missing walk selector checks")
                total["start_trials"] = start_summary(walks)
            if builds["walk_ready"] and not live_pair and not args.compare_tail and not (args.compare_walk_repeat and side == "right"):
                total["repeats"] = []
                for group in zip(*(w["progress"]["repeats"] for w in walks), strict=True):
                    settings = {k: group[0][k] for k in ("compressed", "wait_us")}
                    require(all(t[k] == v for t in group for k, v in settings.items()), "mixed repeat settings")
                    valid = [t for t in group if not t["unsupported"] and not t["overlaps"]]
                    total["repeats"].append(dict(**settings, supported=len(valid),
                        reasons=dict(Counter(o["reason"] for t in group for o in t["offers"])),
                        unsupported_steps=sum(len(t["unsupported"]) for t in group),
                        early=sum(len(t["early"]) for t in valid),
                        next_send_margin_us=min((t["next_send_margin_us"] for t in valid
                                                 if t["next_send_margin_us"] is not None), default=None)))
            regional = [w["progress"]["regional"] for w in walks]
            total["regional"] = {key: sum(r[key] for r in regional) for key in
                                 ("idle_ticks", "unused_steps", "short", "sampled_ticks", "missed_gaps", "split_gaps")}
            total["regional"]["stages"] = dict(sum((Counter(r["stages"]) for r in regional), Counter()))
            total["regional"]["gaps"] = sum(len(r["gaps"]) for r in regional)
            ticks = [t for r in regional for t in idle_ticks(r)]
            total["regional"]["delay_us"] = {d: idle_budget(ticks, d) for d in (30000, 40000, 50000)}
            stalls = [s for walk in walks for s in walk["progress"]["inputs"]]
            # A missing read can split the same plateau. Count each simulator tick once per visit.
            empty = sum(len({t for s in w["progress"]["inputs"]
                             for t in range(s["start"]+1, s["start"]+1+s["empty_ticks"])}) for w in walks)
            total["walk_input"] = dict(stalls=len(stalls), intervals=sum(s["end"]-s["start"] for s in stalls),
                                       empty_ticks=empty,
                                       stages=dict(Counter(s.get("late", "no offer") for s in stalls)),
                                       streams=sum(b["stream"] for w in walks for b in w["progress"]["batches"]))
        if args.compare_tail:
            tails = [w["cadence"]["deferred_tail"] for w in walks]
            require(all(t["enabled"] == (side == "right") for t in tails), "wrong final slot replay")
            total["tail"] = dict(eligible=sum(t["changed"] for t in tails),
                                 replaced=sum(t["replacement"] is not None for t in tails),
                                 missing=sum(t["changed"] and t["replacement"] is None for t in tails),
                                 unsent=sum(w["unsent"] for w in walks), pending=sum(w["pending"] for w in walks))
        total["packets"] = sum(len(w["offers"]) for w in walks)
        total["state_packets"] = sum(r[side]["eligibility"]["walkB"]["onState"] for r in rows)
        total["refills"] = sum(w["refill"] is not None for w in walks)
        total["walks_completed"] = sum(w["acknowledged"] == 192 for w in walks)
        total["repeated_steps"] = sum(w["repeated_steps"] for w in walks)
    if args.compare_selector:
        totals["right"]["live_selector"]["paired"] = selector_pairs(rows)
    if args.compare_extension:
        builds["walk_extension"] = args.compare_extension
        counts = [sum("extension" in o for o in r["right"]["walks"]["B"]["cadence"]["offers"]) for r in rows]
        totals["right"]["state_extensions"] = dict(offers=sum(counts), visits=sum(n > 0 for n in counts))
        totals["right"]["paired"] = selector_pairs(rows)
    if args.compare_hold:
        builds["hold_view"] = dict(left=True, right=False)
        totals["right"]["receipt_trials"] = receipt_summary([r["right"]["walks"]["B"] for r in rows])
        totals["right"]["paired"] = selector_pairs(rows)
        totals["right"]["hold_predictions"] = hold_predictions(rows)
    if profiles:
        builds["start_timers_us"] = profiles
    print(json.dumps(dict(builds=builds, compare_walk_repeat=args.compare_walk_repeat, compare_walk_scan=args.compare_walk_scan, compare_walk_delay=args.compare_walk_delay, compare_tail=args.compare_tail,
                          view_lead=args.view_lead, refill_b=args.refill_b, cadence_b=args.cadence_b,
                          gateway_discovery=args.gateway_discovery, totals=totals, pairs=rows), indent=2))
    failures = []
    if args.compare_extension and not totals["right"]["state_extensions"]["offers"]:
        failures.append("no live State extension exercised")
    if args.compare_walk_repeat and not totals["right"]["repeat_live"]["reasons"].get("advanced"):
        failures.append("no live retry advanced")
    if args.compare_walk_scan and not totals["right"]["scan"]["advanced"]:
        failures.append("no live walk scan advanced")
    if args.compare_tail and not totals["right"]["tail"]["eligible"]:
        failures.append("no live final slot deferral exercised")
    if any(v["strict_passes"] != v["visits"] for v in totals.values()):
        failures.append("strict failures retained in the comparison")
    if failures:
        raise SystemExit("\n".join(failures))


if __name__ == "__main__":
    main()
