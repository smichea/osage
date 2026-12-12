#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Replay and pair the sixteen Chromium courtyard visits with FIFO hints enabled."""

import argparse
from datetime import datetime
import json
from pathlib import Path
import runpy

HERE = Path(__file__).resolve().parent
POSE = runpy.run_path(str(HERE / "check-door-network-trace.py"))
WALK = runpy.run_path(str(HERE / "check-door-walk-bytes.py"))
RECONCILE = runpy.run_path(str(HERE / "check-door-reconciliation.py"))
digest, read, require = (POSE[key] for key in ("digest", "read", "require"))
DRIVERS = {
    "launcher_sha256": "check-courtyard-door.py",
    "network_helper_sha256": "courtyard_door_network.py",
    "probe_sha256": "visit/route/check-courtyard-door.mjs",
    "s5_profile_sha256": "visit/route/check-s5.py",
}
ORACLES = (
    "check-door-network-trace.py", "check-door-walk-bytes.py",
    "check-door-reconciliation.py", "check-door-fifo-wait.py",
)
ARMS = ("single", "admitted-prefix")


def replay(path, reduce, *args):
    # JSON serialization normalizes tuples and numeric object keys from the reducer.
    expected = json.dumps(reduce(*args), allow_nan=False, indent=2) + "\n"
    require(expected == path.read_text(), f"{path}: receipt differs from raw replay")
    return json.loads(expected)


def server_interval(log):
    with log.open() as source:
        first = next(source)
        last = first
        for last in source:
            pass

    def unix_us(line):
        stamp = datetime.fromisoformat(line.split()[0])
        require(stamp.utcoffset() is not None, f"{log}: unzoned server timestamp")
        return round(stamp.timestamp() * 1e6)

    start, end = unix_us(first), unix_us(last)
    require(start < end, f"{log}: inverted server interval")
    return [start, end]


def verify_door(folder, net, client):
    door = read(folder / "journal.json")
    obj = door["door"]
    entity = str(obj["identity"]["entity"])
    require(bytes(door["manifest_sha256"]).hex() == net["manifest_sha256"]
            and entity == net["entity"] == client["entity"] and obj["revision"] == 4 and not obj["open"],
            f"{folder}: wrong durable door")
    writers = obj["writers"]
    require(list(writers) == [client["principals"]["operator"]] and len(next(iter(writers.values()))) == 1,
            f"{folder}: unexpected writers")
    receipts = next(iter(writers[client["principals"]["operator"]].values()))
    expected = [(rev, rev, rev % 2 == 1, True) for rev in range(1, 5)]
    require([(r["sequence"], r["revision"], r["desired"], r["accepted"]) for r in receipts] == expected,
            f"{folder}: durable door history mismatch")
    for who in ("walker", "operator"):
        changes = [(int(r["revision"]), r["open"], r["entity"]) for r in client["states"][who]]
        expected = [(rev, rev % 2 == 1, entity) for rev in range(5)]
        require(changes == expected, f"{folder}: incomplete {who} door history")
        require(net["gateway_sessions"][who] == [client["sessions"][who]], f"{folder}: {who} reconnected")


def visit(folder, mode, transport, arm, server_sha, manifest, drivers):
    net = read(folder / "network.json")
    client = read(folder / "network-client.json")
    query = None if arm == "single" else arm
    require(net["complete"] and net.get("walk_admission_hint") is True
            and net["walker_send_query"] == query and client["walkSend"] == {"walker": query, "operator": None}
            and net["server_sha256"] == server_sha and net["manifest_sha256"] == manifest.stem
            and net["transport"] == transport and client["mode"] == mode
            and client["transports"] == {"walker": transport, "operator": transport},
            f"{folder}: incorrect transport, release or sender")
    require(all(net[key] == value for key, value in drivers.items()), f"{folder}: capture driver changed")
    bound = {
        "journal.json": "journal_sha256", "live-served.ndjson": "served_sha256",
        "door-states.json": "states_sha256", "network-client.json": "network_client_sha256", "region.log": "region_log_sha256",
    }
    for name, key in bound.items():
        require(digest(folder / name) == net[key], f"{folder / name}: digest mismatch")
    verify_door(folder, net, client)
    assets = {}
    for line in (folder / "live-served.ndjson").read_text().splitlines():
        row = json.loads(line)
        require(assets.setdefault(row["path"], row["sha256"]) == row["sha256"], f"{folder}: asset changed")
    require(assets == net["served_assets"], f"{folder}: served asset inventory mismatch")
    # Run all checks again, including the FIFO reconstruction and actual wire ranges.
    poses = replay(folder / "positions-and-latency.json", POSE["reduce"], manifest, folder)
    walking = replay(folder / "walk-bytes.json", WALK["reduce"], folder)
    reconciled = replay(folder / "reconciliation.json", RECONCILE["reduce"], folder)
    hints = walking["admission_hints"]
    received = reconciled["all_ack_coverage"]
    require(walking["sender"] == arm and hints["verified_pose_callbacks"] == received["accepted"]
            and received["missing_regional_anchor"] == 0, f"{folder}: hint and ACK coverage mismatch")
    street, court = poses["phases"]
    require((street["side"], court["side"]) == ("street", "courtyard"), f"{folder}: crossing directions")
    observation = court["walker_observation_unix_ms"]
    adopted = [s for s in court["samples"] if s["ack_ms"] is not None and s["ack_accepted"]
               and str(s["revision"]) == "3" and s["panel"] == "Open" and s["ack_ms"] >= observation]
    stable = POSE["convergence"](adopted, observation)
    require(stable == court["settled_after_walker_observation"], f"{folder}: unconfirmed agreement")
    start, end = net["probe_start_ns"], net["probe_end_ns"]
    require(net["clock"] == "time.monotonic_ns on the local Linux host"
            and net["start_ns"] <= start < net["outage"]["installed_ns"] < net["outage"]["removed_ns"] < end,
            f"{folder}: invalid probe clock")
    row = {
        "visit": folder.name,
        "probe_monotonic_ns": [start, end],
        "server_unix_us": server_interval(folder / "region.log"),
        "cut_bytes": walking["windows"]["cut_first_2s"]["application_bytes"],
        "restored_to_crossing_ms": court["commit_unix_ms"] + court["first_regional_crossing_after_commit_ms"]
                                  - poses["cut_removed_unix_ms"],
        "restored_to_agreement_ms": court["restoration_to_settled_ms"],
        "eligible_agreement_acks": len(adopted),
        "last_eligible_ack_after_restoration_ms": (
            adopted[-1]["ack_ms"] - poses["cut_removed_unix_ms"] if adopted else None
        ),
        "shifted_writes": hints.get("shifted", 0),
        "verified_pose_callbacks": hints["verified_pose_callbacks"],
        "door_press_acks": street["delivered_acks"] + court["delivered_acks"],
        "sha256": {name: digest(folder / name) for name in (
            "network.json", "network-trace.json", "walk-bytes.json", "positions-and-latency.json", "reconciliation.json",
        )},
    }
    return row, assets, net["profile"]


def ordered(first, second):
    for clock in ("probe_monotonic_ns", "server_unix_us"):
        require(first[clock][1] < second[clock][0], f"{first['visit']} and {second['visit']}: wrong {clock} order")


def compare(control, candidate):
    result = {}
    for key in ("cut_bytes", "restored_to_crossing_ms", "restored_to_agreement_ms"):
        a, b = control[key], candidate[key]
        result[key] = None if a is None or b is None else b - a
    return result


def summarize(matrix, server, manifest):
    server_sha = digest(server)
    require(manifest.stem == digest(manifest), "manifest does not match its address")
    drivers = {key: digest(HERE / name) for key, name in DRIVERS.items()}
    assets, profile, pairs, lanes = {}, None, {}, {}
    for mode in ("page", "worker"):
        lane = []
        for transport in ("websocket", "webtransport"):
            for order in ("ab", "ba"):
                pair = {}
                pair_id = f"{mode}-{transport}-{order}"
                sequence = ARMS if order == "ab" else ARMS[::-1]
                for arm in sequence:
                    folder = matrix / f"{pair_id}-{arm}"
                    row, served, trial_profile = visit(folder, mode, transport, arm, server_sha, manifest, drivers)
                    require(assets.setdefault(mode, served) == served, f"{folder}: served assets differ within {mode}")
                    if profile is None:
                        profile = trial_profile
                    require(profile == trial_profile, f"{folder}: S5 profile changed")
                    pair[arm] = row
                    lane.append(row)
                ordered(pair[sequence[0]], pair[sequence[1]])
                pairs[pair_id] = {**pair, "candidate_minus_control": compare(pair[ARMS[0]], pair[ARMS[1]])}
        lane.sort(key=lambda row: row["probe_monotonic_ns"][0])
        for previous, current in zip(lane, lane[1:]):
            ordered(previous, current)
        lanes[mode] = [row["visit"] for row in lane]
    for url in assets["page"].keys() & assets["worker"].keys():
        require(assets["page"][url] == assets["worker"][url], f"page and Worker served different bytes at {url}")
    totals = {}
    for arm in ARMS:
        rows = [p[arm] for p in pairs.values()]
        totals[arm] = {key: sum(r[key] for r in rows)
                       for key in ("cut_bytes", "shifted_writes", "verified_pose_callbacks", "door_press_acks")}
        totals[arm]["visits_without_agreement"] = [r["visit"] for r in rows if r["restored_to_agreement_ms"] is None]
    return {
        "server_sha256": server_sha, "manifest_sha256": manifest.stem, "s5": profile,
        "capture_driver_sha256": {name: drivers[key] for key, name in DRIVERS.items()},
        "oracle_sha256": {name: digest(HERE / name) for name in (*ORACLES, Path(__file__).name)},
        "served_assets": assets, "chronological_order": lanes, "pairs": pairs, "totals": totals,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for argument in ("matrix", "server", "manifest", "output"):
        parser.add_argument(argument, type=Path)
    args = parser.parse_args()
    result = summarize(args.matrix, args.server, args.manifest)
    args.output.write_text(json.dumps(result, indent=2, allow_nan=False) + "\n")
