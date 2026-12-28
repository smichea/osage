#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Qualify actual generic pose applications and simultaneous per-connection WT measurements."""

import json
import runpy
import sys
from collections import Counter
from pathlib import Path

replay = runpy.run_path(str(Path(__file__).with_name("replay-mirror-rescue.py")))
require, distribution, intervals = (replay[k] for k in ("require", "distribution", "intervals"))


def socket(rows, mirror, target, receipts, starts, phase, label):
    welcome, end = rows[0], rows[-1]
    first, last = welcome["first"], welcome["last"]
    ticks = range(first, last + 1)
    projected = label != "A-player"
    require(
        welcome["label"] == label and bool(welcome["source"]) == projected and end["kind"] == "end",
        "wrong socket",
    )
    require(end["datagrams"] > 0 and (not welcome["player"] or end["ack"] == 192), "WT or ACK incomplete")
    scores = {
        r["revision"]: r["points"]
        for r in rows
        if r.get("kind") == "score" and r["id"] == target and r["points"]
    }
    require(
        scores == receipts and [target, len(receipts), max(receipts, default=0)] in end["scores"], "score disagreement"
    )
    require(all(t in starts for t in range(first, last + 2)), "missing prepare timestamp")
    images = {
        r["tick"]: r
        for r in rows
        if r["kind"] == "display" and r["id"] == mirror and r["complete"] and r["has_pose"]
    }
    require(
        len(ticks) == 120
        and sum(r["kind"] == "display" and r["id"] == mirror and r["tick"] in ticks for r in rows)
        == len(ticks),
        "expected exactly one reliable image per measured tick",
    )
    require(all(t in images and images[t]["marked"] == projected for t in ticks), "missing reliable offer")
    require(
        all(
            r["id"] == mirror and projected and r["complete"] and r["has_pose"]
            for r in rows
            if r.get("marked")
        ),
        "bad mark",
    )
    xyz = {t: r["sample"] for t, r in images.items()}
    events = []
    state = set()
    observed = set()
    equal = stale = 0
    latest = -1
    first_lane = Counter()
    bytes_by_kind = Counter()
    for row in rows:
        kind = row["kind"]
        t = row.get("tick")
        if t in ticks:
            bytes_by_kind[kind] += row["bytes"]
        if kind == "state":
            require(t not in starts or starts[t] == row["prepared_us"], "different State clock")
            values = dict(row["raw_poses"])
            if mirror not in values:
                continue
            if t in ticks:
                require(t not in state, "duplicate State datagram")
                require(values[mirror] == xyz[t], "State and reliable XYZ differ")
                state.add(t)
            applied = mirror in dict(row["poses"])
        elif kind == "display" and row["id"] == mirror and row["marked"]:
            applied = row["transform_applied"]
        else:
            continue
        if t in ticks:
            require(applied == (t >= latest), (label, t, latest, kind, "SDK ordering"))
            require(row["read_us"] <= row["applied_us"] and starts[t] <= row["read_us"], "clock order")
            if t not in observed and applied:
                first_lane[kind] += 1
            equal += int(applied and t == latest)
            if applied:
                actual = dict(row["poses"])[mirror] if kind == "state" else row["xyz"]
                require(actual == xyz[t], "World applied a different position")
            stale += int(not applied)
            if applied:
                observed.add(t)
        if applied:
            latest = max(latest, t)
            events.append((row["applied_us"], t))
    if projected:
        if phase is None:
            require(not state and len(observed) == len(ticks), "projected control mismatch")
        else:
            require(state and all(t % 2 == phase for t in state), "missing rescue or wrong parity")
    else:
        require(state, "no legacy State")
    segments = intervals(events, starts, xyz, first, last)
    ack_events = [
        r
        for r in rows
        if r["kind"] == "state"
        and r["tick"] in ticks
        and any(entity == end["actor"] for entity, seq in r["acks"])
    ]
    ack_times = []
    sequence = 0
    for row in ack_events:
        new_seq = dict(row["acks"])[end["actor"]]
        if new_seq > sequence:
            sequence = new_seq
            ack_times.append((row["applied_us"] - starts[row["tick"]]) / 1000)
    return (
        dict(
            advancing_ack_age_ms=replay["stats"](ack_times),
            session=welcome["session"],
            first=first,
            last=last,
            reliable_samples=len(ticks),
            state_copies=len(state),
            distinct_apps=len(observed),
            duplicate_apps=equal,
            stale_copies=stale,
            first_apps=dict(first_lane),
            bytes=dict(bytes_by_kind),
            score_revisions=scores,
            ack=end["ack"],
            continuous=distribution(segments),
        ),
        segments,
        xyz,
    )


def audit(directory, campaign_segments=None, record_expiries=False):
    cell = json.loads((directory / "cell.json").read_bytes())
    require(cell["complete"] and cell["transport"] == "webtransport", "incomplete WT cell")
    phase = int(cell["reader_args"][0])
    control = directory.name == "control"
    require(
        phase in (0, 1) and (control or directory.name == f"{('even', 'odd')[phase]}-{cell['order']}"),
        "phase provenance",
    )
    q = lambda stage: next(v for v in cell[stage] if v["handle"] == "40:")
    before, after = q("before"), q("after")
    settings = after["options"]
    require(
        settings["seed"] == cell.get("netem_seed", 42)
        and settings["delay"]["delay"] == 0.04
        and settings["delay"]["jitter"] == 0.01
        and settings["loss-random"]["loss"] == 0.02,
        "wrong S5",
    )
    drops = after["drops"] - before["drops"]
    require(drops > 0, "no UDP drop")
    logs = {f.stem: [json.loads(line) for line in f.open()] for f in directory.glob("*.jsonl")}
    require(set(logs) == {f"{r}-{who}" for r in "AB" for who in ("player", "new", "rescue")}, "reader set")
    actors = {r: logs[r + "-player"][-1]["actor"] for r in "AB"}
    require(len(set(actors.values())) == 2, "actors not distinct")
    require(len({(v[0]["first"], v[0]["last"]) for v in logs.values()}) == 1, "different measurement windows")
    for r in "AB":
        one, two = (logs[r + "-" + role][0]["session"] for role in ("rescue", "new"))
        require((one < two) == (cell["order"] == "ab"), "wrong observer admission order")
    results = [r for r in logs["A-player"] if r["kind"] == "result"]
    require([r["request"] for r in results] == [1, 2, 3, 4], "four action receipts required")
    receipts = {}
    for r in results:
        if record_expiries and r["status"] == 2 and r["detail"] == "view tick expired" and r["outcome"] == [0, 0, 0, 0]:
            continue
        decision, actor, revision, _ = r["outcome"]
        require(
            r["status"] == 1 and decision == 1 and actor == actors["B"] and revision == len(receipts) + 1,
            "failed sporting round",
        )
        receipts[revision] = len(receipts) + 1
    metrics = {}
    combined = {"new": [], "rescue": []}
    for r in "AB":
        traces = replay["audit"]["read_server"](
            directory / ("server.log" if r == "A" else "target-server.log")
        )
        previous = None
        for role in ("new", "rescue", "player"):
            label = r + "-" + role
            rows = logs[label]
            starts = {
                t: v[2]
                for ((sid, t, lane, _), stage), v in traces.items()
                if sid == rows[0]["session"] and lane == "state" and stage == "offer"
            }
            if label == "A-player":
                shooter_starts = starts
            metrics[label], segments, xyz = socket(
                rows,
                actors["B" if r == "A" else "A"],
                actors["B"],
                receipts,
                starts,
                phase if role == "rescue" and not control else None,
                label,
            )
            if role in combined:
                combined[role].extend(segments)
                measured = {t: xyz[t] for t in range(rows[0]["first"], rows[0]["last"] + 1)}
                require(previous is None or previous == measured, "observer truth differs")
                previous = measured
    if campaign_segments is not None:
        for role in combined:
            campaign_segments[role].extend(combined[role])
    report = dict(
        sockets=metrics,
        continuous={k: distribution(v) for k, v in combined.items()},
        udp_qdisc_drops=drops,
        results=results,
    )
    if record_expiries or cell.get("action_clocks"):
        player = logs["A-player"]
        triggers = [row for row in player if "shot" in row]
        require([row["shot"] for row in triggers] == [1, 2, 3, 4], "missing action trigger")
        decisions = {}
        if cell.get("action_clocks"):
            clock = runpy.run_path(str(Path(__file__).with_name("check-tag-action-clock.py")))
            server_log = directory / "server.log"
            actual = clock["reduce"](server_log, server_log, directory / "score.json")
            decisions = {r["request"]: r for r in actual if r["session"] == player[0]["session"]}
            require(len(actual) == len(decisions) == len(triggers), "missing or unrelated action clock")
        report["action_timing"] = []
        for trigger, answer in zip(triggers, results, strict=True):
            tick = trigger["tick"]
            applied, returned = trigger["applied_us"], answer["read_us"]
            require(shooter_starts[tick] <= applied <= returned, "action clocks disagree")
            times = dict(
                request=answer["request"], view_tick=tick, outcome=answer["detail"] or "scored",
                region_prepare_to_sdk_trigger_us=applied-shooter_starts[tick], sdk_trigger_to_reply_us=returned-applied,
            )
            if decisions:
                d = decisions[answer["request"]]
                require((d["actor"], d["sequence"], d["view_tick"], d["reason"]) ==
                        (actors["A"], answer["request"], tick, answer["detail"]), "SDK and action clock differ")
                stages = [applied, d["gateway_unix_us"], d["region_unix_us"], d["lookup_unix_us"],
                          d["recorded_unix_us"], d["reply_queued_unix_us"], returned]
                require(stages == sorted(stages), "action stage clocks disagree")
                names = ("sdk_trigger_to_gateway", "gateway_to_region", "region_to_lookup", "lookup_to_record",
                         "record_to_queued_reply", "queued_reply_to_sdk")
                times["wall_us"] = dict(zip(names, (b-a for a, b in zip(stages, stages[1:])), strict=True))
                times["adjudication"] = d
            report["action_timing"].append(times)
    name = "observed.json" if record_expiries else "audit.json"
    (directory / name).write_text(json.dumps(report, indent=2) + "\n")
    return report


if __name__ == "__main__":
    path = Path(sys.argv[-1])
    if sys.argv[1] in ("--campaign", "--campaign-with-expiries"):
        record_expiries = sys.argv[1] == "--campaign-with-expiries"
        control = audit(path / "control", record_expiries=record_expiries)
        control_receipt = json.loads((path / "control/cell.json").read_bytes())
        candidate = None
        totals = {role: Counter() for role in ("new", "rescue")}
        comparisons = {}
        actions = {"control": [row["detail"] or "scored" for row in control["results"]]}
        combined = {"new": [], "rescue": []}
        for name in ("even-ab", "odd-ba", "odd-ab", "even-ba"):
            receipt = json.loads((path / name / "cell.json").read_bytes())
            require(
                all(receipt[k] == control_receipt[k] for k in ("manifest", "readers"))
                and receipt.get("netem_seed", 42) == control_receipt.get("netem_seed", 42)
                and bool(receipt.get("action_clocks")) == bool(control_receipt.get("action_clocks")),
                "capture generation differs",
            )
            require(
                receipt["server"] != control_receipt["server"] and candidate in (None, receipt["server"]),
                "wrong candidate binary",
            )
            candidate = receipt["server"]
            report = audit(path / name, combined, record_expiries)
            actions[name] = [row["detail"] or "scored" for row in report["results"]]
            comparisons[name] = report["continuous"]
            for role, counts in totals.items():
                for region in "AB":
                    row = report["sockets"][region + "-" + role]
                    for field in (
                        "reliable_samples",
                        "distinct_apps",
                        "duplicate_apps",
                        "state_copies",
                        "stale_copies",
                    ):
                        counts[field] += row[field]
                    counts["first_apps_by_state"] += row["first_apps"].get("state", 0)
                    counts["received_state_bytes"] += row["bytes"]["state"]
                    counts["received_display_bytes"] += row["bytes"]["display"]
        summary = dict(
            control=control["continuous"],
            totals=totals,
            cell=comparisons,
            pooled={k: distribution(v) for k, v in combined.items()},
        )
        if record_expiries:
            summary["sporting_actions"] = actions
        name = "observed-comparison.json" if record_expiries else "comparison.json"
        (path / name).write_text(json.dumps(summary, indent=2) + "\n")
        print(summary)
    else:
        print(path, audit(path, record_expiries=sys.argv[1] == "--record-expiries")["continuous"])
