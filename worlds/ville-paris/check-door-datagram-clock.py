#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Bound packet construction at restart and compare periodic sampling with offer-only tracing."""
import argparse
from bisect import bisect_right
from collections import Counter, defaultdict
from datetime import datetime
from itertools import groupby
import json
from math import ceil, floor
from pathlib import Path
import re
import runpy

DISPATCH = runpy.run_path(str(Path(__file__).with_name("check-door-dispatch.py")))
read, require = DISPATCH["read"], DISPATCH["require"]


COUNTERS = ("packetized", "ack_rx", "udp_tx", "udp_rx", "lost_packets", "congestion_events")
GAUGES = ("cwnd_bytes", "rtt_us")


def clock_samples(log, session):
    with log.open() as source:
        for line in source:
            if "osage_datagram_clock:" in line:
                fields = dict(re.findall(r"(\w+)=(\d+)", line))
                if fields["session"] == str(session):
                    yield {k: int(v) for k, v in fields.items()}


def observations(offers, timer):
    """The two tasks can log in either order if their lock intervals overlap."""
    ordinary = [(r["before_us"], r["send_us"], r["packetized"]) for r in offers]
    require(all(a[1] <= b[0] and a[2] <= b[2] for a, b in zip(timer, timer[1:])),
            "timer clock or counter regression")
    sends = [r["send_us"] for r in offers]
    combined = sorted(ordinary + timer)
    # Any read that finished strictly before another began bounds it from below.
    ends = sorted((end, n) for _, end, n in combined)
    i = lower = 0
    for start, end, n in combined:
        while i < len(ends) and ends[i][0] < start:
            lower = max(lower, ends[i][1])
            i += 1
        require(start <= end and lower <= n <= bisect_right(sends, end), "inconsistent construction sample")
    return ordinary, combined


def bounds(samples, start, deadline):
    """Conservative increment over (start, deadline], accounting for both reads."""
    require(start < deadline, "empty service interval")
    before = max(n for _, end, n in samples if end <= start)
    after = min(n for begin, _, n in samples if begin > deadline)
    inside = [n for begin, end, n in samples if begin > start and end <= deadline]
    return [max(inside) - min(inside) if inside else 0, after - before]


def rank_bounds(samples, initial, deadline):
    """Count from the known pre-offer reading. A frame can precede send return."""
    low = max(n for _, end, n in samples if end <= deadline)
    high = min(n for begin, _, n in samples if begin > deadline)
    require(initial <= low <= high, "unbracketed construction rank")
    return [low-initial, high-initial]


def first_increase(samples, initial, first):
    """Bracket the first increment following the reference pre-offer reading."""
    last_flat = max(begin for begin, _, n in samples if n == initial)
    seen = min((end for _, end, n in samples if n > initial), default=None)
    require(seen is None or last_flat <= seen, "inverted construction bracket")
    return [last_flat-first, None if seen is None else seen-first]


class PathClock:
    """Compare entire stats snapshots, retaining uncertainty within a read gap."""

    def __init__(self, offers, timer):
        def counters(row):
            return tuple(row[k] for k in COUNTERS)

        rows = [dict(row, after_us=row["send_us"]) for row in offers] + timer
        require(all(all(k in row for k in COUNTERS + GAUGES) for row in rows), "missing path counters")
        # A single stats call snapshots all cumulative counters. Concurrent
        # reads with different counts must admit one common order.
        rows.sort(key=counters)
        self.columns = {k: [row[k] for row in rows] for k in COUNTERS}
        self.rows = rows
        self.offers = offers
        previous = None
        latest_start = 0
        for counts, group in groupby(rows, counters):
            require(previous is None or all(a <= b for a, b in zip(previous, counts)),
                    "incompatible path counters")
            starts = []
            for row in group:
                require(max(latest_start, row["before_us"]) <= row["after_us"], "path clock regression")
                starts.append(row["before_us"])
            latest_start = max(starts)
            previous = counts

    def crossing(self, key, initial):
        return bisect_right(self.columns[key], initial)

    def udp_gap(self, restored):
        """Bracket the two UDP transmissions straddling the recorded removal."""
        samples = [(r["before_us"]-restored, r["after_us"]-restored, r["udp_tx"]) for r in self.rows]
        low, high = rank_bounds(samples, 0, 0)
        result = dict(count_at_removal=[low, high])
        if low != high:
            return result
        # A jump may contain multiple transmissions. The last one reaching
        # the plateau and the first one leaving it still have valid bounds.
        previous = max((n for _, _, n in samples if n < low), default=None)
        if previous is None or high == samples[-1][2]:
            return result
        last = first_increase(samples, previous, 0)
        following = first_increase(samples, high, 0)
        require(last[1] <= 0 < following[0], "UDP gap crosses an unresolved boundary")
        result.update(last_us=last, next_us=following,
                      duration_us=[following[0]-last[1], following[1]-last[0]])
        prior = max((n for _, _, n in samples if n < previous), default=None)
        result["last_step_datagrams"] = low-previous
        left = self.crossing("udp_tx", previous)
        right = self.crossing("udp_tx", low)
        def delta(a, b):
            return {k: self.rows[b][k]-self.rows[a][k] for k in ("udp_tx", "udp_rx", "ack_rx", "packetized")}

        result["steps"] = dict(enter=delta(left-1, left), inside=delta(left, right-1), leave=delta(right-1, right))
        result["next_increase_us"] = {}
        for k in ("udp_rx", "ack_rx"):
            observations = [(r["before_us"], r["after_us"], r[k]) for r in self.rows]
            result["next_increase_us"][k] = first_increase(observations, self.rows[left][k], restored)
        # PING is recorded only at offers. Retain the wider bracket and
        # the number of transmissions it includes at each boundary.
        for name, count in (("enter", previous), ("leave", low)):
            i = bisect_right(self.offers, count, key=lambda r: r["udp_tx"])
            if 0 < i < len(self.offers):
                a, b = self.offers[i-1:i+1]
                if "ping_tx" in a and "ping_tx" in b:
                    result["steps"][name]["offer_gap"] = dict(
                        window_us=[a["before_us"]-restored, b["send_us"]-restored],
                        udp_tx=b["udp_tx"]-a["udp_tx"], ping_tx=b["ping_tx"]-a["ping_tx"])
        if prior is not None:
            # Even a multi-send step brackets its last transmission. The
            # preceding step need not be the immediately preceding packet.
            earlier = first_increase(samples, prior, 0)
            result["preceding_step_us"] = [max(0, last[0]-earlier[1]), last[1]-earlier[0]]
        return result

    def order(self, base, index, key):
        # The last flat snapshot can prove an earlier increment even when
        # the timestamp brackets overlap. Never order changes in one gap.
        values = self.columns[key]
        if values[index-1] > base[key]:
            return "before"
        if values[index] == base[key]:
            return "absent_at_construction"
        return "same_gap"

    def restart(self, base, first):
        index = self.crossing("packetized", base["packetized"])
        result = dict(first_us={}, initial={k: base[k] for k in GAUGES})
        deadline = first + 23000
        bracketed = base["send_us"] <= deadline and any(r["before_us"] > deadline for r in self.rows)
        if bracketed:
            result["at_23ms"] = {}
        for key in COUNTERS:
            samples = [(r["before_us"], r["after_us"], r[key]) for r in self.rows]
            result["first_us"][key] = first_increase(samples, base[key], first)
            if bracketed:
                result["at_23ms"][key] = rank_bounds(samples, base[key], deadline)
        if index < len(self.rows):
            result["order"] = {k: self.order(base, index, k) for k in COUNTERS[1:]}
            for label, row in (("last_flat", self.rows[index-1]), ("first_higher", self.rows[index])):
                result[label] = {k: row[k]-base[k] for k in COUNTERS}
        return result

    def unmatched(self, pairs, ticks):
        """Keep references to each waiting tick without an ACK in its construction gap."""
        result = []
        ack = self.columns["ack_rx"]
        for base in pairs:
            i = self.crossing("packetized", base["packetized"])
            if i == len(self.rows) or ack[i] != ack[i-1]:
                continue
            tick = base["tick"]
            result.append(dict(tick=tick, admitted_us=ticks[tick], counter=base["packetized"],
                               ack_before=ack[i]-base["ack_rx"], jump=self.rows[i]["packetized"]-base["packetized"],
                               udp_in=self.rows[i]["udp_rx"]-base["udp_rx"],
                               **{k: base[k] for k in GAUGES}))
        return result

    def cohort(self, pairs):
        counts = Counter()
        crossings = Counter()
        for base in pairs:
            index = self.crossing("packetized", base["packetized"])
            if index == len(self.rows):
                counts["no_increase"] += 1
                continue
            counts["increased"] += 1
            crossings[index] += 1
            for key in ("ack_rx", "udp_tx", "udp_rx"):
                relation = self.order(base, index, key)
                counts[key + "_" + relation] += 1
                # A prior increase can be followed by another in the same
                # gap as construction. Keep the two observations distinct.
                if relation == "before" and self.columns[key][index] > self.columns[key][index-1]:
                    counts[key + "_before_and_same_gap"] += 1
        # Multiple ticks can wait on the same increase. Each observed
        # transition contributes once, regardless of the size of its jump.
        counts["distinct_increases"] = len(crossings)
        counts["max_ticks_per_increase"] = max(crossings.values(), default=0)
        for key in ("ack_rx", "udp_tx", "udp_rx"):
            values = self.columns[key]
            counts[key + "_at_distinct_increase"] = sum(values[i] > values[i-1] for i in crossings)
        return dict(counts)


def timing(values):
    ordered = sorted(values)
    require(ordered and ordered[0] >= 0, "missing or negative timing")
    return dict(count=len(values), p50=ordered[(len(values)-1)//2], p95=ordered[(95*len(values)-1)//100],
                maximum=ordered[-1])


def admission_ticks(log, actor, fifo):
    """The first actual FIFO extension of each tick, ignoring repeated prefixes."""
    times = {round(at*1000) for at in fifo.values()}
    ticks = {}
    with log.open() as source:
        for line in source:
            if "osage_input_timing:" not in line or 'stage="queued"' not in line:
                continue
            fields = dict(DISPATCH["FIFO"]["FIELDS"].findall(line))
            if fields["actor"] != actor:
                continue
            at = round(datetime.fromisoformat(line.split()[0]).timestamp()*1_000_000)
            if at in times:
                ticks.setdefault(int(fields["tick"]), at)
                times.remove(at)
    require(not times, "unmatched admission time")
    return ticks


def nearby(series, start, deadline):
    # Each source is ordered independently. Keep the two outside witnesses.
    left = bisect_right(series, start, key=lambda row: row[1])
    right = bisect_right(series, deadline, key=lambda row: row[0])
    return series[max(0, left-1):right+1]


def all_ticks(ticks, offers, ordinary, timer, paths=None):
    """Report all exclusions and keep the same eligible intervals for both clocks."""
    by_tick = defaultdict(list)
    for offer in offers:
        if not offer.get("restoring"):
            by_tick[offer["tick"]].append(offer)
    counts = Counter(admissions=len(ticks))
    eligible, idle = [], []
    for tick, first in ticks.items():
        pair = by_tick[tick]
        if not pair or len(pair) != (1 if pair[0].get("packed") else 2) or pair[0]["prepared_us"] < first:
            counts["missing_pair"] += 1
            continue
        start, deadline = pair[-1]["after_us"], first+23000
        if start >= deadline:
            counts["late_pair"] += 1
            continue
        if ordinary[-1][0] <= deadline:
            counts["missing_next_read"] += 1
            continue
        rows = nearby(ordinary, start, deadline)
        old = bounds(rows, start, deadline)
        both = rows + nearby(timer, start, deadline)
        new = bounds(both, start, deadline)
        old_lo, old_hi = rank_bounds(rows, pair[-1]["packetized"], deadline)
        lo, hi = rank_bounds(both, pair[-1]["packetized"], deadline)
        counts["offer_rank_exact"] += old_lo == old_hi
        counts["rank_exact"] += lo == hi
        counts["rank_zero"] += hi == 0
        require(old[0] <= new[0] <= new[1] <= old[1], "counter interval widened")
        eligible.append(pair[-1])
        if hi == 0:
            idle.append(pair[-1])
        counts["eligible"] += 1
        counts["offer_uncertain"] += old[0] != old[1]
        counts["uncertain"] += new[0] != new[1]
        counts["confirmed_idle"] += new[1] == 0
        counts["confirmed_service"] += new[0] > 0
        counts["confirmed_two"] += new[0] >= 2
    result = dict(counts)
    if paths:
        result["path_orders"] = paths.cohort(eligible)
        result["idle_path_orders"] = paths.cohort(idle)
        result["idle_without_ack_in_gap"] = paths.unmatched(idle, ticks)
    return result


def measure(offers, timer, first, ticks=None, paths=None):
    ordinary, combined = observations(offers, timer)
    pair = [r for r in offers if r["prepared_us"] >= first][:2]
    count = 1 if pair and pair[0].get("packed") else 2
    pair = pair[:count]
    require(len(pair) == count and pair[0]["tick"] == pair[-1]["tick"] and pair[-1]["part"] == count,
            "incomplete primary publication")
    start = pair[-1]["after_us"]
    result = dict(pair_us=start-first, late_pair=start >= first+23000)
    result["first_increase_offer_us"] = first_increase(ordinary, pair[-1]["packetized"], first)
    if not result["late_pair"]:
        result["offer_only"] = bounds(ordinary, start, first+23000)
        result["rank_offer_only"] = rank_bounds(ordinary, pair[-1]["packetized"], first+23000)
    if paths:
        result["path"] = paths.restart(pair[-1], first)
    if ticks is not None:
        result["all_ticks"] = all_ticks(ticks, offers, ordinary, timer, paths)
    if timer:
        require(timer[0][1] <= min(start, first+23000) and timer[-1][0] > first+23000, "timer does not span restart")
        result["first_increase_sampled_us"] = first_increase(combined, pair[-1]["packetized"], first)
        if not result["late_pair"]:
            result["rank_sampled"] = rank_bounds(combined, pair[-1]["packetized"], first+23000)
            result["sampled"] = bounds(combined, start, first+23000)
        if start < first+17000:
            result["at_17ms"] = bounds(combined, start, first+17000)
        result["clock_gap_us"] = timing([b[0]-a[0] for a, b in zip(timer, timer[1:])])
        result["read_us"] = timing([end-begin for begin, end, _ in timer])
        result["deadline_reads_us"] = [max(end for _, end, _ in timer if end <= first+23000)-first,
                                       min(begin for begin, _, _ in timer if begin > first+23000)-first]
    batches = [r for r in offers if r["part"] == 1]
    result["publication_gap_us"] = timing([b["send_us"]-a["send_us"] for a, b in zip(batches, batches[1:])])
    result["writer_us"] = timing([r["after_us"]-r["prepared_us"] for r in offers])
    result["send_us"] = timing([r["after_us"]-r["send_us"] for r in offers])
    return result


def budget_rows(log, session, target="osage_datagram_budget"):
    with log.open() as source:
        for line in source:
            if target + ":" not in line:
                continue
            fields = dict(re.findall(r"(\w+)=(\w+)", line))
            if fields["session"] == str(session):
                yield {k: (v == "true" if v in ("true", "false") else int(v)) for k, v in fields.items()}


def budget_cost(rows, offers, reduced, reserve=1, settlements=(), packing=False, pack=False, quarter=False, extend=False):
    """Match original and offered bytes by publication, including every arm decision."""
    groups = [(key, list(group)) for key, group in groupby(offers, lambda r: (r["tick"], r["prepared_us"]))]
    totals = Counter()
    decisions, pending = {}, {}
    delays = []
    for item in settlements:
        key = item["tick"], item["prepared_us"]
        require(key not in pending, "duplicate settlement")
        pending[key] = item
    phase = 0
    previous_pressure = False
    divisor = 4 if quarter else 2
    for row, (key, batch) in zip(rows, groups, strict=True):
        require((row["tick"], row["prepared_us"]) == key and key not in decisions, "invalid budget identity")
        require(row.get("reserve", 1) == reserve, "unexpected pressure threshold")
        packed = row.get("packed", False)
        require(row.get("pack", False) is pack and (not pack or packing), "wrong packing arm")
        if packing:
            require(reserve == 3 and reduced and (row["combined"] > 0) == bool(row["skipped"])
                    and packed is (pack and 0 < row["combined"] <= row["max"])
                    and row["sent"] == (row["combined"] if packed else row["separate"])
                    and row["sent"] <= row["separate"] <= row["full"], "invalid packing decision")
            totals.update(packed=int(packed), fitting=int(0 < row["combined"] <= row["max"]),
                          saved_bytes=row["separate"]-row["sent"])
        else:
            require(not packed, "unexpected packing")
        count = 1 if packed else 2
        restored_bytes = 0
        if packed:
            batch[0]["packed"] = True
        if reserve == 3 and row["skipped"]:
            settlement = pending.pop(key, None)
            require(settlement and settlement["restored"] + settlement["superseded"] == row["skipped"],
                    "unaccounted deferred transforms")
            require(not settlement["expired"] or settlement["superseded"] == 0,
                    "timeout cannot supply a replacement")
            row = dict(row, restored=settlement["restored"])
            extra = batch[count:]
            batch = batch[:count]
            require(bool(extra) == bool(settlement["restored"]), "missing or unexpected restoration")
            for r in extra:
                r["restoring"] = True
                delays.append(r["send_us"]-batch[-1]["after_us"])
            restored_bytes = sum(r["bytes"] for r in extra)
            totals.update(restored=settlement["restored"], superseded=settlement["superseded"],
                          expired=int(settlement["expired"]), extra_records=len(extra),
                          restored_bytes=restored_bytes)
        if row["skipped"]:
            require(len(batch) == count, "wrong primary record count")
        pair = packed or len(batch) == 2
        pressure = pair and row["available"] < row["full"] * reserve
        release = extend and previous_pressure and pair and not pressure
        require(row.get("extend", False) is extend and row.get("release", False) is release,
                "wrong release decision")
        previous_pressure = pressure
        require(row["reduce"] is reduced and row["pressure"] is pressure and row["parity"] == phase % 2
                and row.get("groups", 2) == divisor and row.get("phase", row["parity"]) == phase,
                "wrong budget treatment or rotation")
        sent = sum(r["bytes"] for r in batch)
        require(sent == row["sent"] and 0 < sent <= row["full"]
                and (row["skipped"] > 0) == (sent < row["full"])
                and (not row["skipped"] or ((pressure or release) and reduced)), "invalid budget bytes")
        if reserve == 3 and pressure:
            totals.update(pressured_primary_bytes=sent, pressured_total_bytes=sent+restored_bytes)
        if release:
            totals.update(extensions=1, extension_packed=int(packed), extension_held=row["skipped"],
                          extension_full_bytes=row["full"], extension_growth=int(sent+restored_bytes > row["full"]),
                          extension_restored=row.get("restored", 0), extension_restored_bytes=restored_bytes,
                          extension_primary_bytes=sent, extension_total_bytes=sent+restored_bytes)
        totals.update(batches=1, pressured=int(pressure), full_bytes=row["full"], offered_bytes=sent,
                      pressured_bytes=pressure*row["full"], omitted=row["skipped"])
        decisions[key] = row
        phase = (phase + int(pressure)) % divisor
    require(totals["batches"] > 0 and not pending, "missing budget decisions")
    if reserve == 3:
        totals.setdefault("pressured_primary_bytes", 0)
        totals.setdefault("pressured_total_bytes", 0)
        totals["offered_bytes"] += totals["restored_bytes"]
        totals["deferred"] = totals.pop("omitted")
        totals["omitted"] = totals["superseded"]
        totals["queue_occupied_bytes"] = timing([offers[0]["available"]-r["available"] for r in decisions.values()])
        if delays:
            totals["restore_delay_us"] = timing(delays)
    return dict(totals), decisions


def restart_budget(offers, timer, first, decisions):
    """Distinguish service of older frames from construction of this pair."""
    i = next(i for i, r in enumerate(offers) if r["prepared_us"] >= first)
    start = offers[i]
    count = 1 if start.get("packed") else 2
    second, following = offers[i+count-1:i+count+1]
    require(start["tick"] == second["tick"] and
            (second["tick"] < following["tick"] or following.get("restoring")) and
            following["accepted_before"] == start["accepted_before"] + count, "missing accepted pair")
    result = dict(restart=decisions[start["tick"], start["prepared_us"]])
    if start["send_us"] < first+23000:
        ordinary = [(r["before_us"], r["send_us"], r["packetized"]) for r in offers]
        result["restart_ranks"] = rank_bounds(ordinary+timer, start["packetized"], first+23000)
    if result["restart"].get("reserve") == 3:
        result["initial_queue"] = DISPATCH["ADMISSION"]["pending_suffix"](offers, start, 0, allow_saturation=True)
    fit = DISPATCH["ADMISSION"]["pending_suffix"](offers, following, 0, allow_saturation=True)
    result["following_us"] = following["before_us"] - first
    result["following_queue"] = fit
    if count == 1:
        result["packed_still_pending"] = bool(fit and fit["pending_records"] >= 1 and result["following_us"] > 23000)
        return result
    result["both_still_pending"] = bool(fit and fit["pending_records"] >= 2 and result["following_us"] > 23000)
    if result["restart"].get("reserve") == 3:
        result["second_still_pending"] = bool(fit and fit["pending_records"] >= 1 and result["following_us"] > 23000)
    return result


def ages(reads, roster, start, end, offset):
    """Age of the freshest received transform at each host millisecond."""
    latest = {}
    samples = []
    i = 0
    for at in range(start, end, 1000):
        while i < len(reads) and reads[i][0]+offset <= at:
            _, prepared, entities = reads[i]
            for entity in entities:
                latest[entity] = max(prepared, latest.get(entity, 0))
            i += 1
        require(roster <= latest.keys(), "missing initial transform")
        samples.extend(max(0, at-latest[e]) for e in roster)
    return timing(samples)


def release_age(offers, decisions, reads, roster, offsets, cut, restored):
    """Sample the same entities at release and 250 ms later, on both possible clocks."""
    starts = []
    previous = False
    for row in offers:
        if row["part"] != 1:
            continue
        pressure = decisions[row["tick"], row["prepared_us"]]["pressure"]
        if previous and not pressure:
            starts.append(row["send_us"])
        previous = pressure

    def snapshot_times(offset):
        latest = {}
        index = 0
        result = {}
        for at in sorted({t+delta for t in starts for delta in (0, 250000)}):
            while index < len(reads) and reads[index][0]+offset <= at:
                _, stamp, ids = reads[index]
                for entity in ids:
                    latest[entity] = max(stamp, latest.get(entity, 0))
                index += 1
            if roster <= latest.keys() and at <= reads[-1][0]+offset:
                result[at] = [max(0, at-latest[e]) for e in roster]
        return result

    clocks = [snapshot_times(offset) for offset in offsets]
    covered = [t for t in starts if all(t in c and t+250000 in c for c in clocks)]
    result = dict(total=len(starts), uncovered=len(starts)-len(covered))
    for label, times in (("before", [t for t in covered if t+250000 < cut]),
                         ("cut_or_recovery", [t for t in covered if t+250000 >= cut and t < restored+2000000]),
                         ("following", [t for t in covered if t >= restored+2000000])):
        group = dict(transitions=len(times))
        if times:
            for name, delta in (("initial", 0), ("after_250ms", 250000)):
                group[name] = [timing([age for t in times for age in clock[t+delta]]) for clock in clocks]
        result[label] = group
    return result


def restore_phases(offers, lo, hi, cut, restored):
    """Classify restoration calls by their host send time within the browser tick span."""
    counts = dict(before=0, during=0, after=0)
    for row in offers:
        if row.get("restoring") and lo <= row["tick"] <= hi:
            phase = "before" if row["send_us"] < cut else "during" if row["send_us"] < restored else "after"
            counts[phase] += 1
    return counts


def primary_receipts(offers, decisions, missing, lo, hi, cut, restored):
    """Count reduced publications by first offer time, excluding later restorations."""
    phases = {key: dict(complete=0, partial=0, absent=0) for key in ("before", "during", "after")}
    for row in offers:
        key = row["tick"], row["prepared_us"]
        if row.get("restoring") or row["part"] != 1 or not lo <= key[0] <= hi or not decisions[key]["skipped"]:
            continue
        phase = "before" if row["send_us"] < cut else "during" if row["send_us"] < restored else "after"
        count = 1 if row.get("packed") else 2
        require(0 <= missing[key] <= count, "invalid missing count")
        phases[phase]["absent" if missing[key] == count else "partial" if missing[key] else "complete"] += 1
    return phases


def recovery_prefix(offers, restored, hi, missing, paths=None):
    """Bound removals before construction resumes after the cut."""
    start = next((i for i, r in enumerate(offers) if r["send_us"] >= restored and r["tick"] <= hi), None)
    if start is None:
        return None
    last = start
    while (last+1 < len(offers) and offers[last+1]["tick"] <= hi
           and offers[last+1]["packetized"] == offers[start]["packetized"]):
        last += 1
    result = dict(flat_us=offers[last]["before_us"]-offers[start]["before_us"], intervals=last-start)
    result["first_offer_us"] = offers[start]["send_us"]-restored
    if paths:
        result["path"] = paths.restart(offers[start], restored)
    # The space read follows the counter. Bracket it with the next unchanged counter.
    for i in range(last-1, start, -1):
        if not offers[i]["available"]:
            continue
        fit = DISPATCH["ADMISSION"]["pending_suffix"](offers, offers[i], 0, allow_saturation=True)
        if fit is None:
            break
        head = offers[i]["accepted_before"] - fit["pending_records"]
        removed = [r for r, following in zip(offers[start:i], offers[start+1:i+1], strict=True)
                   if r["accepted_before"] < head and following["accepted_before"] > r["accepted_before"]]
        packed = [r for r in removed if r.get("packed")]
        require(all(missing[r["tick"], r["prepared_us"]] == 1 for r in packed),
                "browser received a packed record excluded by the flat FIFO suffix")
        result.update(removed=len(removed), packed_removed=len(packed), pending=fit["pending_records"],
                      snapshot_us=offers[i]["before_us"]-restored)
        break
    return result


def silent_queue(offers, paths, restored, gap, missing):
    """Fit the first and last positive space readings inside certified UDP silence."""
    if "duration_us" not in gap:
        return None
    left, right = restored+gap["last_us"][1], restored+gap["next_us"][0]
    inside = [i for i, r in enumerate(offers)
              if left < r["before_us"] and r["send_us"] < right and r["available"]]
    if len(inside) < 2:
        return None
    start, end = inside[0], inside[-1]
    # The closing read may come from the periodic sampler. A UDP pause
    # alone cannot rule out DATAGRAM construction between the two fits.
    if not any(r["before_us"] >= offers[end]["send_us"] and r["packetized"] == offers[start]["packetized"]
               for r in paths.rows):
        return None
    initial, final = [DISPATCH["ADMISSION"]["pending_suffix"](offers, offers[i], 0, allow_saturation=True)
                      for i in (start, end)]
    if not initial or not final or initial["record_cost_bytes"] != final["record_cost_bytes"]:
        return None
    first = offers[start]["accepted_before"] - initial["pending_records"]
    head = offers[end]["accepted_before"] - final["pending_records"]
    require(first <= head, "queue head regressed during silence")
    removed = Counter()
    groups = {k: dict(records=0, pending=0) for k in ("initial", "before", "after")}
    for i, (row, following) in enumerate(zip(offers[:end], offers[1:end+1], strict=True)):
        index = row["accepted_before"]
        if index < first or index == following["accepted_before"]:
            continue
        phase = "initial" if i < start else "before" if row["send_us"] < restored else "after"
        groups[phase]["records"] += 1
        if index >= head:
            groups[phase]["pending"] += 1
        else:
            removed[row["tick"], row["prepared_us"], row["bytes"], row.get("restoring", False)] += 1
    require(not (removed - missing), "browser read contradicts silent queue removal")
    require(groups["initial"]["records"] == initial["pending_records"] and
            sum(g["pending"] for g in groups.values()) == final["pending_records"], "inconsistent queue survival")
    return dict(window_us=[offers[start]["before_us"]-restored, offers[end]["send_us"]-restored],
                removed=sum(removed.values()), groups=groups)


def removal_window(network, restored):
    """Bound deletion of the shared input table in the local S5 configuration."""
    here = Path(__file__).resolve().parent
    require(network["network_helper_sha256"] == DISPATCH["digest"](here / "courtyard_door_network.py")
            and network["s5_profile_sha256"] == DISPATCH["digest"](here / "visit/route/check-s5.py"),
            "unverified cut or delay implementation")
    profile = network["profile"]
    require(network["protocol"] == "udp" and network["service_port"] == 7879
            and profile["one_way_delay_ms"] == 40 and profile["jitter_ms"] == 10, "unexpected UDP profile")
    for key in ("queues_before", "queues_after"):
        queues = [q for q in network[key] if q.get("parent") == "1:4" and q["kind"] == "netem"]
        require(len(queues) == 1 and queues[0]["options"]["delay"] ==
                dict(delay=0.04, jitter=0.01, correlation=0), "unverified UDP delay")
    outage = network["outage"]
    anchor = outage["clock_after_removal"]
    require(outage["installed_ns"] < outage["remove_start_ns"] <= outage["removed_ns"]
            <= anchor["before_ns"] <= anchor["after_ns"], "invalid removal clock")
    require(all(outage["dropped"][k]["packets"] > 0 for k in ("walker_to", "walker_from")),
            "unconfirmed bidirectional cut")
    base = anchor["unix_ns"] - restored*1000
    start = (base + outage["remove_start_ns"] - anchor["after_ns"]) // 1000
    done = base + outage["removed_ns"]
    require(done-anchor["after_ns"] <= 1000 and done-anchor["before_ns"] >= -1000,
            "inconsistent removal anchor")
    return [start, -((anchor["before_ns"]-done) // 1000)]


def cut_path(gap, removal, offers, receipts):
    """Separate nominal delay feasibility from reads witnessed before UDP resumes."""
    result = dict(removal_us=removal)
    if "last_us" not in gap:
        return result
    low, high = gap["last_us"]
    arrival = [low+30000, high+50000]
    result["forward_input_us"] = arrival
    result["gate"] = ("closed" if arrival[1] < removal[0] else
                      "open" if arrival[0] > removal[1] else "overlap")
    ack_lo, ack_hi = gap["next_increase_us"]["ack_rx"]
    if ack_hi is not None:
        result["reverse_send_us"] = [ack_lo-50000, ack_hi-30000]
        result["possible_return"] = (max(arrival[0], removal[0]) <= min(arrival[1], ack_hi-30000)
                                     and ack_hi >= removal[0])
    # At every matching offer the prior UDP step must already have happened.
    # A browser read wholly before the next step then isolates the final step.
    previous = gap["count_at_removal"][0]-gap["last_step_datagrams"]
    counts = defaultdict(set)
    for r in offers:
        counts[r["tick"], r["prepared_us"], r["bytes"], r.get("restoring", False)].add(r["udp_tx"])
    result["witnesses"] = [dict(tick=key[0], bytes=key[2], read_us=interval)
                           for key, interval in receipts if interval[1] < gap["next_us"][0]
                           and counts[key] == {previous}]
    return result


def counter_windows(paths, key, initial, start, end):
    """Bracket each observed increase, keeping batches and overlapping reads intact."""
    rows = paths.rows
    cursor = paths.crossing(key, initial)
    windows = []
    while cursor < len(rows):
        value = rows[cursor][key]
        following = paths.crossing(key, value)
        previous = rows[cursor-1][key]
        first = paths.crossing(key, previous-1)
        lo = max(start, max(r["before_us"] for r in rows[first:cursor]))
        hi = min(end, min(r["after_us"] for r in rows[cursor:following]))
        if lo > end:
            break
        if lo <= hi:
            windows.append((lo, hi, value-previous))
        cursor = following
    return windows


def transform_fields(log, session, offers):
    """Match post-encoding field charges to every offer, including failed sends."""
    pattern = re.compile(r"osage_datagram_values: session=(\d+) offered=(\d+) tick=(\d+) prepared_us=(\d+) "
                         r"bytes=(\d+) others=(\d+) transforms=([\d,:]*)$")
    fields = {}
    with log.open() as source:
        for line in source:
            if "osage_datagram_values:" not in line:
                continue
            match = pattern.search(line.rstrip())
            require(match is not None, "malformed transform trace")
            if int(match[1]) != int(session):
                continue
            number, tick, prepared, size, others = map(int, match.groups()[1:6])
            require(1 <= number <= len(offers) and number not in fields, "invalid transform offer number")
            row = offers[number-1]
            require((number, tick, prepared, size) ==
                    (row["offered"], row["tick"], row["prepared_us"], row["bytes"]), "wrong transform offer")
            charges = {}
            for entry in match[7].split(",") if match[7] else ():
                entity, charge = map(int, entry.split(":"))
                require(entity not in charges and charge > 0, "invalid transform field")
                charges[entity] = charge
            require(sum(charges.values()) < size and (charges or others), "invalid state field budget")
            fields[number] = (charges, others)
    require(len(fields) == len(offers), "incomplete transform trace")
    return fields


def hold_rows(log, session):
    pattern = re.compile(r"osage_datagram_hold: session=(\d+) tick=(\d+) prepared_us=(\d+) "
                         r"protected=(\d+) held=([\d,]*)(?: cap=(\d+) original=([\d,:]*))?$")
    with log.open() as source:
        for line in source:
            if "osage_datagram_hold:" not in line:
                continue
            match = pattern.search(line.rstrip())
            require(match is not None, "malformed hold trace")
            if int(match[1]) == int(session):
                ids = list(map(int, match[5].split(","))) if match[5] else []
                row = (int(match[2]), int(match[3])), int(match[4]), ids
                if match[6] is None:
                    yield row
                    continue
                original = {}
                for entry in match[7].split(",") if match[7] else ():
                    entity, size = map(int, entry.split(":"))
                    require(size > 0 and entity not in original, "invalid original transform charge")
                    original[entity] = size
                yield (*row, int(match[6]), original)


def replay_hold(original, protected, others, cap):
    """Scan both parts in wire order without charging protected or non-fitting values."""
    held = []
    used = 0
    for entity, size in original.items():
        if entity not in protected and (not cap or used+size <= cap):
            held.append(entity)
            used += size
    if not others and len(held) == len(original):
        return [], 0
    return held, used


def pressure_pairs(offers, decisions):
    """Price a pressured publication and its immediate successor, including restorations."""
    previous = released = None
    samples = defaultdict(list)
    for key, batch in groupby(offers, lambda r: (r["tick"], r["prepared_us"])):
        decision = decisions[key]
        payload = sum(row["bytes"] for row in batch)
        if released is not None:
            samples["through_next"].append(released + payload)
        released = None
        if previous is not None:
            if not decision["pressure"]:
                released = previous + payload
            samples["all"].append(previous + payload)
            samples["continued" if decision["pressure"] else "released"].append(previous + payload)
        previous = payload if decision["pressure"] else None
    return dict(open_tail=previous is not None, open_release=released is not None,
                **{name: dict(timing(values), total=sum(values)) for name, values in samples.items()})


def check_coalescing(rows, offers, decisions, fields, cap=None):
    """Prove each omitted value has an original-clock flush or immediate newer primary."""
    batches = groupby(offers, lambda r: (r["tick"], r["prepared_us"]))
    protected = set()
    previous = None
    counts = Counter()
    primary_sizes = defaultdict(list)
    held_sizes = []
    for (key, batch), (identity, expected, ids, *limits) in zip(batches, rows, strict=True):
        decision = decisions[key]
        held = set(ids)
        require(key == identity and len(held) == len(ids) == decision["skipped"], "invalid held identity")
        primary, restored = set(), set()
        encoded = {}
        other_count = 0
        for row in batch:
            values, others = fields[row["offered"]]
            require(not (row.get("restoring") and others), "non-transform value in restoration")
            require(primary.isdisjoint(values) and restored.isdisjoint(values), "duplicate publication transform")
            (restored if row.get("restoring") else primary).update(values)
            encoded.update(values)
            other_count += others
        require(len(protected) == expected and protected <= primary and (not protected or key[0] > previous),
                "missing immediate newer primary")
        require(held.isdisjoint(primary) and restored <= held and len(restored) == decision.get("restored", 0),
                "held transform not accounted for")
        require(limits or cap is None, "missing transform budget trace")
        if limits:
            limit, original = limits
            require(limit == (cap or 0), "unexpected transform byte limit")
            if decision["pressure"] or decision.get("release"):
                require(primary | held == original.keys() and all(original[e] == size for e, size in encoded.items()),
                        "wrong original transform fields")
                selected, used = replay_hold(original, protected, other_count, limit)
                require(ids == selected, "incorrect transform budget selection")
                held_sizes.append(used)
                if protected and decision["pressure"]:
                    counts["protected_packed"] += int(decision["packed"])
            else:
                require(not original and not held, "unexpected unpressured reduction")
        elif held:
            require(primary == protected, "unexpected unprotected primary")
        if decision["pressure"]:
            primary_sizes["protected" if protected else "unprotected"].append(decision["sent"])
        decision["held_ids"] = ids
        counts.update(replacements=len(protected), protected_under_pressure=len(protected)*int(decision["pressure"]),
                      held=len(held), restored=len(restored))
        protected = held - restored
        previous = key[0]
    require(not protected, "missing final transform")
    if held_sizes:
        counts["held_bytes"] = dict(timing(held_sizes), total=sum(held_sizes))
    return dict(counts, primary_bytes={k: dict(timing(v), total=sum(v)) for k, v in primary_sizes.items()})


def pending_values(records, fields, distinct=None, whole=None):
    """Count only strictly later ticks already in the same pending suffix."""
    latest = {}
    counts = Counter(records=len(records), transforms=0, newer=0, newer_bytes=0, field_bytes=0,
                     restored=0, restored_newer=0, other_values=0, fully_covered_records=0)
    for row in reversed(records):
        charges, others = fields[row["offered"]]
        covered = [e for e in charges if e in latest and latest[e] > row["tick"]]
        if distinct is not None:
            for e in charges:
                key = row["offered"], e
                distinct[key] = distinct.get(key, False) or e in covered
        complete = not others and bool(charges) and len(covered) == len(charges)
        if whole is not None and complete:
            whole.add(row["offered"])
        counts.update(transforms=len(charges), newer=len(covered), other_values=others,
                      newer_bytes=sum(charges[e] for e in covered), field_bytes=sum(charges.values()),
                      fully_covered_records=int(complete))
        if row.get("restoring"):
            counts.update(restored=len(charges), restored_newer=len(covered))
        for e in charges:
            latest[e] = max(row["tick"], latest.get(e, 0))
    return dict(counts)


def queue_value_report(offers, decisions, fields):
    """Reconstruct the queue at the budget reading, before this publication enters it."""
    last = next(r for r in reversed(offers) if r["available"])
    fit = DISPATCH["ADMISSION"]["pending_suffix"](offers, last, 0, allow_saturation=True)
    require(fit is not None, "missing transform FIFO fit")
    charge = fit["record_cost_bytes"]
    capacity = offers[0]["available"]
    accepted = []
    offsets = {0: 0}
    total = head = 0
    snapshots = []
    totals = Counter()
    censored = 0
    distinct = {}
    seen, whole = set(), set()
    for i, row in enumerate(offers):
        if i and row["accepted_before"] > offers[i-1]["accepted_before"]:
            accepted.append(offers[i-1])
            total += offers[i-1]["bytes"] + charge
            offsets[total] = len(accepted)
        require(len(accepted) == row["accepted_before"], "wrong accepted transform count")
        decision = decisions[row["tick"], row["prepared_us"]]
        if row["part"] == 1 and decision["pressure"]:
            space = decision["available"]
            require(space <= row["available"], "space decreased before first offer")
            if not space:
                censored += 1
            else:
                start = offsets.get(total - (capacity-space))
                require(start is not None and start >= head, "inconsistent transform budget suffix")
                head = start
                seen.update(r["offered"] for r in accepted[head:])
                sample = pending_values(accepted[head:], fields, distinct, whole)
                totals.update(sample)
                snapshots.append(dict(offered=row["offered"], tick=row["tick"], charged=capacity-space, **sample))
        if row["available"]:
            start = offsets.get(total - (capacity-row["available"]))
            require(start is not None and start >= head, "inconsistent transform offer suffix")
            head = start
    unique = Counter(transforms=0, field_bytes=0, newer=0, newer_bytes=0, restored=0, restored_newer=0)
    unique.update(records=len(seen), fully_covered_records=len(whole),
                  fully_covered_restorations=sum(bool(offers[n-1].get("restoring")) for n in whole),
                  fully_covered_payload=sum(offers[n-1]["bytes"] for n in whole))
    for (number, entity), newer in distinct.items():
        size = fields[number][0][entity]
        restored = offers[number-1].get("restoring", False)
        unique.update(transforms=1, field_bytes=size, newer=int(newer), newer_bytes=size*newer,
                      restored=int(restored), restored_newer=int(restored and newer),
                      newer_in_whole_bytes=size*int(number in whole))
    return dict(record_charge=charge, censored=censored, totals=dict(totals), distinct=dict(unique), snapshots=snapshots)


def older_records(offers, index, fit, decisions):
    """Recover the successful offers in the fitted suffix, including partial publications."""
    pending = fit["pending_records"]
    rows = []
    for i in range(index-1, -1, -1):
        if len(rows) == pending:
            break
        r = offers[i]
        if offers[i+1]["accepted_before"] == r["accepted_before"]:
            continue
        decision = decisions[r["tick"], r["prepared_us"]]
        kind = ("restored" if r.get("restoring") else "packed" if decision.get("packed") else
                "reduced" if decision["skipped"] else "full")
        rows.append(dict(offered=r["offered"], tick=r["tick"], prepared_us=r["prepared_us"],
                         part=r["part"], kind=kind, payload=r["bytes"]))
    payload = sum(r["payload"] for r in rows)
    charged = payload + len(rows)*fit["record_cost_bytes"]
    require(len(rows) == pending and payload == fit["pending_payload_bytes"]
            and charged == offers[0]["available"]-offers[index]["available"], "inconsistent older record charges")
    return dict(records=rows[::-1], payload=payload, charged=charged,
                publications=len({(r["tick"], r["prepared_us"]) for r in rows}),
                counts=dict(Counter(r["kind"] for r in rows)))


def confirmation_queue(paths, source, read, decisions=None):
    """Condition the construction interval on receipt and the fitted FIFO suffix."""
    offers = paths.offers
    tick, prepared = int(source["tick"]), int(source["preparedUs"])
    candidates = []
    fits = {}
    require(read[0] <= read[1] < offers[-1]["before_us"], "unbracketed confirming read")
    for i, row in enumerate(offers):
        if (row["tick"], row["prepared_us"], row["bytes"]) != (tick, prepared, source["bytes"]):
            continue
        send = row["send_us"]
        if row.get("restoring") or send > read[1]:
            continue
        rank = row["accepted_before"]
        require(i+1 < len(offers), "missing acceptance sample for confirming offer")
        if offers[i+1]["accepted_before"] == rank:
            continue
        start, end = send, read[1]
        baseline = row
        last_pending = first_removed = None
        for after in offers[i+1:]:
            if after["before_us"] > end:
                break
            if not after["available"]:
                continue
            index = after["offered"]
            if index not in fits:
                fits[index] = DISPATCH["ADMISSION"]["pending_suffix"](offers, after, 0, allow_saturation=True)
            fit = fits[index]
            require(fit is not None, "inconsistent confirming FIFO suffix")
            head = after["accepted_before"]-fit["pending_records"]
            if head > rank:
                first_removed = after["send_us"]-send
                end = min(end, after["send_us"])
                break
            baseline = after
            start = after["before_us"]
            last_pending = start-send
        builds = counter_windows(paths, "packetized", baseline["packetized"], start, end)
        if not builds:
            continue
        earliest, latest = min(w[0] for w in builds), max(w[1] for w in builds)
        udp = counter_windows(paths, "udp_tx", baseline["udp_tx"], earliest, read[1])
        initial = DISPATCH["ADMISSION"]["pending_suffix"](offers, row, 0, allow_saturation=True)
        candidates.append(dict(offered=row["offered"], part=row["part"],
                               older=older_records(offers, i, initial, decisions) if initial and decisions else None,
                               pending_before=initial["pending_records"] if initial else None,
                               path=paths.restart(row, send),
                               pending_through_us=last_pending, removed_by_us=first_removed,
                               construction_us=[earliest-send, latest-send],
                               construction_to_read_us=[max(0, read[0]-latest), read[1]-earliest],
                               possible_frames=sum(w[2] for w in builds),
                               possible_udp=sum(w[2] for w in udp)))
    require(candidates, "no observed construction compatible with confirming state")
    return dict(candidates=candidates, **{
        key: [min(c[key][0] for c in candidates), max(c[key][1] for c in candidates)]
        for key in ("construction_us", "construction_to_read_us")})


def movement_stages(event, offers, source, restored, read_us, callback_ms):
    """Trace the first accepted movement acknowledgement back to its own state offer."""
    gateway = round(event["gateway"]*1000)
    admitted = round(event["admitted"]*1000)
    applied = event["movement_us"]
    prepared = int(source["preparedUs"])
    require(gateway <= admitted <= applied <= prepared and event["movement_tick"] <= int(source["tick"]),
            "movement clock regression")
    calls = [r["send_us"] for r in offers if r["tick"] == int(source["tick"]) and
             r["prepared_us"] == prepared and r["bytes"] == source["bytes"] and not r.get("restoring")]
    require(calls and prepared <= min(calls) <= restored+read_us[1], "missing movement state offer")
    return dict(gateway_us=gateway-restored, admission_us=admitted-gateway, application_us=applied-admitted,
                preparation_us=prepared-applied, skipped_ticks=int(source["tick"])-event["movement_tick"],
                offer_us=[min(calls)-prepared, max(calls)-prepared],
                offer_to_read_us=[max(0, restored+read_us[0]-max(calls)), restored+read_us[1]-min(calls)],
                read_to_callback_us=round((callback_ms-source["readUnixMs"])*1000))


def restart_writes(trace, wire, event, restored, moved=()):
    """Bound the write time without assigning a repeated endpoint to one attempt."""
    restart, last = event["sequence"], event["gateway_last"]
    gateway = round(event["gateway"]*1000)-restored
    lo, hi = wire["host_minus_predictor_clock_ms"]
    require(last >= restart and lo <= hi, "invalid gateway endpoint or clock")

    def interval(t):
        return [floor((t+lo)*1000)-restored, ceil((t+hi)*1000)-restored]

    def identity(r):
        return r["realm"], r["connection"], r["id"]

    def ours(row):
        return int(row["actor"]) == int(wire["actor"]) and int(row["session"]) == int(wire["session"])

    steps = [s for s in trace["steps"] if ours(s) and int(s["seq"]) == restart]
    require(len(steps) == 1, "ambiguous restart input")
    step = steps[0]
    receipts = {identity(r): r for r in trace["datagramWrites"]}
    require(len(receipts) == len(trace["datagramWrites"]), "duplicate write receipt")
    calls = {c["cycle"]: c for c in trace["sendCalls"] if ours(c) and c["generation"] == step["generation"]}
    require(len(calls) == len(trace["sendCalls"]), "ambiguous sender cycle")
    written = set()
    attempts, candidates = [], []
    for row in trace["walkWrites"]:
        context = row.get("predictor")
        if not context or not ours(context) or int(row["last"]) < restart:
            continue
        cycle = context["cycle"]
        call = calls.get(cycle)
        require(call and call["atUnixMs"] <= row["atUnixMs"] <= row["doneUnixMs"] <= call["doneUnixMs"]
                and call.get("desiredSize") == context.get("desiredSize"), "unmatched send cycle")
        written.add(cycle)
        first, end = int(row["first"]), int(row["last"])
        require(1 <= row["count"] <= 24 and end-first+1 == row["count"], "invalid input range")
        at = interval(row["atUnixMs"])
        if at[0] > gateway or (first > restart and end != last):
            continue
        receipt = receipts.pop(identity(row), None)
        require(receipt and row["lane"] == "wt-datagram" and not row.get("threw")
                and int(row["actor"]) == int(wire["actor"]) and context["generation"] == step["generation"]
                and ("desiredSize" not in context or receipt["desiredSize"] == context["desiredSize"]),
                "unmatched browser write")
        settled = receipt.get("settledUnixMs")
        require(row["atUnixMs"] <= row["doneUnixMs"] and
                ((settled is None and "ok" not in receipt) or
                 (settled is not None and row["doneUnixMs"] <= settled and type(receipt["ok"]) is bool)),
                "invalid write settlement")
        item = dict(id=row["id"], cycle=cycle, first=first, last=end, at_us=at, desired_size=receipt["desiredSize"],
                    repeated=str(end) == context.get("offeredEnd"),
                    settled_us=interval(settled) if settled is not None else None, ok=receipt.get("ok"))
        if first <= restart:
            require(step["atUnixMs"] <= row["atUnixMs"] and
                    (not attempts or attempts[-1]["at_us"] <= at), "unordered restart write")
            attempts.append(item)
        if end == last:
            candidates.append(item)
    require(attempts and candidates, "missing covering write or gateway endpoint")

    def bounds_for(rows, minimum):
        eligible = [r for r in rows if r["at_us"][0] <= gateway-minimum]
        if not eligible:
            return None
        earliest = min(r["at_us"][0] for r in eligible)
        latest = min(gateway-minimum, max(r["at_us"][1] for r in eligible))
        return dict(count=len(eligible), covering=sum(r["first"] <= restart for r in eligible),
                    write_us=[earliest, latest], to_gateway_us=[gateway-latest, gateway-earliest])

    deferred = []
    for cycle, call in calls.items():
        first = int(call["applied"])+1
        end = first+min(24, call["pending"])-1
        at = interval(call["atUnixMs"])
        if (at[0] >= 0 and at[1] < gateway and first <= restart <= end and call.get("deferRepeats")
                and call.get("offeredEnd") == str(end) and call["desiredSize"] <= 0 and cycle not in written
                and cycle not in moved):
            deferred.append(cycle)
    return dict(sequence=restart, gateway_last=last, gateway_us=gateway, deferred_cycles=deferred,
                created_us=interval(step["atUnixMs"]), attempts=attempts,
                endpoint=bounds_for(candidates, 0), nominal=bounds_for(candidates, 30000))


def retry_cost(trace, wire, restored, enabled):
    """Charge the observed sender window and bracket unsettled writes at each offer."""
    calls = trace["sendCalls"]
    require(calls and all(("retryAt" in c) == enabled and c.get("deferRepeats") for c in calls),
            "unexpected blocked retry policy")
    audit = runpy.run_path(str(Path(__file__).with_name("check-door-walk-bytes.py")))
    retries = audit["retry_cycles"](calls)
    require(len(retries) == wire["repeat_pressure"].get("extra", 0), "retry count differs from byte audit")
    lo, hi = wire["host_minus_predictor_clock_ms"]
    def key(r):
        return r["realm"], r["connection"], r["id"]

    receipts = {key(r): r for r in trace["datagramWrites"]}
    pending, peak, extra, changed = [], [0, 0], [], []
    total = count = 0
    for row in trace["walkWrites"]:
        context = row.get("predictor")
        if not context:
            continue
        receipt = receipts.pop(key(row), None)
        require(receipt and receipt["desiredSize"] == context["desiredSize"], "unmatched retry receipt")
        at = row["atUnixMs"]
        # Ties can place a previous settlement on either side of the write.
        pending = [end for end in pending if end >= at]
        peak = [max(peak[0], 1+sum(end > at for end in pending)), max(peak[1], 1+len(pending))]
        settled = receipt.get("settledUnixMs", float("inf"))
        require(settled >= row["doneUnixMs"] >= at, "invalid settlement timing")
        pending.append(settled)
        total += row["wireBytes"]
        count += 1
        interval = [floor((at+lo)*1000)-restored, ceil((at+hi)*1000)-restored]
        if context["cycle"] in retries:
            require(receipt["desiredSize"] == 0 and context["offeredEnd"] == row["last"],
                    "retry changed the prefix")
            extra.append(dict(cycle=context["cycle"], at_us=interval, bytes=row["wireBytes"]))
        if row["last"] != context.get("offeredEnd") and interval[1] >= 0:
            changed.append(interval)
    require({e["cycle"] for e in extra} == retries and len(extra) == len(retries), "missing or duplicate retry")
    certain = next((t[1] for t in changed if t[0] >= 0), None)
    return dict(offers=count, bytes=total, extra=extra, extra_bytes=sum(e["bytes"] for e in extra),
                peak_pending=peak, first_changed_us=[max(0, changed[0][0]), certain] if changed else None)


def pose_cost(trace, wire, restored, enabled, initial):
    """Measure callback to changed offer on the browser clock, excluding clock offset."""
    calls = trace["sendCalls"]
    require(all(c.get("sendOnPose", False) is enabled for c in calls), "wrong pose send arm")
    audit = runpy.run_path(str(Path(__file__).with_name("check-door-walk-bytes.py")))
    moved = audit["moved_cycles"](calls)
    audit["check_pose_sends"](calls, trace["acks"])
    pose = {c["cycle"] for c in calls if c.get("fromPose")}
    cost = retry_cost(trace, wire, restored, False)
    rows = [r for r in trace["walkWrites"] if r.get("predictor")]
    writes = Counter(r["predictor"]["cycle"] for r in rows)
    require(not moved.intersection(writes) and all(writes[k] == 1 for k in pose)
            and wire["repeat_pressure"].get("pose", 0) == len(pose)
            and wire["repeat_pressure"].get("moved", 0) == len(moved), "unverified moved write")
    matches = [a for a in trace["acks"] if a["accepted"] and int(a["seq"]) == initial["seq"]
               and a["packet"]["read"]["index"] == initial["index"]]
    require(len(matches) == 1, "ambiguous initial walking callback")
    ack = matches[0]
    row = next((r for r in rows if r["atUnixMs"] >= ack["doneUnixMs"] and
                int(r["last"]) > int(r["predictor"]["offeredEnd"])), None)
    require(row is not None, "no changed offer after walking callback")
    ctx = row["predictor"]
    require(bool(ctx.get("fromPose")) == (ctx["cycle"] in pose), "wrong pose write identity")
    cost.update(pose_cycles=sorted(pose), moved_cycles=sorted(moved),
                changed_cycle=ctx["cycle"], changed_on_pose=ctx["cycle"] in pose,
                callback_to_write_us=round((row["atUnixMs"]-ack["atUnixMs"])*1000),
                replay_us=round((ack["doneUnixMs"]-ack["atUnixMs"])*1000),
                after_replay_us=round((row["atUnixMs"]-ack["doneUnixMs"])*1000),
                applied_since_callback=int(ctx["applied"])-int(ack["seq"]),
                changed_end=int(row["last"]), writer_capacity=ctx["desiredSize"])
    return cost


def movement_recovery(trace, wire, restored, restart, event=None, offers=(), paths=None, decisions=None):
    """Match the first accepted walking state and the first covering the regional restart."""
    lo, hi = wire["host_minus_predictor_clock_ms"]

    def interval(stamp):
        return [floor((stamp+lo)*1000)-restored, ceil((stamp+hi)*1000)-restored]

    reads = {}
    first = None
    for row in trace["datagramReads"]:
        if "tick" not in row:
            continue
        key = row["connection"], row["index"]
        require(key not in reads, "duplicate state read")
        reads[key] = row
        at = interval(row["readUnixMs"])
        if first is None and at[1] >= 0:
            require(at[0] >= 0, "ambiguous first read around removal")
            prepared = int(row["preparedUs"])-restored
            first = dict(index=row["index"], tick=int(row["tick"]), read_us=at,
                         age_us=[t-prepared for t in at])

    result = dict(first_read=first)
    for row in trace["acks"]:
        if not row["accepted"]:
            continue
        at = interval(row["atUnixMs"])
        if at[1] < 0:
            continue
        require(at[0] >= 0 and int(row["actor"]) == int(wire["actor"]) and
                int(row["session"]) == int(wire["session"]), "ambiguous walking acknowledgement")
        packet = row["packet"]
        ref = packet["read"]
        source = reads[ref["connection"], ref["index"]]
        require(source["readUnixMs"] == ref["readUnixMs"] <= row["atUnixMs"] and
                all(int(source[k]) == int(packet[k]) for k in ("tick", "preparedUs")),
                "walking acknowledgement does not match state read")
        seq = int(row["seq"])
        ack = dict(index=ref["index"], tick=int(packet["tick"]), at_us=at, seq=seq,
                   advanced=seq-int(row["previousApplied"]), revision=int(row["revision"]),
                   replayed=row["replayCount"], age_us=[t+restored-int(packet["preparedUs"]) for t in at])
        if "initial" not in result:
            result["initial"] = ack
            initial_ms = row["atUnixMs"]
        if seq >= restart:
            require(row["atUnixMs"] >= initial_ms, "movement callback precedes initial pose")
            result["callback_to_confirmation_us"] = round((row["atUnixMs"]-initial_ms)*1000)
            result["movement"] = ack
            if paths is not None:
                read = [restored+t for t in interval(source["readUnixMs"])]
                result["confirmation_queue"] = confirmation_queue(paths, source, read, decisions)
            if event is not None:
                result["stages"] = movement_stages(event, offers, source, restored,
                                                   interval(source["readUnixMs"]), row["atUnixMs"])
            break
    require(first and "movement" in result, "incomplete walking recovery")
    return result


def freshness(root, wire, offers, decisions, paths=None, network=None, event=None, retry=None, pose=None,
              quarter=False, fields=None, release=False):
    trace = read(root / "network-trace.json")
    positions = read(root / "positions-and-latency.json")
    cut, restored = (round(positions["cut_"+key+"_unix_ms"]*1000) for key in ("installed", "removed"))
    offsets = [round(v*1000) for v in wire["host_minus_predictor_clock_ms"]]
    require(len(offsets) == 2 and offsets[0] <= offsets[1], "invalid browser clock")
    sizes = Counter((r["tick"], r["prepared_us"], r["bytes"], r.get("restoring", False)) for r in offers)
    if fields is not None:
        identities = Counter((r["tick"], r["prepared_us"], r["bytes"], r.get("restoring", False),
                              frozenset(fields[r["offered"]][0])) for r in offers)
    receipts = []
    reads = []
    restorations = defaultdict(set)
    freshest = {}
    improved = 0
    roster = set()
    for r in trace["datagramReads"]:
        if "tick" not in r:
            continue
        key = int(r["tick"]), int(r["preparedUs"])
        stamp = round(r["readUnixMs"]*1000)
        ids = set(map(int, r["transforms"]))
        decision = decisions[key]
        if decision.get("coalesce"):
            held = ids.intersection(decision["held_ids"])
        else:
            held = {e for e in ids if e % decision.get("groups", 2) != (decision.get("phase", decision["parity"]) ^ 1)}
        restored_part = bool(decision["skipped"] and held)
        identity = (*key, r["bytes"], restored_part)
        require(sizes[identity] > 0 and (not reads or reads[-1][0] <= stamp), "unmatched transform receipt")
        sizes[identity] -= 1
        if fields is not None:
            fragment = (*identity, frozenset(ids))
            require(identities[fragment] > 0, "transform identity differs from encoded offer")
            identities[fragment] -= 1
        if network is not None:
            lo, hi = wire["host_minus_predictor_clock_ms"]
            receipts.append((identity, [floor((r["readUnixMs"]+lo)*1000)-restored,
                                        ceil((r["readUnixMs"]+hi)*1000)-restored]))
        require(len(ids) == len(r["transforms"]) and (not restored_part or
                held == ids), "unexpected transform")
        if restored_part:
            require(restorations[key].isdisjoint(ids), "duplicate restored transform")
            restorations[key].update(ids)
            require(len(restorations[key]) <= decision["restored"], "too many restored transforms")
            improved += sum(key[1] > freshest.get(e, -1) for e in ids)
        for e in ids:
            freshest[e] = max(freshest.get(e, -1), key[1])
        reads.append((stamp, key[1], ids))
        roster.update(ids)
    roster.discard(int(wire["actor"]))
    require(reads and reads[-1][0]+offsets[0] >= restored+2000000 and roster, "incomplete recovery")
    # Static transforms have occasional reminders. Keep their ages in the
    # full population and separately follow the frequent pre-cut senders.
    frequent = {e for e in roster if sum(e in ids and cut-1000000 <= prepared < cut
                                       for _, prepared, ids in reads) >= 10}
    require(frequent, "missing frequent transforms")

    def phases(entities):
        return {name: [ages(reads, entities, start, start+1000000, offset) for offset in offsets]
                for name, start in (("before", cut-1000000), ("recovery", restored), ("following", restored+1000000))}

    result = dict(entities=sorted(roster), frequent=sorted(frequent), all_ages=phases(roster),
                  frequent_ages=phases(frequent))
    if release:
        result["release_age"] = release_age(offers, decisions, reads, frequent, offsets, cut, restored)
    if paths:
        gap = paths.udp_gap(restored)
        gap["queue"] = silent_queue(offers, paths, restored, gap, sizes)
        if network is not None:
            gap["cut_path"] = cut_path(gap, removal_window(network, restored), offers, receipts)
            if retry is not None:
                gap["retry_cost"] = retry_cost(trace, wire, restored, retry)
            gap["movement_recovery"] = movement_recovery(trace, wire, restored, event["sequence"], event, offers,
                                                         paths if pose is not None or quarter else None, decisions)
            if pose is not None:
                gap["pose_cost"] = pose_cost(trace, wire, restored, pose, gap["movement_recovery"]["initial"])
            moved = gap.get("pose_cost", {}).get("moved_cycles", ())
            gap["restart_writes"] = restart_writes(trace, wire, event, restored, moved)
        result["udp_gap"] = gap
    if any(row.get("reserve") == 3 for row in decisions.values()):
        # Browser recording covers only part of the connection. Compare
        # original ticks within the observed span, including gaps in reads.
        observed = [int(r["tick"]) for r in trace["datagramReads"] if "tick" in r]
        lo, hi = min(observed), max(observed)
        if any("packed" in r for r in decisions.values()):
            missing = Counter()
            for (tick, prepared, _, extra), n in sizes.items():
                if not extra:
                    missing[tick, prepared] += n
            result["recovery_prefix"] = recovery_prefix(offers, restored, hi, missing, paths)
            result["primary_receipts"] = primary_receipts(offers, decisions, missing, lo, hi, cut, restored)
        sent = [r["restored"] for (tick, _), r in decisions.items() if lo <= tick <= hi and r.get("restored")]
        result["restored_reads"] = dict(tick_span=[lo, hi], offered_publications=len(sent),
                                        send_calls=restore_phases(offers, lo, hi, cut, restored),
                                        offered_transforms=sum(sent), publications=len(restorations),
                                        transforms=sum(map(len, restorations.values())), freshest=improved,
                                        infrequent=sum(len(ids & (roster-frequent)) for ids in restorations.values()))
    return result


def compare(folders, *, path=False, pressure=False, reserve=1, packing=False, cohort=None, cut=False, retry=False, pose=False, quarter=False, trace_values=False, coalesce=False, hold_bytes=None, release=False):
    results = {clock: {} for clock in ("frame", "wake")}
    if cohort is None:
        cohort = {}
    traces = cohort.setdefault("traces", set())
    for folder in folders:
        report = read(folder / "paired-trials.json")
        require(report.get("reserve_pairs", 1) == reserve, "different pressure thresholds")
        require(report.get("compare_packing", False) is packing, "wrong packing comparison")
        require(report.get("compare_retry", False) is retry, "wrong retry comparison")
        require(report.get("compare_pose", False) is pose, "wrong pose comparison")
        require(report.get("compare_quarter", False) is quarter, "wrong quarter comparison")
        require(report.get("trace_values", False) is trace_values, "wrong transform trace arm")
        require(report.get("compare_coalesce", False) is coalesce, "wrong coalescing comparison")
        require(report.get("hold_bytes") == hold_bytes, "wrong held byte comparison")
        require(report.get("compare_release", False) is release, "wrong release comparison")
        sampled = report["pressure_arm" if pressure else "sample_clock"]
        require(report["comparison"] == "frame-pair" and report["turn_ms"] == 0 and sampled in results,
                "unexpected clock comparison")
        inputs = {k: report[k] for k in ("assets", "server_sha256", "manifest_sha256", "probe_files_sha256",
                                         "audit_files_sha256", "scenario_sha256", "observer_sha256")}
        require(inputs == cohort.setdefault("inputs", inputs), "different frozen inputs")
        require(len(report["trials"]) == 2, "incomplete clock pair")
        for i, trial in enumerate(report["trials"], 1):
            clock = trial["name"].removeprefix("frame-")
            require(trial["complete"] and trial["order"] == i and trial["name"] == trial["directory"]
                    and trial["mode"] == "page" and trial["transport"] == "webtransport"
                    and trial["name"] == ("frame-frame" if i == 1 else "frame-wake"), "unexpected visit")
            root = folder / trial["directory"]
            network = read(root / "network.json")
            enabled = clock == sampled
            require(network["complete"] and network["server_sha256"] == report["server_sha256"]
                    and network["manifest_sha256"] == report["manifest_sha256"]
                    and ("osage_datagram_clock=trace" in network["region_log_filter"].split(",")) == (pressure or enabled)
                    and trial["network_sha256"] == DISPATCH["digest"](root / "network.json"), "wrong capture inputs")
            require(network["profile"] == cohort.setdefault("profile", network["profile"]), "different network profile")
            wire, restart, fifo, event, snapshots = DISPATCH["restart_context"](root)
            trace, session = wire["trace_sha256"], wire["session"]
            require(trace == trial["trace_sha256"] and trace not in traces, "wrong or repeated trace")
            traces.add(trace)
            log = root / "region.log"
            events = DISPATCH["ADMISSION"]["MIRROR"]["read_server"](log)
            offers, *_ = DISPATCH["ADMISSION"]["quic_samples"](log, session, events)
            samples = list(clock_samples(log, session))
            timer = [(r["before_us"], r["after_us"], r["packetized"]) for r in samples]
            paths = PathClock(offers, samples) if path else None
            require(bool(timer) == (pressure or enabled), "wrong sampler arm")
            first = round(event["admitted"]*1000)
            next_us = next((round(t*1000)-first for t, _, tail in snapshots if tail > event["tail"]), None)
            arm = "probe" if enabled else "control"
            require(arm not in results[clock], "duplicate arm")
            ticks = admission_ticks(log, wire["actor"], fifo)
            result = dict(trace=trace, restart=restart, next_us=next_us)
            if pressure:
                settlements = budget_rows(log, session, "osage_datagram_settle") if reserve == 3 else ()
                packed_pair = retry or pose or quarter or coalesce
                cost, decisions = budget_cost(budget_rows(log, session), offers, enabled or packing or packed_pair, reserve,
                                              settlements, packing=packing or packed_pair,
                                              pack=packed_pair or (packing and enabled),
                                              quarter=quarter and enabled, extend=release and enabled)
                per_entity = coalesce and (enabled or hold_bytes is not None)
                require(all(d.get("coalesce", False) is per_entity for d in decisions.values()),
                        "wrong coalescing arm")
                fields = None
                if trace_values:
                    fields = transform_fields(log, session, offers)
                    if coalesce:
                        result["pressure_pairs"] = pressure_pairs(offers, decisions)
                    if per_entity:
                        cap = (hold_bytes if enabled or release else 0) if hold_bytes is not None else None
                        result["coalescing"] = check_coalescing(hold_rows(log, session), offers, decisions, fields, cap)
                    result["queued_values"] = queue_value_report(offers, decisions, fields)
                    require(len(result["queued_values"]["snapshots"]) + result["queued_values"]["censored"]
                            == cost["pressured"], "missing pressure snapshots")
                cost.update(restart_budget(offers, timer, first, decisions))
                result["budget"] = cost
                result["transform_age_us"] = freshness(root, wire, offers, decisions, paths, network if cut else None,
                                                       event, enabled if retry else None, enabled if pose else None, quarter or coalesce, fields, release)
            results[clock][arm] = dict(result, **measure(offers, timer, first, ticks, paths))
    for pair in results.values():
        require(pair.keys() == {"control", "probe"}, "missing clock arm")
        if pressure:
            for group in ("entities", "frequent"):
                require(pair["probe"]["transform_age_us"][group] == pair["control"]["transform_age_us"][group],
                        "different transform populations")
        pair["probe_minus_control_us"] = {
            k: pair["probe"][k]["p95"] - pair["control"][k]["p95"]
            for k in ("writer_us", "publication_gap_us", "send_us")}
    return results


def match_poses(reports, limit_us):
    """Enumerate all timing-compatible contrasts, including any reuse of a visit."""
    def sample(pair, arm):
        gap = pair[arm]["transform_age_us"]["udp_gap"]
        recovery = gap["movement_recovery"]
        cost = gap["pose_cost"]
        stages = recovery["stages"]
        initial = recovery["initial"]["at_us"]
        processing = sum(stages[k] for k in ("admission_us", "application_us", "preparation_us"))
        return dict(initial=initial, confirmed=recovery["movement"]["at_us"],
                    queue=recovery.get("confirmation_queue"),
                    to_gateway=[stages["gateway_us"]-t for t in reversed(initial)],
                    gateway_to_offer=[processing+t for t in stages["offer_us"]],
                    offer_to_read=stages["offer_to_read_us"], read_to_callback=stages["read_to_callback_us"],
                    crossed=bool(gap["cut_path"]["witnesses"]),
                    confirmation_us=recovery["callback_to_confirmation_us"],
                    write_us=cost["callback_to_write_us"],
                    endpoint_match=gap["restart_writes"]["gateway_last"] == cost["changed_end"],
                    on_pose=cost["changed_on_pose"])

    def difference(probe, control):
        return [probe[0]-control[1], probe[1]-control[0]]

    result = {}
    for clock in ("frame", "wake"):
        controls = [sample(r[clock], "control") for r in reports]
        probes = [sample(r[clock], "probe") for r in reports]
        matches = []
        rejected = Counter()
        for i, control in enumerate(controls, 1):
            for j, probe in enumerate(probes, 1):
                delta = difference(probe["initial"], control["initial"])
                if max(map(abs, delta)) > limit_us:
                    rejected["timing"] += 1
                elif probe["crossed"] != control["crossed"]:
                    rejected["crossing"] += 1
                else:
                    stages = {k: difference(probe[k], control[k])
                              for k in ("to_gateway", "gateway_to_offer", "offer_to_read")}
                    if control["queue"] and probe["queue"]:
                        for key in ("construction", "construction_to_read"):
                            stages[key] = difference(probe["queue"][key+"_us"], control["queue"][key+"_us"])
                    stages["read_to_callback"] = probe["read_to_callback"]-control["read_to_callback"]
                    matches.append(dict(control_run=i, probe_run=j, initial_delta_us=delta,
                                        stage_deltas_us=stages,
                                        restored_to_confirmation_delta_us=difference(
                                            probe["confirmed"], control["confirmed"]),
                                        callback_to_confirmation_delta_us=probe["confirmation_us"]-control["confirmation_us"],
                                        callback_to_write_delta_us=probe["write_us"]-control["write_us"],
                                        endpoint_matches=[control["endpoint_match"], probe["endpoint_match"]],
                                        changed_on_pose=probe["on_pose"]))
        result[clock] = dict(matches=matches, rejected=dict(rejected))
    return dict(limit_us=limit_us, **result)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pairs", type=Path, nargs=2)
    parser.add_argument("--path", action="store_true", help="require periodic ACK and UDP counters")
    parser.add_argument("--pressure", action="store_true", help="compare two fully sampled budget pairs")
    parser.add_argument("--reserve-pairs", type=int, choices=(1, 3), default=1)
    parser.add_argument("--compare-packing", action="store_true")
    parser.add_argument("--repeat", action="append", type=Path, nargs=2, default=[],
                        help="additional pair directories with the same frozen inputs and distinct traces")
    parser.add_argument("--cut-path", action="store_true", help="check the S5 removal window and browser reads")
    parser.add_argument("--compare-retry", action="store_true")
    parser.add_argument("--compare-pose", action="store_true")
    parser.add_argument("--match-pose-us", type=int, help="maximum absolute initial callback difference across runs")
    parser.add_argument("--compare-quarter", action="store_true")
    parser.add_argument("--trace-values", action="store_true")
    parser.add_argument("--compare-coalesce", action="store_true")
    parser.add_argument("--hold-bytes", type=int)
    parser.add_argument("--compare-release", action="store_true")
    args = parser.parse_args()
    if args.compare_release and not args.hold_bytes:
        parser.error("--compare-release requires --hold-bytes")
    if args.hold_bytes is not None and (not args.compare_coalesce or args.hold_bytes <= 0):
        parser.error("--hold-bytes requires a positive limit and --compare-coalesce")
    if args.compare_coalesce and (not args.trace_values or not args.cut_path or args.compare_quarter
                                  or args.compare_pose or args.compare_retry or args.compare_packing or args.reserve_pairs != 3):
        parser.error("--compare-coalesce requires --trace-values --cut-path --reserve-pairs 3 without another comparison")
    if args.trace_values and not (args.compare_quarter or args.compare_coalesce):
        parser.error("--trace-values requires --compare-quarter or --compare-coalesce")
    if args.compare_quarter and (not args.cut_path or args.reserve_pairs != 3 or args.compare_pose
                                 or args.compare_retry or args.compare_packing):
        parser.error("--compare-quarter requires --cut-path --reserve-pairs 3 without another comparison")
    if args.match_pose_us is not None and (not args.compare_pose or not args.repeat or args.match_pose_us < 0):
        parser.error("--match-pose-us requires a nonnegative limit, --compare-pose and --repeat")
    if args.compare_pose and (not args.cut_path or args.reserve_pairs != 3 or args.compare_packing or args.compare_retry):
        parser.error("--compare-pose requires --cut-path --reserve-pairs 3 without another comparison")
    if args.compare_retry and (not args.cut_path or args.reserve_pairs != 3 or args.compare_packing):
        parser.error("--compare-retry requires --cut-path --reserve-pairs 3 without --compare-packing")
    if args.cut_path and not (args.pressure and args.path):
        parser.error("--cut-path requires --pressure --path")
    if args.compare_packing and args.reserve_pairs != 3:
        parser.error("--compare-packing requires --reserve-pairs 3")
    if args.reserve_pairs == 3 and not args.pressure:
        parser.error("--reserve-pairs 3 requires --pressure")
    cohort = {}
    reports = [compare(pair, path=args.path, pressure=args.pressure, reserve=args.reserve_pairs,
                       packing=args.compare_packing, cohort=cohort, cut=args.cut_path, retry=args.compare_retry,
                       pose=args.compare_pose, quarter=args.compare_quarter, trace_values=args.trace_values,
                       coalesce=args.compare_coalesce, hold_bytes=args.hold_bytes,
                       release=args.compare_release) for pair in [args.pairs, *args.repeat]]
    output = reports if args.repeat else reports[0]
    if args.match_pose_us is not None:
        output = dict(runs=reports, pose_matches=match_poses(reports, args.match_pose_us))
    print(json.dumps(output, indent=2))
