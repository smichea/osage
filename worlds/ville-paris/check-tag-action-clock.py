#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Match new sporting decisions to ingress, history samples and the durable score on the shooter region."""
import argparse
import hashlib
import json
import re
from bisect import bisect_left, bisect_right
from collections import defaultdict
from pathlib import Path

FIELDS = re.compile(r'(\w+)=("(?:[^"\\]|\\.)*"|[^\s}]+)')
ANSI = re.compile(r"\x1b\[[0-9;]*m")


def fields(line):
    return {
        name: json.loads(value) if value.startswith('"') else value
        for name, value in FIELDS.findall(ANSI.sub("", line))
    }


def uint_fields(data, *, blobs=False):
    """Read scalar varints and optionally retain singular length-delimited fields."""
    stream = iter(data)

    def varint(first):
        value = first & 127
        byte = first
        for shift in range(7, 70, 7):
            if byte < 128:
                return value
            byte = next(stream)
            value |= (byte & 127) << shift
        assert byte < 128
        return value

    result = {}
    for first in stream:
        key = varint(first)
        tag, wire = divmod(key, 8)
        assert tag > 0
        if wire == 0:
            assert tag not in result
            result[tag] = varint(next(stream))
        else:
            assert wire == 2
            length = varint(next(stream))
            if blobs:
                if tag in result:
                    raise ValueError("duplicate length-delimited field")
                result[tag] = bytes([next(stream) for _ in range(length)])
            else:
                for _ in range(length):
                    next(stream)
    return result


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def regional_checks(row, saved):
    """Separate history resolution from the optional current target check before commit."""
    if "history_end_us" not in saved:
        assert not {"presence_end_us", "check_error"}.intersection(saved), "orphan regional checkpoint"
        return None
    start, end = row["lookup_unix_us"], row["recorded_unix_us"]
    history = int(saved["history_end_us"])
    presence = int(saved["presence_end_us"]) if "presence_end_us" in saved else None
    last = history if presence is None else presence
    assert start <= history <= last <= end, "regional checkpoint order"
    error = saved.get("check_error")
    if error is not None:
        assert error and row["status"] == "Rejected" and row["reason"] in (error, "tag cooldown")
    else:
        assert row["status"] == "Ok" or row["reason"] == "tag cooldown"
    if presence is not None:
        assert row["geometry_ticks_consulted"] == [row["view_tick"]]
        assert error in (None, "tag target has left", "view tick unavailable", "historic course geometry unavailable")
    if row["status"] == "Ok":
        assert (uint_fields(row["durable_result"]).get(1) == 1) == (presence is not None)
    if error == "view tick unavailable":
        assert bool(row["geometry_ticks_consulted"]) == (presence is not None)
    return dict(history_us=history-start, presence_us=None if presence is None else presence-history,
                commit_us=end-last, error=error,
                failed_at=None if error is None else ("history" if presence is None else "presence"))


def join_snapshots(final, snapshots):
    """Verify overlapping retained outcomes without changing the durable store."""
    combined = defaultdict(dict)
    previous = set()
    for record in [*snapshots,final]:
        if (record["binding"],record["score"]["epoch"]) != (final["binding"],final["score"]["epoch"]):
            raise ValueError("different score binding or epoch")
        current = set()
        for principal,player in record["score"]["players"].items():
            for outcome in player["outcomes"]:
                key = (principal,outcome["epoch"],outcome["actor"],outcome["sequence"])
                if key in current or combined[principal].setdefault(key,outcome) != outcome:
                    raise ValueError("duplicate or changed score outcome")
                current.add(key)
        if not current or (previous and not previous.intersection(current)):
            raise ValueError("missing score snapshot overlap")
        previous = current
    return {name:dict(outcomes=list(items.values())) for name,items in combined.items()}


def reduce(region_log, gateway_log, journal_path, *, timeline=None, duplicate_keys=(), snapshots=(), eviction_events=None):
    shots = defaultdict(lambda: defaultdict(list))
    captures = {}
    evictions = {}
    files = [region_log] if gateway_log == region_log else [region_log, gateway_log]
    for path in files:
        for line in path.read_text().splitlines():
            if "osage_action_timing:" not in line and "osage_tag_timing:" not in line:
                continue
            event = fields(line)
            stage = event["stage"]
            if (stage == "gateway" and path != gateway_log) or (stage != "gateway" and path != region_log):
                continue
            if stage in ("capture", "evict"):
                target = captures if stage == "capture" else evictions
                tick = int(event["frame_tick"])
                assert tick not in target, ("ambiguous process incarnation", tick)
                target[tick] = event
            else:
                key = tuple(int(event[k]) for k in ("session", "request_id", "actor"))
                shots[key][stage].append(event)

    if eviction_events is not None:
        eviction_events.update(evictions)
    if timeline is not None:
        timeline.extend((tick, int(c["unix_us"]), int(c["frame_ns"])) for tick, c in sorted(captures.items()))
    record = json.loads(journal_path.read_text())
    players = record.get("score", record)["players"]
    if snapshots:
        players = join_snapshots(record,snapshots)
    report = []
    for (session, request, actor), stages in shots.items():
        if "lookup" not in stages:
            # A duplicate can return an already recorded result without consulting geometry.
            continue
        if (session,request,actor) in duplicate_keys:
            # The browser deliberately repeats the same envelope once.
            # Only its first delivery resolves history and commits a result.
            for stage in ("gateway","region","reply"):
                pair = stages[stage]
                assert len(pair) == 2 and int(pair[0]["unix_us"]) <= int(pair[1]["unix_us"]), stage
                stages[stage] = pair[:1]
            assert pair[0]["status"] == pair[1]["status"] and pair[0]["reason"] == pair[1]["reason"]
        for stage in ("gateway", "region", "lookup", "recorded", "reply"):
            assert len(stages[stage]) == 1, (session, request, stage, len(stages[stage]))
        gate, region, lookup, saved, reply = (stages[k][0] for k in ("gateway", "region", "lookup", "recorded", "reply"))
        assert region["action"] == "paris.tag/1"
        tick, view = int(lookup["tick"]), int(lookup["view_tick"])
        assert tick == int(region["tick"]) == int(saved["tick"])
        epoch, sequence = int(lookup["epoch"]), int(lookup["sequence"])
        assert (epoch, sequence, view) == tuple(int(saved[k]) for k in ("epoch", "sequence", "view_tick"))
        frame = captures[view]
        sample, now, window = int(frame["frame_ns"]), int(lookup["now_ns"]), int(frame["window_ns"])
        age = now - sample
        assert age >= 0 and window == 200_000_000
        rows = [r for r in players[lookup["principal"]]["outcomes"]
                if (r["actor"], r["epoch"], r["sequence"]) == (actor, epoch, sequence)]
        assert len(rows) == 1
        durable = rows[0]
        args = uint_fields(durable["arguments"])
        assert (args[1], args[2], args[3]) == (epoch, sequence, view)
        assert saved["reason"] == reply["reason"] == durable["rejection"]
        geometries = [int(r["geometry_tick"]) for r in stages["geometry"]]
        if reply["status"] == "Ok":
            result = uint_fields(durable["result"])
            assert (age <= window and geometries == [view] and saved["accepted"] == "true"
                    and result[4] == tick and not durable["rejection"])
        elif durable["rejection"] == "view tick expired":
            assert not geometries and saved["accepted"] == "false" and not durable["result"]
            discarded = evictions.get(view)
            assert age > window or (discarded and discarded["at_capacity"] == "true")
        else:
            assert saved["accepted"] == "false" and reply["status"] == "Rejected"
        same_process = gateway_log.samefile(region_log) and gate["pid"] == region["pid"]
        ingress_us = int(region["monotonic_us"]) - int(gate["monotonic_us"]) if same_process else None
        assert ingress_us is None or ingress_us >= 0
        eviction = evictions.get(view)
        evicted = eviction is not None and int(eviction["tick"]) <= tick
        report.append({
            "session": session, "request": request, "actor": actor, "principal": lookup["principal"],
            "sequence": sequence, "epoch": epoch, "view_tick": view, "adjudication_tick": tick,
            "geometry_ticks_consulted": geometries, "transport": gate["transport"],
            "gateway_to_region_monotonic_us": ingress_us, "gateway_pid": gate["pid"], "region_pid": region["pid"],
            "gateway_unix_us": int(gate["unix_us"]), "region_unix_us": int(region["unix_us"]),
            "capture_unix_us": int(frame["unix_us"]), "lookup_unix_us": int(lookup["unix_us"]),
            "recorded_unix_us": int(saved["unix_us"]), "reply_queued_unix_us": int(reply["unix_us"]),
            "frame_ns": sample, "decision_ns": now, "deadline_ns": sample + window, "age_ns": age,
            "eviction": {
                "tick": int(eviction["tick"]), "over_window": eviction["over_window"] == "true",
                "at_capacity": eviction["at_capacity"] == "true",
            } if evicted else None,
            "status": reply["status"], "reason": durable["rejection"], "durable_result": durable["result"],
        })
        checks = regional_checks(report[-1], saved)
        if checks is not None:
            report[-1]["regional_checks"] = checks
        if "sent_us" in gate:
            sent = int(gate["sent_us"])
            assert int(gate["unix_us"]) <= sent
            report[-1]["gateway_sent_unix_us"] = sent
        if "reader_task" in gate:
            report[-1]["reader_task"] = int(gate["reader_task"])
    assert report, "no new sporting decision with a history lookup"
    return report


def check_queue(rows, sdk):
    """Match one and four prior lookups at the same logical view age."""
    ordered = sorted(rows, key=lambda r: r["sequence"])
    assert len(ordered) == len(sdk["batches"]) == 14
    index = 0
    last_tick = 0
    for depth in (1, 4, 4, 1):
        tick = ordered[index]["adjudication_tick"]
        assert tick > last_tick
        last_tick = tick
        release = sdk["batches"][index]["release_us"]
        previous_reply = previous_read = 0
        for ahead in range(depth + 1):
            row, receipt = ordered[index], sdk["batches"][index]
            index += 1
            assert all(row[k] == sdk[k] for k in ("actor", "session", "principal"))
            assert all(row[k] == receipt[k] for k in ("request", "sequence", "view_tick", "reason"))
            assert row["sequence"] == index and row["request"] == 600 + index
            assert tick == row["adjudication_tick"] == receipt["tick"]
            assert receipt["ahead"] == ahead and receipt["release_us"] == release
            assert row["durable_result"] == receipt["result"]
            expired = ahead < depth
            assert tick - row["view_tick"] == (7 if expired else 6)
            assert row["age_ns"] == (233_333_331 if expired else 199_999_998)
            if expired:
                assert row["reason"] == "view tick expired" and row["status"] == "Rejected"
                assert row["eviction"] == {"tick": tick, "over_window": True, "at_capacity": False}
            else:
                assert row["status"] == "Ok" and row["eviction"] is None
            region, lookup, recorded, reply = (row[k + "_unix_us"] for k in
                                               ("region", "lookup", "recorded", "reply_queued"))
            assert row["gateway_unix_us"] <= release <= region <= lookup <= recorded <= reply
            assert previous_reply <= lookup and max(reply, previous_read) <= receipt["received_us"]
            previous_reply, previous_read = reply, receipt["received_us"]
            row.update(ahead=ahead, release_unix_us=release, sdk_unix_us=previous_read,
                       region_to_lookup_us=lookup-region, release_to_sdk_us=previous_read-release)


def capture_bounds(timeline, at, view, decision):
    """Bound the latest capture. A wall clock tie cannot establish order."""
    lower = bisect_left(timeline, at, key=lambda x: x[1]) - 1
    upper = bisect_right(timeline, at, key=lambda x: x[1]) - 1
    assert lower >= 0
    return [max(view, min(decision, timeline[i][0])) for i in (lower, upper)]


def expiry_stage(row, clocks, observations):
    """First observation after the eviction capture, retaining timestamp ties."""
    if row["status"] == "Ok":
        assert row["age_ns"] <= 200_000_000 and row["eviction"] is None
        return "accepted"
    assert row["status"] == "Rejected" and row["reason"] == "view tick expired"
    assert row["eviction"] and row["eviction"]["over_window"]
    evicted = row["eviction"]["tick"]
    assert clocks[evicted][1] - row["frame_ns"] > 200_000_000
    for name, (lower, upper) in observations:
        if evicted <= lower:
            return "before_"+name
        if evicted <= upper:
            return name+"_tie"
    return "before_lookup"


def dispatch_history(row, local, trigger, dispatch):
    view, tick = row["view_tick"], row["adjudication_tick"]
    timeline = [(i, *local[i][2:]) for i in range(view, tick+1)]
    clocks = {i: (wall, logical) for i, wall, logical in timeline}
    assert clocks[view][0] == row["capture_unix_us"]
    stamps = dict(trigger=trigger, dispatch=dispatch, gateway=row["gateway_unix_us"], region=row["region_unix_us"])
    ordered = [clocks[view][0], *stamps.values(), clocks[tick][0], row["lookup_unix_us"]]
    assert ordered == sorted(ordered)
    bounds = {name: capture_bounds(timeline, at, view, tick) for name, at in stamps.items()}
    result = dict(capture_ticks=bounds, expiry_stage=expiry_stage(row, clocks, bounds.items()))
    if row["eviction"]:
        # History trimming runs after receive and before the capture trace.
        _, lower, upper, _ = local[row["eviction"]["tick"]]
        result["eviction_us"] = [lower, upper]
        result["eviction_vs_event"] = {
            name: "before" if upper < at else "after" if lower > at else "overlap"
            for name, at in {**stamps, "lookup": row["lookup_unix_us"]}.items()
        }
    return result


def check_live(rows, sdk, timeline):
    sweep = sdk.get("dispatch_sweep", False)
    assert isinstance(sweep, bool)
    schedule = [(wait, 0) for wait in (4, 5, 6, 7, 6, 5)]
    if sweep:
        schedule = [pair for ms in (0, 4, 6, 8, 16, 20, 28, 30, 32, 36)
                    for pair in ((5, ms), (4, 36-ms))]
    assert len(rows) == len(sdk["live"]) == 6 * len(schedule)
    assert all(t2 == t1 + 1 and w1 <= w2 and n1 < n2
               for (t1, w1, n1), (t2, w2, n2) in zip(timeline, timeline[1:]))
    clocks = {tick: (wall, logical) for tick, wall, logical in timeline}
    by_id = {row["request"]: row for row in rows}
    assert sorted(by_id) == list(range(700, 700 + len(rows)))
    players = {}
    sequences = defaultdict(int)
    index = 0
    for wait, offset in schedule:
        for group in ((0,), (0, 1), (0, 1), (1,)):
            batch = []
            for player in group:
                receipt = sdk["live"][index]
                row = by_id[700 + index]
                index += 1
                assert all(row[k] == receipt[k] for k in ("actor", "session", "principal", "sequence",
                                                          "request", "view_tick", "reason"))
                key = (row["actor"], row["session"], row["principal"])
                assert players.setdefault(player, key) == key
                sequences[player] += 1
                assert row["sequence"] == sequences[player]
                assert row["durable_result"] == receipt["result"]
                assert row["gateway_to_region_monotonic_us"] is not None
                view, tick = row["view_tick"], row["adjudication_tick"]
                batch.append(row)
                trigger = receipt["trigger_tick"]
                assert trigger == view + wait and trigger < tick
                start, end = receipt["trigger_us"], receipt["received_us"]
                gate, region, lookup, recorded, reply = (row[k + "_unix_us"] for k in
                    ("gateway", "region", "lookup", "recorded", "reply_queued"))
                assert clocks[trigger][0] <= start <= gate <= region <= lookup <= recorded <= reply <= end
                if sweep:
                    ready = receipt["ready_us"]
                    assert receipt["offset_ms"] == offset
                    assert clocks[trigger][0] <= ready <= start
                    # Keep actual overshoot and the signed margin to the next capture.
                    following = clocks[trigger + 1][0]
                    row.update(ready_unix_us=ready, offset_ms=offset, dispatch_delay_us=start-ready,
                               next_capture_unix_us=following, dispatch_lead_us=following-start,
                               gateway_lead_us=following-gate, region_lead_us=following-region,
                               extra_ticks=tick-trigger-1)
                assert clocks[tick][0] <= lookup and clocks[tick][1] == row["decision_ns"]
                assert clocks[view][1] == row["frame_ns"]
                ingress = capture_bounds(timeline, gate, trigger, tick)
                admission = capture_bounds(timeline, region, trigger, tick)
                aged = [clocks[n][1] - row["frame_ns"] for n in ingress]
                assert row["age_ns"] >= aged[-1] >= aged[0] >= 0
                stage = expiry_stage(row, clocks, (("gateway", ingress), ("region", admission)))
                row.update(players_sending=len(group), trigger_tick=trigger, trigger_unix_us=start,
                           sdk_unix_us=end, gateway_capture_ticks=ingress, region_capture_ticks=admission,
                           gateway_age_ns=aged, captures_after_gateway=[tick-ingress[1], tick-ingress[0]],
                           region_to_lookup_us=lookup-region, sdk_roundtrip_us=end-start, expiry_stage=stage)
            if sweep:
                assert len({r["ready_unix_us"] for r in batch}) == 1
            assert len({r["view_tick"] for r in batch}) == 1
            assert max(r["trigger_unix_us"] for r in batch) <= min(r["sdk_unix_us"] for r in batch)
            for r in batch:
                r["same_decision_tick"] = len({v["adjudication_tick"] for v in batch}) == 1
                r["prior_lookups"] = sum(v["lookup_unix_us"] < r["lookup_unix_us"] for v in batch)
    assert all(len(set(column)) == 2 for column in zip(*players.values()))
    for r in rows:
        if r["status"] == "Ok":
            result = uint_fields(r["durable_result"])
            assert result[1] == 1 and {r["actor"], result[2]} == {players[0][0], players[1][0]}


def inbox_cutoffs(log):
    bounds = {}
    for line in log.read_text().splitlines():
        if "osage_input_cutoff:" not in line:
            continue
        event = fields(line)
        if "before_us" in event:
            tick = int(event["tick"])
            assert tick not in bounds
            bounds[tick] = int(event["before_us"]), int(event["after_us"])
    return bounds


def linked_polls(path):
    """Match each empty poll to its following history capture on this process."""
    polls = inbox_cutoffs(path)
    frames = {}
    for line in path.read_text().splitlines():
        if "osage_tag_timing:" not in line:
            continue
        event = fields(line)
        if event["stage"] != "capture":
            continue
        tick = int(event["frame_tick"])
        assert tick not in frames and int(event["window_ns"]) == 200_000_000
        before, after = polls[tick]
        capture = int(event["unix_us"])
        assert before <= after <= capture
        frames[tick] = (before, after, capture, int(event["frame_ns"]))
    return frames


def linked_enqueue(row, local, peer):
    """Locate A's single send relative to both empty polls, without inferring a B decision."""
    view, decision = row["view_tick"], row["adjudication_tick"]
    gate, region = row["gateway_unix_us"], row["region_unix_us"]
    sent = min(row["gateway_sent_unix_us"], region)
    assert view < decision and gate <= sent
    assert local[view][3] == row["frame_ns"] and local[decision][3] == row["decision_ns"]
    assert local[decision-1][1] <= sent <= region <= local[decision][0]
    assert local[decision][1] <= row["lookup_unix_us"]
    for tick in range(view, decision+1):
        assert local[tick][3] == peer[tick][3], ("different linked frame", tick)
        if tick > view:
            for frames in (local, peer):
                assert frames[tick-1][2] <= frames[tick][0]
                assert frames[tick-1][3] < frames[tick][3]
    checks = []
    for tick in (decision-1, decision):
        a, b = local[tick][:2], peer[tick][:2]
        def order(poll):
            return "before" if sent < poll[0] else "after" if gate > poll[1] else "overlap"
        sides = order(a), order(b)
        checks.append(dict(tick=tick, A=a, B=b, enqueue_vs_A=sides[0], enqueue_vs_B=sides[1],
                           between=set(sides) == {"before", "after"},
                           B_minus_A_us=[b[0]-a[1], b[1]-a[0]]))
    return dict(enqueue_us=[gate, sent], polls=checks,
                deadline_margin_ns=row["deadline_ns"]-row["decision_ns"])


def check_cutoffs(rows, bounds):
    for row in rows:
        first, decision = row["trigger_tick"] + 1, row["adjudication_tick"]
        before, after = bounds[first]
        assert before <= after <= row["next_capture_unix_us"]
        assert row["region_unix_us"] <= bounds[decision][0] <= bounds[decision][1] <= row["lookup_unix_us"]
        gate = row["gateway_unix_us"]
        # The gateway sample precedes enqueue. Only the regional sample proves admission.
        order = "early" if gate < before else "late" if gate > after else "overlap"
        if "gateway_sent_unix_us" in row:
            # The receiver can consume the message before the sender resumes.
            sent = min(row["gateway_sent_unix_us"], row["region_unix_us"])
            assert gate <= sent
            row["enqueue_us"] = [gate, sent]
            row["enqueue_vs_cutoff"] = "early" if sent < before else "late" if gate > after else "overlap"
        if first < decision:
            assert after <= row["region_unix_us"]
        row.update(cutoff_unix_us=[before, after], gateway_vs_cutoff=order,
                   cutoff_to_capture_us=[row["next_capture_unix_us"]-after,
                                         row["next_capture_unix_us"]-before])


def check_presence_scores(rows, rejected, committed):
    """Only request 414 may advance the score in the two-player presence fixture."""
    first, hit = sorted(rows, key=lambda row: row["request"])
    assert (first["request"], hit["request"]) == (411, 414)
    assert first["principal"] == hit["principal"] == "left"
    assert first["actor"] == hit["actor"] and first["epoch"] == hit["epoch"]
    for key in ("format", "binding", "generations"):
        assert rejected[key] == committed[key], f"presence trial changed {key}"
    before, after = rejected["score"], committed["score"]
    assert before["course"] == after["course"] == rejected["binding"]["course"]
    assert before["epoch"] == after["epoch"] == first["epoch"]
    assert (before["revision"], after["revision"]) == (0, 1)
    actor = str(first["actor"])
    assert set(before["players"]) == {"left"} and set(after["players"]) == {"left", "right"}
    pending = before["players"]["left"]
    sender, recipient = after["players"]["left"], after["players"]["right"]
    assert pending["sequences"] == {actor: 1} and pending.get("last_played_tick") is None
    assert sender["sequences"] == {actor: 2} and sender["last_played_tick"] == hit["adjudication_tick"]
    for player, expected in ((pending, (0, 0, 0)), (sender, (0, 0, 1)), (recipient, (1, 1, 0))):
        assert (player["times_tagged"], player["last_tag"], player["last_action"]) == expected
    assert not recipient.get("outcomes") and not recipient.get("sequences")
    assert len(pending["outcomes"]) == 1 and len(sender["outcomes"]) == 2
    assert pending["outcomes"][0] == sender["outcomes"][0], "stored rejection changed after recovery"
    for row, receipt in zip((first, hit), sender["outcomes"], strict=True):
        for key in ("epoch", "actor", "sequence"):
            assert row[key] == receipt[key]
        assert receipt["result"] == row["durable_result"] and receipt["rejection"] == row["reason"]
    return dict(revision=after["revision"], recipient="right", points=recipient["times_tagged"],
                last_played_tick=sender["last_played_tick"], outcomes=len(sender["outcomes"]))


def check_presence_replay(rows, region_log, peer_frames):
    """Match the three retries to the paused and recovered peer in the controlled SDK trial."""
    row, fresh = sorted(rows, key=lambda r: r["request"])
    tick = row["adjudication_tick"]
    for field in ("actor", "principal", "session", "epoch"):
        assert row[field] == fresh[field]
    assert (row["sequence"], fresh["sequence"], fresh["request"]) == (1, 2, 414)
    assert (fresh["view_tick"], fresh["adjudication_tick"]) == (tick+1, tick+2)
    assert fresh["status"] == "Ok" and fresh["regional_checks"]["failed_at"] is None
    hit = uint_fields(fresh["durable_result"])
    assert hit[1] == 1 and hit[3] == 1 and hit[4] == tick+2
    assert row["request"] == 411 and tick == row["view_tick"] + 6 and row["age_ns"] == 199_999_998
    assert row["reason"] == "view tick unavailable" and row["regional_checks"]["failed_at"] == "presence"
    assert row["status"] == "Rejected" and not row["durable_result"]
    retries = {412: {}, 413: {}, 415: {}}
    for line in region_log.read_text().splitlines():
        if "osage_action_timing:" not in line and "osage_tag_timing:" not in line:
            continue
        event = fields(line)
        request = int(event.get("request_id", 0))
        if request not in retries:
            continue
        assert (int(event["session"]), int(event["actor"])) == (row["session"], row["actor"])
        stage = event["stage"]
        assert stage not in retries[request], "duplicate replay event"
        retries[request][stage] = event
    before, resumed = (peer_frames[t][2] for t in (tick-1, tick))
    assert before <= row["lookup_unix_us"] <= row["reply_queued_unix_us"] < resumed
    for request, events in retries.items():
        assert set(events) == {"gateway", "region", "reply"}, "retry missing or re-evaluated"
        ingress, reply = events["region"], events["reply"]
        assert int(ingress["tick"]) == tick + request-412 and ingress["action"] == "paris.tag/1"
        assert reply["status"] == row["status"] and reply["reason"] == row["reason"]
        gate, region, queued = (int(events[k]["unix_us"]) for k in ("gateway", "region", "reply"))
        assert gate <= region <= queued
        if request == 412:
            assert region <= row["lookup_unix_us"] and row["reply_queued_unix_us"] <= queued < resumed
        elif request == 413:
            assert resumed <= gate and queued <= fresh["gateway_unix_us"]
        else:
            assert fresh["reply_queued_unix_us"] <= gate
    return dict(peer_previous_us=before, peer_recovered_us=resumed,
                retries={k: int(v["reply"]["unix_us"]) for k, v in retries.items()})


def check_sdk(rows, path, timeline=None, region_log=None):
    sdk = json.loads(path.read_text())
    if "live" in sdk:
        check_live(rows, sdk, timeline)
        if sdk.get("dispatch_sweep"):
            check_cutoffs(rows, inbox_cutoffs(region_log))
        return
    if "batches" in sdk:
        return check_queue(rows, sdk)
    fresh, expired = sorted(rows, key=lambda r: r["request"])
    assert all((r["actor"], r["session"], r["principal"], r["view_tick"]) ==
               (sdk["actor"], sdk["session"], sdk["principal"], sdk["view_tick"]) for r in rows)
    assert [fresh["request"], expired["request"]] == sdk["requests"]
    assert fresh["durable_result"] == sdk["accepted_result"]
    assert fresh["adjudication_tick"] == sdk["accepted_tick"] and expired["adjudication_tick"] == sdk["rejected_tick"]
    assert expired["reason"] == sdk["rejection"] == "view tick expired"
    assert fresh["gateway_to_region_monotonic_us"] >= 250_000


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("region_log", type=Path)
    parser.add_argument("score", type=Path)
    parser.add_argument("--gateway-log", type=Path)
    parser.add_argument("--sdk", type=Path, help="validate a controlled or free-running native fixture")
    parser.add_argument("--presence-peer-log", type=Path, help="check the controlled one-tick presence trial against B")
    parser.add_argument("--presence-rejected", type=Path, help="compare the rejected journal to the final score")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.presence_rejected and not args.presence_peer_log:
        parser.error("--presence-rejected requires --presence-peer-log")
    gateway = args.gateway_log or args.region_log
    timeline = []
    rows = reduce(args.region_log, gateway, args.score, timeline=timeline)
    if args.sdk:
        check_sdk(rows, args.sdk, timeline, args.region_log)
    paths = [args.region_log, gateway, args.score] + ([args.sdk] if args.sdk else [])
    receipt = {"inputs": {str(path): sha(path) for path in paths}, "actions": rows}
    if args.presence_peer_log:
        receipt["inputs"][str(args.presence_peer_log)] = sha(args.presence_peer_log)
        receipt["presence_replay"] = check_presence_replay(rows, args.region_log, linked_polls(args.presence_peer_log))
    if args.presence_rejected:
        receipt["inputs"][str(args.presence_rejected)] = sha(args.presence_rejected)
        receipt["presence_scores"] = check_presence_scores(
            rows, json.loads(args.presence_rejected.read_text()), json.loads(args.score.read_text()))
    args.output.write_text(json.dumps(receipt, indent=2) + "\n")
