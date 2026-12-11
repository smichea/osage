#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check score delivery across the main game stream and an opt-in WebTransport stream."""

import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import re
import runpy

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


def audit(cell, mode):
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


def compare(root):
    cases = (("game-1", "game", "webtransport"), ("independent-1", "independent", "webtransport"),
             ("independent-2", "independent", "webtransport"), ("game-2", "game", "webtransport"),
             ("websocket", "independent", "websocket"))
    pins = set()
    rows = []
    wt_bounds = []
    module_sets = []
    for folder, mode, transport in cases:
        run = root / folder
        receipt = json.loads((run / "receipt.json").read_bytes())
        if (not receipt["complete"] or receipt["profile"] != "S5 netem seed 42" or receipt["score_channel"] != mode
                or len(receipt["cells"]) != 1 or receipt["cells"][0]["trial"]["transport"] != transport):
            raise ValueError(f"{folder}: wrong transport, mode, network profile or incomplete cell")
        module_sets.append(served_modules((run / "site.log").read_text(), Path(receipt["sdk_checkout"])))
        pins.add(tuple(receipt[k] for k in ("server_sha256", "sdk_session_sha256", "sdk_protocol_sha256",
                                            "probe_sha256", "walk_probe_sha256", "chromium")) +
                 (receipt["inputs"]["manifest"], json.dumps(receipt["inputs"]["course"], sort_keys=True)))
        cell = run / transport
        verified = audit(cell, mode)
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
            wt_bounds.append((trial["admissions"][0]["startMs"], trial["admissions"][-1]["endMs"]))
        rows.append(item)
    if any(files != module_sets[0] for files in module_sets):
        raise ValueError("served SDK or protobuf module bytes differ between cells")
    if len(pins) != 1 or any(a[1] >= b[0] for a, b in zip(wt_bounds, wt_bounds[1:])):
        raise ValueError("server, SDK, probe, course or browser differ, or WT runs were not ordered separately")
    return dict(cells=rows, server_sha256=receipt["server_sha256"], sdk_session_sha256=receipt["sdk_session_sha256"],
                chromium=receipt["chromium"], modules_sha256=module_sets[0])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("mode", choices=["game", "independent"], nargs="?")
    parser.add_argument("--compare", action="store_true", help="replay the five counterbalanced WT and control cells")
    args = parser.parse_args()
    if args.compare == bool(args.mode):
        parser.error("supply either one cell's mode or --compare for the full campaign")
    result = compare(args.directory) if args.compare else audit(args.directory, args.mode)
    print(json.dumps(result, indent=2, allow_nan=False))
