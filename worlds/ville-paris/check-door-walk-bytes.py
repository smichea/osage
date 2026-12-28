#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Reduce client API write sizes and numbered batches for one real two-page courtyard trial."""

import argparse
import hashlib
import itertools
import json
import runpy
import re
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


def check_capacity(rows, calls, receipts):
    """Match the synchronous call-entry sample against the actual native writer."""
    def key(row):
        return row["realm"], row["connection"], row["id"]

    sizes = {key(r): r["desiredSize"] for r in receipts}
    check(len(sizes) == len(receipts), "duplicate writer sample")
    for row in rows:
        predictor = row.get("predictor")
        if predictor is not None:
            call = calls[predictor["cycle"] - 1]
            check(row["lane"] == "wt-datagram" and sizes.get(key(row)) == call["desiredSize"],
                  "writer capacity disagrees with send call")


def retry_cycles(calls):
    """Independently replay the one extra offer allowed during a full writer stall."""
    if not calls or not any("retryAt" in c for c in calls):
        return set()
    allowed = set()
    since = previous = None
    for call in calls:
        stamp = call.get("retryAt")
        check(call.get("deferRepeats") and stamp is not None and
              call["atUnixMs"] <= stamp <= call["doneUnixMs"] and (previous is None or stamp >= previous),
              "invalid retry sample")
        previous = stamp
        size = call["desiredSize"]
        if call["pending"] != 48 or call.get("offeredEnd") != str(int(call["applied"])+24) or size > 0:
            since = None
            continue
        if since is None:
            since = stamp
        if size == 0 and stamp-since >= 250:
            allowed.add(call["cycle"])
            since = float("inf")
    return allowed


def moved_cycles(calls):
    """The next regular call loses its slot only for the same prefix."""
    moved = set()
    prior = None
    enabled = bool(calls and calls[0].get("sendOnPose"))
    for c in calls:
        check(bool(c.get("sendOnPose")) == enabled, "changed pose send mode")
        if not enabled:
            check(not c.get("fromPose"), "unexpected pose send")
            continue
        check(c.get("deferRepeats") and "retryAt" not in c and type(c.get("fromPose")) is bool,
              "invalid pose send mode")
        prefix = c["generation"], int(c["applied"]), min(24, c["pending"])
        if c["fromPose"]:
            check(0 < c["pending"] < 48 and prefix[1]+prefix[2] > int(c["offeredEnd"]),
                  "pose send lacks a new endpoint")
            prior = prefix
        else:
            if prefix == prior:
                moved.add(c["cycle"])
            prior = None
    return moved


def check_pose_sends(calls, acks):
    used = set()
    for c in calls:
        if not c.get("fromPose"):
            continue
        matches = [a for a in acks if a["accepted"] and a["seq"] == c["applied"] and
                   a["doneUnixMs"] <= c["atUnixMs"] and
                   all(a[k] == c[k] for k in ("actor", "session", "generation")) and
                   int(a["headSeq"])-int(a["previousApplied"]) == 48 and
                   int(a["headSeq"])-int(a["seq"]) == c["pending"]]
        check(len(matches) == 1 and c["applied"] not in used, "unmatched or repeated pose send")
        used.add(c["applied"])


def check_calls(rows, calls, mode, actor, session, openings=()):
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
    defer = calls[0].get("deferRepeats", False)
    retries = retry_cycles(calls)
    moved = moved_cycles(calls)
    last_offered = None
    if defer:
        check(bracketed and mode is None and len({c["generation"] for c in calls}) == 1,
              "deferral requires one observed single-prefix predictor")
        for row in rows:
            if row.get("predictor") is not None or row["atUnixMs"] > calls[0]["atUnixMs"]:
                break
            last_offered = int(row["last"])
    seen = set()
    shifted_heads = set()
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
        check(call.get("deferRepeats", False) is defer, "changed repeat policy")
        suffix = call.get("openingSuffix")
        start_offset = 0
        if suffix:
            check(defer and not call.get("sendOnPose") and "retryAt" not in call and pending > 24
                  and last_offered == applied+24 and applied+pending not in shifted_heads,
                  "opening suffix requires a fresh repeated prefix")
            start_offset = suffix["offset"]
            receipt = suffix["receipt"]
            matches = [e for e in openings if e["at"] == receipt and e["actor"] == actor and e["session"] == session]
            check(len(matches) == 1 and int(matches[0]["applied"]) == applied
                  and int(matches[0]["restart"]) == applied+1
                  and 0 < start_offset <= 24 and int(matches[0]["tail"]) == applied+start_offset
                  and receipt <= call["atUnixMs"], "wrong private suffix anchor")
            check(not any(c["atUnixMs"] > receipt and c["desiredSize"] > 0 for c in calls[:i]),
                  "missed eligible suffix call")
        if defer:
            size = call.get("desiredSize")
            check(type(size) in (float, int), "missing writer capacity")
            check(call.get("offeredEnd") == (str(last_offered) if last_offered is not None else None),
                  "previous prefix disagrees with native writes")
            if call["cycle"] in moved:
                check(not bundle, "duplicated the moved prefix")
                counts["moved"] += 1
                continue
            if call.get("fromPose"):
                counts["pose"] += 1
            if pending:
                end = applied + min(24, pending)
                if end == last_offered and size <= 0:
                    if call["cycle"] not in retries:
                        check(not bundle, "repeated a blocked prefix")
                        counts["deferred"] += 1
                        continue
                    check(len(bundle) == 1, "missing bounded retry")
                    counts["extra"] += 1
                if suffix:
                    check(len(bundle) == 1 and bundle[0]["predictor"].get("openingSuffix") == suffix,
                          "missing private suffix write")
                    shifted_heads.add(applied+pending)
                    counts["opening_suffix"] += 1
                else:
                    counts["retried" if end == last_offered else "new"] += 1
                    last_offered = end
        full_prefix = mode == "paced-full-prefix" and pending == 48
        check(
            len(bundle) in (0, 1) if full_prefix else len(bundle) in ((1, 2) if pending > 24 else (int(pending > 0),)),
            "missing prefix or extra batch",
        )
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
                and predictor.get("openingSuffix") == suffix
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
        **({"repeat_pressure": dict(counts)} if defer else {}),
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


def suffix_delivery(rows, fifo, applied_times, clock):
    """Match sequence admission separately from transport delivery of a particular copy."""
    results = []
    for row in rows:
        hint = (row.get("predictor") or {}).get("openingSuffix")
        if not hint:
            continue
        first, last = int(row["first"]), int(row["last"])
        check(all(s in fifo and s in applied_times for s in range(first, last+1)),
              "missing private suffix application")
        admission = fifo[last]
        check(admission >= row["atUnixMs"]+clock[0] and applied_times[last] >= admission,
              "impossible private suffix chronology")
        copies = [r for r in rows if int(r["first"]) <= last <= int(r["last"])
                  and r["atUnixMs"]+clock[0] <= admission]
        results.append(dict(first=first, last=last, bytes=row["wireBytes"],
                            offer_ms=row["atUnixMs"]-hint["receipt"],
                            admitted_ms=[admission-hint["receipt"]-c for c in reversed(clock)],
                            same_extension=fifo[first] == admission,
                            possible_last_copies=len(copies)))
    return results


def opening_delivery(lines, received, actor, session, door, epoch, clock, states):
    """Match the SDK listener to the exact first extension of an empty regional FIFO."""
    expected = []
    fields = ("session", "actor", "door", "owner_epoch", "open_revision", "restart", "tail", "admitted_us")
    stamps = {(head+1, tail): at for (at, head, tail), (_, old_head, old_tail)
              in zip(states, [(0, 0, 0)]+states[:-1]) if old_head == old_tail == head < tail}
    for line in lines:
        if 'osage_door_motion:' not in line or 'stage="private_opening"' not in line:
            continue
        row = dict(re.findall(r'(\w+)=(\d+)', line))
        if row["actor"] != str(actor):
            continue
        key = tuple(int(row[k]) for k in fields)
        check(key[:4] == (int(session), int(actor), int(door), int(epoch)), "wrong private recipient")
        restart, tail, admitted = key[-3:]
        check((restart, tail) in stamps and admitted/1000 <= stamps[restart, tail], "unverified private prefix")
        expected.append(key)
    check(expected and len(expected) == len(received), "missing private delivery")
    rows = []
    traced = any("independent" in event for event in received)
    previous_end = 0
    previous_read = 0
    for key, event in zip(expected, received):
        actual = tuple(int(event[k]) for k in ("session", "actor", "door", "epoch", "revision",
                                               "restart", "tail", "admittedUs"))
        check(actual == key and int(event["entity"]) not in (int(actor), int(door)), "wrong private delivery")
        delay = [event["at"]+offset-key[-1]/1000 for offset in clock]
        check(0 <= delay[1] and delay[0] <= delay[1], "invalid private delivery time")
        rows.append(dict(revision=key[4], restart=key[5], tail=key[6], admitted_us=key[7],
                         delay_ms=delay, applied=int(event["applied"])))
        if traced:
            read = event.get("independent")
            check(isinstance(read, dict) and set(read) == {"start", "end", "readUnixMs", "decodedUnixMs"},
                  "missing independent frame timing")
            start, end = read["start"], read["end"]
            complete, decoded = read["readUnixMs"], read["decodedUnixMs"]
            check(type(start) is int and type(end) is int and previous_end <= start < end
                  and type(complete) in (float, int) and type(decoded) in (float, int)
                  and previous_read <= complete <= decoded <= event["at"], "invalid independent frame order")
            admission_to_read = [complete+offset-key[-1]/1000 for offset in clock]
            check(admission_to_read[1] >= 0, "private read before admission")
            rows[-1]["independent"] = dict(start=start, end=end, bytes=end-start,
                                           admission_to_read_ms=admission_to_read,
                                           read_to_decode_ms=decoded-complete,
                                           decode_to_listener_ms=event["at"]-decoded)
            previous_end, previous_read = end, complete
    check(any(row["revision"] == 3 for row in rows), "missing return opening")
    return rows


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
        rows, trace.get("sendCalls"), expected_mode, actor, session,
        trace.get("privateOpenings", []) if net.get("private_opening") else []
    )
    if "repeat_pressure" in call_summary:
        check_capacity(rows, trace["sendCalls"], trace.get("datagramWrites", []))
        check_pose_sends(trace["sendCalls"], trace["acks"])
    if expected_mode == "admitted-prefix" or net.get("walk_admission_hint"):
        fifo_audit = runpy.run_path(str(Path(__file__).with_name("check-door-fifo-wait.py")))
        check(net["region_log_sha256"] == sha(folder / "region.log"), "regional trace changed")
        fifo, applied_times, _, states, _ = fifo_audit["regional"](folder / "region.log", actor, session)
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

    if net.get("private_opening"):
        check(net.get("walk_admission_hint") and net["transport"] == "webtransport"
              and client["mode"] == "page", "invalid private trial")
        with (folder/"region.log").open() as lines:
            call_summary["private_openings"] = opening_delivery(
                lines, trace.get("privateOpenings", []), actor, session, client["entity"], client["epoch"],
                [lo, hi], states)

        call_summary["opening_suffixes"] = suffix_delivery(rows, fifo, applied_times, [lo, hi])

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
