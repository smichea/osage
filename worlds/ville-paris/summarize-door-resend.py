#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare recovery, held movement and byte cost for the four paired S5 door visits."""

import argparse
import hashlib
import json
from pathlib import Path


def read(path):
    return json.loads(path.read_bytes())


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def cell(folder, record, matrix):
    name = folder.name
    mode, transport, arm = name.split("-")
    net = read(folder / "network.json")
    audit = read(folder / "positions-and-latency.json")
    cost = read(folder / "walk-bytes.json")
    trace_sha = digest(folder / "network-trace.json")
    net_sha = digest(folder / "network.json")
    require(
        record["trace_sha256"]
        == cost["trace_sha256"]
        == audit["files"]["network-trace.json"]
        == trace_sha
        and record["network_sha256"]
        == cost["network_sha256"]
        == audit["files"]["network.json"]
        == net_sha,
        f"{name}: results refer to different recordings",
    )
    require(
        net["complete"]
        and net["server_sha256"] == matrix["server_sha256"]
        and cost["manifest"]
        == audit["manifest"]
        == net["manifest_sha256"]
        == matrix["manifest_sha256"]
        and all(
            matrix["assets"].get(key) == value
            for key, value in net["served_assets"].items()
        ),
        f"{name}: changed application or region",
    )
    require(
        mode == cost["mode"] == audit["mode"]
        and transport == cost["transport"] == audit["transport"]
        and cost["sender"] == ("two-packets" if arm == "double" else "single")
        and (cost["two_batch_calls"] > 0) == (arm == "double"),
        f"{name}: unexpected sender or no observed exercise of the selected mode",
    )
    street, court = audit["phases"]
    require(
        (street["side"], court["side"]) == ("street", "courtyard"),
        f"{name}: incomplete route",
    )
    restored = audit["cut_removed_unix_ms"]
    last_old = [
        s for s in court["samples"] if s["pred_ms"] < restored <= s["applied_ms"]
    ]
    probe_ms = (net["probe_end_ns"] - net["probe_start_ns"]) / 1e6
    counts = {
        direction: {
            unit: net["counts_after"][direction][unit]
            - net["counts_before_probe"][direction][unit]
            for unit in ("packets", "bytes")
        }
        for direction in ("walker_to", "walker_from", "operator_to", "operator_from")
    }
    fixed = cost["windows"]["cut_first_2s"]
    return {
        "arm": arm,
        "approach_guard_ms": record["approach_guard_ms"],
        "driver_inputs": record.get("driver_inputs", "frozen matrix driver"),
        "outage_ms": restored - audit["cut_installed_unix_ms"],
        "settled_ms": court["restoration_to_settled_ms"],
        "until_authoritative_crossing_ms": court["commit_unix_ms"]
        + court["first_regional_crossing_after_commit_ms"]
        - restored,
        "pending_moving_inputs_at_restoration": len(last_old),
        "until_last_pre_restoration_move_ms": max(
            (s["applied_ms"] - restored for s in last_old), default=0
        ),
        "moving_inputs": street["moving_inputs"] + court["moving_inputs"],
        "exact_acks": street["delivered_acks"] + court["delivered_acks"],
        "walk_api_bytes": cost["walking"]["application_bytes"],
        "walk_api_bytes_per_offered_sequence": cost["walking"]["application_bytes"]
        / cost["walking"]["distinct_sequences"],
        "cut_first_2s_walk_api_bytes": fixed["application_bytes"],
        "install_through_keyup_walk_api_bytes": cost["windows"][
            "install_through_keyup"
        ]["application_bytes"],
        "two_batch_calls_while_armed": cost["two_batch_calls"],
        "gateway_probe_ms": probe_ms,
        "gateway_probe_ip_counts": counts,
        "evidence": {
            f: digest(folder / f)
            for f in ("walk-bytes.json", "positions-and-latency.json", "network.json")
        },
    }


def summarize(folder):
    matrix = read(folder / "paired-trials.json")
    for key in ("attempt_order", "probe_files_by_variant"):
        if key in matrix:
            require(
                digest(folder / matrix[key]) == matrix[key + "_sha256"],
                f"changed {key} receipt",
            )
    expected = {
        (p, t) for p in ("page", "worker") for t in ("websocket", "webtransport")
    }
    pairs = {}
    for record in matrix["trials"]:
        mode, transport, arm = record["name"].split("-")
        pair = pairs.setdefault((mode, transport), {})
        require(
            (mode, transport) in expected
            and arm in ("single", "double")
            and arm not in pair
            and record["complete"],
            f"incomplete, duplicate or unknown trial: {record['name']}",
        )
        pair[arm] = cell(folder / record["name"], record, matrix)
    require(
        set(pairs) == expected
        and all(set(v) == {"single", "double"} for v in pairs.values()),
        "eight counterbalanced visits required",
    )
    for variant in pairs.values():
        guard = variant["single"]["approach_guard_ms"]
        require(
            guard > 0
            and guard == variant["double"]["approach_guard_ms"]
            and variant["single"]["driver_inputs"]
            == variant["double"]["driver_inputs"],
            "approach deadline or driver differs within the pair",
        )
    return {
        "matrix_sha256": digest(folder / "paired-trials.json"),
        "time_origin": "Confirmed filter removal on the same host",
        "network_counts": "Loopback IP counters for the gateway protocol and port from before probe to process exit",
        "walk_api_bytes": "Serialized movement buffers offered to the browser API, including stream framing when present",
        "pairs": {f"{p}-{t}": v for (p, t), v in pairs.items()},
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("matrix", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.write_text(
        json.dumps(summarize(args.matrix), indent=2, allow_nan=False) + "\n"
    )
