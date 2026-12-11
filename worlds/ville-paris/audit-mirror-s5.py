#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Join each actual SDK pose application to the same gateway/session/tick selection and writer."""

import argparse
from bisect import bisect_right
import collections
import hashlib
import json
import math
from pathlib import Path
import re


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
    for line in path.open():
        if "osage_mirror_queue:" not in line:
            continue
        fields = dict(re.findall(r'(\w+)=("[^"]*"|\d+)', line))
        key = (int(fields["session"]), int(fields["tick"]), fields["lane"].strip('"'), int(fields["entity"]))
        stage = fields["stage"].strip('"')
        require((key, stage) not in events, ("duplicate", key, stage))
        events[key, stage] = tuple(int(fields[key]) for key in ["before_us", "after_us", "prepared_us"])
    return events


def summarize(path):
    cell = json.loads((path / "cell.json").read_bytes())
    require(cell["complete"], "SDK trial incomplete")
    profile = {}
    for after in (q for q in cell["after"] if q["kind"] == "netem"):
        handle = after["handle"]
        before = next(q for q in cell["before"] if q["handle"] == handle)
        options = after["options"]
        require(
            options["seed"] == 42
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
    shots = [v for v in sockets["A-player"] if v["kind"] == "result"]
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
        require(not welcome["player"] or end["ack"] == 192, "lost final walk acknowledgement")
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
        for name in ("ws-ab", "wt-ba", "wt-ab", "ws-ba"):
            d = summarize(args.cell / name)
            comparison[name] = {}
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
        (args.cell / "comparison.json").write_text(json.dumps(comparison, indent=2) + "\n")
    else:
        summarize(args.cell)
