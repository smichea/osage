# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Bound ordinary DATAGRAM losses when the outbox writer adds a walking notice."""
import argparse
import json
from pathlib import Path
import runpy

FIFO = runpy.run_path(str(Path(__file__).with_name("walk_datagram_fifo.py")))


def independent(rows, pending, charge, capacity, payload, samples, admission, *, attachments=None):
    """Offer one notice between ordinary sends, holding construction slots fixed."""
    if len(rows) < 2 or not pending or charge < 0 or payload <= 0:
        raise ValueError("invalid independent notice")
    start = tuple(range(-len(pending), 0))
    costs = dict(zip(start, (n+charge for n in pending)))
    costs.update({i: row["bytes"]+charge for i, row in enumerate(rows[:-1])})
    costs["notice"] = payload+charge
    empty = rows[-1]["available"]
    initial = rows[0]["packetized"]

    def used(queue):
        return sum(costs[n] for n in queue)

    if not (0 < empty <= capacity and rows[0]["before_us"] > admission
            and used(start)+costs["notice"] <= capacity
            and all(a["after_us"] <= b["before_us"] and a["packetized"] <= b["packetized"]
                    for a, b in zip(rows, rows[1:]))):
        raise ValueError("invalid independent queue window")

    # The counter precedes the space reading. Construction can also occur
    # after that reading but before enqueue. Retain every compatible order.
    def paths():
        states = {(start, initial, ())}
        for i, row in enumerate(rows):
            following = set()
            high = min(n for begin, _, n in samples if begin > row["send_us"])
            lower = max(n for _, end, n in samples if end < row["send_us"])
            for queue, count, history in states:
                for space in range(max(count, row["packetized"]), min(count+len(queue), high)+1):
                    remaining = queue[space-count:]
                    if empty-used(remaining) != row["available"]:
                        continue
                    if i == len(rows)-1:
                        yield history + ((queue, None, ()),)
                        continue
                    upper = min(rows[i+1]["packetized"], min(
                        n for begin, _, n in samples if begin > row["after_us"]))
                    for offer in range(max(space, lower), min(count+len(queue), upper)+1):
                        before = queue[:offer-count]
                        after, evicted = FIFO["enqueue"](queue[offer-count:], i, costs, capacity)
                        following.add((after, offer, history+((before, i, evicted),)))
            states = following

    def replay(history, priority, fixed):
        queue = start + ("notice",)
        rank = initial
        at = None
        lost, original = set(), set()
        shifted = 0
        for slots, offer, removed in history:
            original.update(removed)
            for slot in slots:
                rank += 1
                index = queue.index("notice") if priority and "notice" in queue else 0
                if not queue or fixed and costs[queue[index]] > costs[slot]:
                    shifted += 1
                    continue
                chosen = queue[index]
                shifted += chosen != slot
                if chosen == "notice":
                    at = rank
                queue = queue[:index]+queue[index+1:]
            if offer is not None:
                queue, evicted = FIFO["enqueue"](queue, offer, costs, capacity)
                lost.update(evicted)
        def size(ids):
            return sum(costs[n]-charge for n in ids if n != "notice")
        return (at or 0, "constructed" if at else "evicted" if "notice" in lost else "pending",
                size(lost-original), size(original-lost), size(queue), shifted)

    controls = set(paths())
    if not controls:
        raise ValueError("no compatible independent history")
    result = {}
    for service, fixed in (("records", False), ("bytes", True)):
        for policy, priority in (("fifo", False), ("priority", True)):
            outcomes = []
            for rank, status, extra, spared, waiting, shifted in sorted(
                    {replay(path, priority, fixed) for path in controls}):
                outcome = dict(status=status, displaced_bytes=extra, spared_bytes=spared,
                               pending_bytes=waiting, changed_slots=shifted)
                if rank:
                    lo = max(admission, max(begin for begin, _, n in samples if n < rank))
                    hi = min(end for _, end, n in samples if n >= rank)
                    if hi < lo:
                        raise ValueError("inverted independent construction")
                    outcome.update(rank=rank-initial, construction_us=[lo-admission, hi-admission])
                outcomes.append(outcome)
            result[service+"_"+policy] = outcomes
    report = dict(pending=len(start), payload=payload, histories=len(controls), policies=result)
    if attachments is not None:
        # Keep the original service slots and verify that charging the
        # additional bytes never changes which ordinary record is evicted.
        def check(history, index):
            enlarged = {**costs, index: costs[index]+payload}
            queue = start
            if sum(enlarged[n] for n in start) > capacity:
                return "overflow"
            for slots, offer, removed in history:
                if index in slots:
                    return "constructed"
                queue = queue[len(slots):]
                if offer is not None:
                    queue, evicted = FIFO["enqueue"](queue, offer, enlarged, capacity)
                    if evicted != removed:
                        return "displaced"
                    if index in evicted:
                        return "evicted"
            return "pending"

        report["attachments"] = {}
        for name, carrier in attachments.items():
            if name == "construction":
                # Hold the notice outside the queue until an ordinary record
                # is selected. Never condition that choice on a browser read.
                choices = {next((n for slots, _, _ in h for n in slots if n in carrier), None)
                           for h in controls}
                if len(choices) > 1:
                    report["attachments"][name] = dict(outcomes=["ambiguous"], choices=sorted(
                        n for n in choices if n is not None), missing=None in choices)
                    continue
                chosen = choices.pop()
                carrier = carrier.get(chosen)
            if carrier is None:
                report["attachments"][name] = dict(outcomes=["no_fit"])
                continue
            index = carrier["index"]
            if index not in costs or costs[index]-charge+payload > carrier["limit"]:
                raise ValueError("invalid attachment size")
            outcomes = ["constructed"] if name == "construction" else sorted({check(h, index) for h in controls})
            report["attachments"][name] = dict(carrier, outcomes=outcomes)
    return report


def histories(rows, pending, charge, capacity, payload, *, guarded=False, fixed_bytes=False,
              priority=False, append=None, retire=None):
    """Compare the original record order, a separate notice and either a copy or an attachment."""
    if len(rows) < 4:
        raise ValueError("missing pair or drain samples")
    costs = {i: size + charge for i, size in enumerate(pending, -len(pending))}
    costs.update({i: row["bytes"] + charge for i, row in enumerate(rows[:-2])})
    costs["first"] = costs["copy"] = payload + charge
    start = tuple(range(-len(pending), 0))

    def used(queue):
        return sum(costs[n] for n in queue)

    empty = rows[0]["available"] + used(start)
    if (not 0 < empty <= capacity or rows[-2]["available"] != empty or payload <= 0
            or charge < 0 or any(a["packetized"] > b["packetized"] for a, b in zip(rows, rows[1:]))):
        raise ValueError("invalid drain or notice size")

    if retire is not None and (append is None or not 0 <= retire <= len(start)):
        raise ValueError("invalid retirement limit")
    if append is not None:
        if priority or guarded or append <= 0 or rows[1]["bytes"] + append > 1383:
            raise ValueError("invalid appended component")
        costs["attached"] = costs[1] + append

    def serve(arm, slots, count):
        queue, lost, first, copy = arm
        for rank, slot in enumerate(slots, count-rows[0]["packetized"]+1):
            if not queue:
                break
            # Priority changes construction order only. Evict in arrival order.
            index = next((i for i, n in enumerate(queue) if isinstance(n, str)), 0) if priority else 0
            record = queue[index]
            if fixed_bytes and costs[record] > costs[slot]:
                continue
            if record in ("first", "attached"):
                first = rank
            elif record == "copy":
                copy = rank
            queue = queue[:index] + queue[index+1:]
        return queue, lost, first, copy

    def offer(arm, record):
        queue, lost, first, copy = arm
        queue, evicted = FIFO["enqueue"](queue, record, costs, capacity)
        return queue, lost.union(evicted), first, copy

    def counters(i):
        return range(rows[i]["packetized"], rows[i+1]["packetized"] + 1)

    # At each space sample the counter can have advanced since it was read.
    initial = (start, frozenset(), 0, 0)
    states = {(c, initial, initial, initial, False, ()) for c in counters(0)}
    for i in range(len(rows)-2):
        following = set()
        for count, plain, single, twin, copied, retired in states:
            for offer_at in range(count, rows[i+1]["packetized"]+1):
                before = offer_at - count
                if before > len(plain[0]):
                    break
                old = plain[0][:before]
                base, lost, _, _ = offer((plain[0][before:], plain[1], 0, 0), i)
                for next_count in counters(i+1):
                    after = next_count - offer_at
                    if after > len(base) or empty-used(base[after:]) != rows[i+1]["available"]:
                        continue
                    slots = base[:after]
                    rank = plain[2]
                    if append is not None and 1 in old + slots:
                        rank = count - rows[0]["packetized"] + (old + slots).index(1) + 1
                    baseline = base[after:], lost, rank, 0
                    one = offer(serve(single, old, count), i)
                    record = "attached" if i == 1 and append is not None else i
                    trial = serve(twin, old, count)
                    if i == 0 and retire is not None:
                        # Both parts prepared. Only the surviving pre-batch queue is eligible.
                        queued, lost_trial, first, copy = trial
                        retired = queued[:retire]
                        trial = queued[retire:], lost_trial, first, copy
                    two = offer(trial, record)
                    if i != 1:
                        following.add((next_count, baseline, serve(one, slots, offer_at),
                                       serve(two, slots, offer_at), copied, retired))
                        continue
                    control = serve(offer(one, "first"), slots, offer_at)
                    if append is not None:
                        following.add((next_count, baseline, control, serve(two, slots, offer_at), copied, retired))
                        continue
                    two = offer(two, "first")
                    # The repeat precedes the next counter. Enumerate how many
                    # of the intervening opportunities precede the timer.
                    for split in range(rows[i+1]["packetized"] - offer_at + 1):
                        arm = serve(two, slots[:split], offer_at)
                        room = used(arm[0]) + costs["copy"] <= capacity
                        send = (not guarded or room) and (not priority or "first" not in arm[0])
                        if send:
                            arm = offer(arm, "copy")
                        arm = serve(arm, slots[split:], offer_at+split)
                        following.add((next_count, baseline, control, arm, send, retired))
        states = following
        if not states:
            raise ValueError("no compatible construction history")

    def ordinary(records):
        return {1 if n == "attached" else n for n in records if n not in ("first", "copy")}

    def displaced(reference, candidate, excluded=()):
        return sum(costs[n]-charge for n in ordinary(candidate[1])-ordinary(reference[1])-set(excluded))

    def status(arm, name):
        return "evicted" if name in arm[1] else "pending" if name in arm[0] else "constructed"

    if append is not None:
        def removed(ids):
            return () if retire is None else (len(ids), used(ids) - len(ids)*charge)

        return sorted({removed(ids) + (displaced(plain, twin), displaced(twin, plain, ids),
                        sum(costs[n]-charge for n in ordinary(twin[0])),
                        status(plain, 1), status(single, "first"), status(twin, "attached"),
                        plain[2], single[2], twin[2]) for _, plain, single, twin, _, ids in states})

    return sorted({(displaced(plain, single), displaced(single, twin), displaced(twin, single),
                    status(single, "first"), status(twin, "first"), status(twin, "copy") if sent else "skipped",
                    sum(costs[n]-charge for n in twin[0] if isinstance(n, int)), single[2], twin[2], twin[3])
                   for _, plain, single, twin, sent, _ in states})


def retirement_summary(sweep, deadline_us=23000):
    """Minimum payload among feasible oldest-first prefixes, including zero."""
    feasible = [row["retired_bytes"] for paths in sweep for row in paths
                if row["attached"] == "constructed" and row["attached_us"][0] <= deadline_us]
    guaranteed = any(all(row["attached"] == "constructed" and row["attached_us"][1] <= deadline_us
                         for row in paths) for paths in sweep)
    return dict(possible_min_bytes=min(feasible, default=None), guaranteed=guaranteed)


def report(capture, append=None, *, retirement=False):
    source = capture["gateway"]["buffer"]
    if not source or capture["next_us"] <= 23000:
        return None
    if retirement and append is None:
        raise ValueError("retirement requires an attachment measurement")
    controls = ("first_displaced_bytes", "copy_displaced_bytes", "copy_spared_bytes", "single",
                "first", "copy", "ordinary_pending_bytes")
    mixed = ("displaced_bytes", "spared_bytes", "ordinary_pending_bytes", "original", "single", "attached")
    rows = source["rows"]
    result = {}
    for service, fixed in (("records", False), ("bytes", True)):
        policies = ["always", "room", "priority"]
        if append is not None:
            policies.append("append")
        if retirement:
            policies = range(len(source["pending"]) + 1)
        for policy in policies:
            attached = retirement or policy == "append"
            names = mixed if attached else controls
            if retirement:
                names = ("retired_records", "retired_bytes") + names
            notices = ("original", "single", "attached") if attached else ("single", "first", "copy")
            paths = histories(**source, payload=capture["copy_bytes"], guarded=policy in ("room", "priority"),
                              fixed_bytes=fixed, priority=policy == "priority",
                              append=append if attached else None, retire=policy if retirement else None)
            ranks = {rank for path in paths for rank in path[-3:] if rank}
            windows = FIFO["opportunity_windows"]([dict(rows[0], prepared_us=0), *rows[1:]], ranks)
            outcomes = []
            for path in paths:
                outcome = dict(zip(names, path[:-3], strict=True))
                for name, rank in zip(notices, path[-3:], strict=True):
                    if (outcome[name] == "constructed") != bool(rank):
                        raise ValueError("missing notice construction rank")
                    if rank:
                        outcome[name + "_rank"] = rank
                        lo, hi = windows[rank]
                        earliest = 20000 if name == "copy" else rows[1]["send_us"]
                        if policy == "priority" and name != "copy":
                            # With no intervening offer, constructing the first
                            # frees at least one notice worth of room.
                            if outcome["copy"] == "skipped":
                                earliest = 20000
                            else:
                                hi = min(hi, 20000)
                        if max(earliest, lo) > hi:
                            raise ValueError("impossible construction bracket")
                        outcome[name + "_us"] = [max(earliest, lo), hi]
                outcomes.append(outcome)
            result[f"{service}_{policy}"] = outcomes
        if retirement:
            result[service + "_summary"] = retirement_summary([result[f"{service}_{n}"] for n in policies])
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path)
    parser.add_argument("--append-log", type=Path)
    parser.add_argument("--retirement", action="store_true", help="sweep oldest pending records removed before the batch")
    args = parser.parse_args()
    if args.retirement and not args.append_log:
        parser.error("--retirement requires --append-log")
    visits = json.loads(args.capture.read_bytes())
    if not visits or len({v["trace"] for v in visits}) != len(visits):
        parser.error("missing or repeated visit")
    sizes = {}
    if args.append_log:
        for line in args.append_log.read_text().splitlines():
            if "admission-append " in line:
                row = json.loads(line.partition("admission-append ")[2])
                if row["trace"] in sizes:
                    parser.error("repeated append measurement")
                sizes[row["trace"]] = row["bytes"]
        if sizes.keys() != {v["trace"] for v in visits}:
            parser.error("unmatched append measurements")
    print(json.dumps({v["trace"]: report(v, sizes.get(v["trace"]), retirement=args.retirement) for v in visits}, indent=2))
