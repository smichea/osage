#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare first-time browser predictions, regional substeps and delivered WalkPose acknowledgements."""

import argparse
import hashlib
import itertools
import json
import math
import re
import statistics
from collections import Counter
from datetime import datetime
from pathlib import Path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read(path):
    return json.loads(path.read_bytes())


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def regional(path, *, publications=None):
    """The fixed walker emits one trace per consumed input, even if its public update was coalesced."""
    steps, decisions = {}, {}
    for raw in path.read_text().splitlines():
        line = re.sub(r"\x1b\[[0-9;]*m", "", raw)
        if "osage_door_motion:" not in line:
            continue
        fields = dict(re.findall(r'(\w+)=("[^"]*"|\S+)', line))
        moment = datetime.fromisoformat(line.split()[0]).timestamp() * 1000
        if fields.get("stage", "").strip('"') == "decision":
            rev = int(fields["revision"])
            require(rev not in decisions, "duplicate durable transition")
            decisions[rev] = (moment, fields["open"] == "true")
        elif fields.get("stage", "").strip('"') == "published" and publications is not None:
            key = fields["door"], int(fields["revision"])
            require(key not in publications and fields["open"] in ("true", "false"),
                    "ambiguous door publication")
            publications[key] = moment, fields["open"] == "true"
        elif fields.get("stage", "").strip('"') == "step":
            key = fields["actor"], int(fields["seq"])
            require(key not in steps, f"duplicate regional input {key}")
            panel = fields["panel"].removeprefix("Some(").removesuffix(")")
            steps[key] = (
                moment,
                int(fields["tick"]),
                panel,
                [float(fields[a]) for a in "xyz"],
            )
    return steps, decisions


def horizontal(a, b):
    return math.hypot(a[0] - b[0], a[2] - b[2])


def stats(values):
    if not values:
        return None
    ordered = sorted(values)
    return {
        "median": statistics.median(ordered),
        "p95": ordered[math.ceil(0.95 * len(ordered)) - 1],
        "max": ordered[-1],
    }


def convergence(samples, origin):
    """First ACK in a terminal run within 10 mm, spanning at least 100 ms and four different inputs."""
    eligible = [s for s in samples if s["ack_ms"] >= origin]
    last_bad = max((i for i, s in enumerate(eligible) if s["error_m"] > 0.01), default=-1)
    tail = eligible[last_bad + 1 :]
    if len(tail) < 4 or tail[-1]["ack_ms"] - tail[0]["ack_ms"] < 100:
        return None
    return {
        "after_ms": tail[0]["ack_ms"] - origin,
        "first_seq": tail[0]["seq"],
        "supporting_acks": len(tail),
        "support_ms": tail[-1]["ack_ms"] - tail[0]["ack_ms"],
    }


def reduce(manifest, folder):
    index = read(folder / "network-client.json")
    trace = read(folder / "network-trace.json")
    net = read(folder / "network.json")
    require(
        net["complete"] and net["transport"] == index["transport"],
        "incomplete network trial",
    )
    require(net["region_log_sha256"] == digest(folder / "region.log"), "region log changed")
    require(index["manifest"] == net["manifest_sha256"] == manifest.stem, "trial manifest changed")
    require(net["network_client_sha256"] == digest(folder / "network-client.json"), "client receipt changed")
    script = "/route/prediction.js" if index["mode"] == "page" else "/route/walk-worker.bundle.js"
    require(
        trace["source_sha256"] == net["served_assets"][script], "parsed movement script differs from HTTP"
    )
    window = net["outage"]

    def from_clock(ns, anchor):
        middle = (anchor["before_ns"] + anchor["after_ns"]) / 2
        return (anchor["unix_ns"] + ns - middle) / 1e6

    installed = from_clock(window["installed_ns"], window["clock_after_install"])
    removed = from_clock(window["removed_ns"], window["clock_after_removal"])
    require(
        1.95 < (removed - installed) / 1000 < 3 and window["operator_decision"]["revision"] == 3,
        "unverified outage or durable opening",
    )
    authority, commits = regional(folder / "region.log")
    require(installed <= commits[3][0] <= removed, "door commit outside walker cut")
    require(digest(manifest) == manifest.stem, "manifest address mismatch")
    entry = read(manifest)["files"]["door"]
    path = manifest.parents[1] / entry["path"]
    require(digest(path) == entry["sha256"], "door object digest mismatch")
    door = read(path)
    yaw = math.radians(door["frame_yaw_deg"])
    hinge = door["hinge"]
    clearance = 0.30 + door["size"][2] / 2

    def station(point):
        return (point[0] - hinge[0]) * math.sin(yaw) + (point[2] - hinge[2]) * math.cos(yaw)

    actor = str(index["actor"])
    session = str(index["sessions"]["walker"])
    require(session != str(index["sessions"]["operator"]), "one session served both roles")
    require(
        [commits.get(i, (None, None))[1] for i in range(1, 5)] == [True, False, True, False]
        and len(commits) == 4,
        "four accepted regional changes required",
    )
    require(
        [int(c["revision"]) for c in index["clicks"]] == [1, 2, 3, 4],
        "four client actions required",
    )
    steps, acks = {}, {}
    for source, dest in [("steps", steps), ("acks", acks)]:
        for event in trace[source]:
            if str(event["actor"]) != actor or str(event["session"]) != session:
                continue
            seq = int(event["seq"])
            if seq in dest and source == "acks":
                require(
                    event["feet"] == dest[seq]["feet"],
                    "regional acknowledgement changed for a sequence",
                )
                continue
            require(
                seq not in dest,
                f"sequence reused in {source}, session {session} actor {actor} seq {seq}",
            )
            dest[seq] = event

    # Each move that the real predictor re-executed must retain the panel pose
    # saved for that input, even when the newer replication has reached the browser.
    observed_replays = []
    for rep in trace["replays"]:
        if str(rep["actor"]) != actor or str(rep["session"]) != session:
            continue
        original = steps.get(int(rep["seq"]))
        if original is None:
            continue  # The trace may have armed while older inputs were outstanding.
        require(
            (rep["realm"], rep["generation"]) == (original["realm"], original["generation"]),
            "replay crossed a predictor generation",
        )
        require(
            all(rep[k] == original[k] for k in ("revision", "open", "ownerEpoch")),
            "replay lost the input's recorded door pose",
        )
        observed_replays.append(rep)

    def phase(press):
        rev, side = int(press["opening"]), press["side"]
        direction = 1 if side == "street" else -1
        action = next(c for c in index["clicks"] if int(c["revision"]) == rev)
        committed = commits[rev][0]
        observed = action["walkerObservedAtUnixMs"]
        down, up = press["downAtUnixMs"], press["upAtUnixMs"]
        require(
            down < committed < up and down < observed < up,
            "action or observation outside sustained press",
        )
        require(
            not any(e["name"] == "keyup" and down < e["atUnixMs"] < up for e in index["keys"]),
            "key was released during the measured crossing",
        )
        samples = []
        pending = []
        for seq, prediction in sorted(steps.items()):
            created = prediction["atUnixMs"]
            if not (down <= created <= up and (prediction["forward"] or prediction["right"])):
                continue
            key = actor, seq
            if key not in authority:
                pending.append(seq)
                continue
            applied, tick, panel, feet = authority[key]
            width_station = (feet[0] - hinge[0]) * math.cos(yaw) - (feet[2] - hinge[2]) * math.sin(yaw)
            if abs(station(feet)) <= clearance + 0.05:
                require(0.15 < width_station < door["size"][0] - 0.15, "walker bypassed leaf at its edge")
            ack = acks.get(seq)
            if ack:
                require(
                    math.dist(ack["feet"], feet) < 0.0001,
                    f"ACK/regional foot mismatch at input {seq}",
                )
                require(
                    ack["realm"] == prediction["realm"] and ack["generation"] == prediction["generation"],
                    "ACK matched across predictor generations",
                )
            samples.append(
                {
                    "seq": seq,
                    "pred_ms": created,
                    "applied_ms": applied,
                    "tick": tick,
                    "ack_ms": ack["atUnixMs"] if ack else None,
                    "ack_accepted": ack["accepted"] if ack else None,
                    "revision": prediction["revision"],
                    "panel": panel,
                    "pred_m": direction * station(prediction["after"]),
                    "reg_m": direction * station(feet),
                    "error_m": horizontal(prediction["after"], feet),
                }
            )
        require(not pending, f"unconfirmed moving inputs {pending[:8]}")
        received = [r for r in samples if r["ack_ms"] is not None]
        require(
            len(received) >= 10 and all(a["ack_ms"] <= b["ack_ms"] for a, b in itertools.pairwise(received)),
            "insufficient or unordered acknowledged predictions",
        )
        for r in samples:
            if r["panel"] == "Closed":
                # Queued strides can still be consumed on the far side after
                # the operator recloses. The occupied face depends on the crossing.
                near_side = r["applied_ms"] < commits[rev + 1][0]
                distance = -r["reg_m"] if near_side else r["reg_m"]
                require(distance >= clearance - 0.002, f"closed leaf penetrated on input {r['seq']}")
        before = [s for s in samples if s["panel"] == "Closed" and s["applied_ms"] <= committed]
        after = [s for s in samples if s["panel"] == "Open" and s["applied_ms"] >= committed]
        require(
            before and abs(before[-1]["reg_m"] + clearance) < 0.01,
            "closed contact missing",
        )
        require(after and after[-1]["reg_m"] > 0.1, "no open regional crossing")
        stale = [s for s in after if str(s["revision"]) == str(rev - 1)]
        on_wire = [s for s in samples if s["pred_ms"] < committed <= s["applied_ms"]]
        pending_ack = [s for s in received if s["pred_ms"] < committed <= s["ack_ms"]]
        require(pending_ack or on_wire, "no moving input pending across the durable opening")
        cross = next(s for s in after if s["reg_m"] > 0)
        # A second socket can still be showing an older walker after the door
        # has reclosed. Match its observed feet by sequence before timing it.
        peer_crossing = next(
            (
                p
                for p in index["peerViews"]["operator"]
                if p["atUnixMs"] >= committed
                and p["applied"] is not None
                and int(p["applied"]) >= cross["seq"]
                and direction * station(p["feet"]) > 0
            ),
            None,
        )
        if peer_crossing:
            peer_key = (actor, int(peer_crossing["applied"]))
            require(
                peer_key in authority and math.dist(authority[peer_key][3], peer_crossing["feet"]) < 0.0001,
                "observer crossing position disagrees with its numbered regional substep",
            )
        # Only samples created with the new pose can certify stable agreement after adoption.
        adopted = [s for s in received if str(s["revision"]) == str(rev) and s["panel"] == "Open"]
        stable = convergence(adopted, observed)
        replay = [s for s in observed_replays if down <= s["atUnixMs"] <= up]
        newer_state = sum(
            1
            for s in replay
            if s["ackSeq"]
            and int(s["ackSeq"]) in acks
            and s["revision"] != acks[int(s["ackSeq"])]["revision"]
        )
        corrections = [
            horizontal(s["before"], s["after"])
            for s in acks.values()
            if s["accepted"] and down <= s["atUnixMs"] <= up
        ]
        return {
            "side": side,
            "opening": rev,
            "moving_inputs": len(samples),
            "delivered_acks": len(received),
            "inputs_applied_after_commit_predicted_before": len(on_wire),
            "delivered_acks_outstanding_at_commit": len(pending_ack),
            "predicted_revision_vs_regional_pose": dict(
                Counter(f"{s['revision']}:{s['panel']}" for s in samples)
            ),
            "commit_to_walker_observation_ms": observed - committed,
            "commit_to_operator_observation_ms": action["operatorObservedAtUnixMs"] - committed,
            "commit_to_operator_crossing_ms": peer_crossing["atUnixMs"] - committed
            if peer_crossing
            else None,
            "operator_crossing_after_reclose": peer_crossing["atUnixMs"] >= commits[rev + 1][0]
            if peer_crossing
            else None,
            "press_to_crossing_input_seq": cross["seq"],
            "commit_unix_ms": committed,
            "walker_observation_unix_ms": observed,
            "first_regional_crossing_after_commit_ms": cross["applied_ms"] - committed,
            "restoration_to_walker_observation_ms": observed - removed if rev == 3 else None,
            "restoration_to_settled_ms": observed + stable["after_ms"] - removed
            if rev == 3 and stable
            else None,
            "local_head_change_on_ack_m": stats(corrections),
            "replayed_inputs": len(replay),
            "replayed_with_different_replica_revision": newer_state,
            "horizontal_error_m": stats([s["error_m"] for s in samples]),
            "stale_revision_error_m": stats([s["error_m"] for s in stale]),
            "acknowledged_input_error_m": stats([s["error_m"] for s in received]),
            "settled_after_walker_observation": stable,
            "samples": samples,
        }

    phases = [phase(p) for p in index["presses"]]
    require(
        [(p["side"], p["opening"]) for p in phases] == [("street", 1), ("courtyard", 3)],
        "expected an opening from either face",
    )
    return {
        "manifest": manifest.stem,
        "transport": index["transport"],
        "mode": index["mode"],
        "actor": actor,
        "expected_face_clearance_m": clearance,
        "cut_installed_unix_ms": installed,
        "cut_removed_unix_ms": removed,
        "files": {
            name: digest(folder / name)
            for name in (
                "region.log",
                "network.json",
                "network-client.json",
                "network-trace.json",
            )
        },
        "phases": phases,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("trial", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.write_text(json.dumps(reduce(args.manifest, args.trial), allow_nan=False, indent=2) + "\n")
