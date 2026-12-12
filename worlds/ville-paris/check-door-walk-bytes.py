#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Reduce client API write sizes and numbered batches for one real two-page courtyard trial."""

import argparse
import hashlib
import itertools
import json
import runpy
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


def check_calls(rows, calls, mode, actor, session):
    groups = defaultdict(list)
    for row in rows:
        predictor = row.get("predictor")
        if predictor is not None:
            check(
                (predictor["actor"], predictor["session"]) == (actor, session),
                "prediction identity mismatch",
            )
            groups[predictor["generation"], predictor["cycle"]].append(row)
    check(groups, "no calls scoped to the armed predictor")
    if calls is None:
        check(mode not in ("paced-suffix", "paced-full-prefix", "admitted-prefix"), "missing independent send calls for paced sender")
        # Older captures predate the call-entry/return observer. They certify
        # the range of every observed batch, but cannot detect a wholly missing call.
        calls = [bundle[0]["predictor"] for bundle in groups.values()]
        bracketed = False
    else:
        bracketed = True
        check(
            calls and len({c["realm"] for c in calls}) == 1,
            "missing calls or replaced predictor realm",
        )

    # The production clock is sampled after sendWalk(prefix) and before
    # sendWalk(suffix), or before send() returns when the suffix was suppressed.
    # Same-realm stamps all use performance.now() + a constant timeOrigin.
    tolerance = 0.2  # ms, allowing the observed Chromium timer quantization.
    counts = Counter()
    previous_key = previous_stamp = None
    last_shifted = None
    seen = set()
    for i, call in enumerate(calls):
        check(
            (call["actor"], call["session"]) == (actor, session),
            "call identity mismatch",
        )
        key = call["generation"], call["cycle"]
        check(key not in seen, "duplicate send call")
        if bracketed:
            check(
                call["cycle"] == i + 1 and call["atUnixMs"] <= call["doneUnixMs"],
                "send call gap or inverted interval",
            )
        seen.add(key)
        bundle = groups.get(key, [])
        pending, applied = call["pending"], int(call["applied"])
        check(0 <= pending <= 48, "invalid pending window")
        full_prefix = mode == "paced-full-prefix" and pending == 48
        check(
            len(bundle) in (0, 1) if full_prefix else len(bundle) in ((1, 2) if pending > 24 else (int(pending > 0),)),
            "missing prefix or extra batch",
        )
        start_offset = 0
        if mode == "admitted-prefix":
            hint = int(call.get("admittedThrough", applied))
            stamp = (call["generation"], applied)
            valid = pending == 48 and applied < hint < applied + pending
            shifted = bool(bundle and int(bundle[0]["first"]) != applied + 1)
            # The observer may have been armed in the middle of an alternation.
            if valid and i == 0:
                counts["unobserved_previous_phase"] += 1
            else:
                check(shifted == (valid and last_shifted != stamp), "wrong admission hint alternation")
            if shifted:
                check(valid, "shift without a usable FIFO hint")
                start_offset = hint - applied
            counts["shifted" if shifted else "ordinary"] += bool(pending)
            last_shifted = stamp if shifted else None
        for offset, row in enumerate(bundle):
            predictor = row["predictor"]
            check(
                predictor["packetIndex"] == offset + 1
                and predictor["pending"] == pending
                and int(predictor["applied"]) == applied,
                "send call lost its sequence scope",
            )
            check(
                int(row["first"]) == applied + 1 + start_offset + 24 * offset
                and row["count"] == min(24, pending - start_offset - 24 * offset),
                "actual serialized interval differs from pending window",
            )
            if bracketed:
                check(
                    call["atUnixMs"]
                    <= row["atUnixMs"]
                    <= row["doneUnixMs"]
                    <= call["doneUnixMs"],
                    "write outside its send call",
                )
        if full_prefix:
            # If armed mid-saturation the prefix could already have been
            # offered. Its original timer is unknown until the first write.
            if previous_stamp is None and not bundle and calls[0]["pending"] == 48 and applied == int(calls[0]["applied"]):
                candidates = (r for r in rows if int(r["first"]) == applied + 1 and r["count"] == 24
                              and r["atUnixMs"] <= calls[0]["atUnixMs"])
                check(any(r["atUnixMs"] >= call["atUnixMs"] - 50 - tolerance for r in candidates),
                      "no compatible pre-arm full prefix before suppression")
                counts["unclassified_pre_arm_calls"] += 1
                continue
            low = call["atUnixMs"]
            high = bundle[0]["atUnixMs"] if bundle else call["doneUnixMs"]
            if applied != previous_key:
                check(bundle, "newly saturated prefix omitted")
                counts["changed_offered"] += 1
            else:
                earliest, latest = low - previous_stamp[1], high - previous_stamp[0]
                if latest < 50 - tolerance:
                    check(not bundle, "identical full prefix retried early")
                elif earliest >= 50 + tolerance:
                    check(bundle, "due identical full prefix omitted")
                else:
                    counts["deadline_overlaps_measurement_bounds"] += 1
                counts["identical_retried" if bundle else "identical_suppressed"] += 1
            if bundle:
                previous_key, previous_stamp = applied, (low, high)
            continue
        if mode != "paced-suffix":
            check(
                len(bundle)
                == int(pending > 0) + int(mode == "two-packets" and pending > 24),
                "unexpected batches in a predictor send call",
            )
            continue
        if pending <= 24:
            previous_key = previous_stamp = None
            continue

        suffix_key = applied + 25, applied + pending
        has_suffix = len(bundle) == 2
        low = bundle[0]["doneUnixMs"]
        high = bundle[1]["atUnixMs"] if has_suffix else call["doneUnixMs"]
        check(low <= high, "inverted suffix decision bracket")
        if i == 0:
            # Even before arming, every native offer was captured from Hello.
            # An earlier packet starting at applied+25 cannot be a prefix: the
            # cumulative applied sequence never decreases on this connection.
            for j in range(len(rows) - 1, 0, -1):
                prior = rows[j]
                if (
                    prior["id"] >= bundle[0]["id"]
                    or (int(prior["first"]), int(prior["last"])) != suffix_key
                ):
                    continue
                prefix = rows[j - 1]
                check(
                    int(prefix["first"]) == applied + 1 and prefix["count"] == 24,
                    "unscoped suffix lacks adjacent prefix",
                )
                previous_key, previous_stamp = (
                    suffix_key,
                    (prefix["doneUnixMs"], prior["atUnixMs"]),
                )
                counts["seeded_from_approach"] += 1
                break
        if suffix_key != previous_key:
            check(has_suffix, "changed suffix was not offered on its first call")
            counts["changed_offered"] += 1
        else:
            earliest, latest = low - previous_stamp[1], high - previous_stamp[0]
            if latest < 100 - tolerance:
                check(not has_suffix, "identical suffix retried early")
            elif earliest >= 100 + tolerance:
                check(has_suffix, "due identical suffix omitted")
            else:
                counts["deadline_overlaps_measurement_bounds"] += 1
            counts["identical_retried" if has_suffix else "identical_suppressed"] += 1
        if has_suffix:
            previous_key, previous_stamp = suffix_key, (low, high)
    check(
        not set(groups).difference(seen),
        "native writes without a corresponding send call",
    )
    return {
        "armed_send_calls": len(calls),
        **({"admission_hints": dict(counts)} if mode == "admitted-prefix" else {}),
        "two_batch_calls": sum(len(g) == 2 for g in groups.values()),
        **({"full_prefix_cadence": {
            "deadline_ms": 50,
            "timer_tolerance_ms": tolerance,
            **dict(counts),
        }} if mode == "paced-full-prefix" else {}),
        "suffix_cadence": {
            "independent_call_capture": bracketed,
            "deadline_ms": 100 if mode == "paced-suffix" else None,
            "timer_tolerance_ms": tolerance if mode == "paced-suffix" else None,
            **(dict(counts) if mode == "paced-suffix" else {}),
        },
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
    check(
        expected_mode in (None, "two-packets", "paced-suffix", "paced-full-prefix", "admitted-prefix"), "unknown walking sender"
    )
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

    call_summary = check_calls(
        rows, trace.get("sendCalls"), expected_mode, actor, session
    )
    if expected_mode == "admitted-prefix" or net.get("walk_admission_hint"):
        fifo_audit = runpy.run_path(str(Path(__file__).with_name("check-door-fifo-wait.py")))
        check(net["region_log_sha256"] == sha(folder / "region.log"), "regional trace changed")
        _, _, _, states, _ = fifo_audit["regional"](folder / "region.log", actor, session)
        at_application = {}
        last = 0
        for _, applied, tail in states:
            if applied > last:
                at_application[applied] = tail
                last = applied
        observed = [a for a in trace["acks"] if a["accepted"] and int(a["seq"]) > 0]
        check(observed and all(int(a.get("admittedThrough", -1)) == at_application.get(int(a["seq"]))
                               for a in observed), "received hint disagrees with the authority")
        check(all(int(c["admittedThrough"]) == at_application.get(int(c["applied"]))
                  for c in trace["sendCalls"] if "admittedThrough" in c),
              "prediction used a hint from a different substep")
        call_summary.setdefault("admission_hints", {})["verified_pose_callbacks"] = len(observed)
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
        **call_summary,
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
