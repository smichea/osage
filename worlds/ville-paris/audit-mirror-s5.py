#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Join each actual SDK pose application to the same gateway/session/tick selection and writer."""

import argparse
from bisect import bisect_left, bisect_right
import collections
from datetime import datetime, timezone
import hashlib
import json
import math
from pathlib import Path
import re
import runpy


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


def stats(values):
    ordered = sorted(values)
    if not ordered:
        return {"n": 0}
    take = lambda p: round(ordered[math.ceil(p * len(ordered)) - 1], 3)
    return {"n": len(ordered), "p50": take(0.5), "p95": take(0.95), "max": take(1)}


def read_server(path):
    events = {}
    with path.open() as source:
        for line in source:
            if "osage_mirror_queue:" not in line:
                continue
            fields = dict(re.findall(r'(\w+)=("[^"]*"|\d+)', line))
            key = (int(fields["session"]), int(fields["tick"]), fields["lane"].strip('"'), int(fields["entity"]))
            stage = fields["stage"].strip('"')
            require((key, stage) not in events, ("duplicate", key, stage))
            events[key, stage] = tuple(int(fields[key]) for key in ["before_us", "after_us", "prepared_us"])
    return events


def dispatch_times(player, order):
    """Match the held view to its SDK send and count reads while its timer ran."""
    plan = [0, 50, 80, 110]
    require(order in ("ab", "ba"), "unknown reader order")
    if order == "ba":
        plan.reverse()
    result = {}
    pending = None
    for i, event in enumerate(player):
        if "shot" in event:
            require(pending is None and len(result) < len(plan), "overlapping SDK timers")
            request = len(result)+1
            require(event["shot"] == request and event["delay_ms"] == plan[request-1], "wrong delay plan")
            pending = i
        elif event["kind"] == "dispatch":
            require(pending is not None and event["request"] == request, "unpaired SDK dispatch")
            trigger = player[pending]
            started = event["started_us"]
            elapsed = started-trigger["applied_us"]
            late = elapsed-trigger["delay_ms"]*1000
            require(late >= 0 and started <= event["finished_us"], "early or reversed SDK dispatch")
            reads = player[pending+1:i]
            require(all(trigger["applied_us"] <= r["read_us"] <= r["applied_us"] <= started for r in reads),
                    "read outside SDK timer")
            result[request] = dict(delay_ms=trigger["delay_ms"], elapsed_us=elapsed, late_us=late,
                                   started_us=started, finished_us=event["finished_us"], reads=len(reads))
            pending = None
    require(pending is None and len(result) == len(plan), "incomplete SDK dispatches")
    return result


def final_poll(frames, view, eviction_tick):
    """Last poll before the view ages out or is evicted by capacity."""
    deadline = frames[view][3]+200_000_000
    last = view
    while True:
        require(last+1 in frames and frames[last][3] < frames[last+1][3], "missing deadline boundary")
        if frames[last+1][3] > deadline:
            break
        last += 1
    if eviction_tick is not None:
        last = min(last, eviction_tick-1)
    require(last > view, "no eligible action poll")
    return last


def immediate_times(action, trigger, reply, frames):
    """Compare a reader send and gateway ingress with the last eligible empty poll."""
    view, deadline = action["view_tick"], action["deadline_ns"]
    require(trigger["tick"] == view and trigger["shot"] == action["request"] == reply["request"]
            and reply["detail"] == action["reason"], "immediate action mismatch")
    require(frames[view][2:] == (action["capture_unix_us"], deadline-200_000_000), "wrong history clock")
    last = final_poll(frames, view, action["eviction"] and action["eviction"]["tick"])
    lo, hi = frames[last][:2]
    applied, gate = trigger["applied_us"], action["gateway_unix_us"]
    start, end = trigger["action_send_us"]
    require(action["capture_unix_us"] <= applied <= start <= gate <= action["region_unix_us"]
            <= reply["read_us"] and start <= end <= reply["read_us"] and lo <= hi,
            "inconsistent immediate send")
    # The gateway may receive the request before the sending task resumes.
    # Keep the signed difference and the full interval from call entry.
    return dict(request=action["request"], view=view, decision=action["adjudication_tick"], reason=action["reason"],
                applied_us=applied, send_us=[start, end], gateway_us=gate, final_tick=last, poll_us=[lo, hi],
                apply_to_send_us=start-applied, in_send_us=end-start, return_to_gateway_us=gate-end,
                send_to_gateway_us=gate-start, apply_to_gateway_us=gate-applied,
                gateway_minus_poll_us=[gate-hi, gate-lo],
                arrival="before" if gate < lo else "after" if gate > hi else "overlap")


def stream_times(actions, events, session, actor):
    """Bind the final WebTransport chunk to the session that dequeued the frame."""
    pending = {}
    for event in events:
        key = tuple(int(event[k]) for k in ("pid", "reader_task", "request_id", "actor"))
        require(key not in pending, "duplicate stream frame")
        pending[key] = [int(event[k]) for k in ("read_us", "framed_us", "decoded_us", "queued_us")]
    tasks = set()
    for action in actions:
        require(action["session"] == session and action["actor"] == actor and action["transport"] == "webtransport"
                and "reader_task" in action and "immediate" in action, "wrong stream session")
        key = (int(action["gateway_pid"]), action["reader_task"], action["request"], actor)
        tasks.add(key[:2])
        require(key in pending and len(tasks) == 1, "unmatched stream frame")
        read, framed, decoded, queued = pending.pop(key)
        item = action["immediate"]
        start, end = item["send_us"]
        gate = item["gateway_us"]
        require(start <= read <= framed <= decoded <= min(queued, gate), "inconsistent stream timing")
        # A successful channel send publishes at some point between call entry
        # and return, necessarily before the gateway's post-receive timestamp.
        item["stream"] = dict(pid=key[0], reader_task=key[1], session=session, actor=actor,
                              read_us=read, framed_us=framed, decoded_us=decoded, queued_us=queued,
                              return_to_read_us=read-end, read_to_frame_us=framed-read,
                              decode_us=decoded-framed, channel_send_us=queued-decoded,
                              read_to_gateway_us=gate-read, queue_to_gateway_us=[max(0, gate-queued), gate-decoded],
                              read_minus_poll_us=[read-item["poll_us"][1], read-item["poll_us"][0]])
    require(not pending, "orphan stream frame")


def sdk_write_times(item, samples):
    """Split the direct SDK send call and preserve signed time to the peer's final chunk."""
    start, end = item["send_us"]
    read = item["stream"]["read_us"]
    require(isinstance(samples, list) and len(samples) == 3 and all(type(t) is int for t in samples)
            and start <= samples[0] <= samples[1] <= samples[2] <= end and samples[1] <= read,
            "invalid SDK write timing")
    entered, framed, written = samples
    item["sdk_write"] = dict(stamps_us=samples, entry_us=entered-start, frame_us=framed-entered,
                             write_us=written-framed, exit_us=end-written, write_to_read_us=read-written,
                             write_minus_poll_us=[written-t for t in reversed(item["poll_us"])])


def linked_display_window(sockets, local, peer):
    """Diagnose missing views even when no SDK request could be issued."""
    first = sockets["A-player"][0]["first"]
    ticks = list(range(first, first+120))
    missing = {}
    for label, rows in sockets.items():
        require((rows[0]["first"], rows[0]["last"]) == (first, ticks[-1]), "different display windows")
        markers = [r for r in rows if r["kind"] == "display" and not r["has_pose"]
                   and first <= r["tick"] <= ticks[-1]]
        require([r["tick"] for r in markers] == ticks, "missing or reordered display markers")
        missing[label] = [r["tick"] for r in markers if not r["complete"]]
    require(all(local[t][3] == peer[t][3] for t in ticks), "different display clocks")
    return dict(first=first, last=ticks[-1], incomplete=missing,
                capture_B_minus_A_us=[peer[t][2]-local[t][2] for t in ticks])


def capture_drift(first, last, local, peer):
    """Split the change in B minus A capture time across matching poll intervals."""
    ticks = range(first+1, last+1)
    require(first < last and all(local[t][3] == peer[t][3] for t in range(first, last+1)),
            "incompatible drift clocks")
    def spans(frames):
        parts = [0, 0, 0]
        for t in ticks:
            left = frames[t-1][2]
            before, after, capture, _ = frames[t]
            require(left <= before <= after <= capture, "reversed capture interval")
            for i, duration in enumerate((before-left, after-before, capture-after)):
                parts[i] += duration
        return parts
    a, b = spans(local), spans(peer)
    # A's empty poll proves the coordinator already released that step.
    polls = sorted((t, v[1]) for t, v in local.items())
    require(all(t+1 == u and x <= y for (t, x), (u, y) in zip(polls, polls[1:])), "broken A poll clock")
    minimum = []
    for t in ticks:
        i = bisect_left(polls, peer[t][2], key=lambda sample: sample[1])
        minimum.append(max(0, polls[i-1][0]-t) if i else 0)
    return dict(first=first, last=last, start_skew_us=peer[first][2]-local[first][2],
                end_skew_us=peer[last][2]-local[last][2], A_us=a, B_us=b,
                difference_us=[y-x for x, y in zip(a, b)], minimum_b_lead=minimum)


def preparation_spans(first, last, frames, events, sessions):
    """Split capture to next poll at the common state preparation timestamp."""
    samples = collections.defaultdict(dict)
    for ((session, tick, lane, _), stage), (_, _, prepared) in events.items():
        if lane == "state" and stage == "offer" and first <= tick < last:
            require(session not in samples[tick], "duplicate per-session state")
            samples[tick][session] = prepared
    before, after = 0, 0
    for tick in range(first, last):
        row = samples[tick]
        require(set(row) == sessions and len(set(row.values())) == 1, "inconsistent state preparation")
        prepared = next(iter(row.values()))
        require(frames[tick][2] <= prepared <= frames[tick+1][0], "state outside capture to poll interval")
        before += prepared-frames[tick][2]
        after += frames[tick+1][0]-prepared
    return dict(capture_to_prepare_us=before, prepare_to_next_poll_us=after)


def released(releases, at, edge):
    # A rename can release multiple steps. Ties are ambiguous on the shared wall clock.
    i = (bisect_left(releases, at, key=lambda x: x[2]) if edge == "lower" else
         bisect_right(releases, at, key=lambda x: x[1]))
    return releases[i-1][0] if i else 100


def capture_lead(releases, tick, at):
    lo, hi = released(releases, at, "lower"), released(releases, at, "upper")
    require(hi >= tick, "capture before release")
    return [max(0, lo-tick), hi-tick]


def release_lead(releases, final_tick, pause, window, frames, suspended=False):
    """Bound the inclusive released tick at each history capture and at B's resume."""
    require(releases and releases[-1][0] == final_tick, "truncated operator clock")
    tick, end = 100, 0
    for value, before, after in releases:
        require(tick < value and end <= before <= after, "reversed operator release")
        tick, end = value, after

    first, last = window["first"], window["last"]
    start, stop = pause["resume_us"], pause["resumed_us"]
    stamps = [frames[t][2] for t in range(first, last+1)]
    require(stamps[0] < start <= stop < stamps[-1] and all(x < y for x, y in zip(stamps, stamps[1:])),
            "capture clock does not bracket resume")
    counts = [released(releases, start, "lower"), released(releases, stop, "upper")]
    previous = [first+bisect_left(stamps, start)-1, first+bisect_right(stamps, stop)-1]
    backlog = [max(0, counts[0]-previous[1]), counts[1]-previous[0]]
    split = {}
    if suspended:
        before, stopped = pause["before_us"], pause["stopped_us"]
        require(stamps[0] < before <= stopped < start, "stop outside capture window")
        # Bracket the signal with the guard request and confirmed stop. Clock
        # reads in the receipt occur after their respective wall timestamps.
        prior = [released(releases, before, "lower"), released(releases, stopped, "upper")]
        frozen = [first+bisect_left(stamps, stopped)-1, first+bisect_right(stamps, start)-1]
        require(bisect_right(stamps, stopped) == bisect_left(stamps, start), "capture during stop")
        require(frozen[0] <= prior[1], "capture ahead of stop release")
        split["suspension"] = dict(
            last_capture=frozen, stop_release=prior, resume_release=counts,
            pre_stop_lead=[max(0, prior[0]-frozen[1]), prior[1]-frozen[0]],
            released_during_stop=[max(0, counts[0]-prior[1]), counts[1]-prior[0]])
    leads = [capture_lead(releases, t, at) for t, at in enumerate(stamps, first)]

    def drain(edge):
        # A capture at the current release closes the backlog at that instant only.
        if backlog[edge] == 0:
            return dict(elapsed_us=0)
        boundary = (start, stop)[edge]
        for t, (at, lead) in enumerate(zip(stamps, leads, strict=True), first):
            if (at >= boundary if edge == 0 else at > boundary) and lead[edge] == 0:
                return dict(tick=t, elapsed_us=max(0, at-(stop, start)[edge]))
        return None

    return dict(first=first, last=last, resume_lead=backlog, capture_lead=leads,
                earliest_drain=drain(0), confirmed_drain=drain(1), **split)


def startup_costs(releases, first, joins, samples):
    """Keep whole B updates on each side of the gateway join stamps."""
    require(list(samples) == list(range(101, first+1)), "incomplete startup trace")
    require(len(joins) == 6 and all(a < b for a, b in zip(joins, joins[1:])), "unordered gateway joins")
    boundaries = [joins[0], joins[3], joins[-1]]
    groups = {name: dict(count=0, update_ns=0, sync_us=0)
              for name in ("before", "a_only", "b_joining", "all", "crossing")}
    runs = []
    previous = 0
    for tick, (begin, capture, end, update, sync) in samples.items():
        require(previous <= begin <= capture <= end and 0 <= sync <= end-begin and update >= 0,
                "invalid startup update")
        previous = end
        lead = capture_lead(releases, tick, capture)
        if lead[0] > 0:
            if not runs or runs[-1]["last"] != tick-1:
                runs.append(dict(first=tick, joined=bisect_left(joins, capture), peak=0))
            runs[-1].update(last=tick, peak=max(runs[-1]["peak"], lead[0]))
        # The first measured capture closes the trace, before its update finishes.
        if tick == first:
            break
        index = bisect_left(boundaries, begin)
        name = ("before", "a_only", "b_joining", "all")[index] if index == bisect_right(boundaries, end) else "crossing"
        group = groups[name]
        group["count"] += 1
        group["update_ns"] += update
        group["sync_us"] += sync
    require(joins[-1] < capture, "startup ends before last join")
    return dict(first=first, first_lead=lead, groups=groups,
                sustained=[run for run in runs if run["last"]-run["first"] >= 2])


def reader_startup(path, sockets, releases, first, frames, fields):
    joins, samples, records = [], {}, {}
    epoch = datetime(1970, 1, 1, tzinfo=timezone.utc)
    for side, name in (("A", "server.log"), ("B", "target-server.log")):
        for line in (path / name).read_text().splitlines():
            if "gateway: session joined " in line:
                event = fields(line)
                label = event["who"]
                require(label.startswith(side+"-") and label in sockets and
                        sockets[label][0]["session"] == int(event["session"]), "wrong startup session")
                delta = datetime.fromisoformat(line.split()[0].replace("Z", "+00:00"))-epoch
                joins.append(dict(label=label, at_us=(delta.days*86400+delta.seconds)*1000000+delta.microseconds))
            elif side == "B" and 'osage_update_stages: stage="record"' in line:
                event = fields(line)
                tick = int(event["tick"])
                if 101 <= tick <= first:
                    stamps = [int(event[k]) for k in ("flushed_us", "synced_us", "renamed_us", "committed_us")]
                    require(tick not in records and stamps == sorted(stamps), "wrong startup record")
                    records[tick] = stamps
            elif side == "B" and "shared_tick: shared region update" in line:
                event = fields(line)
                tick = int(event["tick"])
                if 101 <= tick <= first:
                    begin, end, update = (int(event[k]) for k in ("begin_us", "end_us", "update_ns"))
                    require(tick in records and tick not in samples and tick in frames, "missing startup stage")
                    flushed, synced, renamed, committed = records[tick]
                    capture = frames[tick][2]
                    require(begin <= flushed and committed <= capture and update//1000 == int(event["update_us"]),
                            "inconsistent startup timing")
                    samples[tick] = (begin, capture, end, update, synced-flushed+committed-renamed)
    require(len(joins) == 6 and {j["label"] for j in joins} == set(sockets), "missing gateway join")
    result = startup_costs(releases, first, [j["at_us"] for j in joins], samples)
    return dict(joins=joins, **result)


def loop_intervals(samples, data, frames, before_pause, begin, end):
    """Use only whole cycles bounded by captures on the same side of the stop."""
    first, last = data["first"], data["last"]
    require(list(samples) == list(range(first, last+1)), "incomplete loop trace")
    previous = first-1
    for tick, sample in samples.items():
        release, reads = sample["released"], sample["clock_reads"]
        sleep, read, gap = (sample[k] for k in ("sleep_ns", "read_ns", "gap_ns"))
        require(max(previous, tick) <= release <= tick+data["capture_lead"][tick-first][1],
                "loop release disagrees with capture")
        require(reads > 0 and (reads == 1) == (sleep == 0) and sleep+read <= gap, "invalid gap accounting")
        require(previous < tick or reads == 1, "polled despite outstanding release")
        previous = release
        sample["other_ns"] = gap-sleep-read

    def group(left, right):
        # Gap for tick t starts at the end of update t-1.
        rows = [samples[t] for t in range(left+1, right)]
        if not rows:
            return None
        sums = {field: sum(row[field] for row in rows) for field in
                ("clock_reads", "update_ns", "gap_ns", "sleep_ns", "read_ns", "other_ns")}
        return dict(first=left+1, last=right-1, count=len(rows), sums=sums,
                    slept=sum(row["sleep_ns"] > 0 for row in rows),
                    already_released=sum(samples[t-1]["released"] >= t for t in range(left+1, right)),
                    max_gap_ns=max(row["gap_ns"] for row in rows))

    prior = max(t for t in samples if frames[t][2] < before_pause)
    return dict(samples=list(samples.values()), before=group(first, prior),
                draining=group(begin, end if end is not None else last),
                after=group(end, last) if end is not None else None)


def update_durations(path, data, frames, resume_us, before_pause=None):
    """Count only full updates inside the interval between two post-resume captures."""
    first, last = data["first"], data["last"]
    updates, samples = {}, {}
    for line in path.read_text().splitlines():
        if "osage_server::shared_tick: shared region update" not in line:
            continue
        match = re.search(r"update tick=(\d+) update_us=(\d+)", line)
        require(match, "malformed region update")
        tick, duration = map(int, match.groups())
        require(tick not in updates, "duplicate region update")
        updates[tick] = duration
        if first <= tick <= last and "gap_ns=" in line:
            fields = dict(re.findall(r"(\w+)=(\d+)", line))
            samples[tick] = {k: int(fields[k]) for k in
                             ("released", "update_ns", "gap_ns", "clock_reads", "read_ns", "sleep_ns")}
            require(samples[tick]["update_ns"]//1000 == duration, "inconsistent update duration")
    if not updates:
        return None
    ticks = list(range(first, last+1))
    require([t for t in updates if first <= t <= last] == ticks, "incomplete region updates")
    result = dict(update_us=[updates[t] for t in ticks])
    begin = next(t for t in ticks if frames[t][2] > resume_us)
    end = (data["confirmed_drain"] or {}).get("tick")
    if samples:
        if data["confirmed_drain"] is not None and end is None:
            # No backlog at resume. The first later capture bounds the normal suffix.
            end = begin
        result["loop"] = loop_intervals(samples, data, frames, before_pause, begin, end)
    if end is not None and end > begin+1:
        # The first update could include the suspension. The final one is still running at capture.
        interior = [updates[t] for t in range(begin+1, end)]
        result.update(first_full=begin+1, last_full=end-1, full_count=len(interior),
                      full_us=sum(interior), span_us=frames[end][2]-frames[begin][2])
    return result


RECORD_PARTS = ("membership", "slot", "read", "validate_copy", "create", "serialize_flush",
                "file_sync", "close_open_rename", "directory_sync", "trace_return")


def record_durations(tick, history, record):
    """Split one regional history publication at the journal observation points."""
    keys = ("membership_us", "slot_us", "read_us", "save_us", "created_us", "flushed_us",
            "synced_us", "renamed_us", "committed_us")
    require(all(k in record for k in keys), ("missing record timestamp", tick))
    bounds = [int(history["record_us"]), *(int(record[k]) for k in keys), int(history["end_us"])]
    require(bounds == sorted(bounds), ("reversed record stage", tick))
    return dict(zip(RECORD_PARTS, (b-a for a,b in zip(bounds,bounds[1:])), strict=True))


def update_phases(path, data, frames, offers, missing, fields):
    """Split each wall-clock update envelope, retaining its difference from monotonic time."""
    first, last = data["first"], data["last"]
    records = collections.defaultdict(dict)
    for line in path.read_text().splitlines():
        if "osage_update_stages:" in line:
            event = fields(line)
            name = event["stage"]
        elif "osage_input_cutoff:" in line and "before_us=" in line:
            event, name = fields(line), "inbox"
        elif "osage_server::shared_tick: shared region update" in line:
            event, name = fields(line), "update"
        else:
            continue
        tick = int(event["tick"])
        if first <= tick <= last:
            require(name not in records[tick], ("duplicate update stage", tick, name))
            records[tick][name] = event
    required = {"inbox", "update", "history", "display", "state"}
    if any("record" in row for row in records.values()):
        required.add("record")
    elif not any("begin_us" in e for row in records.values() for e in row.values()):
        return None
    prepared = collections.defaultdict(list)
    for ((_, tick, lane, _), stage), (_, _, stamp) in offers.items():
        if lane == "state" and stage == "offer":
            prepared[tick].append(stamp)
    loop = data["service"]["loop"]
    rows = []
    for tick in range(first, last+1):
        row = records[tick]
        require(set(row) == required, ("missing update stage", tick))
        update, inbox, history, display, state = (row[k] for k in ("update", "inbox", "history", "display", "state"))
        poll, cutoff, capture, _ = frames[tick]
        require((int(inbox["before_us"]), int(inbox["after_us"])) == (poll, cutoff), "wrong input poll")
        require(display["complete"] == ("false" if tick in missing else "true"), "wrong display marker")
        require(prepared[tick] == [int(state["prepared_us"])]*3, "wrong state preparation")
        stamps = [int(update["begin_us"]), int(inbox["receive_us"]), poll, cutoff,
                  int(history["begin_us"]), int(history["record_us"]), int(history["end_us"]), capture,
                  int(display["begin_us"]), int(display["assembled_us"]), int(display["end_us"]),
                  int(state["begin_us"]), int(state["prepared_us"]), int(state["end_us"]), int(update["end_us"])]
        require(stamps == sorted(stamps), ("reversed update stage", tick))
        names = ("start_to_inbox", "inbox", "empty_poll", "poll_to_history", "geometry", "record",
                 "record_to_capture", "capture_to_display", "assemble", "install", "display_to_state",
                 "prepare_state", "queue_state", "state_to_end")
        times = dict(zip(names, (b-a for a, b in zip(stamps, stamps[1:])), strict=True))
        delta = 1000*sum(times.values())-loop["samples"][tick-first]["update_ns"]
        require(delta >= -1000, ("wall envelope shorter than update", tick, delta))
        rows.append(dict(tick=tick, elapsed_us=times, envelope_delta_ns=delta))
        if "record" in row:
            rows[-1]["assembly_us"] = [int(display["begin_us"]), int(display["assembled_us"])]
            rows[-1]["record_us"] = record_durations(tick,history,row["record"])
            rows[-1]["record_span_us"] = [int(history["record_us"]),int(history["end_us"])]
            rows[-1]["update_span_us"] = [stamps[0], stamps[-1]]
            # The replacement becomes visible after file sync and before the rename returns.
            rows[-1]["publication_us"] = [int(row["record"][k]) for k in ("synced_us", "renamed_us")]
            require(sum(rows[-1]["record_us"].values()) == times["record"], ("wrong record duration", tick))

    for name in ("before", "draining", "after"):
        group = loop[name]
        if group:
            subset = rows[group["first"]-first:group["last"]-first+1]
            require(len(subset) == group["count"], "wrong update group")
            group["stages_us"] = {key: sum(r["elapsed_us"][key] for r in subset) for key in names}
            if "record" in required:
                group["record_us"] = {key: sum(r["record_us"][key] for r in subset) for key in RECORD_PARTS}
            group["envelope_delta_ns"] = sum(r["envelope_delta_ns"] for r in subset)
    return rows


def previous_publication(local, peer):
    """Bound B's publication of T-1 relative to A's attempt to assemble T."""
    require(local["tick"] == peer["tick"]+1, "wrong previous peer tick")
    begin, end = local["assembly_us"]
    earliest, latest = peer["publication_us"]
    require(begin <= end and earliest <= latest, "reversed publication or assembly")
    low, high = earliest-end, latest-begin
    return dict(min_us=low, max_us=high, order="late" if low > 0 else "early" if high < 0 else "uncertain")


def pause_window(pause, window, local, peer):
    """Bracket the stop with B captures and locate A's sustained complete suffix."""
    first, last = window["first"], window["last"]
    start, end = pause["stopped_us"], pause["resume_us"]
    require(pause["before_us"] <= start < end <= pause["resumed_us"]
            and min(end-start, pause["held_us"]) >= pause["requested_ms"]*1000,
            "short or reversed pause")
    require(first+40 == pause["target_tick"] <= pause["stopped_tick"] < pause["resumed_tick"] <= last,
            "operator clock did not advance through pause")
    ticks = range(first, last+1)
    for frames in (local, peer):
        require(all(frames[t][2] < frames[t+1][2] for t in range(first, last)),
                "nonmonotone capture")
    require(peer[first][2] < start and peer[last][2] > end
            and not any(start < peer[t][2] < end for t in ticks), "unconfirmed B capture gap")
    previous = max(t for t in ticks if peer[t][2] <= start)
    active = [t for t in ticks if start < local[t][2] < end]
    require(active, "no A capture during B pause")
    missing = window["incomplete"]
    for side in "AB":
        require(missing[side+"-player"] == missing[side+"-new"] == missing[side+"-old"],
                "readers disagree on display availability")
    gaps = missing["A-player"]
    require(gaps and gaps[0] > first and set(gaps).intersection(active),
            "no measured display interruption during pause")
    restored = max(gaps+missing["B-player"])+1
    require(restored <= last and peer[restored][2] >= end, "no sustained recovery")
    return dict(requested_ms=pause["requested_ms"], previous_b=previous, first_absent=gaps[0], incomplete_a=len(gaps),
                incomplete_b=len(missing["B-player"]), active_ticks=active, complete_tick=restored,
                b_capture_gap_us=peer[previous+1][2]-peer[previous][2])


def pose_recovery(report, window, pause, details, sockets, actions):
    """Check that the original peer returns, separately from complete scene markers."""
    restored, last = report["complete_tick"], window["last"]
    require(any(a["status"] == "Ok" and a["view_tick"] < report["first_absent"] for a in actions)
            and any(a["status"] == "Ok" and a["view_tick"] >= restored for a in actions),
            "missing accepted action across pause")
    require(len({(a["actor"], a["epoch"], a["principal"], a["session"]) for a in actions}) == 1,
            "changed action identity")
    recovery = {}
    for label, poses in details.items():
        require(any(window["first"] <= t < report["first_absent"] for t in poses), "missing initial mirror")
        rows = sockets[label]
        markers = [r for r in rows if r["kind"] == "display" and not r["has_pose"] and r["tick"] == restored]
        require(len(markers) == 1 and markers[0]["complete"], "missing recovery marker")
        later = [t for t in poses if restored <= t <= last]
        require(later, "missing mirror after pause")
        tick = min(later, key=lambda t: poses[t]["applied_us"])
        applied = poses[tick]["applied_us"]
        require(applied >= pause["resume_us"], "pose predates resume")
        recovery[label] = dict(update_tick=tick, marker_us=markers[0]["applied_us"],
                               resume_to_update_us=[applied-pause[k] for k in ("resumed_us", "resume_us")])
    report["readers"] = recovery
    return report


def walk_delivery(rows):
    """Distinguish steps the reader never offered from sent steps still awaiting acknowledgement."""
    end = rows[-1]
    require(end["kind"] == "end", "missing final walk state")
    offered = 0
    for row in rows:
        if "sent_steps" in row:
            actor, first, last = row["sent_steps"]
            require(actor == end["actor"] and 1 <= first <= offered+1 and first <= last <= 192,
                    "invalid walk offer")
            offered = max(offered, last)
    require(0 <= end["ack"] <= offered, "acknowledgement beyond walk offers")
    return dict(offered=offered, acknowledged=end["ack"], unsent=192-offered, pending=offered-end["ack"])


def walk_cadence(rows, offers, *, defer_tail=False, delay=0, extension=0):
    """Replay SDK receipt order with one shared display/State offer clock."""
    first, actor = rows[0]["first"], rows[-1]["actor"]
    display = last = -3
    ack = through = 0
    planned, samples = [], {}
    unsupported = None
    for row in rows:
        kind = row["kind"]
        if kind not in ("display", "state"):
            continue
        offset = row["tick"]-first
        if offset < 0:
            continue
        if kind == "display":
            display = max(display, offset)
        else:
            applied = dict(row["acks"]).get(actor)
            if applied is None:
                continue
            previous, ack = ack, max(ack, applied)
            if ack > through and unsupported is None:
                unsupported = dict(offset=offset, ack=ack, through=through)
            if 40 <= offset < 120 and display >= 0 and applied < 192:
                samples[offset] = (applied, offset-display)
            if ack == previous or (not extension and (offset < 40 or offset <= display)):
                continue
        if offset < delay or offset >= 120 or ack >= 192:
            continue
        ordinary = offset >= last+3 and (kind == "display" or (offset >= 40 and offset > display))
        if not ordinary and not (extension and kind == "state" and planned and
                                 min(ack+24, 192) >= through+extension and len(planned)+(119-last)//3 < 40):
            continue
        # No later slot fits after offset 117. Wait only if the previous
        # prefix already covers 168 and two steps per tick could reach it.
        if defer_tail and 117 <= offset < 119 and 168-2*(119-offset) <= ack < 168 <= through:
            continue
        base = row["walk_scan"][1] if "walk_scan" in row else row.get("walk_repeat", {}).get("base", ack)
        if ordinary:
            last = offset
        through = min(base+24, 192)
        planned.append(dict(offset=offset, source=kind, ack=base, through=through, applied_us=row["applied_us"]))
        if not ordinary:
            planned[-1]["extension"] = extension

    # Identify plateaus by server tick, keeping the display seen at each receipt.
    # A missing State cannot establish that the walker stood still.
    stalls = []
    for tick, (step, lead) in sorted(samples.items()):
        if tick-1 not in samples or samples[tick-1][0] != step:
            continue
        if not stalls or stalls[-1]["end"] != tick-1:
            actual, replay = (next((o for o in series if o["through"] > step), None)
                              for series in (offers, planned))
            gain = replay and actual and actual["applied_us"]-replay["applied_us"]
            stalls.append(dict(start=tick-1, step=step, max_lead=samples[tick-1][1],
                               earlier_us=gain, replay_offset=replay and replay["offset"]))
        stalls[-1].update(end=tick, max_lead=max(lead, stalls[-1]["max_lead"]))
    return dict(offers=planned, stalls=stalls, unsupported=unsupported, through=through,
                repeated_steps=sum(o["through"]-o["ack"] for o in planned)-through if not unsupported else None)


def walk_scan(rows):
    """Check each bounded read against the following ordered SDK receipts."""
    actor = rows[-1]["actor"]
    newest = -1
    ack = through = published = end = 0
    scans = []
    for i, row in enumerate(rows):
        if row["kind"] == "state" and actor in dict(row["acks"]):
            newest = max(newest, row["tick"])
            ack = max(ack, dict(row["acks"])[actor])
        display = "sent_steps" in row and row["kind"] == "display"
        require(("walk_scan" in row) == display, "wrong scan trigger")
        if "sent_steps" not in row:
            continue
        stamp, count = row["walk_ready"]
        start, finish = row["walk_send_us"]
        require(type(count) is int and 0 <= count <= 1024 and published <= i+count
                and end <= row["applied_us"] <= stamp <= start <= finish, "invalid scan snapshot")
        published, end = i+count, finish
        base = ack
        consumed = 0
        if display:
            if through and ack+24 < 192 and newest < row["tick"] and count <= 4:
                for other in rows[i+1:i+1+count]:
                    state = other["kind"] == "state"
                    times = other["sdk_datagram_us" if state else "sdk_stream_us"]
                    require(len(times) == (3 if state else 5) and times == sorted(times)
                            and stamp <= times[-1] <= other["read_us"] <= start <= finish <= other["applied_us"],
                            "scan outside send interval")
                    consumed += 1
                    if other["kind"] == "display" and other["tick"] >= row["tick"]+3:
                        break
                    if state and other["tick"] >= row["tick"] and actor in dict(other["acks"]):
                        if other["tick"] == row["tick"]:
                            base = max(base, dict(other["acks"])[actor])
                        break
            require(row["walk_scan"] == [consumed, base] and base <= through, "wrong scanned acknowledgement")
            scans.append(dict(count=count, consumed=consumed, advanced=base-ack, elapsed_us=start-stamp))
        through = row["sent_steps"][-1]
    return scans


def walk_retries(rows):
    """Check release order against the original reader rows and actual SDK intervals."""
    actor, last = rows[-1]["actor"], rows[0]["last"]
    ack = through = previous = end = 0
    displays = []
    pending = None
    for i, row in enumerate(rows):
        if row["kind"] == "state":
            ack = max(ack, dict(row["acks"]).get(actor, 0))
        if "sent_steps" not in row:
            require("walk_repeat" not in row, "repeat outside slot")
            continue
        stamp = row["walk_ready"][0]
        start, finish = row["walk_send_us"]
        require(row["applied_us"] <= stamp <= start <= finish and end <= stamp, "overlapping walk retries")
        if pending is not None:
            pending["next_send_us"] = start-end
            pending = None
        expiry = min(stamp+8000, previous+33333)
        display = row["kind"] == "display"
        eligible = display and ack+24 == through < 192 and stamp < expiry
        require(("walk_repeat" in row) == eligible, "wrong retry eligibility")
        if display:
            displays.append(dict(advanced=0, reason="immediate"))
        if eligible:
            retry = row["walk_repeat"]
            count, release = retry["count"], retry["release"]
            require(type(count) is int and count >= 1 and i+count < len(rows)
                    and expiry == retry["expiry"] and stamp <= release <= start, "invalid repeat interval")
            def advances(r):
                return r["kind"] == "state" and r["tick"] <= last and dict(r["acks"]).get(actor, 0) > ack
            for other in rows[i+1:i+count]:
                require("sent_steps" not in other and not advances(other)
                        and other["applied_us"] <= release, "missed retry trigger")
            trigger = rows[i+count]
            base = ack
            if release >= expiry:
                reason = "timeout"
            elif "sent_steps" in trigger and trigger["applied_us"] <= release:
                reason = "next slot"
            elif advances(trigger) and trigger["walk_ack_us"] <= release:
                reason = "advanced"
                base = dict(trigger["acks"])[actor]
            elif trigger["kind"] == "end":
                reason = "end"
            else:
                raise ValueError("unexplained retry release")
            require(retry["reason"] == reason and retry["base"] == base <= through, "wrong retry release")
            pending = displays[-1]
            pending.update(reason=reason, advanced=base-ack, held_us=release-stamp,
                           overshoot_us=max(0, release-expiry), dispatch_us=start-release)
        previous, end, through = start, finish, row["sent_steps"][-1]
    return displays


def selector_walk(rows, delay, timers):
    """Rebuild dispatches using observed actor prefixes and timer releases in receipt order."""
    planner = runpy.run_path(str(Path(__file__).with_name("walk-offer-replay.py")))
    sent = [r for r in rows if "sent_steps" in r]
    require(sent and sent[0]["kind"] == "display" and len(sent) <= 40, "invalid selector start or budget")
    first = rows[0]["first"]
    offsets = (5000, 20000)[:timers]
    elapsed = previous = 0
    planned = []
    for option in planner["candidate_stream"](rows, delay, include_stalls=True):
        if len(planned) < 40 and planner["timer_trigger"](planned, option, policy="stall"):
            planned.append(option)
    require(len(planned) == len(sent), "missing or extra selector offer")
    for n, (row, offer) in enumerate(zip(sent, planned, strict=True), 1):
        audit = row.get("walk_selector", {})
        trigger = offer["source"]
        require(row["kind"] == ("state" if trigger == "stalled" else trigger)
                and row["tick"] == first+offer["offset"] and row["applied_us"] == offer["at"]
                and row["sent_steps"] == [rows[-1]["actor"], offer["ack"]+1, offer["through"]]
                and audit.get("number") == n and audit.get("trigger") == trigger
                and audit.get("offset") == offer["offset"], "wrong selector dispatch")
        clock = audit.get("elapsed_us")
        require(type(clock) is int and clock >= elapsed and (n != 1 or clock == 0), "invalid selector clock")
        elapsed = clock
        start, end = row["walk_send_us"]
        require(previous <= row["applied_us"] <= start <= end and type(row["walk_stream"]) is bool,
                "invalid selector send interval")
        previous = end
        if trigger == "timer":
            require(offsets and audit.get("due_us") == offsets[0] <= clock and row["tick"] == sent[0]["tick"],
                    "invalid selector timer")
            offsets = tuple(d for d in offsets if d > clock)
        else:
            require(audit.get("due_us") is None, "timer on ordinary selector send")
    require(all(("sent_steps" in r) == ("walk_selector" in r) and
                (r["kind"] != "timer" or "sent_steps" in r) for r in rows), "unmatched selector record")
    return [dict(offset=o["offset"], source="state" if o["source"] == "stalled" else o["source"],
                 ack=o["ack"], through=o["through"], applied_us=o["at"]) for o in planned]


def walk_window(rows, starts, refill=None, cadence=False, defer_tail=False, delay=0, scan=False, repeat=False,
                selector_timers=0, extension=0):
    """Bound the final batch using the State ticks received before the last offer."""
    require(type(selector_timers) is int and selector_timers in (0, 1, 2), "invalid selector timer count")
    require(type(extension) is int and extension in (0, 10, 12) and
            (not extension or (cadence and not any((refill, defer_tail, scan, repeat, selector_timers)))),
            "invalid State extension")
    require(all("walk_extension" not in row or (extension and row["kind"] == "state" and
                "sent_steps" in row and row["walk_extension"] == extension) for row in rows), "unexpected extension")
    if selector_timers:
        require(cadence and not any((refill, defer_tail, scan, repeat)), "mixed selector trial")
    else:
        require(all("walk_selector" not in row and row["kind"] != "timer" for row in rows), "unexpected selector")
    require(not defer_tail or cadence, "tail requires shared cadence")
    require(type(delay) is int and 0 <= delay < 40 and (cadence or not delay), "invalid walk delay")
    actor, first = rows[-1]["actor"], rows[0]["first"]
    require(rows[0]["last"] == first+119, "wrong walk window")
    require((cadence and not defer_tail) if scan else all("walk_scan" not in r for r in rows), "wrong scan mode")
    require((cadence and not scan and not defer_tail) if repeat else all("walk_repeat" not in r for r in rows),
            "wrong retry mode")
    retries = walk_retries(rows) if repeat else None
    scans = walk_scan(rows) if scan else None
    ack = 0
    offers, states = [], []
    extra = None
    for row in rows:
        previous = ack
        if row["kind"] == "state":
            for entity, applied in row["acks"]:
                if entity != actor or row["tick"] < first:
                    continue
                require(starts[row["tick"]] == row["prepared_us"] <= row["read_us"] <= row["applied_us"],
                        "wrong walk state clock")
                ack = max(ack, applied)
                states.append(dict(offset=row["tick"]-first, applied=applied, prepared_us=row["prepared_us"],
                                   read_us=row["read_us"], applied_us=row["applied_us"]))
            eligible = (refill and extra is None and first+40 <= row["tick"] <= first+119
                        and previous < ack <= 168 and offers and 0 <= offers[-1]["through"]-ack <= refill)
            require(cadence or ("sent_steps" in row) == bool(eligible), "wrong recovery refill")
            if eligible:
                extra = dict(offset=row["tick"]-first, ack=ack, repeated=offers[-1]["through"]-ack)
        if "sent_steps" in row:
            base = row["walk_scan"][1] if scan and row["kind"] == "display" else row.get("walk_repeat", {}).get("base", ack)
            require(row["sent_steps"] == [actor, base+1, min(base+24, 192)], "wrong acknowledged walk prefix")
            offers.append(dict(offset=row["tick"]-first, ack=base, through=row["sent_steps"][2],
                               applied_us=row["applied_us"], states=len(states)))
    require(offers and ack == rows[-1]["ack"], "inconsistent walk acknowledgement")
    ordinary = walk_cadence(rows, offers, delay=delay, extension=extension)
    replay = ordinary
    missed_tail = False
    if selector_timers:
        planned = selector_walk(rows, delay, selector_timers)
        replay = dict(offers=planned, stalls=ordinary["stalls"], unsupported=None, through=planned[-1]["through"],
                      repeated_steps=sum(o["through"]-o["ack"] for o in planned)-planned[-1]["through"],
                      selector_timers=selector_timers)
    elif cadence:
        tail = ordinary if extension else walk_cadence(rows, offers, defer_tail=True, delay=delay)
        if defer_tail:
            replay = tail
        actual = [dict(offset=o["offset"], source=r["kind"], ack=o["ack"], through=o["through"],
                       applied_us=o["applied_us"])
                  for o, r in zip(offers, (r for r in rows if "sent_steps" in r), strict=True)]
        for item, row in zip(actual, (r for r in rows if "sent_steps" in r), strict=True):
            if "walk_extension" in row:
                item["extension"] = row["walk_extension"]
        require(not replay["unsupported"] and len(actual) <= 40 and actual == replay["offers"],
                "wrong shared walk cadence")
        before, after = ordinary["offers"], tail["offers"]
        changed = before != after
        if changed:
            require(after[:len(before)-1] == before[:-1] and len(after) <= len(before),
                    "deferred walk changed an earlier slot")
        missed_tail = defer_tail and len(after) < len(before)
        replay["deferred_tail"] = dict(enabled=defer_tail, changed=changed, through=tail["through"],
                                       unsupported=tail["unsupported"], original=before[-1] if changed else None,
                                       replacement=after[-1] if changed and len(after) == len(before) else None)
    final = offers[-1]
    repeated = sum(o["through"]-o["ack"] for o in offers)-final["through"]
    require(selector_timers or final["through"] == 192 or final["offset"]+3 >= 120 or missed_tail, "missing final walk offer")
    ordered = sorted(states, key=lambda s: s["offset"])
    for a, b in zip(ordered, ordered[1:]):
        require(a["offset"] < b["offset"] and 0 <= b["applied"]-a["applied"] <= 2*(b["offset"]-a["offset"]),
                "impossible fixed walk progression")
    available = states[:final["states"]]
    require(available, "no state before last walk offer")
    limit = max(s["offset"] for s in available)
    # This is conditional on the observed delivery order. A newer State could
    # precede an older display marker on a different run.
    prefix = sorted(available, key=lambda s: s["offset"])
    missed = next((s for s in prefix if s["applied"] + 2*(limit-s["offset"]) < 168), None)
    if missed:
        # The display application precedes the send call. A positive delta
        # proves that no batch covering the next step could yet have arrived.
        next_offer = next((o for o in offers if o["through"] > missed["applied"]), None)
        missed = dict(missed, max_ack=missed["applied"] + 2*(limit-missed["offset"]),
                      refill_offset=next_offer["offset"] if next_offer else None,
                      refill_after_prepare_us=next_offer["applied_us"]-missed["prepared_us"] if next_offer else None)
    threshold = next((s for s in states if s["applied"] >= 168), None)
    return dict(first=first, retries=retries, scans=scans, offers=offers, states=states, last_available=limit, first_short=missed,
                refill=extra, repeated_steps=repeated, cadence=replay,
                threshold=threshold, threshold_after_offer_us=(
                    threshold["applied_us"]-final["applied_us"] if threshold else None))


def summarize(path):
    cell = json.loads((path / "cell.json").read_bytes())
    require(cell["complete"], "SDK trial incomplete")
    profile = {}
    for after in (q for q in cell["after"] if q["kind"] == "netem"):
        handle = after["handle"]
        before = next(q for q in cell["before"] if q["handle"] == handle)
        options = after["options"]
        require(
            options["seed"] == cell.get("netem_seed", 42)
            and options["delay"]["delay"] == 0.04
            and options["delay"]["jitter"] == 0.01,
            "unexpected S5 delay",
        )
        require(
            options.get("loss-random", {}).get("loss", 0) == (0.02 if handle == "40:" else 0),
            "unexpected S5 loss",
        )
        profile[handle] = {key: after[key] - before[key] for key in ("packets", "drops", "bytes")}
    transport_handle = "40:" if cell["transport"] == "webtransport" else "30:"
    require(profile[transport_handle]["packets"] > 0, "no traffic on expected qdisc")
    sockets = {f.stem: [json.loads(line) for line in f.open()] for f in path.glob("*.jsonl")}
    require(len(sockets) == 6, "six connections required")
    servers = {
        region: read_server(path / name) for region, name in [("A", "server.log"), ("B", "target-server.log")]
    }
    actors = {k[0]: v[-1]["actor"] for k, v in sockets.items() if k.endswith("player")}
    require(len(set(actors.values())) == 2, "two distinct SDK actors required")
    target = actors["B"]
    delayed = cell.get("reader_args") == ["delay"]
    require(not delayed or cell.get("action_cutoffs"), "delayed dispatch needs cutoff traces")
    if cell.get("action_cutoffs"):
        require(cell.get("action_clocks") and __debug__, "action clocks require Python assertions")
        clock = runpy.run_path(str(Path(__file__).with_name("check-tag-action-clock.py")))
        server = path / "server.log"
        local, peer = [clock["linked_polls"](p) for p in (server, path / "target-server.log")]
        if delayed or cell.get("pause_b_ms"):
            display_window = linked_display_window(sockets, local, peer)
            display_window["drift"] = capture_drift(display_window["first"], display_window["last"], local, peer)
            for side, frames in (("A", local), ("B", peer)):
                sessions = {rows[0]["session"] for name, rows in sockets.items() if name.startswith(side+"-")}
                require(len(sessions) == 3, "missing region reader")
                display_window["drift"][side+"_state"] = preparation_spans(
                    display_window["first"], display_window["last"], frames, servers[side], sessions)
            (path / "display-window.json").write_text(json.dumps(display_window, indent=2) + "\n")
    if cell.get("pause_b_ms"):
        require(cell.get("action_cutoffs") and not delayed, "missing pause clocks")
        pause = json.loads((path / "pause.json").read_bytes())
        require(pause["requested_ms"] == cell["pause_b_ms"], "pause duration mismatch")
        if cell.get("release_clock"):
            releases = json.loads((path / "releases.json").read_bytes())
            final_tick = int((path / "score.clock").read_text())
            lag = {side: release_lead(releases, final_tick, pause, display_window, frames, suspended=side == "B")
                   for side, frames in (("A", local), ("B", peer))}
            require(all(low <= interval[1] for low, interval in zip(
                display_window["drift"]["minimum_b_lead"], lag["B"]["capture_lead"][1:], strict=True)),
                "operator release contradicts earlier A poll")
            for side, log, frames in (("A", server, local), ("B", path / "target-server.log", peer)):
                lag[side]["service"] = update_durations(log, lag[side], frames, pause["resumed_us"], pause["before_us"])
            require((lag["A"]["service"] is None) == (lag["B"]["service"] is None),
                    "mixed update tracing")
            require(("loop" in (lag["A"]["service"] or {})) == ("loop" in (lag["B"]["service"] or {})),
                    "mixed loop tracing")
            for side, log, frames in (("A", server, local), ("B", path / "target-server.log", peer)):
                lag[side]["phases"] = update_phases(log, lag[side], frames, servers[side],
                    display_window["incomplete"][side+"-player"], clock["fields"])
            require((lag["A"]["phases"] is None) == (lag["B"]["phases"] is None), "mixed stage tracing")
            if lag["A"]["phases"]:
                require(len({"record_us" in lag[s]["phases"][0] for s in "AB"}) == 1, "mixed record tracing")
                if "record_us" in lag["A"]["phases"][0]:
                    lag["B"]["startup"] = reader_startup(path, sockets, releases, display_window["first"],
                                                         peer, clock["fields"])
                    for a, b in zip(lag["A"]["phases"][1:], lag["B"]["phases"][:-1], strict=True):
                        a["previous_b"] = previous_publication(a, b)
            (path / "clock-lead.json").write_text(json.dumps(lag, indent=2) + "\n")
        reader = sockets["B-player"]
        starts = {t: v[2] for ((sid, t, lane, _), stage), v in servers["B"].items()
                  if sid == reader[0]["session"] and lane == "state" and stage == "offer"}
        modes = {(): None, ("refill",): 12, ("refill18",): 18, ("cadence",): None, ("gateway",): None,
                 ("gateway", "cadence"): None}
        mode = tuple(cell.get("reader_args", []))
        require(mode in modes, "unknown pause reader")
        walk = walk_window(reader, starts, modes[mode], cadence="cadence" in mode,
                           defer_tail=cell.get("defer_tail", False), delay=cell.get("walk_delay", 0), scan=cell.get("walk_scan", False),
                           repeat=cell.get("walk_repeat", False), selector_timers=cell.get("selector_timers", 0),
                           extension=cell.get("walk_extension", 0))
        (path / "walk-window.json").write_text(json.dumps(walk, indent=2) + "\n")
    shots = [v for v in sockets["A-player"] if v["kind"] == "result"]
    if cell.get("action_cutoffs"):
        actions = sorted(clock["reduce"](server, server, path / "score.json"), key=lambda r: r["request"])
        triggers = []
        if cell.get("pause_b_ms") and any("action_send_us" in v for v in sockets["A-player"]):
            triggers = [v for v in sockets["A-player"] if "shot" in v]
            require(all(("shot" in v) == ("action_send_us" in v) for v in sockets["A-player"])
                    and len(actions) == len(triggers) == len(shots), "incomplete immediate sends")
            for action, trigger, reply in zip(actions, triggers, shots, strict=True):
                action["immediate"] = immediate_times(action, trigger, reply, local)
        if cell.get("action_stream"):
            events = [clock["fields"](line) for line in server.read_text().splitlines()
                      if "osage_action_stream:" in line]
            stream_times(actions, events, sockets["A-player"][0]["session"], actors["A"])
            if cell.get("sdk_send"):
                for action, trigger in zip(actions, triggers, strict=True):
                    sdk_write_times(action["immediate"], trigger.get("sdk_write_us"))
        if any("regional_checks" in r for r in actions):
            require(all("regional_checks" in r for r in actions), "mixed regional checks")
            (path / "regional-checks.json").write_text(json.dumps(actions, indent=2) + "\n")
    if cell.get("pause_b_ms"):
        recovery = pause_window(pause, display_window, local, peer)
        if cell.get("release_clock"):
            recovery["lag"] = {side: {k: v for k, v in data.items() if k not in ("capture_lead", "service", "phases")}
                               for side, data in lag.items()}
            for side, data in lag.items():
                loop = (data["service"] or {}).get("loop")
                if loop:
                    recovery["lag"][side]["stage_timing"] = data["phases"] is not None
                    if data["phases"] and "record_us" in data["phases"][0]:
                        recovery["lag"][side]["record_timing"] = True
                    recovery["lag"][side]["loop"] = {k: v for k, v in loop.items() if k != "samples"}
    expected_score = sum(1 for v in shots if v.get("outcome", [0])[0] == 1)
    require(len(shots) == 4 and expected_score > 0, "no complete sporting series")
    # Retain rejected requests along with the accepted durable results.
    for index, v in enumerate(shots, 1):
        require(v["request"] == index, "wrong action request")
        if v.get("outcome", [0])[0] == 1:
            require(v["outcome"][1] == target, "wrong target")
    metrics = {}
    details = {}
    for label, rows in sorted(sockets.items()):
        welcome, end = rows[0], rows[-1]
        require(end["kind"] == "end" and welcome["kind"] == "welcome", "missing endpoints")
        region = label[0]
        sid = welcome["session"]
        mirror = actors["B" if region == "A" else "A"]
        events = servers[region]
        first, last = welcome["first"], welcome["last"]
        ticks = range(first, last + 1)
        projected = bool(welcome["source"])
        require(projected == (label.endswith("new") or label == "B-player"), "negotiation mismatch")
        require(
            dict((entity, n) for entity, n, _ in end["scores"]).get(target) == expected_score,
            "public score mismatch",
        )
        if welcome["player"] and end["ack"] != 192:
            delivery = walk_delivery(rows)
            require(not delivery["unsent"], "incomplete walk input")
            require(not delivery["pending"], "lost final walk acknowledgement")
        require((end["datagrams"] > 0) == (cell["transport"] == "webtransport"), "unexpected transport")
        starts = {
            tick: v[2]
            for ((session, tick, lane, _), stage), v in events.items()
            if session == sid and stage == "offer" and lane == "state"
        }
        keys = sorted(starts)
        require(
            all(t in starts for t in ticks) and all(starts[t] < starts[u] for t, u in zip(keys, keys[1:])),
            "state preparation timestamps",
        )
        poses = {}
        counts = collections.Counter()
        byte_counts = collections.Counter()
        for row in rows[1:-1]:
            kind = row["kind"]
            if kind == "timer":
                require(label == "B-player" and cell.get("selector_timers"), "unexpected walk timer")
                continue
            tick = row.get("tick")
            if tick is None:
                continue
            if tick in ticks:
                counts[kind] += 1
                byte_counts[kind] += row["bytes"]
            if kind == "state":
                sources = [(entity, xyz, "state", 0) for entity, xyz in row["poses"] if entity == mirror]
            elif row["kind"] == "display" and row["marked"]:
                require(
                    projected and row["id"] == mirror and row["complete"] and row["has_pose"],
                    "unauthorized projected change",
                )
                sources = [(row["id"], row["xyz"], "display", row["id"])] if row["transform_applied"] else []
            else:
                continue
            for _, xyz, lane, eid in sources:
                if tick not in starts:
                    continue
                if tick in poses:
                    raise ValueError(("duplicate generic pose", label, tick))
                key = (sid, tick, lane, eid)
                low, high, _ = events[key, "offer"]
                pop = events[key, "pop"][0]
                read = row["read_us"]
                applied = row["applied_us"]
                prepared = starts[tick]
                require(
                    prepared <= low <= high and low <= pop <= read <= applied,
                    ("broken timeline", label, tick),
                )
                poses[tick] = dict(
                    xyz=xyz,
                    via=lane,
                    applied_us=applied,
                    fresh_ms=(applied - prepared) / 1000,
                    queue_lo_ms=max(0, pop - high) / 1000,
                    queue_hi_ms=(pop - low) / 1000,
                    pop_to_read_ms=(read - pop) / 1000,
                )
        window = {t: p for t, p in poses.items() if t in ticks}
        require(len(window) > 0, "no measured poses")
        temporal = sorted((p["applied_us"], t) for t, p in poses.items())
        times = [v[0] for v in temporal]
        monotone = []
        latest = -1
        for _, t in temporal:
            latest = max(latest, t)
            monotone.append(latest)
        ages = []
        for t in ticks:
            probe = starts[t] + 100_000
            pos = bisect_right(times, probe) - 1
            if pos >= 0:
                ages.append((probe - starts[monotone[pos]]) / 1000)
        fresh_acks = []
        applied_sequence = 0
        for row in rows:
            if row.get("kind") != "state" or row["tick"] not in ticks:
                continue
            for entity, seq in row["acks"]:
                if entity == end["actor"] and seq > applied_sequence:
                    fresh_acks.append((row["applied_us"] - starts[row["tick"]]) / 1000)
                    applied_sequence = seq
        revisions = {}
        for row in rows:
            if row.get("kind") == "score" and row["id"] == target and row["points"] > 0:
                if row["revision"] in revisions:
                    require(revisions[row["revision"]][1] == row["points"], "divergent score")
                else:
                    revisions[row["revision"]] = [row["applied_us"], row["points"]]
        receipts = {v["outcome"][2]: v["outcome"][3] for v in shots if v.get("outcome", [0])[0] == 1}
        require(set(receipts) == set(revisions), "missing or invented intermediate score")
        commit_tick_to_read = [
            (revisions[rev][0] - starts[commit]) / 1000 for rev, commit in receipts.items()
        ]
        complete = [
            v["tick"]
            for v in rows
            if v["kind"] == "display" and v["tick"] in ticks and not v["has_pose"] and v["complete"]
        ]
        metrics[label] = dict(
            session=sid,
            projected=projected,
            actor=end["actor"],
            mirror=mirror,
            first_tick=first,
            last_tick=last,
            sdk_pose_count=len(window),
            missing_ticks=[t for t in ticks if t not in window],
            complete_markers=len(complete),
            state_bytes=byte_counts["state"],
            display_bytes=byte_counts["display"],
            packets=dict(counts),
            scores=end["scores"],
            score_revisions=revisions,
            score_from_commit_tick_prepare_ms=stats(commit_tick_to_read),
            last_ack=end["ack"],
            advancing_own_ack_age_ms=stats(fresh_acks),
            datagrams_session=end["datagrams"],
            pose_age_at_apply_ms=stats([p["fresh_ms"] for p in window.values()]),
            age_at_periodic_probe_ms=stats(ages),
            queue_lower_ms=stats([p["queue_lo_ms"] for p in window.values()]),
            queue_upper_ms=stats([p["queue_hi_ms"] for p in window.values()]),
            pop_to_sdk_ms=stats([p["pop_to_read_ms"] for p in window.values()]),
        )
        details[label] = window
    pairs = {}
    for r in "AB":
        plain = details[r + "-old"]
        projected = details[r + "-new"]
        overlap = sorted(plain.keys() & projected.keys())
        for t in overlap:
            require(plain[t]["xyz"] == projected[t]["xyz"], ("different corresponding positions", r, t))
        pairs[r] = dict(
            matched=len(overlap),
            projected_only=len(projected.keys() - plain.keys()),
            legacy_only=len(plain.keys() - projected.keys()),
            projected_minus_legacy_apply_ms=stats(
                [(projected[t]["applied_us"] - plain[t]["applied_us"]) / 1000 for t in overlap]
            ),
        )
    sends = {v["shot"]: v["applied_us"] for v in sockets["A-player"] if "shot" in v}
    require(set(sends) == {v["request"] for v in shots}, "unpaired action")
    roundtrips = stats([(v["read_us"] - sends[v["request"]]) / 1000 for v in shots])
    out = dict(
        qdisc=profile,
        netem_seed=cell.get("netem_seed", 42),
        shot_view_apply_to_receipt_ms=roundtrips,
        transport=cell["transport"],
        order=cell["order"],
        sources={
            p.name: hashlib.sha256(p.read_bytes()).hexdigest()
            for p in [
                path / "server.log",
                path / "target-server.log",
                path / "cell.json",
                *sorted(path.glob("*.jsonl")),
            ]
        },
        shots=shots,
        matched_observers=pairs,
        sockets=metrics,
    )
    dispatches = dispatch_times(sockets["A-player"], cell["order"]) if delayed else {}
    if cell.get("action_cutoffs"):
        journal = path / "score.json"
        out["sources"][journal.name] = clock["sha"](journal)
        triggers = [v for v in sockets["A-player"] if "shot" in v]
        require(len(actions) == len(triggers) == len(shots), "incomplete action clocks")
        for row, trigger, reply in zip(actions, triggers, shots, strict=True):
            require(row["session"] == sockets["A-player"][0]["session"] and row["actor"] == actors["A"]
                    and row["transport"] == cell["transport"] and row["view_tick"] == trigger["tick"]
                    and row["sequence"] == row["request"] == trigger["shot"] == reply["request"]
                    and row["reason"] == reply["detail"], "action identity mismatch")
            if row["status"] == "Ok":
                durable = clock["uint_fields"](row["durable_result"])
                require(reply["status"] == 1 and reply["outcome"] == [durable.get(i, 0) for i in range(1, 5)],
                        "SDK decision mismatch")
            else:
                require(row["status"] == "Rejected" and row["reason"] == "view tick expired"
                        and reply["status"] == 2 and reply["outcome"] == [0, 0, 0, 0], "unexpected rejection")
            events = [row["capture_unix_us"], trigger["applied_us"], row["gateway_unix_us"],
                      row["region_unix_us"], row["lookup_unix_us"], row["recorded_unix_us"],
                      row["reply_queued_unix_us"], reply["read_us"]]
            require(events == sorted(events), "action clock order")
            row["linked"] = clock["linked_enqueue"](row, local, peer)
            if delayed:
                dispatch = dispatches[row["request"]]
                require(dispatch["started_us"] <= row["gateway_unix_us"]
                        and dispatch["finished_us"] <= reply["read_us"], "SDK dispatch outside action")
                dispatch["to_gateway_us"] = row["gateway_unix_us"]-dispatch["started_us"]
                dispatch.update(clock["dispatch_history"](row, local, trigger["applied_us"], dispatch["started_us"]))
                row["dispatch"] = dispatch
        out["action_timing"] = actions
        if cell.get("pause_b_ms"):
            if cell.get("release_clock"):
                for name in ("releases.json", "score.clock", "clock-lead.json"):
                    out["sources"][name] = clock["sha"](path / name)
            for name in ("pause.json", "display-window.json"):
                out["sources"][name] = clock["sha"](path / name)
            out["recovery"] = pose_recovery(recovery, display_window, pause, details, sockets, actions)
    (path / "audit.json").write_text(json.dumps(out, indent=2) + "\n")
    return out


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cell", type=Path)
    parser.add_argument(
        "--campaign", action="store_true", help="Re-audit all four cells and compare the paired observers"
    )
    args = parser.parse_args()
    if args.campaign:
        comparison = {}
        clocks = {}
        seeds = set()
        held = collections.defaultdict(list)
        recoveries = {}
        for name in ("ws-ab", "wt-ba", "wt-ab", "ws-ba"):
            d = summarize(args.cell / name)
            if "recovery" in d:
                recoveries[name] = d["recovery"]
            seeds.add(d["netem_seed"])
            require(len(seeds) == 1, "mixed network seeds")
            comparison[name] = {}
            if "action_timing" in d:
                rows = d["action_timing"]
                for row in rows:
                    if "dispatch" in row:
                        held[row["dispatch"]["delay_ms"]].append((name, row))
                checks = [p for row in rows for p in row["linked"]["polls"]]
                clocks[name] = dict(
                    seed=d["netem_seed"], actions=len(rows), expired=sum(r["reason"] == "view tick expired" for r in rows),
                    between=sum(p["between"] for p in checks),
                    overlaps=sum("overlap" in (p["enqueue_vs_A"], p["enqueue_vs_B"]) for p in checks),
                    poll_pairs=len(checks),
                    min_margin_ns=min(r["linked"]["deadline_margin_ns"] for r in rows),
                    max_send_us=max(r["gateway_sent_unix_us"]-r["gateway_unix_us"] for r in rows),
                    max_abs_poll_skew_us=max(abs(x) for p in checks for x in p["B_minus_A_us"]),
                )
            for r in "AB":
                rows = [d["sockets"][r + "-" + codec] for codec in ("old", "new")]
                comparison[name][r] = dict(
                    matched=d["matched_observers"][r],
                    readers=[
                        dict(
                            projected=v["projected"],
                            poses=v["sdk_pose_count"],
                            bytes=v["display_bytes"] + v["state_bytes"],
                            apply_ms=v["pose_age_at_apply_ms"],
                            periodic_age_ms=v["age_at_periodic_probe_ms"],
                            pre_writer_upper_ms=v["queue_upper_ms"],
                        )
                        for v in rows
                    ],
                )
        if recoveries:
            require(len(recoveries) == 4 and len({r["requested_ms"] for r in recoveries.values()}) == 1,
                    "mixed pause campaign")
            require(len({"loop" in r.get("lag", {}).get(side, {}) for r in recoveries.values()
                         for side in "AB"}) == 1, "mixed campaign loop timing")
            require(len({r.get("lag", {}).get(side, {}).get("stage_timing") for r in recoveries.values()
                         for side in "AB"}) == 1, "mixed campaign stage timing")
            require(len({r.get("lag", {}).get(side, {}).get("record_timing") for r in recoveries.values()
                         for side in "AB"}) == 1, "mixed campaign record timing")
            (args.cell / "recovery.json").write_text(json.dumps(recoveries, indent=2) + "\n")
        if held:
            require(sorted(held) == [0, 50, 80, 110] and all(
                sorted(name for name, _ in group) == sorted(comparison) for group in held.values()),
                "mixed dispatch schedules")
            schedule = []
            for delay, group in sorted(held.items()):
                for name, row in group:
                    schedule.append(dict(cell=name, request=row["request"], **row["dispatch"],
                                         age_ns=row["age_ns"], status=row["status"], reason=row["reason"],
                                         margin_ns=row["linked"]["deadline_margin_ns"],
                                         between=any(p["between"] for p in row["linked"]["polls"])))
            (args.cell / "dispatch.json").write_text(json.dumps(schedule, indent=2) + "\n")
        if clocks:
            require(len(clocks) == 4, "mixed action instrumentation")
            (args.cell / "cutoffs.json").write_text(json.dumps(clocks, indent=2) + "\n")
        (args.cell / "comparison.json").write_text(json.dumps(comparison, indent=2) + "\n")
    else:
        summarize(args.cell)
