#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check score delivery across the main game stream and an opt-in WebTransport stream."""

import argparse
from bisect import bisect_right
from collections import Counter, defaultdict
from datetime import datetime
import hashlib
import json
import math
from pathlib import Path
import re
import runpy
import struct

HERE = Path(__file__).resolve().parent
STREAM = runpy.run_path(str(HERE / "check-score-stream.py"))
QUIC = STREAM["QUIC"]
SCORE = runpy.run_path(str(HERE / "check-tag-score.py"))
OPT_IN = {"a", "b", "load-0", "load-1"}
READERS = {"a", "b", "o", "load-0", "load-1", "load-2", "load-3"}


def framed(payload):
    size = len(payload)
    prefix = bytearray()
    while size >= 128:
        prefix.append((size & 127) | 128)
        size >>= 7
    prefix.append(size)
    return bytes(prefix) + bytes(payload)


def wire_connections(cell, trial, admitted):
    doc = json.loads((cell / "netlog.json").read_bytes())
    kinds = doc["constants"]["logEventTypes"]
    clock = int(doc["constants"]["timeTickOffset"])
    ready = []
    endpoints = defaultdict(set)
    packets = defaultdict(list)
    client_bidi_streams = defaultdict(set)
    for event in doc["events"]:
        args = event.get("params", {})
        kind = event["type"]
        source = event["source"]["id"]
        at = int(event["time"]) + clock
        if kind == kinds["QUIC_SESSION_WEBTRANSPORT_SESSION_READY"]:
            ready.append((source, at))
        elif kind == kinds["QUIC_SESSION_PACKET_RECEIVED"]:
            endpoints[source].add((args["self_address"], args["peer_address"]))
        elif kind == kinds["QUIC_SESSION_STREAM_FRAME_RECEIVED"]:
            stream = args["stream_id"]
            if stream % 4 == 0:
                client_bidi_streams[source].add(stream)
            if args["length"]:
                begin = args["offset"]
                packets[source, stream].append((at, [(begin, begin + args["length"])]))

    all_writes = {region: STREAM["writer_records"]((cell / filename).read_text())
                  for region, filename in (("A", "server.log"), ("B", "target-server.log"))}
    result = {}
    sources = set()
    for a in admitted:
        region, session = a["region"], int(a["sessionId"])
        source = STREAM["only"]((s for s, t in ready if a["startMs"] - QUIC["GUARD_MS"] <= t
                                 <= a["endMs"] + QUIC["GUARD_MS"]), "Chromium admission")
        local, remote = STREAM["only"](endpoints[source], "UDP tuple")
        if remote != trial["regionalEndpoints"][region] or source in sources or client_bidi_streams[source] != {0, 4}:
            raise ValueError("ambiguous connection or unexpected CONNECT/game stream IDs")
        sources.add(source)
        rows = all_writes[region][session]
        first = STREAM["only"]((r for r in rows if r["kind"] == "welcome"), "admission writer")
        if (first["peer"], first["stream"], first["start"], first["end"]) != (local, 4, 0, a["welcomeFrame"]["end"]):
            raise ValueError("Welcome socket or first reliable frame differs")
        streams = {}
        writes = {}
        for w in rows:
            lane = w.get("lane", "game")
            if w["peer"] != local or (lane == "game" and w["stream"] != 4) or (
                    lane == "independent" and (not a["negotiatedChannel"] or w["stream"] % 4 != 3)):
                raise ValueError("writer stream disagrees with admission")
            sid = streams.setdefault(lane, w["stream"])
            if sid != w["stream"] or lane not in ("game", "independent"):
                raise ValueError("unexpected extra score stream")
            key = (lane, w["start"], w["end"])
            if key in writes:
                raise ValueError("reused writer byte range")
            writes[key] = w
        # The rejoining shooter can receive the last score entirely in its initial snapshot.
        if a is not admitted[-1] and bool(a["negotiatedChannel"]) != ("independent" in streams):
            raise ValueError("original reader did not exercise the negotiated writer")
        ranges = {lane: STREAM["StreamRanges"](packets[source, sid]) for lane, sid in streams.items()}
        result[region, session] = dict(source=source, udp=[local, remote], streams=streams, writes=writes, ranges=ranges)
    return result


def check_frame(socket, stamp, lane, snapshot, committed_us):
    frame = stamp["channelFrame"]
    if frame["lane"] != lane:
        raise ValueError(f"score arrived on {frame['lane']} instead of {lane}")
    start, end = frame["start"], frame["end"]
    w = socket["writes"][lane, start, end]
    payload = framed(frame["wirePayload"])
    if (w["kind"] != ("enter" if snapshot else "change") or w["accepted"] != "true" or
            w["entity"] != int(stamp["entity"]) or end - start != len(payload) or
            w["digest"] != hashlib.sha256(bytes(stamp["scoreBytes"])).hexdigest() or
            w["frame_digest"] != hashlib.sha256(payload).hexdigest()):
        raise ValueError("writer and decoded score disagree on subject, contents, frame or range")
    # wtransport-proto 0.7.2 StreamHeader writes QUIC varints 0x54 and session ID 0.
    # The client's bidirectional stream carries its header in the opposite direction.
    header = 3 if lane == "independent" else 0
    coverage = socket["ranges"][lane].cover(header + start, header + end)
    if (coverage["contiguous_ms"] > frame["readUnixMs"] + QUIC["GUARD_MS"] or
            coverage["first_ms"] + QUIC["GUARD_MS"] < w["before_us"]/1000):
        raise ValueError("NetLog coverage contradicts writer or SDK timestamps")
    network = coverage["contiguous_ms"]
    guard = QUIC["GUARD_MS"]
    before = w["before_us"] / 1000
    return dict(source=socket["source"], stream=socket["streams"][lane], lane=lane,
                commit_to_write_ms=round((w["before_us"] - committed_us) / 1000, 3),
                write_to_contiguous_ms=STREAM["delta"](before, network, guard),
                contiguous_to_world_ms=[round(stamp["beforeApplyMs"] - 1 - network - guard, 3),
                                        round(stamp["afterReadMs"] + 1 - network + guard, 3)],
                frame_bytes=len(payload), start=start, end=end, repeated_bytes=coverage["repeated_bytes"],
                prefix_wait_ms=coverage["contiguous_ms"] - coverage["complete_ms"])


def score_motion(window, admitted, reader="b"):
    """Audit the original reader's counters and every admission including reconnects."""
    modes = {"a":window.get("projectShooter",False),"b":window["projectTarget"]}
    if any(type(mode) is not bool for mode in modes.values()) or all(modes.values()):
        raise ValueError("invalid projection mode")
    enabled = modes[reader]
    for row in admitted:
        expected = modes.get(row["name"],False)
        if (row["offerProjection"] is not expected or type(row["projection"]) is not int or
                (row["projection"] <= 0 if expected else row["projection"] != 0)):
            raise ValueError("incorrect projection negotiation")
    sessions = [row for row in admitted if row["name"] == reader]
    if len({row["projection"] for row in sessions}) != 1:
        raise ValueError("projection negotiation changed on reconnect")
    before,after = (window[edge]["readers"][reader] for edge in ("before","after"))
    if before["session"] != sessions[0]["sessionId"] or after["session"] != sessions[0]["sessionId"]:
        raise ValueError("motion session changed")
    result = {}
    for key in ("states","stateBytes","transforms","marked","applied"):
        start,stop = before["motion"][key],after["motion"][key]
        if type(start) is not int or type(stop) is not int or not 0 <= start <= stop:
            raise ValueError("invalid motion counters")
        result[key] = stop-start
    if (result["applied"] > result["marked"] or bool(result["marked"]) != enabled or
            bool(result["applied"]) != enabled or bool(result["states"]) != bool(result["stateBytes"])):
        raise ValueError("unverified reader motion")
    return dict(projected=enabled,**result)


def audit(cell, mode, *, shooter=False):
    trial = json.loads((cell / "probe.log").read_bytes().splitlines()[-1])
    timers = SCORE["audit"](cell)
    wt = trial["transport"] == "webtransport"
    window = trial["channelWindow"]
    admitted = [a for a in trial["admissions"] if "sessionId" in a]
    if (mode != window["mode"] or Counter(a["name"] for a in admitted) != Counter([*READERS, "a"])
            or {p["region"] for p in trial["backgroundPlayers"]} != {"A", "B"}):
        raise ValueError("expected two regions, seven readers and one shooter reconnect")
    for a in admitted:
        offer = mode == "independent" and a["name"] in OPT_IN
        if a["offeredChannel"] != (["paris.tag_player/1"] if offer else []) or len(a["negotiatedChannel"]) != int(offer and wt):
            raise ValueError("offer or negotiated score component differs from trial")
    if (trial["cut"]["heldMs"] < 2000 or min(trial["cut"]["drops"], trial["cut"]["upstreamDrops"]) <= 0 or
            trial["cut"]["replySeenBeforeDisconnect"] or trial["cut"]["committed"] != trial["retry"]["answer"]["bytes"]):
        raise ValueError("expected a durably accepted lost reply and identical replay")
    ordinary = trial["rounds"]
    new_revision = ordinary[-1]["revision"] + 1
    if (len(ordinary) != len({r["revision"] for r in ordinary}) or trial["journalRevision"] != new_revision or
            any(s["targetRevision"] != new_revision for s in trial["final"].values())):
        raise ValueError("score revisions differ on replay")
    sockets = wire_connections(cell, trial, admitted) if wt else {}
    records = []
    for i, t in enumerate(timers["rows"]):
        revision = t["commit"]["revision"]
        recovered = t["recovered"]
        stamps = trial["cut"]["cutScoreObservations"] if recovered else ordinary[i]["scoreObservations"]
        for field, observations in t["post_save_to_sdk_ms"].items():
            for name, elapsed in observations.items():
                stamp = stamps[name][field]
                a = STREAM["only"]((a for a in admitted if a["name"] == name and a["sessionId"] == stamp["session"]),
                                   "observing player session")
                snapshot = recovered and name == "a"
                if (stamp["entity"] != trial["subjects"]["a" if field == "action" else "b"] or
                        (a is admitted[-1]) != snapshot):
                    raise ValueError("score's observed subject or connection generation differs")
                lane = "independent" if a["negotiatedChannel"] and not snapshot else "game"
                row = dict(revision=revision, field=field, reader=name, region=a["region"], session=stamp["session"],
                           recovered=recovered, commit_to_sdk_ms=elapsed)
                if wt:
                    row.update(check_frame(sockets[a["region"], int(a["sessionId"])], stamp, lane, snapshot, t["commit"]["committed_us"]))
                records.append(row)
    summary = dict(observations=len(records), rounds=len(ordinary), recovered_revision=new_revision,
                   commit_to_sdk_ms=timers["summary"])
    if wt:
        before, after = window["before"], window["after"]
        if before["readers"].keys() != READERS or after["readers"].keys() != READERS or after["unixMs"] <= before["unixMs"]:
            raise ValueError("incomplete traffic window")
        if "projectTarget" in window:
            summary["target_motion"] = score_motion(window,admitted)
            if "projectShooter" in window:
                summary["shooter_motion"] = score_motion(window,admitted,"a")
        traffic = {}
        for name in sorted(READERS):
            beg, stop = before["readers"][name], after["readers"][name]
            if beg["session"] != stop["session"]:
                raise ValueError("connection generation changed inside the scoring window")
            delta = {k:stop["laneEnds"][k] - beg["laneEnds"][k] for k in ("game", "independent")}
            if (min(delta.values()) < 0 or not delta["game"] or
                    bool(delta["independent"]) != (name in OPT_IN and mode == "independent")):
                raise ValueError("unexpected stream byte count")
            traffic[name] = delta
        summary["duration_ms"] = after["unixMs"] - before["unixMs"]
        summary["reliable_bytes"] = traffic
        summary["reliable_bytes_per_second"] = round(1000 * sum(sum(p.values()) for p in traffic.values())
                                                     / summary["duration_ms"], 2)
    if shooter:
        summary["shooter"] = shooter_timeline(cell,trial,records,sockets)
    inputs = ["probe.log", "server.log", "target-server.log"] + (["netlog.json"] if wt else [])
    return dict(inputs_sha256={name:QUIC["digest"](cell / name) for name in inputs}, summary=summary, rows=records)


def served_modules(site_log, checkout):
    # Resolve only paths from successful module GETs, using the same roots as serve-visit.py.
    directories = {"osage-sdk": checkout / "packages/sdk-ts/dist",
                   "protobuf": checkout / "node_modules/@bufbuild/protobuf/dist/esm"}
    files = {}
    for group, module in re.findall(r'"GET /(osage-sdk|protobuf)/([a-zA-Z0-9_./-]+\.js) HTTP/1\.[01]" 200 ', site_log):
        relative = Path(module)
        if relative.is_absolute() or ".." in relative.parts:
            raise ValueError("module URL escaped its hosted directory")
        files[f"/{group}/{module}"] = QUIC["digest"](directories[group] / relative)
    if "/osage-sdk/independent.js" not in files or "/protobuf/index.js" not in files:
        raise ValueError("missing SDK or protobuf module requests")
    return files


def request_copies(packets, candidates, end, acks=()):
    """Cover the original game-stream interval again, allowing fragmented copies."""
    if len(candidates) != 1:
        return None
    original = STREAM["only"]((p for p in packets if p["number"] == candidates[0]),"original request")
    interval, = original["ranges"]
    lo,hi = interval
    spans,parts = [],[]
    complete = confirmed = None
    acknowledged = []
    for p in packets:
        if p["number"] <= original["number"] or p["time"] > end+QUIC["GUARD_MS"]:
            continue
        overlap = [(max(a,lo),min(b,hi)) for a,b in p["ranges"] if a < hi and lo < b]
        if not overlap:
            continue
        spans = QUIC["merged"]([*spans,*overlap])
        delay = round(p["time"]-original["time"],3)
        ack = next((at for at,frame in acks if at >= p["time"]-1 and
                    frame["smallest_observed"] <= p["number"] <= frame["largest_observed"] and
                    p["number"] not in frame["missing_packets"]),None)
        parts.append(dict(packet=p["number"],after_ms=delay,kind=p["kind"],ranges=overlap,ack_ms=ack))
        if ack is not None:
            acknowledged.append((ack,overlap))
        if complete is None and spans == [(lo,hi)]:
            complete = delay
    covered = []
    for at,ranges in sorted(acknowledged):
        covered = QUIC["merged"]([*covered,*ranges])
        if covered == [(lo,hi)]:
            confirmed = round(at-original["time"],3)
            break
    return dict(packet=original["number"],sent_ms=original["time"],interval=interval,parts=parts,complete_after_ms=complete,
                copy_ack_after_ms=confirmed)


def release_frames(trace, polls):
    """Match the first inclusive file publication that permits each region update."""
    frames = {}
    last, previous = 100, 0
    origin_lo,origin_hi = 0,float("inf")
    ticks = iter(sorted(polls))
    tick = next(ticks,None)
    for (limit,lo,hi),(key,early,late) in zip(trace["unix_us"],trace["late_us"],strict=True):
        if not (last < limit == key and previous <= lo <= hi and 0 <= early <= late):
            raise ValueError("invalid tick publication")
        # Monotonic samples surround the wall samples. Intersect the possible
        # clock origins, allowing for microsecond rounding and truncation.
        offset = (limit-100)*1_000_000
        origin_lo = max(origin_lo, hi-late-(offset+29)//30-1)
        origin_hi = min(origin_hi, lo-early-offset//30+2)
        if origin_lo > origin_hi:
            raise ValueError("inconsistent wall and monotonic tick clocks")
        while tick is not None and tick <= limit:
            before,after,capture,_ = polls[tick]
            if not (tick == last+1 and lo <= before <= after <= capture):
                raise ValueError("missing or premature region update")
            extra = (limit-tick)*1_000_000
            frames[tick] = dict(tick=tick,limit=limit,unix_us=[lo,hi],
                late_us=[early+extra//30,late+(extra+29)//30],
                poll_us=[max(0,before-hi),after-lo],capture_us=capture,
                lag_us=[max(0,capture-hi),capture-lo])
            last = tick
            tick = next(ticks,None)
        last,previous = limit,hi
    if tick is not None or not frames:
        raise ValueError("incomplete tick publication trace")
    return frames


def history_phases(lines, polls, fields):
    """Account for the interval from the completed empty poll to history capture."""
    stages = defaultdict(dict)
    for line in lines:
        if "osage_update_stages:" not in line:
            continue
        event = fields(line)
        name = event["stage"]
        if name not in ("history","record"):
            continue
        tick = int(event["tick"])
        if name in stages[tick]:
            raise ValueError(f"duplicate {name} for tick {tick}")
        stages[tick][name] = event
    if not stages:  # Older timed trials did not enable the stage trace.
        return {}
    durations = runpy.run_path(str(HERE/"audit-mirror-s5.py"))["record_durations"]
    phases = {}
    for tick,(_,cutoff,capture,_) in polls.items():
        if set(stages[tick]) != {"history","record"}:
            raise ValueError(f"incomplete history trace for tick {tick}")
        history = stages[tick]["history"]
        begin,record,end = (int(history[k]) for k in ("begin_us","record_us","end_us"))
        if not cutoff <= begin <= record <= end <= capture:
            raise ValueError(f"history outside poll and capture for tick {tick}")
        parts = durations(tick,history,stages[tick]["record"])
        phases[tick] = dict(poll_to_history=begin-cutoff,geometry=record-begin,**parts,
                            record_to_capture=capture-end)
    return phases


def history_overruns(releases, requests):
    """Report full-period poll-to-capture delays and concurrent view intervals."""
    measured = [r for r in releases.values() if "poll_to_capture_us" in r]
    if not measured:
        return None
    if len(measured) != len(releases):
        raise ValueError("partial poll-to-capture coverage")
    rows = []
    for frame in measured:
        tick = frame["tick"]
        parts = frame["poll_to_capture_us"]
        total = sum(parts.values())
        if total*30 <= 1_000_000:
            continue
        overlap = [r["sequence"] for r in requests if r["view"] <= tick <= r["decision"]["tick"]]
        following = next((r["view"] for r in requests if r["view"] > tick),None)
        rows.append(dict(tick=tick,total_us=total,next_view=following,
                         next_view_lag_us=releases[following]["lag_us"] if following is not None else None,
                         sync_us=parts["file_sync"]+parts["directory_sync"],
                         longest=max(parts,key=parts.get),sequences=overlap))
    return dict(captures=len(measured),overruns=rows)


def release_window(frames,view,tick):
    first,last = frames[view],frames[tick]
    elapsed = last["capture_us"]-first["capture_us"]
    if first["limit"] == last["limit"]:
        span = [0,0]
    else:
        span = [last["unix_us"][i]-first["unix_us"][1-i] for i in (0,1)]
    return dict(view=view,tick=tick,capture_interval_us=elapsed,release_interval_us=span,
                view_lag_us=first["lag_us"],decision_lag_us=last["lag_us"],
                lag_reduction_us=[v-elapsed for v in span])


def deadline_order(bounds):
    """Classify a signed time difference without resolving ties or clock overlap."""
    lo,hi = bounds
    if lo > hi:
        raise ValueError("reversed clock bounds")
    return "before" if hi < 0 else "after" if lo > 0 else "overlap"


def repeat_deadline(d, start, repeat, polls, event):
    """Bound the last eligible inbox poll separately from the later world eviction."""
    view = d["view_tick"]
    trim = int(event["tick"])
    last = trim-1
    before,after,_,logical = polls[last]
    _,cutoff,capture,now = polls[trim]
    if not (view <= last and int(event["frame_tick"]) == view and
            int(event["frame_ns"]) == d["frame_ns"] and int(event["now_ns"]) == now and
            logical <= d["deadline_ns"] < now and event["over_window"] == "true" and
            event["at_capacity"] == "false" and before <= after <= cutoff <= capture and
            (d["adjudication_tick"] >= trim) == (d["reason"] == "view tick expired")):
        raise ValueError("inconsistent repeat eviction")
    guard = QUIC["GUARD_MS"]
    def remaining(lo,hi):
        return [round(lo/1000-repeat-guard,3),round(hi/1000-repeat+guard,3)]
    gate = d["gateway_unix_us"]
    result = dict(eviction_tick=trim,last_eligible_tick=last,
                  view_age_at_submit_ms=STREAM["delta"](d["capture_unix_us"]/1000,start,guard),
                  submit_to_repeat_ms=round(repeat-start,3),
                  repeat_to_last_poll_ms=remaining(before,after),
                  repeat_to_eviction_ms=remaining(cutoff,capture),
                  gateway_to_last_poll_us=[before-gate,after-gate])
    result["gateway_relative_to_repeat"] = deadline_order(STREAM["delta"](repeat,gate/1000,guard))
    result["last_poll_relative_to_gateway"] = deadline_order(result["gateway_to_last_poll_us"])
    if "gateway_sent_unix_us" in d:
        sent = d["gateway_sent_unix_us"]
        result["forward_to_last_poll_us"] = [before-sent,after-sent]
    return result


def copy_budget(attempts, requests):
    """Replay same-cell single-send enqueue intervals against each missed poll."""
    samples = []
    sizes = []
    for row,req in zip(attempts,requests,strict=True):
        size = row["requestFrameBytes"]
        if type(size) is not int or size <= 0 or row["sequence"] != req["sequence"]:
            raise ValueError("invalid action frame charge")
        sizes.append(size)
        copies = req["copies"]
        if copies is not None and not copies["parts"] and not row["duplicate"]:
            lo,hi = req["decision"]["submit_to_enqueue_ms"]
            if lo > hi or hi < 0:
                raise ValueError("invalid enqueue bounds")
            samples.append((max(0,lo),hi))
    if not samples:
        raise ValueError("no single sends for copy comparison")
    missed = []
    for req in requests:
        if not req["expired"]:
            continue
        lo,hi = req["decision"]["submit_to_last_poll_ms"]
        if lo > hi:
            raise ValueError("invalid poll bounds")
        # A tie with the final empty inbox poll does not resolve admission.
        margins = [(round(lo-b,3),round(hi-a,3)) for a,b in samples]
        counts = []
        for steps in range(5):
            delay = steps*1000/30
            counts.append(dict(steps=steps,before=sum(a>delay for a,_ in margins),
                               after=sum(b<delay for _,b in margins)))
        missed.append(dict(sequence=req["sequence"],submit_to_last_poll_ms=[lo,hi],
                           earliest_margin_ms=min(a for a,_ in margins),
                           latest_margin_ms=max(b for _,b in margins),counts=counts))
    timers = []
    for steps in range(5):
        delay = steps*1000/30
        pending = [row for row in attempts if row["actionMs"] >= delay]
        timers.append(dict(steps=steps,pending=len(pending),expired=sum(r["status"]==2 for r in pending),
                           framed_bytes=sum(r["requestFrameBytes"] for r in pending)))
    return dict(single_sends=len(samples),attempts=len(sizes),timers=timers,
                duplicate_controls=sum(r["duplicate"] for r in attempts),
                extra_framed_bytes=sum(sizes),min_bytes=min(sizes),max_bytes=max(sizes),missed=missed)


def shooter_decisions(cell, attempts, requests, session, actor):
    """Align the logical history deadline with browser and gateway observations."""
    clock = runpy.run_path(str(HERE/"check-tag-action-clock.py"))
    timeline = []
    duplicates = {(session,int(r["requestId"]),actor) for r in attempts if r["duplicate"]}
    log = cell/"server.log"
    journal = cell/"score-journal.json"
    paths = [cell/f"score-at-{r['sequence']}.json" for r in attempts if r["sequence"]%32 == 0]
    snapshots = [json.loads(path.read_bytes()) for path in paths]
    evictions = {}
    decisions = clock["reduce"](log,log,journal,timeline=timeline,duplicate_keys=duplicates,
                                snapshots=snapshots,eviction_events=evictions)
    if any(a[1] > b[1] for a,b in zip(timeline,timeline[1:])):
        raise ValueError("nonmonotonic capture timestamps")
    frames = {}
    trace = cell/"tick-releases.json"
    if trace.exists():
        polls = clock["linked_polls"](log)
        frames = release_frames(json.loads(trace.read_bytes()),polls)
        with log.open() as lines:
            for tick,parts in history_phases(lines,polls,clock["fields"]).items():
                frames[tick]["poll_to_capture_us"] = parts
        paths.append(trace)
    clocks = {i:(wall,logical) for i,wall,logical in timeline}
    by_id = {(d["session"],d["request"],d["actor"]):d for d in decisions}
    if len(by_id) != len(decisions):
        raise ValueError("duplicate sporting decision")
    for row,req in zip(attempts,requests,strict=True):
        d = by_id.pop((session,int(row["requestId"]),actor))
        if (any(d[k] != row[j] for k,j in (("sequence","sequence"),("epoch","epoch"),("view_tick","viewTick"),
                ("reason","reason"),("durable_result","bytes"))) or
                d["status"] != ("Rejected" if req["expired"] else "Ok") or
                (not req["expired"] and row["commitTick"] != d["adjudication_tick"])):
            raise ValueError("shooter decision disagrees with browser")
        view,tick = d["view_tick"],d["adjudication_tick"]
        gate,region,lookup = (d[k+"_unix_us"] for k in ("gateway","region","lookup"))
        if not d["capture_unix_us"] <= gate <= region <= clocks[tick][0] <= lookup:
            raise ValueError("invalid shooter clock ordering")
        bounds = [(name,clock["capture_bounds"](timeline,t,view,tick))
                  for name,t in (("gateway",gate),("region",region))]
        start = row["startUnixMs"]
        # RegionSet::Receive precedes history trimming in World, then lookup.
        eviction = d["eviction"]
        if eviction and eviction["tick"] > tick:
            raise ValueError("history eviction follows decision")
        req["decision"] = dict(request=d["request"],tick=tick,age_ns=d["age_ns"],
            eviction=eviction,trimmed_on_admission=bool(eviction and eviction["tick"] == tick),
            stage=clock["expiry_stage"](d,clocks,bounds),capture_ticks=dict(bounds),
            capture_to_browser_ms=STREAM["delta"](d["capture_unix_us"]/1000,start-row["ageAtSendMs"],QUIC["GUARD_MS"]),
            submit_to_gateway_ms=STREAM["delta"](start,gate/1000,QUIC["GUARD_MS"]),
            gateway_to_region_us=d["gateway_to_region_monotonic_us"],region_to_lookup_us=lookup-region,
            gateway_to_lookup_us=lookup-gate,capture_to_lookup_us=lookup-d["capture_unix_us"],
            capture_interval_us=clocks[tick][0]-d["capture_unix_us"],
            lookup_to_record_us=d["recorded_unix_us"]-lookup)
        if frames:
            req["decision"]["window"] = release_window(frames,view,tick)
            guard = QUIC["GUARD_MS"]
            sent = d["gateway_sent_unix_us"]
            req["decision"]["submit_to_enqueue_ms"] = [round(gate/1000-start-guard,3),
                                                        round(sent/1000-start+guard,3)]
            if "marker" in row or "viewFrames" in row:
                trim = int(evictions[view]["tick"])
                if not polls[trim-1][3] <= d["deadline_ns"] < polls[trim][3]:
                    raise ValueError("invalid marker deadline")
                req["decision"]["last_poll_us"] = polls[trim-1][:2]
                req["decision"]["enqueue_us"] = [gate,min(sent,region)]
            if req["expired"]:
                last = eviction["tick"]-1
                if not (eviction["over_window"] and not eviction["at_capacity"] and
                        polls[last][3] <= d["deadline_ns"] < polls[last+1][3]):
                    raise ValueError("missing window expiration")
                req["decision"]["submit_to_last_poll_ms"] = [
                    round(polls[last][0]/1000-start-guard,3),round(polls[last][1]/1000-start+guard,3)]
        copies = req["copies"]
        if copies and copies["complete_after_ms"] is not None:
            repeat = copies["sent_ms"]+copies["complete_after_ms"]
            req["decision"]["repeat_to_gateway_ms"] = STREAM["delta"](repeat,gate/1000,QUIC["GUARD_MS"])
            if frames:
                if view not in evictions:
                    raise ValueError("missing repeat eviction")
                deadline = repeat_deadline(d,start,repeat,polls,evictions[view])
                deadline["original_ack_seen"] = req["ack_ms"] is not None
                deadline["repeat_ack_seen"] = copies["copy_ack_after_ms"] is not None
                req["decision"]["repeat_deadline"] = deadline
    return {path.name:QUIC["digest"](path) for path in [*paths,journal]},frames


def marker_arrivals(text, server):
    """Quinn's transport receipt stamps precede application dispatch."""
    datagrams,streams = {},defaultdict(list)
    handle = server["handle"]
    pattern = re.compile(r"drive\{id=(\d+)\}:recv\{space=Data pn=(\d+)\}: quinn_proto::connection: got "
                         r"(?:datagram frame len=(\d+)|stream frame id=client bidirectional stream 1 offset=(\d+) len=(\d+))")
    for line in text.splitlines():
        m = pattern.search(line)
        if not m or int(m[1]) != handle:
            continue
        at = round(datetime.fromisoformat(line.split()[0]).timestamp()*1_000_000)
        if not server["start_ms"] <= at/1000 <= server["end_ms"]:
            continue
        pn = int(m[2])
        if m[3]:
            if pn in datagrams:
                raise ValueError("ambiguous shooter datagram")
            datagrams[pn] = (int(m[3]),at)
        else:
            streams[pn].append((int(m[4]),int(m[4])+int(m[5]),at))
    return datagrams,streams


def score_markers(attempts, requests, packets, arrivals, acks=()):
    datagrams,streams = arrivals
    guard = QUIC["GUARD_MS"]
    sent = [p for p in packets if p.get("datagrams")]
    if len(sent) != len(attempts) or not datagrams:
        raise ValueError("incomplete marker trial")
    rows = []
    for row,req,p in zip(attempts,requests,sent,strict=True):
        marker = row["marker"]
        start,issued,pn = row["startUnixMs"],marker["startUnixMs"],p["number"]
        size = marker["bytes"] + 1  # Quarter Stream ID of CONNECT stream zero.
        if not (row["sequence"] == marker["sequence"] == req["sequence"] and
                row["requestFrameBytes"] == marker["bytes"] and p["datagrams"] == [size] and
                issued-start >= 1000/30-0.001 and issued-guard <= p["time"] <= row["endUnixMs"]+guard):
            raise ValueError("marker does not match submission")
        item = dict(sequence=req["sequence"],expired=req["expired"],packet=pn,bytes=size,
                    timer_ms=round(issued-start,3),sent_after_ms=round(p["time"]-start,3),
                    received=pn in datagrams,original_received=None)
        copies = req["copies"]
        if copies:
            original = copies["packet"]
            if original >= pn:
                raise ValueError("marker did not follow original packet")
            spans = streams.get(original,[])
            if spans and QUIC["merged"]([(x,y) for x,y,_ in spans]) != [tuple(copies["interval"])]:
                raise ValueError("original packet offsets disagree")
            if not spans and req.get("ack_ms") is not None:
                raise ValueError("acknowledged original missing from Quinn trace")
            item["original_received"] = bool(spans)
            if spans:
                original_at = max(t for _,_,t in spans)
                if original_at/1000 < copies["sent_ms"]-guard:
                    raise ValueError("invalid original receipt")
                item["original_transit_ms"] = STREAM["delta"](copies["sent_ms"],original_at/1000,guard)
                if not copies["parts"] and not row["duplicate"]:
                    lo,hi = req["decision"]["enqueue_us"]
                    if not original_at <= lo <= hi:
                        raise ValueError("invalid original dispatch order")
                    item["dispatch_us"] = [lo-original_at,hi-original_at]
        item["ack_seen"] = any(t >= p["time"]-1 and ack["smallest_observed"] <= pn <= ack["largest_observed"]
                               and pn not in ack["missing_packets"] for t,ack in acks)
        if item["ack_seen"] and pn not in datagrams:
            raise ValueError("acknowledged marker missing from Quinn trace")
        if pn in datagrams:
            length,at = datagrams[pn]
            if length != size or at/1000 < p["time"]-guard:
                raise ValueError("invalid marker receipt")
            item["transit_ms"] = STREAM["delta"](p["time"],at/1000,guard)
            if not req.get("stale_control"):
                item["poll_margin_us"] = [t-at for t in req["decision"]["last_poll_us"]]
            if item["original_received"]:
                item["original_to_marker_us"] = at-original_at
        rows.append(item)
    if not any(r["original_received"] for r in rows) or set(datagrams)-{p["number"] for p in sent}:
        raise ValueError("unmatched shooter transport trace")
    return rows


def marker_dispatch(rows):
    """Apply observed single-send dispatch brackets to each independent marker margin."""
    samples = [r["dispatch_us"] for r in rows if "dispatch_us" in r]
    if not samples:
        raise ValueError("no original dispatch samples")
    limits = [min(a for a,_ in samples),max(b for _,b in samples)]
    for row in rows:
        if row["received"]:
            low,high = row["poll_margin_us"]
            row["modeled_margin_us"] = [low-limits[1],high-limits[0]]
    return dict(samples=len(samples),range_us=limits)


def view_delivery(row, decision, capture_us, sent, received, fields, projection=0):
    """Time the four required changes independently, then their common readable prefix."""
    tick = row["viewTick"]
    frames = row["viewFrames"]
    if len(frames)!=4 or len({f["entity"] for f in frames})!=4 or len({f["type"] for f in frames})!=1:
        raise ValueError("expected four distinct display changes")
    guard = QUIC["GUARD_MS"]
    changes = []
    for role,frame in zip(("actor","target","gate","region"),frames,strict=True):
        start,end = frame["start"],frame["end"]
        payload = frame["payload"]
        envelope = fields(payload,blobs=True)
        if set(envelope)!={4} or frame["lane"]!="game" or len(framed(payload))!=end-start:
            raise ValueError("invalid display frame or offsets")
        change = fields(envelope[4],blobs=True)
        component = fields(change[2],blobs=True)
        display = fields(component[2],blobs=True)
        if 4 in change and (change[4]!=1 or not projection or projection!=frame["type"] or not display.get(3)):
            raise ValueError("invalid display projection marker")
        if (set(change)-{4}!={1,2} or change[1]!=int(frame["entity"]) or component[1]!=frame["type"] or
                display[1]!=tick or display[2]!=1 or (role!="region" and not display.get(3))):
            raise ValueError("display identity or tick mismatch")
        if role != "region":
            position = list(row[{"actor":"eyes","target":"otherFeet","gate":"gateAtView"}[role]])
            if role == "actor":
                position[1] -= 1.65
            # The probe re-encodes canonical proto3 Vec3 fields, omitting zero coordinates.
            expected = b"".join(struct.pack("<Bf",tag,value) for tag,value in zip((13,21,29),position,strict=True)
                                if value != 0)
            if fields(display[3],blobs=True)[1] != expected:
                raise ValueError("display translation disagrees with selected geometry")
        built,arrived = sent.cover(start,end),received.cover(start,end)
        STREAM["match_arrivals"](built,arrived,guard)
        if (built["first_ms"] < capture_us/1000 or
                arrived["contiguous_ms"] > frame["readUnixMs"]+guard or
                not frame["readUnixMs"] <= frame["decodedUnixMs"] <= frame["callbackUnixMs"]):
            raise ValueError("inconsistent view delivery times")
        changes.append(dict(role=role,start=start,end=end,first_send_ms=built["first_ms"],
                            repeat_bytes=built["repeated_bytes"],complete_ms=arrived["complete_ms"],
                            contiguous_ms=arrived["contiguous_ms"],callback_ms=frame["callbackUnixMs"]))
    changes.sort(key=lambda c:c["start"])
    if any(a["end"]>b["start"] or a["callback_ms"]>b["callback_ms"] for a,b in zip(changes,changes[1:])):
        raise ValueError("overlapping or reversed view frames")
    callback = changes[-1]["callback_ms"]
    if abs(callback-(row["startUnixMs"]-row["ageAtSendMs"])) > .001:
        raise ValueError("last display callback differs from selected sample")
    complete = max(c["complete_ms"] for c in changes)
    readable = changes[-1]["contiguous_ms"]
    missing = gap = None
    if complete < readable:
        index = bisect_right(received.prefix_times,complete)
        missing = received.prefixes[index-1] if index else 0
        built,arrived = sent.cover(missing,missing+1),received.cover(missing,missing+1)
        STREAM["match_arrivals"](built,arrived,guard)
        if not complete < arrived["complete_ms"] <= readable:
            raise ValueError("first gap does not delay the view")
        gap = dict(before_view=missing<changes[0]["start"],first_send_ms=built["first_ms"],
                   repeated=built["repeated_bytes"]>0,filled_ms=arrived["complete_ms"])
    before,after = decision["last_poll_us"]
    return dict(sequence=row["sequence"],tick=tick,changes=changes,first_gap_offset=missing,gap=gap,
                capture_to_first_send_ms=round(min(c["first_send_ms"] for c in changes)-capture_us/1000,3),
                prefix_wait_ms=readable-complete,complete_ms=complete,readable_ms=readable,
                capture_to_complete_ms=STREAM["delta"](capture_us/1000,complete,guard),
                readable_to_callback_ms=STREAM["delta"](readable,callback,guard),
                callback_to_poll_ms=[round(before/1000-callback-guard,3),round(after/1000-callback+guard,3)])


def publication_intervals(display, regional, batch, enqueue, writer, constructed):
    """Use send entry and enqueue entry because a consumer can run before send returns."""
    stamps = [display,regional["before_us"],batch["received_us"],batch["locked_us"],
              enqueue["before_us"],writer["dequeued_us"],writer["before_us"],constructed]
    if (stamps != sorted(stamps) or regional["after_us"] < regional["before_us"] or
            not enqueue["before_us"] <= enqueue["after_us"] <= batch["delivered_us"] or
            writer["after_us"] < writer["before_us"] or
            enqueue["accepted"]!="true" or writer["accepted"]!="true"):
        raise ValueError("invalid display publication order or rejected write")
    names = ("display_to_publish","publish_to_gateway","gateway_lock","fanout","enqueue_to_dequeue",
             "dequeue_to_write","write_to_construct")
    return dict(elapsed_us=dict(zip(names,(b-a for a,b in zip(stamps,stamps[1:])),strict=True)),
                total_us=constructed-display,write_us=writer["after_us"]-writer["before_us"],
                return_to_construct_us=constructed-writer["after_us"])


def view_publications(cell, text, server, socket, attempts, requests, fields):
    stages = runpy.run_path(str(HERE/"check-tag-stages.py"))
    events,_,_ = stages["read_events"](cell/"server.log","deferred")
    batches = events["osage_publication_batch"]
    sends,queues,displays = defaultdict(list),defaultdict(list),{}
    for r in events["osage_region_publication"]:
        sends[r["entity"],r["digest"]].append(r)
    for r in events["osage_publication"]:
        if r["session"] == server["session"] and r["kind"] == "change":
            queues[r["entity"],r["digest"]].append(r)
    for line in text.splitlines():
        if 'osage_update_stages: stage="display"' not in line:
            continue
        r = dict(stages["FIELD"].findall(line))
        tick = int(r["tick"])
        if tick in displays:
            raise ValueError("duplicate view installation")
        if r["complete"] == "true":
            displays[tick] = int(r["end_us"])
    quinn = runpy.run_path(str(HERE/"check-score-quinn-sender.py"))
    _,signals,acks,_ = quinn["quinn_events"](cell/"server.log",server["handle"])
    for row,req in zip(attempts,requests,strict=True):
        delivery = req["delivery"]
        display = displays[delivery["tick"]]
        changes = {c["start"]:c for c in delivery["changes"]}
        measurements = []
        for f in row["viewFrames"]:
            change = changes[f["start"]]
            w = socket["writes"]["game",f["start"],f["end"]]
            raw = fields(fields(fields(f["payload"],blobs=True)[4],blobs=True)[2],blobs=True)[2]
            key = int(f["entity"]),hashlib.sha256(raw).hexdigest()
            if ((w["entity"],w["digest"])!=key or w["kind"]!="change" or
                    w["frame_digest"]!=hashlib.sha256(framed(f["payload"])).hexdigest()):
                raise ValueError("display frame differs from original game writer")
            regional = STREAM["only"](sends[key],"regional display publication")
            enqueue = STREAM["only"](queues[key],"shooter display enqueue")
            if regional["tick"] != delivery["tick"]:
                raise ValueError("wrong regional display tick")
            batch = batches[enqueue["dispatch"]-1]
            end = round(change["first_send_ms"]*1000)
            rec = publication_intervals(display,regional,batch,enqueue,w,end)
            start = w["after_us"]
            delays = [end-round(t*1000) for t,_,_ in acks if start <= round(t*1000) <= end]
            rec.update(role=change["role"],dispatch=enqueue["dispatch"],first_send_us=end,
                       signals=dict(Counter(name for t,name in signals if start <= round(t*1000) <= end)),
                       acks=len(delays),last_ack_to_construct_us=min(delays,default=None))
            measurements.append(rec)
        delivery["publication"] = sorted(measurements,key=lambda r:r["first_send_us"])


def shooter_timeline(cell,trial,records,sockets):
    """Link ordinary shooter requests and score arrivals before the separate outage."""
    endpoints = trial["regionalEndpoints"]
    client = QUIC["client_trace"](cell/"netlog.json",endpoints,trial["retry"].get("duplicateSessionRefusals",0),
                                  len(trial["backgroundPlayers"]),trial["admissions"])
    server = QUIC["server_trace"](cell/"server.log",endpoints,len(trial["backgroundPlayers"]))
    scores = [r for r in records if r["reader"] == "a" and r["field"] == "target" and not r["recovered"]]
    if len(scores) != 48 or any(r["source"] != client["source"] or int(r["session"]) != server["session"]
                                or r["lane"] != "independent" for r in scores):
        raise ValueError("unmatched original shooter score lane")
    requests = []
    attempts = sorted(trial["rounds"]+trial["expiredDuringPlay"],key=lambda r:r["sequence"])
    if any(a["sequence"] >= b["sequence"] or a["endUnixMs"] > b["startUnixMs"]
           for a,b in zip(attempts,attempts[1:])):
        raise ValueError("overlapping or repeated shooter attempts")
    for row in attempts:
        info = QUIC["classify"](row,client,server)
        copies = request_copies(client["packets"],info["candidate_packet_numbers"],row["endUnixMs"],client["acks"])
        requests.append(dict(sequence=row["sequence"],view=row["viewTick"],revision=row["revision"],
                             expired=row["status"]==2,candidates=info["candidate_packet_numbers"],
                             residence_ms=round(row["ageAtSendMs"],3),
                             action_ms=info["action_ms"],copies=copies,
                             ack_ms=info.get("raw_ack_rtt_ms"),exclusions=info["excluded_because"]))

    text = (cell/"server.log").read_text()
    sid = STREAM["only"]({r["stream"] for r in scores},"shooter score stream")
    streams = QUIC["parse_server_log"](text,True)[2][server["handle"]]
    frames = streams[sid]
    sent = STREAM["StreamRanges"]([(t,spans) for t,spans,_ in frames if t <= server["end_ms"]])
    received = sockets["A",server["session"]]["ranges"]["independent"]
    writes = {(w["start"],w["end"]):w for w in STREAM["writer_records"](text)[server["session"]] if w["stream"] == sid}
    stages = []
    for row in scores:
        start,end = row["start"],row["end"]
        writer = writes[start,end]
        built = sent.cover(start+3,end+3)
        arrived = received.cover(start+3,end+3)
        STREAM["match_arrivals"](built,arrived,QUIC["GUARD_MS"])
        stages.append(dict(revision=row["revision"],commit_to_sdk_ms=row["commit_to_sdk_ms"],
            commit_to_write_ms=row["commit_to_write_ms"],
            write_to_first_ms=round(built["first_ms"]-writer["before_us"]/1000,3),
            first_to_complete_ms=STREAM["delta"](built["first_ms"],arrived["complete_ms"],QUIC["GUARD_MS"]),
            prefix_wait_ms=row["prefix_wait_ms"],contiguous_to_world_ms=row["contiguous_to_world_ms"],
            repeated_at_sender=built["repeated_bytes"],ambiguous_copy=any(f["ambiguous_copy"] for f in arrived["frames"])))
    journal,releases = None,{}
    if "osage_input_cutoff:" in text and not (cell/"tick-releases.json").exists():
        raise ValueError("missing release trace for timed regional polls")
    if (cell/"score-journal.json").exists():
        journal,releases = shooter_decisions(cell,attempts,requests,server["session"],int(trial["subjects"]["a"]))
    if any("viewFrames" in row for row in attempts):
        fields = runpy.run_path(str(HERE/"check-tag-action-clock.py"))["uint_fields"]
        outgoing = STREAM["StreamRanges"]([(t,spans) for t,spans,_ in streams[QUIC["GAME_STREAM"]] if t<=server["end_ms"]])
        incoming = sockets["A",server["session"]]["ranges"]["game"]
        original, = [a for a in trial["admissions"] if a["name"]=="a" and int(a.get("sessionId",-1))==server["session"]]
        for row,req in zip(attempts,requests,strict=True):
            if [f["entity"] for f in row["viewFrames"][:2]] != [trial["subjects"]["a"],trial["subjects"]["b"]]:
                raise ValueError("wrong shooter or target in view")
            req["delivery"] = view_delivery(row,req["decision"],releases[req["view"]]["capture_us"],
                                            outgoing,incoming,fields,original.get("projection",0))
        if "osage_region_publication:" in text:
            view_publications(cell,text,server,sockets["A",server["session"]],attempts,requests,fields)
    markers = stale_marker = None
    if any("marker" in row for row in [*attempts,trial.get("stale",{})]):
        stale = trial["stale"]
        if stale["sequence"] <= attempts[-1]["sequence"] or stale["reason"] != "view tick expired":
            raise ValueError("invalid stale marker control")
        control = dict(sequence=stale["sequence"],expired=True,copies=None,stale_control=True)
        markers = score_markers([*attempts,stale],[*requests,control],client["packets"],
                                marker_arrivals(text,server),client["acks"])
        stale_marker = markers.pop()
    windows = [release_window(releases,t-7,t) for t in releases if t-7 in releases]
    playing = [w for w in windows if requests[0]["view"] <= w["view"]
               and w["tick"] <= requests[-1]["decision"]["tick"]]
    def fastest(rows):
        return min(rows,key=lambda r:r["capture_interval_us"],default=None)
    return dict(requests=requests,scores=stages,journal_sha256=journal,releases=list(releases.values()),
                marker_dispatch=marker_dispatch(markers) if markers else None,
                markers=markers,stale_marker=stale_marker,history=history_overruns(releases,requests),
                copy_budget=copy_budget(attempts,requests) if releases else None,
                fastest_seven_steps=fastest(windows),fastest_seven_during_play=fastest(playing),
                later_game_repeat=any(r["stream"] == QUIC["GAME_STREAM"] and r["at_ms"] > attempts[-1]["endUnixMs"]
                                      for r in server["repeats"]))


def reader_datagrams(cell, trial, reader, region, source, session):
    """Check received DATAGRAM payload independently on the score socket."""
    datagrams = runpy.run_path(str(HERE/"check-score-datagrams.py"))
    ready,peers,_,events = datagrams["trace_sources"](json.loads((cell/"netlog.json").read_bytes()))
    window = trial["channelWindow"]
    begin,end = window["before"]["unixMs"],window["after"]["unixMs"]
    target = window["before"]["readers"][reader]
    if (str(session) != target["session"] or source not in ready or
            len(peers[source]) != 1 or next(iter(peers[source]))[1] != trial["regionalEndpoints"][region]):
        raise ValueError("motion and score sockets differ")
    observed = events[source]
    guard = datagrams["GUARD_MS"]
    if not observed or observed[0][0] >= begin-guard or observed[-1][0] <= end+guard:
        raise ValueError("motion capture does not span the score window")
    counts = datagrams["summarize"](observed,begin,end,None)
    if not counts["datagrams"][0]:
        raise ValueError("missing volatile reader traffic")
    return dict(datagrams=counts["datagrams"],payload_bytes=counts["datagram_payload"],
                payload_bytes_per_second=[round(n*1000/(end-begin),2) for n in counts["datagram_payload"]])


def marker_profile(receipt):
    """Check the live queue settings, including the seed, on both sides of the run."""
    match = re.fullmatch(r"S5 netem seed ([1-9][0-9]*)",receipt["profile"])
    if not match or not receipt["complete"] or len(receipt["cells"]) != 1 or not receipt.get("score_markers"):
        raise ValueError("expected one complete S5 marker cell")
    seed = int(match[1])
    cell, = receipt["cells"]
    traffic = []
    for phase in ("queues_before","queues_after"):
        queues = [q for q in cell[phase] if q["kind"] == "netem"]
        if len(queues) != 3 or {q["handle"] for q in queues} != {"20:","30:","40:"}:
            raise ValueError("missing S5 queue")
        for q in queues:
            opts = q["options"]
            if (q["parent"] != "1:"+q["handle"][0] or opts["seed"] != seed or opts["delay"] != dict(delay=.04,jitter=.01,correlation=0) or
                    opts.get("loss-random") != (dict(loss=.02,correlation=0) if q["handle"]=="40:" else None) or
                    opts.get("rate",{}).get("rate") != (2500000 if q["handle"]=="20:" else None)):
                raise ValueError("S5 queue differs from recorded profile")
            if q["handle"] == "40:":
                traffic.append((q["packets"],q["drops"]))
    (before,lost),(after,drops) = traffic
    if after <= before or drops < lost:
        raise ValueError("missing or reversed WebTransport queue counters")
    return seed,dict(packets=after-before,drops=drops-lost)


def marker_summary(shooter):
    rows = shooter["markers"]
    if not rows or not shooter["stale_marker"] or len(rows) != len(shooter["requests"]):
        raise ValueError("missing marker measurements")
    def classify(row,key):
        if not row["received"]:
            return "missing"
        lo,hi = row[key]
        return "early" if lo > 0 else "late" if hi < 0 else "overlap"
    def counts(group,key):
        return dict(Counter(classify(r,key) for r in group))
    expired = [r for r in rows if r["expired"]]
    known = [r for r in rows if r["original_received"] is not None]
    paired = [r for r in known if r["original_received"] and r["received"]]
    return dict(attempts=len(rows),ambiguous=len(rows)-len(known),both=len(paired),
                original_only=sum(r["original_received"] and not r["received"] for r in known),
                marker_only=sum(not r["original_received"] and r["received"] for r in known),
                neither=sum(not r["original_received"] and not r["received"] for r in known),
                datagram_bytes=sum(r["bytes"] for r in rows),dispatch=shooter["marker_dispatch"],
                transport=counts(rows,"poll_margin_us"),modeled=counts(rows,"modeled_margin_us"),
                expired=len(expired),expired_modeled=counts(expired,"modeled_margin_us"),
                expired_margins_us=[r.get("modeled_margin_us") for r in expired])


def check_pair_order(rows):
    """Match the two treatments within a seed and reverse their order across seeds."""
    seeds = [r["seed"] for r in rows]
    if (len(rows)!=4 or any(type(n) is not int or n<=0 for n in seeds) or
            seeds[0]!=seeds[1] or seeds[2]!=seeds[3] or seeds[0]==seeds[2] or
            [r["cell"] for r in rows] != ["control","projected","projected","control"]):
        raise ValueError("expected two distinct seeds and reversed pairs")


def combine_markers(rows):
    check_pair_order(rows)
    groups = [r["markers"] for r in rows]
    totals = {k:sum(g[k] for g in groups) for k in ("attempts","ambiguous","both","original_only",
                                                  "marker_only","neither","datagram_bytes","expired")}
    for key in ("transport","modeled","expired_modeled"):
        counts = Counter()
        for g in groups:
            counts.update(g[key])
        totals[key] = dict(counts)
    return totals


def shooter_waits(shooter,summary):
    """First matching STREAM construction per attempt, including expired attempts."""
    rows = shooter["requests"]
    first = [r["delivery"]["publication"][0] for r in rows]
    motion = summary["shooter_motion"]
    if not motion["states"] or any(len(r["delivery"]["publication"])!=4 for r in rows):
        raise ValueError("incomplete shooter motion or view trace")
    def rate(value):
        return round(value*1000/summary["duration_ms"],2)
    waits = sorted(r["return_to_construct_us"] for r in first)
    return dict(motion=motion,state_bytes_s=rate(motion["stateBytes"]),
                reliable_bytes_s=rate(sum(summary["reliable_bytes"]["a"].values())),
                transforms_s=rate(motion["transforms"]),attempts=len(rows),
                expired_sequences=[r["sequence"] for r in rows if r["expired"]],
                return_to_construct_us={key:waits[math.ceil(q*len(rows))-1]
                                        for key,q in (("p50",.5),("p95",.95),("max",1))},
                over_5ms=sum(t>5000 for t in waits),
                congested_over_5ms=sum(r["return_to_construct_us"]>5000 and
                                       bool(r["signals"].get("congestion_block")) for r in first))


def expired_views(shooter):
    """Retain the packet evidence and timing uncertainty for each expired request."""
    rows = []
    for req,marker in zip(shooter["requests"],shooter["markers"],strict=True):
        if (req["sequence"],req["expired"]) != (marker["sequence"],marker["expired"]):
            raise ValueError("unmatched shooter marker")
        if not req["expired"]:
            continue
        d = req["decision"]
        delivery = req["delivery"]
        rows.append(dict(sequence=req["sequence"],original_received=marker["original_received"],
                         complete_copy_after_ms=req["copies"]["complete_after_ms"] if req["copies"] else None,
                         post_write_us=delivery["publication"][0]["return_to_construct_us"],
                         callback_to_poll_ms=delivery["callback_to_poll_ms"],
                         lag_reduction_us=d["window"]["lag_reduction_us"],
                         enqueue_minus_poll_us=[d["enqueue_us"][i]-d["last_poll_us"][1-i] for i in (0,1)]))
    return rows


def shooter_differences(rows):
    """Subtract control from projected within each seed, keeping the two orders separate."""
    check_pair_order(rows)
    def metrics(row):
        s = row["shooter"]
        expired = len(s["expired_sequences"])
        if (s["motion"]["projected"] is not (row["cell"]=="projected") or
                expired != row["expired"] or s["attempts"] != 96+expired):
            raise ValueError("inconsistent shooter mode or expiration count")
        return dict(state_bytes_s=s["state_bytes_s"],reliable_bytes_s=s["reliable_bytes_s"],
                    expired=expired,expired_percentage_points=100*expired/s["attempts"],
                    over_5ms_percentage_points=100*s["over_5ms"]/s["attempts"],
                    **{k+"_us":v for k,v in s["return_to_construct_us"].items()})
    pairs = []
    for control,projected in ((rows[0],rows[1]),(rows[3],rows[2])):
        a,b = metrics(control),metrics(projected)
        pairs.append(dict(seed=control["seed"],projected_minus_control={k:round(b[k]-v,4) for k,v in a.items()}))
    return pairs


def compare(root, *, projection=False, marker_pair=None, shooter_pair=False, shooter_orders=None):
    if marker_pair is not None and (shooter_pair or shooter_orders is not None):
        raise ValueError("choose one projection comparison")
    second = shooter_orders if shooter_orders is not None else marker_pair
    shooter_pair = shooter_pair or shooter_orders is not None
    projection = projection or second is not None or shooter_pair
    cases = (("game-1", "game", "webtransport"), ("independent-1", "independent", "webtransport"),
             ("independent-2", "independent", "webtransport"), ("game-2", "game", "webtransport"),
             ("websocket", "independent", "websocket"))
    if projection:
        names = ("projected","control","control-2","projected-2")
        if second is not None:
            names = ("control","projected","projected","control")
        elif shooter_pair:
            names = ("control","projected")
        cases = [(name,"independent","webtransport") for name in names]
    pins = set()
    rows = []
    wt_bounds = []
    module_sets = []
    for folder, mode, transport in cases:
        run = (second if second is not None and len(rows)>=2 else root) / folder
        receipt = json.loads((run / "receipt.json").read_bytes())
        if marker_pair is not None or shooter_pair:
            seed,traffic = marker_profile(receipt)
            if receipt.get("score_shooter_clock_on") != "A":
                raise ValueError("missing shooter clock")
        if (not receipt["complete"] or (second is None and receipt["profile"] != "S5 netem seed 42") or receipt["score_channel"] != mode
                or len(receipt["cells"]) != 1 or receipt["cells"][0]["trial"]["transport"] != transport):
            raise ValueError(f"{folder}: wrong transport, mode, network profile or incomplete cell")
        module_sets.append(served_modules((run / "site.log").read_text(), Path(receipt["sdk_checkout"])))
        pins.add(tuple(receipt[k] for k in ("server_sha256", "sdk_session_sha256", "sdk_protocol_sha256",
                                            "probe_sha256", "walk_probe_sha256", "chromium")) +
                 (receipt["inputs"]["manifest"], json.dumps(receipt["inputs"]["course"], sort_keys=True),
                  receipt.get("score_shooter_clock_on")))
        if projection:
            if (receipt.get("score_shooter_clock_on") == "A") != (run/"webtransport/score-journal.json").exists():
                raise ValueError("shooter clock configuration differs from capture")
        if projection and (receipt.get("score_tick_group_on") != "B" or receipt.get("quinn_sender_trace_on") != "B"
                           or receipt.get("score_project_shooter",False) is not (shooter_pair and folder.startswith("projected"))
                           or receipt.get("score_project_target") is not (not shooter_pair and folder.startswith("projected"))
                           or (shooter_pair and not (receipt["score_views"] and receipt["score_view_stages"]))
                           or receipt["sdk_world_sha256"] != module_sets[-1]["/osage-sdk/world.js"]):
            raise ValueError(f"{folder}: wrong projection, SDK or sender configuration")
        cell = run / transport
        verified = audit(cell, mode, shooter=projection)
        if (marker_pair is not None or shooter_pair) and json.loads(json.dumps(verified,allow_nan=False)) != json.loads((cell/"shooter-clock.json").read_bytes()):
            raise ValueError("saved marker audit differs from current traces")
        shooter = verified["summary"].pop("shooter",None)
        if verified != json.loads((cell / "score-channel.json").read_bytes()):
            raise ValueError(f"{folder}: saved channel audit differs from current traces")
        trial = json.loads((cell / "probe.log").read_bytes().splitlines()[-1])
        if trial != receipt["cells"][0]["trial"]:
            raise ValueError(f"{folder}: receipt does not describe the verified probe")
        summary = verified["summary"]
        target = summary["commit_to_sdk_ms"]["target"]
        if summary["rounds"] != 96 or target["n"] != 48 or summary["observations"] != 435:
            raise ValueError(f"{folder}: expected 96 ordinary actions, 48 hits and three recovered target reads")
        item = dict(cell=folder, transport=transport, mode=mode,
                    receipt_sha256=QUIC["digest"](run / "receipt.json"),
                    audit_sha256=QUIC["digest"](cell / "score-channel.json"),
                    observations=summary["observations"], recovered_revision=summary["recovered_revision"],
                    target_p95_ms={name:target[name]["p95"] for name in SCORE["PEERS"]})
        if transport == "webtransport":
            item["bytes_per_second"] = summary["reliable_bytes_per_second"]
            ordinary = [r for r in verified["rows"] if r["field"] == "target" and not r["recovered"]]
            item["target_ranges"] = {reader:dict(
                lane=STREAM["only"]({r["lane"] for r in ordinary if r["reader"] == reader}, "ordinary target lane"),
                positive_prefix_waits=sum(r["prefix_wait_ms"] > 0 for r in ordinary if r["reader"] == reader),
                repeated_bytes=sum(r["repeated_bytes"] for r in ordinary if r["reader"] == reader))
                for reader in SCORE["PEERS"]}
            item["target_stage_p95_ms"] = {}
            for reader in SCORE["PEERS"]:
                rows_for_reader = [r for r in ordinary if r["reader"] == reader]
                stages = {name:SCORE["distribution"]([r[name] for r in rows_for_reader])["p95"] for name in
                          ("write_to_contiguous_ms", "contiguous_to_world_ms")}
                stages["commit_to_write_ms"] = SCORE["distribution"](
                    [[r["commit_to_write_ms"]] * 2 for r in rows_for_reader])["p95"][0]
                item["target_stage_p95_ms"][reader] = stages
            if projection:
                motion = summary["target_motion"]
                if (motion["projected"] != (not shooter_pair and folder.startswith("projected")) or
                        (shooter_pair and summary["shooter_motion"]["projected"] != folder.startswith("projected"))):
                    raise ValueError("unexpected projection mode in browser")
                sender = runpy.run_path(str(HERE/"check-score-quinn-sender.py"))["audit"](cell,require_sender=True)
                if json.loads(json.dumps(sender,allow_nan=False)) != json.loads((cell/"score-quinn-sender.json").read_bytes()) or sender["summary"]["n"] != 48:
                    raise ValueError("sender replay differs from scored capture")
                item["received_datagrams"] = reader_datagrams(cell,trial,"b","B",sender["netlog_source"],sender["target_session"])
                if shooter_pair:
                    source,session = STREAM["only"]({(r["source"],r["session"]) for r in ordinary
                                                     if r["reader"]=="a"},"original shooter socket")
                    item["shooter_datagrams"] = reader_datagrams(cell,trial,"a","A",source,session)
                    if shooter_orders is not None:
                        item["expired_views"] = expired_views(shooter)
                    item.update(seed=seed,webtransport_queue=traffic,shooter=shooter_waits(shooter,summary),
                                marker_sha256=QUIC["digest"](cell/"shooter-clock.json"))
                elif marker_pair is None:
                    item["shooter"] = shooter
                else:
                    item.update(seed=seed,webtransport_queue=traffic,markers=marker_summary(shooter),
                                marker_sha256=QUIC["digest"](cell/"shooter-clock.json"))
                players = trial["backgroundPlayers"]
                if len(players) != 4 or any(p["messages"] <= 24 or p["inputs"] <= 24 or
                                            p["transverseSpanM"] <= .5 for p in players):
                    raise ValueError("missing moving score readers")
                ages = sorted(r["commitTick"]-r["viewTick"] for r in trial["rounds"])
                if len(ages) != 96 or ages[0] < 0 or any(r["decision"] != r["expected"] for r in trial["rounds"]):
                    raise ValueError("invalid sporting frame or decision")
                waits = sorted(r["ageAtSendMs"] for r in trial["rounds"])
                if (any(not math.isfinite(t) or t < 0 for t in waits) or
                        any("a" not in r["displayReplicas"] or r["viewToCommitTicks"] != r["commitTick"]-r["viewTick"]
                            for r in trial["rounds"]) or trial["walk"]["movedM"] < 99 or
                        trial["journalRevision"] != summary["recovered_revision"] or
                        any(r["status"] != 2 or "expired" not in r["reason"] for r in trial["expiredDuringPlay"])):
                    raise ValueError("unverified bridge traversal, view age or recovery")
                item.update(motion=motion, sender=sender["summary"],duration_ms=summary["duration_ms"],
                            view_residence_ms=dict(p95=waits[91],maximum=waits[-1]),
                            target_reliable_bytes_per_second=round(1000*sum(
                                summary["reliable_bytes"]["b"].values())/summary["duration_ms"],2),
                            state_bytes_per_second=round(1000*motion["stateBytes"]/summary["duration_ms"],2),
                            view_to_commit_ticks=dict(p95=ages[91],maximum=ages[-1]),
                            expired=len(trial["expiredDuringPlay"]),
                            target_views=sum("b" in r["displayReplicas"] for r in trial["rounds"]))
            wt_bounds.append((trial["admissions"][0]["startMs"], trial["admissions"][-1]["endMs"]))
        rows.append(item)
    if any(files != module_sets[0] for files in module_sets):
        raise ValueError("served SDK or protobuf module bytes differ between cells")
    if len(pins) != 1 or any(a[1] >= b[0] for a, b in zip(wt_bounds, wt_bounds[1:])):
        raise ValueError("server, SDK, probe, course or browser differ, or WT runs were not ordered separately")
    result = dict(cells=rows, server_sha256=receipt["server_sha256"], sdk_session_sha256=receipt["sdk_session_sha256"],
                  chromium=receipt["chromium"], modules_sha256=module_sets[0])
    if marker_pair is not None:
        result["markers"] = combine_markers(rows)
    if shooter_orders is not None:
        result["shooter_pairs"] = shooter_differences(rows)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("mode", choices=["game", "independent"], nargs="?")
    parser.add_argument("--compare", action="store_true", help="replay the five counterbalanced WT and control cells")
    parser.add_argument("--compare-markers",type=Path,metavar="SECOND_PAIR",
                        help="compare two complete S5 marker pairs, control first then projected first")
    parser.add_argument("--compare-shooter-orders",type=Path,metavar="SECOND_PAIR",
                        help="compare two shooter projection pairs, control first then projected first")
    parser.add_argument("--compare-shooter",action="store_true",help="replay S5 shooter projection control and projected runs")
    parser.add_argument("--compare-projection", action="store_true", help="compare the four counterbalanced target projection S5 cells")
    parser.add_argument("--shooter-clock",action="store_true",help="verify the timed independent shooter cell")
    args = parser.parse_args()
    if args.shooter_clock and (args.mode != "independent" or not (args.directory/"score-journal.json").exists()):
        parser.error("--shooter-clock requires an independent cell with a score journal")
    choices = (args.compare,args.compare_shooter,args.compare_shooter_orders,args.compare_projection,
               args.compare_markers,args.mode)
    if sum(map(bool,choices)) != 1:
        parser.error("supply one cell mode or one comparison option")
    if args.mode:
        result = audit(args.directory,args.mode,shooter=args.shooter_clock)
    else:
        result = compare(args.directory,projection=args.compare_projection,marker_pair=args.compare_markers,
                         shooter_pair=args.compare_shooter,shooter_orders=args.compare_shooter_orders)
    print(json.dumps(result, indent=2, allow_nan=False))
