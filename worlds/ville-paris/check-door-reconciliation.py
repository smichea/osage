#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Match the before/after predicted head of each ACK to that head's eventual regional foot."""

import argparse
import math
import runpy
from collections import Counter, defaultdict
from pathlib import Path

BASE = runpy.run_path(str(Path(__file__).with_name("check-door-network-trace.py")))
read, digest, require = (BASE[k] for k in ("read", "digest", "require"))
horizontal, regional, stats = (BASE[k] for k in ("horizontal", "regional", "stats"))
EPS = 0.0001  # published f32 versus the server log's decimal representation, metres


def scope(row):
    return row["realm"], row["generation"], row["session"], row["actor"]


def delta(a, b):
    return a[0] - b[0], a[2] - b[2]


def summary(rows):
    keys = ["historical_m", "before_m", "after_m", "correction_m", "pending_steps"]
    metrics = {}
    for key in keys:
        measured = [r[key] for r in rows if r.get(key) is not None]
        metrics[key] = {"measured": len(measured), **(stats(measured) or {})}
    by_threshold = {}
    for label, threshold in [("1cm", 0.01), ("1m", 1.0)]:
        bins = Counter()
        for row in rows:
            historic, head = row["historical_m"], row["after_m"]
            if historic is None or head is None:
                bins["missing_pair"] += 1
            else:
                bins[
                    ("both" if head > threshold else "historical_only")
                    if historic > threshold
                    else ("current_only" if head > threshold else "neither")
                ] += 1
        by_threshold[label] = dict(bins)
    return {
        "count": len(rows),
        "metrics": metrics,
        "historical_vs_after": by_threshold,
        "before_and_after_heads_with_exact_public_ack": sum(
            r["public_head_ack_available"] for r in rows
        ),
        "over_1m": {
            k: [r["seq"] for r in rows if (r.get(k) or 0) > 1] for k in keys[:4]
        },
    }


def account(ack, replay, first, authority):
    """Attribute residual displacement vectors along the final error, once per replayed step."""
    actor = ack["actor"]
    seq, head = int(ack["seq"]), int(ack["headSeq"])
    pos = authority.get((actor, seq))
    end = authority.get((actor, head))
    actual = ack["feet"]
    if pos:
        require(
            math.dist(pos[3], actual) < EPS, f"ACK/regional anchor differs at {seq}"
        )
    initial = first.get((*scope(ack), seq))
    before, after = ack["before"], ack["after"]
    row = {
        "seq": seq,
        "head": head,
        "scope": scope(ack),
        "ack_ms": ack["atUnixMs"],
        "revision_at_ack": ack["revision"],
        "replicated_open_at_ack": ack["open"],
        "regional_leaf_at_ack_input": pos[2] if pos else None,
        "revision_at_creation": initial and initial["revision"],
        "historical_m": horizontal(initial["after"], actual) if initial else None,
        "before_m": horizontal(before, end[3]) if end else None,
        "after_m": horizontal(after, end[3]) if end else None,
        "correction_m": horizontal(after, before),
        # Different sequence numbers whenever inputs are outstanding. These
        # distances illustrate spatial lead; they do not measure prediction error.
        "head_to_ack_before_m": horizontal(before, actual),
        "head_to_ack_after_m": horizontal(after, actual),
        "pending_steps": head - seq,
        "regional_head_available": bool(end),
        "head_already_applied_at_ack": end[0] <= ack["atUnixMs"] if end else None,
    }
    require(
        len(replay) == head - seq == ack["replayCount"],
        f"incomplete replay batch {seq}/{head}",
    )
    seen = actual
    groups = defaultdict(lambda: [0, 0.0, 0.0])
    replica_policy = defaultdict(list)
    for i, r in enumerate(replay, seq + 1):
        require(
            scope(r) == scope(ack) and int(r["ackSeq"]) == seq and int(r["seq"]) == i,
            "mixed replay",
        )
        require(math.dist(r["before"], seen) < EPS, f"discontinuous replay at {i}")
        seen = r["after"]
        orig = first.get((*scope(r), i))
        if orig:
            require(
                all(r[k] == orig[k] for k in ("revision", "ownerEpoch", "open")),
                "changed replay pose",
            )
        prev, cur = authority.get((actor, i - 1)), authority.get((actor, i))
        if not (prev and cur):
            row["missing_regional_replay_steps"] = (
                row.get("missing_regional_replay_steps", 0) + 1
            )
            continue
        physical = {"Open": True, "Closed": False}.get(cur[2])
        if physical is None or r["open"] is None:
            bucket = "undetermined"
        else:
            bucket = "same_leaf" if physical == r["open"] else "different_leaf"
        # Latest-replica replay would change only these inputs. Check whether that
        # choice would agree with the historical physical leaf for each input.
        if (
            r["open"] is not None
            and ack["open"] is not None
            and r["open"] != ack["open"]
        ):
            key = (
                "unknown"
                if physical is None
                else (
                    "new_replica_matches"
                    if physical == ack["open"]
                    else "stored_leaf_matches"
                )
            )
            replica_policy[key].append(i)
        predicted = delta(r["after"], r["before"])
        observed = delta(cur[3], prev[3])
        g = groups[bucket]
        g[0] += 1
        g[1] += predicted[0] - observed[0]
        g[2] += predicted[1] - observed[1]
    require(
        math.dist(seen, after) < EPS, f"replay tail differs from current head {head}"
    )
    row["changed_leaf_under_latest_replica"] = dict(replica_policy)
    error = delta(after, end[3]) if end else None
    if pos and error is not None and not row.get("missing_regional_replay_steps"):
        # The SDK anchor and the server log can differ by decimal quantisation.
        net = [sum(group[k] for group in groups.values()) for k in (1, 2)]
        require(
            math.dist(net, error) < EPS,
            "per-step displacement does not reconstruct the error",
        )
    row["replay_displacement"] = {
        k: {
            "count": n,
            "delta_xz_m": [x, z],
            "along_residual_m": (x * error[0] + z * error[1]) / math.hypot(*error)
            if error and math.hypot(*error) > EPS
            else None,
        }
        for k, (n, x, z) in groups.items()
    }
    return row


def replica_comparison(rows):
    uses = Counter()
    commands = defaultdict(set)
    for row in rows:
        for name, numbers in row["changed_leaf_under_latest_replica"].items():
            uses[name] += len(numbers)
            commands[name].update((*row["scope"], number) for number in numbers)
    return {
        name: {"replay_uses": count, "distinct_inputs": len(commands[name])}
        for name, count in uses.items()
    }


def reduce(folder):
    source = {
        k: folder / k
        for k in [
            "network-client.json",
            "network-trace.json",
            "region.log",
            "network.json",
        ]
    }
    client, trace, network = [
        read(source[k])
        for k in ["network-client.json", "network-trace.json", "network.json"]
    ]
    require(
        network["complete"]
        and digest(source["region.log"]) == network["region_log_sha256"],
        "incomplete or mismatched regional log",
    )
    require(
        client["manifest"] == network["manifest_sha256"]
        and client["transport"] == network["transport"]
        and digest(source["network-client.json"]) == network["network_client_sha256"],
        "network and client receipts disagree",
    )
    authority, decisions = regional(source["region.log"])
    session, actor = str(client["sessions"]["walker"]), str(client["actor"])
    first = {(*scope(s), int(s["seq"])): s for s in trace["steps"]}
    require(
        len(first) == len(trace["steps"]),
        "reused input sequence within one predictor instance",
    )
    cursor = 0
    counts = Counter()
    rows = []
    for ack in trace["acks"]:
        count = ack["replayCount"]
        batch = trace["replays"][cursor : cursor + count]
        cursor += count
        if ack["actor"] != actor or ack["session"] != session:
            counts["different_session_or_actor"] += 1
            continue
        counts["all_actor_ack_calls"] += 1
        if not ack["accepted"]:
            require(not count, "ignored ACK replayed pending inputs")
            counts["ignored_duplicate_or_outside_window"] += 1
            continue
        row = account(ack, batch, first, authority)
        rows.append(row)
    require(cursor == len(trace["replays"]), "orphan replay row")
    exact_acks = defaultdict(list)
    for ack in trace["acks"]:
        if ack["accepted"]:
            exact_acks[(*scope(ack), int(ack["seq"]))].append(ack)
    for row in rows:
        head_acks = exact_acks.get((*row["scope"], row["head"]), [])
        row["public_head_ack_available"] = bool(head_acks)
        physical = authority.get((actor, row["head"]))
        if physical:
            require(
                all(math.dist(ack["feet"], physical[3]) < EPS for ack in head_acks),
                "SDK/regional head mismatch",
            )
    counts["accepted"] = len(rows)
    counts["missing_initial_prediction"] = sum(r["historical_m"] is None for r in rows)
    counts["missing_regional_head"] = sum(
        not r["regional_head_available"] for r in rows
    )
    counts["missing_regional_anchor"] = sum(
        (actor, r["seq"]) not in authority for r in rows
    )

    phases = []
    for press in client["presses"]:
        rev = press["opening"]
        opened, closing = decisions[rev][0], decisions[rev + 1][0]
        require(
            decisions[rev][1] and not decisions[rev + 1][1], "invalid regional opening"
        )
        moving = [
            s
            for s in first.values()
            if s["actor"] == actor
            and s["session"] == session
            and press["downAtUnixMs"] <= s["atUnixMs"] <= press["upAtUnixMs"]
            and (s["forward"] or s["right"])
        ]
        moving_ids = {(*scope(s), int(s["seq"])) for s in moving}
        open_ids = set()
        missing = 0
        for key in moving_ids:
            physical = authority.get((actor, key[-1]))
            if not physical:
                missing += 1
            elif physical[2] == "Open" and opened <= physical[0] < closing:
                open_ids.add(key)
        matches = [row for row in rows if (*row["scope"], row["seq"]) in open_ids]
        require(
            matches, f"no paired ACK of an authoritative open moving step for rev {rev}"
        )
        worst = {
            k: max(
                (r for r in matches if r.get(k) is not None),
                key=lambda r: r[k],
                default=None,
            )
            for k in ["historical_m", "before_m", "after_m", "correction_m"]
        }
        regional_first = {
            key: horizontal(first[key]["after"], authority[(actor, key[-1])][3])
            for key in open_ids
        }
        coalesced = open_ids - {(*r["scope"], r["seq"]) for r in matches}
        during = [r for r in rows if opened <= r["ack_ms"] < closing]

        phases.append(
            {
                "opening": rev,
                "side": press["side"],
                "moving_created": len(moving),
                "moving_missing_region": missing,
                "moving_applied_against_this_opening": len(open_ids),
                "moving_open_lacking_exact_sdk_ack": len(coalesced),
                "first_prediction_against_authority_all_open_moving": stats(
                    regional_first.values()
                ),
                "first_prediction_against_authority_without_public_ack": stats(
                    [regional_first[k] for k in coalesced]
                ),
                "open_moving_without_public_ack_over_1m": sorted(
                    k[-1] for k in coalesced if regional_first[k] > 1
                ),
                "ack_received_between_durable_open_and_close": summary(during),
                "ack_for_open_moving_input": summary(matches),
                "latest_replica_counterfactual_replay_uses": replica_comparison(
                    matches
                ),
                "worst": worst,
                "samples": matches,
            }
        )
    # This hypothetical gate requires a field absent from WalkPose. The measured
    # regional leaf for the acknowledged input is used only for offline classification.
    corroborated = [
        r
        for r in rows
        if r["replicated_open_at_ack"] is True
        and r["regional_leaf_at_ack_input"] == "Open"
    ]
    return {
        "readme": "Horizontal metres. Historical error compares the first prediction to its exact ACK. Before/after compare the current head around reconciliation to the server at that head, including if applied later. Replay displacement counts repeated evaluations, not distinct inputs. The latest replica comparison checks the leaf pose only, without simulating alternative movement. Clock-ordered classifications use the regional wall timestamp and browser timeOrigin + now.",
        "source_sha256": {k: digest(p) for k, p in source.items()},
        "mode": trace["mode"],
        "transport": client["transport"],
        "actor": actor,
        "session": session,
        "all_ack_coverage": dict(counts),
        "all_accepted": summary(rows),
        "head_to_earlier_ack_over_1m": [
            r
            for r in rows
            if r["head"] != r["seq"]
            and max(r["head_to_ack_after_m"], r["head_to_ack_before_m"]) > 1
        ],
        "all_over_1m": [
            r
            for r in rows
            if any(
                (r.get(k) or 0) > 1
                for k in ("historical_m", "before_m", "after_m", "correction_m")
            )
        ],
        "all_latest_replica_replay_uses": replica_comparison(rows),
        "if_ack_input_and_replica_both_open": {
            "accepted_ack_count": len(corroborated),
            "changed_replay_leaf_vs_authority": replica_comparison(corroborated),
            "scope": "Offline pose-choice classifier. Requires a certified physical pose for the acknowledged input. It cannot establish the leaf at future inputs, residual geometry, display offsets or the rendered image.",
        },
        "phases": phases,
    }


if __name__ == "__main__":
    import json

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    args = parser.parse_args()
    receipt = reduce(args.folder)
    (args.folder / "reconciliation.json").write_text(
        json.dumps(receipt, indent=2, allow_nan=False) + "\n"
    )
    for phase in receipt["phases"]:
        print(
            receipt["mode"],
            receipt["transport"],
            phase["opening"],
            phase["ack_for_open_moving_input"],
        )
