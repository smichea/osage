# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare finite queues under same-tick pose copies and intact offer reversal."""

from functools import lru_cache


def enqueue(queue, record, charges, capacity):
    """Oldest first. Payload and record cost both consume space."""
    if charges[record] > capacity:
        raise ValueError("record exceeds capacity")
    used = sum(charges[i] for i in queue) + charges[record]
    cut = 0
    while used > capacity:
        used -= charges[queue[cut]]
        cut += 1
    return queue[cut:] + (record,), queue[:cut]


def histories(rows, pending, charge, capacity, extra, shifted, delivered=()):
    paths = _paths(rows, pending, charge, capacity, extra, shifted, delivered, reverse=False)
    if paths is None:
        return None
    return {path[:4] for path in paths}


def _paths(rows, pending, charge, capacity, extra, shifted, delivered, *, reverse, fixed_bytes=False, reuse=None):
    """Replay through an empty snapshot, keeping frame opportunities fixed.

    Each row samples the constructed frame count, then free space, then
    offers its payload. The current space snapshot can fall anywhere
    between two consecutive frame counters. The last row brackets it.
    """
    base = {i: size + charge for i, size in enumerate(pending, -len(pending))}
    base.update({i: row["bytes"] + charge for i, row in enumerate(rows[:-2])})
    if reverse and (extra or shifted):
        raise ValueError("intact reversal cannot repack records")
    trial = {**base, 0: base[0] + extra - shifted, 1: base[1] + shifted}
    if trial[0] <= charge or shifted < 0 or extra < 0:
        raise ValueError("invalid repacking")
    start = tuple(range(-len(pending), 0))
    empty = rows[0]["available"] + sum(base[i] for i in start)

    # Only the reversed pair can transfer spare payload. Instrument the
    # identical decision point on both the expire and the reuse branch.
    if reuse is not None and (not fixed_bytes or not reverse or base[0] <= base[1]):
        raise ValueError("reuse requires an intact smaller-first reversal")

    @lru_cache(maxsize=None)
    def advance(i, queue, before, after, repeat, limits=None, credit=False):
        if not repeat and before > len(queue):
            return None
        record = 1 - i if repeat and reverse and i < 2 else i
        charges = trial if repeat else base
        sent = []
        tested = None
        for offset in range(before + after + 1):
            # Enqueue between the two runs of construction opportunities.
            # An offer by itself consumes no service and cannot renew credit.
            if offset == before:
                queue, lost = enqueue(queue, record, charges, capacity)
            if offset == before + after:
                break
            if not queue and not repeat:
                return None
            head = queue[0] if queue else None
            original = limits[offset] if limits is not None else None
            fits = head is not None and (original is None or charges[head] <= base[original])
            if credit and original == 1 and head == 0:
                tested = offset
                fits = reuse
            sent.append(head if fits else None)
            if fits:
                queue = queue[1:]
            credit = reuse is not None and original == 0 and sent[-1] == 1
        return queue, frozenset(lost), tuple(sent), tested

    def mask(ids):
        return int(0 in ids) + 2 * int(1 in ids)

    def counters(i):
        return range(rows[i]["packetized"], rows[i + 1]["packetized"] + 1)

    # Count at the space reading, paired queue, trial queue, differences
    # in discards, and evicted moving parts under each schedule.
    states = {(c, start, start, frozenset(), frozenset(), 0, 0, (), None) for c in counters(0)}
    for i in range(len(rows) - 2):
        following = set()
        for count, plain, copied, added, spared, original, changed, events, decision in states:
            # Packet construction after reading space and before enqueue.
            for offer in range(count, rows[i + 1]["packetized"] + 1):
                for next_count in counters(i + 1):
                    before, after = offer - count, next_count - offer
                    step = advance(i, plain, before, after, False)
                    if step is None:
                        continue
                    tail, lost, sent, _ = step
                    if not lost.isdisjoint(delivered):
                        continue
                    if empty - sum(base[j] for j in tail) != rows[i + 1]["available"]:
                        continue
                    rank = count - rows[0]["packetized"]
                    credit = reuse is not None and bool(events) and events[-1] == (rank, 0, 1)
                    other, evicted, offered, tested = advance(
                        i, copied, before, after, True, sent if fixed_bytes else None, credit)
                    attempt = decision if tested is None else rank + tested + 1
                    trace = events
                    if reverse:
                        trace += tuple((rank + offset, old, new)
                                       for offset, (old, new) in enumerate(zip(sent, offered), 1)
                                       if old != new or old in (0, 1))
                    # Compare record identities, even when a later eviction
                    # brings both queues back to the same length.
                    a, b = added | evicted, spared | lost
                    following.add((next_count, tail, other, a - b, b - a,
                                   original | mask(lost), changed | mask(evicted), trace, attempt))
        states = following
        if not states:
            return set()
    # A shorter first part may spare an older record. Do not silently
    # select only those histories where the trial drained with the control.
    if not reverse and any(copied for _, _, copied, *_ in states):
        return None
    return {(added, spared, original, changed, events, copied, decision)
            for _, plain, copied, added, spared, original, changed, events, decision in states if not plain}


def opportunity_windows(rows, ranks):
    """Bracket fixed opportunities between adjacent counter samples."""
    start = rows[0]["packetized"]
    prepared = rows[0]["prepared_us"]
    result = {}
    for previous, current in zip(rows, rows[1:]):
        for n in range(previous["packetized"] - start + 1, current["packetized"] - start + 1):
            if n in ranks:
                result[n] = [previous["before_us"] - prepared, current["send_us"] - prepared]
    if result.keys() != ranks:
        raise ValueError("unbracketed construction opportunity")
    return result


def reverse_offers(rows, pending, charge, capacity, delivered=(), *, fixed_bytes=False, reuse=None):
    """Use construction opportunity numbers relative to the first counter."""
    if any(rows[0].get(key) != rows[1].get(key) for key in ("tick", "prepared_us")):
        raise ValueError("cannot reverse different publications")
    margin = capacity - sum(pending) - charge * (len(pending) + 2) - sum(r["bytes"] for r in rows[:2])
    report = dict(offer_order=[1, 0], trial_bytes=[rows[1]["bytes"], rows[0]["bytes"]],
                  margin_bytes=margin, guarded_reverse=margin >= 0)
    paths = _paths(rows, pending, charge, capacity, 0, 0, delivered, reverse=True, fixed_bytes=fixed_bytes, reuse=reuse)
    if not paths:
        return dict(report, status="no_match")
    comparisons = []
    for added, spared, original, changed, events, remaining, decision in paths:
        before = {old: n for n, old, _ in events if old is not None}
        after = {new: n for n, _, new in events if new is not None}
        retained = after.keys() | set(remaining)
        if before.keys() - retained != added or retained - before.keys() != spared:
            raise ValueError("construction and eviction identities disagree")
        for record in (0, 1):
            bit = 1 << record
            if (record in before) == bool(original & bit) or (record in retained) == bool(changed & bit):
                raise ValueError("missing or duplicate record outcome")
        comparisons.append(dict(
            pending_at_drain=list(remaining),
            additional_evictions=sorted(added), spared_evictions=sorted(spared),
            pose=[before.get(1), after.get(1)], sibling=[before.get(0), after.get(0)],
            other_shifts=[[i, before[i], after[i]] for i in sorted(before.keys() & after.keys())
                          if i not in (0, 1) and before[i] != after[i]],
        ))
        if reuse is not None:
            comparisons[-1]["reuse_at"] = decision
    # Canonical ordering for the hashed admission report. Equivalent
    # histories can agree even if the split of work around an offer differs.
    comparisons.sort(key=lambda c: tuple(-1 if n is None else n for n in c["pose"] + c["sibling"])
                     + (c["additional_evictions"], c["spared_evictions"], c["other_shifts"], c["pending_at_drain"], c.get("reuse_at") or 0))
    if "prepared_us" in rows[0] and "before_us" in rows[0]:
        ranks = {n for c in comparisons for n in c["pose"] + c["sibling"] if n is not None}
        windows = opportunity_windows(rows, ranks)
        report["opportunity_from_preparation_us"] = {str(n): window for n, window in windows.items()}
        for comparison in comparisons:
            a, b = comparison["pose"]
            if a is None or b is None:
                continue
            earlier, later = windows[min(a, b)], windows[max(a, b)]
            low = max(0, later[0] - earlier[1])
            high = later[1] - earlier[0] if a != b else 0
            comparison["pose_advance_us"] = [low, high] if a >= b else [-high, -low]
    if any(c["pending_at_drain"] for c in comparisons):
        return dict(report, status="trial_pending", through_control_drain=comparisons)
    return dict(report, status="matched", comparisons=comparisons)


def hold_profiles(rows, pending, charge, capacity, delivered=()):
    """Bound a single transfer between consecutive paired opportunities.

    Both extreme policies share every queue transition up to the test.
    The original two records cannot produce a second test, so conditioning
    their outcomes on that one gap covers every inclusive hold lifetime.
    """
    cases = []
    attempts = []
    for reuse in (False, True):
        report = reverse_offers(rows, pending, charge, capacity, delivered,
                                fixed_bytes=True, reuse=reuse)
        if report["status"] == "no_match":
            return {"status": "no_match"}
        outcomes = report.get("comparisons", report.get("through_control_drain"))
        attempts.append({case["reuse_at"] for case in outcomes})
        for case in outcomes:
            rank = case["reuse_at"]
            if rank is None and reuse:
                continue
            action = "unavailable" if rank is None else ("reused" if reuse else "expired")
            cases.append(dict(action=action, **case))
    if attempts[0] != attempts[1]:
        raise ValueError("reuse changed eligibility before the decision")
    ranks = attempts[0] - {None}
    windows = opportunity_windows(rows, ranks | {n - 1 for n in ranks})
    gaps = {}
    cuts = {0}
    for n in sorted(ranks):
        first, second = windows[n - 1], windows[n]
        low, high = max(0, second[0] - first[1]), second[1] - first[0]
        if high < low:
            raise ValueError("construction clock regression")
        gaps[n] = [low, high]
        cuts.update((low, high))

    # Integer microseconds. At the upper bound reuse is certain. Zero
    # lifetime can still admit simultaneous constructions.
    profiles = []
    starts = sorted(cuts)
    for start, stop in zip(starts, starts[1:] + [None]):
        selected = []
        for i, case in enumerate(cases):
            rank = case["reuse_at"]
            if (rank is None or (case["action"] == "reused" and start >= gaps[rank][0])
                    or (case["action"] == "expired" and start < gaps[rank][1])):
                selected.append(i)
        active = [cases[i] for i in selected]
        actions = sorted({case["action"] for case in active})

        def bounds(field):
            counts = [len(case[field]) for case in active]
            return [min(counts), max(counts)]

        profiles.append(dict(from_us=start, through_us=None if stop is None else stop - 1,
                             actions=actions, cases=selected,
                             additional_evictions=bounds("additional_evictions"),
                             spared_evictions=bounds("spared_evictions"),
                             pending_at_drain=bounds("pending_at_drain")))
    return dict(status="bounded", spare_bytes=rows[0]["bytes"] - rows[1]["bytes"],
                gap_us={str(n): gap for n, gap in gaps.items()}, cases=cases, profiles=profiles)


def finite_replay(samples, first, fit, extra=32, shifted=57, limit=1410):
    """Condition on a two-part publication and a pose in its second part."""
    if not fit or "offered" not in first:
        return None
    start = first["offered"] - 1
    initial = samples[0]["available"]
    capacity = next((n for n in (8192, 1 << 20) if 0 < n - initial <= 128), None)
    if capacity is None or start + 3 >= len(samples):
        return None
    # Reconstruct only accepted payloads. No receipt or future loss enters
    # the decision to leave enough room for both records without eviction.
    accepted = [row for i, row in enumerate(samples[:start])
                if samples[i + 1]["accepted_before"] > row["accepted_before"]]
    previous = accepted[len(accepted) - fit["pending_records"]:]
    pending = [row["bytes"] for row in previous]
    if len(pending) != fit["pending_records"] or sum(pending) != fit["pending_payload_bytes"]:
        raise ValueError("inconsistent FIFO suffix")
    charge = fit["record_cost_bytes"]
    pair = samples[start:start + 2]
    if pair[1]["tick"] != first["tick"] or samples[start + 2]["tick"] == first["tick"]:
        return None
    room = capacity - sum(pending) - charge * len(pending)
    margin = room - sum(r["bytes"] + charge for r in pair) - extra
    sizes = [pair[0]["bytes"] + extra - shifted, pair[1]["bytes"] + shifted]
    if min(sizes) <= 0 or max(sizes) > limit:
        return None
    result = dict(pending_bytes=pending, copy_bytes=extra, capacity_bytes=capacity,
                  shifted_bytes=shifted, trial_bytes=sizes, limit=limit,
                  margin_bytes=margin, guarded_copy=margin >= 0)
    # A missing drain or unsupported observation cannot prove safety.
    end = next((i for i in range(start + 2, len(samples) - 1)
                if samples[i]["available"] == initial), None)
    if end is None:
        return dict(result, status="no_drain")
    rows = samples[start:end + 2]
    if any(not row["available"] or row["accepted_before"] != first["accepted_before"] + i
           for i, row in enumerate(rows[:-1])):
        return dict(result, status="incomplete")
    delivered = {i for i, sample in enumerate(previous + rows[:-2], -len(previous))
                 if sample.get("confirmed_read")}
    result["reverse"] = reverse_offers(rows, pending, charge, capacity, delivered)
    result["reverse_fixed_bytes"] = reverse_offers(rows, pending, charge, capacity, delivered, fixed_bytes=True)
    if "prepared_us" in first and "before_us" in first and pair[0]["bytes"] > pair[1]["bytes"]:
        result["reverse_hold"] = hold_profiles(rows, pending, charge, capacity, delivered)
    outcomes = histories(rows, pending, charge, capacity, extra, shifted, delivered)
    if outcomes is None:
        return dict(result, status="trial_pending")
    if not outcomes:
        return dict(result, status="no_match")

    def bounds(values):
        return [min(values), max(values)]

    # Record numbers are relative to the first moving part. An entire
    # evicted datagram also takes its unrelated components with it.
    def compare(arm):
        # The second part carries the original. Repacking exposes the
        # boundary component to the fate of the second part instead.
        return dict(
            pose_rescued=bounds([int(o & 2 != 0 and c != 3) for _, _, o, c in arm]),
            pose_lost=bounds([int(o & 2 == 0 and c == 3) for _, _, o, c in arm]),
            shifted_lost=bounds([int(shifted > 0 and o & 1 == 0 and c & 2 != 0) for _, _, o, c in arm]),
            shifted_saved=bounds([int(shifted > 0 and o & 1 != 0 and c & 2 == 0) for _, _, o, c in arm]),
        )

    repeat = compare(outcomes)
    guarded = repeat if result["guarded_copy"] else {key: [0, 0] for key in repeat}
    return dict(result, status="matched", offers_to_empty=end - start,
                repeat=repeat, guarded=guarded,
                additional_evictions=bounds([len(a) for a, _, _, _ in outcomes]),
                spared_evictions=bounds([len(b) for _, b, _, _ in outcomes]),
                at_risk=sorted(set().union(*(a for a, _, _, _ in outcomes))),
                eviction_masks=sorted([list(p) for p in {(o, c) for _, _, o, c in outcomes}]))
