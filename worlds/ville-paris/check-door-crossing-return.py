#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Join both door crossings and the first presentation after network restoration."""
import argparse
from bisect import bisect_left, bisect_right
import json
import math
import re
from pathlib import Path
import runpy
import struct
import subprocess

HERE = Path(__file__).resolve().parent
audit = runpy.run_path(str(HERE / "check-door-network-trace.py"))
require, read, digest = (audit[k] for k in ("require", "read", "digest"))


def durable(client, journal, commits):
    door = journal["door"]
    epoch = int(client["epoch"])
    require(bytes(journal["manifest_sha256"]).hex() == client["manifest"]
            and (journal["owner"], journal["epoch"], door["identity"]["entity"]) ==
            (client["owner"], epoch, int(client["entity"])), "wrong durable door")
    writers = door["writers"]
    principal = client["principals"]["operator"]
    require(list(writers) == [principal] and len(writers[principal]) == 1, "unexpected door writer")
    actions, = writers[principal].values()
    require(len(actions) == 4 and door["revision"] == 4 and door["open"] is False, "unfinished door cycle")
    for rev, (action, click) in enumerate(zip(actions, client["clicks"], strict=True), 1):
        opened = rev % 2 == 1
        receipt = click["receipt"]
        require(action["accepted"] and action["owner_epoch"] == epoch and action["owner_region"] == client["owner"]
                and (action["sequence"], action["expected"], action["desired"], action["revision"]) ==
                (rev, rev-1, opened, rev) and commits[rev][1] == opened
                and (receipt["id"], receipt["revision"], receipt["open"], receipt["status"]) ==
                (str(rev), str(rev), opened, 1), f"inconsistent decision {rev}")
    for role in ("walker", "operator"):
        require([(row["entity"], row["owner"], row["epoch"], row["revision"], row["open"])
                 for row in client["states"][role]] ==
                [(client["entity"], client["owner"], str(epoch), str(i), i % 2 == 1) for i in range(5)],
                f"wrong door history for {role}")


def activity(trace, timing, prepared, end, bounds, link=None, depth=1):
    """Bound main-thread occupancy while a state packet is outstanding."""
    # Durations below use the page clock. Expand or shrink task intervals
    # before merging them so nested tasks cannot count the same time twice.
    # A read may have been requested before this packet was prepared.
    starts = [min(end, prepared-offset) for offset in bounds]
    require(starts[1] <= starts[0], "inconsistent preparation bounds")
    tasks = []
    for event in trace["timeline"]["events"]:
        if (event["name"] == "RunTask" and event["ph"] == "X"
                and f'{event["pid"]}:{event["tid"]}' == timing["main"]):
            t = (event["ts"] + timing["offset_us"])/1000
            tasks.append((t, t+event["dur"]/1000))
    require(tasks, "missing page work")
    tasks.sort()
    report = {}
    pending = []
    if link is not None:
        reads = trace["datagramReads"][:link["index"]]
        require(depth in (1, 8), "unknown reader depth")
        completed = []
        for index, read in enumerate(reads):
            request, done = read["requestedUnixMs"], read["readUnixMs"]
            require(read["index"] == index and read["connection"] == link["connection"]
                    and read["lane"] == "wt-datagram" and request <= done
                    and request <= end and done <= link.get("readUnixMs", end)
                    and (not index or (reads[index-1]["requestedUnixMs"] <= request
                                       and reads[index-1]["readUnixMs"] <= done))
                    and (index < depth or reads[index-depth]["readUnixMs"] <= request),
                    f"missing, unordered or excess read at {index}")
            if done <= end:
                completed.append(read)
            # Clip at the target request and merge overlapping reads. The
            # observer records completions, so require FIFO timestamps above.
            if pending and request <= pending[-1][1]:
                pending[-1] = (pending[-1][0], min(done, end))
            else:
                pending.append((request, min(done, end)))
        require(len(reads) == link["index"] and len(reads)-len(completed) < depth,
                "reader capacity exceeded at target")
        require(pending and pending[0][0] <= starts[1], "read trace starts after preparation")
        report["unfinished_at_request"] = len(reads)-len(completed)
        report["completed_at_request_stamp"] = sum(r["readUnixMs"] == end for r in completed)
        report["prior_reads"] = [sum(r["readUnixMs"] > start for r in completed) for start in starts]
        report["prior_newer_packets"] = [
            sum(r["readUnixMs"] > start and int(r.get("preparedUs", 0))/1000 > prepared for r in completed)
            for start in starts]

    for start, margin in zip(starts, (-timing["spread_us"]/1000, timing["spread_us"]/1000)):
        cursor = start
        busy = []
        for left, right in tasks:
            left, right = max(left-margin, cursor), min(right+margin, end)
            if right > left:
                busy.append((left, right))
                cursor = right
        def add(key, value):
            report.setdefault(key, []).append(value)

        add("elapsed_ms", end-start)
        add("page_task_ms", sum(b-a for a,b in busy))
        if link is None:
            continue
        cursor = start
        gaps = []
        for request, done in pending:
            if request > cursor:
                gaps.append((cursor, request))
            cursor = max(cursor, done)
        gaps.append((cursor, end))
        wait = sum(max(0, b-max(a, start)) for a,b in pending)
        gap = sum(b-a for a,b in gaps)
        require(abs(wait+gap-(end-start)) < .01, "read partition mismatch")
        add("prior_read_outstanding_ms", wait)
        add("between_reads_ms", gap)
        # Intersect the two clocks' evidence with the read partition.
        j = 0
        during_gap = 0
        for a,b in busy:
            while j < len(gaps) and gaps[j][1] <= a:
                j += 1
            k = j
            while k < len(gaps) and gaps[k][0] < b:
                during_gap += min(b, gaps[k][1])-max(a, gaps[k][0])
                k += 1
        add("page_between_reads_ms", during_gap)
        add("page_during_reads_ms", report["page_task_ms"][-1]-during_gap)
    return report


def replay_tail(row, batch, steps):
    """Check every reconciliation from the regional foot to the predicted one."""
    seq, head = int(row["seq"]), int(row["headSeq"])
    require(0 <= head-seq <= 48 and len(batch) == row["replayCount"] == head-seq,
            "incomplete replay tail")
    foot = row["feet"]
    for number, item in enumerate(batch, seq+1):
        original = steps.get(number)
        require(original and int(item["seq"]) == number and item["ackSeq"] == row["seq"]
                and original["doneUnixMs"] <= row["atUnixMs"] <= item["atUnixMs"] <= row["doneUnixMs"]
                and all(item[k] == original[k] for k in ("revision", "open", "ownerEpoch"))
                and math.dist(foot, item["before"]) < .0001, "disconnected replay")
        foot = item["after"]
    require(math.dist(foot, row["after"]) < .0001, "wrong predicted foot")


def confirmation_work(trace, row):
    """Time the observed replay starts and the next serial reader request."""
    batch = [r for r in trace["replays"] if r["ackSeq"] == row["seq"]]
    replay_tail(row, batch, {int(r["seq"]): r for r in trace["steps"]})
    times = [r["atUnixMs"] for r in batch]
    require(all(a <= b for a,b in zip(times,times[1:])), "unordered replay starts")
    link = row["packet"]["read"]
    i = link["index"]
    reads = trace["datagramReads"]
    require(row["maxDatagramReads"] == 1 and 0 <= i < len(reads)-1
            and all(reads[i][k] == v for k,v in link.items())
            and reads[i+1]["index"] == i+1 and reads[i+1]["connection"] == link["connection"]
            and reads[i+1]["lane"] == link["lane"] == "wt-datagram", "missing serial successor")
    start, end = row["atUnixMs"], row["doneUnixMs"]
    received, request = link["readUnixMs"], reads[i+1]["requestedUnixMs"]
    require(received <= start <= end <= request <= reads[i+1]["readUnixMs"], "overlapping serial callback")
    result = dict(steps=len(batch), closed=sum(not r["open"] for r in batch),
                  stationary=sum(r["before"] == r["after"] for r in batch),
                  read_to_callback_ms=start-received, callback_ms=end-start,
                  callback_to_request_ms=request-end, read_to_request_ms=request-received)
    if times:
        result.update(before_first_ms=times[0]-start, first_to_last_ms=times[-1]-times[0],
                      last_to_done_ms=end-times[-1])
    return result


def reopening(trace, rows, opened, crossing, station, order, authority):
    """Follow an ordinary full input window through its release and the return draw."""
    origin = opened["atUnixMs"]
    steps = {int(r["seq"]): r for r in trace["steps"]}
    previous = [r for r in steps.values() if r["doneUnixMs"] <= origin]
    if not previous:
        return None
    require(len(steps) == len(trace["steps"]), "duplicate predicted input")
    last = previous[-1]
    head = int(last["seq"])
    if last["open"] or head-int(order(last)["applied"]) != 48:
        return None
    after = [r for r in rows if r["atUnixMs"] >= origin]
    release = next((r for r in after if int(r["seq"]) >= head), None)
    if release is None:
        return None
    resume = steps.get(head+1)
    require(int(release["seq"]) == head and (not resume or
            (release["doneUnixMs"] <= resume["atUnixMs"] and int(order(resume)["applied"]) == head)),
            "new input before history drained")
    batches = {}
    for item in trace["replays"]:
        batches.setdefault(item["ackSeq"], []).append(item)
    history = []
    first = after[0]
    pending = []
    for seq in range(int(first["seq"])+1, head+1):
        original = steps[seq]
        _, tick, panel, foot = authority[opened["actor"], seq]
        pending.append(dict(seq=seq, sampled_open=original["open"], regional_panel=panel,
                            tick=tick, sampled_m=station(original["after"]), regional_m=station(foot)))
    for row in after:
        require(int(row["headSeq"]) == head, "changing head during drain")
        batch = batches.get(row["seq"], [])
        replay_tail(row, batch, steps)
        _, _, panel, foot = authority[opened["actor"], int(row["seq"])]
        require(math.dist(foot, row["feet"]) < .0001, "wrong drain acknowledgement")
        history.append(dict(seq=int(row["seq"]), panel=panel, from_open_ms=row["atUnixMs"]-origin,
                            pending=len(batch), closed_replays=sum(not r["open"] for r in batch),
                            regional_m=station(row["feet"]), predicted_m=station(row["after"])))
        if row is release:
            break

    # Observer ordinals order completed predictor callbacks relative to each draw.
    # A displayed foot can still contain a smoothing correction.
    events = sorted([*rows, *steps.values()], key=lambda r: order(r)["ordinal"])
    require(all(order(a)["ordinal"] < order(b)["ordinal"] for a,b in zip(events, events[1:])),
            "ambiguous predictor order")
    draws = []
    event = 0
    for i, draw in enumerate(trace["walkDisplays"][:crossing+1]):
        at = trace["walkFrames"][i][1]
        if at < origin:
            continue
        while event+1 < len(events) and order(events[event+1])["ordinal"] <= draw["ordinal"]:
            event += 1
        latest = events[event]
        require(order(latest)["ordinal"] <= draw["ordinal"] and latest["doneUnixMs"] <= at,
                "draw before predictor callback")
        draws.append(dict(index=i, from_open_ms=at-origin, applied=int(order(latest)["applied"]),
                          head=int(latest.get("headSeq", latest["seq"])),
                          predicted_m=station(latest["after"]), drawn_m=station(draw["foot"])))
    return dict(last_closed_input=head, filled_from_open_ms=last["atUnixMs"]-origin,
                release_from_open_ms=release["atUnixMs"]-origin,
                next_step_from_open_ms=resume["atUnixMs"]-origin if resume else None,
                first_ack_tail=pending, history=history, draws=draws)


def projection_steps(age, admitted):
    """Conservative whole steps, only for a fresh admitted pose."""
    low, high = age
    if admitted is None or admitted <= 0 or not 0 <= low <= high <= 100:
        return 0
    return min(admitted, math.floor(low*60/1000))


def movement_evidence(rows, opened, station, crossing_seq, draw_ms, presented_ms, bounds, release_ms):
    """Select movement from local observations only, then measure its age."""
    origin = opened["atUnixMs"]
    anchor = next((r for r in reversed(rows) if r["doneUnixMs"] <= origin), None)
    if anchor is None or anchor["open"] or anchor["revision"] != "2":
        return None
    start = station(anchor["feet"])
    observations = []
    for row in rows:
        if row["atUnixMs"] < origin or not row["open"] or row["revision"] != "3":
            continue
        done = row["doneUnixMs"]
        prepared = int(row["packet"]["preparedUs"])/1000
        require(row["atUnixMs"] <= done and prepared <= done+bounds[1], "invalid movement receipt")
        age = [done+offset-prepared for offset in bounds]
        seq = int(row["seq"])
        admitted = row.get("admittedThrough")
        if admitted is not None:
            require(seq <= int(admitted) <= int(row["headSeq"]), "invalid admission tail")
        advance = station(row["feet"])-start
        if advance > .0001:
            observations.append(dict(seq=seq, advance_m=advance, ready_from_open_ms=done-origin,
                                     before_release=done < release_ms, age_ms=age,
                                     within_budget=0 <= age[0] <= age[1] <= 100,
                                     admitted_steps=None if admitted is None else int(admitted)-seq,
                                     draw_minus_ready_ms=draw_ms-done,
                                     presentation_minus_ready_ms=[v-done for v in presented_ms]))
        if seq >= crossing_seq:
            break
    return dict(anchor_seq=int(anchor["seq"]), anchor_m=start, moving_acks=observations)


def join(client, trace, timing, positions, authority, bounds, depth=1, ordinary=True, *, follow=False):
    actor, session = client["actor"], client["sessions"]["walker"]
    rows = [r for r in trace["acks"] if r["accepted"]]
    require(rows and len({(r["realm"], r["generation"]) for r in rows}) == 1, "changed predictor")
    identity = rows[0]["realm"], rows[0]["generation"]
    states = trace["states"]
    require([(r["actor"], r["session"], r["realm"], r["generation"], r["revision"], r["open"], r["ownerEpoch"])
             for r in states] == [(actor, session, *identity, str(i), i % 2 == 1, client["epoch"])
                                 for i in range(5)], "predictor door history changed")

    def order(r):
        return r["window"] if "window" in r else r["drawOrder"]

    previous = 0
    for row in rows:
        seq = int(row["seq"])
        require((row["actor"], row["session"]) == (actor, session) and seq > previous
                and int(order(row)["applied"]) == seq and row["ownerEpoch"] == client["epoch"],
                "inconsistent walker acknowledgement")
        previous = seq
    frames, displays, links = trace["walkFrames"], trace["walkDisplays"], timing["presented"]
    require(len(frames) == len(displays) == len(links), "incomplete frame trace")
    require(all(a["ordinal"] <= b["ordinal"] for a, b in zip(displays, displays[1:])), "draw order")
    require(all(order(a)["ordinal"] < order(b)["ordinal"] for a, b in zip(rows, rows[1:])), "ACK order")
    removed = positions["cut_removed_unix_ms"]
    spread = timing["spread_us"] / 1000

    require(bounds[0] <= bounds[1] and spread >= 0, "invalid clock bounds")
    presented = [r["display_us"] for r in links if "display_us" in r]
    require(all(a < b for a,b in zip(presented, presented[1:])), "ambiguous display order")

    def ack(row):
        seq = int(row["seq"])
        applied, tick, panel, feet = authority[actor, seq]
        require(math.dist(feet, row["feet"]) < .0001, f"regional position mismatch at {seq}")
        require(row["atUnixMs"] + bounds[1] >= applied, "ACK before application")
        return dict(seq=seq, tick=tick, feet=feet, panel=panel, local_revision=int(row["revision"]),
                    applied_from_restore_ms=applied-removed,
                    ack_from_restore_ms=[row["atUnixMs"]+offset-removed for offset in bounds])

    def delivery(row):
        packet = row["packet"]
        applied, tick, _, _ = authority[actor, int(row["seq"])]
        prepared = int(packet["preparedUs"])/1000
        dispatch = packet["receivedUnixMs"]
        require(packet["session"] == session and tick <= int(packet["tick"])
                and applied <= prepared <= dispatch+bounds[1] and dispatch <= row["atUnixMs"],
                "inconsistent packet timing")
        common = dict(packet_tick=int(packet["tick"]), application_to_prepare_ms=prepared-applied,
                      prepare_to_dispatch_ms=[dispatch+offset-prepared for offset in bounds],
                      dispatch_to_ack_ms=row["atUnixMs"]-dispatch,
                      through_dispatch=activity(trace, timing, prepared, dispatch, bounds))
        if client["transport"] == "websocket":
            return common
        require(row["maxDatagramReads"] == depth, "unexpected WebTransport reader depth")
        link = packet["read"]
        index = link["index"]
        require(0 <= index < len(trace["datagramReads"]), "unknown datagram read")
        datagram = trace["datagramReads"][index]
        require(packet["session"] == session and actor in datagram["transforms"]
                and link["lane"] == "wt-datagram" and all(datagram[k] == v for k,v in link.items())
                and all(datagram[k] == packet[k] for k in ("tick", "preparedUs")),
                "crossing datagram changed")
        request, received = link["requestedUnixMs"], link["readUnixMs"]
        require(request <= received <= dispatch, "inconsistent delivery timing")
        return dict(**common, read_index=index,
                    before_request=activity(trace, timing, prepared, request, bounds, link, depth),
                    prepare_to_read_request_ms=[request+offset-prepared for offset in bounds],
                    read_wait_ms=received-request, read_to_ack_ms=row["atUnixMs"]-received)

    def shown(i):
        link = links[i]
        require(link["index"] == i and "display_us" in link, f"missing presentation at draw {i}")
        time = (link["display_us"] + timing["offset_us"]) / 1000 - removed
        return [time+bounds[0]-spread, time+bounds[1]+spread]

    def pose(i):
        draw = displays[i]
        eye, foot = draw["renderer"]["camera"]["eye"], draw["foot"]
        require(math.dist(eye, [foot[0], foot[1]+1.65, foot[2]]) < .0001, "camera disagrees with drawn foot")
        prior = [r for r in rows if order(r)["ordinal"] <= draw["ordinal"]]
        require(prior and prior[-1]["doneUnixMs"] <= frames[i][1], "draw predates acknowledgement")
        confirmed = ack(prior[-1])
        return dict(index=i, presentation_from_restore_ms=shown(i), foot=foot, eye=eye, latest_ack=confirmed,
                    horizontal_delta_m=audit["horizontal"](foot, confirmed["feet"]))

    def after_ack(row):
        i = next(i for i, d in enumerate(displays) if d["ordinal"] >= order(row)["ordinal"])
        require(i > 0 and displays[i-1]["ordinal"] < order(row)["ordinal"], "missing previous draw")
        return dict(ack=ack(row), first_draw=pose(i))

    # A pre-cut draw may still be in the compositor queue at restoration.
    candidates = [i for i, link in enumerate(links) if "display_us" in link and shown(i)[1] >= 0]
    require(candidates and candidates[0] > 0, "missing restoration bracket")
    first = candidates[0]
    require(shown(first-1)[1] < 0 and shown(first)[0] >= 0, "ambiguous first presentation")
    crossings = []
    drain = None
    for phase, press in zip(positions["phases"], client["presses"], strict=True):
        rev, seq = phase["opening"], phase["press_to_crossing_input_seq"]
        samples = {s["seq"]: s for s in phase["samples"]}
        row = next(r for r in rows if int(r["seq"]) >= seq)
        sample = samples[int(row["seq"])]
        require(sample["panel"] == "Open" and sample["reg_m"] > 0 and sample["ack_accepted"],
                "missing acknowledged crossing")
        direction = 1 if rev == 1 else -1
        hinge = client["hinge"]

        def offset(foot, axis):
            return sum((foot[k]-hinge[k])*v for k, v in zip((0, 2), axis, strict=True))

        # A smoothed camera can still be on the near side at the ACK draw.
        stations = [(i, direction*offset(draw["foot"], client["normalXZ"]))
                    for i, draw in enumerate(displays)
                    if press["downAtUnixMs"] <= frames[i][1] < press["upAtUnixMs"]]
        require(stations and stations[0][1] < 0 and stations[-1][1] > 0, "missing drawn crossing")
        index = next(i for i, station in stations if station > 0)
        for i in (index-1, index):
            require(.15 < offset(displays[i]["foot"], client["alongXZ"]) < client["width"]-.15,
                    "draw crossed outside the door")
            shown(i)
        if rev == 3 and ordinary:
            def station(foot):
                return direction*offset(foot, client["normalXZ"])

            drain = reopening(trace, rows, states[3], index, station, order, authority)
            if drain:
                display = (links[index]["display_us"]+timing["offset_us"])/1000
                release = next(r for r in rows if int(r["seq"]) == drain["last_closed_input"])
                evidence = movement_evidence(rows, states[3], station, seq, frames[index][1],
                                             [display-spread, display+spread], bounds, release["doneUnixMs"])
                if evidence:
                    by_seq = {int(r["seq"]): r for r in rows}
                    ack(by_seq[evidence["anchor_seq"]])
                    if evidence["moving_acks"]:
                        first_move = by_seq[evidence["moving_acks"][0]["seq"]]
                        evidence["first_delivery"] = delivery(first_move)
                        evidence["first_following_draw"] = after_ack(first_move)["first_draw"]
                    for item in evidence["moving_acks"]:
                        receipt = by_seq[item["seq"]]
                        confirmed = ack(receipt)
                        item["regional_panel"] = confirmed["panel"]
                        applied_ms = confirmed["applied_from_restore_ms"]+removed
                        prepared = int(receipt["packet"]["preparedUs"])/1000
                        require(applied_ms <= prepared and receipt["packet"]["session"] == session,
                                "movement packet predates application or changed session")
                        item["step_age_ms"] = [receipt["doneUnixMs"]+b-applied_ms for b in bounds]
                        item["draws"] = []
                        for draw in drain["draws"]:
                            if draw["applied"] != item["seq"]:
                                continue
                            at = frames[draw["index"]][1]
                            age = [at+b-prepared for b in bounds]
                            require(at >= receipt["doneUnixMs"], "draw before movement receipt")
                            during = displays[draw["index"]]["ordinal"] < order(release)["ordinal"]
                            steps = projection_steps(age, item["admitted_steps"]) if during else 0
                            item["draws"].append(dict(index=draw["index"], age_ms=age,
                                before_release=during, drawn_m=draw["drawn_m"], projection_steps=steps))
                drain["movement"] = evidence
        applied = authority[actor, seq][0]-removed
        crossings.append(dict(side=phase["side"], revision=rev, regional_seq=seq,
                              delivery=delivery(row), regional_from_restore_ms=applied, checked_acks=phase["delivered_acks"],
                              presentation_minus_regional_ms=[t-applied for t in shown(index)],
                              first_far_side=pose(index), **after_ack(row)))
    resumed = next(r for r in rows if r["atUnixMs"] + bounds[1] >= removed)
    require(resumed["atUnixMs"] + bounds[0] > removed, "ambiguous first ACK after restoration")
    adopted = next(r for r in rows if r["revision"] == "3" and r["open"])
    require(adopted["atUnixMs"]+bounds[0] > removed, "opening precedes restoration")
    require(states[3]["atUnixMs"] <= adopted["atUnixMs"] < states[4]["atUnixMs"], "ACK outside opening")
    result = dict(crossings=crossings, return_history=drain, first_presentation=pose(first),
                  first_resumed_ack=after_ack(resumed),first_open_ack=after_ack(adopted))
    if follow:
        # Multiple receipts may share a draw. Keep the ordinal of the
        # newest receipt rather than crediting every callback with a frame.
        if drain:
            receipts = {int(r["seq"]): r for r in rows}
            for item in drain["history"]:
                row = receipts[item["seq"]]
                i = next(i for i,d in enumerate(displays) if d["ordinal"] >= order(row)["ordinal"])
                require(row["doneUnixMs"] <= frames[i][1], "replay overlaps following draw")
                item["next_draw"] = dict(index=i, latest_seq=max(int(r["seq"]) for r in rows
                    if order(r)["ordinal"] <= displays[i]["ordinal"]))
                if "display_us" in links[i]:
                    elapsed = (links[i]["display_us"]+timing["offset_us"])/1000-row["atUnixMs"]
                    require(elapsed-spread >= row["doneUnixMs"]-row["atUnixMs"], "presentation before replay")
                    item["next_draw"]["from_callback_ms"] = [elapsed-spread, elapsed+spread]
        n = int(resumed["seq"])+1
        covering = next(r for r in rows if int(r["seq"]) >= n)
        confirmed = after_ack(covering)
        applied,tick,_,_ = authority[actor,n]
        i = confirmed["first_draw"]["index"]
        at,done = covering["atUnixMs"],covering["doneUnixMs"]
        start,end = displays[i]["renderer"]["start"],displays[i]["renderer"]["end"]
        shown_at = (links[i]["display_us"]+timing["offset_us"])/1000
        require(applied <= authority[actor,int(covering["seq"])][0] and
                at <= done <= frames[i][1] <= start <= end <= shown_at-spread, "unordered command presentation")
        result["command_confirmation"] = dict(**confirmed,seq=n,tick=tick,delivery=delivery(covering),
            callback_from_resumed_ms=at-resumed["atUnixMs"],reconcile_ms=done-at,
            done_to_draw_ms=frames[i][1]-done,draw_to_render_end_ms=end-frames[i][1],
            render_end_to_display_ms=[shown_at-end+v for v in (-spread,spread)],
            callback_to_display_ms=[shown_at-at+v for v in (-spread,spread)],
            application_to_display_ms=[shown_at-applied+bounds[0]-spread,shown_at-applied+bounds[1]+spread])
    return result


def sender_intervals(prepared_us, pop_us, constructed_us, request_ms, read_ms, clock):
    """Retain the sign if the browser requested its read before construction."""
    lo, hi = constructed_us
    require(prepared_us <= pop_us <= lo <= hi and request_ms <= read_ms
            and clock[0] <= clock[1] and lo/1000 <= read_ms+clock[1],
            "inconsistent sender clock")
    return dict(prepare_to_pop_ms=(pop_us-prepared_us)/1000,
                pop_to_construction_ms=[(t-pop_us)/1000 for t in constructed_us],
                prepare_to_construction_ms=[(t-prepared_us)/1000 for t in constructed_us],
                construction_to_request_ms=[request_ms+clock[0]-hi/1000, request_ms+clock[1]-lo/1000],
                construction_to_read_ms=[max(0, read_ms+clock[0]-hi/1000), read_ms+clock[1]-lo/1000])


def construction_bounds(samples, offers, observations):
    """Bracket all matching fragment ranks, including possible older discards."""
    first = samples[offers["candidate_offers"][0]-1]
    last = samples[offers["candidate_offers"][-1]-1]
    earliest = first["accepted_before"]+1-offers["prior_discards_upper"]
    latest = last["accepted_before"]+1
    require(1 <= earliest <= latest, "inconsistent datagram ranks")
    lo, hi = offers["constructed_unix_us"]
    # A counter is read somewhere inside the corresponding lock interval.
    # An earlier count rules out construction before the start of that read.
    for start, end, count in observations:
        if count < earliest:
            lo = max(lo, start)
        if count >= latest:
            hi = min(hi, end)
    require(lo <= hi, "no possible datagram construction rank")
    return [lo, hi]


def visitor_actors(log, sessions, walker, fields):
    """Match the two UI roles to the gateway identities without guessing entity IDs."""
    require(set(sessions) == {"operator", "walker"} and len(set(sessions.values())) == 2,
            "ambiguous visitor sessions")
    actors = {session: set() for session in sessions.values()}
    with log.open() as source:
        for line in source:
            if "osage_input_timing:" not in line or 'stage="gateway"' not in line:
                continue
            row = dict(fields.findall(line))
            if row["session"] in actors:
                actors[row["session"]].add(row["actor"])
    require(all(len(ids) == 1 for ids in actors.values()), "missing or changed gateway identity")
    result = {role: next(iter(actors[session])) for role, session in sessions.items()}
    require(result["walker"] == walker and result["operator"] != walker, "wrong gateway visitor")
    return result


def presentation_candidates(times, at, clock, spread):
    """Bound the last visible frame on the host clock at both alignment extremes."""
    first = bisect_right(times, at-clock[1]-spread)-1
    last = bisect_right(times, at-clock[0]+spread)-1
    require(0 <= first <= last < len(times) and times[-1]+clock[0]-spread > at,
            "incomplete display coverage")
    return range(first, last+1)


def input_stages(applied, head, at, admissions, possible, certain):
    counts = dict(admitted=0, gateway=0, ambiguous=0, before_gateway=0)
    for seq in range(applied+1, head+1):
        if admissions.get(seq, math.inf) <= at:
            stage = "admitted"
        elif certain.get(seq, math.inf) <= at:
            stage = "gateway"
        elif possible.get(seq, math.inf) <= at:
            stage = "ambiguous"
        else:
            stage = "before_gateway"
        counts[stage] += 1
    return counts


def offered_count(commands, at_ms):
    """Bound how many distinct commands had entered a browser write call."""
    return [sum(r["offered_ms"] is not None and r["offered_ms"][i] <= at_ms for r in commands)
            for i in (1, 0)]


def lead_replay(fifo, log, client, trace, timing, regional, restore, clock, reference):
    """Join the first second's 24-command prediction lead to regional and presented feet."""
    actor, session = client["actor"], client["sessions"]["walker"]
    admissions, _, _, _, gateway = fifo["regional"](log, actor, session)
    writes = [r for r in trace["walkWrites"] if r["message"] == 2 and r["actor"] == actor]
    require(writes and all(r["component"] == client["walk_steps_type"] and not r.get("threw") for r in writes)
            and len({(w["realm"], w["connection"]) for w in writes}) == 1
            and writes[-1]["atUnixMs"]+clock[0] >= restore+1000, "missing movement offers")
    _, possible, certain = fifo["packet_ranges"](writes, gateway, clock[0], writes[-1]["atUnixMs"]+clock[0])
    events = sorted(trace["steps"]+trace["acks"], key=lambda r: r["doneUnixMs"])
    times = [r["doneUnixMs"] for r in events]
    hints = {int(r["seq"]): int(r["admittedThrough"]) for r in trace["acks"]
             if r["accepted"] and "admittedThrough" in r}
    applied_times = [r[0] for r in regional]
    displays = trace["walkDisplays"]
    links = timing["presented"]
    if any("display_us" not in row for row in links):
        return None
    stamps = [(row["display_us"]+timing["offset_us"])/1000 for row in links]
    spread = timing["spread_us"]/1000
    nx, nz = client["normalXZ"]
    samples, sequences = [], {}
    for i in range(60):
        at = restore+i*1000/60
        _, foot, applied = regional[bisect_right(applied_times, at)-1]

        def lead(position):
            return (foot[0]-position[0])*nx+(foot[2]-position[2])*nz

        lo = bisect_right(times, at-clock[1])-1
        hi = bisect_right(times, at-clock[0])
        require(lo >= 0 and lo < hi, "missing predictor before sample")
        candidates = events[bisect_left(times, times[lo]):hi]
        ahead = [r for r in candidates if int(r.get("headSeq", r["seq"])) == applied+24
                 and lead(r["after"]) > .10]
        if not ahead:
            continue
        indices = presentation_candidates(stamps, at, clock, spread)
        camera, errors = [], []
        for j in indices:
            eye = displays[j]["renderer"]["camera"]["eye"]
            drawn = displays[j]["foot"]
            require(math.dist(eye, [drawn[0], drawn[1]+1.65, drawn[2]]) < .0001,
                    "camera disagrees with visible foot")
            camera.append(lead(drawn))
            errors.append(audit["horizontal"](drawn, foot))
        head = applied+24
        stages = input_stages(applied, head, at, admissions, possible, certain)
        local = {int((r.get("window") or r["drawOrder"])["applied"]) for r in ahead}
        samples.append(dict(index=i, certain=len(ahead)==len(candidates), applied=applied, head=head,
                            confirmed=[dict(seq=n, admitted_through=hints.get(n)) for n in sorted(local)],
                            camera_error_m=[min(errors), max(errors)],
                            stages=stages, draws=[indices.start, indices.stop-1],
                            camera_lead_m=[min(camera), max(camera)]))
        for n in range(applied+1, head+1):
            if n in sequences:
                continue
            offer = next((w["atUnixMs"] for w in writes if int(w["first"]) <= n <= int(w["last"])), None)
            sequences[n] = dict(seq=n, offered_ms=None if offer is None else [offer+c-restore for c in clock],
                                gateway_possible_ms=possible[n]-restore if n in possible else None,
                                gateway_certain_ms=certain[n]-restore if n in certain else None,
                                admitted_ms=admissions[n]-restore if n in admissions else None)
        commands = [sequences[n] for n in range(applied+1, head+1)]
        samples[-1]["offered_count"] = offered_count(commands, i*1000/60)
    require([sum(r["certain"] for r in samples), len(samples)] == reference["ahead_over_10_cm_at_24"],
            "lead sample count mismatch")
    return dict(samples=samples, commands=list(sequences.values()))


def limited_foot(draw, ack, batch, at, clock, station):
    """Cap forward travel using only the accepted pose and its saved replay."""
    hint = ack.get("admittedThrough")
    if hint is None:
        return draw, 0
    applied, head = int(ack["seq"]), int(ack["headSeq"])
    require(applied <= int(hint) <= head and len(batch) == head-applied,
            "inconsistent camera admission window")
    prepared = int(ack["packet"]["preparedUs"])/1000
    age = [at+c-prepared for c in clock]
    count = projection_steps(age, int(hint)-applied)
    limit = batch[count-1]["after"] if count else ack["feet"]
    return (limit if station(draw) > station(limit) else draw), count


def camera_gates(ack, at, clock):
    """Separate a per-frame freshness check from a per-ACK drain horizon."""
    prepared = int(ack["packet"]["preparedUs"])/1000
    received = ack["doneUnixMs"]
    require(received <= at and prepared <= received+clock[1], "invalid admission timing")
    pending = int(ack["headSeq"])-int(ack["seq"])
    return dict(fresh=prepared <= at+clock[0] and at+clock[1]-prepared <= 100,
                window=received+clock[1]-prepared <= pending*1000/60)


def admission_covers_draw(ack, at, clock):
    """Can the admitted inputs span the elapsed time since preparation?"""
    hint = ack.get("admittedThrough")
    if hint is None:
        return False
    count = int(hint)-int(ack["seq"])
    age = at-int(ack["packet"]["preparedUs"])/1000
    return count > 0 and 0 <= age+clock[0] and age+clock[1] <= count*1000/60


def camera_scores(path, stamps, regional, restore, end, clock, spread, station):
    """Score positions at presentation, keeping clock uncertainty and held images."""
    start = presentation_candidates(stamps, restore, clock, spread).start
    stop = presentation_candidates(stamps, end, clock, spread).stop
    region_times = [r[0] for r in regional]
    require(region_times[0] <= restore and start < stop-1, "incomplete camera interval")
    errors, leads = [], []
    i = 0
    while (at := restore+i*1000/60) < end:
        foot = regional[bisect_right(region_times, at)-1][1]
        indices = presentation_candidates(stamps, at, clock, spread)
        distances = [audit["horizontal"](path[j], foot) for j in indices]
        errors.append([min(distances), max(distances)])
        offsets = [station(path[j])-station(foot) for j in indices]
        leads.append([min(offsets), max(offsets)])
        i += 1

    def metrics(values):
        low, high = zip(*leads[:len(values)])
        return dict(samples=len(values),
                    ahead_over_10_cm=[sum(x > .1 for x in col) for col in (low, high)],
                    behind_over_10_cm=[sum(x < -.1 for x in col) for col in (high, low)],
                    p95_m=[audit["stats"](column)["p95"] for column in zip(*values)],
                    over_10_cm=[sum(x > .1 for x in column) for column in zip(*values)])

    jumps = [(audit["horizontal"](path[j-1], path[j]), j) for j in range(start+1, stop)]
    peak, index = max(jumps)
    cross = next((j for j in range(start, stop) if station(path[j]) > 0), None)
    return dict(first_second=metrics(errors[:60]), held=metrics(errors),
                peak_jump_m=peak, peak_jump_draw=index, jumps_over_10_cm=sum(d > .1 for d, _ in jumps),
                crossing_draw=cross, crossing_ms=None if cross is None else
                [stamps[cross]+clock[0]-spread-restore, stamps[cross]+clock[1]+spread-restore])


def presentation_pairs(stamps, returns, at, clock, spread):
    """Match both schedules at one possible browser time, including exact boundaries."""
    measured = presentation_candidates(stamps, at, clock, spread)
    submitted = presentation_candidates(returns, at, clock, 0)
    pairs = []
    for i in measured:
        for j in submitted:
            # At a boundary the new frame wins. The clock interval is closed
            # while the two frame intervals exclude their right endpoint.
            low = max(at-clock[1], stamps[i]-spread, returns[j])
            if (i <= j and low <= at-clock[0] and
                    low < min(stamps[i+1]+spread, returns[j+1])):
                pairs.append((i, j))
    require(pairs, "no common presentation and return time")
    return pairs


def return_replay(path, returns, first, last, stamps, regional, restore, end, clock, spread, station):
    """Change presentation timing alone. Never borrow a later completed draw."""
    require(len(path) == len(returns) == len(stamps) and 0 < first <= last < len(path)
            and all(a < b for a,b in zip(returns, returns[1:]))
            and all(a < b for a,b in zip(stamps, stamps[1:]))
            and all(r <= t+spread for r,t in zip(returns, stamps, strict=True)),
            "invalid draw return timeline")
    positions = [station(p) for p in path]
    region_times = [r[0] for r in regional]
    require(region_times and region_times[0] <= restore, "missing regional history")
    totals = {}
    sample = 0
    while (at := restore+sample*1000/60) < end:
        actual = station(regional[bisect_right(region_times, at)-1][1])
        cases = []
        for i,j in presentation_pairs(stamps, returns, at, clock, spread):
            require(j <= last, "draw return beyond open interval")
            old, new = positions[i]-actual, positions[j]-actual
            late = old < -.1
            remains = late and new < -.1
            # From the currently displayed position each later callback
            # can add at most 10 cm under the bounded policy.
            enough = old+.1*(j-i) >= -.1
            cases.append(dict(measured_late=late, return_late=new < -.1,
                measured_ahead=old > .1, return_ahead=new > .1,
                removed=late and new >= -.1, recovered=late and abs(new) <= .1,
                overshot=late and new > .1, new_lead=old <= .1 and new > .1,
                new_lag=not late and new < -.1, remains=remains,
                before_open=remains and j < first,
                no_new_draw=remains and j >= first and i == j,
                insufficient_draws=remains and j >= first and i < j and not enough,
                different_position=remains and j >= first and i < j and enough))
        for key in cases[0]:
            counts = totals.setdefault(key, [0, 0])
            counts[0] += all(case[key] for case in cases)
            counts[1] += any(case[key] for case in cases)
        sample += 1
    return dict(samples=sample, **totals)


def ordinary_delay(trace, ordinary, stamps, regional, restore, end, clock, spread, station, *, residual=None):
    """Compare the same held sample across callback, draw and presentation boundaries."""
    def ordinal(row):
        return (row.get("window") or row["drawOrder"])["ordinal"]

    events = sorted(trace["steps"]+trace["acks"], key=ordinal)
    times = [r["doneUnixMs"] for r in events]
    require(events and all(ordinal(r) == k+1 for k,r in enumerate(events)) and
            all(a <= b for a,b in zip(times, times[1:])) and
            all(a["after"] == b["before"] for a,b in zip(events, events[1:])),
            "broken predictor history")
    accepted, ack = [], None
    for row in events:
        if row.get("accepted"):
            ack = row
        accepted.append(ack)
    returns = [row[2] for row in trace["walkFrames"]]
    draws = [d["ordinal"]-1 for d in trace["walkDisplays"]]
    require(len(draws) == len(stamps) == len(ordinary) == len(returns) and
            all(a <= b for a,b in zip(draws, draws[1:])), "broken draw history")
    region_times = [r[0] for r in regional]
    require(region_times and region_times[0] <= restore, "missing initial region position")
    totals = {}
    sample = 0
    while (at := restore+sample*1000/60) < end:
        actual = station(regional[bisect_right(region_times, at)-1][1])
        cases = []
        for i,j in presentation_pairs(stamps, returns, at, clock, spread):
            # One possible browser instant must explain all three indices.
            low = max(at-clock[1], stamps[i]-spread, returns[j])
            stop = min(stamps[i+1]+spread, returns[j+1])
            require(0 <= draws[i] <= draws[j] < len(events) and
                    times[draws[i]] <= trace["walkFrames"][i][1] and
                    times[draws[j]] <= trace["walkFrames"][j][1], "draw predates predictor")
            for k in range(bisect_right(times, low)-1, bisect_right(times, at-clock[0])):
                require(k >= 0, "missing predictor coverage")
                if times[k] >= stop or (k+1 < len(events) and times[k+1] <= max(times[k], low)):
                    continue
                require(k >= draws[j] and accepted[k] is not None, "missing accepted pose")
                # Positive offsets are ahead of the region along the door normal.
                positions = dict(visible=ordinary[i], returned=ordinary[j],
                                 unsmoothed=events[draws[i]]["after"], raw_return=events[draws[j]]["after"],
                                 predicted=events[k]["after"], acknowledged=accepted[k]["feet"])
                offsets = {key:station(foot)-actual for key,foot in positions.items()}
                late = offsets["visible"] < -.1
                flags = {}
                for key, value in offsets.items():
                    flags[key+"_late"] = value < -.1
                    flags[key+"_ahead"] = value > .1
                    flags[key+"_recovered"] = late and abs(value) <= .1
                    flags[key+"_new_lead"] = offsets["visible"] <= .1 and value > .1
                # Disjoint first exit from lag. An overshoot is never counted as a recovery.
                pending = late
                for stage,key in (("presentation","returned"), ("smoothing","raw_return"),
                                  ("draw_wait","predicted")):
                    flags[stage] = pending and abs(offsets[key]) <= .1
                    flags[stage+"_overshot"] = pending and offsets[key] > .1
                    pending = pending and offsets[key] < -.1
                flags["stale_pose"] = pending and offsets["acknowledged"] < -.1
                flags["prediction_only"] = pending and offsets["acknowledged"] >= -.1
                cases.append(flags)
        require(cases, "no aligned predictor sample")
        if residual is not None and any(case["stale_pose"] for case in cases):
            residual.append((sample, at, all(case["stale_pose"] for case in cases)))
        for key in cases[0]:
            counts = totals.setdefault(key, [0, 0])
            counts[0] += all(case[key] for case in cases)
            counts[1] += any(case[key] for case in cases)
        sample += 1
    return dict(samples=sample, **totals)


def capped_chord(previous, target, budget=.1):
    distance = audit["horizontal"](previous, target)
    if distance <= budget:
        return target
    # Round inward at world coordinates near 150 m.
    return [a+(b-a)*(budget-1e-12)/distance for a,b in zip(previous, target, strict=True)]


def panel_release(targets, stamps, first, release, close, station, budget, crossing_limit=None, confirmed=None,
                  *, catchup=None, speculative=False):
    """Limit each open draw through drain completion, then finish the pending correction."""
    require(0 < first < release < close <= len(targets) == len(stamps) and budget > 0
            and all(a < b for a,b in zip(stamps[first-1:close-1],stamps[first:close])),
            "incomplete panel release interval")
    path, boosted, accelerated = targets.copy(), [], []
    crossed = False
    for i in range(first, close):
        allowance = budget
        if crossing_limit is not None and not crossed and confirmed and i in confirmed:
            start, end = station(path[i-1]), station(targets[i])
            goal = min(end, station(confirmed[i]))
            if start <= 0 < goal:
                # Extra travel may reach the latest confirmed station, up to
                # one centimetre past the plane, on the current chord only.
                length = audit["horizontal"](path[i-1],targets[i])
                needed = length*(min(.01,goal)-start)/(end-start)
                if budget < needed <= crossing_limit:
                    allowance = needed
                    boosted.append(i)
        if crossed and catchup and (speculative or confirmed and i in confirmed):
            start, end = station(path[i-1]), station(targets[i])
            goal = end if speculative else min(end, station(confirmed[i]))
            if goal > start:
                # Extra travel must stop at the confirmed projection on this
                # chord, including when the path is oblique to the doorway.
                length = audit["horizontal"](path[i-1], targets[i])
                allowance = max(budget, min(catchup, length*(goal-start)/(end-start)))
                if allowance > budget:
                    accelerated.append(i)
        path[i] = capped_chord(path[i-1], targets[i], allowance)
        crossed |= station(path[i]) > 0
        if i >= release and path[i] == targets[i]:
            break
    else:
        raise ValueError("panel release still behind at closure")
    last = i
    changed = [i for i in range(first,last+1) if path[i] != targets[i]]
    stable = changed[-1]+1 if changed else first
    match = next(i for i in range(first,last+1) if path[i] == targets[i])
    peak, index = max((audit["horizontal"](path[i-1],path[i]),i) for i in range(first,last+1))
    require(peak <= max(crossing_limit or budget, catchup or budget)+1e-10 and station(path[first-1]) < 0,
            "invalid panel release chord")

    def crossing(points):
        return next((i for i in range(first,close) if station(points[i]) > 0), None)

    base, cross = crossing(targets), crossing(path)
    require(base is not None and cross is not None, "missing panel release crossing")
    return path, dict(budget_m=budget, crossing_limit_m=crossing_limit, boosted=boosted,
                      catchup_m=catchup, speculative=speculative, accelerated=accelerated,
                      first=first, last=last, release_draw=release,
                      first_step_m=audit["horizontal"](path[first-1],path[first]),
                      peak_step_m=peak, peak_draw=index, changed=changed,
                      peak_lag_m=max((audit["horizontal"](targets[i],path[i]) for i in changed), default=0),
                      first_match_draw=match, first_match_ms=stamps[match]-stamps[first],
                      stable_draw=stable, stable_ms=stamps[stable]-stamps[first],
                      crossing_draw=cross, crossing_delay_ms=stamps[cross]-stamps[base])


def confirmed_lag_bound(targets, path, score, station, latest, budget=.1):
    """Optimistic progress from the crossing, allowing unlimited confirmed catch-up."""
    cross = score["crossing_draw"]
    reach = station(path[cross])
    rows = []
    for i in range(cross, score["last"]+1):
        target = station(targets[i])
        confirmed = station(latest[i]) if i in latest else None
        if i > cross:
            # A unit normal gains at most the ordinary step or the latest
            # confirmed station. A retreat cannot improve this upper bound.
            reach = max(reach+budget, confirmed if confirmed is not None else reach)
        require(station(path[i]) <= reach+1e-8, "confirmed progress exceeded bound")
        rows.append(dict(draw=i, target_m=target, confirmed_m=confirmed, reach_m=reach,
                         lag_floor_m=max(0,target-reach), actual_m=audit["horizontal"](targets[i],path[i])))
    critical = max(rows,key=lambda row:row["lag_floor_m"])
    return dict(peak_floor_m=critical["lag_floor_m"], critical_draw=critical["draw"], rows=rows)


def crossing_progress(trace, regional, score, stamps, clock, spread):
    """Separate the next regional input from receipt of a newer accepted pose."""
    cross = score["crossing_draw"]
    ordinal = trace["walkDisplays"][cross]["ordinal"]
    accepted = [a for a in trace["acks"] if a["accepted"]]
    prior = [a for a in accepted if (a.get("window") or a["drawOrder"])["ordinal"] <= ordinal]
    require(prior, "missing crossing confirmation")
    ack = prior[-1]
    seq = int(ack["seq"])
    index = next(i for i,(_,_,n) in enumerate(regional) if n == seq)
    require(math.dist(regional[index][1],ack["feet"]) < .0001 and
            ack["doneUnixMs"] <= trace["walkFrames"][cross][1], "wrong regional crossing confirmation")
    evidence = dict(confirmed_seq=seq, admitted_through=ack.get("admittedThrough"),
                    pending=int(ack["headSeq"])-seq)
    if index+1 == len(regional):
        return evidence
    at, _, number = regional[index+1]
    require(number == seq+1, "missing next regional input")
    shown = stamps[score["stable_draw"]]
    evidence["next_input_after_stable_ms"] = [at-shown-clock[1]-spread, at-shown-clock[0]+spread]
    if len(accepted)>len(prior):
        following = accepted[len(prior)]
        require(int(following["seq"]) >= number, "nonadvancing crossing acknowledgement")
        ready = following["doneUnixMs"]
        evidence.update(next_ack_seq=int(following["seq"]),
                        callback_gap_ms=ready-ack["doneUnixMs"],
                        next_input_to_ack_ms=[ready+offset-at for offset in clock])
    return evidence


def check_live_release(draws, path, score, close):
    """Compare every proposal, budget and displayed foot through the open revision."""
    first, last = score["first"], score["last"]
    require(len(draws) == len(path) and first <= last < close <= len(path), "invalid live release interval")
    for i, draw in enumerate(draws):
        marker = draw.get("panelRelease", {})
        active = first <= i <= last
        require(marker.get("active") is active, f"wrong release interval at {i}")
        if "projected_draws" in score:
            require(marker.get("projected") is (i in score["projected_draws"]), f"wrong projection marker at {i}")
        else:
            require("projected" not in marker, "unexpected projection marker")
        expected = audit["horizontal"](path[i-1],path[i]) if i in score["boosted"] else .1
        require(abs(marker.get("budget", 0)-expected) < 1e-8, f"wrong release allowance at {i}")
        if first <= i < close:
            require(math.dist(draw["foot"],path[i]) < 1e-6, f"wrong live release foot at {i}")
    return dict(first=first, last=last, checked=close-first, boosted=score["boosted"],
                stable_draw=score["stable_draw"], crossing_draw=score["crossing_draw"])


def local_hints(poses, times):
    """Apply the shared-clock deadline using only the current accepted packet."""
    eligible = {}
    for i, pose in poses.items():
        ack = pose[0]
        prepared = int(ack["packet"]["preparedUs"])/1000
        count = int(ack["headSeq"])-int(ack["seq"])
        require(ack["doneUnixMs"] <= times[i], "decision before acknowledgement")
        if count > 0 and 0 < prepared <= ack["doneUnixMs"] and times[i]-prepared <= count*1000/60:
            eligible[i] = pose
    return eligible


TAIL_PATHS = ("empty", "empty_received", "empty_expiring", "catch_15", "catch_20", "catch_admitted",
              "catch_repeat", "catch_gap", "catch_either")


def empty_tail_path(ordinary, poses, first, last, release, station, *, limits=None, ceiling=.1,
                    trigger=None, confirmed=None, decisions=None):
    """Stop forward travel at a confirmed empty tail without pulling the eye backwards."""
    require(0 < first <= release <= last < len(ordinary), "invalid empty-tail interval")
    path = list(ordinary)
    holds = []
    boosted = []
    clipped = False
    require(trigger in (None, "repeat", "gap", "either"), "invalid catch-up trigger")
    matches = []
    for i in range(first, last+1):
        previous, target = path[i-1], ordinary[i]
        if i < release and i in poses and station(target) > station(previous):
            ack = poses[i][0]
            hint = ack.get("admittedThrough")
            if hint is not None and int(hint) == int(ack["seq"]) and station(ack["feet"]) < station(target):
                target = max((previous, ack["feet"]), key=station)
                holds.append(i)
        budget = .1
        forward = station(target) > station(previous)
        enough = confirmed is not None and i in confirmed and station(confirmed[i])-station(previous) >= ceiling
        enabled = (trigger is None or (trigger in ("repeat", "either") and clipped)
                   or (trigger in ("gap", "either") and enough))
        if enabled and limits and i in limits and forward:
            # A unit normal bounds the outward component of the longer chord.
            gap = station(limits[i])-station(previous)
            budget = max(.1, min(ceiling, gap))
        path[i] = capped_chord(previous, target, budget)
        # Reaching a held target clears the streak even if ordinary is farther away.
        clipped = forward and path[i] is not target
        if decisions is not None:
            decisions[i] = budget, clipped
        if audit["horizontal"](previous, path[i]) > .1:
            boosted.append(i)
        if i >= release and math.dist(ordinary[i], path[i]) <= 1e-6:
            matches.append(i)
    return path, dict(first=first, last_open=last, release_draw=release, holds=holds,
                      ceiling_m=ceiling, boosted=boosted,
                      release_lag_m=audit["horizontal"](path[release], ordinary[release]),
                      catchup_draw=matches[0] if matches else None,
                      final_lag_m=audit["horizontal"](path[last], ordinary[last]))


def earlier_motion(ordinary, poses, movement, bound, args):
    """Use only the current accepted pose and the admitted historical replay at each draw."""
    station = args[-1]
    first, last = bound["first"], bound["last_open"]
    deadline = bound["no_added_lag"]["to_draw"]
    path = list(ordinary)
    observations = []
    for i in range(first, last+1):
        target = ordinary[i]
        if i in poses:
            ack, age, steps, projected = poses[i]
            confirmed = ack["feet"]
            target = max((target, confirmed, projected), key=station)
            observations.append(dict(draw=i, seq=int(ack["seq"]), packet_tick=int(ack["packet"]["tick"]),
                age_ms=age, admitted_steps=None if ack.get("admittedThrough") is None else
                int(ack["admittedThrough"])-int(ack["seq"]), projected_steps=steps,
                ordinary_m=station(ordinary[i]), confirmed_m=station(confirmed), projected_m=station(projected),
                target_m=station(target)))
        path[i] = capped_chord(path[i-1], target)
    before = [r for r in observations if deadline is not None and r["draw"] < deadline]
    current = next((r for r in observations if r["draw"] == deadline), None)
    proof = dict(deadline_draw=deadline, current=current, prior=before,
                 confirmed_ahead=[r["draw"] for r in before if r["confirmed_m"] > r["ordinary_m"]+.0001],
                 projected_ahead=[r["draw"] for r in before if
                     r["projected_m"] > max(r["ordinary_m"], r["confirmed_m"])+.0001],
                 fresh=[r["draw"] for r in before if 0 <= r["age_ms"][0] <= r["age_ms"][1] <= 100],
                 target_stations={r["draw"]:r["target_m"] for r in observations})
    if movement and movement.get("moving_acks"):
        receipt = movement["moving_acks"][0]
        following = movement["first_following_draw"]
        require(following["latest_ack"]["seq"] >= receipt["seq"], "movement draw predates packet")
        proof["first_motion"] = dict(seq=receipt["seq"], packet_tick=movement["first_delivery"]["packet_tick"],
            draw=following["index"], displayed_seq=following["latest_ack"]["seq"])
        proof["last_moving_pose"] = next((r for r in reversed(before)
            if r["confirmed_m"] > movement["anchor_m"]+.0001), None)
    return path, dict(**camera_scores(path, *args), first=first, last_open=last, **proof)


def jump_bound(ordinary, first, stop, stamps, regional, restore, end, clock, spread, station):
    """Bound signed lag from the last closed draw, then construct a horizontal witness."""
    require(0 < first < stop <= len(ordinary) == len(stamps), "incomplete jump interval")
    path = list(ordinary)
    positions = [station(p) for p in ordinary]
    reach = positions.copy()
    unrestricted = positions.copy()
    clipped = []
    for i in range(first, stop):
        # A unit normal cannot gain more than the length of a horizontal chord.
        unrestricted[i] = unrestricted[i-1]+.1
        reach[i] = min(positions[i], reach[i-1]+.1)
        previous, target = path[i-1], ordinary[i]
        path[i] = capped_chord(previous, target)
        if path[i] is not target:
            clipped.append(i)
        require(station(path[i]) <= reach[i]+1e-10 and audit["horizontal"](previous, path[i]) <= .1,
                "jump witness exceeds ordinary progress or budget")

    region_times = [r[0] for r in regional]
    require(region_times and region_times[0] <= restore, "missing initial regional foot")
    counts = {name:[0, 0] for name in ("ordinary", "jump_only", "minimum", "added", "witness")}
    # For every deadline on draw j, any earlier ordinary foot k is an
    # upper bound on the starting position for the remaining j-k jumps.
    def required(j, goal):
        return max((max(0., (goal-positions[k])/(j-k)), k) for k in range(first-1, j))

    deadlines, samples, added_draws = {}, {}, {}
    mismatches = []
    sample = 0
    while (at := restore+sample*1000/60) < end:
        actual = station(regional[bisect_right(region_times, at)-1][1])
        candidates = presentation_candidates(stamps, at, clock, spread)
        require(candidates.stop <= stop, "held return extends beyond opening")
        flags = {name:[] for name in counts}
        for j in candidates:
            late = actual-positions[j] > .1
            forced = actual-reach[j] > .1
            observed = actual-station(path[j]) > .1
            if j >= first and not late and actual-.1 > deadlines.get(j, -math.inf):
                deadlines[j] = actual-.1
                samples[j] = at
            flags["ordinary"].append(late)
            flags["jump_only"].append(actual-unrestricted[j] > .1)
            flags["minimum"].append(forced)
            flags["added"].append(forced and not late)
            if forced and not late:
                added_draws[j] = added_draws.get(j, 0)+1
            flags["witness"].append(observed)
            if forced != observed:
                mismatches.append([sample, j])
        for name, values in flags.items():
            counts[name][0] += all(values)
            counts[name][1] += any(values)
        sample += 1
    score = camera_scores(path, stamps, regional, restore, end, clock, spread, station)
    require(score["held"]["behind_over_10_cm"] == counts["witness"], "inconsistent lag count")
    need, draw = max(((required(j, goal), j) for j, goal in deadlines.items()),
                     default=((0., None), None))
    crossing = next((j for j in range(first, stop) if positions[j] > 0), None)
    threshold = None if crossing is None else required(crossing, 0.)[0]
    return path, dict(**score, first=first, last_open=stop-1, initial_m=positions[first-1], clipped=clipped,
                      lag_samples=counts, possible_added_by_draw=added_draws, mismatches=mismatches, critical_sample_ms=samples.get(draw),
                      no_added_lag=dict(necessary_m=need[0], from_draw=need[1], to_draw=draw,
                                        goal_m=deadlines.get(draw)),
                      ordinary_crossing_draw=crossing, crossing_infimum_m=threshold)


def pace_camera(targets, times, held, release_draw, close_ms, station, max_steps, *, entry=False, confirmed=None):
    """Catch up from a held foot using only elapsed draw time and the current target."""
    require(len(targets) == len(times) and max_steps in (2, 4), "invalid camera pacing inputs")
    path, delayed, overrides = [], [], []
    carrying = False
    for i, (target, at) in enumerate(zip(targets, times)):
        previous = path[-1] if path else target
        dt = at-times[i-1] if i else 0
        require(dt >= 0, "camera clock regressed")
        # The entry control also paces the first changed draw. Never
        # carry an old correction through a closure or a retreat.
        enabled = (entry and i in held) or i-1 in held or carrying
        active = enabled and at < close_ms and station(target) > station(previous)
        distance = audit["horizontal"](previous, target)
        budget = min(max_steps*1.4/60, 2*1.4*dt/1000)
        carrying = active and distance > budget+1e-9
        if carrying:
            foot = [a+(b-a)*budget/distance for a,b in zip(previous, target, strict=True)]
            # A confirmed displacement can exceed the normal per-draw
            # budget. Never move beyond the original admission-limited target.
            floor = confirmed.get(i) if confirmed is not None else None
            if floor is not None and station(foot) < station(floor):
                foot = floor if station(floor) < station(target) else target
                overrides.append(i)
                carrying = foot is not target
            if carrying:
                delayed.append(dict(draw=i, jump_m=audit["horizontal"](previous, foot),
                                    lag_m=audit["horizontal"](foot, target)))
        else:
            foot = target
        path.append(foot)

    # Report the first rendered frame after the release ACK separately
    # from the first draw that fully catches up to the unpaced path.
    lag = {r["draw"]:r["lag_m"] for r in delayed}
    catchup = next((i for i in range(release_draw, len(path)) if i not in lag), None)
    return path, dict(delayed=delayed, overrides=overrides, peak_lag_m=max(lag.values(), default=0),
                      release_draw=release_draw, release_lag_m=lag.get(release_draw, 0),
                      catchup_draw=catchup)


def camera_replay(trace, timing, client, drain, regional, restore, release, clock, *, drain_only=False):
    """Offline counterfactual. Keep all original commands, callbacks and frame times."""
    if drain is None or any("display_us" not in r for r in timing["presented"]):
        return None
    opened, closed = trace["states"][3:5]
    head = drain["last_closed_input"]
    history = {r["seq"] for r in drain["history"]}
    rows = [r for r in trace["acks"] if r["accepted"]]
    orders = [(r.get("window") or r["drawOrder"])["ordinal"] for r in rows]
    batches = {}
    for step in trace["replays"]:
        batches.setdefault(step["ackSeq"], []).append(step)
    original, limited, changes = [], [], []
    gated = {"fresh": [], "window": []}
    hinge, normal = client["hinge"], client["normalXZ"]

    def station(foot):
        return sum((hinge[k]-foot[k])*v for k, v in zip((0, 2), normal, strict=True))

    chord = any("chord" in d for d in trace["walkDisplays"])
    expiry = any("expiry" in d for d in trace["walkDisplays"])
    combined = any(isinstance(d.get("expiry"), dict) and ("budget" in d["expiry"] or "clipped" in d["expiry"])
                   for d in trace["walkDisplays"])
    require(not expiry or chord, "expiry requires chord markers")
    live = chord or any("paced" in d for d in trace["walkDisplays"])
    confirmed, covered, poses, latest = {}, set(), {}, {}
    if live:
        draws = trace["walkDisplays"]
        def valid_marker(d):
            if chord:
                return type(d.get("chord")) is bool and "paced" not in d
            return isinstance(d.get("paced"), dict) and all(
                type(d["paced"].get(k)) is bool for k in ("anchor", "pace"))

        require(all(valid_marker(d) and len(d.get("ordinary", [])) == 3 and
                    all(math.isfinite(x) for x in d["ordinary"]) for d in draws),
                "incomplete paced page trace")
        ordinary = [d["ordinary"] for d in draws]
    for i, draw in enumerate(trace["walkDisplays"]):
        at = trace["walkFrames"][i][1]
        if expiry:
            marker = draw.get("expiry")
            require(isinstance(marker, dict) and type(marker.get("held")) is bool and
                    type(marker.get("at")) in (float, int) and trace["walkFrames"][i][0] <= marker["at"] <= at,
                    "invalid expiry decision")
            if combined:
                require(type(marker.get("budget")) in (float, int) and .1 <= marker["budget"] <= .15 and
                        type(marker.get("clipped")) is bool, "invalid combined marker")
        foot = draw["foot"]
        eye = draw["renderer"]["camera"]["eye"]
        require(math.dist(eye, [foot[0], foot[1]+1.65, foot[2]]) < .0001, "invalid presented camera")
        original.append(foot)
        if live:
            foot = ordinary[i]
        limited.append(foot)
        for path in gated.values():
            path.append(foot)
        j = bisect_right(orders, draw["ordinal"])-1
        if j < 0 or not opened["atUnixMs"] <= at < closed["atUnixMs"]:
            continue
        ack = rows[j]
        if (ack["doneUnixMs"] <= at and ack["open"] and ack["revision"] == opened["revision"]
                and ack["ownerEpoch"] == opened["ownerEpoch"]):
            latest[i] = ack["feet"]
        if int(ack["seq"]) not in history or int(ack["seq"]) >= head:
            continue
        require(ack["doneUnixMs"] <= at and int(ack["headSeq"]) == head and ack["open"]
                and ack["revision"] == opened["revision"] and ack["ownerEpoch"] == opened["ownerEpoch"],
                "camera replay outside accepted opening")
        target, steps = limited_foot(foot, ack, batches.get(ack["seq"], []), at, clock, station)
        projected = batches[ack["seq"]][steps-1]["after"] if steps else ack["feet"]
        age = [at+c-int(ack["packet"]["preparedUs"])/1000 for c in clock]
        poses[i] = ack, age, steps, projected
        gates = camera_gates(ack, at, clock)
        # Confirmed motion remains valid even when the remaining window
        # is too short for a new hold. It can only shorten an existing delay.
        if ack.get("admittedThrough") is not None:
            confirmed[i] = ack["feet"]
            if gates["window"] and admission_covers_draw(ack, at, clock):
                covered.add(i)
        if target != foot:
            limited[-1] = target
            for name, enabled in gates.items():
                if enabled:
                    gated[name][-1] = target
            changes.append(dict(draw=i, ack=int(ack["seq"]), steps=steps, **gates,
                                correction_m=audit["horizontal"](target, foot)))

    stamps = [(r["display_us"]+timing["offset_us"])/1000 for r in timing["presented"]]
    args = (stamps, regional, restore, release+clock[0], clock, timing["spread_us"]/1000, station)
    release_order = next(orders[i] for i,r in enumerate(rows) if int(r["seq"]) == head)
    release_draw = next(i for i,d in enumerate(trace["walkDisplays"]) if d["ordinal"] >= release_order)
    held = {r["draw"] for r in changes if r["window"]}
    times = [frame[1] for frame in trace["walkFrames"]]
    floor_path, floor_pacing = pace_camera(gated["window"], times, held, release_draw,
        closed["atUnixMs"], station, 4, entry=True, confirmed=confirmed)
    floor_score = dict(**camera_scores(floor_path, *args), **floor_pacing)
    # No extra simulated steps. Smooth toward the existing ordinary view
    # while the admitted tail spans the callback, keeping the entry trigger.
    baseline = ordinary if live else original
    require(abs(math.hypot(*normal)-1) < 1e-10, "jump bound requires a unit normal")
    bounded, bound = jump_bound(baseline, bisect_left(times, opened["atUnixMs"]),
                                bisect_left(times, closed["atUnixMs"]), *args)
    early_path, early = earlier_motion(baseline, poses, drain.get("movement"), bound, args)
    # Age at receipt is fixed for that ACK. The expiring arm rechecks
    # the same pending-duration budget at each draw without refreshing it.
    received = {i:pose for i,pose in poses.items() if camera_gates(pose[0], times[i], clock)["window"]}
    expiring = {i:pose for i,pose in received.items()
                if pose[1][1] <= (head-int(pose[0]["seq"]))*1000/60}
    decisions = [d["expiry"]["at"] for d in draws] if expiry else times
    local = local_hints(poses, decisions)
    admitted = latest.copy()
    for i, (ack, *_) in local.items():
        if ack.get("admittedThrough") is not None and int(ack["admittedThrough"]) == head:
            admitted[i] = baseline[i]
    empty_paths, empty_scores, combined_decisions = {}, {}, {}
    triggers = {"catch_repeat":"repeat", "catch_gap":"gap", "catch_either":"either"}
    for name, eligible, ceiling, limits in (
            ("empty", poses, .1, None), ("empty_received", received, .1, None),
            ("empty_expiring", expiring, .1, None), ("catch_15", local, .15, latest),
            ("catch_20", local, .2, latest), ("catch_admitted", local, .15, admitted),
            *((key, local, .15, admitted) for key in triggers)):
        path, score = empty_tail_path(baseline, eligible, bound["first"], bound["last_open"], release_draw,
                                      station, limits=limits, ceiling=ceiling,
                                      trigger=triggers.get(name), confirmed=latest,
                                      decisions=combined_decisions if combined and name == "catch_either" else None)
        score.update(camera_scores(path, *args))
        catchup = score["catchup_draw"]
        score["catchup_ms"] = None if catchup is None else stamps[catchup]-stamps[release_draw]
        empty_paths[name], empty_scores[name] = path, score
    returns = [row[2] for row in trace["walkFrames"]]
    early["at_return"] = {name:return_replay(path, returns, bound["first"], bound["last_open"], *args)
                          for name,path in (("recorded", original), ("bounded", bounded))}
    targets = [baseline[i] if i in covered else foot for i, foot in enumerate(gated["window"])]
    covered_path, coverage = pace_camera(targets, times, held, release_draw,
        closed["atUnixMs"], station, 4, entry=True, confirmed=confirmed)
    covered_score = dict(**camera_scores(covered_path, *args), **coverage, resumed=sorted(covered & held))
    if live:
        changed = [i for i,d in enumerate(draws) if math.dist(d["foot"], d["ordinary"]) > 1e-6]
        anchors = [i for i,d in enumerate(draws) if (d["chord"] if chord else d["paced"]["anchor"])]
        details = dict(clock_upper_ms=clock[1]) if chord else {}
        if chord:
            expected_path = bounded
            if expiry:
                # The page uses the local clock at the decision, before rendering.
                if combined:
                    expected_path, score = empty_paths["catch_either"], empty_scores["catch_either"]
                    for i, draw in enumerate(draws):
                        budget, clipped = combined_decisions.get(i, (.1, False))
                        marker = draw["expiry"]
                        require(abs(marker["budget"]-(budget if draw["chord"] else .1)) < 1e-8 and
                                marker["clipped"] == clipped, "wrong combined decision at draw "+str(i))
                    require(set(score["boosted"]) <= set(anchors), "inactive combined jump")
                    details.update(boosted=score["boosted"])
                else:
                    expected_path, score = empty_tail_path(baseline, local, bound["first"], bound["last_open"],
                                                           release_draw, station)
                holds = [i for i,d in enumerate(draws) if d["expiry"]["held"]]
                require(holds == score["holds"] and set(holds) <= set(anchors), "wrong expiry holds")
                details.update(holds=holds, conservative_error_m=max(map(math.dist, original, empty_paths["empty_expiring"])))
            errors = [math.dist(foot, expected) for foot,expected in zip(original, expected_path, strict=True)]
            require(anchors and all(draws[i]["chord"] for i in changed) and max(errors) < 1e-6,
                    "live chord differs from bounded replay")
        catchup = max(release_draw, changed[-1]+1 if changed else 0)
        require(catchup < len(draws) and trace["walkFrames"][catchup][1] < closed["atUnixMs"] and
                all(opened["atUnixMs"] <= trace["walkFrames"][i][1] < closed["atUnixMs"]
                    for i in changed+anchors), "unbounded paced page interval")
        # A later jump may start a second correction after release.
        # Distinguish the first match from the end of the last correction.
        changed_set = set(changed)
        first_match = next(i for i in range(release_draw, catchup+1) if i not in changed_set)
        return dict(live=dict(changed=changed, anchors=anchors, release_draw=release_draw,
                              first_match_draw=first_match, first_match_ms=stamps[first_match]-stamps[release_draw],
                              mode="combined" if combined else "expiring" if expiry else "chord" if chord else "paced", **details,
                              chord_error_m=max(errors) if chord else None,
                              catchup_draw=catchup, extra_presented_ms=stamps[catchup]-stamps[release_draw]),
                    recorded=camera_scores(original, *args), ordinary=camera_scores(ordinary, *args),
                    confirmed=floor_score, covered=covered_score, bounded=bound, early=early, **empty_scores,
                    paths=dict(recorded=original, ordinary=ordinary, confirmed=floor_path, covered=covered_path, bounded=bounded, early=early_path, **empty_paths))
    result = dict(changes=changes, recorded=camera_scores(original, *args), limited=camera_scores(limited, *args),
                  **{name: camera_scores(path, *args) for name, path in gated.items()})
    result.update(confirmed=floor_score, covered=covered_score, bounded=bound, early=early, **empty_scores)
    paths = dict(recorded=original, window=gated["window"], confirmed=floor_path, covered=covered_path, bounded=bounded, early=early_path, **empty_paths)
    for cap, entry in ((2, False), (4, False), (4, True)):
        path, pacing = pace_camera(gated["window"], times, held, release_draw,
                                   closed["atUnixMs"], station, cap, entry=entry)
        catchup = pacing["catchup_draw"]
        pacing["extra_presented_ms"] = None if catchup is None else stamps[catchup]-stamps[release_draw]
        pacing["crossing_delay_ms"] = None
        scores = camera_scores(path, *args)
        if scores["crossing_draw"] is not None and result["recorded"]["crossing_draw"] is not None:
            pacing["crossing_delay_ms"] = stamps[scores["crossing_draw"]]-stamps[result["recorded"]["crossing_draw"]]
        name = "paced_entry" if entry else f"paced_{cap}"
        paths[name] = path
        result[name] = dict(**scores, **pacing)
    if any("panelTarget" in d for d in trace["walkDisplays"]):
        first, close = (bisect_left(times,s["atUnixMs"]) for s in (opened,closed))
        draws = trace["walkDisplays"]
        live_release = any("panelRelease" in d for d in draws)
        projected = any("projected" in d.get("panelRelease",{}) for d in draws)
        targets = original.copy()
        targets[first:close] = [d["panelTarget"] for d in draws[first:close]]
        require(live_release or original == targets, "panel target changed while open")
        result["panel_target"] = camera_scores(targets,*args)
        result["panel_release"] = {}
        for cm, limit in ((8,None),(10,None),(12,None),(15,None),(10,15),(10,25)):
            name = f"release_{cm}" if limit is None else f"cross_{limit}"
            path, score = panel_release(targets, stamps, first, release_draw, close, station, cm/100,
                                        limit/100 if limit else None, latest)
            if live_release and not projected and name == "cross_25":
                result["live_release"] = check_live_release(draws,path,score,close)
            score["presentation"] = camera_scores(path,*args)
            result["panel_release"][name] = score
            paths[name] = path
        for name, ceiling, speculative in (("confirmed_15",.15,False),("confirmed_20",.20,False),
                                           ("speculative_15",.15,True)):
            path, score = panel_release(targets, stamps, first, release_draw, close, station, .1,
                                        .25, latest, catchup=ceiling, speculative=speculative)
            score["presentation"] = camera_scores(path,*args)
            result["panel_release"][name] = score
            paths[name] = path
        if projected:
            result["paths"] = paths
            projection_trials(result,trace,stamps,regional,release,clock,timing["spread_us"]/1000,station, drain_only=drain_only)
            trial = result["panel_release"]["project_3"]
            result["live_release"] = check_live_release(draws,paths["project_3"],trial,close)
            result["live_release"]["projection"] = trial["projected_draws"]
        reference = result["panel_release"]["cross_25"]
        if reference["crossing_draw"] <= reference["last"]:
            result["confirmed_lag"] = confirmed_lag_bound(targets, paths["cross_25"], reference, station, latest)
            if live_release and not projected:
                result["confirmed_lag"]["progress"] = crossing_progress(trace, regional, reference, stamps,
                                                                       clock, timing["spread_us"]/1000)
    result["paths"] = paths
    return result


def packet_window(frames, first, deadline, timing, read, clock):
    """Count prior callback opportunities at each stage of the same captured packet."""
    require(0 < first < deadline < len(frames) and clock[0] <= clock[1], "invalid packet window")
    low, high = timing["constructed_us"]
    ready = read["readUnixMs"]
    prepared = timing["prepared_us"]
    require(int(read["preparedUs"]) == prepared <= low <= high and low/1000 <= ready+clock[1],
            "inconsistent packet window")
    prepared_range = [prepared/1000-clock[1], prepared/1000-clock[0]]
    made = [low/1000-clock[1], high/1000-clock[0]]
    prior = frames[first:deadline]

    def stage(bounds):
        return dict(draws=[sum(row[0] >= bounds[1] for row in prior),
                           sum(row[1] >= bounds[0] for row in prior)],
                    relative_to_last_ms=[bounds[0]-prior[-1][1], bounds[1]-prior[-1][0]])

    return dict(prepared=stage(prepared_range), constructed=stage(made), read=stage([ready, ready]))


def construction_reach(packets, frames, ordinary, first, deadline, goal, clock, optimistic, *, at_preparation=False):
    """Allow any eligible prefix from any accepted packet, ignoring delivery and processing cost."""
    require(0 < first < deadline < len(frames) == len(ordinary) and clock[0] <= clock[1],
            "invalid construction replay interval")
    reach = ordinary[first-1]
    draws = []
    for i in range(first, deadline+1):
        low, high = frames[i][0]+clock[0], frames[i][1]+clock[1]
        require(low <= high, "reversed callback interval")
        best = ordinary[i]
        source = None
        for packet in packets:
            start, end = packet["constructed_ms"]
            prepared = packet["prepared_ms"]
            require(prepared <= start <= end, "invalid construction time")
            if at_preparation:
                start = end = prepared
            unavailable = start > high if optimistic else end > low
            if unavailable:
                continue
            # The optimistic interval may use the last instant before expiry.
            # It may never project a prefix before the packet could exist.
            age = [max(low, start)-prepared, high-prepared]
            if optimistic and age[0] <= 100:
                age = [min(100, age[1])]*2
            steps = projection_steps(age, packet["admitted"])
            for index, foot in enumerate(packet["stations"][:steps+1]):
                if foot > best:
                    best = foot
                    source = dict(seq=packet["seq"], tick=packet["tick"], steps=index)
        reach = min(best, reach+.1)
        draws.append(dict(draw=i, ordinary_m=ordinary[i], target_m=best, reach_m=reach, source=source))
    return dict(draws=draws, before_m=draws[-2]["reach_m"], at_m=reach,
                deficit_m=max(0., goal-reach), can_reach_plane=reach > 0)


def instant_reads(trace, client, drain, camera, history, queue, observations, replay, clock):
    """Link the complete accepted drain history to measured QUIC construction windows."""
    hinge, normal = client["hinge"], client["normalXZ"]

    def station(foot):
        return sum((hinge[k]-foot[k])*v for k, v in zip((0, 2), normal, strict=True))

    ordinary = [station(d.get("ordinary", d["foot"])) for d in trace["walkDisplays"]]
    batches = {}
    for step in trace["replays"]:
        batches.setdefault(int(step["ackSeq"]), []).append(station(step["after"]))
    rows = {int(r["seq"]):r for r in trace["acks"] if r["accepted"]}
    packets = []
    for entry in drain["history"]:
        seq = entry["seq"]
        row = rows[seq]
        packet = row["packet"]
        link = packet["read"]
        index = link["index"]
        require(0 <= index < len(history), "missing drain read")
        fragment = history[index]
        require(all(fragment[k] == v for k,v in link.items()) and
                all(fragment[k] == packet[k] for k in ("tick", "preparedUs")) and
                packet["session"] == client["sessions"]["walker"] and client["actor"] in fragment["transforms"],
                "changed drain packet")
        offers = replay["packetization"](queue, fragment, clock)
        ranks = construction_bounds(queue[0], offers, observations)
        constructed = replay["sampled_construction"](ranks, observations)
        admitted = int(row.get("admittedThrough", seq))-seq
        batch = batches.get(seq, [])
        require(0 <= admitted <= len(batch) == entry["pending"], "inconsistent admitted drain prefix")
        packets.append(dict(seq=seq, tick=int(packet["tick"]), prepared_ms=int(packet["preparedUs"])/1000,
                            constructed_ms=[t/1000 for t in constructed], admitted=admitted,
                            stations=[entry["regional_m"], *batch[:min(6, admitted)]]))
    bound = camera["bounded"]
    limit = bound["no_added_lag"]
    args = (packets, trace["walkFrames"], ordinary, bound["first"], limit["to_draw"], limit["goal_m"], clock)
    early = construction_reach(*args, True)
    late = construction_reach(*args, False)
    prepared = construction_reach(*args, True, at_preparation=True)
    require(all(a["reach_m"] <= b["reach_m"] <= c["reach_m"] for a,b,c in
                zip(late["draws"], early["draws"], prepared["draws"], strict=True)),
            "inverted construction bounds")
    return dict(packets=packets, optimistic=early, conservative=late, at_preparation=prepared)


def regional_progress(frames, regional, station, bound, reads, presentation, clock, spread):
    """Separate application, publication and display timing on the critical callback."""
    limit = bound["no_added_lag"]
    j, goal, sample = limit["to_draw"], limit["goal_m"], bound["critical_sample_ms"]
    times = [r[0] for r in regional]
    require(times and times == sorted(times) and clock[0] <= clock[1] and spread >= 0,
            "invalid regional timeline")

    def snapshot(at):
        index = bisect_right(times, at)-1
        require(index >= 0, "missing step before callback")
        applied, foot, seq = regional[index]
        return dict(seq=seq, station_m=station(foot), age_ms=at-applied)

    def interval(low, high):
        require(low <= high, "reversed regional interval")
        return [snapshot(low), snapshot(high)]

    def callback(i):
        return interval(frames[i][0]+clock[0], frames[i][1]+clock[1])

    deadline = snapshot(sample)
    require(abs(deadline["station_m"]-.1-goal) < 1e-8, "wrong critical sample")
    first = bound["first"]
    rows = reads["at_preparation"]["draws"]
    require([r["draw"] for r in rows] == list(range(first, j+1)), "incomplete preparation replay")
    # Keep the ordinary view and its optimistic prepared prefixes. Add
    # confirmed regional feet as soon as the region consumes each input.
    reach = None
    progress = []
    for row in rows:
        i = row["draw"]
        available = callback(i)
        target = max(row["target_m"], available[1]["station_m"])
        previous = bound["initial_m"] if reach is None else reach
        reach = min(previous+.1, target)
        require(reach+1e-9 >= row["reach_m"], "application replay lost prepared motion")
        progress.append(dict(draw=i, available=available, reach_m=reach, prepared_m=row["reach_m"]))
    visible_low = presentation+clock[0]-spread
    visible_high = min(sample, presentation+clock[1]+spread)
    stages = dict(previous=progress[-2]["available"], callback=progress[-1]["available"],
                  submitted=interval(frames[j][2]+clock[0], frames[j][2]+clock[1]),
                  presented=interval(visible_low, visible_high), sample=[deadline, deadline])
    movement = {}
    for a,b in zip(stages, list(stages)[1:]):
        left, right = stages[a], stages[b]
        movement[a+"_to_"+b] = [right[0]["station_m"]-left[1]["station_m"],
                                 right[1]["station_m"]-left[0]["station_m"]]
    remaining = max(0., goal-reach)
    prepared = reads["at_preparation"]["deficit_m"]
    constructed = reads["optimistic"]["deficit_m"]
    return dict(draws=progress, stages=stages, movement_m=movement,
                previous_to_callback_ms=[frames[j][0]-frames[j-1][1], frames[j][1]-frames[j-1][0]],
                callback_to_present_ms=[presentation-spread-frames[j][1], presentation+spread-frames[j][0]],
                present_to_sample_ms=[sample-visible_high, sample-visible_low],
                construction_m=constructed-prepared, publication_m=prepared-remaining, remaining_m=remaining)


def replacement_window(frames, stamps, clock, spread, bound, progress):
    """Could enough subsequent draws have returned before the critical sample?"""
    j = bound["no_added_lag"]["to_draw"]
    sample = bound["critical_sample_ms"]
    deficit = progress["remaining_m"]
    jumps = math.ceil(deficit/.1)
    if not jumps:
        return dict(required_draws=0)
    require(0 < j < len(frames) == len(stamps) and deficit > 0, "invalid replacement interval")
    result = dict(required_draws=jumps, candidates=[])
    for i in range(j+1, min(len(frames), j+jumps+1)):
        start, _, returned = frames[i][:3]
        require(start <= returned and stamps[i]+spread >= returned and stamps[i] > stamps[i-1],
                "inconsistent replacement timing")
        result["candidates"].append(dict(draw=i, within_opening=i <= bound["last_open"],
            start_minus_sample_ms=[start+b-sample for b in clock],
            return_minus_sample_ms=[returned+b-sample for b in clock],
            present_minus_sample_ms=[stamps[i]+clock[0]-spread-sample, stamps[i]+clock[1]+spread-sample]))
    return result


def residual_targets(regional, deadlines, station):
    """First step in the current contiguous run within 10 cm of the sampled region."""
    times = [r[0] for r in regional]
    require(times and times == sorted(times), "invalid regional order")
    for sample, at, certain in deadlines:
        last = bisect_right(times, at)-1
        require(last >= 0, "deadline before regional history")
        actual = station(regional[last][1])
        first = last
        while first and abs(station(regional[first-1][1])-actual) <= .1:
            first -= 1
        yield sample, at, certain, actual, regional[first][2], regional[last][2]


def deadline_counts(rows):
    """Count milestones definitely and possibly reached by the original deadline."""
    counts = {}
    for row in rows:
        for name, (lo, hi) in row["relative_ms"].items():
            require(lo <= hi, "inverted milestone bounds")
            pair = counts.setdefault(name, [0, 0])
            pair[0] += row["certain"] and hi <= 0
            pair[1] += lo <= 0
    return counts


def idle_construction(observations, start, end):
    """Equal counters prove no construction from the earlier read end to the later start."""
    spans = {}
    for before, after, count in observations:
        if before > end:
            break
        if after < start:
            continue
        lo, hi = spans.get(count, (after, before))
        spans[count] = min(lo, after), max(hi, before)
    lengths = [min(end, hi)-max(start, lo) for lo,hi in spans.values() if hi > lo]
    require(sum(lengths) <= end-start, "overlapping construction pauses")
    return dict(longest_ms=max(lengths, default=0)/1000,
                over_frame_ms=sum(t for t in lengths if t >= 1000000/30)/1000,
                over_frame_count=sum(t >= 1000000/30 for t in lengths))


def queue_prefix(samples, fit_suffix, *, unresolved=None):
    """Bound cumulative discards at exact space readings using adjacent frame counts."""
    counts = []
    end = next((r for r in reversed(samples) if r.get("available")), None)
    require(end is not None, "missing positive space reading")
    failure = {}
    fit = fit_suffix(samples, end, 0, allow_saturation=True, snapshots=counts, failure=failure)
    if fit is None and unresolved is not None:
        unresolved.update(reason="unresolved FIFO prefix", **failure)
        return None
    require(fit and len(counts) == end["offered"], f"unresolved FIFO prefix {failure}")
    accepted, snapshots = [], {}
    lower = 0
    for i, count in enumerate(counts):
        row = samples[i]
        if i and row["accepted_before"] > samples[i-1]["accepted_before"]:
            accepted.append(samples[i-1])
        require(len(accepted) == row["accepted_before"], "broken accepted offer count")
        if count is None or i+1 == len(samples):
            continue
        removed = len(accepted)-count
        lower = max(lower, removed-samples[i+1]["packetized"])
        snapshots[i] = dict(head=removed, pending=count, low=lower, high=removed-row["packetized"])
    upper = len(accepted)
    for snap in reversed(snapshots.values()):
        upper = min(upper, snap["high"])
        require(snap["low"] <= upper, "inconsistent FIFO removals")
        snap["high"] = upper
    return accepted, snapshots, fit["record_cost_bytes"]


def reader_window(samples, snapshots, start_us, end_us):
    indices = [i for i,r in enumerate(samples) if start_us <= r["before_us"] < end_us]
    exact = [i for i in indices if i in snapshots]
    require(exact and exact[0] == indices[0] and exact[-1] == indices[-1], "missing reader snapshots")
    a,b = (snapshots[i] for i in (exact[0],exact[-1]))
    return dict(offers=len(indices), exact=len(exact), peak_observed_pending=max(snapshots[i]["pending"] for i in exact),
                discarded=[max(0, b["low"]-a["high"]), b["high"]-a["low"]],
                constructed=samples[exact[-1]]["packetized"]-samples[exact[0]]["packetized"])


def eviction_orders(samples, prefix, observations, capacity, first, last, *, track=None, guard=None):
    """Enumerate FIFO removals between the first and last pre-offer space readings."""
    accepted, snaps, charge = prefix
    require(0 <= first < last and last+2 < len(samples) and
            all(i in snaps for i in range(first, last+2)), "incomplete eviction snapshots")
    enqueue = runpy.run_path(str(HERE / "walk_datagram_fifo.py"))["enqueue"]
    costs = {r["offered"]:r["bytes"]+charge for r in accepted}

    def pending(i):
        return tuple(r["offered"] for r in accepted[snaps[i]["head"]:samples[i]["accepted_before"]])

    def counts(i):
        low = max(samples[i]["packetized"], snaps[i]["head"]-snaps[i]["high"])
        high = min(samples[i+1]["packetized"], snaps[i]["head"]-snaps[i]["low"])
        return range(low, high+1)

    # The next snapshot can disambiguate construction at the last reading.
    # Exclude evictions by that last offer from the measured interval.
    require(track is None or guard is None, "conflicting FIFO probes")
    states = {(c, (), (c,(),(),()) if guard else None) for c in counts(first)}
    for i in range(first, last+1):
        row = samples[i]
        require(samples[i+1]["accepted_before"] == row["accepted_before"]+1,
                "failed offer in eviction window")
        queue, expected = pending(i), pending(i+1)
        low = max((n for _,end,n in observations if end < row["send_us"]), default=0)
        high = min((n for begin,_,n in observations if begin > row["after_us"]),
                   default=samples[i+1]["packetized"])
        following = set()
        for count, losses, rank in states:
            limit = min(high, samples[i+1]["packetized"], count+len(queue))
            for before in range(max(count, low), limit+1):
                offered, lost = enqueue(queue[before-count:], row["offered"], costs, capacity)
                if any(samples[n-1]["confirmed_read"] for n in lost):
                    continue
                trial = rank
                if guard and i < guard[0]:
                    _,fields,walker,reserves = guard
                    free = capacity-sum(costs[k] for k in offered)
                    reserve = reserves[i]
                    trial = (rank[0],)+tuple(
                        guarded_enqueue(history,offered,samples,fields,walker)
                        if not scale or (reserve is not None and free >= scale*reserve) else history
                        for scale,history in enumerate(rank[1:]))
                for after in counts(i+1):
                    if before <= after <= before+len(offered) and offered[after-before:] == expected:
                        extra = tuple((n, i) for n in lost) if i < last else ()
                        position = trial
                        if track is not None and i < last:
                            if track in queue[:before-count]:
                                position = count+1+queue.index(track)
                            elif track in offered[:after-before]:
                                position = before+1+offered.index(track)
                        following.add((after, losses+extra, position))
        require(following, "no compatible FIFO eviction order at offer "+str(row["offered"]))
        states = following
    if track is not None or guard:
        return {(rank, losses) for _, losses, rank in states}
    return {losses for _, losses, _ in states}


def pose_removal(samples, prefix, observations, publication):
    """Follow one accepted pose until an exact FIFO head has passed it."""
    _, snaps, _ = prefix
    offer = publication["offered"]
    first = offer-1
    row = samples[first]
    last = next((i for i in range(first+1, len(samples))
                 if i in snaps and snaps[i]["head"] > row["accepted_before"]), None)
    require(last is not None, "missing pose removal snapshot")
    paths = eviction_orders(samples, prefix, observations, samples[0]["available"], first, last,
                            track=offer)
    ranks = {rank for rank,_ in paths}
    unseen = publication["receipt"] == "unseen"
    if not unseen:
        ranks.discard(None)
        require(ranks, "received evicted pose")
    result = dict(removed_by_offer=last+1, eviction_possible=None in ranks,
                  construction_ranks=sorted(ranks-{None}))
    if result["construction_ranks"]:
        older = prefix[0][snaps[first]["head"]:row["accepted_before"]]
        result["older_at_space_read"] = [r["offered"] for r in older]
        result["older_bytes"] = sum(r["bytes"]+prefix[2] for r in older)
        # A younger offer may be evicted after this pose leaves. Count
        # only records already present at the pre-offer space reading.
        alternatives = sorted({(rank, tuple((n,i+1) for n,i in losses if n < offer))
                               for rank,losses in paths if rank is not None})
        result["surviving_paths"] = [dict(rank=rank,
            evictions=[dict(victim=n,by=cause) for n,cause in lost],
            constructed_older=[r["offered"] for r in older if r["offered"] not in {n for n,_ in lost}])
            for rank,lost in alternatives]
        low, high = min(result["construction_ranks"]), max(result["construction_ranks"])
        start, end = row["send_us"], samples[last]["send_us"]
        for before, after, count in observations:
            if count < low:
                start = max(start, before)
            if count >= high:
                end = min(end, after)
        require(start <= end, "inconsistent pose construction clock")
        result.update(constructed_us=[start,end], queue_ms=[(t-row["send_us"])/1000 for t in (start,end)])
    return result


def eviction_coverage(samples, orders, history, actors, clock, restored_us):
    """Report only observed transforms. An absent fragment has unknown contents."""
    require(orders and clock[0] <= clock[1], "missing eviction orders or clock")
    ids = [{n for n,_ in path} for path in orders]
    certain, possible = set.intersection(*ids), set.union(*ids)
    observed = [r for r in history if "tick" in r]
    require(all(a["readUnixMs"] <= b["readUnixMs"] for a,b in zip(observed, observed[1:])),
            "unordered visitor reads")
    rows = []
    for n in sorted(possible):
        row = samples[n-1]
        causes = [samples[i] for path in orders for offer,i in path if offer == n]
        start, end = min(c["send_us"] for c in causes), max(c["after_us"] for c in causes)
        tick = row["tick"]
        same = [r for r in observed if int(r["tick"]) == tick and int(r["preparedUs"]) == row["prepared_us"]]
        visitors = {}
        for role, actor in actors.items():
            present = next((r for r in same if actor in r["transforms"]), None)
            newer = next((r for r in observed if int(r["tick"]) > tick and actor in r["transforms"]), None)
            visitors[role] = dict(same_tick_read=present["index"] if present else None)
            if newer:
                visitors[role].update(next_tick=int(newer["tick"]), next_read=newer["index"],
                    from_eviction_ms=[newer["readUnixMs"]+clock[0]-end/1000,
                                      newer["readUnixMs"]+clock[1]-start/1000],
                    from_preparation_ms=[newer["readUnixMs"]+c-row["prepared_us"]/1000 for c in clock])
        rows.append(dict(offer=n, tick=tick, part=row["part"], payload_bytes=row["bytes"],
                         certain=n in certain, before_restore=row["send_us"] < restored_us,
                         eviction_offers=sorted({c["offered"] for c in causes}),
                         surviving_reads=[r["index"] for r in same], visitors=visitors))
    return dict(orders=len(orders), discarded=[min(map(len, ids)), max(map(len, ids))],
                certain=len(certain), possible=len(possible), rows=rows)


def offered_fields(log, session, samples, charges, *, costs=None):
    """Match the post-encoding roster to the queue and independent size trace."""
    pattern = re.compile(r"osage_datagram_fields: session=(\d+) offered=(\d+) tick=(\d+) "
                         r"prepared_us=(\d+) bytes=(\d+) fields=([0-9a-f,:]*)$")
    fields = {}
    with log.open() as source:
        for line in source:
            if "osage_datagram_fields:" not in line:
                continue
            match = pattern.search(line.rstrip())
            require(match is not None, "malformed component trace")
            if match[1] != str(session):
                continue
            n, tick, prepared, size = map(int, match.groups()[1:5])
            require(1 <= n <= len(samples) and n not in fields, "invalid field offer number")
            row = samples[n-1]
            require((n, tick, prepared, size) == (row["offered"], row["tick"], row["prepared_us"], row["bytes"]),
                    "component trace does not match offer")
            roster, transforms, total = {}, {}, 0
            for field in match[6].split(","):
                parts = field.split(":")
                require(len(parts) == 4 and re.fullmatch("[0-9a-f]{64}", parts[3]), "invalid field fingerprint")
                entity, kind, cost = map(int, parts[:3])
                require(cost > 0 and (entity, kind) not in roster, "duplicate or invalid field")
                total += cost
                roster[entity, kind] = parts[3]
                if costs is not None:
                    costs.setdefault(n,{})[entity,kind] = cost
                if kind == 1:
                    transforms[entity] = cost
            require(total < size and charges[n] == (transforms, len(roster)-len(transforms)),
                    "inconsistent component charges")
            fields[n] = roster
    require(len(fields) == len(samples), "incomplete component trace")
    return fields


def component_reads(offers, fields, history, actors, acks):
    """Link encoded state offers to observed fragments and local pose decisions."""
    callbacks = {}
    for ack in acks:
        link = ack["packet"].get("read", {})
        if "index" not in link:
            continue
        index = link["index"]
        require(0 <= index < len(history) and index not in callbacks and ack["actor"] == actors["walker"] and
                all(ack["packet"][key] == history[index][key] for key in ("tick", "preparedUs")) and
                all(history[index][key] == value for key,value in link.items()), "unmatched field callback")
        callbacks[index] = ack
    for read in history:
        if "tick" not in read:
            continue
        tick = int(read["tick"])
        candidates = offers.get((tick, int(read["preparedUs"]), read["bytes"]), [])
        require(len(candidates) == 1, "ambiguous component receipt")
        roster = fields[candidates[0]["offered"]]
        ids = sorted(str(entity) for entity, kind in roster if kind == 1)
        require(ids == sorted(read["transforms"]), "received transform roster mismatch")
        # The Paris door schema assigns component 13 to WalkPose.
        if read["index"] in callbacks:
            require((int(actors["walker"]), 13) in roster, "callback without walker pose")
        yield candidates[0]["offered"],read,callbacks.get(read["index"])


def passer_at_draw(row, keys, history, frame_times, transforms):
    """Report the latest transform ticks read before the next recorded draw."""
    item = dict(offer=row["offer"],changed=[key[0] for key in keys])
    if not row["read"]:
        item["status"] = "unread"
        return item
    at = history[row["read"]["index"]]["readUnixMs"]
    i = bisect_left(frame_times,at)
    if i == len(frame_times) or frame_times[i] == at:
        item["status"] = "no draw" if i == len(frame_times) else "tied"
        return item
    item.update(status="observed",draw=i,latest=[],uncertain=[])
    for key in keys:
        tick = row["tick"]
        if any(t < frame_times[i] and n > tick for t,n,_ in transforms[key]):
            continue
        ambiguous = any(t <= frame_times[i] and n >= tick and other != row["offer"]
                        for t,n,other in transforms[key])
        item["uncertain" if ambiguous else "latest"].append(key[0])
    return item


def walker_repeats(queue, fields, history, actors, acks, origin, frame_times):
    """Compare consecutive walker offers across the restoration boundary."""
    samples, offers = queue
    walker = int(actors["walker"])
    pose,transform = (walker,13),(walker,1)
    visitors = set(map(int,actors.values()))
    require(all(a <= b for a,b in zip(frame_times,frame_times[1:])), "unordered walker repeat frames")
    reads,transforms = {},{}
    for n,read,ack in component_reads(offers,fields,history,actors,acks):
        for key in fields[n]:
            if key[1] == 1 and key[0] not in visitors:
                transforms.setdefault(key,[]).append((read["readUnixMs"],int(read["tick"]),n))
        if pose not in fields[n]:
            continue
        require(n not in reads, "duplicate walker repeat read")
        reads[n] = dict(index=read["index"],callback="absent" if ack is None else
                        "accepted" if ack["accepted"] else "ignored",seq=int(ack["seq"]) if ack else None)
    end = origin+1000000
    require(samples[0]["after_us"] < origin and samples[-1]["before_us"] >= end,
            "incomplete walker repeat window")
    rows = []
    previous = first = earliest_read = None
    copies = 0
    latest = {}
    for sample in samples:
        if sample["before_us"] >= end:
            break
        require(sample["after_us"] < (origin if sample["before_us"] < origin else end),
                "offer straddles walker repeat window")
        n = sample["offered"]
        current = fields[n]
        if pose in current:
            repeated = previous is not None and current[pose] == fields[previous][pose]
            same_transform = previous is not None and transform in current and current[transform] == fields[previous].get(transform)
            copies = copies+1 if repeated and same_transform else 0
            if not repeated:
                first,earliest_read = n,None
            receipt = reads.get(n)
            if sample["before_us"] >= origin:
                require(previous is not None, "missing preceding walker offer")
                prior = fields[previous]
                changed = sorted(key for key in current if latest.get(key) != current[key])
                passers = [key for key in changed if key[1] == 1 and key[0] not in visitors]
                rows.append(dict(offer=n,tick=sample["tick"],previous=previous,first=first,
                    pose_repeat=repeated,transform_repeat=same_transform,
                    pair_offset=copies,same_components=current == prior,
                    changed=changed,
                    read=receipt,prior_copy_read=earliest_read))
                rows[-1]["passers"] = passer_at_draw(rows[-1],passers,history,frame_times,transforms)
            if receipt and (earliest_read is None or receipt["index"] < earliest_read):
                earliest_read = receipt["index"]
            previous = n
        latest.update(current)
    require(rows, "missing walker recovery offers")
    return rows


def omitted_bytes(size, charge):
    """Remove repeated values and reprice the field-5 StateDatagram length."""
    def width(n):
        return max(1,(n.bit_length()+6)//7)
    for length in range(1,6):
        inner = size-1-length
        if inner >= charge and width(inner) == length:
            return charge+length-width(inner-charge)
    raise ValueError("invalid state envelope or component charge")


def walker_refresh(samples, rows, costs, walker, origin):
    """Screen periodic copies under fixed fragment boundaries and recorded reads."""
    window = [s for s in samples if origin <= s["before_us"] < origin+1000000]
    eligible = [r for r in rows if r["pair_offset"]]
    price = {}
    for row in eligible:
        n = row["offer"]
        size = samples[n-1]["bytes"]
        transform,pose = (costs[n][int(walker),k] for k in (1,13))
        require(transform > 0 and pose > 0, "missing walker charge")
        price[n] = (omitted_bytes(size,transform),omitted_bytes(size,transform+pose))

    def screen(period, phase):
        # The first copy of each new pair always survives, even away from phase zero.
        removed = [r for r in eligible if not period or r["pair_offset"]%period != phase]
        ids = {r["offer"] for r in removed}
        lost = []
        for row in removed:
            read = row["read"]
            if not read or read["callback"] != "accepted":
                continue
            later = [r["read"]["index"] for r in rows if r["first"] == row["first"] and
                     r["offer"] not in ids and r["read"] and r["read"]["index"] > read["index"]]
            lost.append(dict(offer=row["offer"],seq=read["seq"],next_retained_read=min(later,default=None)))
        return dict(period=period,phase=phase,omitted=len(ids),offers=sorted(ids),
                    transform_bytes=sum(price[n][0] for n in ids),pair_bytes=sum(price[n][1] for n in ids),
                    accepted_removed=lost)

    return dict(offered_bytes=sum(s["bytes"] for s in window),ceiling=screen(0,0),
                periodic=[screen(period,phase) for period in (2,3,4,8) for phase in range(period)])


def transform_replay(queue, fields, history, actors, acks, frames, refresh, rows):
    """Hold reads fixed and omit only the controlled walker's transform."""
    actor = int(actors["walker"])
    transform,pose = (actor,1),(actor,13)
    cohort = {r["offer"] for r in rows}
    events = []
    for n,read,ack in component_reads(queue[1],fields,history,actors,acks):
        if transform in fields[n] or pose in fields[n]:
            events.append((read["readUnixMs"],n,int(read["tick"]),ack))
    require(all(a[0] <= b[0] for a,b in zip(events,events[1:])) and
            all(a <= b for a,b in zip(frames,frames[1:])), "unordered transform replay")

    def simulate(omit):
        current = None
        high = pose_tick = -1
        callbacks,states = [],[]
        for at,n,tick,ack in events:
            if pose in fields[n] and tick >= pose_tick:
                pose_tick = tick
                if n in cohort:
                    callbacks.append(n)
            if transform not in fields[n] or n in omit or tick < high:
                continue
            high,current = tick,n
            states.append((at,current))
        return callbacks,states

    baseline,states = simulate(set())
    recorded = [n for _,n,_,ack in events if n in cohort and ack is not None]
    require(baseline == recorded, "walker callback order differs from tick replay")
    original = {n for _,n in states}
    def tick(n):
        return queue[0][n-1]["tick"]

    def compare(option):
        callbacks,trial = simulate(set(option["offers"]))
        require(callbacks == baseline, "transform omission changed walker callbacks")
        late = [n for _,n in trial if n not in original]
        base_times = [at for at,_ in states]
        trial_times = [at for at,_ in trial]
        stale,tied,lagging = [],[],0
        for i,at in enumerate(frames):
            a,b = bisect_left(base_times,at),bisect_left(trial_times,at)
            if (a < len(states) and base_times[a] == at) or (b < len(trial) and trial_times[b] == at):
                tied.append(i)
                continue
            if not a:
                continue
            left,right = states[a-1][1],trial[b-1][1] if b else None
            if left == right:
                continue
            if right is None or tick(right) < tick(left):
                lagging += 1
            if right is None or fields[left][transform] != fields[right][transform]:
                stale.append(dict(draw=i,original=left,trial=right))
        return dict(extra_late_reads=late,lagging_draws=lagging,different_draws=stale,tied_draws=tied,
                    final_equal=not states or bool(trial and
                    fields[states[-1][1]][transform] == fields[trial[-1][1]][transform]))

    for option in [refresh["ceiling"]]+refresh["periodic"]:
        option["transform_replay"] = compare(option)
    refresh["pose_callbacks"] = recorded


def field_replacements(queue, fields, history, coverage, actors, clock, acks=()):
    """Classify the first strictly newer received value of every evicted field."""
    samples, offers = queue
    received, callbacks = {}, {}
    checked = 0
    for offer,read,callback in component_reads(offers,fields,history,actors,acks):
        checked += 1
        if callback is not None:
            callbacks[read["index"]] = callback
        for key,fingerprint in fields[offer].items():
            received.setdefault(key, []).append((int(read["tick"]), read, fingerprint))

    rows, counts = [], {}
    roles = {int(entity):role for role,entity in actors.items()}
    for victim in coverage["rows"]:
        n, tick = victim["offer"], victim["tick"]
        causes = [samples[k-1] for k in victim["eviction_offers"]]
        start, end = min(c["send_us"] for c in causes), max(c["after_us"] for c in causes)
        for key, fingerprint in fields[n].items():
            entity, kind = key
            role = roles.get(entity, "other")
            values = received.get(key, [])
            require(all(t != tick for t,_,_ in values), "evicted field also received at same tick")
            newer = next((v for v in values if v[0] > tick), None)
            state = "absent" if newer is None else "repeated" if newer[2] == fingerprint else "superseded"
            record = dict(offer=n, tick=tick, entity=entity, kind=kind, role=role, state=state,
                          certain=victim["certain"], before_restore=victim["before_restore"])
            if newer:
                later, read, _ = newer
                record.update(next_tick=later, next_read=read["index"],
                              from_eviction_ms=[read["readUnixMs"]+clock[0]-end/1000,
                                                read["readUnixMs"]+clock[1]-start/1000])
            if role == "walker" and kind == 13 and newer:
                callback = callbacks.get(record["next_read"])
                record["callback"] = ("absent" if callback is None else
                                      "accepted" if callback["accepted"] else "ignored")
                if callback is not None:
                    record.update(seq=int(callback["seq"]), previous_applied=int(callback["previousApplied"]))
            if role in actors and kind == 1:
                visitor = victim["visitors"][role]
                require(visitor["same_tick_read"] is None and
                        visitor.get("next_read") == record.get("next_read"), "visitor replacement mismatch")
            rows.append(record)
            bucket = counts.setdefault(f"{role}/{kind}", dict(absent=0, repeated=0, superseded=0))
            bucket[state] += 1
    return dict(offers=len(fields), checked_reads=checked, possible_occurrences=counts, rows=rows)


def resumed_motion(fields, authority, actor, resumed):
    """Match changed pairs to the first accepted sequence and its first displayed draw."""
    ack, draw = resumed["ack"], resumed["first_draw"]
    seq = ack["seq"]
    steps = {}
    for (visitor, number), (_, tick, _, _) in authority.items():
        if visitor == actor:
            steps[tick] = max(number, steps.get(tick, 0))
    ticks = sorted(steps)

    def at(tick):
        i = bisect_right(ticks, tick)-1
        require(i >= 0, "missing regional pose history")
        return steps[ticks[i]]

    changed = [r for r in fields["rows"] if r["role"] == "walker" and r["certain"]
               and r["state"] == "superseded"]
    pairs = {(r["offer"], r["tick"], r["next_read"]) for r in changed if r["kind"] == 1}
    matches = []
    for pose in changed:
        if (pose["kind"] != 13 or pose.get("callback") != "accepted" or pose["seq"] != seq
                or (pose["offer"], pose["tick"], pose["next_read"]) not in pairs):
            continue
        prior = pose["previous_applied"]
        end = at(pose["tick"])
        require(prior < seq and end < seq == at(pose["next_tick"]) and
                math.dist(authority[actor, seq][3], ack["feet"]) < .0001, "inconsistent resumed sequence")
        if end <= prior:
            continue
        start = at(pose["tick"]-1)
        feet = authority[actor, end][3]
        movement = audit["horizontal"](authority[actor, start][3], feet)
        matches.append(dict(offer=pose["offer"], tick=pose["tick"], regional_seq=end,
                            tick_motion_m=movement, to_resumed_m=audit["horizontal"](feet, ack["feet"]),
                            read=pose["next_read"], packet_tick=pose["next_tick"], previous_applied=prior))
    return dict(matches=matches, moving_offers=[m["offer"] for m in matches if m["tick_motion_m"] > .0001],
                seq=seq, first_draw=draw["index"], latest_at_draw=draw["latest_ack"]["seq"],
                presentation_from_restore_ms=draw["presentation_from_restore_ms"],
                drawn_from_resumed_m=audit["horizontal"](draw["foot"], ack["feet"]))


def require_moving_recovery(motion):
    require(motion["moving_offers"] and motion["seq"] == motion["latest_at_draw"],
            "no moving eviction linked to the first resumed draw")


def fragment_backlog(samples, prefix, observations, candidate, constructed, restore_us):
    """Count the earlier records still pending just before this successful offer."""
    accepted, snapshots, charge = prefix
    i = candidate["offered"]-1
    require(i in snapshots and candidate["accepted_before"] < len(accepted)
            and accepted[candidate["accepted_before"]] == candidate, "unresolved fragment offer")
    start = snapshots[i]
    ahead = accepted[start["head"]:candidate["accepted_before"]]
    require(all(r["tick"] <= candidate["tick"] for r in ahead), "out-of-order queued state")
    require(sum(r["bytes"]+charge for r in ahead) == samples[0]["available"]-candidate["available"],
            "wrong queued payload")
    # This fragment was received. Before it leaves, only older records can be discarded.
    rank = candidate["accepted_before"]+1
    j = next((k for k in range(i+1, len(samples)) if k in snapshots and snapshots[k]["head"] >= rank), None)
    require(j is not None, "missing queue departure")
    previous = snapshots[max(k for k in range(i,j) if k in snapshots)]
    upper = min(snapshots[j]["high"]-start["low"], len(ahead)-sum(r["confirmed_read"] for r in ahead))
    lower = max(0, previous["low"]-start["high"])
    require(lower <= upper, "discarded delivered fragment")
    return dict(offer=i+1, tick=candidate["tick"], part=candidate["part"], pending=len(ahead),
                payload_bytes=sum(r["bytes"] for r in ahead),
                older_tick=sum(r["tick"] < candidate["tick"] for r in ahead),
                before_restore=sum(r["send_us"] < restore_us for r in ahead),
                discarded_before=[start["low"],start["high"]], discarded_ahead=[lower,upper],
                constructed_ahead=[len(ahead)-upper,len(ahead)-lower],
                pauses=idle_construction(observations, candidate["after_us"], max(candidate["after_us"],constructed[0])))


def residual_packets(deadlines, regional, authority, station, trace, session, actor, events,
                     history, queue, observations, replay, clock, *, backlog=None):
    """Follow qualifying regional steps to the first accepted packet covering them."""
    ticks = {}
    for _, _, seq in regional:
        ticks[authority[actor, seq][1]] = seq
    tick_order = sorted(ticks)
    rows = []
    acks = [r for r in trace["acks"] if r["accepted"]]
    linked = {}

    def delivered(row):
        packet = row["packet"]
        link = packet["read"]
        index = link["index"]
        require(0 <= index < len(history), "missing residual read")
        fragment = history[index]
        seq, tick = int(row["seq"]), int(packet["tick"])
        applied, step_tick, _, foot = authority[actor, seq]
        last_tick = bisect_right(tick_order, tick)-1
        require(row["actor"] == actor and packet["session"] == row["session"] == session and
                actor in fragment["transforms"] and all(fragment[k] == v for k,v in link.items()) and
                all(fragment[k] == packet[k] for k in ("tick", "preparedUs")) and
                math.dist(row["feet"], foot) < .0001 and last_tick >= 0 and
                ticks[tick_order[last_tick]] == seq and step_tick <= tick,
                "unmatched residual packet")
        if index not in linked:
            offers = replay["packetization"](queue, fragment, clock)
            ranks = construction_bounds(queue[0], offers, observations)
            candidates = [queue[0][n-1] for n in offers["candidate_offers"]]
            queued = [min(s["send_us"] for s in candidates), max(s["after_us"] for s in candidates)]
            linked[index] = queued, replay["sampled_construction"](ranks, observations)
            if backlog is not None:
                prefix, restore_us, fragments = backlog
                fragments[index] = [fragment_backlog(queue[0], prefix, observations, candidate,
                                                     linked[index][1], restore_us) for candidate in candidates]
        queued, constructed = linked[index]
        built = [t/1000 for t in constructed]
        prepared = int(packet["preparedUs"])/1000
        require(applied <= prepared <= fragment["pop_ms"] <= queued[0]/1000 <= built[1] and
                built[0] <= link["readUnixMs"]+clock[1] and link["readUnixMs"] <=
                packet["receivedUnixMs"] <= row["atUnixMs"] <= row["doneUnixMs"], "invalid residual timing")
        return dict(packet_prepared=prepared, packet_pop=fragment["pop_ms"],
                    quic_offer=[t/1000 for t in queued], constructed=built,
                    **{key:[value+c for c in clock] for key,value in (
                        ("requested", link["requestedUnixMs"]), ("read", link["readUnixMs"]),
                        ("dispatch", packet["receivedUnixMs"]), ("accepted", row["doneUnixMs"]))})

    for sample, at, certain, actual, first, last in residual_targets(regional, deadlines, station):
        applied, tick, _, _ = authority[actor, first]
        final = ticks[tick]
        finished, _, _, foot = authority[actor, final]
        stages = dict(applied=applied, tick_last_step=finished)
        key = (int(session), tick, "state", 0)
        if (key, "offer") in events:
            before, after, prepared = events[key, "offer"]
            require(finished <= prepared/1000 <= before/1000 <= after/1000, "invalid target offer")
            stages.update(prepared=prepared/1000, offered=[before/1000, after/1000])
            if (key, "pop") in events:
                pop, _, source = events[key, "pop"]
                require(source == prepared and before <= pop and (key, "failed") not in events,
                        "invalid target pop")
                stages["popped"] = pop/1000
        item = dict(sample=sample, certain=certain, deadline_ms=at, first_seq=first, sampled_seq=last,
                    tick=tick, tick_last_seq=final, tick_in_range=abs(station(foot)-actual) <= .1)
        row = next((r for r in acks if int(r["seq"]) >= first and station(r["feet"]) >= actual-.1), None)
        if row is not None:
            stages.update(delivered(row))
            item.update(accepted_seq=int(row["seq"]), accepted_tick=int(row["packet"]["tick"]),
                        read_index=row["packet"]["read"]["index"], overshot=station(row["feet"])-actual > .1)
        item["relative_ms"] = {k:[x-at for x in (v if isinstance(v, list) else [v, v])]
                               for k,v in stages.items()}
        rows.append(item)
    return dict(samples=len(rows), by_deadline=deadline_counts(rows), packets=len(linked), rows=rows)


def opening_delivery(client, trace, timing, result, restored, clock, stream):
    """Separate the reliable change from the first reconciled open pose and both presentations."""
    state = trace["states"][3]
    change, = [r for r in client["states"]["walker"] if r["revision"] == "3"]
    commit, = [r["committed_ms"] for r in result["revisions"] if r["revision"] == 3 and r["open"]]
    require(change["message"] == "componentChanged" and change["entity"] == client["entity"]
            and change["epoch"] == state["ownerEpoch"] and change["owner"] == client["owner"]
            and change["open"] and change["atUnixMs"] == client["clicks"][2]["walkerObservedAtUnixMs"]
            and change["atUnixMs"] <= state["atUnixMs"], "inconsistent opening notification")
    receipt = result["first_open_ack"]
    ack,draw = receipt["ack"],receipt["first_draw"]
    row, = [r for r in trace["acks"] if r["accepted"] and int(r["seq"]) == ack["seq"]]
    packet = row["packet"]
    link = packet["read"]
    event = trace["datagramReads"][link["index"]]
    require(ack["panel"] == draw["latest_ack"]["panel"] == "Open" and
            draw["latest_ack"]["local_revision"] == 3 and packet["session"] == result["session"]
            and link["lane"] == "wt-datagram" and all(event[k] == v for k,v in link.items())
            and all(event[k] == packet[k] for k in ("tick","preparedUs"))
            and client["actor"] in event["transforms"], "unmatched opening pose")
    read = stream(change,link["connection"],commit,clock)
    require(read is not None, "missing opening stream receipt")
    completed,observed = read["completed"],state["atUnixMs"]
    first = result["opening_transition"]["first_open_draw"]
    matched = draw["index"]
    prepared = int(packet["preparedUs"])/1000
    require(first <= matched and observed <= row["atUnixMs"] <= row["doneUnixMs"] <= trace["walkFrames"][matched][1]
            and prepared >= restored+ack["applied_from_restore_ms"] and prepared <= link["readUnixMs"]+clock[1]
            and link["requestedUnixMs"] <= link["readUnixMs"] <= packet["receivedUnixMs"] <= row["atUnixMs"],
            "invalid opening delivery order")
    def relative(at):
        return [at+c-restored for c in clock]
    def frame(i):
        item = timing["presented"][i]
        require(item["index"] == i, "misaligned opening frame")
        return (item["display_us"]+timing["offset_us"])/1000
    spread = timing["spread_us"]/1000
    def delay(i,at):
        d = frame(i)-at
        require(d >= spread, "opening presentation precedes draw")
        return [d-spread,d+spread]
    prior = [r for r in trace["datagramReads"] if r["readUnixMs"] < completed
             and r["connection"] == link["connection"] and int(r.get("preparedUs",0))/1000 >= restored]
    first_data = next(r for r in trace["datagramReads"] if r["connection"] == link["connection"]
                      and r["readUnixMs"]+clock[1] >= restored)
    require(first_data["readUnixMs"]+clock[0] >= restored, "ambiguous first restored datagram")
    return dict(first_datagram_from_restore_ms=relative(first_data["readUnixMs"]),
                first_datagram_to_stream_ms=completed-first_data["readUnixMs"],
                commit_from_restore_ms=commit-restored,request_from_restore_ms=relative(read["requested"]),
                stream_from_restore_ms=relative(completed),read_to_component_ms=read["to_component_ms"],
                component_to_replica_ms=observed-change["atUnixMs"],replica_from_restore_ms=relative(observed),
                before_stream=activity(trace,timing,restored,completed,clock),new_datagrams_before_stream=len(prior),
                replica_to_first_draw_ms=trace["walkFrames"][first][1]-observed,
                replica_to_first_frame_ms=delay(first,observed),replica_to_ack_ms=row["atUnixMs"]-observed,
                prepare_from_replica_ms=[prepared-observed-c for c in reversed(clock)],
                prepare_to_read_ms=[link["readUnixMs"]+c-prepared for c in clock],
                read_to_ack_ms=row["atUnixMs"]-link["readUnixMs"],reconcile_ms=row["doneUnixMs"]-row["atUnixMs"],
                done_to_draw_ms=trace["walkFrames"][matched][1]-row["doneUnixMs"],
                draw_to_frame_ms=delay(matched,trace["walkFrames"][matched][1]),
                ack_to_frame_ms=delay(matched,row["atUnixMs"]),first_to_matched_ms=frame(matched)-frame(first),
                intervening_draws=matched-first,superseded=draw["latest_ack"]["seq"] != ack["seq"])


def restored_reads(history, accepted, charges, clock, restored, removal, gap):
    """Match the first restored state and any later reads before UDP output resumes."""
    require("last_us" in gap and gap["count_at_removal"][0] == gap["count_at_removal"][1],
            "ambiguous restoration UDP count")
    prior = gap["count_at_removal"][0]-gap["last_step_datagrams"]
    ack = gap["next_increase_us"]["ack_rx"]
    following = gap["next_us"]
    def order(read, event):
        if read[1] < event[0]:
            return "before"
        if event[1] is not None and read[0] > event[1]:
            return "after"
        return "unresolved"

    rows, seen = [], {}
    for r in history:
        at = [math.floor((r["readUnixMs"]+clock[0])*1000)-restored,
              math.ceil((r["readUnixMs"]+clock[1])*1000)-restored]
        if at[1] < 0:
            continue
        if rows and at[0] >= following[0]:
            break
        require(at[0] > removal[1] and "tick" in r, "unresolved first restored state")
        key = int(r["tick"]),int(r["preparedUs"]),r["bytes"]
        ids = frozenset(map(int,r["transforms"]))
        require(len(ids) == len(r["transforms"]), "duplicate restored transform")
        matches = [o for o in accepted.get(key,[]) if frozenset(charges[o["offered"]][0]) == ids]
        identity = key,ids
        seen[identity] = seen.get(identity,0)+1
        require(len(matches) >= seen[identity] and all(o["send_us"] <= restored+at[1] for o in matches),
                "unmatched restored state")
        counts = sorted({o["udp_tx"] for o in matches})
        isolated = counts == [prior] and order(at,following) == "before"
        rows.append(dict(index=r["index"],tick=key[0],prepared_us=key[1],bytes=key[2],
                         offers=[o["offered"] for o in matches],udp_counts=counts,read_us=at,
                         offer_from_restore_us=[min(o["send_us"] for o in matches)-restored,
                                                max(o["send_us"] for o in matches)-restored],
                         age_us=[restored+t-key[1] for t in at],final_step=isolated,
                         relative_to_next_output=order(at,following),relative_to_ack=order(at,ack)))
    require(rows, "missing restored state")
    return dict(removal_us=removal,preceding_count=prior,reads=rows,
                witnessed_before_ack=any(r["final_step"] and r["relative_to_ack"] == "before" for r in rows))


def restored_pose(first, trace, result):
    """Distinguish a newly received position from newly executed movement."""
    ack = result["first_resumed_ack"]["ack"]
    row, = [r for r in trace["acks"] if r["accepted"] and int(r["seq"]) == ack["seq"]]
    packet = row["packet"]
    link = packet["read"]
    i = link["index"]
    read = trace["datagramReads"][i]
    require(i >= first["index"] and packet["session"] == result["session"]
            and all(read[k] == v for k,v in link.items())
            and all(read[k] == packet[k] for k in ("tick","preparedUs"))
            and result["actor"] in read["transforms"] and read["readUnixMs"] <= packet["receivedUnixMs"]
            <= row["atUnixMs"] and int(row["previousApplied"]) <= ack["seq"],
            "unmatched restored position")
    return dict(read_index=i,reads_after_first=i-first["index"],seq=ack["seq"],
                newly_confirmed=ack["seq"]-int(row["previousApplied"]),
                executed_from_restore_ms=ack["applied_from_restore_ms"],
                read_to_callback_ms=row["atUnixMs"]-read["readUnixMs"],
                local_revision=ack["local_revision"],regional_panel=ack["panel"])


def restart_candidates(attempts, endpoint, gateway_us, callback, writes, receipts):
    """Separate containing ranges from writes that could explain this gateway record."""
    begin,end = callback["atUnixMs"],callback["doneUnixMs"]
    require(begin <= end, "invalid resumed callback")
    phases = {}
    for item in attempts:
        row = writes[item["cycle"]]
        require(row["id"] == item["id"], "ambiguous restart write cycle")
        receipt = receipts[row["realm"],row["connection"],row["id"]]
        at = row["atUnixMs"]
        settled = receipt.get("settledUnixMs")
        if at < begin:
            phase = "outstanding" if settled is None or settled > begin else (
                "settled" if settled < begin else "boundary")
        elif at > end:
            phase = "after"
        else:
            phase = "boundary"
        item.update(phase=phase,from_callback_ms=at-begin,from_done_ms=at-end)
        phases[phase] = phases.get(phase,0)+1
    matches = [r for r in attempts if r["last"] == endpoint and r["at_us"][0] <= gateway_us]
    require(matches, "gateway has no covering write")
    def summarize(rows, minimum=0):
        if not rows:
            return None
        return dict(count=len(rows),cycles=[r["cycle"] for r in rows],
                    phases={phase:sum(r["phase"] == phase for r in rows)
                            for phase in sorted({r["phase"] for r in rows})},
                    from_done_ms=[min(r["from_done_ms"] for r in rows),max(r["from_done_ms"] for r in rows)],
                    to_gateway_us=[max(minimum,gateway_us-max(r["at_us"][1] for r in rows)),
                                   gateway_us-min(r["at_us"][0] for r in rows)])
    return dict(covering=phases,matching=summarize(matches),
                nominal_30ms=summarize([r for r in matches if r["at_us"][0] <= gateway_us-30000],30000))


def next_command(trace, result, gateway, clock, origin, sampler):
    """Follow the first command beyond the resumed cumulative acknowledgement."""
    seq = result["first_resumed_ack"]["ack"]["seq"]
    callback, = [r for r in trace["acks"] if r["accepted"] and int(r["seq"]) == seq]
    step, = [r for r in result["refill_window"]["rows"] if r["seq"] == seq+1]
    early,late = step["gateway_ms"]
    admitted,applied = step["admitted_ms"],step["applied_ms"]
    require(early <= late <= admitted <= applied, "unordered restart stages")
    wire = dict(actor=result["actor"],session=result["session"],host_minus_predictor_clock_ms=clock)
    writes = {r["predictor"]["cycle"]:r for r in trace["walkWrites"] if r.get("predictor")
              and r["actor"] == result["actor"] and r["message"] == 2}
    receipts = {(r["realm"],r["connection"],r["id"]):r for r in trace["datagramWrites"]}
    evidence = []
    for at,last in gateway:
        if not early <= at <= late or last < seq+1:
            continue
        if not any(int(w["last"]) == last and int(w["first"]) <= seq+1 and w["atUnixMs"]+clock[0] <= at
                   for w in writes.values()):
            continue
        event = dict(sequence=seq+1,gateway_last=last,gateway=at)
        audit_write = sampler["restart_writes"](trace,wire,event,origin)
        split = restart_candidates(audit_write["attempts"],last,audit_write["gateway_us"],callback,writes,receipts)
        audit_write.update(split)
        evidence.append(audit_write)
    require(evidence, "missing restart gateway record")
    return dict(seq=seq+1,done_from_restore_ms=[callback["doneUnixMs"]+c-origin/1000 for c in clock],
                done_to_gateway_ms=[early-callback["doneUnixMs"]-clock[1],late-callback["doneUnixMs"]-clock[0]],
                gateway_to_admission_ms=[admitted-late,admitted-early],admission_to_application_ms=applied-admitted,
                application_from_restore_ms=applied-origin/1000,records=evidence)


def pose_read_order(publication, path, trace, timing, depth):
    """Compare construction snapshots and page requests without assuming UDP identities."""
    confirmed = publication["received"]
    reads = trace["datagramReads"]
    index = confirmed["read_index"]
    origin = reads[index]["readUnixMs"]
    for pose in publication["publications"]:
        if pose["receipt"] == "unseen":
            continue
        ranks = pose["sender"]["construction_ranks"]
        left = path.crossing("packetized", min(ranks)-1)
        right = path.crossing("packetized", max(ranks)-1)
        require(0 < left <= right < len(path.rows), "unbracketed pose counters")
        a, b = path.rows[left-1], path.rows[right]
        pose["sender"]["counter_window"] = {key:[a[key], b[key]] for key in ("udp_tx","packetized")}
        if pose["receipt"] != "later":
            continue
        read = reads[pose["read_index"]]
        request = read["requestedUnixMs"]
        require(index < read["index"] and reads[index]["requestedUnixMs"] <= request
                and origin <= read["readUnixMs"] and request <= read["readUnixMs"]
                and (read["index"] < depth or reads[read["index"]-depth]["readUnixMs"] <= request),
                "inconsistent later pose request")
        # Only the part after confirmation can explain the observed gap.
        start = max(request, origin)
        gap = activity(trace, timing, origin, start, (0,0), read, depth)
        pose["after_confirmation"] = dict(request_ms=request-origin, wait_ms=read["readUnixMs"]-start,
            intervening_reads=read["index"]-index-1, no_request_ms=gap["between_reads_ms"][0],
            busy_without_request_ms=gap["page_between_reads_ms"])


def command_publication(command, confirmation, events, queue, roster, history, session, actor, origin):
    """Match the restart tick and the cumulative pose actually read by the walker."""
    n,tick = confirmation["seq"],confirmation["tick"]
    ack,delivery = confirmation["ack"],confirmation["delivery"]
    index,last = delivery["read_index"],delivery["packet_tick"]
    fragment = history[index]
    applied = origin/1000+command["application_from_restore_ms"]
    require(command["seq"] == n <= ack["seq"] and tick <= ack["tick"] <= last == int(fragment["tick"]),
            "inconsistent command sequence or tick")
    pose = int(actor),13
    publications = []
    for row in queue[0]:
        if not tick <= row["tick"] <= last or pose not in roster[row["offered"]]:
            continue
        key = int(session),row["tick"],"state",0
        before,after,prepared = events[key,"offer"]
        pop = events[key,"pop"]
        require(prepared == pop[2] == row["prepared_us"] and
                applied <= prepared/1000 and prepared <= before <= after and before <= pop[1] <= row["send_us"],
                "inconsistent command publication")
        publications.append(dict(tick=row["tick"],offered=row["offered"],prepared_us=prepared,
                                 publish_us=[before,after],send_us=row["send_us"]))
    matches = queue[1].get((last,int(fragment["preparedUs"]),fragment["bytes"]),[])
    require(len(matches) == 1 and pose in roster[matches[0]["offered"]] and
            sorted(fragment["transforms"]) == sorted(str(e) for e,k in roster[matches[0]["offered"]] if k == 1),
            "unmatched command pose fragment")
    received, = [r for r in publications if r["offered"] == matches[0]["offered"]]
    # A sibling fragment at the same tick cannot stand in for the pose.
    for publication in publications:
        key = publication["tick"],publication["prepared_us"]
        siblings,pose_reads = [],[]
        for read in history:
            if "tick" not in read or (int(read["tick"]),int(read["preparedUs"])) != key:
                continue
            candidates = [r for r in queue[1].get((*key,read["bytes"]),[])
                          if sorted(read["transforms"]) == sorted(str(e) for e,k in roster[r["offered"]] if k == 1)]
            require(len(candidates) == 1, "ambiguous command publication read")
            if candidates[0]["offered"] == publication["offered"]:
                pose_reads.append(read)
            else:
                siblings.append(read["index"])
        require(len(pose_reads) <= 1, "duplicate command pose read")
        publication["sibling_reads"] = siblings
        if not pose_reads:
            publication["receipt"] = "unseen"
            continue
        read = pose_reads[0]
        publication.update(read_index=read["index"],from_confirmation_read_ms=read["readUnixMs"]-fragment["readUnixMs"],
                           receipt="confirmed" if read["index"] == index else
                           "earlier" if read["index"] < index else "later")
    require(received["receipt"] == "confirmed", "missing confirming publication")
    first = publications[0]
    return dict(first=first,received=received,publications=publications,pose_offers=len(publications),
                first_tick_offset=first["tick"]-tick,received_tick_offset=last-tick,
                application_to_prepare_ms=first["prepared_us"]/1000-applied,
                first_to_received_prepare_ms=(received["prepared_us"]-first["prepared_us"])/1000,
                received_prepare_to_offer_ms=(received["send_us"]-received["prepared_us"])/1000,
                offer_to_read_ms=[x-received["send_us"]/1000 for x in delivery["read_host_ms"]])


def distance_service(path, sample, removal, built):
    """Bound construction pauses and counter changes up to each possible frame rank."""
    sent = sample["send_us"]
    initial = sample["packetized"]
    columns = ("udp_tx","ack_rx","lost_packets","congestion_events")
    scenarios = []
    for rank in removal["construction_ranks"]:
        stop = path.crossing("packetized",rank-1)
        require(initial < rank and 0 < stop < len(path.rows), "unbracketed distance rank")
        # A stats snapshot may overlap an enqueue. Equal frame counts
        # guarantee silence only between the read intervals.
        rows = path.rows[path.crossing("packetized",initial-1):stop]
        final = path.rows[stop]
        low = max(built[0],max(r["before_us"] for r in rows))
        high = min(built[1],min(r["after_us"] for r in path.rows[stop:]))
        if high < low:
            continue
        groups = {}
        for r in rows:
            groups.setdefault(r["packetized"],[]).append(r)
        pauses = []
        for count,group in groups.items():
            first = max(sent,min(r["after_us"] for r in group))
            last = max(r["before_us"] for r in group)
            if first < last:
                pauses.append(dict(count=count,start_ms=(first-sent)/1000,end_ms=(last-sent)/1000,
                                   duration_ms=(last-first)/1000))
        require(all(a["end_ms"] <= b["start_ms"] for a,b in zip(pauses,pauses[1:])),
                "overlapping distance pauses")
        jumps = []
        previous = sample
        for group in list(groups.values())[1:] + [[final]]:
            current = group[0]
            flat = groups[previous["packetized"]][-1]
            jumps.append(dict(frames=current["packetized"]-flat["packetized"],
                              through_count=current["packetized"],
                              contains_target=flat["packetized"] < rank <= current["packetized"],
                              while_flat={k:flat[k]-previous[k] for k in columns},
                              **{k:current[k]-flat[k] for k in columns}))
            previous = current
        scenarios.append(dict(rank=rank, older_frames_since_counter=rank-initial-1,
            rank_in_final_jump=rank-rows[-1]["packetized"],
            wait_ms=[(t-sent)/1000 for t in (low,high)], pauses=pauses,
            silent_ms=sum(r["duration_ms"] for r in pauses), jumps=jumps,
            changes={k:[rows[-1][k]-sample[k],final[k]-sample[k]] for k in columns}))
    require(scenarios, "distance construction outside FIFO bounds")
    return scenarios


def compatible_ends(source, pending, samples, fields):
    """Choose from the pre-send suffix without consulting later service or reads."""
    keys = fields[source["offered"]].keys()
    matches = [k for k in sorted(pending) if samples[k-1]["tick"] < source["tick"]
               and samples[k-1]["bytes"] == source["bytes"] and fields[k].keys() == keys]
    if not matches:
        return {}
    choices = dict(oldest=matches[0],newest=matches[-1])
    # A larger or differently split update can still carry the same pose.
    if not any(k > matches[-1] and keys & fields[k].keys() for k in pending):
        choices["guarded"] = matches[-1]
    return choices


def guarded_enqueue(swaps, slots, samples, fields, walker):
    """Exchange equal-cost payloads atomically after ordinary admission."""
    source = slots[-1]
    keys = fields[source].keys()
    if (walker,13) not in keys:
        return swaps
    # Slot keys and lengths never change. The occupant's tick can change.
    slot = next((k for k in reversed(slots[:-1]) if keys & fields[k].keys()),None)
    if slot is None or fields[slot].keys() != keys or samples[slot-1]["bytes"] != samples[source-1]["bytes"]:
        return swaps
    prior = next((old if b == slot else b for a,b,old in reversed(swaps) if slot in (a,b)),slot)
    if samples[prior-1]["tick"] >= samples[source-1]["tick"]:
        return swaps
    return swaps+((slot,source,prior),)


def guarded_outcome(swaps, losses):
    occupants = {}
    reused = []
    for slot,source,prior in swaps:
        require(occupants.get(slot,slot) == prior and source not in occupants, "broken exchange chain")
        if slot in occupants:
            reused.append(source)
        occupants[slot],occupants[source] = source,prior
    original = {n for n,_ in losses}
    trial = {occupants.get(n,n) for n in original}
    require(len(original) == len(trial) == len(losses), "duplicate FIFO victim")
    return dict(swaps=swaps,reused_by=reused,evictions=len(losses),
                newly_evicted=sorted(trial-original),saved=sorted(original-trial),
                changed_evictions=[dict(by=i+1,original=n,replacement=occupants[n])
                                   for n,i in losses if occupants.get(n,n) != n])


def update_reserves(samples, charge):
    """Price the previous tick, including every fragment and record charge."""
    tick = previous = None
    size = 0
    reserves = []
    for row in samples:
        if row["tick"] != tick:
            if tick is not None:
                previous = size
            tick,size = row["tick"],0
        reserves.append(previous)
        size += row["bytes"]+charge
    return reserves


def construction_shifts(swaps, ranks, bracket):
    """Compare final positions only for payloads constructed in both orders."""
    occupants = {}
    for slot,source,prior in swaps:
        occupants[slot],occupants[source] = source,prior
    moves = []
    for slot,payload in sorted(occupants.items()):
        if slot not in ranks or payload not in ranks or slot == payload:
            continue
        old,new = ranks[payload],ranks[slot]
        early,late = sorted((old,new))
        lo,hi = bracket(early)
        start,end = bracket(late)
        require(lo <= hi and start <= end and lo <= end, "invalid exchange construction bounds")
        moves.append(dict(offer=payload,from_rank=old,to_rank=new,
                          shift_ms=[max(0,start-hi)/1000,(end-lo)/1000]))
    return moves


def guarded_recovery(samples, prefix, observations, origin, fields, walker):
    """Follow all first-second exchanges until the final affected slot leaves."""
    window = [i for i,row in enumerate(samples) if origin <= row["before_us"] < origin+1000000]
    require(window and window[0] > 0 and samples[window[0]-1]["after_us"] < origin and
            samples[window[-1]]["after_us"] < origin+1000000, "incomplete guarded recovery window")
    first,stop = window[0],window[-1]+1
    head = samples[stop-1]["accepted_before"]+1
    end = next((i for i in range(stop,len(samples)) if i in prefix[1] and prefix[1][i]["head"] >= head),None)
    require(end is not None, "unfinished guarded queue")
    reserves = update_reserves(samples[:stop],prefix[2])
    paths = eviction_orders(samples,prefix,observations,samples[0]["available"],first,end,
                            guard=(stop,fields,int(walker),reserves))
    bounds = {}
    def bracket(rank):
        if rank not in bounds:
            bounds[rank] = (max(a for a,_,n in observations if n < rank),
                            min(b for _,b,n in observations if n >= rank))
        return bounds[rank]

    variants = [[],[],[]]
    for (count,*histories),losses in sorted(paths):
        victims = {n for n,_ in losses}
        slots = prefix[0][prefix[1][first]["head"]:head]
        ranks = {k:r for r,k in enumerate((s["offered"] for s in slots if s["offered"] not in victims),count+1)}
        for outcomes,swaps in zip(variants,histories,strict=True):
            result = guarded_outcome(swaps,losses)
            result["construction_shifts"] = construction_shifts(swaps,ranks,bracket)
            outcomes.append(result)
    return dict(offers=len(window),walker_updates=sum((int(walker),13) in fields[i+1] for i in window),
                through_offer=end,paths=variants[0],reserve_one=variants[1],reserve_two=variants[2])


def older_components(target, queue, fields, history, actors, acks, path, draws, frame_times, recovery=None):
    """Price equal-byte exchanges at recorded construction ranks, conditional on the fitted FIFO."""
    samples, offers = queue
    pose = target["publication"]["received"]
    number = pose["offered"]
    source = samples[number-1]
    roster = fields[number]
    require((int(actors["walker"]),13) in roster, "distance offer without walker")
    accepted = [a for a in acks if a["accepted"]]
    orders = [(a.get("window") or a["drawOrder"])["ordinal"] for a in accepted]
    draw_orders = [d["ordinal"] for d in draws]
    require(all(a < b for a,b in zip(orders,orders[1:])) and
            all(a <= b for a,b in zip(draw_orders,draw_orders[1:])), "unordered distance replay")
    require(len(frame_times) == len(draws) and all(a <= b for a,b in zip(frame_times,frame_times[1:])),
            "unordered distance frames")
    older = set(target["removal"]["older_at_space_read"])
    choices = compatible_ends(source,older,samples,fields)
    paths = [scenario for label in ("paths","reserve_one","reserve_two")
             for scenario in recovery.get(label,[])] if recovery else []
    at_risk = {n for scenario in paths for n in scenario["newly_evicted"]}
    at_risk.update(move["offer"] for scenario in paths for move in scenario.get("construction_shifts",[]))
    visitors = set(map(int,actors.values()))
    transforms = {key:[] for key in roster if key[1] == 1 and key[0] not in visitors}
    reads = {}
    latest = {}
    for offer,read,ack in component_reads(offers,fields,history,actors,acks):
        tick = int(read["tick"])
        for key in transforms.keys() & fields[offer].keys():
            transforms[key].append((read["readUnixMs"],tick,offer))
        if offer in older or offer in at_risk or offer == number:
            require(offer not in reads, "duplicate distance component read")
            reads[offer] = dict(index=read["index"],
                already_newer=sum(latest.get(key,-1) > tick for key in fields[offer]),
                callback="absent" if ack is None else "accepted" if ack["accepted"] else "ignored",
                seq=int(ack["seq"]) if ack else None)
            if ack and ack["accepted"]:
                ordinal = (ack.get("window") or ack["drawOrder"])["ordinal"]
                i = bisect_left(draw_orders,ordinal)
                if i < len(draws):
                    latest_ack = accepted[bisect_right(orders,draw_orders[i])-1]
                    reads[offer].update(next_draw=i,latest_at_draw=int(latest_ack["seq"]))
        for key in fields[offer]:
            latest[key] = max(tick,latest.get(key,-1))
    for scenario in paths:
        scenario["lost_reads"] = [dict(offer=n,read=reads.get(n)) for n in scenario["newly_evicted"]]
        for move in scenario.get("construction_shifts",[]):
            move["read"] = reads.get(move["offer"])
    require(number in reads and reads[number]["index"] == pose["read_index"]
            and reads[number]["callback"] == "accepted", "unmatched accepted distance pose")
    scenarios = []
    service = {r["rank"]:r for r in target["service"]}
    for option in target["removal"]["surviving_paths"]:
        rank = option["rank"]
        if rank not in service:
            continue
        victims = {r["victim"] for r in option["evictions"]}
        ahead = option["constructed_older"]
        require(not victims.intersection(reads) and sorted(older-victims) == ahead,
                "inconsistent older distance records")
        rows = []
        for n,prior in enumerate(ahead,rank-len(ahead)):
            row = samples[prior-1]
            require(0 < n < rank and prior < number and row["tick"] <= source["tick"],
                    "invalid older construction order")
            old = fields[prior]
            same = sorted(key for key,value in old.items() if roster.get(key) == value)
            changed = sorted(key for key,value in old.items() if key in roster and roster[key] != value)
            absent = sorted(old.keys()-roster.keys())
            record = dict(offer=prior,rank=n,tick=row["tick"],bytes=row["bytes"],
                          same=same,changed=changed,absent=absent,read=reads.get(prior))
            rows.append(record)
            if row["bytes"] != source["bytes"] or old.keys() != roster.keys():
                continue
            # The older rank must still be available after the enqueue call
            # returns. Counter reads can straddle the call.
            split = path.crossing("packetized",n-1)
            require(0 < split < len(path.rows), "unbracketed older construction")
            lo = max(r["before_us"] for r in path.rows[:split])
            hi = min(r["after_us"] for r in path.rows[split:])
            require(lo <= hi, "inverted older construction")
            if lo <= source["after_us"]:
                record["exchange"] = "unproven at enqueue"
                continue
            start,end = service[rank]["wait_ms"]
            earliest = (lo-source["send_us"])/1000
            latest_time = (hi-source["send_us"])/1000
            require(earliest <= end, "older construction after target")
            passed = [reads[k] for k in ahead if k >= prior and k in reads and reads[k]["callback"] == "accepted"]
            record["exchange"] = dict(earlier_ms=[max(0,start-latest_time),end-earliest],
                passed_accepted=[r["seq"] for r in passed],
                passed_latest_at_draw=[r["seq"] for r in passed if r.get("latest_at_draw") == r["seq"]],
                passed_without_draw=[r["seq"] for r in passed if "next_draw" not in r])
        # Score the fixed choices even when they were evicted or raced
        # construction. Never fall through to a more convenient survivor.
        results = {}
        for label,k in choices.items():
            selected = results[label] = dict(offer=k)
            if k in victims:
                selected["status"] = "evicted"
                continue
            exchange = next(r["exchange"] for r in rows if r["offer"] == k)
            if isinstance(exchange,str):
                selected["status"] = exchange
                continue
            selected.update(status="available", **exchange)
            exposure = selected["passer_reads"] = []
            for row in rows:
                if row["offer"] < k:
                    continue
                keys = [key for key in row["changed"] if key in transforms]
                if not keys:
                    continue
                exposure.append(passer_at_draw(row,keys,history,frame_times,transforms))
        scenarios.append(dict(rank=rank,rows=rows,selection=results))
    require(scenarios, "missing older construction scenarios")
    return scenarios


def distance_read(trace, timing, history, callback, constructed, clock):
    """Partition the post-construction interval at the actual serial reader."""
    packet = callback["packet"]
    link = packet["read"]
    i = link["index"]
    require(0 < i < len(history) and callback["maxDatagramReads"] == 1, "missing serial distance read")
    read, previous = history[i],history[i-1]
    request, done = read["requestedUnixMs"],read["readUnixMs"]
    dispatch = packet["receivedUnixMs"]
    require(all(read[k] == v for k,v in link.items())
            and all(read[k] == packet[k] for k in ("tick","preparedUs"))
            and previous["readUnixMs"] <= request <= done <= dispatch <= callback["atUnixMs"],
            "inconsistent distance read")
    # Convert the host construction bracket to page time once. If a
    # request predates construction, count only the remaining wait.
    lo,hi = constructed[0]/1000-clock[1],constructed[1]/1000-clock[0]
    require(lo <= hi and lo <= done, "distance packet after receipt")
    hi = min(hi,done)
    prepared = int(packet["preparedUs"])/1000
    before = activity(trace,timing,prepared,request,(prepared-hi,prepared-lo),link)
    start = previous["requestedUnixMs"]
    end = previous["readUnixMs"]
    return dict(previous_index=i-1,previous_tick=int(previous["tick"]) if "tick" in previous else None,
                previous_bytes=previous["bytes"],previous_wait_ms=end-start,
                previous_to_request_ms=request-end,request_to_read_ms=done-request,
                construction_to_previous_ms=[end-hi,end-lo],
                during_previous_ms=[max(0,end-max(start,t)) for t in (hi,lo)],
                before_request=before, remaining_wait_ms=[done-max(request,t) for t in (hi,lo)],
                read_to_dispatch_ms=dispatch-done,dispatch_to_callback_ms=callback["atUnixMs"]-dispatch)


def distance_delivery(threshold, trace, timing, authority, actor, session, clock, origin,
                      events, queue, roster, history, observations, replay):
    """Follow the first covering pose, including intervening state publications."""
    n,seq = threshold["regional_seq"],threshold["ack_seq"]
    callback, = [a for a in trace["acks"] if a["accepted"] and int(a["seq"]) == seq]
    packet = callback["packet"]
    index = packet["read"]["index"]
    require(packet["session"] == session and 0 <= index < len(history)
            and actor in history[index]["transforms"], "wrong distance pose")
    fragment = history[index]
    applied,tick,_,_ = authority[actor,n]
    covered,last,_,_ = authority[actor,seq]
    require(applied <= covered <= int(packet["preparedUs"])/1000, "distance confirmation before application")
    command = dict(seq=n,application_from_restore_ms=applied-origin/1000)
    delivery = dict(read_index=index,packet_tick=int(packet["tick"]),
                    read_host_ms=[fragment["readUnixMs"]+c for c in clock])
    confirmation = dict(seq=n,tick=tick,ack=dict(seq=seq,tick=last),delivery=delivery)
    publication = command_publication(command,confirmation,events,queue,roster,history,session,actor,origin)
    received = publication["received"]
    offers = replay["packetization"](queue,fragment,clock)
    require(offers["candidate_offers"] == [received["offered"]], "ambiguous distance construction")
    ranks = construction_bounds(queue[0],offers,observations)
    built = replay["sampled_construction"](ranks,observations)
    sent = received["send_us"]
    require(sent <= built[0], "distance construction before enqueue")
    pop = events[(int(session),received["tick"],"state",0),"pop"][0]
    intervals = sender_intervals(received["prepared_us"],pop,built,fragment["requestedUnixMs"],
                                 fragment["readUnixMs"],clock)
    reader = distance_read(trace,timing,history,callback,built,clock)
    return dict(publication=publication,part=offers["candidate_parts"][0],bytes=fragment["bytes"],
                application_to_covered_ms=covered-applied,covered_to_prepare_ms=received["prepared_us"]/1000-covered,
                send_to_construction_ms=[(t-sent)/1000 for t in built],
                region_to_construction_ms=[t/1000-applied for t in built],
                constructed_us=built,reader=reader,**intervals)


def attach_sender(result, trace, log, clock, positions, *, client=None, authority=None, timing=None, residuals=False, fields=False, opening=False, network=None, drain_only=False):
    """Use the same fragment, FIFO and construction bounds as the transport replay."""
    replay = runpy.run_path(str(HERE / "summarize-door-admission.py"))
    sampler = runpy.run_path(str(HERE / "check-door-datagram-clock.py"))
    session = result["session"]
    connections = {w["connection"] for w in trace["walkWrites"]}
    require(len(connections) == 1, "ambiguous sender connection")
    events = replay["MIRROR"]["read_server"](log)
    cut = positions["cut_installed_unix_ms"], positions["cut_removed_unix_ms"]
    history = replay["datagram_history"](trace["datagramReads"], connections.pop(), session, events, clock, cut)
    queue = replay["quic_samples"](log, session, events, history)
    charges = roster = None
    samples_clock = list(sampler["clock_samples"](log, session))
    timer = [(r["before_us"], r["after_us"], r["packetized"]) for r in samples_clock]
    require(timer, "missing sender construction samples")
    _, observations = sampler["observations"](queue[0], timer)
    result["sender_samples"] = dict(offers=len(queue[0]), timer=len(timer))
    if "available" in queue[0][0]:
        result["send_buffer"] = replay["buffer_profile"](queue[0], *cut)
    if client is not None:
        sessions = client["sessions"]
        actors = visitor_actors(log, sessions, result["actor"], replay["FIFO"]["FIELDS"])
        require(session == sessions["walker"], "wrong walker session")
        split = replay["split_delivery"](queue, history, cut[1], clock, actors=actors)
        phase = positions["phases"][1]
        peer = phase["commit_to_operator_crossing_ms"]
        regional = [(at, foot, seq) for (actor, seq), (at, _, _, foot) in authority.items()
                    if actor == actors["walker"]]
        release = client["presses"][1]["upAtUnixMs"]
        samples = (clock, trace["steps"], trace["acks"], regional, client["normalXZ"])
        same_time = replay["same_time"](cut[1], release, *samples)
        first_second = None
        if release+clock[0] >= cut[1]+1000:
            first_second = replay["held_interval"](cut[1], cut[1]+1000, *samples)
            first_second["lead_24"] = lead_replay(replay["FIFO"], log, client, trace, timing, regional,
                                                  cut[1], clock, first_second)
        if result.get("admission_hint") and first_second is not None:
            camera = result["camera_replay"] = camera_replay(trace, timing, client, result["return_history"],
                                                             regional, cut[1], release, clock, drain_only=drain_only)
            if camera:
                progress = camera.get("confirmed_lag", {}).get("progress")
                if camera.get("live_release"):
                    fifo, applied, idle, snapshots, gateway = replay["FIFO"]["regional"](log, actors["walker"], session)
                    result["refill_window"] = refill_window(trace, actors["walker"], fifo, applied, gateway,
                                                           result["return_history"]["last_closed_input"], clock, replay,
                                                           cut[1],result["crossings"][1]["regional_seq"])
                if progress and progress["pending"] > 0 and progress.get("next_ack_seq") is not None:
                    n = progress["confirmed_seq"]+1
                    if fifo[n] > applied[n-1]:
                        writes = [w for w in trace["walkWrites"] if w["message"] == 2 and
                                  w["actor"] == actors["walker"]]
                        progress["refill"] = replay["input_gap"](n, fifo, applied, gateway, writes, clock,
                                                                 trace["datagramWrites"])
                        progress["admission_to_input_ms"] = applied[n]-fifo[n]
                def outward(foot):
                    return sum((client["hinge"][i]-foot[i])*v for i,v in zip((0, 2), client["normalXZ"], strict=True))

                stamps = [(r["display_us"]+timing["offset_us"])/1000 for r in timing["presented"]]
                if camera.get("live_release"):
                    result["pressure_second"] = pressure_second(trace, actors["walker"], cut[1], clock,
                        stamps, timing["spread_us"]/1000, snapshots, idle, camera["recorded"]["first_second"])
                    if opening:
                        result["opening_delivery"] = opening_delivery(client,trace,timing,result,cut[1],clock,
                                                                     replay["opening_stream"])
                        path_clock = sampler["PathClock"](queue[0],samples_clock)
                        origin = round(cut[1]*1000)
                        gap = result["opening_delivery"]["udp_gap"] = path_clock.udp_gap(origin)
                        charges = sampler["transform_fields"](log, session, queue[0])
                        removal = sampler["removal_window"](network,origin)
                        gap["restored_states"] = restored_reads(history,queue[1],charges,clock,origin,removal,gap)
                        gap["first_pose"] = restored_pose(gap["restored_states"]["reads"][0],trace,result)
                        result["next_command"] = next_command(trace,result,gateway,clock,origin,sampler)
                        costs = {}
                        roster = offered_fields(log, session, queue[0], charges, costs=costs)
                        result["walker_repeats"] = walker_repeats(queue,roster,history,actors,trace["acks"],origin,
                                                                  [f[1] for f in trace["walkFrames"]])
                        result["walker_refresh"] = walker_refresh(queue[0],result["walker_repeats"],costs,
                                                                  actors["walker"],origin)
                        transform_replay(queue,roster,history,actors,trace["acks"],
                                         [f[1] for f in trace["walkFrames"]],result["walker_refresh"],
                                         result["walker_repeats"])
                        confirmation = result["command_confirmation"]
                        delivery = confirmation["delivery"]
                        delivery["read_host_ms"] = [history[delivery["read_index"]]["readUnixMs"]+c for c in clock]
                        confirmation["publication"] = command_publication(result["next_command"],confirmation,
                            events,queue,roster,history,session,actors["walker"],origin)
                        poses = confirmation["publication"]["publications"]
                        if len(poses) > 1:
                            prefix = queue_prefix(queue[0], replay["pending_suffix"])
                            for pose in poses:
                                pose["sender"] = pose_removal(queue[0], prefix, observations, pose)
                            pose_read_order(confirmation["publication"], path_clock, trace, timing, result["reader_depth"])
                        first = result["opening_transition"]["first_open_draw"]
                        held = release-stamps[first]-timing["spread_us"]/1000
                        history_steps = []
                        for step in result["refill_window"]["rows"]:
                            n = step["seq"]
                            applied_at,_,panel,foot = authority[actors["walker"],n]
                            history_steps.append((applied_at,n,panel,foot))
                        result["opening_distance"] = opening_distance(trace,stamps,first,held,history_steps,
                            clock,timing["spread_us"]/1000,outward,cut[1])
                        distance = result["opening_distance"].get("twenty_cm_from_closed",{})
                        if "ack_seq" in distance and result["reader_depth"] == 1:
                            distance["delivery"] = distance_delivery(distance,trace,timing,authority,actors["walker"],
                                session,clock,origin,events,queue,roster,history,observations,replay)
                            target = distance["delivery"]
                            pose = target["publication"]["received"]
                            failure = {}
                            if len(poses) == 1:
                                prefix = queue_prefix(queue[0],replay["pending_suffix"], unresolved=failure)
                            if prefix is None:
                                target["unresolved_service"] = failure
                            else:
                                result["guarded_recovery"] = guarded_recovery(queue[0],prefix,observations,
                                                                              origin,roster,actors["walker"])
                                removal = pose_removal(queue[0],prefix,observations,pose)
                                # Refit the record charge from the sender prefix alone.
                                # Later observations may only score the choices.
                                seen = queue[0][:pose["offered"]]
                                local = replay["pending_suffix"](seen,seen[-1],0,allow_saturation=True)
                                require(local and local["record_cost_bytes"] == prefix[2] and
                                        local["pending_records"] == len(removal["older_at_space_read"]),
                                        "distance suffix not reproducible at enqueue")
                                target["removal"] = removal
                                target["service"] = distance_service(path_clock,queue[0][pose["offered"]-1],
                                                                     removal,target["constructed_us"])
                                target["older_components"] = older_components(target,queue,roster,history,actors,
                                                                               trace["acks"],path_clock,trace["walkDisplays"],
                                                                               [f[1] for f in trace["walkFrames"]],
                                                                               result["guarded_recovery"])
                        if drain_only:
                            require(held > 0, "release before first open presentation")
                            result["held_opening"] = dict(guaranteed_ms=held, first_advances=visible_advances(
                                trace["walkDisplays"], stamps, first, min(800,held), outward))
                        else:
                            result["opening_window"] = opening_window(trace["walkDisplays"], stamps,
                                result["opening_transition"]["first_open_draw"], release, timing["spread_us"]/1000,
                                regional, clock, outward, trace=trace)
                            score_opening_prefixes(result["opening_window"]["predictor_groups"],trace,
                                                   authority,actors["walker"],clock,outward)
                            if "project_3" not in camera["panel_release"]:
                                projection_trials(camera,trace,stamps,regional,release,clock,timing["spread_us"]/1000,outward)
                ordinary = camera["paths"].get("ordinary", camera["paths"]["recorded"])
                deadlines = []
                delay = ordinary_delay(trace, ordinary, stamps, regional, cut[1], release+clock[0],
                                       clock, timing["spread_us"]/1000, outward, residual=deadlines)
                held = camera.get("ordinary", camera["recorded"])["held"]
                require(delay["samples"] == held["samples"] and delay["visible_late"] == held["behind_over_10_cm"]
                        and delay["visible_ahead"] == held["ahead_over_10_cm"], "inconsistent ordinary delay")
                result["ordinary_delay"] = delay
                if residuals:
                    prefix = queue_prefix(queue[0], replay["pending_suffix"])
                    restored = cut[1]*1000
                    fragments = {}
                    result["residual_packets"] = residual_packets(deadlines, regional, authority, outward, trace,
                        session, actors["walker"], events, history, queue, observations, replay, clock,
                        backlog=(prefix, restored, fragments))
                    peer_samples, _ = replay["quic_samples"](log, sessions["operator"], events)
                    peer_prefix = queue_prefix(peer_samples, replay["pending_suffix"])
                    require(peer_samples[0]["available"] == queue[0][0]["available"] and
                            prefix[2] == peer_prefix[2], "unmatched operator queue configuration")
                    profile = result["send_buffer"]
                    window = [i for i,r in enumerate(queue[0]) if restored <= r["before_us"] < restored+1000000]
                    require(window, "no first-second offers")
                    samples = queue[0]
                    require(all(restored <= samples[i]["send_us"] <= samples[i]["after_us"] < restored+1000000
                                for i in window) and samples[window[0]-1]["after_us"] < restored,
                            "offer straddles eviction window")
                    # Count the final enqueue as well as the pre-offer snapshot interval.
                    orders = eviction_orders(samples, prefix, observations, profile["capacity_bytes"],
                                             window[0], window[-1]+1)
                    coverage = eviction_coverage(samples, orders, history, actors, clock, restored)
                    between = [sum(i < window[-1] for _,i in path) for path in orders]
                    coverage["before_last_offer"] = [min(between), max(between)]
                    coverage["last_offer"] = samples[window[-1]]["offered"]
                    # A split with one missing read can still carry both visitors.
                    # Only compare identities when all offers have distinct join keys.
                    unique = all(len(queue[1].get((r["tick"], r["prepared_us"], r["bytes"]), [])) == 1
                                 for r in (samples[i] for i in window))
                    if unique:
                        unseen = {samples[i]["offered"] for i in window if not samples[i]["confirmed_read"]}
                        possible = {r["offer"] for r in coverage["rows"] if not r["before_restore"]}
                        require(possible <= unseen, "received an evicted offer")
                        coverage["unseen_offers"] = sorted(unseen)
                        coverage["unseen_outside_evictions"] = sorted(unseen-possible)
                    result["eviction_coverage"] = coverage
                    if fields:
                        charges = charges or sampler["transform_fields"](log, session, samples)
                        roster = roster or offered_fields(log, session, samples, charges)
                        result["field_replacements"] = field_replacements(queue, roster, history, coverage,
                                                                          actors, clock, trace["acks"])
                        # Follow every first-second offer through removal, keeping
                        # later evictions separate from the original time window.
                        require(unique, "ambiguous first-second fragments")
                        rank = samples[window[-1]]["accepted_before"]+1
                        end = next((i for i in range(window[-1]+1, len(samples))
                                    if i in prefix[1] and prefix[1][i]["head"] >= rank), None)
                        require(end is not None, "unfinished first-second queue")
                        through = eviction_orders(samples, prefix, observations, profile["capacity_bytes"],
                                                  window[0], end)
                        cohort = {tuple((n,i) for n,i in path if window[0] < n <= window[-1]+1)
                                  for path in through}
                        follow = eviction_coverage(samples, cohort, history, actors, clock, restored)
                        victims = {r["offer"] for r in follow["rows"]}
                        require(victims <= unseen, "received cohort eviction")
                        follow["unseen_without_eviction"] = sorted(unseen-victims)
                        follow["through_ms"] = (samples[end]["send_us"]-restored)/1000
                        follow["replacements"] = field_replacements(queue, roster, history, follow,
                                                                     actors, clock, trace["acks"])
                        result["first_second_fields"] = follow
                        # The last in-flight inputs can advance the walker while
                        # the cut is already installed. Include enqueue causes
                        # during the outage, preserving the restoration boundary.
                        start = next(i for i,s in enumerate(samples) if s["before_us"] >= cut[0]*1000)
                        require(0 < start < window[0] and samples[start-1]["after_us"] < cut[0]*1000,
                                "offer straddles cut installation")
                        during = eviction_orders(samples, prefix, observations, profile["capacity_bytes"],
                                                 start, window[0])
                        outage = eviction_coverage(samples, during, history, actors, clock, restored)
                        outage["replacements"] = field_replacements(queue, roster, history, outage,
                                                                     actors, clock, trace["acks"])
                        outage["resumed_motion"] = resumed_motion(outage["replacements"], authority,
                                                                 actors["walker"], result["first_resumed_ack"])
                        result["outage_fields"] = outage
                    result["sender_backlog"] = dict(fragments=fragments, record_bytes=prefix[2],
                        restored_us=restored, operator_session=sessions["operator"],
                        walker=reader_window(queue[0], prefix[1], restored, restored+1000000),
                        operator=reader_window(peer_samples, peer_prefix[1], restored, restored+1000000))
        result["split_delivery"] = dict(actors=actors, **split, simultaneous=same_time,
            first_second=first_second,
            restoration_to_settled_ms=phase["restoration_to_settled_ms"],
            operator_receipt_from_restore_ms=None if peer is None else phase["commit_unix_ms"]+peer-cut[1],
            operator_receipt_after_reclose=phase["operator_crossing_after_reclose"])
    targets = [c["delivery"] for c in result["crossings"]]
    if "command_confirmation" in result:
        targets.append(result["command_confirmation"]["delivery"])
    movement = (result.get("return_history") or {}).get("movement")
    if movement and "first_delivery" in movement:
        targets.append(movement["first_delivery"])
    for target in targets:
        fragment = history[target["read_index"]]
        tick, prepared = int(fragment["tick"]), int(fragment["preparedUs"])
        key = (int(session), tick, "state", 0)
        pop = events[key, "pop"][0]
        require(tick == target["packet_tick"] and events[key, "offer"][2] == prepared,
                "changed sender publication")
        offers = replay["packetization"](queue, fragment, clock)
        ranks = construction_bounds(queue[0], offers, observations)
        constructed = replay["sampled_construction"](ranks, observations)
        intervals = sender_intervals(prepared, pop, constructed, fragment["requestedUnixMs"],
                                     fragment["readUnixMs"], clock)
        unresolved = offers["unaccounted_before_offer"]
        pending = [max(0, unresolved-offers["prior_discards_upper"]), unresolved]
        # Space is sampled after the frame counter. Keep this independent
        # FIFO fit separate from the counter bounds, including failed fits.
        fits = [replay["pending_suffix"](queue[0], queue[0][i-1], 1, allow_saturation=True)
                for i in offers["candidate_offers"]]
        target["sender_timing"] = dict(pop_us=pop, prepared_us=prepared, constructed_us=constructed,
                                       space_fits=fits,
                                       pending_before_first_candidate=pending, offer_only=offers, **intervals)

    camera = result.get("camera_replay")
    if camera and movement and "first_delivery" in movement:
        early = camera["early"]
        deadline = early["deadline_draw"]
        if deadline is not None and deadline > early["first"]:
            early["instant_reads"] = instant_reads(trace, client, result["return_history"], camera,
                                                    history, queue, observations, replay, clock)
            def station(foot):
                return sum((client["hinge"][i]-foot[i])*v for i,v in zip((0, 2), client["normalXZ"], strict=True))

            present = (timing["presented"][deadline]["display_us"]+timing["offset_us"])/1000
            early["regional_progress"] = regional_progress(trace["walkFrames"], regional, station,
                camera["bounded"], early["instant_reads"], present, clock, timing["spread_us"]/1000)
            stamps = [(r["display_us"]+timing["offset_us"])/1000 for r in timing["presented"]]
            early["replacement"] = replacement_window(trace["walkFrames"], stamps, clock,
                timing["spread_us"]/1000, camera["bounded"], early["regional_progress"])
            crossing = result["crossings"][1]
            early["crossing_packet"] = dict(seq=crossing["ack"]["seq"],
                packet_tick=crossing["delivery"]["packet_tick"], draw=crossing["first_draw"]["index"],
                displayed_seq=crossing["first_draw"]["latest_ack"]["seq"])
            for name, delivery in (("first_motion", movement["first_delivery"]),
                                   ("crossing_packet", crossing["delivery"])):
                early[name]["before_deadline"] = packet_window(trace["walkFrames"], early["first"], deadline,
                    delivery["sender_timing"], history[delivery["read_index"]], clock)


def panel_clearance(door, corners, foot, opened):
    """Signed horizontal gap between the upright walker and the rendered leaf."""
    x,y,z = door["hinge"]
    width,height,depth = door["size"]
    angle = math.radians(door["frame_yaw_deg"] + (door["angle_deg"] if opened else 0))
    dx,dz = math.cos(angle), -math.sin(angle)
    expected = [[x+u*dx,y+v,z+u*dz] for u in (0,width) for v in (0,height)]
    require(len(corners) == 4 and all(math.dist(a,b) < .0001 for a,b in zip(corners,expected)),
            "rendered leaf disagrees with local revision")
    require(y <= foot[1]+.87 <= y+height, "walker centre outside leaf height")
    a,b = foot[0]-x, foot[2]-z
    along = abs(a*dx+b*dz-width/2)-width/2
    normal = abs(b*dx-a*dz)-depth/2
    return math.hypot(max(0,along),max(0,normal))+min(0,max(along,normal))-.30


def opening_transition(trace, timing, door, resumed, clock, restored):
    """Bracket the panel change in draw order and in compositor time."""
    opened, closed = trace["states"][3:5]
    at = opened["atUnixMs"]
    frames = trace["walkFrames"]
    live_panel = any("panelTarget" in d for d in trace["walkDisplays"])
    if live_panel:
        require(all(len(d.get("panelTarget", [])) == 3 and all(math.isfinite(x) for x in d["panelTarget"])
                    for d in trace["walkDisplays"]), "incomplete panel targets")
    first = next((i for i,f in enumerate(frames) if f[1] >= at), None)
    start = resumed["first_draw"]["index"]
    callback, = [a for a in trace["acks"] if a["accepted"] and int(a["seq"]) == resumed["ack"]["seq"]]
    done = callback["doneUnixMs"]
    require(first and start and callback["atUnixMs"] <= done <= frames[start][1]
            and opened["open"] and not closed["open"],
            "missing opening bracket")
    rows, previous = [], None
    spread = timing["spread_us"]/1000
    for i in range(min(start, first)-1, max(start, first)+1):
        display, link = trace["walkDisplays"][i], timing["presented"][i]
        render = display["renderer"]
        begin,end = render["start"],render["end"]
        require(frames[i][1] <= begin <= end < (at if i < first else closed["atUnixMs"])
                and frames[i][1] >= trace["states"][2]["atUnixMs"]
                and link["index"] == i and "display_us" in link, "ambiguous opening draw")
        shown = (link["display_us"]+timing["offset_us"])/1000
        require(shown+spread >= end and (previous is None or shown > previous),
                "inconsistent opening presentation")
        previous = shown
        x,y,z = display["foot"]
        require(math.dist(render["camera"]["eye"], [x,y+1.65,z]) < .0001, "wrong panel camera")
        gap = panel_clearance(door,render["panel"],display["foot"],i >= first)
        target = panel_clearance(door,render["panel"],display.get("panelTarget",display["foot"]),i >= first)
        rows.append(dict(index=i, revision=2 if i < first else 3, clearance_m=gap,
                         target_clearance_m=target, render_ms=end-begin, render_start_from_open_ms=begin-at,
                         render_end_to_presentation_ms=[shown-end+d for d in (-spread,spread)],
                         shown_from_open_ms=[shown-at+d for d in (-spread,spread)],
                         shown_from_restore_ms=[shown-restored+clock[0]-spread,shown-restored+clock[1]+spread]))
    last_closed, first_open = trace["walkDisplays"][first-1:first+1]
    return dict(first_open_draw=first, resumed_draw=start, live_panel=live_panel, callback_ms=done-callback["atUnixMs"],
                displayed_step_m=audit["horizontal"](last_closed["foot"],first_open["foot"]),
                target_step_m=audit["horizontal"](last_closed.get("panelTarget",last_closed["foot"]),
                                                  first_open.get("panelTarget",first_open["foot"])),
                callback_end_to_open_ms=at-done, callback_end_to_draw_ms=frames[start][1]-done,
                open_to_draw_ms=frames[first][1]-at, draws=rows,
                overlaps=[r["index"] for r in rows if r["clearance_m"] < -.002])


def check(manifest, folder, allow_deferred=False, depth=1, *, residuals=False, fields=False, pressure=False, opening=False, drain_only=False):
    positions = audit["reduce"](manifest, folder)
    client, trace, net, journal = (read(folder / name) for name in
        ("network-client.json", "network-trace.json", "network.json", "journal.json"))
    require(fields or not any("panelTarget" in d for d in trace["walkDisplays"]),
            "panel view requires a field capture")
    wire = runpy.run_path(str(HERE / "check-door-walk-bytes.py"))["reduce"](folder)
    deferred = "repeat_pressure" in wire
    require(allow_deferred or not deferred, "deferred repeats need --allow-deferred")
    if pressure:
        require(deferred and all(c.get("deferRepeats") and not c.get("sendOnPose") and
                "retryAt" not in c and "openingSuffix" not in c for c in trace["sendCalls"]),
                "expected only pressure deferral")
    require(client["mode"] == "page" and client["walkSend"]["walker"] is None
            and net["walker_send_query"] is None, "expected ordinary page retries")
    require(digest(folder / "journal.json") == net["journal_sha256"]
            and wire["trace_sha256"] == positions["files"]["network-trace.json"]
            and wire["network_sha256"] == positions["files"]["network.json"], "changed trial receipt")
    door = read(manifest.parents[1] / read(manifest)["files"]["door"]["path"])
    angle = math.radians(door["frame_yaw_deg"])
    require(math.dist(client["hinge"], door["hinge"]) < .0001
            and abs(client["width"]-door["size"][0]) < .0001
            and math.dist(client["normalXZ"], [math.sin(angle), math.cos(angle)]) < .0001
            and math.dist(client["alongXZ"], [math.cos(angle), -math.sin(angle)]) < .0001,
            "browser and manifest disagree on the door plane")
    authority, commits = audit["regional"](folder / "region.log")
    durable(client, journal, commits)
    report, = json.loads(subprocess.check_output(
        ["node", HERE / "visit/route/walk-frame-gaps.mjs", "--presentations-only", folder / "network-trace.json"]))
    require(report["sha256"] == wire["trace_sha256"], "changed timeline")
    result = dict(admission_hint=net.get("walk_admission_hint", False),
                reader_depth=depth if client["transport"] == "webtransport" else None,
                deferred_repeats=deferred, private_opening=net.get("private_opening", False), sender=wire["sender"],
                manifest=client["manifest"], door=client["entity"], owner=client["owner"], epoch=client["epoch"],
                revisions=[dict(revision=k, committed_ms=v[0], open=v[1]) for k,v in commits.items()],
                actor=client["actor"], session=client["sessions"]["walker"], files=positions["files"],
                journal=net["journal_sha256"], transport=client["transport"],
                **join(client, trace, report["timeline"], positions, authority,
                       wire["host_minus_predictor_clock_ms"], depth,
                       ordinary=(not deferred or pressure) and not net.get("private_opening"),follow=opening))
    if pressure:
        result["repeat_pressure"] = wire["repeat_pressure"]
    if fields:
        result["opening_transition"] = opening_transition(trace, report["timeline"], door,
            result["first_resumed_ack"], wire["host_minus_predictor_clock_ms"], positions["cut_removed_unix_ms"])
    filters = net.get("region_log_filter", "").split(",")
    if "osage_datagram_clock=trace" in filters and client["transport"] == "webtransport":
        require(all(target in filters for target in ("osage_mirror_queue=trace", "osage_datagram_queue=trace")),
                "sender replay requires both queue traces")
        log = folder / "region.log"
        require(digest(log) == net["region_log_sha256"], "changed sender trace")
        attach_sender(result, trace, log, wire["host_minus_predictor_clock_ms"], positions,
                      client=client, authority=authority, timing=report["timeline"], residuals=residuals, fields=fields, opening=opening, network=net, drain_only=drain_only)
    return result


def check_clearance(manifest, wasm, folder, report, assets, paths, *, transition=None):
    trace_file = folder / "network-trace.json"
    require(digest(trace_file) == report["files"]["network-trace.json"], "changed clearance trace")
    payload = dict(paths=paths, assets=assets, manifest=report["manifest"], transition=transition,
                   trace=report["files"]["network-trace.json"], scores=report["camera_replay"])
    return json.loads(subprocess.check_output(
        ["node", HERE / "visit/route/check-paced-camera.mjs", manifest, wasm, trace_file],
        input=json.dumps(payload, allow_nan=False).encode()))


def replay_transition(manifest, wasm, folder, report, sources=None):
    net = read(folder / "network.json")
    transition = report["opening_transition"]
    require(net["served_sha256"] == digest(folder / "live-served.ndjson"), "changed panel assets")
    if transition["live_panel"]:
        names = ["client.js"]
        if "live_release" in report["camera_replay"]:
            names.append("walk-chord-view.js")
        for name in names:
            require(net["served_assets"]["/route/"+name] == digest((sources or HERE / "visit/route") / name),
                    "changed panel client "+name)
    swept = check_clearance(manifest, wasm, folder, report, net["served_assets"], None, transition=transition)
    displays = read(folder / "network-trace.json")["walkDisplays"]
    door = read(manifest.parents[1] / read(manifest)["files"]["door"]["path"])
    for row, safe in zip(transition["draws"], swept, strict=True):
        require(safe["index"] == row["index"], "misaligned panel replay")
        display = displays[row["index"]]
        safe["clearance_m"] = panel_clearance(door, display["renderer"]["panel"], safe["foot"], row["revision"] == 3)
        require(safe["clearance_m"] >= -.002, "panel overlap after sweep")
    transition["panel_replay"] = swept
    j = transition["first_open_draw"]-swept[0]["index"]
    transition["replayed_step_m"] = audit["horizontal"](swept[j-1]["foot"],swept[j]["foot"])
    if transition["live_panel"]:
        camera = report["camera_replay"]
        paths = {name:camera["paths"][name] for name in ("recorded", *camera["panel_release"])}
        transition["release_clearance"] = check_clearance(manifest, wasm, folder, report, net["served_assets"], paths)


def require_panel_guard(transition):
    require(transition["live_panel"] and not transition["overlaps"] and
            any(r["revision"] == 2 and r["target_clearance_m"] < -.002 for r in transition["draws"]),
            "no prevented closed panel overlap")


def return_inputs(folder, report):
    """Match the full pre-opening window independent of visit sequence numbers."""
    head = report["return_history"]["last_closed_input"]
    path = folder / "network-trace.json"
    require(digest(path) == report["files"]["network-trace.json"], "changed return trace")
    steps = read(path)["steps"]
    window = [r for r in steps if head-48 < int(r["seq"]) <= head]
    require([int(r["seq"]) for r in window] == list(range(head-47, head+1)) and
            all(not r["open"] and int(r["revision"]) == 2 and r["forward"] == 1 and
                not r["right"] and not r["run"] and math.isfinite(r["heading"]) for r in window), "wrong closed return history")
    return [[r[k] for k in ("forward", "right", "heading", "run")] for r in window]


def match_strolls(first, second):
    """Stroll carries three protobuf floats and one boolean. Retain the JS angle delta."""
    require(len(first) == len(second) == 48, "incomplete return inputs")
    for a, b in zip(first, second, strict=True):
        require(struct.pack("<fff?", *a) == struct.pack("<fff?", *b), "different return inputs")
    return max(abs(a[2]-b[2]) for a,b in zip(first, second, strict=True))


def clock_cells(times, instants, low, high):
    """Regional state is constant between consecutive offset boundaries."""
    require(low <= high and times[0] <= min(instants)+low and times[-1] > max(instants)+high,
            "incomplete stage coverage")
    boundaries = {low}
    for t in instants:
        boundaries.update(at-t for at in times[bisect_right(times,t+low):bisect_right(times,t+high)])
    starts = sorted(boundaries)
    return list(zip(starts,starts[1:]+[math.inf]))


def paired_cells(browser, compositor, spread):
    """Keep only pairs admitting one browser offset and one compositor correction."""
    for x,end_x in browser:
        for y,end_y in compositor:
            if x < end_y+spread and y < end_x+spread:
                yield x,y


def projected_target(target, pair, opened, at, limit, station):
    """Extrapolate confirmed walking motion using only evidence available at draw."""
    if len(pair) != 2 or any(not r["open"] or r["revision"] != opened["revision"] or
            r["ownerEpoch"] != opened["ownerEpoch"] or r["doneUnixMs"] > at for r in pair):
        return target
    previous,current = pair
    if current.get("admittedThrough") is None:
        return target
    seq = int(current["seq"])
    admitted = int(current["admittedThrough"])-seq
    if admitted > int(current["headSeq"])-seq:
        return target
    steps = min(limit,admitted)
    gap = seq-int(previous["seq"])
    foot = current["feet"]
    advance = station(foot)-station(previous["feet"])
    if admitted <= 0 or gap <= 0 or advance <= 0:
        return target
    if limit == 0:
        return foot if station(foot) > station(target) else target
    distance = audit["horizontal"](foot,previous["feet"])
    scale = steps*min(1/gap,1.4/60/distance)
    if station(foot) <= 0:
        scale = min(scale,max(0,(-station(foot)-1e-6)/advance))
    projected = [foot[k]+scale*(foot[k]-previous["feet"][k]) if k != 1 else foot[k] for k in range(3)]
    return projected if scale > 0 and station(projected) > station(target) else target


def projection_effect(path, baseline, stamps, first, close, crossing):
    """Separate target changes from visible displacement on the opening sample grid."""
    changed = {i:audit["horizontal"](path[i],baseline[i]) for i in range(first,close)
               if math.dist(path[i],baseline[i]) > 1e-6}
    relative = [at-stamps[first] for at in stamps]
    samples = [bisect_right(relative,j*1000/60)-1 for j in range(48)]
    require(samples[-1] < close, "opening sample after closure")
    return dict(changed_draws=sorted(changed),peak_horizontal_m=max(changed.values(),default=0),
                changed_samples=sum(i in changed for i in samples),
                changed_before_crossing=sum(i in changed and i < crossing for i in samples))


def projection_trials(camera, trace, stamps, regional, release, clock, spread, station, *, drain_only=False):
    """Replay the release guard, scoring the entire opening grid including unchanged draws."""
    base = camera["panel_release"]["cross_25"]
    first,drained = base["first"],base["release_draw"]
    opened,closed = trace["states"][3:5]
    draws = trace["walkDisplays"]
    times = [r[1] for r in trace["walkFrames"]]
    close = bisect_left(times,closed["atUnixMs"])
    rows = [r for r in trace["acks"] if r["accepted"]]
    orders = [(r.get("window") or r["drawOrder"])["ordinal"] for r in rows]
    pairs,confirmed = {},{}
    for i in range(first,close):
        k = bisect_right(orders,draws[i]["ordinal"])
        pairs[i] = rows[max(0,k-2):k]
        if k and rows[k-1]["open"] and rows[k-1]["revision"] == opened["revision"] and (
            rows[k-1]["ownerEpoch"] == opened["ownerEpoch"] and rows[k-1]["doneUnixMs"] <= times[i]):
            confirmed[i] = rows[k-1]["feet"]
    baseline = camera["paths"]["cross_25"]
    if not drain_only:
        base["opening"] = opening_window([dict(d,foot=f) for d,f in zip(draws,baseline,strict=True)],
                                         stamps,first,release,spread,regional,clock,station)
    for limit in (0,3,6):
        name = f"project_{limit}"
        targets = [d["foot"] for d in draws]
        changed = []
        for i in range(first,close):
            target = draws[i]["panelTarget"]
            targets[i] = projected_target(target,pairs[i],opened,times[i],limit,station) if i < drained else target
            if targets[i] is not target:
                changed.append(i)
        path,score = panel_release(targets,stamps,first,drained,close,station,.1,.25,confirmed)
        simulated = [dict(d,foot=f) for d,f in zip(draws,path,strict=True)]
        score["projected_draws"] = changed
        if not drain_only:
            score["effect"] = projection_effect(path,baseline,stamps,first,close,base["crossing_draw"])
            if limit:
                score["beyond_confirmed"] = projection_effect(path,camera["paths"]["project_0"],stamps,
                                                               first,close,base["crossing_draw"])
            score["opening"] = opening_window(simulated,stamps,first,release,spread,regional,clock,station,
                                               baseline=baseline)
        score["backward_m"] = max(0,max(station(path[i-1])-station(path[i]) for i in range(first,drained+1)))
        camera["panel_release"][name] = score
        camera["paths"][name] = path


def score_opening_prefixes(groups, trace, authority, actor, clock, station):
    """Use recorded regional endpoints as an offline reference, including future steps."""
    accepted = {int(r["seq"]):r for r in trace["acks"] if r["accepted"]}
    for group in groups:
        seq,head = group["seq"],group["head"]
        ack = accepted[seq]
        path = [authority[actor,k] for k in range(seq,head+1)]
        group["regional_anchor_panel"] = path[0][2]
        group["regional_open_steps"] = sum(row[2] == "Open" for row in path[1:])
        if not group["open"]:
            continue
        admitted = int(ack["admittedThrough"])-seq
        require(0 <= admitted <= head-seq, "invalid opening admission")
        for d in group["draws"]:
            at = trace["walkFrames"][d["index"]][1]
            age = [at+x-int(ack["packet"]["preparedUs"])/1000 for x in clock]
            count = projection_steps(age,admitted)
            d["packet_age_ms"] = age
            d["admitted_steps"] = admitted
            d["fresh_steps"] = count
            for key,steps in (("fresh",count),("full",head-seq)):
                advance = station(path[steps][3])-group["ack_m"]
                d[key+"_reference_lag_m"] = [v-advance for v in d["regional_progress_m"]]


def predictor_groups(trace, events, latest, regional, cases, station):
    """Group predictor-late samples without counting a replay once per held image."""
    steps = {int(r["seq"]):r for r in trace["steps"]}
    batches = {}
    for item in trace["replays"]:
        batches.setdefault(item["ackSeq"],[]).append(item)
    positions = {int(seq):station(foot) for _,foot,seq in regional}
    require(len(positions) == len(regional), "duplicate opening regional input")
    groups = {}
    for i in sorted(set().union(*(case.keys() for case in cases))):
        n = trace["walkDisplays"][i]["ordinal"]
        ack = latest[n-1]
        seq,head = int(ack["seq"]),int(ack["headSeq"])
        batch = batches.get(ack["seq"],[])
        if seq not in groups:
            replay_tail(ack,batch,steps)
            start,stop = station(ack["feet"]),station(ack["after"])
            require(seq in positions and abs(positions[seq]-start) < .0001, "wrong opening anchor position")
            groups[seq] = dict(seq=seq,open=ack["open"],head=head,ack_m=start,replayed_m=stop,
                               replay_progress_m=stop-start,closed_replays=sum(not t["open"] for t in batch),
                               moving_replays=sum(math.dist(t["before"],t["after"]) > .0001 for t in batch),
                               draws=[])
        group = groups[seq]
        ordinal = (ack.get("window") or ack["drawOrder"])["ordinal"]
        later = events[ordinal:n]
        require(events[ordinal-1] is ack and all(not e.get("accepted") and
                ("accepted" not in e or e["before"] == e["after"]) for e in later), "changed opening anchor")
        numbers = [int(e["seq"]) for e in later if "accepted" not in e]
        require(numbers == list(range(head+1,head+1+len(numbers))), "noncontiguous later predictor steps")
        raw = station(events[n-1]["after"])
        counts = [len(c.get(i,[])) for c in cases]
        applied = [c[i][0] for c in cases if i in c]
        require(min(applied) >= seq, "opening draw predates anchor")
        def bounds(values):
            return [min(values),max(values)]
        through = [min(k,head) for k in applied]
        group["draws"].append(dict(index=i,samples=bounds(counts),later_steps=len(numbers),
            later_progress_m=raw-group["replayed_m"],predicted_m=raw,applied_seq=bounds(applied),
            regional_progress_m=bounds([positions[k]-group["ack_m"] for k in applied]),
            replay_prefix_steps=bounds([k-seq for k in through]),
            regional_prefix_m=bounds([positions[k]-group["ack_m"] for k in through]),
            lag_m=bounds([positions[k]-raw for k in applied])))
    for group in groups.values():
        sizes = [sum(len(c.get(d["index"],[])) for d in group["draws"]) for c in cases]
        group["samples"] = [min(sizes),max(sizes)]
    return list(groups.values())


def opening_stages(trace, indices, relative, origin, grid, times, regional, clock, spread, station, *, groups=None):
    """Locate the onset of sustained proposal lag for jointly delayed samples."""
    events = sorted(trace["steps"]+trace["acks"],key=lambda r:(r.get("window") or r["drawOrder"])["ordinal"])
    raw, proposal, visible, phases, shown, source = [], [], [], [], [], []
    latest, ack = [], None
    for event in events:
        if event.get("accepted"):
            ack = event
        latest.append(ack)
    for i in indices:
        d = trace["walkDisplays"][i]
        n = d["ordinal"]
        at = trace["walkFrames"][i][1]
        begin,end = d["renderer"]["start"],d["renderer"]["end"]
        require(0 < n <= len(events) and events[n-1]["doneUnixMs"] <= at <= begin <= end
                and end-origin <= relative[i]-spread, "invalid opening stage order")
        ack = latest[n-1]
        require(ack is not None and type(ack["open"]) is bool and ack["replayCount"] >= 0,
                "missing opening predictor anchor")
        source.append("closed_ack" if not ack["open"] else "open_replay" if ack["replayCount"] else "open_empty")
        raw.append(station(events[n-1]["after"]))
        proposal.append(station(d["panelTarget"]))
        visible.append(station(d["foot"]))
        phases.append(tuple((t-origin)*60 for t in (at,begin,end)))
        shown.append(relative[i]*60)
    browser = clock_cells(times,{t for phase in phases for t in phase},clock[0]*60,clock[1]*60)
    compositor = clock_cells(times,shown+grid,(clock[0]-spread)*60,(clock[1]+spread)*60)
    names = ("predictor","proposal","before_render","render","presentation","held")
    def position(t):
        return station(regional[bisect_right(times,t)-1][1])
    rows, cases = [], []
    for x,y in paired_cells(browser,compositor,spread*60):
        case = {}
        counts = dict.fromkeys(names,0)
        anchors = dict.fromkeys(("closed_ack","open_replay","open_empty"),0)
        for j,t in enumerate(grid):
            actual = position(t+y)
            if actual-visible[j] <= .1 or actual-proposal[j] <= .1:
                continue
            draw,begin,end = (position(at+x) for at in phases[j])
            # Walk back from the sample to the last stage within threshold.
            late = (draw-raw[j] > .1,draw-proposal[j] > .1,begin-proposal[j] > .1,
                    end-proposal[j] > .1,position(shown[j]+y)-proposal[j] > .1)
            stage = max((k+1 for k,v in enumerate(late) if not v),default=0)
            counts[names[stage]] += 1
            if stage == 0:
                anchors[source[j]] += 1
                applied = regional[bisect_right(times,phases[j][0]+x)-1][2]
                case.setdefault(indices[j],[]).append(int(applied))
        cases.append(case)
        counts["joint"] = sum(counts.values())
        counts.update(anchors)
        rows.append(counts)
    require(rows, "no aligned opening stages")
    if groups is not None:
        groups.extend(predictor_groups(trace,events,latest,regional,cases,station))
    return {k:[min(r[k] for r in rows),max(r[k] for r in rows)] for k in rows[0]}


def opening_distance(trace, stamps, first, held, regional, clock, spread, station, restored):
    """Compare regional, acknowledged and presented progress at the same positions."""
    draws = trace["walkDisplays"]
    state = trace["states"][3]
    opened = state["atUnixMs"]
    require(state["revision"] == "3" and state["open"] and 0 < first < len(stamps) == len(draws)
            and trace["walkFrames"][first-1][1] < opened <= trace["walkFrames"][first][1]
            and clock[0] <= clock[1] and spread >= 0 and held > 0
            and all(a < b for a,b in zip(stamps,stamps[1:])), "invalid opening distance clock")
    require(regional and all(b[0] >= a[0] and b[1] == a[1]+1 for a,b in zip(regional,regional[1:])),
            "incomplete opening distance history")
    start = next((i for i,r in enumerate(regional) if r[2] == "Open"),None)
    if not start:
        return dict(unresolved="missing closed to open transition")
    require(all(panel == ("Closed" if i < start else "Open")
                for i,(_,_,panel,_) in enumerate(regional)), "changed regional opening")
    origin = stamps[first]
    last = bisect_right(stamps,origin+min(held,800))
    times = [r[0] for r in regional]
    feet = {seq:foot for _,seq,_,foot in regional}
    closed = station(regional[start-1][3])
    initial = station(draws[first]["foot"])
    offsets = clock[0]-spread,clock[1]+spread

    def displayed(i):
        return [stamps[i]-restored+c for c in offsets]

    def position(i):
        lo,hi = (bisect_right(times,stamps[i]+c)-1 for c in offsets)
        if lo < 0 or stamps[i]+offsets[1] >= times[-1]:
            return None
        values = [station(regional[j][3]) for j in range(lo,hi+1)]
        return [min(values),max(values)]

    report = dict(closed_seq=regional[start-1][1],closed_m=closed,first_open_m=initial,
                  region_open_from_restore_ms=times[start]-restored,
                  region_before_restore=sum(t < restored for t in times[start:]),
                  first_open_from_restore_ms=displayed(first),regional_at_first_open_m=position(first),
                  observation_to_first_open_ms=[origin-opened+d for d in (-spread,spread)])
    accepted = [a for a in trace["acks"] if a["accepted"] and int(a["seq"]) in feet]
    for name,base,distance in (("from_closed",closed,.1), ("from_first_open",initial,.1),
                               ("twenty_cm_from_closed",closed,.2)):
        threshold = report[name] = dict(threshold_m=base+distance)
        if closed-base >= distance:
            threshold["unresolved"] = "already reached at closed anchor"
            continue
        step = next((r for r in regional[start:] if station(r[3])-base >= distance),None)
        if step is None:
            threshold["unresolved"] = "not reached in closed input history"
            continue
        at,n,_,_ = step
        threshold.update(regional_seq=n, regional_from_restore_ms=at-restored,
                         region_to_first_open_ms=[origin-at+c for c in offsets])
        ack = next((a for a in accepted if int(a["seq"]) >= n and station(a["feet"])-base >= distance),None)
        if ack:
            seq = int(ack["seq"])
            require(math.dist(ack["feet"],feet[seq]) < .0001 and ack["atUnixMs"] <= ack["doneUnixMs"]
                    and ack["atUnixMs"]+clock[1] >= at, "invalid distance confirmation")
            threshold.update(ack_seq=seq, ack_revision=int(ack["revision"]),
                             ack_from_first_open_ms=[ack["atUnixMs"]-origin+d for d in (-spread,spread)],
                             region_to_ack_ms=[ack["atUnixMs"]-at+c for c in clock])
        i = next((i for i in range(first,last) if station(draws[i]["foot"])-base >= distance),None)
        if i is None:
            continue
        draw = draws[i]
        sampled = trace["walkFrames"][i][1]
        begin,end = draw["renderer"]["start"],draw["renderer"]["end"]
        require(sampled <= begin <= end <= stamps[i]-spread, "invalid distance presentation")
        threshold.update(index=i,from_first_open_ms=stamps[i]-origin, presented_from_restore_ms=displayed(i),
                         regional_at_display_m=position(i), displayed_m=station(draw["foot"]),
                         region_to_display_ms=[stamps[i]-at+c for c in offsets],
                         draw_to_render_end_ms=end-sampled,
                         render_end_to_display_ms=[stamps[i]-end+d for d in (-spread,spread)])
        if ack:
            # Browser times share an offset. Only presentation has compositor uncertainty.
            ordinal = (ack.get("window") or ack["drawOrder"])["ordinal"]
            included = ordinal <= draw["ordinal"]
            require((ack["doneUnixMs"] <= sampled if included else sampled <= ack["atUnixMs"]),
                    "inconsistent distance draw order")
            threshold.update(ack_available_at_draw=included,ack_to_draw_ms=sampled-ack["atUnixMs"],
                             ack_to_display_ms=[stamps[i]-ack["atUnixMs"]+d for d in (-spread,spread)])
    return report


def visible_advances(draws, stamps, first, duration, station):
    """Use every presented draw, including advances between grid samples."""
    start = station(draws[first]["foot"])
    last = bisect_right(stamps,stamps[first]+duration)
    progress = [(i,station(draws[i]["foot"])-start) for i in range(first+1,last)]
    return {name:next((dict(index=i,from_first_open_ms=stamps[i]-stamps[first],advance_m=distance)
                      for i,distance in progress if distance >= threshold),None)
            for name,threshold in (("one_step",1.4/60),("ten_cm",.1))}


def opening_window(draws, stamps, first, release, spread, regional, clock, station, *, trace=None, baseline=None):
    """Sample from the first open presentation, sweeping a shared host offset."""
    duration, samples = 800, 48
    require(len(draws) == len(stamps) and 0 < first < len(stamps) and spread >= 0
            and all(a < b for a,b in zip(stamps,stamps[1:])), "invalid opening presentations")
    origin = stamps[first]
    require(origin+duration+spread <= release and stamps[-1] > origin+duration,
            "incomplete held opening")
    # All presentation times share their compositor offset, which cancels here.
    relative = [t-origin for t in stamps]
    grid = [i*1000 for i in range(samples+1)]  # sixtieths of a millisecond
    frame_ids = [bisect_right(relative,t/60)-1 for t in grid]
    frames = [draws[i] for i in frame_ids]
    visible = [station(d["foot"]) for d in frames]
    target = [audit["horizontal"](d["foot"],d["panelTarget"]) for d in frames[:-1]]
    proposal = [station(d["panelTarget"]) for d in frames[:-1]]
    times = [(t-origin)*60 for t,_,_ in regional]
    low,high = (clock[0]-spread)*60,(clock[1]+spread)*60
    require(times and low <= high and times[0] <= low and times[-1] > high+grid[-1]
            and all(a <= b for a,b in zip(times,times[1:])), "incomplete opening region")
    # Each regional sample changes at a step boundary, including the endpoint
    # used for displacement. Evaluate all samples with the same offset.
    offsets = {low,high}
    for t in grid:
        offsets.update(at-t for at in times[bisect_left(times,t+low):bisect_right(times,t+high)]
                       if low <= at-t <= high)
    rows = []
    for offset in offsets:
        indices = [bisect_right(times,t+offset)-1 for t in grid]
        positions = [station(regional[j][1]) for j in indices]
        lag = [r-v for r,v in zip(positions[:-1],visible[:-1],strict=True)]
        proposed_lag = [r-p for r,p in zip(positions[:-1],proposal,strict=True)]
        both = sum(x > .1 and y > .1 for x,y in zip(lag,proposed_lag,strict=True))
        behind = sum(x > .1 for x in lag)
        rows.append(dict(progress_m=positions[-1]-positions[0], applied=indices[-1]-indices[0],
                         both_behind=both, only_display_behind=behind-both,
                         only_target_behind=sum(y > .1 for y in proposed_lag)-both,
                         behind_over_10_cm=behind, ahead_over_10_cm=sum(x < -.1 for x in lag),
                         peak_lag_m=max(0,max(lag))))
        if baseline is not None:
            prior = [r-station(baseline[j]) for r,j in zip(positions[:-1],frame_ids[:-1],strict=True)]
            rows[-1].update(new_lead=sum(a >= -.1 and b < -.1 for a,b in zip(prior,lag,strict=True)),
                            new_lag=sum(a <= .1 and b > .1 for a,b in zip(prior,lag,strict=True)),
                            recovered=sum(a > .1 and abs(b) <= .1 for a,b in zip(prior,lag,strict=True)),
                            peak_lead_m=max(0,-min(lag)))
    bounds = {k:[min(r[k] for r in rows),max(r[k] for r in rows)] for k in rows[0]}
    groups = []
    if trace is not None:
        stages = opening_stages(trace,frame_ids[:-1],relative,origin,grid[:-1],times,regional,clock,spread,station,
                                groups=groups)
        require(stages.pop("joint") == bounds["both_behind"], "inconsistent opening lag partition")
        bounds.update({"lag_"+k:v for k,v in stages.items()})
    advances = visible_advances(draws,stamps,first,duration,station)
    return dict(duration_ms=duration,samples=samples,predictor_groups=groups,visible_progress_m=visible[-1]-visible[0],
                first_advances=advances,
                target_lag_over_10cm=sum(x>.1 for x in target),peak_target_lag_m=max(target),regional=bounds)


def compare_openings(control, trial):
    require(control["duration_ms"] == trial["duration_ms"] == 800
            and control["samples"] == trial["samples"] == 48, "unmatched opening windows")
    delta = {k:trial[k]-control[k] for k in ("visible_progress_m","target_lag_over_10cm","peak_target_lag_m")}
    delta["regional"] = {k:[trial["regional"][k][0]-hi,trial["regional"][k][1]-lo]
                         for k,(lo,hi) in control["regional"].items()}
    return delta


def aligned_totals(events, start, end, clock):
    """Extrema for one shared offset over the half-open host interval."""
    low, high = clock
    require(low <= high and start < end, "invalid pressure interval")
    total, changes = 0, {}
    for at, weight in events:
        enter, leave = start-at, end-at
        if enter <= low < leave:
            total += weight
        for boundary, delta in ((enter,weight),(leave,-weight)):
            if low < boundary <= high:
                changes[boundary] = changes.get(boundary,0)+delta
    minimum = maximum = total
    for boundary in sorted(changes):
        total += changes[boundary]
        minimum, maximum = min(minimum,total), max(maximum,total)
    return [minimum,maximum]


def refill_interval(snapshots, idle, start, end):
    """Integrate observed empty time, including the tail after the frozen inputs."""
    require(snapshots and snapshots[0][0] < start < end <= snapshots[-1][0], "incomplete regional interval")
    empty = 0
    for (at,head,tail),(following,_,_) in zip(snapshots,snapshots[1:]):
        require(at <= following and head <= tail, "invalid regional interval")
        if head == tail:
            empty += max(0,min(end,following)-max(at,start))
    def before(boundary):
        return next((h,t) for at,h,t in reversed(snapshots) if at < boundary)
    h0,t0 = before(start)
    h1,t1 = before(end)
    return dict(empty_ms=empty, admitted=t1-t0, applied=h1-h0, initial=t0-h0, final=t1-h1,
                idle_steps=sum(start <= at < end for times in idle.values() for at in times))


def pressure_second(trace, actor, start, clock, stamps, spread, snapshots, idle, camera):
    """Compare one second of held movement, regardless of drain duration."""
    end = start+1000
    calls = [c for c in trace["sendCalls"] if c["actor"] == actor and c["pending"]]
    require(calls and calls[0]["atUnixMs"]+clock[1] < start and calls[-1]["atUnixMs"]+clock[0] >= end,
            "incomplete pressure calls")
    receipts = {(r["realm"],r["connection"],r["id"]):r for r in trace["datagramWrites"]}
    require(len(receipts)==len(trace["datagramWrites"]), "duplicate pressure receipts")
    writes, pending = [], []
    for w in trace["walkWrites"]:
        at = w["atUnixMs"]
        if w["message"] != 2 or w["actor"] != actor or at+clock[0] >= end:
            continue
        receipt = receipts.get((w["realm"],w["connection"],w["id"]))
        if not receipt and at+clock[1] < start and not w.get("predictor"):
            continue
        require(receipt and w["lane"] == "wt-datagram" and not w.get("threw"), "missing pressure receipt")
        pending.append((at,1))
        if "settledUnixMs" in receipt:
            require(receipt["settledUnixMs"] >= at, "write settled before offer")
            pending.append((receipt["settledUnixMs"],-1))
        if at+clock[1] >= start:
            writes.append((at,w["wireBytes"],receipt))
    def total(events):
        return aligned_totals(events,start,end,clock)
    origin = min([start]+[t+clock[0] for t,_ in pending])-1
    writer = dict(pending_at_restore=aligned_totals(pending,origin,start,clock),
                  pending_at_end=aligned_totals(pending,origin,end,clock),
                  calls=total((c["atUnixMs"],1) for c in calls),
                  deferred=total((c["atUnixMs"],1) for c in calls if c.get("deferRepeats") and
                                 c["desiredSize"] <= 0 and
                                 c.get("offeredEnd") == str(int(c["applied"])+min(24,c["pending"]))),
                  offers=total((t,1) for t,_,_ in writes), bytes=total((t,b) for t,b,_ in writes),
                  nonpositive=total((t,1) for t,_,r in writes if r["desiredSize"]<=0),
                  pending_100ms=total((t,1) for t,_,r in writes if r.get("settledUnixMs",math.inf)-t>100))
    require(camera["samples"] == 60 and len(stamps) == len(trace["walkDisplays"]), "incomplete pressure camera")
    bounds = [clock[0]-spread,clock[1]+spread]
    presentations, lags = [], []
    for at,draw in zip(stamps,trace["walkDisplays"],strict=True):
        if at+bounds[1] < start or at+bounds[0] >= end:
            continue
        presentations.append((at,at-draw["renderer"]["end"]))
    for i in range(60):
        indices = presentation_candidates(stamps,start+i*1000/60,clock,spread)
        values = [audit["horizontal"](trace["walkDisplays"][j]["foot"],
                                      trace["walkDisplays"][j]["panelTarget"]) for j in indices]
        lags.append((min(values),max(values)))
    screen = dict(frames=aligned_totals(((t,1) for t,_ in presentations),start,end,bounds),
                  render_delay_over_100ms=[
                      aligned_totals(((t,1) for t,d in presentations if d+error>100),start,end,bounds)[k]
                      for k,error in enumerate((-spread,spread))],
                  peak_target_lag_m=[max(col) for col in zip(*lags)],
                  target_lag_over_10cm=[sum(x>.1 for x in col) for col in zip(*lags)],regional=camera)
    return dict(duration_ms=1000,writer=writer,region=refill_interval(snapshots,idle,start,end),screen=screen)


def compare_seconds(control, trial):
    """Subtract independent trial intervals without pairing events across browsers."""
    require(control["duration_ms"] == trial["duration_ms"] == 1000, "unmatched pressure durations")

    def difference(a,b):
        require(a[0] <= a[1] and b[0] <= b[1], "reversed pressure bounds")
        return [b[0]-a[1],b[1]-a[0]]

    a,b = control["screen"],trial["screen"]
    require(a["regional"]["samples"] == b["regional"]["samples"] == 60, "unmatched pressure samples")
    screen = {k:difference(a[k],b[k]) for k in ("frames","render_delay_over_100ms",
                                               "peak_target_lag_m","target_lag_over_10cm")}
    screen["regional"] = {k:difference(a["regional"][k],b["regional"][k])
                          for k in ("ahead_over_10_cm","behind_over_10_cm","p95_m")}
    return dict(writer={k:difference(v,trial["writer"][k]) for k,v in control["writer"].items()},
                region={k:trial["region"][k]-v for k,v in control["region"].items()},screen=screen)


def refill_window(trace, actor, fifo, applied, gateway, head, clock, replay, restored, crossing):
    """Audit the same 48 commands, even when confirmation skips over an empty interval."""
    writes = [r for r in trace["walkWrites"] if r["message"] == 2 and r["actor"] == actor]
    require(writes and all(not w.get("threw") for w in writes), "incomplete refill writes")
    _, possible, certain = replay["FIFO"]["packet_ranges"](writes,gateway,clock[0],fifo[head])
    gaps, rows = [], []
    for n in range(head-47,head+1):
        require(n in possible and possible[n] <= fifo[n] <= applied[n], "uncovered return input")
        arrival = [possible[n],min(certain.get(n,fifo[n]),fifo[n])]
        rows.append(dict(seq=n, position=n-head+48, gateway_ms=arrival, admitted_ms=fifo[n], applied_ms=applied[n],
                         gateway_from_restore_ms=[t-restored for t in arrival],
                         admission_from_restore_ms=fifo[n]-restored, applied_from_restore_ms=applied[n]-restored))
        if n > head-47 and fifo[n] > applied[n-1]:
            gap = replay["input_gap"](n,fifo,applied,gateway,writes,clock,trace["datagramWrites"])
            gaps.append(dict(position=n-head+48, after_restore_ms=max(0,fifo[n]-max(restored,applied[n-1])),
                             **gap))
    calls = [c for c in trace["sendCalls"] if c["actor"] == actor and
             c["pending"] and int(c["applied"])+c["pending"] == head]
    cycles = {(c["generation"],c["cycle"]) for c in calls}
    offered = [w for w in writes if w.get("predictor") and
               (w["predictor"]["generation"],w["predictor"]["cycle"]) in cycles]
    sent = {(w["predictor"]["generation"],w["predictor"]["cycle"]) for w in offered}
    require(len(cycles) == len(calls) and calls and len(sent) == len(offered), "invalid frozen input calls")
    for c in calls:
        end = int(c["applied"])+min(24,c["pending"])
        skip = bool(c.get("deferRepeats") and c.get("offeredEnd") == str(end) and c["desiredSize"] <= 0)
        require(((c["generation"],c["cycle"]) in sent) != skip, "wrong frozen prefix decision")
    require(head-47 <= crossing < head, "crossing outside frozen input window")
    position = crossing-head+48
    next_input = rows[position]
    return dict(rows=rows, gaps=gaps, empty_ms=sum(g["empty_ms"] for g in gaps),
                after_restore_ms=sum(g["after_restore_ms"] for g in gaps),
                crossing_position=position, after_crossing_ms=sum(g["empty_ms"] for g in gaps if g["seq"]>crossing),
                next_gateway_from_crossing_ms=[t-applied[crossing] for t in next_input["gateway_ms"]],
                next_admission_from_crossing_ms=fifo[crossing+1]-applied[crossing],
                last_input_from_restore_ms=applied[head]-restored,
                drain_ms=applied[head]-applied[head-47], calls=len(calls), offered=len(offered),
                bytes=sum(w["wireBytes"] for w in offered), deferred=len(calls)-len(offered))


def confirmation_replay(manifest, wasm, folder, report, *, drain=False):
    confirmation = report["command_confirmation"]
    seq = confirmation["ack"]["seq"]
    trace = read(folder / "network-trace.json")
    selected = {seq}
    if drain:
        selected.update(r["seq"] for r in report["return_history"]["history"])
    callbacks = [r for r in trace["acks"] if r["accepted"] and int(r["seq"]) in selected]
    require([int(r["seq"]) for r in callbacks] == sorted(selected), "missing or repeated callback")
    require(all((r["revision"] == "3" and r["open"]) or
                (int(r["seq"]) == seq and r["revision"] == "2" and not r["open"]
                 and r["doneUnixMs"] <= trace["states"][3]["atUnixMs"]) for r in callbacks),
            "callback outside the opening transition")
    work = {int(r["seq"]): confirmation_work(trace,r) for r in callbacks}
    confirmation["work"] = work[seq]
    require(work[seq]["callback_ms"] == confirmation["reconcile_ms"], "changed confirmation timing")
    for result in work.values():
        result.update(reuse_enabled=trace["reuseClosed"], eligible=0, reused=0)
    targets = [str(n) for n,r in work.items() if r["steps"]]
    if targets:
        replay = json.loads(subprocess.check_output(["node", HERE / "visit/route/check-walk-starts.mjs",
                            manifest, wasm, folder, "--confirmation-replay", ",".join(targets)]))
        require(replay["files"]["network-trace.json"] == report["files"]["network-trace.json"]
                and replay["files"]["network.json"] == digest(folder/"network.json")
                and [r["seq"] for r in replay["rows"]] == targets and replay["enabled"] == trace["reuseClosed"],
                "unmatched confirmation physics replay")
        for row in replay["rows"]:
            result = work[int(row["seq"])]
            require(row["steps"] == result["steps"] and row["elapsed_ms"] == result["callback_ms"]
                    and row["hits"] == (row["eligible"] if replay["enabled"] else 0),
                    "unmatched confirmation batch")
            result.update(eligible=row["eligible"], reused=row["hits"])
    if drain:
        for item in report["return_history"]["history"]:
            item["work"] = work[item["seq"]]


def replay_stages(history):
    """Retain unequal batches separately from the exact suffix pairs."""
    stages = {}
    for row in history:
        work = row["work"]
        n = row["pending"]
        if not n:
            continue
        stage = "stationary" if work["stationary"] == n else "moving" if not work["stationary"] else "mixed"
        stages.setdefault(stage,[]).append(row)
    result = {}
    for stage,rows in stages.items():
        work = [r["work"] for r in rows]
        result[stage] = dict(callbacks=len(rows), pending=[r["pending"] for r in rows],
            steps=sum(r["steps"] for r in work), eligible=sum(r["eligible"] for r in work),
            reused=sum(r["reused"] for r in work), callback_ms=sum(r["callback_ms"] for r in work),
            read_to_request_ms=sum(r["read_to_request_ms"] for r in work),
            following_draws=len({r["next_draw"]["index"] for r in rows}),
            superseded=sum(r["next_draw"]["latest_seq"] > r["seq"] for r in rows))
    return result


def matched_replays(control, trial):
    """Match the same suffix of the 48 original commands with the same reuse opportunities."""
    def batches(history, enabled):
        result = {}
        for row in history:
            work = row["work"]
            n = row["pending"]
            require(n == work["steps"] == work["closed"] and n not in result
                    and work["reuse_enabled"] is enabled and work["reused"] == (work["eligible"] if enabled else 0),
                    "inconsistent closed replay")
            draw = row["next_draw"]
            require(draw["latest_seq"] >= row["seq"], "stale following draw")
            result[n] = dict(work, superseded=draw["latest_seq"] > row["seq"],
                             presentation=draw.get("from_callback_ms"))
        return result

    a, b = batches(control,False), batches(trial,True)
    pairs = []
    for n in sorted(a.keys() & b.keys(), reverse=True):
        if not n or any(a[n][k] != b[n][k] for k in ("stationary","eligible")):
            continue
        pairs.append(dict(pending=n, eligible=a[n]["eligible"],
                          superseded=[a[n]["superseded"],b[n]["superseded"]],
                          callback_to_display_ms=[a[n]["presentation"],b[n]["presentation"]],
                          callback_ms=[a[n]["callback_ms"], b[n]["callback_ms"]],
                          read_to_request_ms=[a[n]["read_to_request_ms"],b[n]["read_to_request_ms"]]))
    return pairs


def projected_hold(client):
    """Distinguish ordinary release from a deliberately extended return."""
    street, courtyard = client["presses"]
    minimum = courtyard.get("minimumOpenMs")
    require("minimumOpenMs" not in street and courtyard["opening"] == 3, "unexpected return hold")
    if minimum is not None:
        click, = [c for c in client["clicks"] if c["revision"] == 3]
        require("returnHeading" in courtyard and abs(courtyard["returnHeading"]-math.atan2(*client["normalXZ"])) < 1e-12,
                "wrong projected return heading")
        require(minimum == 1200 and courtyard["upAtUnixMs"]-click["walkerObservedAtUnixMs"] >= minimum,
                "short projected return hold")
    return minimum


def compare_release_pressure(manifest, control, trial, wasm, sources=None, *, reuse=False, drain_only=False):
    visits = {}
    intervals = {}
    common = None
    keys = ("control","reuse") if reuse else ("ordinary","deferred")
    for key,folder in zip(keys,(control,trial),strict=True):
        deferred = reuse or key == "deferred"
        net = read(folder / "network.json")
        intervals[key] = (net["probe_start_ns"],net["probe_end_ns"])
        require(net["transport"] == "webtransport" and net["walk_admission_hint"] and
                not net.get("private_opening") and net["states_sha256"] == digest(folder / "door-states.json"),
                "unexpected release trial")
        identity = {k:net[k] for k in ("manifest_sha256","server_sha256","profile","network_helper_sha256",
                                      "launcher_sha256","s5_profile_sha256","probe_sha256","served_assets",
                                      "region_log_filter")}
        identity["browser"] = read(folder / "door-states.json")["browser"]
        identity["minimum_open_ms"] = projected_hold(read(folder/"network-client.json"))
        if common is None:
            common = identity
        require(identity == common, "different release builds or network settings")
        report = check(manifest, folder, allow_deferred=deferred, pressure=deferred, fields=True, opening=True, drain_only=drain_only)
        require(report["sender"] == "single" and report["send_buffer"]["arm"] == "short" and
                report["deferred_repeats"] == deferred and report.get("camera_replay",{}).get("live_release")
                and not report["opening_transition"]["overlaps"], "missing live release evidence")
        report["return_inputs"] = return_inputs(folder,report)
        if identity["minimum_open_ms"] is not None:
            heading = read(folder/"network-client.json")["presses"][1]["returnHeading"]
            require(all(abs(row[2]-heading) <= .002001 for row in report["return_inputs"]),
                    "missed absolute return heading")
        confirmation_replay(manifest, wasm, folder, report, drain=reuse)
        require(report["command_confirmation"]["work"]["reuse_enabled"] == (key == "reuse"),
                "unexpected closed replay setting")
        require(bool(report["refill_window"]["deferred"]) == deferred, "unexercised repeat comparison")
        replay_transition(manifest,wasm,folder,report,sources)
        report["camera_replay"].pop("paths")
        visits[key] = report
    require(len({"projection" in v["camera_replay"]["live_release"] for v in visits.values()}) == 1,
            "different live cameras")
    delta = match_strolls(*(visits[k]["return_inputs"] for k in keys))
    if reuse:
        order = sorted(intervals, key=intervals.get)
        a,b = (intervals[key] for key in order)
        require(a[0] < a[1] <= b[0] < b[1] and all(v["camera_replay"]["live_release"].get("projection")
                for v in visits.values()), "overlapping or unprojected reuse visits")
        pairs = matched_replays(*(visits[k]["return_history"]["history"] for k in keys))
        for visit in visits.values():
            visit["replay_stages"] = replay_stages(visit["return_history"]["history"])
        return dict(visits=visits, capture_order=order, max_heading_delta_rad=delta, matched=pairs,
                    drain_only=drain_only, minimum_open_ms=common["minimum_open_ms"])
    ordinary, deferred = (visits[k]["refill_window"] for k in ("ordinary","deferred"))
    shifts = []
    for before, after in zip(ordinary["rows"],deferred["rows"],strict=True):
        require(before["position"] == after["position"], "unmatched return command")
        lo,hi = before["gateway_from_restore_ms"]
        start,end = after["gateway_from_restore_ms"]
        shifts.append(dict(position=before["position"], gateway_ms=[start-hi,end-lo],
                           admission_ms=after["admission_from_restore_ms"]-before["admission_from_restore_ms"],
                           application_ms=after["applied_from_restore_ms"]-before["applied_from_restore_ms"]))
    order = sorted(intervals, key=intervals.get)
    a,b = (intervals[key] for key in order)
    require(a[0] < a[1] <= b[0] < b[1], "overlapping pressure visits")
    return dict(visits=visits, capture_order=order, max_heading_delta_rad=delta, deferred_minus_ordinary=shifts,
                opening_deferred_minus_ordinary=compare_openings(visits["ordinary"]["opening_window"],
                                                                 visits["deferred"]["opening_window"]),
                first_second_deferred_minus_ordinary=compare_seconds(visits["ordinary"]["pressure_second"],
                                                                    visits["deferred"]["pressure_second"]))


def compare(manifest, folders, variant="transport", wasm=None):
    """Match builds and conditions, keeping each transport's own clock bounds."""
    common = None
    visits = {}
    require(variant in ("transport", "ahead", "admission", "short", "paced") and len(folders) == 2, "invalid comparison")
    for index, folder in enumerate(folders):
        net = read(folder / "network.json")
        key = net["transport"]
        if variant != "transport":
            require(key == "webtransport", "expected WebTransport control")
            key = "serial" if index == 0 else variant
        hint = key == "admission" or variant in ("short", "paced")
        require(key not in visits and not net.get("private_opening")
                and net.get("walk_admission_hint", False) is hint, "unexpected trial settings")
        require(net["states_sha256"] == digest(folder / "door-states.json")
                and net["served_sha256"] == digest(folder / "live-served.ndjson"), "changed browser evidence")
        identity = {k:net[k] for k in ("manifest_sha256", "server_sha256", "profile", "network_helper_sha256",
                                      "launcher_sha256", "s5_profile_sha256", "probe_sha256", "served_assets")}
        identity["browser"] = read(folder / "door-states.json")["browser"]
        if variant == "paced":
            assets = identity["served_assets"] = dict(net["served_assets"])
            module = assets.pop("/route/walk-drain-view.js", None)
            require(module == (digest(HERE / "visit/route/walk-drain-view.js") if index else None),
                    "wrong paced page module")
        if common is None:
            common = identity
        require(identity == common, "different server, browser, profile or served application")
        report = check(manifest, folder, depth=8 if key == "ahead" else 1, residuals=variant == "short")
        require(report["transport"] == net["transport"], "transport mismatch")
        require(report["sender"] == "single", "changed retry mode")
        if variant == "short":
            arm = "short" if index else "default"
            require(report.get("send_buffer", {}).get("arm") == arm, "wrong measured send buffer")
            movement = (report.get("return_history") or {}).get("movement")
            require(movement and "sender_timing" in movement.get("first_delivery", {}),
                    "missing first movement delivery")
        camera = report.get("camera_replay")
        require(bool(camera and "live" in camera) == (key == "paced"), "unexpected paced camera trace")
        if variant == "paced":
            require(camera and report.get("send_buffer", {}).get("arm") == "short" and
                    report.get("return_history"), "missing short queue camera control")
            report["return_inputs"] = return_inputs(folder, report)
            if index:
                report["max_heading_delta_rad"] = match_strolls(visits["serial"]["return_inputs"],
                                                                  report["return_inputs"])
                report["paced_module"] = module
        if wasm is not None:
            require(camera and variant in ("short", "paced"), "missing paced camera evidence")
            paths = camera.pop("paths")
            if variant == "paced" and not index:
                # The ordinary visit provides one measured path. Offline
                # alternatives can run beyond closure and belong to --compare-short.
                names = ("recorded", "confirmed", "covered", "bounded", "early",
                         *TAIL_PATHS)
                paths = {name:paths[name] for name in names}
                camera = report["camera_replay"] = dict({name:camera[name] for name in names},
                    control=dict(release_draw=camera["paced_entry"]["release_draw"]))
            report["clearance"] = check_clearance(manifest, wasm, folder, report, net["served_assets"], paths)
        elif camera:
            camera.pop("paths")
        visits[key] = report
    expected = {"serial", variant} if variant != "transport" else {"websocket", "webtransport"}
    require(set(visits) == expected, "missing control")
    return dict(common=common, visits=visits)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("trial", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--allow-deferred", action="store_true", help="include pressure-controlled captures")
    mode.add_argument("--compare", type=Path, help="match an ordinary visit on the other transport")
    mode.add_argument("--compare-ahead", type=Path, help="match a serial WebTransport visit with eight reads")
    mode.add_argument("--compare-admission", type=Path, help="match a serial WebTransport visit with admission hints")
    mode.add_argument("--compare-short", type=Path, help="pair default and short serial send buffers with hints")
    mode.add_argument("--compare-paced", type=Path, help="pair ordinary and paced pages with short send buffers")
    mode.add_argument("--check-chord", action="store_true", help="verify the live 10 cm camera against replay")
    mode.add_argument("--check-fields", action="store_true", help="audit component replacement on a short queue")
    mode.add_argument("--check-panel", action="store_true", help="require a prevented overlap on a short queue")
    mode.add_argument("--check-release", action="store_true", help="verify the live confirmed panel release")
    mode.add_argument("--compare-reuse-drain", type=Path, help="check the projected replay drain without scoring the 800 ms hold")
    mode.add_argument("--compare-project-reuse", type=Path, help="compare two deferred projected visits with reuse second in argument order")
    mode.add_argument("--compare-release-pressure", type=Path, help="compare ordinary and deferred live release")
    mode.add_argument("--check-release-view", action="store_true",
                      help="verify the live camera independently of FIFO eviction reconstruction")
    mode.add_argument("--check-project", action="store_true", help="verify the live three-step display projection")
    mode.add_argument("--check-project-deferred", action="store_true", help="verify projection with pressure deferral")
    mode.add_argument("--check-moving-fields", action="store_true",
                      help="require an evicted moving pose linked to the first resumed draw")
    mode.add_argument("--check-combined", action="store_true", help="verify the live selective 15 cm camera")
    mode.add_argument("--check-expiring", action="store_true", help="verify the live same-host expiring camera")
    parser.add_argument("--chord-sources", type=Path, help="directory containing the two archived camera sources")
    parser.add_argument("--clearance-wasm", type=Path, help="check the buffer pair with the recorded door kernel")
    args = parser.parse_args()
    if args.check_project_deferred:
        args.check_project = args.allow_deferred = True
    reuse_trial = args.compare_project_reuse or args.compare_reuse_drain
    if args.compare_release_pressure or reuse_trial:
        if not args.clearance_wasm:
            parser.error("release comparison requires --clearance-wasm")
        comparison = compare_release_pressure(args.manifest, args.trial, args.compare_release_pressure or reuse_trial,
                                              args.clearance_wasm, args.chord_sources, reuse=bool(reuse_trial),
                                              drain_only=bool(args.compare_reuse_drain))
        print(json.dumps(comparison,indent=2,allow_nan=False))
        raise SystemExit(0)
    check_view = args.check_chord or args.check_expiring or args.check_combined
    fields = args.check_fields or args.check_moving_fields or args.check_panel or args.check_release
    panel = fields or args.check_release_view or args.check_project
    if args.chord_sources and not (check_view or panel and args.clearance_wasm):
        parser.error("--chord-sources requires a live camera check")
    if (check_view or args.check_panel or args.check_release or args.check_release_view or args.check_project) and not args.clearance_wasm:
        parser.error("live camera checks require --clearance-wasm")
    if args.clearance_wasm and not (args.compare_short or args.compare_paced or check_view
                                    or panel):
        parser.error("--clearance-wasm requires a camera or short buffer check")
    controls = {"transport": args.compare, "ahead": args.compare_ahead,
                "admission": args.compare_admission, "short": args.compare_short, "paced": args.compare_paced}
    variant, control = next(((k, path) for k, path in controls.items() if path), (None, None))
    result = (compare(args.manifest, [args.trial, control], variant, args.clearance_wasm) if control
              else check(args.manifest, args.trial, args.allow_deferred,
                         residuals=fields, fields=panel, opening=args.check_project,
                         pressure=args.check_project and args.allow_deferred))
    if panel:
        require(result.get("send_buffer", {}).get("arm") == "short" and result["sender"] == "single",
                "missing short queue sender")
        if fields:
            require(result.get("field_replacements", {}).get("checked_reads"), "missing short queue field trace")
        else:
            result["eviction_analysis"] = "not requested"
        result["return_inputs"] = return_inputs(args.trial, result)
        if args.check_moving_fields:
            require_moving_recovery(result["outage_fields"]["resumed_motion"])
        if args.clearance_wasm:
            replay_transition(args.manifest, args.clearance_wasm, args.trial, result, args.chord_sources)
        if args.check_project:
            confirmation_replay(args.manifest, args.clearance_wasm, args.trial, result)
            camera = result["camera_replay"]
            require(camera.get("live_release", {}).get("projection") and
                    camera["live_release"]["crossing_draw"] == camera["recorded"]["crossing_draw"]
                    and not result["opening_transition"]["overlaps"], "missing live three-step projection")
        if args.check_release or args.check_release_view:
            camera = result["camera_replay"]
            require("projection" not in camera.get("live_release",{}), "unexpected projected camera")
            require(camera.get("live_release", {}).get("boosted") and
                    camera["live_release"]["crossing_draw"] == camera["recorded"]["crossing_draw"]
                    and not result["opening_transition"]["overlaps"], "missing live confirmed crossing")
        if args.check_panel:
            require_panel_guard(result["opening_transition"])
    if check_view:
        expected = "combined" if args.check_combined else "expiring" if args.check_expiring else "chord"
        camera = result.get("camera_replay") or {}
        require(camera.get("live", {}).get("mode") == expected and camera["live"]["changed"]
                and result["sender"] == "single" and result["reader_depth"] == 1, "missing live chord trial")
        net = read(args.trial / "network.json")
        require(net["served_sha256"] == digest(args.trial / "live-served.ndjson"), "changed browser evidence")
        assets = net["served_assets"]
        for name in ("walk-chord-view.js", "client.js"):
            require(assets.get("/route/"+name) == digest((args.chord_sources or HERE / "visit/route") / name),
                    "wrong chord module")
        result["return_inputs"] = return_inputs(args.trial, result)
        paths = {name:camera["paths"][name] for name in ("recorded", "ordinary", "bounded", *TAIL_PATHS)}
        result["clearance"] = check_clearance(args.manifest, args.clearance_wasm, args.trial, result, assets, paths)
    if result.get("camera_replay"):
        result["camera_replay"].pop("paths")
    print(json.dumps(result, indent=2, allow_nan=False))
