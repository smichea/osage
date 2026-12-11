#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Join scored STREAM bytes, B's transport decisions and Chromium's authenticated packet acknowledgements."""

import argparse
from bisect import bisect_left, bisect_right
from collections import Counter
from datetime import datetime
import json
import math
from pathlib import Path
import re
import runpy

PACKETS = runpy.run_path(str(Path(__file__).with_name("check-score-pair-packets.py")))
QUIC = PACKETS["QUIC"]
DRIVE = re.compile(r"drive\{id=(\d+)\}")
SENT = re.compile(r":send\{space=Data pn=(\d+)\}")
ACK = re.compile(
    r':recv\{space=Data pn=(\d+)\}.*got frame Ack\(Ack .*ranges: "\[([^\]]+)\]"'
)
SIGNALS = {
    "blocked by pacing": "pacing_block",
    "blocked by congestion control": "congestion_block",
    "blocked by anti-amplification": "amplification_block",
    "pacing timer expired": "pacing_expiry",
}
LOSS = re.compile(r"packets lost: \[([\d, ]+)\], bytes lost: (\d+)")


def time_ms(line):
    return datetime.fromisoformat(line.split(" ", 1)[0]).timestamp() * 1000


def quinn_events(path, handle):
    frames, signals, acks = [], [], []
    payloads = {}
    with path.open() as source:
        for line in source:
            drive = DRIVE.search(line)
            if not drive or int(drive[1]) != handle:
                continue
            pn = SENT.search(line)
            if pn and "::datagrams: DATAGRAM len=" in line:
                payloads.setdefault(int(pn[1]), set()).add("datagram")
                continue
            frame = QUIC["QUINN_STREAM"].search(line)
            if frame:
                _, initiator, kind, index, offset, length, _ = frame.groups()
                stream = (
                    4 * int(index)
                    + (initiator == "server")
                    + 2 * (kind == "unidirectional")
                )
                if pn and int(length):
                    payloads.setdefault(int(pn[1]), set()).add("stream")
                frames.append(
                    (
                        time_ms(line),
                        stream,
                        int(offset),
                        int(offset) + int(length),
                        int(pn[1]) if pn else None,
                    )
                )
                continue
            if match := ACK.search(line):
                ranges = []
                for item in match[2].split(","):
                    lo, hi = map(int, item.split("..="))
                    if not 0 <= lo <= hi:
                        raise ValueError("invalid Quinn ACK range")
                    ranges.append((lo, hi))
                acks.append((time_ms(line), int(match[1]), ranges))
                continue
            text = line.rstrip().rsplit(": ", 1)[-1]
            if text in SIGNALS:
                signals.append((time_ms(line), SIGNALS[text]))
            elif ": got frame MaxData(" in line:
                signals.append((time_ms(line), "received_max_data"))
            elif ": got frame MaxStreamData {" in line:
                signals.append((time_ms(line), "received_max_stream_data"))
            elif (
                ": write blocked by connection-level flow control or send window"
                in line
            ):
                signals.append(
                    (time_ms(line), "write_blocked_by_credit_or_send_window")
                )
            elif LOSS.search(line):
                signals.append((time_ms(line), "loss_declaration"))
            elif (
                "::streams::state: STREAM_DATA_BLOCKED" in line
                or "::streams::state: DATA_BLOCKED" in line
            ):
                signals.append((time_ms(line), "flow_blocked_frame"))
    return frames, signals, acks, payloads


def receiver_events(doc, source, stream):
    """Bind ACK frames to their following sent packet in this single NetLog source."""
    names = {v: k for k, v in doc["constants"]["logEventTypes"].items()}
    clock = int(doc["constants"]["timeTickOffset"])
    pending, acks, grants = [], [], []
    initial = None
    for event in doc["events"]:
        if event["source"]["id"] != source:
            continue
        name = names[event["type"]]
        data = event.get("params", {})
        if name == "QUIC_SESSION_TRANSPORT_PARAMETERS_SENT":
            raw = data["quic_transport_parameters"]
            values = [
                int(re.search(r"\b" + field + r" (\d+)\b", raw)[1])
                for field in ("initial_max_data", "initial_max_stream_data_uni")
            ]
            if initial is not None and initial != values:
                raise ValueError("inconsistent target transport parameters")
            initial = values
        elif name == "QUIC_SESSION_WINDOW_UPDATE_FRAME_SENT" and data["stream_id"] in (
            -1,
            stream,
        ):
            grants.append(
                (clock + int(event["time"]), data["stream_id"], data["byte_offset"])
            )
        elif name == "QUIC_SESSION_ACK_FRAME_SENT":
            pending.append(
                (
                    int(data["smallest_observed"]),
                    int(data["largest_observed"]),
                    set(data["missing_packets"]),
                )
            )
        elif name == "QUIC_SESSION_PACKET_SENT":
            if data["encryption_level"] == "ENCRYPTION_FORWARD_SECURE":
                for lo, hi, missing in pending:
                    acks.append(
                        (
                            clock + data["sent_time_us"] / 1000,
                            int(data["packet_number"]),
                            lo,
                            hi,
                            missing,
                        )
                    )
            pending.clear()
    if initial is None or not acks or stream % 4 != 3:
        raise ValueError(
            "missing target credit, application ACKs or server unidirectional stream"
        )
    return initial, grants, acks


def first_payload_acks(acks, payloads):
    """Record the first ACK received at B for each observed data-bearing packet."""
    remaining = sorted(payloads)
    result = {}
    for _, client_pn, ranges in acks:
        fresh = {}
        for lo, hi in ranges:
            left, right = bisect_left(remaining, lo), bisect_right(remaining, hi)
            for pn in remaining[left:right]:
                fresh[pn] = sorted(payloads[pn])
            del remaining[left:right]
        result.setdefault(client_pn, {}).update(fresh)
    return result


def packet_evidence(pn, receipt_ms, chrome_acks, server_acks):
    sent = next(
        (
            (t, client_pn)
            for t, client_pn, lo, hi, gaps in chrome_acks
            if lo <= pn <= hi and pn not in gaps and t >= receipt_ms - QUIC["GUARD_MS"]
        ),
        None,
    )
    got = next(
        (
            (t, client_pn)
            for t, client_pn, ranges in server_acks
            if any(lo <= pn <= hi for lo, hi in ranges)
        ),
        None,
    )
    if got and got[0] < receipt_ms - QUIC["GUARD_MS"]:
        raise ValueError("server ACK precedes authenticated client receipt")
    if got:
        matches = [
            (t, cp)
            for t, cp, lo, hi, gaps in chrome_acks
            if cp == got[1] and lo <= pn <= hi and pn not in gaps
        ]
        if len(matches) != 1 or matches[0][0] > got[0] + QUIC["GUARD_MS"]:
            raise ValueError(
                f"Quinn ACK for {pn} lacks matching Chromium ACK packet {got[1]}"
            )
    return {
        "server_packet": pn,
        "client_receive_ms": receipt_ms,
        "first_chrome_ack": sent,
        "first_quinn_ack": got,
    }


def reconcile_bytes(mid, hi, seen, frames):
    receipts = {}
    for offset in range(mid, hi):
        _, pn, t = seen[offset]
        if not any(
            packet == pn and start <= offset < end and at <= t + QUIC["GUARD_MS"]
            for at, _, start, end, packet in frames
        ):
            raise ValueError(
                f"authenticated packet {pn} lacks target STREAM byte {offset} at sender"
            )
        receipts[pn] = t
    return receipts


def audit(cell, require_sender=False):
    packet, stream = PACKETS["replay"](cell)
    sid, handle = packet["stream"], packet["quinn_handle"]
    frames, signals, acks, payloads = quinn_events(cell / "target-server.log", handle)
    target_frames = [f for f in frames if f[1] == sid and f[3] > f[2]]
    enhanced = any(f[4] is not None for f in target_frames)
    if (
        not target_frames
        or (require_sender and not enhanced)
        or (enhanced and (not acks or any(f[4] is None for f in target_frames)))
    ):
        raise ValueError(
            "incomplete B packet spans or ACK diagnostics on the bound target stream"
        )
    initial, grants, chrome_acks = receiver_events(
        json.loads((cell / "netlog.json").read_bytes()), packet["netlog_source"], sid
    )
    fresh_acks = first_payload_acks(acks, payloads)
    rows = []
    for pair in packet["pairs"]:
        rev = pair["revision"]
        _, mid, hi = pair["stream_offsets"]
        state = stream["states"][rev, "target"]
        writer = stream["writer"][state["start"], state["end"]]
        if writer["accepted"] != "true":
            raise ValueError("failed application write")
        entry, returned = writer["before_us"] / 1000, writer["after_us"] / 1000
        matching = [f for f in target_frames if f[2] < hi and mid < f[3]]
        first = matching[0][0]
        if first < entry - 0.002 or returned < entry:
            raise ValueError(
                "first frame before entry to write or reversed write bounds"
            )
        seen = stream["seen"]
        receipts = (
            reconcile_bytes(mid, hi, seen, matching)
            if enhanced
            else {seen[i][1]: seen[i][2] for i in range(mid, hi)}
        )
        activity = [f for f in frames if returned <= f[0] < first and f[3] > f[2]]
        events = [(t, kind, None) for t, kind in signals if returned <= t < first]
        events.extend(
            (t, "received_ack_frames", client_pn)
            for t, client_pn, _ in acks
            if returned <= t < first
        )
        events.sort(key=lambda event: event[0])
        counts = Counter(kind for _, kind, _ in events)
        adv = max(
            [initial[1]]
            + [
                limit
                for t, s, limit in grants
                if s == sid and t < entry - QUIC["GUARD_MS"]
            ]
        )
        rows.append(
            dict(
                revision=rev,
                target_offsets=[mid, hi],
                write_us=[writer["before_us"], writer["after_us"]],
                first_construct_ms=first,
                post_write_ms=round(first - returned, 3),
                other_stream_frames=sorted(
                    Counter(f[1] for f in activity if f[1] != sid).items()
                ),
                same_stream_other_frames=sum(f[1] == sid for f in activity),
                advertised_stream_limit=adv,
                offset_within_initial_stream_credit=hi <= initial[1],
                first_construct_server_packet=matching[0][4],
                connection_signals=dict(counts) if enhanced else None,
                signal_timeline_ms_after_write=[
                    dict(
                        ms=round(t - returned, 3),
                        kind=kind,
                        **(
                            {
                                "client_pn": pn,
                                "first_acked_payload_packets": fresh_acks[pn],
                            }
                            if pn is not None
                            else {}
                        ),
                    )
                    for t, kind, pn in events
                ]
                if enhanced
                else None,
                constructions=[
                    dict(ms=f[0], start=f[2], end=f[3], packet=f[4]) for f in matching
                ],
                packets=[
                    packet_evidence(pn, t, chrome_acks, acks)
                    for pn, t in sorted(receipts.items())
                ],
            )
        )
    if not rows or len({r["revision"] for r in rows}) != len(rows):
        raise ValueError("missing or duplicate scored revisions")
    times = sorted(r["post_write_ms"] for r in rows)
    facts = dict(
        n=len(rows),
        post_write_ms={
            k: times[math.ceil(q * len(times)) - 1]
            for k, q in [("p50", 0.5), ("p95", 0.95), ("max", 1)]
        },
        windows_with_other_stream=sum(bool(r["other_stream_frames"]) for r in rows),
        first_construct_before_write_return=sum(t < 0 for t in times),
        within_initial_stream_credit=sum(
            r["offset_within_initial_stream_credit"] for r in rows
        ),
        target_packets_with_client_ack=sum(
            p["first_chrome_ack"] is not None for r in rows for p in r["packets"]
        ),
        observed_target_packets=sum(len(r["packets"]) for r in rows),
    )
    if enhanced:
        facts["windows_with_signal"] = {
            s: sum(r["connection_signals"].get(s, 0) > 0 for r in rows)
            for s in [
                *SIGNALS.values(),
                "loss_declaration",
                "flow_blocked_frame",
                "write_blocked_by_credit_or_send_window",
                "received_ack_frames",
                "received_max_data",
                "received_max_stream_data",
            ]
        }
        facts["target_packets_with_matched_quinn_ack"] = sum(
            p["first_quinn_ack"] is not None for r in rows for p in r["packets"]
        )
    return dict(
        target_session=packet["target_session"],
        handle=handle,
        stream=sid,
        netlog_source=packet["netlog_source"],
        initial_client_advertised={
            "connection": initial[0],
            "server_uni_stream": initial[1],
        },
        client_window_updates=[
            dict(time_ms=t, stream_id=s, limit=n) for t, s, n in grants
        ],
        all_connection_signals=dict(Counter(s for _, s in signals))
        if enhanced
        else None,
        enriched=enhanced,
        input_sha256=packet["source_sha256"],
        score_channel_sha256=QUIC["digest"](cell / "score-channel.json"),
        clock_guard_ms=QUIC["GUARD_MS"],
        summary=facts,
        rows=rows,
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "cell", type=Path, help="WebTransport directory containing score-channel.json"
    )
    cli.add_argument(
        "--require-sender",
        action="store_true",
        help="Require B packet numbers and received ACKs",
    )
    args = cli.parse_args()
    print(json.dumps(audit(args.cell, args.require_sender), indent=2, allow_nan=False))
