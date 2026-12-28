#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Replay and pair the sixteen Chromium courtyard visits with FIFO hints enabled."""

import argparse
import math
from functools import partial
from collections import Counter
from bisect import bisect_left, bisect_right
from datetime import datetime
import json
import re
from pathlib import Path
import runpy
import subprocess

HERE = Path(__file__).resolve().parent
MIRROR = runpy.run_path(str(HERE / "audit-mirror-s5.py"))
FIFO = runpy.run_path(str(HERE / "check-door-fifo-wait.py"))
POSE = runpy.run_path(str(HERE / "check-door-network-trace.py"))
WALK = runpy.run_path(str(HERE / "check-door-walk-bytes.py"))
FINITE = runpy.run_path(str(HERE / "walk_datagram_fifo.py"))
RECONCILE = runpy.run_path(str(HERE / "check-door-reconciliation.py"))
digest, read, require = (POSE[key] for key in ("digest", "read", "require"))
DRIVERS = {
    "launcher_sha256": "check-courtyard-door.py",
    "network_helper_sha256": "courtyard_door_network.py",
    "probe_sha256": "visit/route/check-courtyard-door.mjs",
    "s5_profile_sha256": "visit/route/check-s5.py",
}
ORACLES = (
    "walk_datagram_fifo.py", "walk_admission_buffer.py",
    "check-door-network-trace.py", "check-door-walk-bytes.py",
    "check-door-reconciliation.py", "check-door-fifo-wait.py", "audit-mirror-s5.py",
)
ARMS = ("single", "admitted-prefix")
# Always reduce in control/treatment order, independently of launch order.
PAIR_ARMS = {
    "reader": ("ordinary", "ahead"),
    "queue": ("default", "short"),
    "repeat": ("ordinary", "defer"),
    "resume": ("empty", "half"),
    "idle": ("continuous", "confirmed"),
    "clock": ("ordinary", "bounded"),
    "pace": ("ordinary", "paced"),
    "wake": ("bounded", "wake"),
    "deadline": ("wake", "deadline"),
    "frame": ("wake", "frame"),
    "partial": ("frame", "partial"),
}
CLOCK_PAIRS = ("clock", "pace", "wake", "deadline", "frame", "partial")
TURN_PAIRS = ("idle", *CLOCK_PAIRS)
SHORT_PAIRS = ("repeat", "resume", *TURN_PAIRS)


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


def gap_timing(previous, current, drained, admitted, clock):
    """Bound the part of an empty interval before each browser event."""
    def before(event):
        return [min(admitted, max(drained, event + offset)) - drained for offset in clock]

    ack = previous["ack_ms"] if previous["ack_accepted"] else None
    return {
        "before_next_prediction_ms": before(current["pred_ms"]),
        "before_previous_ack_ms": before(ack) if ack is not None else None,
        "previous_ack_to_next_prediction_ms": current["pred_ms"] - ack if ack is not None else None,
    }


def recovery(restore, samples, stable, fifo, applied, clock):
    """Align the return walk by the first command admitted after an empty FIFO."""
    first = next((n for n, at in applied.items() if at >= restore), None)
    require(first is not None and restore <= fifo[first] <= applied[first],
            "expected empty FIFO at restoration and a subsequent refill")
    walk = [s for s in samples if s["seq"] >= first]
    # Late inputs from the same press may execute after revision 4 closes the door.
    close = next((i for i, s in enumerate(walk) if s["panel"] == "Closed"), len(walk))
    require(all(s["panel"] == "Closed" for s in walk[close:]), "unexpected reopening")
    walk = walk[:close]
    # The physical step is logged between admission and the FIFO's applied marker.
    require(walk and all(s["seq"] == first + i
                         and max(fifo[s["seq"]], applied.get(s["seq"] - 1, 0))
                         <= s["applied_ms"] <= applied[s["seq"]]
                         and s["panel"] == "Open" for i, s in enumerate(walk)),
            "incomplete open-door recovery trace")
    origin = walk[0]["applied_ms"]
    target = stable["first_seq"] if stable else None
    require(target is None or first <= target <= walk[-1]["seq"], "agreement outside recovery")
    end = walk[target - first] if stable else None
    # Retain unacknowledged inputs too. An ACK can skip the worst position error.
    trace = [{
        "offset": i, "revision": s["revision"], "error_m": s["error_m"],
        # No ready command between the previous dequeue and this admission.
        "empty_before_ms": max(0, fifo[s["seq"]] - applied[s["seq"] - 1]) if i else 0,
        "applied_after_first_ms": s["applied_ms"] - origin,
        "ack_after_first_ms": s["ack_ms"] - origin if s["ack_accepted"] else None,
    } for i, s in enumerate(walk)]
    through = trace[:target - first + 1] if stable else trace
    longest = max(through, key=lambda s: s["empty_before_ms"])
    offset = longest["offset"]
    timing = None
    if longest["empty_before_ms"]:
        n = first + offset
        timing = gap_timing(walk[offset - 1], walk[offset], applied[n - 1], fifo[n], clock)
    worst = max(through, key=lambda s: s["error_m"])
    return {
        "first_seq": first, "restore_to_refill_ms": fifo[first] - restore,
        "refill_to_first_step_ms": origin - fifo[first],
        "first_step_to_agreeing_step_ms": end["applied_ms"] - origin if stable else None,
        "agreeing_step_to_ack_ms": end["ack_ms"] - end["applied_ms"] if stable else None,
        "agreement_offset": target - first if stable else None,
        "empty_after_first_ms": sum(s["empty_before_ms"] for s in through),
        "longest_empty_ms": longest["empty_before_ms"],
        "longest_empty_before_offset": longest["offset"] if longest["empty_before_ms"] else None,
        "peak_error_m": worst["error_m"], "peak_offset": worst["offset"],
        "longest_empty_timing": timing, "trace": trace,
    }


def page_activity(pop_ms, requested, clock, calls):
    """Count walking timer callbacks while the corresponding read has yet to start."""
    starts = [min(requested, pop_ms - offset) for offset in clock]
    end = bisect_left(calls, requested)
    counts = [end - bisect_left(calls, start) for start in starts]
    # The earliest possible start includes the whole uncertain leading edge.
    points = [starts[1], *calls[end - counts[1]:end], requested]
    return {
        "walk_calls_before_request": counts,
        "max_walk_call_gap_upper_ms": max(b - a for a, b in zip(points, points[1:])),
    }


PATH_COUNTERS = ("udp_tx", "udp_rx", "ack_rx", "ack_tx", "ping_tx", "sent_packets",
                 "lost_packets", "congestion_events")
PATH_FIELDS = PATH_COUNTERS + ("rtt_us", "cwnd_bytes")


def quic_samples(path, session, events, history=()):
    """Sample Quinn's cumulative DATAGRAM frame count just before each offer."""
    samples, offers, accepted = [], {}, 0
    parts = Counter()
    with path.open() as source:
        for line in source:
            if "osage_datagram_queue:" not in line:
                continue
            fields = dict(re.findall(r"(\w+)=(\w+)", line))
            if fields["session"] != str(session):
                continue
            failed = fields.pop("failed")
            require(failed in ("true", "false"), "missing datagram send result")
            row = {k: int(v) for k, v in fields.items()}
            # Archived runs predate the optional path snapshot. Never mix formats.
            has_path = any(k in row for k in PATH_FIELDS)
            require((not samples or has_path == ("udp_tx" in samples[-1]))
                    and (not has_path or all(k in row for k in PATH_FIELDS)),
                    "incomplete QUIC path snapshot")
            if has_path:
                require(not samples or all(row[k] >= samples[-1][k] for k in PATH_COUNTERS),
                        "QUIC path counter regression")
            n, tx = row["offered"], row["packetized"]
            require(n == len(samples) + 1 and tx <= accepted and (not samples or tx >= samples[-1]["packetized"]),
                    "invalid DATAGRAM counters")
            key = (int(session), row["tick"], "state", 0)
            if events is not None:
                pop = events.get((key, "pop"))
                require(pop and pop[2] == row["prepared_us"] and pop[0] <= row["before_us"],
                        "invalid DATAGRAM clock or gateway stamp")
            require(row["prepared_us"] <= row["before_us"]
                    and row["before_us"] <= row["send_us"] <= row["after_us"]
                    and (not samples or samples[-1]["after_us"] <= row["before_us"]),
                    "invalid DATAGRAM clock or gateway stamp")
            publication = row["tick"], row["prepared_us"]
            parts[publication] += 1
            row["part"] = parts[publication]
            row["accepted_before"] = accepted
            samples.append(row)
            if failed == "true":
                continue
            accepted += 1
            offers.setdefault((row["tick"], row["prepared_us"], row["bytes"]), []).append(row)
    require(samples, "missing DATAGRAM counter trace")
    # Each uniquely matched browser read proves its offer survived the
    # queue. Count at most once and leave equal-sized splits unresolved.
    delivered = set()
    for read in history:
        if "tick" not in read:
            continue
        matches = offers.get((int(read["tick"]), int(read["preparedUs"]), read["bytes"]))
        require(matches, "unmatched browser datagram")
        if len(matches) == 1:
            delivered.add(matches[0]["offered"])
    possible = 0
    confirmed_bytes = 0
    for i, sample in enumerate(samples):
        if i and samples[i - 1]["offered"] not in delivered:
            possible += sample["accepted_before"] - samples[i - 1]["accepted_before"]
        possible = min(possible, sample["accepted_before"] - sample["packetized"])
        sample["possible_discards"] = possible
        if "available" in samples[0]:
            require(0 <= sample.get("available", -1) <= samples[0]["available"], "invalid datagram space")
            sample["confirmed_read"] = sample["offered"] in delivered
            if sample["confirmed_read"]:
                confirmed_bytes += sample["bytes"]
            sample["confirmed_bytes_through"] = confirmed_bytes
    return samples, offers


def buffer_profile(samples, installed, removed):
    """Infer the treatment from empty-queue payload space on the actual connection."""
    initial = samples[0]["available"]
    # Quinn reserves one DATAGRAM record when reporting the next payload budget.
    sizes = {"default": 1 << 20, "short": 8192}
    arm = next((name for name, size in sizes.items() if 0 < size - initial <= 128), None)
    require(arm, "unexpected empty datagram buffer")
    start = bisect_left(samples, installed * 1000, key=lambda s: s["before_us"])
    end = bisect_left(samples, removed * 1000, key=lambda s: s["before_us"])
    require(start < end < len(samples) - 1, "missing buffer samples at outage")
    during, after = samples[start:end], samples[end]
    # The space sample follows the frame counter. Include the next counter
    # to cover packet construction in between. Even if every frame came
    # from this cohort, only so many of its smallest payloads can remain.
    accepted = after["accepted_before"] - during[0]["accepted_before"]
    packetized_upper = samples[end + 1]["packetized"] - during[0]["packetized"]
    room = initial - after["available"] if after["available"] else sizes[arm]
    pending_upper = 0
    for size in sorted(s["bytes"] for s in during):
        if size > room:
            break
        room -= size
        pending_upper += 1
    return {
        "arm": arm, "capacity_bytes": sizes[arm], "empty_available_bytes": initial,
        "first_restored_available_bytes": after["available"],
        "cut_discarded_by_first_restored_sample_lower": max(0, accepted - packetized_upper - pending_upper),
        "during_cut_offers_larger_than_free_space": sum(s["bytes"] > s["available"] for s in during),
    }


def pending_suffix(samples, first, width, *, allow_saturation=False, snapshots=None, failure=None):
    """Fit constant record cost and FIFO order using only the prefix through first."""
    if "offered" not in first or "available" not in first:
        return None
    start = first["offered"] - 1
    initial = samples[0]["available"]
    # Removals can shrink the observed increment. Require repeated examples
    # of the maximum and an exact suffix at every prior space snapshot.
    increments = Counter()
    for prev, current in zip(samples, samples[1:start + 1]):
        if current["accepted_before"] > prev["accepted_before"] and current["available"] > 0:
            increments[prev["available"] - current["available"] - prev["bytes"]] += 1
    overhead = max(increments, default=-1)
    if overhead < 0 or increments[overhead] < 2:
        return None

    # Cumulative record lengths map each candidate suffix to a unique count.
    totals = {0: 0}
    removed_before = removed_bytes = saturated = 0
    total = 0
    counts = []
    end = start + width
    for i, sample in enumerate(samples[:end + 1]):
        if i and sample["accepted_before"] > samples[i - 1]["accepted_before"]:
            total += samples[i - 1]["bytes"] + overhead
            totals[total] = sample["accepted_before"]
        occupied = initial - sample["available"]
        if allow_saturation and i < start and not sample["available"]:
            # Zero only bounds occupancy from below. Even retaining all
            # records since the last exact head must explain saturation.
            if total - removed_bytes < initial:
                return None
            saturated += 1
            counts.append(None)
            continue
        head = totals.get(total - occupied)
        if not sample["available"] or head is None or head < removed_before:
            if i <= start:
                if failure is not None and sample["available"]:
                    # Restrict the comparison to suffixes that cannot put a
                    # previously removed record back in the queue.
                    nearest = min((total-n for n in totals if n >= removed_bytes),
                                  key=lambda size:abs(size-occupied))
                    failure.update(offer=sample["offered"], occupied_bytes=occupied,
                                   nearest_suffix_bytes=nearest, record_cost_bytes=overhead)
                return None
            break
        removed_before = head
        removed_bytes = total - occupied
        counts.append(sample["accepted_before"] - head)
    if snapshots is not None:
        # Export only validated prefix counts. Saturated readings stay unknown.
        snapshots.extend(counts[:start+1])
    count = counts[start]
    result = {
        "record_cost_bytes": overhead,
        "prefix_samples": start + 1,
        "pending_records": count,
        "pending_payload_bytes": initial - first["available"] - count * overhead,
    }
    if allow_saturation:
        result["saturated_prefix_samples"] = saturated
    # Retrospective only. The space reading follows the packet counter.
    # Bracket construction through the sample after the end reading.
    if len(counts) > end and len(samples) > end + 1:
        removed = count + samples[end]["accepted_before"] - first["accepted_before"] - counts[end]
        if removed >= 0:
            upper = samples[end + 1]["packetized"] - first["packetized"]
            result["after_offers"] = {
                "pending_records": counts[end],
                "removed_records": removed,
                "discards_lower": max(0, removed - upper),
            }
    return result


def repeat_window(queue, movement_ms, tick, history=(), acks=()):
    """Price the opportunity at first regional movement, even if its pose never arrived."""
    samples, offers = queue
    movement_us = round(movement_ms * 1000)
    rows = []
    for n in range(tick - 2, tick + 1):
        parts = [s for s in samples if s["tick"] == n]
        require(parts and len({s["prepared_us"] for s in parts}) == 1, "missing or ambiguous state tick")
        prepared = parts[0]["prepared_us"]
        sizes = Counter(s["bytes"] for s in parts)
        require(all(len(offers.get((n, prepared, size), [])) == count for size, count in sizes.items()),
                "failed offer in repeat window")
        # Only the first pre-offer snapshot exists when choosing the split.
        # Space includes queue accounting. It cannot measure wire service.
        first = parts[0]
        observation = {}
        if "available" in first:
            free = first["available"]
            initial = samples[0]["available"]
            require(0 <= free <= initial, "invalid initial offer space")
            observation.update(
                available_bytes=free,
                consumed_space_bytes=initial - free,
                payload_margin_bytes=free - sum(s["bytes"] for s in parts),
            )
        if "rtt_us" in first:
            observation.update(rtt_us=first["rtt_us"], cwnd_bytes=first["cwnd_bytes"])
        fit = pending_suffix(samples, first, len(parts))
        replay = None
        if n == tick and [s["bytes"] for s in parts] == [1383, 647]:
            replay = FINITE["finite_replay"](samples, first, fit)
            if replay:
                # Validation only. Never use a future read for the offer decision.
                receipts = []
                for ack in acks:
                    packet = ack.get("packet") or {}
                    if int(packet.get("tick", -1)) != n:
                        continue
                    index = packet["read"]["index"]
                    require(0 <= index < len(history), "missing movement read")
                    read = history[index]
                    require(int(read["tick"]) == n and int(read["preparedUs"]) == prepared,
                            "mismatched movement read")
                    receipts.append(read["bytes"])
                replay["observed_pose_bytes"] = receipts
        rows.append({
            "tick": n,
            "bytes": [s["bytes"] for s in parts],
            "before_first_offer": observation,
            "fifo_fit": fit,
            "finite_replay": replay,
            "prepared_from_motion_us": prepared - movement_us,
            "last_send_return_from_motion_us": max(s["after_us"] for s in parts) - movement_us,
            "all_returned_before_motion": all(s["after_us"] < movement_us for s in parts),
        })
    require(rows[-1]["prepared_from_motion_us"] >= 0, "moving state precedes regional movement")
    return rows


def split_delivery(queue, history, restored, clock, *, ticks=None, actors=None):
    """Account for every split tick offered in the first second after restoration."""
    samples, offers = queue
    require(history and history[0]["readUnixMs"] + clock[1] <= restored
            and history[-1]["readUnixMs"] + clock[0] >= restored + 2000, "incomplete split observation")
    groups = {}
    for s in samples:
        groups.setdefault((s["tick"], s["prepared_us"]), []).append(s)
    reads = {}
    for r in history:
        if "tick" in r:
            reads.setdefault((int(r["tick"]), int(r["preparedUs"])), []).append(r)
    states = []
    for key, fragments in groups.items():
        start = fragments[0]["send_us"] / 1000
        if not restored <= start < restored + 1000 or len(fragments) < 2:
            continue
        sizes = Counter(s["bytes"] for s in fragments)
        require(all(len(offers.get((*key, size), [])) == n for size, n in sizes.items()),
                "split state includes a failed offer")
        received = reads.get(key, [])
        require(Counter(r["bytes"] for r in received) <= sizes, "unexpected split fragment")
        states.append((start, len(fragments), received))
        if ticks is not None:
            ticks.add(key[0])
    require(states, "no split states in recovery window")

    if actors is not None:
        require(set(actors) == {"walker", "operator"} and len(set(actors.values())) == 2,
                "ambiguous split visitor identities")
        for _, _, received in states:
            for r in received:
                transforms = r.get("transforms")
                require(isinstance(transforms, list) and all(isinstance(t, str) for t in transforms)
                        and len(set(transforms)) == len(transforms), "invalid split transform record")

    def coverage(limit, offset, *, since_restore=False):
        counts = dict(complete=0, partial=0, unseen=0)
        if actors is not None:
            counts["visitors"] = {state: dict(both=0, walker_only=0, operator_only=0, neither=0,
                                              same_fragment=0) for state in ("complete", "partial", "unseen")}
        for start, n, received in states:
            deadline = (restored if since_restore else start) + limit
            seen = [r for r in received if r["readUnixMs"] + offset <= deadline]
            state = "complete" if len(seen) == n else "partial" if seen else "unseen"
            counts[state] += 1
            if actors is not None:
                visitor = counts["visitors"][state]
                roles = [role for role, actor in actors.items() if any(actor in r["transforms"] for r in seen)]
                label = "both" if len(roles) == 2 else roles[0]+"_only" if roles else "neither"
                visitor[label] += 1
                visitor["same_fragment"] += any(all(a in r["transforms"] for a in actors.values()) for r in seen)
        return counts

    deadlines = (100, 250, 1000) if actors is not None else (250, 1000)
    report = {
        "split_ticks": len(states),
        "by_deadline_ms": {str(limit): [coverage(limit, offset) for offset in clock] for limit in deadlines},
    }
    if actors is not None:
        # The page can stop recording at different times in each visit.
        # Only compare a fixed cutoff if the trace covers it at both offsets.
        end = [history[-1]["readUnixMs"]+offset-restored for offset in clock]
        report["last_read_from_restore_ms"] = end
        report["at_restore_plus_2500_ms"] = ([coverage(2500, offset, since_restore=True) for offset in clock]
                                              if end[0] >= 2500 else None)
        report["through_last_read"] = coverage(math.inf, 0)
    return report


def quic_backlog(samples, installed, removed):
    """Bound outstanding frames around the cut even when some offers could have been discarded."""
    require(installed < removed, "invalid cut interval")

    def index(ms):
        return bisect_left(samples, ms * 1000, key=lambda s: s["before_us"])

    start, restore = index(installed), index(removed)
    require(0 < start < restore < len(samples), "incomplete cut coverage")
    unmatched = [s["accepted_before"] - s["packetized"] for s in samples]
    # At any later sample at least the discards already incurred remain
    # unmatched. A return to zero proves that the preceding depth was exact.
    future_min = unmatched.copy()
    for i in range(len(samples) - 2, -1, -1):
        future_min[i] = min(unmatched[i], future_min[i + 1])

    def point(i):
        s = samples[i]
        discards = min(future_min[i], s["possible_discards"])
        return {
            **({"path": {k: s[k] for k in PATH_FIELDS}} if "udp_tx" in s else {}),
            "offered": s["offered"],
            "from_restore_ms": [s[k] / 1000 - removed for k in ("before_us", "send_us")],
            "pending_frames": [unmatched[i] - discards, unmatched[i]],
        }

    return {
        "last_before_cut": point(start - 1),
        "first_after_restore": point(restore),
        "during_cut_offers": restore - start,
        "during_cut_accepted": samples[restore]["accepted_before"] - samples[start]["accepted_before"],
        "during_cut_packetized": samples[restore]["packetized"] - samples[start]["packetized"],
        "peak_unmatched_since_cut": point(max(range(start, len(samples)), key=unmatched.__getitem__)),
    }


def packetization(queue, read, clock):
    """Bracket packet construction, allowing for discarded offers and indistinguishable splits."""
    samples, offers = queue
    candidates = offers.get((int(read["tick"]), int(read["preparedUs"]), read["bytes"]))
    require(candidates, "no matching DATAGRAM offer")
    first, last = candidates[0], candidates[-1]
    arrival = [(read["readUnixMs"] + offset) * 1000 for offset in clock]
    # If delivered, the nth accepted offer can be at most frame n. At that
    # count, each earlier offer has been packetized or discarded.
    stop = bisect_left(samples, last["accepted_before"] + 1, key=lambda s: s["packetized"])
    upper = min(arrival[1], samples[stop]["send_us"]) if stop < len(samples) else arrival[1]
    if "available" in last:
        # A delivered fragment still queued here would have to fit alongside
        # every uniquely delivered younger fragment already offered (FIFO).
        confirmed = last["confirmed_bytes_through"]
        for i in range(last["offered"], stop):
            s = samples[i]
            if s["before_us"] >= upper:
                break
            younger = samples[i - 1]["confirmed_bytes_through"] - confirmed
            if s["available"] and read["bytes"] + younger > samples[0]["available"] - s["available"]:
                upper = min(upper, s["send_us"])
                break
    # After construction, accepted minus packetized includes all prior
    # discards plus anything still pending. Never assume a zero drop count.
    observed = bisect_left(samples, upper, key=lambda s: s["before_us"])
    missing = min((s["accepted_before"] - s["packetized"] for s in samples[min(stop, observed):]),
                  default=first["accepted_before"])
    missing = min(missing, first["possible_discards"])
    rank = first["accepted_before"] + 1 - missing
    earlier = bisect_left(samples, rank, key=lambda s: s["packetized"])
    lower = max(first["send_us"], samples[earlier - 1]["before_us"])
    require(lower <= upper, "DATAGRAM constructed after browser read")
    return {
        "candidate_offers": [r["offered"] for r in candidates],
        "candidate_parts": [r["part"] for r in candidates],
        "payload_bytes": read["bytes"],
        "constructed_unix_us": [lower, upper],
        "unaccounted_before_offer": first["accepted_before"] - first["packetized"],
        "prior_discards_upper": missing,
        "pop_to_send_ms": [s["send_us"] / 1000 - read["pop_ms"] for s in (first, last)] if "pop_ms" in read else None,
        "send_to_packet_ms": [max(0, lower - last["after_us"]) / 1000, (upper - first["send_us"]) / 1000],
        "packet_to_read_ms": [max(0, arrival[0] - upper) / 1000, (arrival[1] - lower) / 1000],
    }


def datagram_history(rows, connection, session, events, clock, cut):
    """Match each recorded state fragment to its gateway pop, preserving repeats."""
    history = []
    for index, row in enumerate(rows):
        start, end = row["requestedUnixMs"], row["readUnixMs"]
        require(row["index"] == index and row["connection"] == connection and row["lane"] == "wt-datagram"
                and row["bytes"] > 0 and start <= end and (not history or
                (history[-1]["requestedUnixMs"] <= start and history[-1]["readUnixMs"] <= end)),
                "invalid datagram sequence")
        require(("tick" in row) == ("preparedUs" in row), "incomplete datagram stamp")
        if "tick" in row and events is not None:
            key = (int(session), int(row["tick"]), "state", 0)
            pop = events.get((key, "pop"))
            require(pop and pop[2] == int(row["preparedUs"]) and (key, "failed") not in events
                    and pop[0] / 1000 <= end + clock[1], "unmatched datagram pop")
            at = pop[0] / 1000
            row = {**row, "pop_ms": at, "pop_phase": bisect_right(cut, at), "relative_ms": at - cut[1]}
        history.append(row)
    return history


def datagram_window(history, read, tick, prepared, pop_ms, clock):
    """Measure prior completions and the union of pending reads before this request."""
    i = read.get("index")
    require(isinstance(i, int) and 0 <= i < len(history)
            and all(history[i].get(k) == v for k, v in read.items())
            and history[i].get("tick") == str(tick) and history[i]["preparedUs"] == str(prepared),
            "unmatched datagram index")
    end = read["requestedUnixMs"]
    result = []
    for offset in clock:
        start = min(end, pop_ms - offset)
        cursor, idle = start, 0
        completed = []
        require(start == end or history[0]["readUnixMs"] <= start, "unobserved start of datagram window")
        first = bisect_left(history, start, hi=i, key=lambda row: row["readUnixMs"])
        for row in history[first:i]:
            done = row["readUnixMs"]
            # Pending reads can overlap each other and the target request.
            idle += max(0, min(end, row["requestedUnixMs"]) - cursor)
            cursor = min(end, done)
            if done < end:
                completed.append(row)
        idle += end - cursor
        states = [r for r in completed if "tick" in r]
        older = [r for r in states if int(r["tick"]) < tick]
        result.append({
            "window_ms": end - start, "no_pending_read_ms": idle,
            "completed": len(completed), "bytes": sum(r["bytes"] for r in completed),
            "older": len(older), "older_ticks": len({r["tick"] for r in older}),
            "same_tick": sum(int(r["tick"]) == tick for r in states),
            "newer": sum(int(r["tick"]) > tick for r in states),
            "non_state": len(completed) - len(states),
            "older_pops_before_during_after_cut": [sum(r["pop_phase"] == k for r in older) for k in range(3)],
            "older_pop_range_from_restore_ms": [f(r["relative_ms"] for r in older) for f in (min, max)] if older else None,
            "older_pop_to_completion_ms": POSE["stats"]([r["readUnixMs"] + offset - r["pop_ms"] for r in older]),
            "read_duration_ms": POSE["stats"]([r["readUnixMs"] - r["requestedUnixMs"] for r in completed]),
        })
    return result


def publication(ack, sample, session, actor, events, clock, connection=None, calls=(), history=None):
    packet = ack.get("packet")
    require(packet and packet["session"] == ack["session"] == session and ack["actor"] == actor
            and int(ack["seq"]) == sample["seq"] and ack["atUnixMs"] == sample["ack_ms"]
            and ack["accepted"], "unmatched pose callback")
    tick, prepared = int(packet["tick"]), int(packet["preparedUs"])
    key = (int(session), tick, "state", 0)
    require((key, "offer") in events and (key, "pop") in events and (key, "failed") not in events,
            "missing successful state delivery")
    before, after, source = events[key, "offer"]
    pop, finish, popped_source = events[key, "pop"]
    # The writer can pop the message before the sender logs completion.
    require(source == popped_source == prepared and tick >= sample["tick"]
            and sample["applied_ms"] <= prepared / 1000 and prepared <= before <= after
            and before <= pop == finish, "invalid state preparation or queue timing")
    received = packet["receivedUnixMs"]
    transit = [received + offset - pop / 1000 for offset in clock]
    require(transit[1] >= 0 and received <= ack["atUnixMs"], "callback precedes delivery")
    timing = {}
    if connection is not None:
        read = packet.get("read")
        require(not packet.get("readError") and read and read["connection"] == connection
                and read["lane"] in ("wt-datagram", "wt-stream"), "unmatched WebTransport read")
        requested, completed = read["requestedUnixMs"], read["readUnixMs"]
        before_read = [completed + offset - pop / 1000 for offset in clock]
        require(requested <= completed <= received and before_read[1] >= 0, "invalid reader clock")
        # A previous read can keep this request from starting until after
        # publication. Restrict its contribution to the measured interval.
        timing = {
            **page_activity(pop / 1000, requested, clock, calls),
            "lane": read["lane"],
            "pop_to_read_request_ms": [max(0, requested + offset - pop / 1000) for offset in clock],
            "pop_to_read_completion_ms": [max(0, t) for t in before_read],
            "read_duration_ms": completed - requested,
            "read_to_sdk_ms": received - completed,
        }
        if history is not None and read["lane"] == "wt-datagram":
            timing["prior_datagrams"] = datagram_window(history, read, tick, prepared, pop / 1000, clock)
        else:
            require("index" not in read, "missing datagram history")
    return {
        **timing,
        "seq": sample["seq"], "step_tick": sample["tick"], "state_tick": tick,
        "prepared_us": prepared, "step_to_prepare_ms": prepared / 1000 - sample["applied_ms"],
        "prepare_to_offer_ms": (before - prepared) / 1000,
        "offer_start_to_pop_ms": (pop - before) / 1000,
        "pop_to_sdk_ms": [max(0, t) for t in transit],
        "sdk_to_reconcile_ms": ack["atUnixMs"] - received,
    }


def same_time(restore, release, clock, steps, callbacks, regional, normal=None, opening_ack=None, *, align=False, drain=None):
    """Sample held horizontal feet at 60 Hz until the earliest possible key release."""
    return held_interval(restore, release + clock[0], clock, steps, callbacks, regional, normal, opening_ack, align=align, drain=drain)


def start_credit(records, cadence, down, key_end, policy):
    """Reconstruct credit independently of the reported frame deadline."""
    matches = [r for r in records if down <= r["atUnixMs"] <= key_end]
    require(len(matches) == 1, "missing or ambiguous movement credit")
    record = matches[0]
    at, previous = record["atUnixMs"], record["previousUnixMs"]
    interval = 1000 / 60
    remainder, credit = record["remainderMs"], record["creditMs"]
    require(previous <= at and 0 <= remainder < interval and 0 <= credit <= interval
            and abs(credit - min(interval, remainder + (at - previous))) <= .002, "invalid movement credit")
    first = cadence.by_head[cadence.first]
    synchronous = first["timer"]["source"] == "key"
    require(not synchronous or (abs(credit - interval) < 1e-9 and first["timer"]["atUnixMs"] == at),
            "incomplete credit at synchronous start")
    require(synchronous or credit < interval, "full credit without synchronous movement")
    wait = interval if synchronous else interval - credit
    armed = synchronous or policy == "partial"
    due = record["dueUnixMs"]
    require((armed and due is not None and abs(due - at - wait) <= .002)
            or (not armed and due is None), "invalid partial frame deadline")
    # The 100 ms stall clamp may discard time. It can never create more.
    for batch in cadence.batches:
        elapsed = batch["timer"]["atUnixMs"] - at
        require(elapsed >= 0 and credit + elapsed + .2 >= (batch["last"] - cadence.first + 1) * interval,
                "movement sampled before credit accrued")
    return {"at_ms": at, "credit_ms": credit, "remaining_ms": wait, "armed": armed,
            "first_source": first["timer"]["source"], "first_batch_steps": first["steps"],
            "key_to_first_sample_ms": cadence.first_done - down}


def frame_window(frames, cadence, key_end, credit=None):
    """Intersect page callbacks with the wait for the next unsampled movement."""
    a = cadence.by_head[cadence.first]["timer"]
    b = cadence.by_head[cadence.first + 1]["timer"]
    synchronous = a["source"] == "key"
    # Older captures lack a key sample. In that case a full interval after
    # event bubbling is a conservative upper bound on the first due time.
    start = credit["at_ms"] if credit else (a["atUnixMs"] if synchronous else key_end)
    target = b if synchronous else a
    stop = target["atUnixMs"]
    due = start + (credit["remaining_ms"] if credit else 1000 / 60)
    require(frames and frames[0][0] <= start <= stop <= frames[-1][-1], "incomplete frame coverage")
    previous = -math.inf
    occupied = drawing = late_occupied = late_drawing = 0
    opportunities = []
    matches = 0

    def overlap(lo, hi, since):
        return max(0, min(stop, hi) - max(since, lo))

    for enter, draw_start, draw_end, leave, end in frames:
        require(previous <= enter <= draw_start <= draw_end <= leave <= end, "unordered frame timeline")
        previous = end
        if end < start or enter > stop:
            continue
        occupied += overlap(enter, end, start)
        drawing += overlap(draw_start, draw_end, start)
        late_occupied += overlap(enter, end, due)
        late_drawing += overlap(draw_start, draw_end, due)
        for label, at, limit in (("frame-entry", enter, draw_start), ("frame-exit", leave, end)):
            if target["source"] == label and at <= stop <= limit:
                matches += 1
            if due + .2 <= at < stop - .2:
                opportunities.append({"source": label, "before_timer_ms": stop - at})
    if target["source"] in ("frame-entry", "frame-exit"):
        require(matches == 1, "unmatched frame timer")
    return {"synchronous": synchronous, "step": 2 if synchronous else 1,
            "wait_ms": stop - start, "callback_ms": occupied, "draw_ms": drawing,
            "overdue_ms": max(0, stop - due), "overdue_callback_ms": late_occupied,
            "overdue_draw_ms": late_drawing, "earlier_boundaries": opportunities}


def sustained_frame_slots(frames, cadence, last):
    """Lower bound on earlier sampling opportunities after the second moving batch."""
    second = cadence.by_head[cadence.first + 1]
    require(frames and frames[0][0] <= second["timer"]["atUnixMs"] and last in cadence.by_head
            and frames[-1][-1] >= cadence.by_head[last]["timer"]["atUnixMs"],
            "missing half-metre frame coverage")
    previous_end = -math.inf
    for enter, draw_start, draw_end, leave, end in frames:
        require(previous_end <= enter <= draw_start <= draw_end <= leave <= end, "unordered frame timeline")
        previous_end = end
    slots = []
    previous = second
    for batch in cadence.batches:
        if batch["first"] <= second["last"] or batch["first"] > last:
            continue
        start = previous["timer"]["atUnixMs"]
        stop = batch["timer"]["atUnixMs"]
        # The unknown fractional remainder can only make the next step due sooner.
        due = start + 1000 / 60
        require(stop >= start, "regressing batch clock")
        require(batch["call_index"] == previous["call_index"] + 1, "intervening send in movement interval")
        row = {"seq": batch["first"], "interval_ms": stop - start}
        for enter, _, _, leave, _ in frames:
            if enter >= stop:
                break
            for source, at in (("entry", enter), ("exit", leave)):
                if due + .2 <= at < stop - .2:
                    row.update(source=source, earlier_ms=stop - at)
                    break
            if "source" in row:
                break
        slots.append(row)
        previous = batch
    return slots


class MovementCadence:
    """Match pre-cut samples to numbered movement callbacks, including partial batches."""

    def __init__(self, steps, calls, first, until):
        by_seq = {int(s["seq"]): s for s in steps}
        self.first = first
        self.batches = []
        self.by_head = {}
        self.send_calls = calls
        self.groups = {}
        heads = [int(c["applied"]) + c["pending"] for c in calls]
        require(heads == sorted(heads), "predicted head regressed")
        index = bisect_left(heads, first)
        require(0 < index < len(heads) and heads[index - 1] == first - 1, "missing movement start")
        previous = None
        for i in range(index, len(heads)):
            begin, end = heads[i - 1] + 1, heads[i]
            if calls[i - 1]["doneUnixMs"] > until:
                break
            if end < begin:
                continue
            require(end - begin < 6 and all(n in by_seq for n in range(begin, end + 1)),
                    "missing or excessive movement steps")
            batch = [by_seq[n] for n in range(begin, end + 1)]
            if batch[0]["doneUnixMs"] > until:
                break
            require(all(s["forward"] > 0 and not s["right"] for s in batch), "interrupted pre-cut movement")
            stamps = [calls[i - 1]["doneUnixMs"]]
            for step in batch:
                stamps.extend([step["atUnixMs"], step["doneUnixMs"]])
            stamps.append(calls[i]["atUnixMs"])
            require(stamps == sorted(stamps), "unordered movement callback")
            done = batch[-1]["doneUnixMs"]
            row = dict(first=begin, last=end, steps=len(batch), done_ms=done,
                       previous_applied=int(calls[i-1]["applied"]),
                       interval_ms=None if previous is None else done - previous)
            if "timer" in calls[i]:
                row["call_index"] = i
                row["timer"] = calls[i]["timer"]
                require(row["timer"]["atUnixMs"] <= batch[0]["atUnixMs"], "timer after movement")
            if "pace" in calls[i]:
                row["pace"] = calls[i]["pace"]
            if begin == first:
                self.first_done = batch[0]["doneUnixMs"]
            self.batches.append(row)
            for n in range(begin, end + 1):
                self.by_head[n] = row
            previous = done

    def measure_feedback(self, steps, acks, fifo, applied, clock):
        """Compare a locally available queue hint with real occupancy at callback entry."""
        starts = {int(s["seq"]): s for s in steps}
        accepted = sorted((a for a in acks if a["accepted"]), key=lambda a: a["window"]["ordinal"])
        order = [a["window"]["ordinal"] for a in accepted]
        admissions, applications = list(fifo.values()), list(applied.values())
        for batch in self.batches:
            step = starts[batch["first"]]
            index = bisect_left(order, step["window"]["ordinal"]) - 1
            at = step["atUnixMs"]
            early, late = (at + offset for offset in clock)
            # Bound occupancy even if an entire admission and application
            # occurred inside the clock bracket.
            batch["queued"] = [max(0, bisect_right(admissions, early) - bisect_right(applications, late)),
                               bisect_right(admissions, late) - bisect_right(applications, early)]
            if index < 0:
                continue
            ack = accepted[index]
            seq = int(ack["seq"])
            require(seq == int(step["window"]["applied"]) and ack["doneUnixMs"] <= at,
                    "inconsistent feedback at movement entry")
            cursor = ack.get("admittedThrough")
            if cursor is not None and seq <= int(cursor) <= int(ack["headSeq"]):
                batch["hint"] = int(cursor) - seq
            batch["fresh"] = seq > batch["previous_applied"]
            batch["since_feedback_ms"] = at - ack["doneUnixMs"]

    def verify_deadline(self, policy, down):
        require(self.first + 1 in self.by_head and all("timer" in row for row in self.batches),
                "incomplete movement timer trace")
        first = self.by_head[self.first]
        second = self.by_head[self.first + 1]
        for batch in self.batches[1 if second is first else 2:]:
            require(batch["timer"]["source"] == "interval" and not batch["timer"]["armed"],
                    "stale deadline callback")
        a, b = first["timer"], second["timer"]
        immediate = a["source"] == "key"
        armed = immediate and policy == "deadline"
        frame_sources = ("frame-entry", "frame-exit")
        first_frame = policy == "partial" and a["source"] in frame_sources
        require(a["atUnixMs"] >= down and (a["source"] in ("key", "interval") or first_frame)
                and a["armed"] is armed and (not immediate or first["steps"] == 1),
                "invalid deadline start")
        elapsed = b["atUnixMs"] - a["atUnixMs"]
        frame = ((policy in ("frame", "partial") and immediate and b["source"] in frame_sources)
                 or (first_frame and first is second))
        require(not b["armed"] and (b["source"] == "interval" or frame or (armed and b["source"] == "deadline")),
                "unexpected deadline callback")
        if immediate:
            require(elapsed + .2 >= second["steps"] * 1000 / 60, "duplicate interval after start")
        return {"immediate": immediate, "armed": armed, "second_source": b["source"],
                "key_to_second_timer_ms": b["atUnixMs"] - down, "between_timers_ms": elapsed}

    def verify_pacing(self):
        for index, batch in enumerate(self.batches):
            sample = batch.get("pace", {})
            require(sample.get("continuing") is (index > 0) and "fresh" in batch
                    and sample.get("fresh") is batch["fresh"]
                    and sample.get("depth") == batch.get("hint", 0), "inconsistent pacing feedback")
            due = sample.get("due")
            require(type(due) is int and 1 <= due <= 6, "invalid pacing interval count")
            trim = index > 0 and batch["fresh"] and batch.get("hint", 0) >= 4 and due >= 2
            require(sample.get("trim") is trim and batch["steps"] == due - int(trim),
                    "incorrect number of paced steps")

    def phases(self, head, early, late):
        if head < self.first:
            return ["waiting"]
        require(head in self.by_head, "unobserved movement head")
        batch = self.by_head[head]
        if batch["first"] == self.first:
            return ["departure"]
        if head != batch["last"]:
            return ["partial"]
        prefix = "single" if batch["steps"] == 1 else "multi"
        boundary = batch["done_ms"] + 1000 / 60
        phases = []
        if early < boundary:
            phases.append(prefix + "_early")
        if late >= boundary:
            phases.append(prefix + "_late")
        return phases

    def observe(self, heads, errors, times, lo, early, late, tail, applied):
        # A candidate can be current only from its completion up to the
        # next distinct timestamp. Preserve all heads tied at completion.
        options = []
        for i, (head, error) in enumerate(zip(heads, errors), lo):
            after = bisect_right(times, times[i])
            stop = min(late, times[after]) if after < len(times) else late
            # Exclude every neutral input and the entire current batch.
            previous = self.by_head[head]["first"] - 1 if head >= self.first else self.first - 1
            floor = max(self.first - 1, applied)
            older = max(0, previous - floor)
            queued = max(0, min(previous, tail) - floor)
            for phase in self.phases(head, max(early, times[i]), stop):
                options.append((phase, (True, error > .10, head <= tail, head <= applied,
                                        error > .10 and older >= 5, error > .10 and queued > 0,
                                        error > .10 and older > queued)))
        metrics = ("samples", "over_10_cm", "admitted", "applied", "over_with_five_older",
                   "over_with_older_queued", "over_with_older_outside")
        for phase in sorted({"all", *(name for name, _ in options)}):
            counts = self.groups.setdefault(phase, {})
            for j, key in enumerate(metrics):
                flags = [(phase == "all" or phase == name) and values[j] for name, values in options]
                bounds = counts.setdefault(key, [0, 0])
                bounds[0] += all(flags)
                bounds[1] += any(flags)


def service_window(slots, first, last, fifo, possible, certain, *, offers=None, transit_ms=None):
    """Replay the same ordered service slots with optimistic gateway coverage."""
    # Complete prefix receipt requires every earlier command. Duplicate
    # endpoints can leave the actual packet range uncertain.
    # A faster replay can pass the half metre before the measured window
    # ends. Include later offers so that its foot keeps moving.
    cap = max(last, max(offers, default=last)) if offers is not None else last
    early, late = [], []
    for n in range(first, cap + 1):
        require(n in fifo and n in possible and possible[n] <= fifo[n], "missing gateway prefix")
        early.append(max(early[-1] if early else -math.inf, possible[n]))
        late.append(max(late[-1] if late else -math.inf, min(fifo[n], certain.get(n, math.inf))))
        require(early[-1] <= late[-1], "reversed gateway prefix")
    rows = []
    # Keep every preceding command in its recorded slot. Never spend a
    # slot twice, even if both empty slots see the same single packet.
    heads = {"cutoff": first - 1, "substep": first - 1}
    # Shift gateway availability only. The first possible native offer
    # remains a hard lower bound, even for the zero-transit diagnostic.
    shifted = {}
    if offers is not None:
        for delta in (5, 10, 15, 20, math.inf):
            times = []
            for n in range(first, cap + 1):
                require(n in offers and offers[n] <= possible[n], "gateway precedes native offer")
                times.append(max(times[-1] if times else -math.inf, offers[n], possible[n] - delta))
            shifted["instant" if math.isinf(delta) else f"earlier_{delta}_ms"] = times
        if transit_ms is not None:
            require(transit_ms >= 0, "negative transit reference")
            # Give each command the low end of the configured delay range,
            # preserving any even earlier arrival allowed by the clock bounds.
            times = []
            for n in range(first, cap + 1):
                arrival = min(possible[n], offers[n] + transit_ms)
                times.append(max(times[-1] if times else -math.inf, arrival))
            shifted["low_delay"] = times
        heads.update(dict.fromkeys(shifted, first - 1))
    advanced = {name: [] for name in heads}
    for tick, index, lo, hi, at, before, after, tail in slots:
        if before < first - 1 or before >= last:
            continue
        require(lo is not None and lo <= hi <= at, "missing input cutoff bracket")
        admitted = min(cap, tail)
        lower = max(admitted, first - 1 + bisect_left(late, lo))
        upper = first - 1 + bisect_right(early, hi)
        by_step = first - 1 + bisect_right(early, at)
        require(lower <= upper <= by_step, "inconsistent admitted prefix")
        coverage = {"cutoff": upper, "substep": by_step}
        coverage.update({key: first - 1 + bisect_right(times, hi) for key, times in shifted.items()})
        for name, available in coverage.items():
            if heads[name] < available:
                heads[name] += 1
                if after < heads[name] <= last:
                    advanced[name].append(heads[name])
            require(heads[name] >= after, "gateway replay fell behind service")
        rows.append({"tick": tick, "slot": index, "cutoff_ms": [lo, hi], "at_ms": at,
                     "before": before, "after": after, "admitted": admitted,
                     "gateway_prefix": [lower, upper], "by_step": by_step, "replay": heads.copy()})
    require(rows and rows[-1]["after"] == last, "incomplete service window")
    return {"first": first, "last": last, "slots": rows, "advanced": advanced, "low_delay_ms": transit_ms}


def service_distances(window, start, end, clock, steps, callbacks, regional):
    """Reuse recorded feet on a shared slot timeline, holding browser inputs fixed."""
    first = window["first"]
    prior = [row for row in regional if row[2] < first]
    feet = {n: foot for _, foot, n in regional}
    report = {}
    for name in ("recorded", *window["advanced"]):
        timeline = prior.copy()
        head = first - 1
        for slot in window["slots"]:
            n = slot["after"] if name == "recorded" else slot["replay"][name]
            if n == head:
                continue
            require(n == head + 1 and n in feet, "missing replay foot")
            timeline.append((slot["at_ms"], feet[n], n))
            head = n
        require(head >= window["last"], "incomplete service replay")
        result = held_interval(start, end, clock, steps, callbacks, timeline)
        report[name] = {key: result[key] for key in ("sample_count", "p95_m", "samples_above_10_cm")}
        report[name]["half_ms"] = timeline[len(prior) + window["last"] - first][0] - start
    return report


def deferred_feedback(moved, refreshed, prepared, callbacks, decisions, clock):
    """Project earlier applications onto the captured publication and receiver clocks."""
    publications = sorted((at, tick) for tick, at in prepared.items())
    times = [at for at, _ in publications]
    require(publications and all(a[1] < b[1] for a, b in zip(publications, publications[1:])),
            "unordered state preparation")
    revisions = sorted((at, rev) for rev, (at, _) in decisions.items())
    def revision(at):
        return next((rev for stamp, rev in reversed(revisions) if stamp <= at), 0)

    # Keep only observed pose callbacks. Receipt of a different fragment
    # from the same state does not establish receipt of the walker's pose.
    poses = []
    for ack in callbacks:
        packet = ack.get("packet")
        require(packet and packet["session"] == ack["session"], "missing deferred pose source")
        tick, stamp = int(packet["tick"]), int(packet["preparedUs"]) / 1000
        require(prepared.get(tick) == stamp and stamp <= packet["receivedUnixMs"] + clock[1]
                and packet["receivedUnixMs"] <= ack["atUnixMs"] <= ack["doneUnixMs"],
                "unmatched deferred pose source")
        window = ack["window"]
        require(not poses or poses[-1][1]["window"]["ordinal"] < window["ordinal"],
                "unordered pose callbacks")
        require(0 <= window["pending"] <= 48 and int(ack["headSeq"]) - int(window["applied"]) == window["pending"],
                "inconsistent deferred pose window")
        poses.append((stamp, ack))

    def received(ack, n, when):
        done = ack["doneUnixMs"]
        head = int(ack["headSeq"])
        require(head >= n, "deferred acknowledgement beyond predicted head")
        return {"tick": int(ack["packet"]["tick"]), "ordinal": ack["window"]["ordinal"],
                "applied": int(ack["window"]["applied"]), "pending": ack["window"]["pending"],
                "draining": ack["window"]["draining"], "revision": int(ack["revision"]),
                "age_ms": [done + offset - when for offset in clock]}

    rows = []
    for n, when, original in moved:
        i, j = bisect_left(times, when), bisect_left(times, original)
        require(when <= original and j < len(times), "uncovered deferred command")
        stamp, tick = publications[i]
        row = {"seq": n, "refreshed": n in refreshed, "application_gain_ms": original - when,
               "first_tick": tick, "original_first_tick": publications[j][1],
               "wait_to_prepare_ms": stamp - when, "revision": revision(when),
               "original_revision": revision(original), "prepare_revision": revision(stamp)}
        observed = next((ack for _, ack in poses if ack["accepted"] and int(ack["seq"]) >= n), None)
        candidate = next((ack for at, ack in poses if at >= when), None)
        if observed:
            require(int(observed["packet"]["preparedUs"]) / 1000 >= original, "pose before recorded step")
            row["observed"] = received(observed, n, original)
        if candidate:
            row["candidate"] = received(candidate, n, when)
            row["pending_if_covered"] = int(candidate["headSeq"]) - max(n, int(candidate["window"]["applied"]))
            if observed:
                row["callback_gain_ms"] = observed["doneUnixMs"] - candidate["doneUnixMs"]
        rows.append(row)
    require(set(refreshed) <= {r["seq"] for r in rows}, "unmatched refreshed sequence")
    return rows


def deferred_window(feedback, steps, callbacks, calls):
    """Hold input fixed only up to the first different drain decision."""
    advances = {}
    for row in feedback:
        candidate = row.get("candidate")
        if candidate and candidate["applied"] < row["seq"]:
            ordinal = candidate["ordinal"]
            advances[ordinal] = max(advances.get(ordinal, 0), row["seq"])
    events = sorted(steps + callbacks, key=lambda e: e["window"]["ordinal"])
    projected = 0
    draining = False
    changes = []
    divergence = None
    for event in events:
        window = event["window"]
        ordinal = window["ordinal"]
        actual = int(window["applied"])
        projected = max(projected, actual, advances.get(ordinal, 0))
        pending = window["pending"] - (projected - actual)
        require(0 <= pending <= 48, "deferred window outside history")
        if "headSeq" in event:
            if pending <= window["resumeAt"]:
                draining = False
            if projected > actual:
                changes.append({"ordinal": ordinal, "at_ms": event["doneUnixMs"],
                                "applied": actual, "projected": projected,
                                "pending": window["pending"], "projected_pending": pending})
        elif pending == 48:
            draining = True
        if draining != window["draining"]:
            divergence = {"ordinal": ordinal, "at_ms": event["doneUnixMs"],
                          "seq": int(event.get("headSeq", event["seq"])), "pending": window["pending"],
                          "projected_pending": pending, "recorded_draining": window["draining"]}
            break

    # A different cumulative acknowledgement can change the packet prefix
    # before the drain condition changes. A call tied with an ACK is ambiguous.
    first_prefix = None
    for change in changes:
        for call in calls:
            if call["atUnixMs"] < change["at_ms"]:
                continue
            if divergence and call["atUnixMs"] >= divergence["at_ms"]:
                break
            applied = int(call["applied"])
            if applied >= change["projected"]:
                break
            if applied == change["applied"] and call["pending"]:
                first_prefix = {"cycle": call["cycle"], "at_ms": call["atUnixMs"],
                                "tied": call["atUnixMs"] == change["at_ms"],
                                "first": applied + 1, "projected_first": change["projected"] + 1,
                                "pending": call["pending"]}
                break
        if first_prefix:
            break
    return {"changes": changes, "first_prefix": first_prefix, "first_drain_difference": divergence}


def spaced_service(slots, first, last, fifo, possible, certain, regional, decisions, intervals,
                   clock, steps, callbacks, prepared):
    """Keep the first opportunity and place the second halfway to the next tick."""
    end = max(stop for _, stop in intervals.values())
    require(len(slots) >= 4 and len(slots) % 2 == 0 and slots[-2][4] >= end,
            "incomplete spacing coverage")
    # Use the observed admission tail for the first slot. For a hypothetical
    # second drain only take a contiguous prefix available at the midpoint.
    # A deferred slot stays in its own tick. Fixed delays avoid consulting
    # the next tick to choose a wake time. Cancel at the next first slot.
    deferred = {f"{bound}_idle_{ms}": ms for ms in (8, 12, 16, 20, 24, 28)
                for bound in ("certain", "possible")}
    modes = ("recorded", "spaced", "certain_refresh", "possible_refresh",
             "certain_prepare", "possible_prepare", *deferred)
    heads = dict.fromkeys(modes, first - 1)
    prior = [row for row in regional if row[2] < first]
    feet = {n: foot for _, foot, n in regional}
    original = {n: at for at, _, n in regional}
    paths = {name: prior.copy() for name in modes}
    changed_panel = {name: [] for name in modes}
    transitions = sorted(t for t, _ in decisions.values())
    refreshed = {name: [] for name in modes}
    after_prepare = {name: [] for name in modes}
    unobserved = {name: [] for name in modes}
    for i in range(0, len(slots) - 2, 2):
        a, b, following = slots[i:i + 3]
        require(a[0] == b[0] == following[0] - 1 and (a[1], b[1], following[1]) == (1, 2, 1)
                and a[4] <= b[4] < following[4] and a[7] == b[7], "invalid spacing tick")
        if a[4] >= end:
            break
        midpoint = a[4] + (following[4] - a[4]) / 2
        publication = prepared.get(a[0])
        require(publication is None or publication >= b[4], "state prepared before second slot")
        for slot in (a, b):
            _, index, _, _, at, before, after, tail = slot
            if before < first - 1:
                continue
            for name in modes:
                n = heads[name] + 1
                when = at
                if index == 2 and name.endswith("_prepare"):
                    if n > tail:
                        # An optimistic deadline. A real drain would also
                        # need time to validate and execute the command.
                        if publication is None or publication >= following[4]:
                            continue
                        when = publication
                elif index == 2 and name in deferred:
                    if n > tail:
                        when = max(at, a[4] + deferred[name])
                        if when >= following[4]:
                            continue
                elif index == 2 and name != "recorded":
                    when = midpoint
                if when >= end:
                    continue
                available = n <= tail
                if n > tail and n in fifo and index == 2 and name.startswith(("certain_", "possible_")):
                    require(n in possible and possible[n] <= fifo[n], "missing midpoint receipt")
                    early, late = possible[n], min(fifo[n], certain.get(n, math.inf))
                    require(early <= late, "reversed midpoint receipt")
                    available = early <= when if name.startswith("possible_") else late < when
                    if available:
                        refreshed[name].append(n)
                        if publication is None:
                            unobserved[name].append(n)
                        elif when > publication:
                            after_prepare[name].append(n)
                if available:
                    require(n in feet and (not paths[name] or paths[name][-1][0] <= when),
                            "missing or unordered spacing foot")
                    paths[name].append((when, feet[n], n))
                    heads[name] = n
                    if bisect_right(transitions, when) != bisect_right(transitions, original[n]):
                        changed_panel[name].append(n)
                if name == "recorded":
                    require(heads[name] == after, "spacing baseline differs from service")

    report = {}
    start = intervals["half"][0]
    for name, path in paths.items():
        require(heads[name] >= last, "spacing replay missed half metre")
        row = {"first_ms": path[len(prior)][0] - start,
               "half_ms": path[len(prior) + last - first][0] - start,
               "refresh_sequences": refreshed[name], "revision_changes": changed_panel[name],
               "after_prepare": after_prepare[name], "missing_prepare": unobserved[name],
               "last_sequence": heads[name]}
        if name in deferred or name.endswith("_prepare"):
            require(all(t <= paths["recorded"][i][0] for i, (t, _, _) in
                        enumerate(path[:len(paths["recorded"])]) if i >= len(prior))
                    and len(path) >= len(paths["recorded"]), "deferred service delayed a command")
        for label, (begin, stop) in intervals.items():
            result = held_interval(begin, stop, clock, steps, callbacks, path)
            row[label] = {key: result[key] for key in ("sample_count", "p95_m", "samples_above_10_cm")}
        if name in ("certain_idle_20", "possible_idle_20") and callbacks:
            moved = [(n, t, original[n]) for t, _, n in path[len(prior):] if t < original[n] or n in refreshed[name]]
            row["feedback"] = deferred_feedback(moved, refreshed[name], prepared, callbacks, decisions, clock)
        report[name] = row
    return report


def phase_path(batches, ranges, positions, stop, delta, mode):
    """Shift the paired schedule after a fixed anchor. Keep packet order and service debt."""
    require(batches and 0 <= delta < 1000 / 30 and mode in ("recorded", "early", "late"),
            "invalid tick phase")
    first = batches[0]
    head = min(first["head"] + 2, first["admitted"])
    tail, cursor = first["admitted"], first["receipts"]
    path = [(positions[head][0], positions[head][1], head)]
    changes = []
    for batch in batches[1:]:
        lo, hi = batch["cutoff_ms"]
        if lo + delta >= stop:
            break
        if mode == "recorded":
            require(delta == 0 and batch["head"] == head, "recorded service head differs")
            tail = batch["admitted"]
        else:
            # The actual batch proves availability at all non-negative
            # shifts. Beyond it use the gateway as an optimistic channel.
            while cursor < len(ranges):
                at, low, high, last = ranges[cursor]
                ready = at <= hi + delta if mode == "early" else at < lo + delta
                if cursor >= batch["receipts"] and not ready:
                    break
                start = low if mode == "early" else high
                if start <= tail + 1 and last <= head + 48:
                    tail = max(tail, last)
                cursor += 1
        old = batch["head"]
        for label in ("first_ms", "second_ms"):
            # A movement stamp slightly precedes the service trace. Reuse
            # that timestamp, or the slot completion for an empty slot.
            when = batch[label]
            if old < batch["admitted"]:
                old += 1
                when = positions[old][0]
            if when + delta >= stop:
                return path, changes
            if head < tail:
                head += 1
                require(head in positions and path[-1][0] <= when + delta, "missing or unordered phase foot")
                path.append((when + delta, positions[head][1], head))
        if (head, tail) != (old, batch["admitted"]):
            changes.append((batch["tick"], old, head, batch["admitted"], tail))
    return path, changes


def phase_sweep(batches, ranges, regional, intervals, clock, steps, callbacks, decisions, first, contact, normal):
    """Hold the observed page timeline fixed over a full 30 Hz phase sweep."""
    start, stop = intervals["before_cut"]
    anchor = bisect_right(batches, start - 250, key=lambda b: b["second_ms"]) - 1
    require(anchor >= 0, "missing phase warmup")
    batches = batches[anchor:]
    positions = {n: (at, foot) for at, foot, n in regional}
    transitions = sorted(t for t, _ in decisions.values())
    received = {int(a["packet"]["tick"]) for a in callbacks if a["accepted"] and a.get("packet")}
    prepared = {b["tick"]: b["prepared_ms"] for b in batches if b.get("prepared_ms") is not None}
    origin = positions[first - 1][1]

    def measure(delta, mode):
        path, changes = phase_path(batches, ranges, positions, stop, delta, mode)
        if mode == "recorded":
            require(path == [(at, foot, n) for at, foot, n in regional if n >= path[0][2] and at < stop],
                    "phase baseline differs from recorded movement")
        times = {n: at for at, _, n in path}
        require(first in times, "phase replay missed departure")
        last = path[-1][1]
        changed = [tick for tick, *_ in changes if tick in prepared and prepared[tick] + delta < stop]
        row = {
            "offset_ms": delta, "first_ms": times[first] - start,
            "contact_ms": times[contact] - start if contact in times else None,
            "travel_at_cut_m": (origin[0] - last[0]) * normal[0] + (origin[2] - last[2]) * normal[1],
            "changed_states": len(changed), "changed_received_states": len(received.intersection(changed)),
            "first_change": changes[0] if changes else None,
            "past_cut": sum(at < stop <= at + delta for at in prepared.values()),
            "revision_changes": [n for at, _, n in path if bisect_right(transitions, at)
                                 != bisect_right(transitions, positions[n][0])],
        }
        for label in ("half", "before_cut"):
            result = held_interval(*intervals[label], clock, steps, callbacks, path)
            row[label] = {key: result[key] for key in ("sample_count", "p95_m", "samples_above_10_cm")}
        return row

    return {"recorded": measure(0, "recorded"),
            **{mode: [measure(i * 1000 / 480, mode) for i in range(16)] for mode in ("early", "late")}}


def credit_schedule(anchor, packets, stop, *, fixture=None):
    """Spend elapsed 60 Hz simulation time, banking at most two steps while idle."""
    origin = round(anchor["second_ms"] * 1000)
    head = min(anchor["head"] + 2, anchor["admitted"])
    tail = anchor["admitted"]
    require(0 <= tail - head <= 48 and anchor["second_ms"] < stop, "invalid credit anchor")
    # One unit is 1/60 of a microsecond. Do not accumulate rounded step periods.
    step = 1_000_000
    end = (round(stop * 1000) - origin) * 60
    if fixture is not None:
        fixture.update(origin_us=origin, end=end, head=head, tail=tail, packets=[], deadlines=[])
    now = credit = 0
    movements = []
    admissions = []
    rejected = Counter()

    def stamp():
        return (origin + now / 60) / 1000

    def advance(until):
        nonlocal now, credit, head
        while head < tail:
            wait = max(0, step - credit)
            if now + wait > until or now + wait >= end:
                break
            now += wait
            credit += wait - step
            head += 1
            movements.append((stamp(), head))
            if fixture is not None:
                fixture["deadlines"].append(now)
        credit = min(2 * step, credit + until - now)
        now = until

    previous = -math.inf
    for at, first, last in packets:
        require(at >= previous and 1 <= first <= last < first + 24, "invalid credit packet")
        previous = at
        when = max(0, (round(at * 1000) - origin) * 60)
        if when >= end:
            break
        # A queued step due at this instant runs before checking capacity.
        advance(when)
        if fixture is not None:
            fixture["packets"].append([when, first, last, tail - head])
        if last <= tail:
            continue
        if first > tail + 1:
            rejected["gap"] += 1
        elif last > head + 48:
            rejected["capacity"] += 1
        else:
            tail = last
            admissions.append((stamp(), tail))
            advance(when)
    advance(end)
    return movements, admissions, dict(rejected)


def credit_replay(batches, ranges, fifo, regional, intervals, clock, steps, callbacks, decisions,
                  prepared, first, contact, crossing, normal, split_ticks):
    """Compare gateway and regional availability on fixed browser and publication clocks."""
    start, cut = intervals["before_cut"]
    restored, stop = intervals["recovery"]
    i = bisect_right(batches, start - 250, key=lambda b: b["second_ms"]) - 1
    require(i >= 0 and max(fifo.values()) >= stop, "incomplete credit window")
    anchor = batches[i]
    head = min(anchor["head"] + 2, anchor["admitted"])
    positions = {n: (at, foot) for at, foot, n in regional}
    require(head < first <= contact <= crossing and head in positions, "invalid credit movement range")
    revisions = sorted((t, rev, opened) for rev, (t, opened) in decisions.items())
    transitions = [t for t, _, _ in revisions]
    publications = sorted((at, tick) for tick, at in prepared.items() if anchor["second_ms"] <= at < stop)
    observed = {int(a["packet"]["tick"]): a for a in callbacks if a["accepted"] and a.get("packet")}
    opening_ack = min((a["doneUnixMs"] for a in callbacks
                       if a["accepted"] and a.get("revision") == "3" and a.get("open")), default=None)
    original_applied = [at for at, _, n in regional if n > head]
    original_admitted = [at for n, at in fifo.items() if n > anchor["admitted"]]
    original = {}
    for at, tick in publications:
        original[tick] = [head + bisect_right(original_applied, at),
                          anchor["admitted"] + bisect_right(original_admitted, at)]
        if tick in observed:
            ack = observed[tick]
            require(int(ack["packet"]["preparedUs"]) / 1000 == at and
                    [int(ack["seq"]), int(ack["admittedThrough"])] == original[tick],
                    "credit baseline differs from published pose")

    def measure(packets, *, feedback=False, fixture=None):
        moves, admissions, rejected = credit_schedule(anchor, packets, stop, fixture=fixture)
        require(all(n in positions for _, n in moves), "unobserved credit foot")
        times = {n: at for at, n in moves}
        path = [(positions[head][0], positions[head][1], head)] + [
            (at, positions[n][1], n) for at, n in moves]
        changed = []
        for at, tick in publications:
            applied = head + bisect_right(moves, at, key=lambda row: row[0])
            index = bisect_right(admissions, at, key=lambda row: row[0])
            tail = admissions[index - 1][1] if index else anchor["admitted"]
            if original[tick] != [applied, tail]:
                changed.append(dict(tick=tick, original=original[tick], projected=[applied, tail]))
        ticks = {row["tick"] for row in changed}
        revision_changes = [(n, at, positions[n][0]) for at, n in moves
                            if bisect_right(transitions, at) != bisect_right(transitions, positions[n][0])]
        row = {
            "rejected": rejected, "applied": len(moves), "revision_changes": revision_changes,
            "changed_states": len(ticks), "changed_received_states": len(ticks & observed.keys()),
            "changed_split_states": len(ticks & split_ticks),
            "first_changed_received": next((c for c in changed if c["tick"] in observed), None),
        }
        if feedback:
            row["pose_changes"] = changed
            if not revision_changes:
                # The contact oracle consumes only the projected schedule,
                # decisions and expected feet. Inputs come from the bound trace.
                row["initial_foot"] = positions[first - 1][1]
                row["movement"] = []
                for at, n in moves:
                    if n < first:
                        continue
                    j = bisect_right(transitions, at)
                    require(j > 0, "missing credit panel decision")
                    row["movement"].append([n, at, positions[n][1], *revisions[j - 1][1:]])
        # Recorded feet cease to be an oracle once a move sees another panel.
        valid_until = min((at for _, at, _ in revision_changes), default=math.inf)
        for label, n, base in (("first_ms", first, start), ("contact_ms", contact, start),
                               ("crossing_ms", crossing, restored)):
            row[label] = times[n] - base if n in times and times[n] < valid_until else None
        for label, (begin, finish) in intervals.items():
            if finish <= valid_until:
                metric = held_interval(begin, finish, clock, steps, callbacks, path, normal,
                                       opening_ack if label == "recovery" else None)
                row[label] = {k: v for k, v in metric.items() if k != "horizontal_bounds_m"}
        if cut <= valid_until:
            origin = positions[first - 1][1]
            last = next(foot for at, foot, _ in reversed(path) if at < cut)
            row["travel_at_cut_m"] = (origin[0] - last[0]) * normal[0] + (origin[2] - last[2]) * normal[1]
        return row

    # Replay recorded extensions as atomic packets, including overlapping repeats only once.
    queued = []
    for n, at in fifo.items():
        if n <= anchor["admitted"]:
            continue
        if queued and queued[-1][0] == at and n - queued[-1][1] < 24:
            queued[-1] = (at, queued[-1][1], n)
        else:
            queued.append((at, n, n))
    pending = ranges[anchor["receipts"]:]
    # Keep integer deadlines separate from the rounded browser clock.
    authority = []
    def gateway(delay, index):
        fixture = {"delay_ms": delay, "first_index": index}
        authority.append(fixture)
        return measure(((packet[0] + delay, packet[index], packet[3]) for packet in pending),
                       feedback=delay == 0, fixture=fixture)

    delay_ms = {}
    for delay in (1, 2, 4, 8, 12, 16):
        earliest = gateway(delay, 1)
        latest = gateway(delay, 2)
        delay_ms[str(delay)] = {"early": earliest, "late": latest}
    # Draw-time comparisons need the actual region, including both substeps
    # of each tick. The credit projection has a different application clock.
    return {"cut_ms": cut, "clock_ms": clock, "regional": measure(queued),
            "recorded_path": [(at, foot, n) for at, foot, n in regional if n >= first - 1],
            "gateway_early": gateway(0, 1), "gateway_late": gateway(0, 2), "delay_ms": delay_ms,
            "authority": authority}


def matching_step(foot, served, head, by_seq, fifo):
    for n in range(served + 1, head + 1):
        require(n in by_seq and n in fifo, "missing residual step")
        if POSE["horizontal"](foot, by_seq[n]) <= .10:
            return n
    return None


def residual_step(at, foot, served, head, by_seq, fifo, arrivals):
    """First later step within 10 cm of this browser foot, if one exists."""
    return residual_stage(at, matching_step(foot, served, head, by_seq, fifo), fifo, arrivals)


def residual_stage(at, n, fifo, arrivals):
    possible, certain = arrivals
    if n is None:
        return "no_matching_step"
    if fifo[n] <= at:
        return "admitted"
    require(n in possible and possible[n] <= fifo[n], "missing residual gateway arrival")
    if possible[n] > at:
        return "before_gateway"
    if certain.get(n, fifo[n]) <= at:
        return "at_gateway"
    return "uncertain_gateway"


def sample_inbox(at, needed, batches, ranges):
    """Compare the last closed batch to a continuation through the sample."""
    i = bisect_right(batches, at, key=lambda b: b["cutoff_ms"][0]) - 1
    require(i >= 0, "missing inbox baseline")
    batch = batches[i]
    sample = FIFO["inbox_prefix"](ranges, batch["receipts"], batch["head"], batch["admitted"], at, at)
    low, high = batch["gateway_prefix"]

    def stage(n):
        if n is None:
            return "no_matching_step"
        if at <= batch["cutoff_ms"][1]:
            return "overlap"
        if n <= batch["admitted"]:
            return "in_batch"
        if n <= low:
            return "by_cutoff"
        if n > sample[1]:
            return "missing"
        if n > high and n <= sample[0]:
            return "after_cutoff"
        return "uncertain"

    row = {**batch, "sample_ms": at, "sample_prefix": sample, "needed": needed,
           "stages": [stage(n) for n in needed]}
    for label, stamp in (("first", batch.get("first_ms")), ("second", batch.get("second_ms")),
                         ("preparation", batch.get("prepared_ms"))):
        if stamp is not None and min(stamp, at) > batch["cutoff_ms"][1]:
            until = min(stamp, at)
            row[f"prefix_by_{label}"] = FIFO["inbox_prefix"](
                ranges, batch["receipts"], batch["head"], batch["admitted"], until, until)
    if "prefix_by_first" in row and "prefix_by_second" in row:
        # Completion is already optimistic for making an input available.
        # Never reuse an earlier idle opportunity or spend one after the sample.
        reached = [batch["head"]] * 2
        for label in ("first", "second"):
            if batch[f"{label}_ms"] <= at:
                for k, tail in enumerate(row[f"prefix_by_{label}"]):
                    reached[k] += reached[k] < tail
        row["slot_replay"] = reached
    return row


def inbox_counts(samples):
    """Keep uncertainty in the page head tied to the command and its gateway prefix."""
    stages = ("in_batch", "by_cutoff", "after_cutoff", "missing", "uncertain", "overlap", "no_matching_step")
    counts = {key: [0, 0] for key in (*stages, "fits_pair", "fits_slots", "fits_before_preparation")}
    for row in samples:
        for label in stages:
            counts[label][0] += row["definite"] and all(stage == label for stage in row["stages"])
            counts[label][1] += label in row["stages"]
        # A poll straddling the sample cannot prove the batch has closed.
        # Missing timestamps cannot prove eligibility or rule it out.
        sample = [0, row["sample_prefix"][1]] if "overlap" in row["stages"] else row["sample_prefix"]
        slots = row.get("slot_replay", [0, sample[1]])
        prepared = row.get("prefix_by_preparation", [0, sample[1]])
        for label, prefix in (("fits_pair", sample), ("fits_slots", slots), ("fits_before_preparation", prepared)):
            lo, hi = (min(n, row["head"] + 2) for n in prefix)
            counts[label][0] += row["definite"] and all(n is not None and n <= lo for n in row["needed"])
            counts[label][1] += any(n is not None and n <= hi for n in row["needed"])
    return counts


def residual_delivery(n, head, at, cadence, offers, clock, arrivals, fifo, applied):
    """Trace the first command that would put the regional foot within 10 cm."""
    row = dict(head=head, needed=n)
    if n is None or n < cadence.first:
        return row
    require(n in offers and n in applied and n in arrivals[0], "incomplete residual delivery")
    batch = cadence.by_head[n]
    early, late = (offers[n] + offset for offset in clock)
    possible = arrivals[0][n]
    certain = min(arrivals[1].get(n, fifo[n]), fifo[n])
    require(early <= possible <= certain <= fifo[n] <= applied[n], "unordered residual delivery")
    # For each offset bound retain every send opportunity up to the sample.
    # An admission hint is only a counterfactual here. Keep the pending head fixed.
    if early > at:
        calls = [c for c in cadence.send_calls if c["atUnixMs"] + clock[0] <= at
                 and int(c["applied"]) < n <= int(c["applied"]) + c["pending"]]
        for label, offset in (("certain", clock[1]), ("possible", clock[0])):
            eligible = [c for c in calls if c["atUnixMs"] + offset <= at]
            window = dict(calls=len(eligible))
            if eligible:
                window["applied"] = max(int(c["applied"]) for c in eligible)
                window["fits"] = n <= window["applied"] + 24
                hints = [c["atUnixMs"] for c in eligible if c.get("admittedThrough") is not None
                         and max(n - 24, int(c["applied"])) <= int(c["admittedThrough"]) < n]
                if hints:
                    window["hint_offer_ms"] = min(hints) + offset - at
            row[label] = window
    row.update(batch_first=batch["first"], batch_last=batch["last"],
               same_batch=head <= batch["last"],
               offer_ms=[early - at, late - at],
               gateway_ms=[possible - at, certain - at],
               admission_ms=fifo[n] - at, applied_ms=applied[n] - at)
    return row


def delivery_counts(samples):
    """Count once per sample even when a step and acknowledgement tie."""
    def outside(p):
        return "certain" in p and p["certain"]["calls"] > 0 and not p["possible"]["fits"]

    tests = {
        "same_batch": lambda p: p.get("same_batch", False),
        "not_offered": lambda p: "certain" in p,
        "outside_prefix": outside,
        "hint_covers": lambda p: outside(p) and "hint_offer_ms" in p["certain"],
    }
    result = {}
    for name, test in tests.items():
        flags = [[test(path) for path in sample["paths"]] for sample in samples]
        result[name] = [sum(s["definite"] and all(f) for s, f in zip(samples, flags)), sum(map(any, flags))]
    return result


def sampled_construction(bounds, samples):
    """Exclude spans where the cumulative constructed-frame count could not change."""
    lower, upper = bounds
    # Equal counts prove no change strictly between the two read intervals.
    flat = {}
    for start, end, count in samples:
        first, last = flat.get(count, (end, start))
        flat[count] = min(first, end), max(last, start)
    for first, last in flat.values():
        if first < lower < last:
            lower = last
        if first < upper < last:
            upper = first
    require(lower <= upper, "no possible packet construction")
    return [lower, upper]


def opening_stream(change, connection, decision, clock):
    """The stream read completing the door frame may contain several other messages."""
    if "streamRead" not in change:
        return None
    read = change["streamRead"]
    start, end = read["requestedUnixMs"], read["readUnixMs"]
    require(read["lane"] == "wt-stream" and read["connection"] == connection
            and start <= end <= change["atUnixMs"] and decision <= end + clock[1],
            "invalid door stream read")
    return dict(requested=start, completed=end, to_component_ms=change["atUnixMs"] - end)


def attachment_candidates(pending, future, budgets, history, payload):
    """Select by send order and size only. Resolve receipt after selection."""
    limits = {}
    for b in budgets:
        key = b["tick"], b["prepared_us"]
        require(key not in limits, "duplicate datagram budget")
        limits[key] = b["max"]
    eligible = {}
    for index, row in enumerate(pending+future, -len(pending)):
        key = row["tick"], row["prepared_us"]
        require(key in limits and 0 < row["bytes"] <= limits[key], "unmatched datagram limit")
        if row["bytes"]+payload > limits[key]:
            continue
        reads = [r for r in history if "tick" in r and (int(r["tick"]), int(r["preparedUs"])) == key
                 and r["bytes"] == row["bytes"]]
        require(not row["confirmed_read"] or len(reads) == 1, "ambiguous carrier receipt")
        eligible[index] = dict(index=index, offered=row["offered"], tick=row["tick"], size=row["bytes"],
                               limit=limits[key], send_us=row["send_us"],
                               read_ms=reads[0]["readUnixMs"] if row["confirmed_read"] else None)
    return dict(queued=next((v for i, v in eligible.items() if i < 0), None),
                next=next((v for i, v in eligible.items() if i >= 0), None),
                construction=eligible)


def independent_offer(offers, samples, admission, *, budgets=None, history=()):
    """Require a known idle construction counter across the admission boundary."""
    i = next(i for i, r in enumerate(offers) if r["before_us"] > admission)
    require(i > 0 and offers[i-1]["after_us"] < admission
            and offers[i-1]["packetized"] == offers[i]["packetized"], "unresolved admission counter")
    end = next(j for j in range(i+1, len(offers)) if offers[j]["available"] == offers[0]["available"])
    fit = pending_suffix(offers, offers[i-1], 1, allow_saturation=True)
    require(fit and 0 < 8192-offers[0]["available"] <= 128 and all(
        offers[j+1]["accepted_before"] == offers[j]["accepted_before"]+1 for j in range(i-1, end)),
        "unverified independent queue")
    accepted = [r for j, r in enumerate(offers[:i])
                if offers[j+1]["accepted_before"] > r["accepted_before"]]
    pending = accepted[-1-fit["pending_records"]:]
    sizes = [r["bytes"] for r in pending]
    require(len(pending) == fit["pending_records"]+1 and sum(sizes[:-1]) == fit["pending_payload_bytes"],
            "unverified pending suffix")
    payload = 64
    attachments = None if budgets is None else attachment_candidates(pending, offers[i:end], budgets, history, payload)
    replay = runpy.run_path(str(HERE / "walk_admission_buffer.py"))["independent"]
    return replay(offers[i:end+1], sizes, fit["record_cost_bytes"], 8192, payload, samples, admission,
                  attachments=attachments)


def opening_signals(trace, client, ack, first, decision, clock, history, queue, log, *, admission=None):
    """Distinguish a door update from the first accepted pose with that panel."""
    changes = [r for r in client["states"]["walker"] if r["revision"] == "3" and r["open"]
               and r["entity"] == client["entity"] and r["owner"] == client["owner"]
               and r["epoch"] == client["epoch"]]
    require(len(changes) == 1 and changes[0]["message"] == "componentChanged", "ambiguous door change")
    panels = [s for s in trace["states"] if s["source"] == "observe" and s["revision"] == "3"
              and s["available"] and s["open"] and s["ownerEpoch"] == ack["ownerEpoch"] == client["epoch"]
              and all(s[k] == ack[k] for k in ("realm", "generation", "actor", "session"))]
    require(len(panels) == 1 and panels[0]["previous"] == dict(
        revision="2", open=False, available=True, ownerEpoch=ack["ownerEpoch"]), "invalid opening transition")
    change, observed = changes[0]["atUnixMs"], panels[0]["atUnixMs"]
    require(decision[1] and decision[0] <= change + clock[1] and change <= observed <= ack["doneUnixMs"],
            "unordered opening signal")
    movement = min((a for a in trace["acks"] if a["accepted"] and int(a["seq"]) >= first
                    and all(a[k] == ack[k] for k in ("realm", "generation", "actor", "session"))),
                   key=lambda a: a["doneUnixMs"], default=None)
    require(movement and movement["doneUnixMs"] <= ack["doneUnixMs"], "missing movement pose")
    connection = ack["packet"]["read"]["connection"]
    stream = opening_stream(changes[0], connection, decision[0], clock)
    sampler = runpy.run_path(str(HERE / "check-door-datagram-clock.py"))
    timer = [(r["before_us"], r["after_us"], r["packetized"])
             for r in sampler["clock_samples"](log, ack["session"])]
    require(timer, "missing opening datagram timer")
    _, combined = sampler["observations"](queue[0], timer)

    def delivery(pose):
        packet = pose["packet"]
        read = packet["read"]
        tick, prepared = int(packet["tick"]), int(packet["preparedUs"])
        require(packet["session"] == ack["session"] and read["lane"] == "wt-datagram"
                and read["connection"] == connection and not packet.get("readError")
                and 0 <= read["index"] < len(history), "invalid opening read")
        fragment = history[read["index"]]
        gap = datagram_window(history, read, tick, prepared, fragment["pop_ms"], clock)
        quic = packetization(queue, fragment, clock)
        bracket = sampled_construction(quic["constructed_unix_us"], combined)
        return dict(pop=fragment["pop_ms"], constructed=[t/1000 for t in bracket],
                    requested=read["requestedUnixMs"], prior=gap, offer_only=quic)

    opened = delivery(ack)
    moving = opened if movement is ack else delivery(movement)
    offers = moving["offer_only"]["candidate_offers"]
    candidates = [queue[0][i-1] for i in offers]
    require(all(row["offered"] == i for i, row in zip(offers, candidates)), "wrong movement offer")
    fits = [pending_suffix(queue[0], row, 1, allow_saturation=True) for row in candidates]
    queue_state = dict(offers=offers, parts=moving["offer_only"]["candidate_parts"],
                       send_ms=[r["send_us"]/1000 for r in candidates],
                       pending=[fit["pending_records"] if fit else None for fit in fits])
    if admission is not None:
        queue_state["independent"] = independent_offer(
            queue[0], combined, round(admission*1000), budgets=sampler["budget_rows"](log, ack["session"]),
            history=history)
    return dict(decision=decision[0], stream=stream, component=change, panel=observed, movement=movement["doneUnixMs"],
                movement_revision=movement["revision"], **opened,
                moving_packet=dict(queue=queue_state, prepared=int(movement["packet"]["preparedUs"])/1000, pop=moving["pop"],
                                   constructed=moving["constructed"], requested=moving["requested"],
                                   read=movement["packet"]["read"]["readUnixMs"]))


def opening_deadline(bounds, restore, clock, ack, signals=None):
    """First excess miss if a perfect correction could start at any sample."""
    budget = len(bounds) - math.ceil(.95 * len(bounds))
    result = dict(allowed=budget)
    if signals is not None:
        result["signals"] = signals
        # A sample exactly at observation can precede or follow the callback.
        floor = []
        for n, (low, high) in enumerate(bounds):
            sample = restore + n*1000/60
            floor.append((low if sample < signals["panel"] + clock[0] else 0,
                          high if sample <= signals["panel"] + clock[1] else 0))
        result["perfect_after_panel_m"] = [POSE["stats"](list(values))["p95"] for values in zip(*floor)]
    packet = ack["packet"]
    for key, index in (("possible", 1), ("certain", 0)):
        misses = [i for i, row in enumerate(bounds) if row[index] > .10]
        if len(misses) <= budget:
            result[key] = None
            continue
        delay = misses[budget] * 1000 / 60
        at = restore + delay
        def relative(t):
            return [t + offset - at for offset in clock]
        result[key] = dict(after_restore_ms=delay, prepared_ms=int(packet["preparedUs"])/1000-at,
                           read_ms=relative(packet["read"]["readUnixMs"]),
                           completed_ms=relative(ack["doneUnixMs"]))
        if signals is not None:
            if moving := signals.get("moving_packet"):
                result[key]["moving_packet_ms"] = dict(
                    prepared=moving["prepared"]-at, pop=moving["pop"]-at,
                    constructed=[t-at for t in moving["constructed"]],
                    requested=relative(moving["requested"]), read=relative(moving["read"]),
                    completed=relative(signals["movement"]))
            if signals.get("stream") is not None:
                result[key].update(stream_requested_ms=relative(signals["stream"]["requested"]),
                                   stream_read_ms=relative(signals["stream"]["completed"]))
            result[key].update(decision_ms=signals["decision"]-at, pop_ms=signals["pop"]-at,
                               constructed_ms=[t-at for t in signals["constructed"]],
                               **{k+"_ms": relative(signals[k]) for k in ("component", "panel", "movement", "requested")})
    return result


def opening_admissions(deadline, acks, first, held, fifo, regional, restore, clock, profile):
    """Count only the resumed part of the frozen input window, including applied commands."""
    panel = deadline["signals"]["panel"]
    require(first <= held and all(n in fifo for n in range(first, held+1)), "incomplete held admissions")
    admissions = [fifo[n] for n in range(first, held+1)]
    require(admissions == sorted(admissions), "unordered held admissions")
    poses = [a for a in acks if a["accepted"]]
    require(all(a["doneUnixMs"] <= b["doneUnixMs"] for a, b in zip(poses, poses[1:])),
            "unordered admission evidence")
    prior = next((a for a in reversed(poses) if a["doneUnixMs"] < panel), None)
    require(prior and prior["window"]["draining"] and int(prior["headSeq"]) == held
            and prior["revision"] == "2" and not prior["open"], "missing held opening anchor")

    def covered(a):
        seq = int(a["seq"])
        tail = int(a.get("admittedThrough", seq))
        require(seq <= tail <= int(a["headSeq"]), "invalid admission evidence")
        n = min(held, tail)
        if n >= first:
            require(fifo[n] <= a["doneUnixMs"] + clock[1], "confirmation before admission")
        return max(0, n-first+1)

    evidence = [(a["doneUnixMs"], covered(a)) for a in poses]
    received = next((at for at, count in evidence if count), None)
    require(received is not None, "missing admission evidence")
    delay, jitter = profile["one_way_delay_ms"], profile["jitter_ms"]
    require(0 <= jitter <= delay, "invalid admission delay")
    delays = sorted({delay-jitter, delay, delay+jitter})
    report = dict(first=first, held=held, steps=len(admissions), pending_at_panel=prior["window"]["pending"],
                  confirmed_at_panel=covered(prior), first_confirmed_from_panel_ms=received-panel,
                  first_admission_from_panel_ms=[admissions[0]-panel-offset for offset in reversed(clock)],
                  admitted_at_panel=[bisect_left(admissions, panel+clock[0]),
                                     bisect_right(admissions, panel+clock[1])])
    times = [t for t, _, _ in regional]
    for key in ("possible", "certain"):
        edge = deadline[key]
        if edge is None:
            report[key] = None
            continue
        at = restore + edge["after_restore_ms"]
        i = bisect_right(times, at) - 1
        require(i >= 0, "missing regional foot at deadline")
        # A retrospective distance check. Never expose the target step to the client.
        _, foot, applied = regional[i]
        needed = next((n-first+1 for _, pos, n in regional[:i+1] if first-1 <= n <= held
                       and POSE["horizontal"](pos, foot) <= .10), None)
        def usable(counts):
            return [counts[0] if panel+clock[1] < at else 0, counts[1] if panel+clock[0] <= at else 0]
        confirmed = [max((n for t, n in evidence if t+clock[1] < at), default=0),
                     max((n for t, n in evidence if t+clock[0] <= at), default=0)]
        report[key] = dict(applied=applied, needed=needed, confirmed=confirmed, usable=usable(confirmed),
                           admitted=bisect_right(admissions, at), first_admission_ms=admissions[0]-at,
                           first_confirmation_ms=[received+offset-at for offset in clock],
                           notice={str(ms): usable([bisect_left(admissions, at-ms), bisect_right(admissions, at-ms)])
                                   for ms in delays})
    return report


def score_opening_path(path, base, regional, restore, clock, panel, released, admissions, baseline, delay,
                       reports=None, *, samples=None, joint=False):
    """Project a delivered cumulative admission tail until the browser exits drain."""
    times = [t for t, _, _ in regional]
    rows = []
    introduced = [0, 0]
    # The hypothetical joint notice is usable at its host receipt sample.
    # A recorded panel observation still has clock and callback uncertainty.
    if joint:
        require(len(admissions) == 1 and delay >= 0, "invalid joint notice")
    for i, original in enumerate(baseline):
        at = restore + i*1000/60
        confirmed = joint and at >= admissions[0][0]+delay
        if (not confirmed and at < panel+clock[0]) or at > released+clock[1]:
            rows.append(original)
            continue
        index = (0 if confirmed else -1) if joint else bisect_right(admissions, at-delay, key=lambda a: a[0])-1
        target = None
        if index >= 0:
            # The first queue event precedes the two substeps in that tick.
            first_at, first_head, _ = admissions[0]
            elapsed = round((at-first_at)*1000)
            target = min(admissions[index][2], first_head + 2 + elapsed*60//1000000)

        # A tied pose can be either side of the sample. Without a delivered
        # notice, estimate service from the last accepted pose's preparation.
        candidates = [target]
        if reports:
            left = bisect_left(reports, at-clock[1], key=lambda r: r[0])-1
            right = bisect_right(reports, at-clock[0], key=lambda r: r[0])-1
            candidates = []
            for j in range(left, right+1):
                if j < 0:
                    candidates.append(target)
                    continue
                _, prepared, applied, tail = reports[j]
                age = max(0, round(at*1000)-prepared)
                estimate = min(tail, applied + age*60//1000000)
                candidates.append(estimate if target is None else max(target, estimate))
        ref = bisect_right(times, at)-1
        require(ref >= 0, "missing opening reference")
        errors = []
        fallback = (not confirmed and at <= panel+clock[1]) or at >= released+clock[0] or None in candidates
        for n in set(candidates) - {None}:
            require(base <= n < base+len(path), "projected step outside opening path")
            errors.append(POSE["horizontal"](path[n-base], regional[ref][1]))
        introduced[0] += not fallback and original[1] <= .10 < min(errors)
        introduced[1] += bool(errors) and original[0] <= .10 < max(errors)
        if fallback:
            errors.extend(original)
        rows.append([min(errors), max(errors)])
    if samples is not None:
        samples.extend(rows)
    return dict(p95_m=[POSE["stats"](list(values))["p95"] for values in zip(*rows)],
                samples_above_10_cm=[sum(v > .10 for v in values) for values in zip(*rows)],
                introduced=introduced)


def opening_margin(restore, clock, panel, released, admission, baseline, reported, immediate):
    """Sweep receipt boundaries without assuming that earlier delivery always wins."""
    require(len(baseline) == len(reported) == len(immediate) > 0, "unequal opening histories")
    times = [restore + i*1000/60 for i in range(len(baseline))]
    floor = []
    for at, (low, high) in zip(times, baseline):
        outside = at < panel+clock[0] or at > released+clock[1]
        uncertain = at <= panel+clock[1] or at >= released+clock[0]
        floor.append([low if outside else 0, high if uncertain else 0])
    result = dict(perfect_window_m=[POSE["stats"](list(values))["p95"] for values in zip(*floor)],
                  before=[sum(v[0] > .10 and at < panel+clock[0] for at, v in zip(times, baseline)),
                          sum(v[1] > .10 and at <= panel+clock[1] for at, v in zip(times, baseline))],
                  after=[sum(v[0] > .10 and at > released+clock[1] for at, v in zip(times, baseline)),
                         sum(v[1] > .10 and at >= released+clock[0] for at, v in zip(times, baseline))])
    budget = len(times) - math.ceil(.95*len(times))
    for label, k in (("possible", 0), ("certain", 1)):
        misses = sum(r[k] > .10 for r in reported)
        # One notice changes no later receipt or input. Only the first
        # eligible sample changes with delay, so splice the two scored paths.
        status = dict(without_notice=misses <= budget, latest_ms=None)
        for i in reversed(range(len(times))):
            if times[i] < admission:
                break
            misses += int(immediate[i][k] > .10) - int(reported[i][k] > .10)
            if misses <= budget:
                status["latest_ms"] = times[i]-admission
                break
        result[label] = status
    return result


def score_restart(restart, regional, restore, clock, baseline, *, histories=None):
    """Pair each reserve with the unmodified foot at the same callback or pacing boundary."""
    rows = restart["rows"]
    stamps = [r["at"] for r in rows]
    first = restart["first"]
    require(stamps and stamps == sorted(stamps) and stamps[0] == restart["release"] <= first
            and first in stamps and stamps[-1] <= restart["up"] and clock[0] <= clock[1]
            and all(len(r["feet"]) == 4 for r in rows), "invalid restart history")
    times = [t for t, _, _ in regional]
    scores = {}
    for reserve in range(4):
        bounds = []
        introduced, cleared = [0, 0], [0, 0]
        for i, original in enumerate(baseline):
            at = restore + i*1000/60
            early, late = at-clock[1], at-clock[0]
            if late < first:
                bounds.append(original)
                continue
            require(late <= restart["up"], "restart sample beyond key release")
            ref = bisect_right(times, at)-1
            require(ref >= 0, "missing restart reference")
            foot = regional[ref][1]
            lo = bisect_left(stamps, stamps[bisect_right(stamps, max(first, early))-1])
            hi = bisect_right(stamps, late)
            errors, added, removed = [], [], []
            if early < first:
                errors.extend(original)
                added.append(False)
                removed.append(False)
            for row in rows[lo:hi]:
                raw = POSE["horizontal"](row["raw"], foot)
                paced = POSE["horizontal"](row["feet"][reserve], foot)
                errors.append(paced)
                added.append(raw <= .10 < paced)
                removed.append(paced <= .10 < raw)
            for k, reduce in enumerate((all, any)):
                introduced[k] += reduce(added)
                cleared[k] += reduce(removed)
            bounds.append([min(errors), max(errors)])
        if histories is not None:
            histories[str(reserve+1)] = bounds
        scores[str(reserve+1)] = dict(
            p95_m=[POSE["stats"](list(values))["p95"] for values in zip(*bounds)],
            samples_above_10_cm=[sum(v > .10 for v in values) for values in zip(*bounds)],
            introduced=introduced, cleared=cleared)
    return scores


def panel_advance(samples, misses, restore, clock, panel):
    """Minimum advance if every newly covered pre-panel miss could be removed."""
    budget = len(samples)-math.ceil(.95*len(samples))
    bounds = []
    for k, count in enumerate(misses):
        excess = count-budget
        if excess <= 0:
            bounds.append(0)
            continue
        observed = panel+clock[k]
        earlier = [observed-(restore+i*1000/60) for i, err in enumerate(samples)
                   if err[k] > .10 and restore+i*1000/60 < observed]
        bounds.append(earlier[-excess] if len(earlier) >= excess else None)
    return bounds


def notice_delivery(restore, admission, lost, delivered, intervals):
    """Splice the two fixed histories at every possible first receipt sample."""
    require(len(lost) == len(delivered) > 0, "unequal notice histories")
    times = [restore+i*1000/60 for i in range(len(lost))]
    budget = len(times)-math.ceil(.95*len(times))

    def metrics(rows):
        return dict(p95_m=[POSE["stats"](list(values))["p95"] for values in zip(*rows)],
                    misses=[sum(v > .10 for v in values) for values in zip(*rows)])

    scores = dict(lost=metrics(lost))
    for name, (early, late) in intervals.items():
        require(admission <= early <= late, "receipt before admission")
        # A browser callback tied with a sample can occur on either side.
        rows = []
        for t, before, after in zip(times, lost, delivered):
            if t < early:
                rows.append(before)
            elif t > late:
                rows.append(after)
            else:
                rows.append([min(before[0], after[0]), max(before[1], after[1])])
        scores[name] = metrics(rows)
    latest = []
    for k in (0, 1):
        misses = scores["lost"]["misses"][k]
        limit = None
        for i in reversed(range(len(times))):
            if times[i] < admission:
                break
            misses += int(delivered[i][k] > .10) - int(lost[i][k] > .10)
            if misses <= budget:
                limit = times[i]-admission
                break
        latest.append(limit)
    return dict(scores=scores, latest_sample_ms=latest)


def opening_replay(folder, manifest, wasm, trace, first, held, snapshots, regional, restore, clock, timed, before_cut):
    script = HERE / "visit/route/check-walk-starts.mjs"
    admission = next(at for at, _, tail in snapshots if tail >= first)
    cutoff = admission-clock[1]
    require(timed["deadline"]["signals"]["decision"] <= admission, "opening decision after first admission")
    data = json.loads(subprocess.check_output(["node", script, manifest, wasm, folder, "--opening-path",
                                              f"--anchor-before={cutoff}"]))
    for name in ("network.json", "network-trace.json", "network-client.json", "positions-and-latency.json",
                 "walk-bytes.json"):
        require(digest(folder/name) == data["files"][name], "opening input changed")
    panel = timed["deadline"]["signals"]["panel"]
    anchor = next(a for a in reversed(trace["acks"]) if a["accepted"] and a["doneUnixMs"] < panel)
    released = next(a["doneUnixMs"] for a in trace["acks"] if a["accepted"] and int(a["seq"]) == held
                    and a["doneUnixMs"] >= panel and not a["window"]["draining"])
    base, path = int(data["base"]), data["path"]
    require(data["ordinal"] == anchor["window"]["ordinal"] and data["base"] == anchor["seq"]
            and int(data["head"]) == held and base+len(path)-1 == held
            and all(len(p) == 3 and all(map(math.isfinite, p)) for p in path), "wrong opening replay")
    extensions = []
    for at, applied, tail in snapshots:
        if tail >= first and (not extensions or tail > extensions[-1][2]):
            extensions.append((at, applied, min(tail, held)))
            if tail >= held:
                break
    require(extensions and extensions[0][1] == first-1 and extensions[-1][2] == held, "incomplete admission path")
    budget = runpy.run_path(str(HERE / "check-door-held.py"))["notification_profile"](read(folder/"network.json"))
    baseline = timed.pop("bounds_m")
    result = dict(base=base, head=held, events=len(extensions), script_sha256=digest(script), wasm_sha256=digest(wasm))
    reports = [(a["doneUnixMs"], int(a["packet"]["preparedUs"]), int(a["seq"]), int(a["admittedThrough"]))
               for a in trace["acks"] if a["accepted"] and a["window"]["ordinal"] >= data["ordinal"]
               and a["doneUnixMs"] <= released and int(a["headSeq"]) == held and "admittedThrough" in a]
    require(reports and all(base <= seq <= tail <= held for _, _, seq, tail in reports), "invalid pose prefix")
    early = data["early"]
    prior = next(a for a in reversed(trace["acks"]) if a["accepted"] and a["doneUnixMs"] < min(panel, cutoff))
    require(early["ordinal"] == prior["window"]["ordinal"] and prior["seq"] == early["base"]
            and int(early["base"]) == first-1 and early["head"] == data["head"]
            and len(early["path"]) == held-first+2
            and all(len(p) == 3 and all(map(math.isfinite, p)) for p in early["path"]), "invalid joint anchor")
    joint_reports = [(a["doneUnixMs"], int(a["packet"]["preparedUs"]), int(a["seq"]), int(a["admittedThrough"]))
                     for a in trace["acks"] if a["accepted"] and early["ordinal"] <= a["window"]["ordinal"] < data["ordinal"]
                     and int(a["headSeq"]) == held and "admittedThrough" in a] + reports
    require(all(first-1 <= seq <= tail <= held for _, _, seq, tail in joint_reports), "invalid joint prefix")
    reported, immediate = [], []
    result["reported"] = score_opening_path(path, base, regional, restore, clock, panel, released,
                                              [], baseline, 0, reports, samples=reported)
    score_opening_path(path, base, regional, restore, clock, panel, released,
                       extensions[:1], baseline, 0, reports, samples=immediate)
    result["margin"] = opening_margin(restore, clock, panel, released, extensions[0][0],
                                       baseline, reported, immediate)
    restart = data["restart"]
    require(restart["release"] == released, "restart anchor mismatch")
    applied = next(t for t, _, seq in regional if seq == held+1)
    handoff = result["handoff"] = dict(
        view_sha256=digest(HERE / "visit/route/walk-restart-view.js"),
        first_from_release_ms=restart["first"]-released,
        first_application_ms=[applied-(restart["first"]+off) for off in reversed(clock)],
        catch_up_ms=restart["catchUp"], end_gap_m=restart["endGap"],
        before_cut=score_restart(data["approach"], regional, data["down"]+clock[1], clock, before_cut),
        reported=score_restart(restart, regional, restore, clock, reported),
        first_then_pose={})
    for mode, events, poses in (("first_only", extensions[:1], None), ("cumulative", extensions, None),
                                ("first_then_pose", extensions[:1], reports)):
        result[mode] = {}
        for delay in budget:
            samples = []
            result[mode][str(delay)] = score_opening_path(path, base, regional, restore, clock, panel, released,
                                                         events, baseline, delay, poses, samples=samples)
            if mode == "first_then_pose":
                scores = score_restart(restart, regional, restore, clock, samples)
                for score in scores.values():
                    score["ideal_panel_advance_ms"] = panel_advance(
                        samples, score["samples_above_10_cm"], restore, clock, panel)
                handoff[mode][str(delay)] = scores
    joint = result["joint"] = dict(
        base=first-1, ordinal=early["ordinal"], admitted=extensions[0][2]-first+1,
        anchor_lead_ms=[admission-(prior["doneUnixMs"]+off) for off in reversed(clock)],
        decision_lead_ms=admission-timed["deadline"]["signals"]["decision"],
        panel_from_admission_ms=[panel+off-admission for off in clock],
        overlap_max_m=max(POSE["horizontal"](pos, early["path"][base-first+1+i]) for i, pos in enumerate(path)),
        delays={})
    for delay in budget:
        samples = []
        drain = score_opening_path(early["path"], first-1, regional, restore, clock, panel, released,
                                   extensions[:1], baseline, delay, joint_reports, samples=samples, joint=True)
        joint["delays"][str(delay)] = dict(drain=drain, restart=score_restart(
            restart, regional, restore, clock, samples))
    signals = timed["deadline"]["signals"]
    packet = signals["moving_packet"]
    construction = packet["constructed"]
    queue = packet["queue"]
    read_times = [packet["read"]+offset for offset in clock]
    done = [signals["movement"]+offset for offset in clock]
    require(admission <= packet["prepared"] <= packet["pop"] <= min(queue["send_ms"])
            and packet["read"] <= signals["movement"], "unordered notice carrier")
    received = []
    score_opening_path(early["path"], first-1, regional, restore, clock, panel, released,
                       extensions[:1], baseline, 0, joint_reports, samples=received, joint=True)
    lost, delivered = {}, {}
    score_restart(restart, regional, restore, clock, reported, histories=lost)
    score_restart(restart, regional, restore, clock, received, histories=delivered)
    intervals = dict(read=read_times, completed=done)
    for delay in budget:
        intervals[f"construction_plus_{delay}"] = [t+delay for t in construction]
    for name, outcomes in queue["independent"]["policies"].items():
        times = [r["construction_us"] for r in outcomes if "construction_us" in r]
        if times:
            for delay in budget:
                intervals[f"{name}_{delay}"] = [admission+delay+min(t[0] for t in times)/1000,
                                               admission+delay+max(t[1] for t in times)/1000]
    for name, candidate in queue["independent"]["attachments"].items():
        if candidate.get("read_ms") is not None and candidate["outcomes"] == ["constructed"]:
            intervals["attach_"+name] = [candidate["read_ms"]+offset for offset in clock]
    joint["carrier"] = dict(
        queue_ms=[max(0, construction[0]-max(queue["send_ms"])), construction[1]-min(queue["send_ms"])],
        construction_ms=[t-admission for t in construction],
        read_ms=[t-admission for t in read_times], completed_ms=[t-admission for t in done],
        restart={key: notice_delivery(restore, admission, lost[key], delivered[key], intervals)
                 for key in lost})
    return result


def recovery_replays(trace, held):
    """Use only the last accepted open pose at each ordinal of the saturated window."""
    paths = runpy.run_path(str(HERE / "check-door-held.py"))["replay_paths"](trace["acks"], trace["replays"])
    active = None
    result = {}
    for e in sorted(trace["steps"] + trace["acks"], key=lambda e: e["window"]["ordinal"]):
        ordinal = e["window"]["ordinal"]
        if not e["window"]["draining"] or int(e.get("headSeq", e["seq"])) != held:
            active = None
        elif e.get("accepted"):
            active = None
            if e["open"] and e["revision"] == "3" and "admittedThrough" in e:
                path = paths[ordinal]
                cap = int(e["admittedThrough"]) - int(e["seq"])
                require(0 <= cap < len(path), "invalid recovery replay admission")
                active = (path, cap, int(e["packet"]["preparedUs"]))
        if active is not None:
            result[ordinal] = active
    return result


def recovery_foot(event, at, paths):
    replay = paths.get(event["window"]["ordinal"])
    if replay is None:
        return event["after"]
    path, cap, prepared = replay
    elapsed = round(at * 1000) - prepared
    require(elapsed >= 0, "recovery replay precedes preparation")
    return path[min(cap, elapsed * 60 // 1000000)]


def drain_lead(at, seq, events, leads, early, late, opening, by_seq, drain):
    """Keep candidate feet paired with the first later step that closes their gap."""
    held, fifo, arrivals, _ = drain
    if late < opening or not any(d > .10 for d, _ in leads):
        return None
    paths = []
    for event, (distance, delta) in zip(events, leads):
        if distance <= .10:
            continue
        head = seq + delta
        needed = matching_step(event["after"], seq, head, by_seq, fifo)
        stage = residual_stage(at, needed, fifo, arrivals)
        paths.append(dict(head=head, needed=needed, stage=stage, lead_m=distance))
    phase = "draining" if seq < held else "awaiting_first" if seq == held else "refilled"
    return dict(at_ms=at, applied=seq, phase=phase, since_open_ms=[early - opening, late - opening],
                definite=early > opening and len(paths) == len(events), paths=paths)


def drain_report(samples, held, regional, fifo):
    """Bound each count across timestamp ties, including the opening callback."""
    applied = {seq: at for at, _, seq in regional}
    require(held in applied and held+1 in applied and held+1 in fifo, "missing drain boundary")
    require(applied[held] <= fifo[held+1] <= applied[held+1], "unordered full drain")
    def count(rows, test):
        return [sum(s["definite"] and all(map(test, s["paths"])) for s in rows),
                sum(any(map(test, s["paths"])) for s in rows)]

    groups = {}
    for phase in ("draining", "awaiting_first", "refilled"):
        rows = [s for s in samples if s["phase"] == phase]
        groups[phase] = dict(total=count(rows, lambda p: True),
                             held_head=count(rows, lambda p: p["head"] == held))
        for stage in ("admitted", "before_gateway", "at_gateway", "uncertain_gateway", "no_matching_step"):
            groups[phase][stage] = count(rows, lambda p: p["stage"] == stage)
    return dict(held=held, last_held_ms=applied[held], first_admission_ms=fifo[held+1],
                first_application_ms=applied[held+1], phases=groups, samples=samples)


def held_interval(start, end, clock, steps, callbacks, regional, normal=None, opening_ack=None, *,
                  align=False, fifo=None, cadence=None, arrivals=None, inbox=None, writes=None, drain=None):
    """Both interval endpoints are on the host clock."""
    browser = sorted(steps + callbacks, key=lambda event: event["doneUnixMs"])
    require(len({(e["actor"], e["session"], e["realm"], e["generation"]) for e in browser}) == 1,
            "predictor changed during recovery")
    times = [e["doneUnixMs"] for e in browser]
    stamps = [sample[0] for sample in regional]
    direction, matched = {}, {}
    drain_samples = []
    timed_errors = []
    before_open_floor = []
    timed_direction = {k: [0, 0] for k in ("ahead", "behind", "behind_before_open", "ahead_draining",
                                          "cleared", "introduced")}
    require(drain is None or (align and normal is not None and opening_ack is not None),
            "drain requires aligned opening")
    if align:
        by_seq = {seq: foot for _, foot, seq in regional}
        matched = {"over_10_cm_only_at_same_time": [0, 0], "over_10_cm_at_both": [0, 0]}
    require(cadence is None or fifo is not None, "cadence requires admissions")
    require(arrivals is None or fifo is not None, "arrival bounds require admissions")
    require(inbox is None or arrivals is not None, "inbox requires arrival bounds")
    delivery_samples = []
    if writes is not None:
        require(cadence is not None and arrivals is not None, "delivery requires cadence and arrivals")
        applied = {}
        for stamp, _, n in regional:
            applied.setdefault(n, stamp)
        offers = {}
        for write in writes:
            for n in range(max(cadence.first, int(write["first"])), int(write["last"]) + 1):
                offers[n] = min(offers.get(n, math.inf), write["atUnixMs"])
    inbox_samples = []
    residuals = {stage: {key: [0, 0] for key in ("admitted", "before_gateway", "at_gateway",
                                                 "uncertain_gateway", "no_matching_step")}
                 for stage in ("after_two_steps", "after_fifo")} if arrivals is not None else {}
    service = {}
    if fifo is not None:
        service = {1: [], 2: []}
        # Regional reconstruction numbers contiguous admissions from one.
        admissions = list(fifo.values())
        require(align and list(fifo) == list(range(1, len(fifo) + 1)) and admissions == sorted(admissions),
                "invalid admission history")
        matched.update(over_10_cm_remaining_after_fifo=[0, 0], over_10_cm_cleared_by_fifo=[0, 0])
    if normal is not None:
        nx, nz = normal
        require(abs(nx * nx + nz * nz - 1) < .0001, "invalid doorway normal")
        direction = {name: [0, 0] for name in ("ahead_over_10_cm", "behind_over_10_cm", "ahead_over_10_cm_at_24")}
        if opening_ack is not None:
            direction.update(behind_before_open_ack=[0, 0], ahead_after_open_ack=[0, 0])
    require(stamps == sorted(stamps) and clock[0] <= clock[1], "unordered recovery clocks")
    rows = []
    while (at := start + len(rows) * 1000 / 60) < end:
        region = bisect_right(stamps, at) - 1
        # A browser timestamp is host time minus the unknown clock offset.
        # Include every possible last completed callback, including ties.
        lo = bisect_right(times, at - clock[1]) - 1
        hi = bisect_right(times, at - clock[0])
        require(region >= 0 and lo >= 0, "missing foot at restoration")
        lo = bisect_left(times, times[lo])
        errors = [POSE["horizontal"](e["after"], regional[region][1]) for e in browser[lo:hi]]
        rows.append([min(errors), max(errors)])
        if align:
            # Join the current predicted head to its eventual physical position.
            # Compare both distances for each candidate before bounding the tie.
            heads = [int(e.get("headSeq", e["seq"])) for e in browser[lo:hi]]
            require(all(n in by_seq for n in heads), "missing applied head for alignment")
            def compare_positions(targets, within, beyond):
                distances = [POSE["horizontal"](e["after"], by_seq[n]) for e, n in zip(browser[lo:hi], targets)]
                for key, above in ((within, False), (beyond, True)):
                    flags = [now > .10 and (later > .10) == above for now, later in zip(errors, distances)]
                    matched[key][0] += all(flags)
                    matched[key][1] += any(flags)
                return distances

            def classify(stage, served, remaining):
                causes = [residual_step(at, e["after"], n, head, by_seq, fifo, arrivals) if flag else None
                          for e, n, head, flag in zip(browser[lo:hi], served, heads, remaining)]
                for key, counts in residuals[stage].items():
                    counts[0] += all(c == key for c in causes)
                    counts[1] += key in causes

            compare_positions(heads, "over_10_cm_only_at_same_time", "over_10_cm_at_both")
            if fifo is not None:
                # The eventual foot at the admitted tail is a diagnostic.
                # Never advance it past a candidate browser head.
                tail = bisect_right(admissions, at)
                if cadence is not None:
                    cadence.observe(heads, errors, times, lo, at - clock[1], at - clock[0], tail, regional[region][2])
                targets = [min(n, tail) for n in heads]
                require(all(n in by_seq for n in targets), "missing applied admission tail")
                after = compare_positions(targets, "over_10_cm_cleared_by_fifo", "over_10_cm_remaining_after_fifo")
                if arrivals is not None:
                    remaining = [now > .10 and later > .10 for now, later in zip(errors, after)]
                    classify("after_fifo", targets, remaining)
                    if (inbox is not None or writes is not None) and any(remaining):
                        needed = [matching_step(e["after"], n, head, by_seq, fifo)
                                  for e, n, head, flag in zip(browser[lo:hi], targets, heads, remaining) if flag]
                        if writes is not None:
                            candidates = [head for head, flag in zip(heads, remaining) if flag]
                            paths = [residual_delivery(n, head, at, cadence, offers, clock, arrivals, fifo, applied)
                                     for n, head in zip(needed, candidates)]
                            delivery_samples.append(dict(at_ms=at, applied=regional[region][2], tail=tail,
                                                         definite=all(remaining), paths=paths))
                    if inbox is not None and any(remaining):
                        sample = sample_inbox(at, needed, *inbox)
                        sample["definite"] = all(remaining)
                        inbox_samples.append(sample)
                # Advance only through already admitted commands. If a browser
                # head trails the region, leave the regional foot where it is.
                current = regional[region][2]
                for budget, bounds in service.items():
                    capped = [max(current, min(current + budget, n)) for n in targets]
                    require(all(n in by_seq for n in capped), "missing applied service step")
                    distances = [POSE["horizontal"](e["after"], by_seq[n]) if n > current else error
                                 for e, n, error in zip(browser[lo:hi], capped, errors)]
                    bounds.append([min(distances), max(distances)])
                    if budget == 2 and arrivals is not None:
                        classify("after_two_steps", capped, [distance > .10 for distance in distances])
        if direction:
            # The return walk goes against the door normal. Use the head
            # after replay, not the acknowledged input, for the sequence lead.
            _, foot, seq = regional[region]
            leads = [((foot[0] - e["after"][0]) * nx + (foot[2] - e["after"][2]) * nz,
                      int(e.get("headSeq", e["seq"])) - seq) for e in browser[lo:hi]]
            for key, flags in (
                ("ahead_over_10_cm", [d > .10 for d, _ in leads]),
                ("behind_over_10_cm", [d < -.10 for d, _ in leads]),
                ("ahead_over_10_cm_at_24", [d > .10 and n == 24 for d, n in leads]),
            ):
                direction[key][0] += all(flags)
                direction[key][1] += any(flags)
            if opening_ack is not None:
                # A tied callback can straddle the first accepted open pose.
                for name, sign in (("behind_before_open_ack", -1), ("ahead_after_open_ack", 1)):
                    distance = [sign * d > .10 for d, _ in leads]
                    early, late = at - clock[1], at - clock[0]
                    certain, possible = ((late < opening_ack, early <= opening_ack) if sign < 0
                                         else (early > opening_ack, late >= opening_ack))
                    direction[name][0] += certain and all(distance)
                    direction[name][1] += possible and any(distance)
                if drain is not None:
                    feet = [recovery_foot(e, at, drain[3]) for e in browser[lo:hi]]
                    distances = [POSE["horizontal"](pos, foot) for pos in feet]
                    timed_errors.append([min(distances), max(distances)])
                    # Even a perfect post-opening correction leaves earlier samples in the p95.
                    before_open_floor.append([min(errors) if late < opening_ack else 0,
                                              max(errors) if early <= opening_ack else 0])
                    projected = [(foot[0]-pos[0])*nx + (foot[2]-pos[2])*nz for pos in feet]
                    for key, flags in (
                        ("ahead", [d > .10 for d in projected]),
                        ("behind", [d < -.10 for d in projected]),
                        ("behind_before_open", [d < -.10 for d in projected]),
                        ("ahead_draining", [seq < drain[0] and d > .10 for d in projected]),
                        ("cleared", [a > .10 >= b for a, b in zip(errors, distances)]),
                        ("introduced", [a <= .10 < b for a, b in zip(errors, distances)]),
                    ):
                        timed_direction[key][0] += all(flags) and (key != "behind_before_open" or late < opening_ack)
                        timed_direction[key][1] += any(flags) and (key != "behind_before_open" or early <= opening_ack)
                    sample = drain_lead(at, seq, browser[lo:hi], leads, early, late, opening_ack, by_seq, drain)
                    if sample is not None:
                        drain_samples.append(sample)
    require(rows, "no held recovery interval")
    if drain is not None:
        require([sum(s["definite"] for s in drain_samples), len(drain_samples)] == direction["ahead_after_open_ack"],
                "inconsistent recovery lead count")
        matched["drain"] = drain_report(drain_samples, drain[0], regional, drain[1])
    def metrics(bounds):
        return {
            "p95_m": [POSE["stats"](list(values))["p95"] for values in zip(*bounds)],
            "samples_above_10_cm": [sum(v > .10 for v in values) for values in zip(*bounds)],
        }

    return {
        "sample_count": len(rows), **direction, **matched,
        **({"timed_drain": {**metrics(timed_errors), **timed_direction,
                           "bounds_m": timed_errors, "perfect_after_open": metrics(before_open_floor)}} if drain is not None else {}),
        **({"cadence": {"batches": cadence.batches, "groups": cadence.groups}} if cadence is not None else {}),
        **metrics(rows),
        **residuals,
        **({"residual_delivery": delivery_samples, "delivery_counts": delivery_counts(delivery_samples)}
           if writes is not None else {}),
        **({"inbox_samples": inbox_samples, "inbox_counts": inbox_counts(inbox_samples)} if inbox is not None else {}),
        **({"extra_service": {str(n): metrics(bounds) for n, bounds in service.items()}} if service else {}),
        "horizontal_bounds_m": rows,
    }


def ping_intervals(samples, installed, start, through):
    """Keep simultaneous PING increments together, with no assumed timer or packet identity."""
    first = bisect_left(samples, installed * 1000, key=lambda row: row["before_us"])
    require(0 < first <= through, "missing pre-cut PING sample")
    observations = []
    previous = None
    for n in range(first, through + 1):
        a, b = samples[n - 1], samples[n]
        if a["ping_tx"] == b["ping_tx"]:
            continue
        # Differences between observations use only the host clock. The
        # uncertain removal time cancels from both interval endpoints.
        gap = None if previous is None else [
            max(0, a["before_us"] - previous[1]) / 1000,
            (b["send_us"] - previous[0]) / 1000,
        ]
        observations.append({
            "relative_ms": [a["before_us"] / 1000 - start[1], b["send_us"] / 1000 - start[0]],
            "gap_ms": gap,
            "increments": {k: b[k] - a[k] for k in ("ping_tx", "udp_tx", "udp_rx", "ack_rx", "packetized")},
        })
        previous = (a["before_us"], b["send_us"])
    return observations


def path_progress(samples, start, i, j, end, installed):
    """Compare traffic in each direction while the DATAGRAM frame count is flat."""
    base = samples[i]

    def snapshot(row):
        return dict(sample_ms=[row["before_us"] / 1000 - start[1], row["send_us"] / 1000 - start[0]],
                    **{k: row[k] for k in PATH_FIELDS + ("packetized",)})

    def first_advance(key):
        n = bisect_right(samples, base[key], lo=i, key=lambda row: row[key])
        if n == len(samples):
            return None
        return [samples[n - 1]["before_us"] / 1000 - start[1], samples[n]["send_us"] / 1000 - start[0]]

    def delta(row):
        return {k: row[k] - base[k] for k in PATH_COUNTERS}

    return {
        "ping_intervals": ping_intervals(samples, installed, start, j),
        "baseline": snapshot(base),
        "last_flat": snapshot(samples[j - 1]),
        "first_progress": snapshot(samples[j]),
        "while_flat": delta(samples[j - 1]),
        "first_second_lower": delta(samples[end - 1]),
        "first_advance_ms": {k: first_advance(k) for k in PATH_COUNTERS},
    }


def refill_packet_progress(samples, start, installed):
    """Bound the first counter advance after a definitely restored quic_samples row."""
    require(start[0] <= start[1], "unordered restoration")
    i = bisect_left(samples, start[1] * 1000, key=lambda row: row["before_us"])
    end = bisect_right(samples, (start[0] + 1000) * 1000, key=lambda row: row["send_us"])
    require(i < end, "no restored sample within one second")
    base = samples[i]
    j = bisect_right(samples, base["packetized"], lo=i, key=lambda row: row["packetized"])
    require(j < len(samples), "no restored counter advance")

    def interval(first, last):
        return [first["before_us"] / 1000 - start[1], last["send_us"] / 1000 - start[0]]

    return {
        **({"path": path_progress(samples, start, i, j, end, installed)} if "udp_tx" in base else {}),
        "initial_ms": interval(base, base),
        "progress_ms": interval(samples[j - 1], samples[j]),
        "samples_before_progress": j - i,
        "first_second_frames_lower": samples[end - 1]["packetized"] - base["packetized"],
    }


def refill_writer(trace, start, clock, gateway, last, head):
    """Align the saturated sender and the first pose with the gateway clock."""
    require(start[0] <= start[1] < gateway and clock[0] <= clock[1], "unordered writer clocks")
    # Express the same removal bracket on the browser clock. For a first
    # event, the upper bound may come from a different event than the lower.
    early, late = start[0] - clock[1], start[1] - clock[0]

    def relative(at):
        return [at - late, at - early]

    def first_after(times):
        possible = next((t for t in times if t >= early), None)
        certain = next((t for t in times if t >= late), None)
        return [max(0, possible - late) if possible is not None else None,
                certain - early if certain is not None else None]

    calls = trace["sendCalls"]
    require(all(a["atUnixMs"] <= b["atUnixMs"] for a, b in zip(calls, calls[1:])), "unordered sender calls")
    cycles = {c["cycle"]: c for c in calls}
    receipts = {(r["realm"], r["connection"], r["id"]): r for r in trace["datagramWrites"]}
    require(len(receipts) == len(trace["datagramWrites"]) and len(cycles) == len(calls),
            "duplicate writer evidence")
    saturation = next(s for s in trace["steps"] if int(s["seq"]) == head)
    require(saturation["window"]["draining"] and saturation["doneUnixMs"] <= early, "missing held input window")
    ack = next(a for a in trace["acks"] if a["accepted"] and
               a["window"]["ordinal"] > saturation["window"]["ordinal"])
    packet = ack["packet"]
    require(packet["receivedUnixMs"] <= ack["atUnixMs"] <= ack["doneUnixMs"], "unordered refill callback")
    writes = []
    endpoints = []
    changed = None
    for w in trace["walkWrites"]:
        if not w.get("predictor"):
            continue
        key = w["realm"], w["connection"], w["id"]
        call = cycles[w["predictor"]["cycle"]]
        receipt = receipts.get(key)
        require(receipt and w["lane"] == "wt-datagram" and receipt["desiredSize"] == call["desiredSize"]
                and call["atUnixMs"] <= w["atUnixMs"] <= w["doneUnixMs"] <= call["doneUnixMs"],
                "unmatched refill promise")
        settled = receipt.get("settledUnixMs")
        require((settled is None and "ok" not in receipt) or
                (settled is not None and settled >= w["doneUnixMs"] and type(receipt.get("ok")) is bool),
                "invalid refill settlement")
        at = w["atUnixMs"]
        if int(w["last"]) == last and at + clock[0] <= gateway:
            endpoints.append(at)
        if settled is not None and settled < early:
            continue
        if at + clock[0] > gateway and changed and writes[-1]["at"] >= late:
            break
        writes.append({"id": w["id"], "at": at, "offer_ms": relative(at), "desired_size": call["desiredSize"],
                       "last": int(w["last"]), "new_end": int(w["last"]) != int(call["offeredEnd"]),
                       "matches_endpoint": int(w["last"]) == last and at + clock[0] <= gateway,
                       "pending_at_restore": [at < early and (settled is None or settled > late),
                                              at <= late and (settled is None or settled >= early)],
                       "settled_ms": relative(settled) if settled is not None else None,
                       "duration_ms": settled - at if settled is not None else None, "ok": receipt.get("ok")})
        if not changed and at >= ack["doneUnixMs"] and writes[-1]["new_end"]:
            changed = writes[-1]
    require(writes and all(a["at"] <= b["at"] for a, b in zip(writes, writes[1:])), "unordered refill writes")
    pending = [sum(w["pending_at_restore"][i] for w in writes) for i in (0, 1)]
    first = next((w for w in writes if w["at"] >= late), None)
    require(endpoints, "no matching gateway endpoint")
    return {
        "pending_at_restore": pending, "writes": writes,
        "first_positive_ms": first_after([c["atUnixMs"] for c in calls if c["desiredSize"] > 0]),
        "first_offer_ms": first_after([w["at"] for w in writes]),
        "first_definite_offer_id": first["id"] if first else None,
        "gateway_ms": [gateway - t for t in reversed(start)], "gateway_last": last,
        "endpoint_offers": len(endpoints),
        "endpoint_to_gateway_ms": [max(0, gateway - max(endpoints) - clock[1]),
                                   gateway - min(endpoints) - clock[0]],
        "pose_tick": int(packet["tick"]), "pose_seq": int(ack["seq"]),
        "pose_prepared_ms": [int(packet["preparedUs"]) / 1000 - t for t in reversed(start)],
        "pose_received_ms": relative(packet["receivedUnixMs"]), "pose_applied_ms": relative(ack["doneUnixMs"]),
        "pose_to_new_end_ms": changed["at"] - ack["doneUnixMs"] if changed else None,
        "new_end_to_gateway_ms": [gateway - changed["at"] - offset for offset in reversed(clock)] if changed else None,
    }


def write_pressure(receipts, covering, arrival, clock):
    """Observe the original write promises, without assigning a particular delivery to a retry."""
    def key(row):
        return row["realm"], row["connection"], row["id"]

    by_id = {key(r): r for r in receipts}
    require(len(by_id) == len(receipts), "duplicate write promise")
    before = [w for w in covering if w["atUnixMs"] + clock[0] <= arrival[1]]
    rows = []
    for w in before:
        r = by_id.get(key(w))
        require(r and w["lane"] == "wt-datagram" and isinstance(r["desiredSize"], (float, int)),
                "missing datagram write promise")
        settled = r.get("settledUnixMs")
        require((settled is None and "ok" not in r) or
                (settled is not None and isinstance(r.get("ok"), bool) and w["doneUnixMs"] <= settled),
                "invalid datagram settlement")
        rows.append((w, r))
    require(rows, "no covering datagram writes")
    return {
        "possibly_preceding_offers": len(rows),
        "nonpositive_desired_size": sum(r["desiredSize"] <= 0 for _, r in rows),
        "pending_at_capture_end": sum("ok" not in r for _, r in rows),
        "rejected": sum(r.get("ok") is False for _, r in rows),
        "fulfilled_before_earliest_gateway": sum(
            bool(r.get("ok")) and r["settledUnixMs"] + clock[1] < arrival[0] for _, r in rows),
        "fulfillment_ms": POSE["stats"]([r["settledUnixMs"] - w["atUnixMs"] for w, r in rows if r.get("ok")]),
    }


def movement_stages(first, count, down, steps, writes, receipts, gateway, fifo, applied, idle, clock):
    """Trace the first covering offer and bracket gateway receipt for each movement."""
    last = first + count - 1
    require(count > 0 and last in fifo and clock[0] <= clock[1], "incomplete movement interval")
    _, possible, certain = FIFO["packet_ranges"](writes, gateway, clock[0], fifo[last])
    samples = [s for s in steps if first <= int(s["seq"]) <= last]
    require([int(s["seq"]) for s in samples] == list(range(first, last + 1)), "missing movement sample")
    offers = {}
    for w in writes:
        for n in range(max(first, int(w["first"])), min(last, int(w["last"])) + 1):
            require(n not in offers or offers[n]["atUnixMs"] <= w["atUnixMs"], "unordered movement writes")
            offers.setdefault(n, w)
    promises = {(r["realm"], r["connection"], r["id"]): r for r in receipts}
    require(len(promises) == len(receipts), "duplicate movement promise")
    rows = []
    for n, sample in enumerate(samples, first):
        require(n in offers and n in possible and n in fifo and n in applied, "incomplete movement delivery")
        write = offers[n]
        receipt = promises.get((write["realm"], write["connection"], write["id"]))
        require(receipt and write["lane"] == "wt-datagram", "missing movement datagram promise")
        sent, sampled = write["atUnixMs"], sample["doneUnixMs"]
        settled = receipt.get("settledUnixMs")
        require((settled is None and "ok" not in receipt) or
                (settled is not None and settled >= write["doneUnixMs"] and type(receipt.get("ok")) is bool),
                "invalid movement datagram settlement")
        admitted = fifo[n]
        early, late = possible[n], min(certain.get(n, admitted), admitted)
        require(down <= sample["atUnixMs"] <= sampled <= sent <= write["doneUnixMs"]
                and sent + clock[0] <= early <= late <= admitted <= applied[n], "unordered movement stages")
        # Empty service slots before the first movement may be intentional rest.
        # Only count starvation between two consecutive moving commands.
        waits = idle.get(n, ()) if n > first else ()
        require(all(applied[n - 1] <= t <= admitted for t in waits), "idle substep outside movement gap")
        rows.append({
            "idle_substeps_before": len(waits) if n > first else None,
            "seq": n, "key_to_sample_ms": sampled - down, "sample_to_offer_ms": sent - sampled,
            "offer_id": write["id"], "offer_count": write["count"], "offer_ok": receipt.get("ok"),
            "offer_to_settlement_ms": None if settled is None else settled - sent,
            "offer_to_gateway_ms": [max(0, early - sent - clock[1]), late - sent - clock[0]],
            "gateway_to_admission_ms": [admitted - late, admitted - early],
            "fifo_ms": applied[n] - admitted,
            "key_to_application_ms": [applied[n] - down - offset for offset in reversed(clock)],
        })
    return rows


def input_gap(n, fifo, applied, gateway, writes, clock, receipts=None):
    """Bracket the first gateway receipt covering the command that refills an empty FIFO."""
    start, end = applied[n - 1], fifo[n]
    require(start < end and writes and writes[-1]["atUnixMs"] + clock[0] >= end,
            "incomplete input gap observation")
    _, possible, certain = FIFO["packet_ranges"](writes, gateway, clock[0], end)
    require(n in possible, "missing input gap arrival")
    # Repeated ranges can have the same last command. Admission bounds
    # the latest possible arrival even if the gateway cannot distinguish them.
    arrival = [possible[n], min(certain.get(n, end), end)]
    covering = [w for w in writes if int(w["first"]) <= n <= int(w["last"])]
    offers = [w["atUnixMs"] for w in covering]
    require(offers and offers == sorted(offers), "missing or unordered input gap writes")
    pressure = {} if receipts is None else {"write_pressure": write_pressure(receipts, covering, arrival, clock)}
    return {
        **pressure, "seq": n, "empty_ms": end - start,
        "first_offer_from_empty_ms": [offers[0] + offset - start for offset in clock],
        "first_gateway_from_empty_ms": [at - start for at in arrival],
        "offers_before_gateway": [bisect_left(offers, arrival[0] - clock[1]),
                                  bisect_right(offers, arrival[1] - clock[0])],
        "gateway_to_admission_ms": [end - at for at in reversed(arrival)],
    }


def resumption(steps, acks, release=None):
    """Reconstruct the window from sequence numbers and accepted cumulative poses."""
    events = [(e, True) for e in steps] + [(e, False) for e in acks]
    require(events and all("window" in e for e, _ in events), "incomplete window trace")
    events.sort(key=lambda pair: pair[0]["window"]["ordinal"])
    threshold = events[0][0]["window"]["resumeAt"]
    idle = events[0][0]["window"].get("confirmedIdle")
    require(idle is None or type(idle) is bool, "invalid idle policy")
    single = events[0][0]["window"].get("singleNeutral", False)
    require(type(single) is bool and (not single or idle), "invalid neutral policy")
    require(threshold in (0, 24), "invalid resume threshold")
    head = applied = None
    draining = False
    resumed = []
    for ordinal, (event, step) in enumerate(events, 1):
        window = event["window"]
        require(window["ordinal"] == ordinal and window["resumeAt"] == threshold, "window order or policy changed")
        require(window.get("confirmedIdle") is idle, "idle policy changed")
        require(window.get("singleNeutral", False) is single, "neutral policy changed")
        seq = int(event["seq"])
        if head is None:
            head = seq - 1 if step else int(event["headSeq"])
            applied = int(window["applied"] if step else event["previousApplied"])
            require(0 <= head - applied < 48, "capture began with a full window")
        if step:
            require(not draining and seq == head + 1, "step during drain or out of sequence")
            head = seq
            if head - applied == 48:
                draining = True
                saturated = event
        else:
            require(int(event["previousApplied"]) == applied and int(event["headSeq"]) == head,
                    "acknowledgement changed the predicted head")
            if event["accepted"]:
                require(applied <= seq <= head, "acknowledgement outside history")
                applied = seq
                if draining and head - applied <= threshold:
                    draining = False
                    resumed.append(dict(head=head, remaining=head - applied))
        require(int(window["applied"]) == applied and window["pending"] == head - applied
                and window["draining"] is draining, "incorrect window transition")
    require(resumed and head > resumed[-1]["head"], "no complete saturation and restart")
    result = dict(threshold=threshold, restarts=resumed)
    if idle is not None:
        result["confirmed_idle"] = idle
    if single:
        result["single_neutral"] = True
    if draining:
        # Sampling neutral inputs continues after key-up. Distinguish a later
        # idle saturation from the stop spanning the cut, which must restart.
        require(release is not None and saturated["atUnixMs"] > release
                and all(not (s["forward"] or s["right"]) for s in steps[-48:]),
                "unfinished movement saturation")
        result["idle_drain_at_end"] = dict(head=head, remaining=head - applied)
    return result


def return_start(steps, down, fifo, applied, clock, calls):
    """Count neutral commands sampled before the return press and still awaiting application."""
    i = next((i for i, step in enumerate(steps) if step["atUnixMs"] >= down and step["forward"] > 0), None)
    require(i is not None, "no return step")
    first = steps[i]
    n = int(first["seq"])
    neutral = []
    for step in reversed(steps[:i]):
        if step["forward"] or step["right"]:
            break
        if step["doneUnixMs"] < down:
            neutral.append(int(step["seq"]))
    window = [c for c in calls if down - 500 <= c["atUnixMs"] < down]
    require(calls and calls[0]["atUnixMs"] <= down - 500, "incomplete pre-key window")
    recent = [s for s in steps if down - 500 <= s["doneUnixMs"] < down]
    early, late = (down + offset for offset in clock)
    require(n in applied and early <= fifo[n] <= applied[n], "return step outside application trace")
    return {
        "seq": n,
        "last_500_ms": {
            "send_calls": len(window),
            "calls_without_pending": sum(c["pending"] == 0 for c in window),
            "numbered_neutral": sum(not (s["forward"] or s["right"]) for s in recent),
            "numbered_moving": sum(bool(s["forward"] or s["right"]) for s in recent),
        },
        "neutral_before_key": len(neutral),
        "neutral_unapplied_at_key": [sum(applied[k] > at for k in neutral) for at in (late, early)],
        "neutral_queued_at_key": [sum(fifo[k] <= early and applied[k] > late for k in neutral),
                                  sum(fifo[k] <= late and applied[k] > early for k in neutral)],
        "key_to_sample_ms": first["doneUnixMs"] - down,
        "key_to_application_ms": [applied[n] - at for at in (late, early)],
        "fifo_to_application_ms": applied[n] - fifo[n],
    }


def return_travel(regional, client, first, clock, batches):
    """Time to first physical contact, excluding the scripted hold at the door."""
    down = client["presses"][1]["downAtUnixMs"]
    nx, nz = client["normalXZ"]
    hinge = client["hinge"]

    def gap(foot):
        return (foot[0] - hinge[0]) * nx + (foot[2] - hinge[2]) * nz - client["clearance"]

    before = next(foot for _, foot, seq in regional if seq == first - 1)
    contact = next(((at, foot, seq) for at, foot, seq in regional
                    if seq >= first and abs(gap(foot)) < .012), None)
    require(contact and gap(before) > .012 and contact[2] <= batches[-1]["last"], "missing return contact")
    at, foot, seq = contact
    travel = [at - down - offset for offset in reversed(clock)]
    distance = gap(before) - gap(foot)
    require(travel[0] > 0, "return contact preceded key")
    trims = [b for b in batches if b.get("pace", {}).get("trim")]
    half = next(((moment, n) for moment, pos, n in regional
                 if first <= n <= seq and gap(before) - gap(pos) >= .5), None)
    half_meter = None
    if half:
        moment, n = half
        onset = next(t for t, _, k in regional if k == first)
        half_meter = {"steps": n - first + 1,
                      "key_to_half_ms": [moment - down - offset for offset in reversed(clock)],
                      "first_step_to_half_ms": moment - onset,
                      "trimmed": sum(b["first"] <= n for b in trims)}
    return {"distance_m": distance, "key_to_contact_ms": travel, "contact_seq": seq, "half_meter": half_meter,
            "speed_m_s": [1000 * distance / ms for ms in reversed(travel)],
            "trimmed_through_contact": sum(b["first"] <= seq for b in trims),
            "trimmed_before_cut": len(trims)}


def departure_batch(steps, calls, down, first):
    """Bound how much movement time the page accumulated before key-down."""
    heads = [int(c["applied"]) + c["pending"] for c in calls]
    require(heads == sorted(heads), "predicted head regressed")
    index = bisect_left(heads, first)
    require(0 < index < len(calls) and heads[index - 1] == first - 1, "unobserved first moving callback")
    end = heads[index]
    batch = [s for s in steps if first <= int(s["seq"]) <= end]
    require(1 <= len(batch) <= 6 and [int(s["seq"]) for s in batch] == list(range(first, end + 1))
            and all(s["forward"] > 0 and not s["right"] and s["heading"] == batch[0]["heading"] for s in batch),
            "invalid first movement batch")
    require(calls[index-1]["doneUnixMs"] <= down <= batch[0]["atUnixMs"]
            <= batch[-1]["doneUnixMs"] <= calls[index]["atUnixMs"], "unbracketed movement batch")
    # tickWalk samples the keyboard once before calling step(). Its first
    # step entry therefore bounds elapsed key time from above.
    elapsed = batch[0]["atUnixMs"] - down
    duration = len(batch) * 1000 / 60
    return {"steps": len(batch), "key_to_step_entry_ms": elapsed, "simulated_ms": duration,
            "pre_key_ms_lower": max(0, duration - elapsed - .2),
            "displacement_m": POSE["horizontal"](batch[0]["before"], batch[-1]["after"])}


def turn_timing(client, steps, start):
    """Separate CDP issue, browser input timestamps and main-thread event delivery."""
    down = client["presses"][1]["downAtUnixMs"]
    keys = [k for k in client["keys"] if k["name"] == "keydown" and k["atUnixMs"] == down]
    require(len(keys) == 1 and len(keys[0].get("turn", [])) == 1, "missing or ambiguous return gesture")
    key = keys[0]
    move = key["turn"][0]
    require(all(e["trusted"] and e["target"] == "walk" for e in (key, move)) and move["dx"] == 50,
            "unexpected return gesture")
    target, issued = client["turn"]["targetMs"], client["turn"]["issuedMs"]
    elapsed = key["stampMs"] - move["stampMs"]
    delivered = down - move["atUnixMs"]
    require(target in (0, 1000) and issued >= 0 and abs(issued - target) <= 1000 / 60,
            "missed turn dispatch deadline")
    require(elapsed >= 0 and delivered >= 0, "return key preceded the turn")
    previous = [s for s in steps if s["doneUnixMs"] < move["atUnixMs"]]
    forward = next(s for s in steps if int(s["seq"]) == start["seq"])
    require(previous and abs(math.remainder(forward["heading"] - previous[-1]["heading"] + .2,
                                           2 * math.pi)) < .001, "return step did not use the final heading")
    neutral = [s for s in steps if move["atUnixMs"] < s["atUnixMs"] < down]
    require(all(not (s["forward"] or s["right"]) and s["heading"] == forward["heading"] for s in neutral),
            "unexpected movement between turn and key")
    policy = client["turn"].get("clock")
    require(policy in (None, "ordinary", "bounded", "paced", "wake", "deadline", "frame", "partial"), "unknown movement clock")
    dispatch = {}
    if "bubbleUnixMs" in key:
        bubble = key["bubbleUnixMs"]
        require(bubble >= down, "key dispatch clock regressed")
        done = forward["doneUnixMs"]
        dispatch = {"handler_ms": bubble - down, "sampled_in_handler": None if done == bubble else done < bubble}
        require(policy in ("wake", "deadline", "frame", "partial") or done >= bubble, "unexpected movement inside key dispatch")
    require(policy not in ("wake", "deadline", "frame", "partial") or dispatch, "missing wake dispatch evidence")
    return {**dispatch, **({"clock": policy} if policy else {}), "target_ms": target, "issued_ms": issued, "event_ms": elapsed, "delivered_ms": delivered,
            "neutral_steps": len(neutral), "turn_to_sample_ms": forward["doneUnixMs"] - move["atUnixMs"]}


def restart_supply(restarts, steps, writes, fifo, applied, clock, restore):
    """Join the first fresh step after the outage to the held tail's final substep."""
    samples = {int(s["seq"]): s["doneUnixMs"] for s in steps}
    matches = [r for r in restarts if samples[r["head"]] + clock[1] <= restore
               and samples[r["head"] + 1] + clock[0] >= restore]
    require(len(matches) == 1, "no unique saturated window across restoration")
    restart = matches[0]
    head = restart["head"]
    end = applied[head]
    fresh = head + 1
    offers = [w["atUnixMs"] for w in writes if int(w["first"]) <= fresh <= int(w["last"])]
    require(offers and samples[fresh] <= offers[0] and offers[0] + clock[0] <= fifo[fresh],
            "missing or late first fresh offer")
    return {
        **restart,
        "sample_from_tail_ms": [samples[fresh] + offset - end for offset in clock],
        "offer_from_tail_ms": [offers[0] + offset - end for offset in clock],
        "admission_from_tail_ms": fifo[fresh] - end,
    }


def restart_timeline(head, last, steps, writes, possible, certain, fifo, applied, clock):
    """Keep browser and regional clocks separate through the first post-drain walk."""
    require(head < last, "no movement after drain")
    samples = {int(s["seq"]): s["doneUnixMs"] for s in steps}
    offers = {}
    for w in writes:
        for n in range(max(head + 1, int(w["first"])), min(last, int(w["last"])) + 1):
            offers.setdefault(n, w)
    rows = []
    for n in range(head + 1, last + 1):
        require(n in samples and n in offers and n in possible and n in fifo and n in applied,
                "missing post-drain command stage")
        w = offers[n]
        sent = w["atUnixMs"]
        early, late = possible[n], min(certain.get(n, fifo[n]), fifo[n])
        require(samples[n] <= sent and sent + clock[0] <= early <= late <= fifo[n] <= applied[n],
                "unordered post-drain stages")
        rows.append(dict(seq=n, sample_ms=samples[n], offer_ms=sent, cycle=w["predictor"]["cycle"],
                         gateway_ms=[early, late], admitted_ms=fifo[n], applied_ms=applied[n]))
    return rows


def check_timed_publication(receipt):
    """The pose callback timeline and outgoing movement stages must stay separate."""
    callbacks = receipt["callbacks"]
    require(all(c.get("lane") in ("wt-datagram", "wt-stream") for c in callbacks),
            "missing WebTransport callback lane")
    datagrams = [c for c in callbacks if c["lane"] == "wt-datagram"]
    require(datagrams and len(datagrams) == receipt.get("quic_callbacks")
            and all("prior_datagrams" in c and "quic" in c for c in datagrams),
            "incomplete timed datagram history")
    require("input_gap" not in receipt or "write_pressure" in receipt["input_gap"],
            "missing timed datagram write promises")


def page_publication(folder, server, manifest, capture_root, *, split_at_open=False, trace_drain=False, opening_wasm=None):
    """Audit a single instrumented WebTransport visit with the matrix checks."""
    drivers = {key: digest(capture_root / name) for key, name in DRIVERS.items()}
    walking = read(folder / "walk-bytes.json")
    arm = walking["sender"]
    require(arm in ARMS, "unexpected walking sender")
    row, assets, profile = visit(folder, "page", "webtransport", arm, digest(server), manifest, drivers)
    events = MIRROR["read_server"](folder / "region.log")
    trace = read(folder / "network-trace.json")
    positions = read(folder / "positions-and-latency.json")
    actor, session = walking["actor"], walking["session"]
    first = row["recovery"]["first_seq"]
    samples = {s["seq"]: s for s in positions["phases"][1]["samples"] if s["seq"] >= first
               and s["panel"] == "Open" and s["ack_accepted"]}
    callbacks = {}
    for ack in trace["acks"]:
        if ack["actor"] == actor and ack["session"] == session and ack["accepted"]:
            callbacks.setdefault(int(ack["seq"]), ack)
    require(samples and samples.keys() <= callbacks.keys(), "missing accepted pose callbacks")
    connections = {w["connection"] for w in trace["walkWrites"]}
    require(len(connections) == 1, "ambiguous WebTransport connection")
    connection = connections.pop()
    calls = [c["atUnixMs"] for c in trace["sendCalls"] if c["session"] == session and c["actor"] == actor]
    require(calls and calls == sorted(calls), "missing or unordered page calls")
    history = None
    if "datagramReads" in trace:
        history = datagram_history(trace["datagramReads"], connection, session, events,
                                   walking["host_minus_predictor_clock_ms"],
                                   (positions["cut_installed_unix_ms"], positions["cut_removed_unix_ms"]))
    pose_stages = [publication(callbacks[n], s, session, actor, events, walking["host_minus_predictor_clock_ms"],
                          connection, calls, history)
              for n, s in samples.items()]
    transport = {}
    if "repeat_pressure" in walking:
        transport["repeat_pressure"] = walking["repeat_pressure"]
    if "osage_datagram_queue=trace" in read(folder / "network.json").get("region_log_filter", ""):
        queue = quic_samples(folder / "region.log", session, events, history)
        transport["failed_datagram_offers"] = len(queue[0]) - sum(map(len, queue[1].values()))
        transport["quic_backlog"] = quic_backlog(queue[0], positions["cut_installed_unix_ms"],
                                                 positions["cut_removed_unix_ms"])
        if "available" in queue[0][0]:
            transport["buffer"] = buffer_profile(queue[0], positions["cut_installed_unix_ms"],
                                                  positions["cut_removed_unix_ms"])
            split_ticks = set()
            transport["fragments"] = split_delivery(queue, history, positions["cut_removed_unix_ms"],
                                                      walking["host_minus_predictor_clock_ms"], ticks=split_ticks)
        for stage in pose_stages:
            if stage["lane"] == "wt-datagram":
                read_index = callbacks[stage["seq"]]["packet"]["read"]["index"]
                stage["quic"] = packetization(queue, history[read_index], walking["host_minus_predictor_clock_ms"])
        measured = [s for s in pose_stages if "quic" in s]
        if measured:
            transport["quic_callbacks"] = len(measured)
            transport["minimum_queue_fraction"] = min(
                s["quic"]["send_to_packet_ms"][0] / total if (total := s["pop_to_read_completion_ms"][1]) > 0 else 0
                for s in measured
            )
    depths = {callbacks[n].get("maxDatagramReads") for n in samples}
    require(len(depths) == 1 and depths <= {None, 1, 8}, "unexpected read depth")
    stale = [s for s in pose_stages if str(samples[s["seq"]]["revision"]) == "2"]
    gap = row["recovery"]["longest_empty_before_offset"]
    prior = next((s for s in pose_stages if gap and s["seq"] == first + gap - 1), None)
    authority, decisions = POSE["regional"](folder / "region.log")
    regional = [(at, feet, seq) for (who, seq), (at, _, _, feet) in authority.items() if who == actor]
    client = read(folder / "network-client.json")
    release = client["presses"][1]["upAtUnixMs"]
    if any("window" in e for e in trace["steps"] + trace["acks"]):
        transport["resumption"] = resumption(trace["steps"], trace["acks"], release)
    if "buffer" in transport and (gap or split_at_open or "resumption" in transport):
        slots = []
        fifo, applied, idle, snapshots, gateway = FIFO["regional"](folder / "region.log", actor, session, slots=slots)
        writes = [w for w in trace["walkWrites"] if w["message"] == 2 and w["actor"] == actor]
        require(all(w["component"] == client["walk_steps_type"] and not w.get("threw") for w in writes),
                "invalid input gap write")
        clock = walking["host_minus_predictor_clock_ms"]
        if gap:
            transport["input_gap"] = input_gap(first + gap, fifo, applied, gateway, writes,
                                               clock, trace.get("datagramWrites"))
        if split_at_open or "resumption" in transport:
            transport["delivery"] = repeat_delivery(trace["steps"], applied, actor, session)
        if "resumption" in transport:
            restart = restart_supply(transport["resumption"]["restarts"], trace["steps"], writes, fifo,
                                     applied, clock, positions["cut_removed_unix_ms"])
            restart["idle_substeps"] = len(idle.get(restart["head"] + 1, []))
            transport["restart_supply"] = restart
            if "walkFrames" in trace:
                start = FIFO["removal_bracket"](read(folder / "network.json"))
                at, last = next((at, n) for at, n in gateway if at >= start[0])
                writer = refill_writer(trace, start, [clock[0] - 1, clock[1] + 1], at, last, restart["head"])
                ack = callbacks[writer["pose_seq"]]
                require(int(ack["packet"]["tick"]) == writer["pose_tick"], "ambiguous refill pose")
                index = ack["packet"]["read"]["index"]
                require(0 <= index < len(history) and int(history[index]["tick"]) == writer["pose_tick"]
                        and int(history[index]["preparedUs"]) == int(ack["packet"]["preparedUs"]),
                        "unmatched restored read")
                writer["pose_quic"] = packetization(queue, history[index], clock)
                writer["server_progress"] = refill_packet_progress(queue[0], start, positions["cut_installed_unix_ms"])
                transport["refill_writer"] = writer
            down = client["presses"][1]["downAtUnixMs"]
            transport["return_start"] = return_start(trace["steps"], down, fifo, applied, clock, trace["sendCalls"])
            cadence = None
            arrival_bounds = None
            inbox = None
            if "turn" in client:
                cadence = MovementCadence(trace["steps"], trace["sendCalls"], transport["return_start"]["seq"],
                                          positions["cut_installed_unix_ms"] - clock[0])
                cadence.measure_feedback(trace["steps"], trace["acks"], fifo, applied, clock)
                transport["departure_batch"] = departure_batch(trace["steps"], trace["sendCalls"], down,
                                                                transport["return_start"]["seq"])
                transport["turn"] = turn_timing(client, trace["steps"], transport["return_start"])
                policy = transport["turn"].get("clock")
                if policy in ("deadline", "frame", "partial") or (policy == "wake" and "timer" in cadence.batches[0]):
                    transport["deadline"] = cadence.verify_deadline(policy, down)
                    street = client["presses"][0]
                    street_down, street_up = street["downAtUnixMs"], street["upAtUnixMs"]
                    if "firstFrameEndUnixMs" in client["observer"]:
                        frame_end = client["observer"]["firstFrameEndUnixMs"]
                        require(trace.get("walkFrames") and trace["walkFrames"][0][4] == frame_end <= street_down,
                                "outbound key precedes first recorded frame")
                    forward = [s for s in trace["steps"] if street_down <= s["atUnixMs"] < street_up and s["forward"] > 0]
                    require(len(forward) >= 2, "missing outbound movement")
                    outbound = MovementCadence(trace["steps"], trace["sendCalls"], int(forward[0]["seq"]),
                                               forward[-1]["doneUnixMs"])
                    transport["outbound_deadline"] = outbound.verify_deadline(policy, street_down)
                    if "walkFrames" in trace:
                        for name, run, press in (("deadline", cadence, down),
                                                 ("outbound_deadline", outbound, street_down)):
                            keys = [k for k in client["keys"] if k["name"] == "keydown" and k["atUnixMs"] == press]
                            require(len(keys) == 1 and keys[0]["trusted"] and keys[0]["bubbleUnixMs"] >= press,
                                    "missing frame key bracket")
                            key_end = keys[0]["bubbleUnixMs"]
                            credit = None
                            if "walkCredits" in trace or policy == "partial":
                                credit = start_credit(trace.get("walkCredits", []), run, press, key_end, policy)
                                transport[name]["credit"] = credit
                            transport[name]["frames"] = frame_window(trace["walkFrames"], run, key_end, credit)
                if policy == "paced":
                    require(all("pace" in c for c in trace["sendCalls"]), "missing pacing evidence")
                    cadence.verify_pacing()
                else:
                    require(not any("pace" in c for c in trace["sendCalls"]), "unexpected pacing evidence")
                transport["travel"] = return_travel(regional, client, cadence.first, clock, cadence.batches)
                half = transport["travel"]["half_meter"]
                if half:
                    if "walkFrames" in trace:
                        half["frame_slots"] = sustained_frame_slots(trace["walkFrames"], cadence,
                                                                    cadence.first + half["steps"] - 1)
                    half["stages"] = movement_stages(
                        cadence.first, half["steps"], down, trace["steps"], writes,
                        trace["datagramWrites"], gateway, fifo, applied, idle, clock)
                    half["idle_substeps"] = sum(s["idle_substeps_before"] for s in half["stages"][1:])
                    if transport["turn"].get("sampled_in_handler"):
                        require(transport["departure_batch"]["steps"] == 1, "multiple steps in key dispatch")
                    end = next(t for t, _, n in regional if n == half["stages"][-1]["seq"])
                    require(end < positions["cut_installed_unix_ms"], "half metre reached after cut")
                    ranges, possible, certain = FIFO["packet_ranges"](writes, gateway, clock[0], max(fifo.values()))
                    arrival_bounds = possible, certain
                    service_slots = slots
                    if "osage_input_cutoff=trace" in read(folder / "network.json").get("region_log_filter", ""):
                        batches = FIFO["inbox_batches"](folder / "region.log", actor, session, slots, ranges,
                                                        positions["cut_installed_unix_ms"])
                        inbox = batches, ranges
                        polls = {b["tick"]: b["cutoff_ms"] for b in batches}
                        service_slots = [(tick, index, *polls[tick], *slot)
                                         for tick, index, _, _, *slot in slots if tick in polls]
                        transport["inbox"] = {
                            "ticks": len(batches), "intents": batches[-1]["receipts"],
                            "max_poll_us": round(max(hi - lo for lo, hi in polls.values()) * 1000),
                        }
                    offers = {}
                    for write in writes:
                        earliest = write["atUnixMs"] + clock[0]
                        if earliest <= end:
                            for n in range(max(cadence.first, int(write["first"])), int(write["last"]) + 1):
                                offers.setdefault(n, earliest)
                    half["service_window"] = service_window(
                        service_slots, cadence.first, half["stages"][-1]["seq"], fifo, possible, certain,
                        offers=offers, transit_ms=profile["one_way_delay_ms"] - profile["jitter_ms"])
                    half["service_window"]["distances"] = service_distances(
                        half["service_window"], down + clock[1], end, clock, trace["steps"], trace["acks"], regional)
                    intervals = {"half": (down + clock[1], end),
                                 "before_cut": (down + clock[1], positions["cut_installed_unix_ms"]),
                                 "recovery": (positions["cut_removed_unix_ms"], release + clock[0])}
                    prepared = {tick: stamps[2] / 1000 for ((who, tick, lane, entity), stage), stamps in events.items()
                                if who == int(session) and lane == "state" and entity == 0 and stage == "offer"}
                    if inbox is not None:
                        for batch in batches:
                            batch["prepared_ms"] = prepared.get(batch["tick"])
                        transport["phase_sweep"] = phase_sweep(
                            batches, ranges, regional, intervals, clock, trace["steps"], trace["acks"], decisions,
                            cadence.first, transport["travel"]["contact_seq"], client["normalXZ"])
                        transport["credit_service"] = credit_replay(
                            batches, ranges, fifo, regional, intervals, clock, trace["steps"], trace["acks"],
                            decisions, prepared, cadence.first, transport["travel"]["contact_seq"],
                            int(positions["phases"][1]["press_to_crossing_input_seq"]), client["normalXZ"], split_ticks)
                        transport["credit_service"]["trace_sha256"] = walking["trace_sha256"]
                        movement, tick, _, _ = authority[actor, first]
                        transport["repeat_window"] = repeat_window(queue, movement, tick, history, trace["acks"])
                        transport["restart_timeline"] = restart_timeline(
                            restart["head"], transport["delivery"]["last_movement"], trace["steps"],
                            writes, possible, certain, fifo, {n: at for at, _, n in regional}, clock)
                    half["spacing"] = spaced_service(
                        slots, cadence.first, half["stages"][-1]["seq"], fifo, possible, certain,
                        regional, decisions, intervals, clock, trace["steps"], trace["acks"], prepared)
                    for mode in ("certain_idle_20", "possible_idle_20"):
                        projection = half["spacing"][mode]
                        projection["window"] = deferred_window(
                            projection["feedback"], trace["steps"], trace["acks"], trace["sendCalls"])
                    half["same_time"] = held_interval(down + clock[1], end, clock, trace["steps"],
                                                      trace["acks"], regional, client["normalXZ"], align=True,
                                                      fifo=fifo, arrivals=(possible, certain))
                if policy in ("bounded", "wake", "deadline", "frame", "partial"):
                    require(transport["departure_batch"]["pre_key_ms_lower"] <= 1000 / 60,
                            "first movement borrowed more than one step")
            transport["before_cut"] = held_interval(down + clock[1],
                                                    positions["cut_installed_unix_ms"], clock, trace["steps"],
                                                    trace["acks"], regional, client["normalXZ"], align=True,
                                                    fifo=fifo, cadence=cadence, arrivals=arrival_bounds, inbox=inbox,
                                                    writes=writes if arrival_bounds is not None else None)
            if inbox is not None:
                baseline = transport["phase_sweep"]["recorded"]
                for label, measured in (("half", half["same_time"]), ("before_cut", transport["before_cut"])):
                    require(all(measured[key] == value for key, value in baseline[label].items()),
                            "phase baseline differs from measured error")
    opening_ack = None
    drain = None
    if trace_drain:
        require(split_at_open and "restart_timeline" in transport and restart["remaining"] == 0,
                "missing full drain timeline")
        drain = restart["head"], fifo, arrival_bounds, recovery_replays(trace, restart["head"])
    if split_at_open:
        opened = [a["doneUnixMs"] for a in trace["acks"] if a["accepted"] and a["revision"] == "3" and a["open"]]
        require(opened, "missing accepted return opening")
        opening_ack = min(opened)
    simultaneous = same_time(positions["cut_removed_unix_ms"], release, walking["host_minus_predictor_clock_ms"],
                             trace["steps"], trace["acks"], regional,
                             client["normalXZ"] if "buffer" in transport else None, opening_ack,
                             align="resumption" in transport, drain=drain)
    if trace_drain:
        first_open = next(a for a in trace["acks"] if a["accepted"] and a["revision"] == "3"
                          and a["open"] and a["doneUnixMs"] == opening_ack)
        simultaneous["timed_drain"]["deadline"] = opening_deadline(
            simultaneous["horizontal_bounds_m"], positions["cut_removed_unix_ms"], clock, first_open,
            opening_signals(trace, client, first_open, first, decisions[3], clock, history, queue,
                            folder / "region.log", admission=fifo[first] if opening_wasm else None))
        timed = simultaneous["timed_drain"]
        timed["admissions"] = opening_admissions(timed["deadline"], trace["acks"], first, restart["head"],
                                                  fifo, regional, positions["cut_removed_unix_ms"], clock, profile)
        if opening_wasm:
            timed["projection"] = opening_replay(folder, manifest, opening_wasm, trace, first, restart["head"],
                                                  snapshots, regional, positions["cut_removed_unix_ms"], clock, timed,
                                                  transport["before_cut"]["horizontal_bounds_m"])
        else:
            timed.pop("bounds_m")
    receipt = {
        "visit": row, "sender": arm, "profile": profile, "actor": actor, "session": session,
        "same_time": simultaneous, **transport,
        "max_datagram_reads": depths.pop(), "ack_for_step_preceding_longest_gap": prior,
        "served_assets": assets, "server_sha256": digest(server), "manifest_sha256": manifest.stem,
        "last_stale_ack": stale[-1] if stale else None, "callbacks": pose_stages,
        "oracle_sha256": {name: digest(HERE / name) for name in (*ORACLES, Path(__file__).name)},
    }
    if "turn" in transport:
        check_timed_publication(receipt)
    return receipt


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
    fifo, applied, *_ = FIFO["regional"](folder / "region.log", client["actor"], client["sessions"]["walker"])
    stages = recovery(poses["cut_removed_unix_ms"], court["samples"], stable, fifo, applied,
                      walking["host_minus_predictor_clock_ms"])
    start, end = net["probe_start_ns"], net["probe_end_ns"]
    require(net["clock"] == "time.monotonic_ns on the local Linux host"
            and net["start_ns"] <= start < net["outage"]["installed_ns"] < net["outage"]["removed_ns"] < end,
            f"{folder}: invalid probe clock")
    row = {
        "visit": folder.name, "recovery": stages,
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


def compare_transports(ordinary, candidate, kind="reader"):
    baseline, experiment = PAIR_ARMS[kind]
    expected = (1, 8) if kind == "reader" else (1, 1)
    require((ordinary["max_datagram_reads"], candidate["max_datagram_reads"]) == expected,
            f"expected {expected} outstanding reads")
    require(("quic_backlog" in ordinary) == ("quic_backlog" in candidate), "inconsistent DATAGRAM trace coverage")
    for field in ("sender", "profile", "served_assets", "server_sha256", "manifest_sha256"):
        require(ordinary[field] == candidate[field], f"transport pair differs in {field}")
    buffers = [r.get("buffer", {}) for r in (ordinary, candidate)]
    short = kind in SHORT_PAIRS
    require(("repeat_pressure" in ordinary) == (kind in ("resume", *TURN_PAIRS)) and ("repeat_pressure" in candidate) == short,
            "unexpected repeat policy")
    thresholds = [arm.get("resumption", {}).get("threshold") for arm in (ordinary, candidate)]
    expected_thresholds = {"resume": [0, 24], **dict.fromkeys(TURN_PAIRS, [0, 0])}
    require(thresholds == expected_thresholds.get(kind, [None, None]), "unexpected resume thresholds")
    idle = [arm.get("resumption", {}).get("confirmed_idle") for arm in (ordinary, candidate)]
    single = [arm.get("resumption", {}).get("single_neutral", False) for arm in (ordinary, candidate)]
    require(single == [False, False] or (kind == "frame" and single == [True, True]),
            "unmatched neutral policy")
    if "turn" in ordinary or "turn" in candidate:
        require(kind in TURN_PAIRS and "turn" in ordinary and "turn" in candidate
                and ordinary["turn"]["target_ms"] == candidate["turn"]["target_ms"],
                "unmatched return timing")
    policies = [r.get("turn", {}).get("clock") for r in (ordinary, candidate)]
    require(policies == (list(PAIR_ARMS[kind]) if kind in CLOCK_PAIRS else [None, None]),
            "unexpected movement clocks")
    if kind in TURN_PAIRS:
        require(idle == [kind != "idle", True], "unexpected idle policy")
    else:
        require(not any(idle), "unexpected idle suppression")
    coverage = {}
    if kind == "partial":
        require(all("credit" in arm.get(leg, {}) for arm in (ordinary, candidate)
                    for leg in ("deadline", "outbound_deadline")), "missing fractional credit evidence")
        for name, leg in (("street", "outbound_deadline"), ("return", "deadline")):
            left, right = ordinary[leg], candidate[leg]
            coverage[name] = {
                "partial_control": not left["immediate"],
                "partial_treatment": not right["immediate"],
                "frame_supplied_first_step": right["credit"]["first_source"] in ("frame-entry", "frame-exit"),
                "first_sample_delta_ms": (right["credit"]["key_to_first_sample_ms"]
                                          - left["credit"]["key_to_first_sample_ms"]),
            }
    if kind in ("frame", "partial"):
        require(all("frames" in arm.get(leg, {}) for arm in (ordinary, candidate)
                    for leg in ("deadline", "outbound_deadline")), "missing frame evidence")
    if kind in ("deadline", "frame", "partial"):
        require("deadline" in ordinary and "deadline" in candidate, "missing timer evidence")
    if short:
        require(ordinary["sender"] == "single" and all(b.get("arm") == "short" for b in buffers)
                and buffers[0]["empty_available_bytes"] == buffers[1]["empty_available_bytes"],
                "deferral requires matching short buffers and single prefixes")
    elif kind == "queue":
        require([b.get("arm") for b in buffers] == ["default", "short"]
                and len({b["capacity_bytes"] - b["empty_available_bytes"] for b in buffers}) == 1,
                "unexpected buffer pair")
    else:
        require(buffers[0].get("arm") == buffers[1].get("arm"), "reader pair changed buffer")
    control, treatment = ordinary["visit"], candidate["visit"]
    first, second = sorted((control, treatment), key=lambda r: r["probe_monotonic_ns"][0])
    ordered(first, second)
    return {
        "order": [first["visit"], second["visit"]],
        f"{experiment}_minus_{baseline}": compare(control, treatment),
        **({"partial_starts": coverage} if coverage else {}),
        **({"turn_skew_ms": {k: candidate["turn"][k] - ordinary["turn"][k]
                             for k in ("issued_ms", "event_ms", "delivered_ms")}} if "turn" in ordinary else {}),
        baseline: ordinary, experiment: candidate,
    }


def repeat_delivery(steps, applied, actor, session):
    """The regional FIFO replay has already checked every substep from sequence one."""
    require(steps and all((s["actor"], s["session"]) == (actor, session) for s in steps),
            "missing or foreign walking steps")
    first = int(steps[0]["seq"])
    require(all(int(s["seq"]) == first + i for i, s in enumerate(steps)), "prediction sequence gap")
    moving = [int(s["seq"]) for s in steps if s["forward"] or s["right"]]
    require(moving and moving[-1] in applied, "region did not apply the last movement")
    end = int(steps[-1]["seq"])
    return {"first": first, "last": end, "last_movement": moving[-1],
            "applied_through": min(end, max(applied)), "trailing_idle_unapplied": max(0, end - max(applied))}


def transport_pair(matrix, server, manifest, capture_root, *, kind):
    arms = []
    walking = kind in SHORT_PAIRS
    for name in PAIR_ARMS[kind]:
        folder = matrix / f"{kind}-{name}"
        arms.append(page_publication(folder, server, manifest, capture_root, split_at_open=walking))
    return compare_transports(*arms, kind=kind)


def compare_departures(now, settled, kind="idle"):
    """Compare matched idle policies at two commanded turn-to-key intervals."""
    modes = PAIR_ARMS[kind]
    require(now["order"] == settled["order"][::-1], "expected opposite idle orders")
    visits = []
    effects = {}
    for mode in modes:
        a, b = now[mode], settled[mode]
        require([r.get("turn", {}).get("target_ms") for r in (a, b)] == [0, 1000],
                "expected immediate and settled departures")
        for field in ("server_sha256", "manifest_sha256", "served_assets", "profile", "sender"):
            require(a[field] == b[field], f"departure pairs differ in {field}")
        visits.extend((a["visit"], b["visit"]))
        # A difference of uncertain distances spans opposite endpoints.
        def difference(phase):
            early, late = a[phase]["p95_m"], b[phase]["p95_m"]
            return [late[0] - early[1], late[1] - early[0]]
        effects[mode] = {
            "before_cut_p95_m": difference("before_cut"),
            "recovery_p95_m": difference("same_time"),
            "fifo_wait_ms": b["return_start"]["fifo_to_application_ms"] - a["return_start"]["fifo_to_application_ms"],
        }
    visits.sort(key=lambda v: v["probe_monotonic_ns"][0])
    for first, second in zip(visits, visits[1:]):
        ordered(first, second)
    return {"settled_minus_now": effects, "now": now, "settled": settled}


def neutral_profile(steps, outbound, returning):
    """Separate history already present at capture from the two recorded departures."""
    before = [s for s in steps if int(s["seq"]) <= returning]
    require(before and int(before[-1]["seq"]) == returning and outbound < returning,
            "missing neutral history")
    start = int(before[0]["seq"])
    require(start <= outbound and all(int(s["seq"]) == start + i for i, s in enumerate(before)),
            "incomplete neutral history")

    def moving(s):
        return bool(s["forward"] or s["right"])

    out = outbound - start
    require(moving(before[out]) and moving(before[-1]), "expected two moving departures")
    stop = len(before) - 1
    while stop > out and not moving(before[stop - 1]):
        stop -= 1
    neutral = before[stop:-1]
    result = {"neutral_steps": len(neutral), "unchanged_foot": sum(s["before"] == s["after"] for s in neutral)}
    signatures = [(s["heading"], s["run"]) for s in neutral]
    result["neutral_runs"] = sum(i == 0 or value != signatures[i-1] for i, value in enumerate(signatures))
    for label, step in (("capture", before[0]), ("outbound", before[out]),
                        ("stop", neutral[0] if neutral else None), ("return", before[-1])):
        if step is None:
            continue
        n = int(step["seq"])
        pending = n - 1 - int(step["window"]["applied"])
        require(0 <= pending < 48 and pending + 1 == step["window"]["pending"], "invalid pending history")
        result[label] = dict(seq=n, pending_before=pending)
    return result


def departure_match(left, right):
    """Only compare releases at an unambiguous common regional queue depth."""
    a, b = left["queued"], right["queued"]
    matched = a == b and a[0] == a[1]
    result = dict(control=left, extended=right, matched=matched)
    if matched:
        for key in ("before_cut", "recovery"):
            x, y = left[key], right[key]
            result[key + "_delta_m"] = [y[0] - x[1], y[1] - x[0]]
    return result


def release_departures(matrix, server, manifest, capture_root, *, opening_wasm=None):
    """Rebuild the four visits independently of archived publication summaries."""
    cohort = {}
    seen = set()
    clocks = ("frame", "wake")
    visits = {clock: {} for clock in clocks}
    for extended in clocks:
        root = matrix / extended
        report = read(root / "paired-trials.json")
        require(report["comparison"] == "frame-pair" and report["pressure_arm"] == extended
                and report["turn_ms"] == 0 and report["compare_release"] is True
                and report["compare_coalesce"] is True and report["trace_values"] is True
                and report["reserve_pairs"] == 3 and report["hold_bytes"] == 1024
                and len(report["trials"]) == 2, "unexpected release pair")
        for key in ("assets", "probe_files_sha256", "audit_files_sha256", "scenario_sha256", "observer_sha256"):
            require(cohort.setdefault(key, report[key]) == report[key], "release sources differ")
        require(report["server_sha256"] == digest(server) and report["manifest_sha256"] == digest(manifest),
                "release server or manifest changed")
        for i, (clock, trial) in enumerate(zip(clocks, report["trials"]), 1):
            folder = root / f"frame-{clock}"
            require(trial["complete"] and trial["order"] == i and trial["name"] == trial["directory"] == folder.name
                    and trial["trace_sha256"] == digest(folder / "network-trace.json")
                    and trial["network_sha256"] == digest(folder / "network.json")
                    and trial["trace_sha256"] not in seen, "wrong or repeated release visit")
            seen.add(trial["trace_sha256"])
            data = page_publication(folder, server, manifest, capture_root, split_at_open=True, trace_drain=True,
                                    opening_wasm=opening_wasm)
            single = data["resumption"].get("single_neutral", False)
            require(single is report.get("single_neutral", False) and single is cohort.setdefault("single", single)
                    and data["turn"]["clock"] == clock and data["turn"]["target_ms"] == 0
                    and data["resumption"]["confirmed_idle"] and data["resumption"]["threshold"] == 0,
                    "release clock or idle mode changed")
            for key in ("served_assets", "profile", "sender"):
                require(data[key] == cohort.setdefault(key, data[key]), "release visits differ")
            trace = read(folder / "network-trace.json")
            presses = read(folder / "network-client.json")["presses"]
            outbound = next(int(s["seq"]) for s in trace["steps"] if s["forward"] > 0
                            and presses[0]["downAtUnixMs"] <= s["atUnixMs"] < presses[0]["upAtUnixMs"])
            before = data["before_cut"]
            profile = neutral_profile(trace["steps"], outbound, data["return_start"]["seq"])
            visits[clock][clock == extended] = dict(
                trace=trial["trace_sha256"], single_neutral=single, history=profile,
                queued=before["cadence"]["batches"][0]["queued"], delivery=before["delivery_counts"],
                before_cut=before["p95_m"], recovery=data["same_time"]["p95_m"],
                drain=data["same_time"]["drain"], timed_drain=data["same_time"]["timed_drain"],
                replay_oracle_sha256=digest(HERE / "check-door-held.py"),
                clock_oracle_sha256=digest(HERE / "check-door-datagram-clock.py"))
    return {clock: departure_match(pair[False], pair[True]) for clock, pair in visits.items()}


def turn_matrix(matrix, server, manifest, capture_root, *, kind="idle"):
    prefix = "turn" if kind == "idle" else kind
    pairs = [transport_pair(matrix / f"{prefix}-{time}", server, manifest, capture_root, kind=kind)
             for time in ("now", "settled")]
    return compare_departures(*pairs, kind=kind)


def summarize(matrix, server, manifest, capture_root=HERE):
    server_sha = digest(server)
    require(manifest.stem == digest(manifest), "manifest does not match its address")
    drivers = {key: digest(capture_root / name) for key, name in DRIVERS.items()}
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
    parser.add_argument("--capture-root", type=Path, default=HERE,
                        help="worlds/ville-paris directory of the source revision used for capture")
    parser.add_argument("--opening-wasm", type=Path, help="replay open-panel motion with the captured collision module")
    mode = parser.add_mutually_exclusive_group()
    for kind in CLOCK_PAIRS:
        mode.add_argument(f"--{kind}-matrix", dest="reducer", action="store_const",
                          const=partial(turn_matrix, kind=kind),
                          help=f"compare {kind}-now and {kind}-settled pairs in opposite orders")
    mode.add_argument("--release-departures", dest="reducer", action="store_const", const=release_departures,
                      help="compare two pressure-release pairs at matched return queue depths")
    mode.add_argument("--turn-matrix", dest="reducer", action="store_const", const=turn_matrix,
                      help="compare turn-now and turn-settled idle pairs in opposite orders")
    mode.add_argument("--page-publication", dest="reducer", action="store_const", const=page_publication,
                      help="read one instrumented page WebTransport visit instead of a matrix")
    for kind, (control, treatment) in PAIR_ARMS.items():
        mode.add_argument(f"--{kind}-pair", dest="reducer", action="store_const",
                          const=partial(transport_pair, kind=kind),
                          help=f"compare {kind}-{control} and {kind}-{treatment} in either order")
    parser.set_defaults(reducer=summarize)
    args = parser.parse_args()
    if args.opening_wasm and args.reducer is not release_departures:
        parser.error("--opening-wasm requires --release-departures")
    options = dict(opening_wasm=args.opening_wasm) if args.opening_wasm else {}
    result = args.reducer(args.matrix, args.server, args.manifest, args.capture_root, **options)
    args.output.write_text(json.dumps(result, indent=2, allow_nan=False) + "\n")
