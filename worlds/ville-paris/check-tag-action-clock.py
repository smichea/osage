#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Match new sporting decisions to ingress, history samples and the durable score on the shooter region."""
import argparse
import hashlib
import json
import re
from collections import defaultdict
from pathlib import Path

FIELDS = re.compile(r'(\w+)=("(?:[^"\\]|\\.)*"|[^\s}]+)')
ANSI = re.compile(r"\x1b\[[0-9;]*m")


def fields(line):
    return {
        name: json.loads(value) if value.startswith('"') else value
        for name, value in FIELDS.findall(ANSI.sub("", line))
    }


def uint_fields(data):
    """Read canonical scalar varints, skipping the two length-delimited TagAttempt points."""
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
            for _ in range(varint(next(stream))):
                next(stream)
    return result


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def reduce(region_log, gateway_log, journal_path):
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

    record = json.loads(journal_path.read_text())
    players = record.get("score", record)["players"]
    report = []
    for (session, request, actor), stages in shots.items():
        if "lookup" not in stages:
            # A duplicate can return an already recorded result without consulting geometry.
            continue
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
    assert report, "no new sporting decision with a history lookup"
    return report


def check_sdk(rows, path):
    sdk = json.loads(path.read_text())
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
    parser.add_argument("--sdk", type=Path, help="validate the two-shot controlled native fixture")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    gateway = args.gateway_log or args.region_log
    rows = reduce(args.region_log, gateway, args.score)
    if args.sdk:
        check_sdk(rows, args.sdk)
    paths = [args.region_log, gateway, args.score] + ([args.sdk] if args.sdk else [])
    receipt = {"inputs": {str(path): sha(path) for path in paths}, "actions": rows}
    args.output.write_text(json.dumps(receipt, indent=2) + "\n")
