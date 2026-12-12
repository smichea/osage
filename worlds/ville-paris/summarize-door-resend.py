#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare recovery, held movement and byte cost for the paired S5 door visits."""

import argparse
import hashlib
import json
import runpy
from pathlib import Path


def read(path):
    return json.loads(path.read_bytes())


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def cell(folder, record, matrix, mode, transport, arm, sender):
    name = folder.name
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
        and cost["sender"] == sender
        and (cost["two_batch_calls"] > 0) == (sender in ("paced-suffix", "two-packets")),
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
    paced = any(r.get("order") in ("ab", "ba") for r in matrix["trials"])
    default_paced = matrix.get("comparison") == "default-paced"
    paced = paced or default_paced
    arms = ("single" if default_paced else "two-packets", "paced-suffix") if paced else ("single", "double")
    balanced_prefix = matrix.get("comparison") == "full-prefix-balanced"
    full_prefix = balanced_prefix or matrix.get("comparison") == "full-prefix"
    if balanced_prefix:
        anchor = folder / matrix["anchor"]
        require(digest(anchor) == matrix["anchor_sha256"] and read(anchor)["trials"] == matrix["trials"][:4],
                "original worker evidence changed")
    if full_prefix:
        arms = ("single", "paced-full-prefix")
    pairs = {}
    last_probe_end = 0
    expected_names = []
    if full_prefix:
        for transport, order, pair in (("websocket","ab",arms),("webtransport","ba",arms[::-1])):
            expected_names.extend(f"worker-{transport}-{order}-{arm}" for arm in pair)
        if balanced_prefix:
            schedules = [("worker","websocket","ba"), ("worker","webtransport","ab")]
            schedules.extend(("page", t, o) for t in ("websocket","webtransport") for o in ("ab","ba"))
            for mode, transport, order in schedules:
                expected_names.extend(f"{mode}-{transport}-{order}-{arm}" for arm in (arms if order == "ab" else arms[::-1]))
    elif paced:
        for mode in ("page", "worker"):
            for transport in (("websocket", "webtransport") if default_paced else ("webtransport",)):
                for order, arm_order in (("ab", arms), ("ba", arms[::-1])):
                    expected_names.extend(f"{mode}-{transport}-{order}-{arm}" for arm in arm_order)
    if paced:
        require(
            [r["name"] for r in matrix["trials"]] == expected_names,
            "expected two paired visits in each order per predictor",
        )
    for record in matrix["trials"]:
        name = record["name"]
        require(record["complete"], f"incomplete trial: {name}")
        if paced:
            mode, transport, order, arm = name.split("-", 3)
            require(
                (mode, transport, order, None if arm == "single" else arm)
                == tuple(record[k] for k in ("mode", "transport", "order", "sender")),
                f"{name}: unexpected pair label",
            )
            net = read(folder / name / "network.json")
            require(
                last_probe_end < net["probe_start_ns"] < net["probe_end_ns"],
                f"{name}: qualified visits overlap or were run out of order",
            )
            last_probe_end = net["probe_end_ns"]
            key, sender = f"{mode}-{transport}-{order}", arm
        else:
            mode, transport, arm = name.split("-")
            require(
                mode in ("page", "worker")
                and transport in ("websocket", "webtransport")
                and arm in ("single", "double"),
                f"unknown trial: {name}",
            )
            key, sender = (
                f"{mode}-{transport}",
                "two-packets" if arm == "double" else "single",
            )
        pair = pairs.setdefault(key, {})
        require(arm not in pair, f"duplicate trial: {name}")
        pair[arm] = cell(folder / name, record, matrix, mode, transport, arm, sender)
        if paced:
            cost = read(folder / name / "walk-bytes.json")
            fixed = cost["windows"]["cut_first_2s"]
            cadence = cost["suffix_cadence"]
            require(
                cadence["independent_call_capture"],
                f"{name}: predictor calls were not recorded",
            )
            if arm == "paced-full-prefix":
                control = cost["full_prefix_cadence"]
                require(control["deadline_ms"] == 50 and control.get("changed_offered", 0) > 0,
                        f"{name}: no first offer from a full window")
                suppressed = control.get("identical_suppressed", 0)
                if balanced_prefix:
                    # Keep an admitted and measured visit even when the page rendered
                    # too few successive full-window calls to exercise this policy.
                    pair[arm]["observed_full_prefix_suppression"] = suppressed > 0
                    reprice = runpy.run_path(str(Path(__file__).with_name("door_full_prefix_cost.py")))["cut_cost"]
                    pair[arm]["fixed_call_schedule"] = reprice(read(folder / name / "network-trace.json"), cost)
                else:
                    require(suppressed > 0, f"{name}: full prefix cadence was not exercised")
                pair[arm]["full_prefix_cadence"] = control
            if arm == "paced-suffix":
                require(
                    cadence["deadline_ms"] == 100
                    and cadence.get("identical_suppressed", 0) > 0,
                    f"{name}: the paced retry was not exercised",
                )
            pair[arm].update(
                suffix_cadence=cadence,
                cut_distinct_sequences=fixed["distinct_sequences"],
                cut_suffix_bytes=fixed["observed_second_slot_bytes"],
                cut_bytes_clock_bounds=[
                    fixed["clock_aligned_bytes_lower"],
                    fixed["clock_aligned_bytes_upper"],
                ],
            )
        if default_paced or full_prefix:
            result = pair[arm]
            report = read(folder / name / "suffix-admission.json")
            core_files = {"network.json", "region.log", "network-client.json", "network-trace.json"}
            require(report["sender"] == sender, f"{name}: incorrect FIFO sender label")
            reconciliation = read(folder / name / "reconciliation.json")
            for label, references, required_files in (
                ("FIFO", report["sha256"], core_files | {"walk-bytes.json"}),
                ("reconciliation", reconciliation["source_sha256"], core_files),
            ):
                require(
                    references.keys() == required_files and all(
                        digest(folder / name / source) == checksum
                        for source, checksum in references.items()
                    ),
                    f"{name}: incomplete or mismatched {label} evidence",
                )
            result["outstanding_and_prefix_locked"] = report["outstanding_and_prefix_locked_at_restore"]
            result["evidence"].update({file: digest(folder / name / file)
                                       for file in ("reconciliation.json", "suffix-admission.json")})
    require(
        len(pairs) == (8 if balanced_prefix or default_paced else 2 if full_prefix else 4) and all(set(pair) == set(arms) for pair in pairs.values()),
        "incomplete counterbalanced visits",
    )
    for pair in pairs.values():
        first, second = (pair[a] for a in arms)
        require(
            first["approach_guard_ms"] > 0
            and first["approach_guard_ms"] == second["approach_guard_ms"]
            and first["driver_inputs"] == second["driver_inputs"],
            "approach deadline or driver differs within the pair",
        )
    return {
        "matrix_sha256": digest(folder / "paired-trials.json"),
        "time_origin": "Confirmed filter removal on the same host",
        "network_counts": "Loopback IP counters for the gateway protocol and port from before probe to process exit",
        "walk_api_bytes": "Serialized movement buffers offered to the browser API, including stream framing when present",
        "pairs": pairs,
        **({"anchor_sha256": matrix["anchor_sha256"], "candidate_minus_default": {
            name: {metric: pair["paced-full-prefix"][metric] - pair["single"][metric]
                   for metric in ("cut_first_2s_walk_api_bytes", "walk_api_bytes", "gateway_probe_ms",
                                  "until_authoritative_crossing_ms", "settled_ms")}
            for name, pair in pairs.items()
        }} if balanced_prefix else {}),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("matrix", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.write_text(
        json.dumps(summarize(args.matrix), indent=2, allow_nan=False) + "\n"
    )
