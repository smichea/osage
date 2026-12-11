#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Reduce client API write sizes and numbered batches for one real two-page courtyard trial."""

import argparse
import hashlib
import itertools
import json
from bisect import bisect_right
from collections import Counter, defaultdict
from pathlib import Path


def check(condition, detail):
    if not condition:
        raise ValueError(detail)


def sha(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def clock(ns, anchor):
    middle = (anchor["before_ns"] + anchor["after_ns"]) // 2
    return (anchor["unix_ns"] + ns - middle) / 1e6


def summarize(rows):
    numbers = set()
    repetitions = 0
    lanes = Counter()
    payload = wrapper = framing = extra = 0
    for row in rows:
        first, last = int(row["first"]), int(row["last"])
        numbers.update(range(first, last + 1))
        repetitions += row["count"]
        payload += row["valueBytes"]
        wrapper += row["protobufBytes"] - row["valueBytes"]
        framing += row["wireBytes"] - row["protobufBytes"]
        lanes[row["lane"]] += row["wireBytes"]
        if row.get("predictor", {}).get("packetIndex") == 2:
            extra += row["wireBytes"]
    total = sum(lanes.values())
    check(payload + wrapper + framing == total, "byte accounting mismatch")
    return {
        "batches": len(rows),
        "application_bytes": total,
        "walk_steps_payload_bytes": payload,
        "protobuf_envelope_bytes": wrapper,
        "application_framing_bytes": framing,
        "lane_bytes": dict(lanes),
        "observed_second_slot_bytes": extra,
        "step_copies": repetitions,
        "distinct_sequences": len(numbers),
        "repeated_step_copies_in_window": repetitions - len(numbers),
        "low": min(numbers, default=None),
        "high": max(numbers, default=None),
    }


def reduce(folder):
    def read(name):
        return json.loads((folder / name).read_bytes())

    trace = read("network-trace.json")
    client = read("network-client.json")
    net = read("network.json")
    check(
        net["complete"]
        and net["network_client_sha256"] == sha(folder / "network-client.json"),
        "incomplete network trial or client hash mismatch",
    )
    actor, session = client["actor"], client["sessions"]["walker"]
    check(
        session in net["gateway_sessions"]["walker"],
        "walk session missing from gateway",
    )
    expected_mode = client["walkSend"]["walker"]
    check(expected_mode in (None, "two-packets"), "unknown walking sender")
    offers = trace["walkWrites"]
    check(
        offers and all("decodeError" not in r and not r.get("threw") for r in offers),
        "invalid native write",
    )
    check(
        len({(r["realm"], r["connection"]) for r in offers}) == 1,
        "capture crosses transport connections",
    )
    check(
        [r["id"] for r in offers] == list(range(1, len(offers) + 1)),
        "missing transport offer",
    )
    check(
        offers[0]["message"] == 1 and sum(r["message"] == 1 for r in offers) == 1,
        "capture did not start at the sole game Hello",
    )
    lanes = (
        {"websocket"}
        if net["transport"] == "websocket"
        else {"wt-stream", "wt-datagram"}
    )
    check(
        all(r["lane"] in lanes for r in offers),
        "observed native transport disagrees with admission",
    )
    rows = [
        r
        for r in offers
        if r["message"] == 2 and r["component"] == client["walk_steps_type"]
    ]
    check(
        rows
        and all(
            r["actor"] == actor
            and 1 <= r["count"] <= 24
            and int(r["first"]) + r["count"] - 1 == int(r["last"])
            for r in rows
        ),
        "movement intent identity or range mismatch",
    )
    check(
        all(0 < r["valueBytes"] < r["protobufBytes"] <= r["wireBytes"] for r in rows),
        "invalid envelope sizes",
    )
    check(
        all(
            r["wireBytes"] == r["protobufBytes"] or r["lane"] == "wt-stream"
            for r in rows
        ),
        "unexpected framing",
    )
    check(
        all(a["atUnixMs"] <= b["atUnixMs"] for a, b in itertools.pairwise(rows)),
        "nonmonotonic write times",
    )

    # Associate actual writes within one synchronous WalkPrediction.send call,
    # regardless of whether the callback emitted one or two batches.
    groups = defaultdict(list)
    for r in rows:
        p = r.get("predictor")
        if p is not None:
            check(
                (p["actor"], p["session"]) == (actor, session),
                "prediction identity mismatch",
            )
            groups[p["generation"], p["cycle"]].append(r)
    check(groups, "no calls scoped to the armed predictor")
    for bundle in groups.values():
        pending = bundle[0]["predictor"]["pending"]
        base = int(bundle[0]["predictor"]["applied"])
        two = expected_mode == "two-packets" and pending > 24
        check(
            1 <= pending <= 48 and len(bundle) == 1 + int(two),
            "unexpected batches in a predictor send call",
        )
        for offset, r in enumerate(bundle):
            p = r["predictor"]
            check(
                p["packetIndex"] == offset + 1
                and p["pending"] == pending
                and int(p["applied"]) == base,
                "send call lost its sequence scope",
            )
            check(
                int(r["first"]) == base + 1 + 24 * offset
                and r["count"] == min(24, pending - 24 * offset),
                "actual serialized interval differs from the selected sender",
            )
    street, court = client["presses"]
    w = net["outage"]
    inst = w["clock_after_install"]
    rem = w["clock_after_removal"]
    edges = [
        ("approach", street["downAtUnixMs"]),
        ("street_held", street["upAtUnixMs"]),
        ("between_presses", court["downAtUnixMs"]),
        ("court_before_cut", clock(w["install_start_ns"], inst)),
        ("install_bracket", clock(w["installed_ns"], inst)),
        ("cut_confirmed", clock(w["remove_start_ns"], rem)),
        ("remove_bracket", clock(w["removed_ns"], rem)),
        ("court_after_cut", court["upAtUnixMs"]),
    ]
    times = [when for _, when in edges]
    check(times == sorted(times), "invalid phase chronology")
    names = [name for name, _ in edges] + ["after_release"]
    phase = defaultdict(list)
    for row in rows:
        phase[names[bisect_right(times, row["atUnixMs"])]].append(row)
    for name in ("street_held", "court_before_cut", "cut_confirmed", "court_after_cut"):
        check(
            phase[name] and all("predictor" in r for r in phase[name]),
            "unscoped or absent movement in " + name,
        )
    totals = summarize(rows)
    phases = {name: summarize(phase[name]) for name in names}
    check(
        sum(r["application_bytes"] for r in phases.values())
        == totals["application_bytes"],
        "phase sum mismatch",
    )
    installed = clock(w["installed_ns"], inst)
    check(
        clock(w["remove_start_ns"], rem) >= installed + 2000,
        "filter did not cover a full two seconds",
    )

    # The callback and key events use the predictor realm's monotonic epoch.
    # For boundaries from Linux, bracket browser/host alignment with the CDP
    # round trips. Include the clock anchor's span and browser clock granularity.
    realms = {
        r["realm"]
        for r in trace["steps"]
        if r["actor"] == actor and r["session"] == session
    }
    rounds = [
        r for group in trace["clocks"] for r in group["rounds"] if r["realm"] in realms
    ]
    check(len(realms) == 1 and rounds, "missing predictor realm clock samples")
    uncertainty = (inst["after_ns"] - inst["before_ns"]) / 1e6 + 0.2
    lo = max(r["hostBeforeUnixMs"] - r["atUnixMs"] for r in rounds) - uncertainty
    hi = min(r["hostAfterUnixMs"] - r["atUnixMs"] for r in rounds) + uncertainty
    check(lo <= hi, "inconsistent host/browser clock alignment")

    def window(start, end, end_on_host):
        counters = summarize([r for r in rows if start <= r["atUnixMs"] < end])
        certain = possible = 0
        for row in rows:
            t = row["atUnixMs"]
            if start <= t + lo and t + (hi if end_on_host else 0) < end:
                certain += row["wireBytes"]
            if start <= t + hi and t + (lo if end_on_host else 0) < end:
                possible += row["wireBytes"]
        counters.update(
            start_unix_ms=start,
            end_unix_ms=end,
            duration_ms=end - start,
            application_bytes_per_second=counters["application_bytes"]
            * 1000
            / (end - start),
            clock_aligned_bytes_lower=certain,
            clock_aligned_bytes_upper=possible,
        )
        return counters

    windows = {
        "install_through_keyup": window(installed, court["upAtUnixMs"], False),
        "cut_first_2s": window(installed, installed + 2000, True),
    }
    all_bytes = sum(r["wireBytes"] for r in offers)
    other = Counter()
    for r in offers:
        if not (r["message"] == 2 and r["component"] == client["walk_steps_type"]):
            other[r["message"]] += r["wireBytes"]
    check(
        all_bytes == totals["application_bytes"] + sum(other.values()),
        "session byte sum mismatch",
    )
    return {
        "manifest": client["manifest"],
        "mode": client["mode"],
        "transport": net["transport"],
        "sender": expected_mode or "single",
        "actor": actor,
        "session": session,
        "trace_sha256": sha(folder / "network-trace.json"),
        "network_sha256": sha(folder / "network.json"),
        "extent": "First Hello through end of oracle capture in the visitor's session; no subsequent shutdown.",
        "metric": "Buffers offered to WebSocket.send or the WebTransport writable writer. An async browser write may fail or be dropped. No transport headers, QUIC/TCP retries or media bytes.",
        "elapsed_from_first_to_last_native_offer_ms": offers[-1]["atUnixMs"]
        - offers[0]["atUnixMs"],
        "first_offer_unix_ms": offers[0]["atUnixMs"],
        "last_offer_unix_ms": offers[-1]["atUnixMs"],
        "phase_right_edges_unix_ms": dict(edges),
        "host_minus_predictor_clock_ms": [lo, hi],
        "all_offered_application_bytes": all_bytes,
        "other_application_bytes_by_client_message_tag": dict(other),
        "walking": totals,
        "phases": phases,
        "windows": windows,
        "armed_send_calls": len(groups),
        "two_batch_calls": sum(len(g) == 2 for g in groups.values()),
    }


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("cell", type=Path)
    cli.add_argument("output", type=Path)
    args = cli.parse_args()
    result = reduce(args.cell)
    args.output.write_text(json.dumps(result, indent=2) + "\n")
    print(
        result["walking"]["application_bytes"],
        "walking bytes in",
        result["walking"]["batches"],
        "browser writes",
    )
