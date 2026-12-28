#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Score held opening notice corrections at recorded draw starts and ends."""

from bisect import bisect_left, bisect_right
from datetime import datetime
from itertools import product
import hashlib
import json
import math
from pathlib import Path
from tempfile import TemporaryDirectory
import runpy
import subprocess
import sys

POSE = runpy.run_path(str(Path(__file__).with_name("check-door-network-trace.py")))
require, horizontal = POSE["require"], POSE["horizontal"]


def score(times, feet, clock, start, end, regional, *, informed=None, deadlines=None, after=None, reach=None, direction=None, joined=None, sample_errors=None):
    """Sample at 60 Hz. Never credit a later draw before its timestamp."""
    require(len(times) == len(feet) > 1 and all(a < b for a, b in zip(times, times[1:]))
            and all(len(p) == 3 and all(map(math.isfinite, p)) for p in feet)
            and clock[0] <= clock[1] and start < end, "invalid draw series")
    stamps = [r[0] for r in regional]
    require(stamps == sorted(stamps) and stamps and stamps[0] <= start, "invalid regional history")
    errors = []
    if direction is not None:
        require(len(direction) == 2 and abs(math.hypot(*direction)-1) < .001, "invalid approach direction")
        counts = {side: [0, 0] for side in ("ahead", "behind")}
    if joined is not None:
        require(direction is not None and 0 < joined < len(times), "invalid return to ordinary walking")
        phases = {name: dict(samples=0, misses=[0, 0], ahead=[0, 0], behind=[0, 0])
                  for name in ("before", "uncertain", "after")}
    before = [0, 0]
    if informed is not None:
        first_use = bisect_left(times, informed)
        require(0 < first_use < len(times) and times[first_use] == informed, "missing informed frame")
    while (at := start + len(errors)*1000/60) < end:
        foot = regional[bisect_right(stamps, at)-1][1]
        # At exact equality either the preceding or the new draw may be visible.
        lo = bisect_left(times, at-clock[1])-1
        hi = bisect_right(times, at-clock[0])
        require(lo >= 0 and hi > lo, "missing preceding draw")
        values = [horizontal(foot, p) for p in feet[lo:hi]]
        errors.append((min(values), max(values)))
        if direction is not None:
            along = [(p[0]-foot[0])*direction[0]+(p[2]-foot[2])*direction[1] for p in feet[lo:hi]]
            if joined is not None:
                phase = phases["before" if hi <= joined else "after" if lo >= joined else "uncertain"]
                phase["samples"] += 1
                phase["misses"][0] += min(values) > .10
                phase["misses"][1] += max(values) > .10
            for side, sign in (("ahead", 1), ("behind", -1)):
                hits = [gap > .10 and delta*sign > 0 for gap, delta in zip(values, along)]
                counts[side][0] += all(hits)
                counts[side][1] += any(hits)
                if joined is not None:
                    phase[side][0] += all(hits)
                    phase[side][1] += any(hits)
        if informed is not None:
            # At the earliest possible completion an exactly tied sample
            # can benefit. The latest tied sample may still see the old foot.
            if reach is not None:
                # Optimistic lower bound. After the last uninformed presentation
                # spend 10 cm per linked frame in any direction, with hindsight.
                gap = horizontal(foot, feet[first_use-1])
                reach.append(min(values[j-lo] if j < first_use else max(0, gap-.10*(j-first_use+1))
                                 for j in range(lo, hi)))
            if after is not None and lo >= first_use:
                after.append(errors[-1])
            before[0] += at < informed+clock[0] and errors[-1][0] > .10
            before[1] += lo < first_use and max(values[:first_use-lo]) > .10
    if sample_errors is not None:
        sample_errors.extend(errors)
    if deadlines is not None:
        allowed = len(errors)-math.ceil(.95*len(errors))
        for side in (1, 0):
            misses = [i for i, pair in enumerate(errors) if pair[side] > .10]
            deadlines.append(start+misses[allowed]*1000/60 if len(misses) > allowed else None)
    travel = [horizontal(feet[i-1], feet[i]) for i in range(1, len(feet)) if times[i]+clock[0] < end]
    return dict(samples=len(errors), before=before if informed is not None else None,
                **({"join_phases": phases} if joined is not None else {}),
                **({"directional_misses": counts} if direction is not None else {}),
                max_jump_m=max(travel, default=0),
                p95_m=[POSE["stats"](list(values))["p95"] for values in zip(*errors)],
                misses=[sum(e > .10 for e in values) for values in zip(*errors)])


def trigger_schedule(frames, read, cost):
    """Serial rendering with a single inserted draw and no skipped ordinary frames."""
    require(math.isfinite(cost) and cost >= 0, "invalid trigger cost")
    index = bisect_right([f[0] for f in frames], read)
    require(0 < index < len(frames) and frames[index-1][4] < read < frames[index][0],
            "trigger overlaps recorded frame")
    times = [[f[1], f[2]] for f in frames[:index]] + [[read, read+cost]]
    free = read+cost
    delays = []
    for enter, draw, done, leave, end in frames[index:]:
        require(enter <= draw <= done <= leave <= end, "unordered frame")
        shift = max(0, free-enter)
        delays.append(shift)
        times.append([draw+shift, done+shift])
        free = end+shift
    return times, index, delays


def trigger_budget(frames, index, read, feet, clock, start, end, regional):
    """Find passing costs on a quarter-millisecond grid for fixed instant targets."""
    passing = [[], []]
    for q in range(201):
        times, inserted, _ = trigger_schedule(frames, read, q/4)
        require(inserted == index, "different trigger index")
        result = score([t[1] for t in times], feet, clock, start, end, regional)
        for k, p95 in enumerate(result["p95_m"]):
            if p95 <= .10:
                passing[k].append(q/4)
    return [dict(latest_ms=costs[-1] if costs else None, passing=len(costs)) for costs in passing]


def task_schedule(frames, tasks, receipt, cost):
    """Insert work inline and consume recorded idle time before delaying each frame."""
    require(cost >= 0 and math.isfinite(cost) and all(a <= b for a, b in tasks), "invalid page task")
    _, index, _ = trigger_schedule(frames, receipt, cost)
    # Merge nested work with frame spans. RunTask durations include time off CPU.
    spans = sorted(tasks + [(f[0], f[4]) for f in frames])
    cursor, free = receipt, receipt+cost
    ends = [f[2] for f in frames[:index]]+[free]
    delays = []
    pos = 0
    for frame in frames[index:]:
        boundary = frame[0]
        while pos < len(spans) and spans[pos][0] < boundary:
            a, b = spans[pos]
            if min(b, boundary) > cursor:
                free = max(free, a) + (min(b, boundary)-max(cursor, a))
                cursor = min(b, boundary)
            if b > boundary:
                break
            pos += 1
        delay = max(0, free-boundary)
        delays.append(delay)
        ends.append(frame[2]+delay)
        cursor, free = frame[4], frame[4]+delay
    return ends, index, delays


def display_slots(ends, displays, spread):
    """Use a common alignment for every draw. At a shared event only the last completed draw survives."""
    require(displays and displays == sorted(displays) and spread >= 0 and
            all(a < b for a, b in zip(ends, ends[1:])), "invalid display clock")
    # At every crossing include both orders of simultaneous completion and display.
    cuts = {-spread, spread}
    for t in ends:
        for d in displays[bisect_left(displays, t-spread):bisect_right(displays, t+spread)]:
            cuts.add(t-d)
    cuts = sorted(cuts)
    for lo, hi in zip(cuts, cuts[1:] or cuts):
        mid = (lo+hi)/2
        for find in (bisect_left, bisect_right):
            slots = {}
            for i, t in enumerate(ends):
                index = find(displays, t-mid)
                require(index < len(displays), "unbracketed display")
                slots[displays[index]] = i
            yield lo, hi, slots
    # Include exact endpoint ties outside the adjacent open interval.
    if spread:
        for shift, find in ((-spread, bisect_right), (spread, bisect_left)):
            slots = {}
            for i, t in enumerate(ends):
                index = find(displays, t-shift)
                require(index < len(displays), "unbracketed display")
                slots[displays[index]] = i
            yield shift, shift, slots


def display_score(ends, feet, displays, spread, inserted, receipt, clock, start, end, regional):
    reports, times, survives = [], [], []
    for lo, hi, slots in display_slots(ends, displays, spread):
        first = None
        if inserted is not None:
            first = next(t for t, i in slots.items() if i >= inserted)
            times.extend([first+lo-receipt, first+hi-receipt])
            survives.append(slots[first] == inserted)
        stamps, positions = list(slots), [feet[i] for i in slots.values()]
        bounds = [clock[0]+lo, clock[1]+hi]
        report = score(stamps, positions, bounds, start, end, regional, informed=first)
        # Bound the largest visible change in the recovery window. Only
        # consecutive surviving draws count, including entry from before start.
        changes = [(t, horizontal(positions[i-1], positions[i])) for i, t in enumerate(stamps) if i]
        report["jump_m"] = [
            max((d for t, d in changes if start <= t+bounds[0] and t+bounds[1] < end), default=0),
            max((d for t, d in changes if start <= t+bounds[1] and t+bounds[0] < end), default=0)]
        reports.append(report)
    keys = ["p95_m", "misses", "jump_m"]
    if times:
        keys.append("before")
    result = {key: [min(r[key][0] for r in reports), max(r[key][1] for r in reports)] for key in keys}
    if times:
        result.update(first_ms=[min(times), max(times)], survives=[all(survives), any(survives)])
    return result


def browser_scores(entry, frames, receipt, clock, start, end, regional):
    timing = entry["timing"]
    spread = timing["spread"]/1000
    displays = [t/1000 for t in timing["displayTimes"]]
    tasks = [(a/1000, b/1000) for a, b in timing["tasks"] if b/1000 >= receipt and a/1000 <= end-clock[0]]
    samples = timing["decodeNs"]
    require(samples == sorted(samples) and len(samples) == 256 and samples[0] >= 0, "invalid decode sample")
    decode = samples[math.ceil(.95*len(samples))-1]/1e6
    first = entry["draws"]["first"]
    shown = timing["presented"][first:]
    writer = "offer" in entry or "live" in entry
    paths = entry["draws"]["result"]
    original = paths["previewLoss4" if writer else "lead2"]["paths"]["extra"]
    n = len(original)
    require(len(shown) >= n and None not in shown[:n], "missing presentation link")
    times = [(t+timing["offset"])/1000 for t in shown[:n]]
    require(all(t+spread >= f[2] for t, f in zip(times, frames)), "presentation before completion")
    linked = score(times, original, [clock[0]-spread, clock[1]+spread], start, end, regional)
    runs = {}
    variants = [] if writer else [("zero2", "zero2", 0), ("fast2", "fast2", decode),
                ("previous2", "previous2", decode), ("previous2_1", "previous2", 1),
                ("previous2_5", "previous2", 5)]
    controls = {}
    if "contact" in entry["draws"]:
        variants.extend((name, name, decode) for name in entry["draws"]["result"]
                        if name.startswith("preview") and "trigger" in entry["draws"]["result"][name])
        for mode in (() if writer else ("loss", "previewLoss", "previewLead")):
            feet = entry["draws"]["result"][mode]["paths"]["extra"]
            require(len(shown) >= len(feet) and None not in shown[:len(feet)], "missing preview display")
            stamps = [(t+timing["offset"])/1000 for t in shown[:len(feet)]]
            controls[mode] = score(stamps, feet, [clock[0]-spread, clock[1]+spread], start, end, regional)
    if writer:
        key, mode = ("live", "previewIndependent") if "live" in entry else ("offer", "previewWriter")
        require(entry[key]["accepted"] == (mode in paths), "incorrect notice fallback")
        runs["loss"] = dict(display=display_score([f[2] for f in frames[:n]], original, displays,
                                                  spread, None, receipt, clock, start, end, regional))
    for name, mode, overhead in variants:
        data = entry["draws"]["result"][mode]
        feet = data["paths"]["front"]
        cost = data["trigger"]["cost"]+overhead
        ends, inserted, shifts = task_schedule(frames[:len(feet)-1], tasks, receipt, cost)
        require(inserted == data["trigger"]["index"], "wrong task trigger")
        rendered = score(ends, feet, clock, start, end, regional, informed=ends[inserted])
        proxy = display_score(ends, feet, displays, spread, inserted, receipt, clock, start, end, regional)
        runs[name] = dict(cost_ms=cost, delayed=sum(t > .001 for t in shifts),
                          next_ms=shifts[0], rendered=rendered, display=proxy)
    report = dict(decode_ms=decode, spread_ms=spread, linked=linked, runs=runs)
    if controls:
        report["controls"] = controls
    return report


def earlier_reads(history, offers, first, selected, admission, clock, receipt, displays, spread):
    """Include every possible matching offer, even ambiguous splits and overlarge payloads."""
    require(first <= selected and clock[0] <= clock[1] and spread >= 0
            and displays == sorted(displays) and displays and displays[0]+spread < receipt,
            "invalid carrier interval")
    result = []
    for row in history:
        at = row["readUnixMs"]
        if at+clock[1] < admission:
            continue
        require("tick" in row, "unknown earlier datagram")
        require(at <= receipt and displays[0]+spread < at, "unbracketed earlier read")
        matches = offers.get((int(row["tick"]), int(row["preparedUs"]), row["bytes"]), [])
        ids = sorted(r["offered"] for r in matches)
        require(ids, "missing earlier offer")
        # A tie at either read can favour the earlier carrier. Count even
        # opportunities that require different shifts as a conservative upper bound.
        slots = bisect_right(displays, receipt+spread)-bisect_left(displays, at-spread)
        result.append(dict(read=row["index"], offers=ids, possible=any(i >= first for i in ids),
                           gain_ms=receipt-at, display_upper=slots,
                           delay_ms=[at+c-admission for c in clock]))
    return result


def carrier_window(folder, trace, wire, positions, entry, visit):
    """Bound earlier reads using the first fitting pending or future offer in the queue replay."""
    require(visit["trace"] == entry["trace"], "different carrier trace")
    timed = visit["timed_drain"]
    packet = timed["deadline"]["signals"]["moving_packet"]
    admission = packet["constructed"][0]-timed["projection"]["joint"]["carrier"]["construction_ms"][0]
    choices = packet["queue"]["independent"]["attachments"]
    selected = choices["next" if "offer" in entry else "construction"]
    first = min(c["offered"] for c in (choices["queued"], choices["next"]) if "offered" in c)
    audit = runpy.run_path(str(Path(__file__).with_name("summarize-door-admission.py")))
    log = folder/"region.log"
    events = audit["MIRROR"]["read_server"](log)
    clock = wire["host_minus_predictor_clock_ms"]
    index = entry["read"]
    read = trace["datagramReads"][index]
    history = audit["datagram_history"](trace["datagramReads"], read["connection"], wire["session"],
                                       events, clock, [positions["cut_installed_unix_ms"],
                                                       positions["cut_removed_unix_ms"]])
    rows, offers = audit["quic_samples"](log, wire["session"], events, history)
    sampler = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
    timer = [(r["before_us"], r["after_us"], r["packetized"])
             for r in sampler["clock_samples"](log, wire["session"])]
    _, combined = sampler["observations"](rows, timer)
    actual = audit["independent_offer"](rows, combined, round(admission*1000),
                                       budgets=sampler["budget_rows"](log, wire["session"]), history=history)
    require(actual["attachments"] == choices and selected["outcomes"] == ["constructed"]
            and selected["read_ms"] == read["readUnixMs"] and selected["tick"] == int(read["tick"])
            and selected["size"] == read["bytes"], "different carrier selection")
    if "offer" in entry:
        offer = entry["offer"]
        last = max((x for x in trace["steps"]+trace["acks"] if x["doneUnixMs"] < read["readUnixMs"]),
                   key=lambda x: x["window"]["ordinal"])
        base = timed["projection"]["joint"]["base"]
        applied = int(last["window"]["applied"])
        require(offer["number"] == selected["offered"] and offer["tick"] == selected["tick"]
                and offer["preparedUs"] == int(read["preparedUs"])
                and offer["sendUs"] == selected["send_us"] >= offer["admittedUs"] == round(admission*1000)
                and offer["base"] == base and offer["applied"] == applied >= base
                and offer["accepted"] == (applied == base), "incorrect writer offer")
        return dict(offer, receipt_ms=[read["readUnixMs"]+c-admission for c in clock])
    boundary = bisect_right(rows, round(admission*1000), key=lambda r: r["before_us"])
    fit = audit["pending_suffix"](rows, rows[boundary-1], 1, allow_saturation=True)
    require(fit and choices["queued"]["index"] == -1-fit["pending_records"],
            "first fitting offer is not the queue head")
    timing = entry["timing"]
    displays = [t/1000 for t in timing["displayTimes"]]
    spread = timing["spread"]/1000
    receipt = read["readUnixMs"]
    prior = earlier_reads(history[:index], offers, first, selected["offered"], admission, clock,
                          receipt, displays, spread)
    previous = displays[bisect_right(displays, receipt+spread)-1]
    require(previous+spread < receipt, "ambiguous display at receipt")
    return dict(first_fitting=first, selected=selected["offered"], prior=prior,
                admission_ms=admission, read_ms=receipt,
                previous_display_ms=[previous-receipt-spread, previous-receipt+spread])


def opportunity_deadline(displays, bounds, excess, admission, expiry):
    """Bracket the last free display that can prevent the first excess miss."""
    limits = []
    for side, find in enumerate((bisect_left, bisect_right)):
        if excess[side] is None:
            limits.append(None)
            continue
        index = find(displays, excess[side]-bounds[1-side])-1
        require(index >= 0, "missing pre-deadline opportunity")
        # Use opposite bounds for eligibility and delivery to enclose all shifts.
        limits.append(min(displays[index]+bounds[side], expiry[side])-admission)
    return limits


def channel_delays(root):
    audit = runpy.run_path(str(Path(__file__).with_name("check-score-channel.py")))["audit"]
    channels = {}
    for trial in ("independent-1", "independent-2"):
        cell = root/trial/"webtransport"
        data = audit(cell, "independent")
        require(data == json.loads((cell/"score-channel.json").read_bytes()), "changed channel evidence")
        for reader in ("a", "b"):
            rows = [r for r in data["rows"] if not r["recovered"] and r["reader"] == reader
                    and r["field"] == "target" and r["lane"] == "independent"]
            require(len(rows) == len({r["revision"] for r in rows}) == 48, "missing independent observations")
            channels[trial+"_"+reader] = [r["commit_to_sdk_ms"] for r in rows]
    return channels


def channel_comparison(entry, trace, frames, clock, start, end, regional, channels):
    timing, offer = entry["timing"], entry["offer"]
    require(entry["independent"]["accepted"] == offer["accepted"], "different SDK admission")
    admission = offer["admittedUs"]/1000
    expiry = min(x["doneUnixMs"] for x in trace["steps"]+trace["acks"]
                 if int(x["window"]["applied"]) > offer["base"])
    spread = timing["spread"]/1000
    displays = [t/1000 for t in timing["displayTimes"]]
    feet = entry["draws"]["result"]["previewLoss4"]["paths"]["extra"]
    deadlines = []
    for lo, hi, slots in display_slots([f[2] for f in frames[:len(feet)]], displays, spread):
        bounds = [clock[0]+lo, clock[1]+hi]
        excess = []
        score(list(slots), [feet[i] for i in slots.values()], bounds, start, end, regional, deadlines=excess)
        deadlines.append(opportunity_deadline(displays, bounds, excess, admission, [expiry+c for c in clock]))
    low = min((d[0] for d in deadlines if d[0] is not None), default=None)
    high = None if any(d[1] is None for d in deadlines) else max(d[1] for d in deadlines)
    require(high is None or low is not None and low <= high, "inverted delivery window")
    trials = {}
    for name, delays in channels.items():
        trials[name] = [sum(low is None or b < low for _, b in delays),
                        sum(high is None or a <= high for a, _ in delays)]
    return dict(entry["independent"], deadline_ms=[low, high], fits=trials)


def travel_floor(grid, displays, distances, first, anchor, clock):
    """Minimum errors with arbitrary direction and an upper bound on radius per display."""
    require(len(displays) == len(distances) and 0 < first < len(displays)
            and all(a < b for a, b in zip(displays, displays[1:])), "invalid travel schedule")
    errors = []
    for at, foot in grid:
        lo = bisect_left(displays, at-clock[1])-1
        hi = bisect_right(displays, at-clock[0])
        require(0 <= lo < hi, "missing held camera position")
        gap = horizontal(anchor, foot)
        errors.append(min(horizontal(foot, distances[j]) if j < first else max(0, gap-distances[j])
                          for j in range(lo, hi)))
    return sum(value > .10 for value in errors)


def extra_slot(frames, times, displays, i, receipt, cost, spread):
    """Preserve existing presentation order. Serialize an inline draw with page frames."""
    require(0 < i < len(times) == len(frames) and frames[i-1][0] <= receipt <= frames[i][0]
            and 0 < cost < math.inf and spread >= 0, "invalid inline opportunity")
    begin = max(receipt, frames[i-1][4])
    done = begin+cost
    shift = max(0, done-frames[i][0])
    # An unsubmitted draw can be replaced at the following completion.
    replaced_at = frames[i][2]+shift
    previous, following = times[i-1], times[i]
    require(previous in displays and following in displays, "missing linked display event")
    between = sorted(t for t in displays if previous < t < following)
    possible = [t for t in between if t+spread >= done and t-spread <= replaced_at]
    certain = [t for t in between if t-spread > done and t+spread < replaced_at]
    # Optimistic bound if the browser can produce one new display event.
    # Preserve the preceding linked frame even if it is still queued.
    earliest = max(math.nextafter(previous, math.inf), done-spread)
    return dict(wait_ms=begin-receipt, delay_ms=shift, completion_ms=done-receipt,
                overlap_ms=previous-replaced_at,
                queued_slot=earliest if earliest < following else None,
                between=len(between), possible=len(possible), certain=len(certain),
                first_slot=possible[0] if possible else None,
                new_slot=earliest if earliest < following and earliest <= replaced_at+spread else None)


def paired_floor(grid, times, feet, frames, i, anchor, clock, updates, radii, base, tail, slot=None):
    """Upper bound on travel. The inserted draw borrows the next animation's allowance."""
    reach = horizontal(anchor, feet[i-1])
    distances = list(feet[:i])
    shown = list(times)
    limit, cursor = tail, 0
    pair_end = reach+4*1.4/60
    if slot is not None:
        require(times[i-1] < slot < times[i], "out-of-order extra display")
        shown.insert(i, slot)
        distances.append(min(pair_end, radii[tail-base]))
    for j in range(i, len(frames)):
        while cursor < len(updates) and updates[cursor][0] <= frames[j][0]:
            limit = max(limit, updates[cursor][1])
            cursor += 1
        # The pair cannot spend more even when release falls between draws.
        reach = pair_end if j == i else reach+(.10 if cursor == len(updates) else 4*1.4/60)
        if cursor < len(updates):
            reach = min(reach, radii[limit-base])
        distances.append(reach)
    return travel_floor(grid, shown, distances, i, anchor, clock)


def opening_read(client, event, pose, observed):
    states = [s for s in client["states"]["walker"] if s["revision"] == event["revision"]]
    require(len(states) == 1, "ambiguous opening stream change")
    state = states[0]
    read = state.get("streamRead")
    require(state["entity"] == event["door"] and state["epoch"] == event["epoch"] and state["open"]
            and state["message"] == "componentChanged" and read and read["lane"] == "wt-stream"
            and read["connection"] == pose["packet"]["read"]["connection"]
            and read["requestedUnixMs"] <= read["readUnixMs"] <= state["atUnixMs"] <= observed,
            "wrong opening stream change")
    return read


def first_open_budget(grid, allowed, previous, displays, movement):
    """Necessary first presentation time with fixed inter-frame gaps and optimistic travel."""
    require(displays and all(a < b for a, b in zip(displays, displays[1:]))
            and 0 <= allowed < len(grid), "invalid opening schedule")
    # Give away every pre-motion sample and permit independent directions
    # on every sample. Missing later displays cost no additional time.
    deadlines = []
    for at, foot in grid:
        excess = horizontal(previous, foot) - .10
        if at < movement or excess <= 0:
            continue
        count = math.ceil(excess / (4*1.4/60+.0001))
        lag = displays[min(count, len(displays))-1]-displays[0]
        deadlines.append((at, lag))
    result = {}
    for name in ("recorded", "unlimited"):
        limits = sorted(at - (lag if name == "recorded" else 0) for at, lag in deadlines)
        if len(limits) > allowed:
            result[name] = limits[allowed]-movement
    return result


def extension_window(trace, timing, extension, at, restart, clock):
    """Test an earlier extension without delaying either neighbouring callback."""
    i = extension["extension"]
    frames, links = trace["walkFrames"], timing["presented"]
    if not i or not frames[i-1][4] <= at < frames[i][0]:
        return None
    prior, current = links[i-1:i+1]
    if not prior.get("pipeline") or not current.get("pipeline"):
        return None
    require(prior["index"] == i-1 and current["index"] == i and
            prior["display_us"] < current["display_us"], "unlinked extension interval")
    def local(t):
        return (t+timing["offset_us"])/1000
    spread = timing["spread_us"]/1000
    deadline = restart+extension["deadline_ms"]
    def margin(t):
        return [deadline-t-clock[1]-spread, deadline-t-clock[0]+spread]
    left, right = prior["display_us"], current["display_us"]
    events = {e["ts"] for e in trace["timeline"]["events"]
              if e["name"] == "Display::FrameDisplayed" and e["ph"] == "I"}
    require({left, right} <= events, "missing extension presentation")
    slots = sorted(local(t) for t in events if left < t < right)
    previous_submit = local(prior["pipeline"]["submit_us"])
    previous_display = local(left)
    current_submit = local(current["pipeline"]["submit_us"])
    require(previous_submit <= previous_display and previous_submit < current_submit <= local(right)
            and previous_submit+spread >= frames[i-1][2] and current_submit+spread >= frames[i][2],
            "noncausal extension submission")
    budget = frames[i][0]-at
    preparation = frames[i][1]-frames[i][0]
    cases = []
    for source in (i-1, i):
        duration = preparation+frames[source][2]-frames[source][1]
        require(duration >= preparation >= 0, "invalid extension draw time")
        done = at+duration
        # The earliest hypothetical new submission preserves previous
        # submission order. Equality gives a bound, not a second event.
        def earliest_margin(boundary):
            return [min(deadline-done-c, m) for c, m in zip(reversed(clock), margin(boundary))]
        # A single alignment must satisfy completion, replacement and the
        # regional deadline. The page offset can take its most favourable value.
        possible = [t for t in slots if max(-spread, done-t) <=
                    min(spread, frames[i][2]-t, deadline-clock[0]-t)]
        cases.append(dict(source=source, cost_ms=duration, slack_ms=budget-duration,
                          replace_margin_ms=[previous_submit-done+d for d in (-spread, spread)],
                          submit_margin_ms=earliest_margin(previous_submit),
                          display_margin_ms=earliest_margin(previous_display),
                          possible=len(possible) if done <= frames[i][0] else 0))
    return dict(index=i, at=at, available_ms=budget, preparation_ms=preparation,
                previous_submit_margin_ms=margin(previous_submit), previous_display_margin_ms=margin(previous_display),
                previous_submit_after_evidence_ms=[previous_submit-at+d for d in (-spread, spread)],
                recorded_submit_margin_ms=margin(current_submit),
                between=len(slots), cases=cases)


def preview_extension(trace, regional, restart, clock, anchor, radius, notice, pose):
    """Deadline for leaving the first four regional steps, with free movement inside their radius."""
    grid, targets = restart_grid(restart, regional)
    outside = [i for i, target in enumerate(targets) if horizontal(anchor, target) > radius+.10]
    if len(outside) < 3:
        return None
    deadline = grid[outside[2]]
    source, at = min((("notice", notice), ("pose", pose)), key=lambda item: item[1])
    extension = next((i for i, s in enumerate(trace["walkDisplays"])
                      if s.get("phase") == "projected" and s["index"] > 4), None)
    def margin(t):
        return [deadline-t-offset for offset in reversed(clock)]
    result = dict(radius_m=radius, sample=outside[2], deadline_ms=outside[2]*1000/60,
                  source=source, at=at, evidence_margin_ms=margin(at), extension=extension)
    if extension is not None:
        frame = trace["walkFrames"][extension]
        result.update(callback_margin_ms=margin(frame[0]), completion_margin_ms=margin(frame[2]))
    return result


def closed_window_fill(trace, opening, anchor, head):
    """Prove a later freeze without changing the last accepted pose."""
    base, initial = int(anchor["seq"]), int(anchor["headSeq"])
    w = anchor["window"]
    require(anchor["available"] and w["applied"] == anchor["seq"] and w["resumeAt"] == 0
            and not w["draining"] and initial == base+w["pending"] and 0 <= w["pending"] < 48
            and head == base+48 and anchor["doneUnixMs"] < opening["atUnixMs"], "invalid starting window")
    scope = ("actor", "session", "generation", "realm", "ownerEpoch")
    events = [(e["window"]["ordinal"], step, e) for step, rows in ((True, trace["steps"]), (False, trace["acks"]))
              for e in rows if e["window"]["ordinal"] > w["ordinal"] and e["doneUnixMs"] < opening["atUnixMs"]]
    previous, current, fill = anchor, initial, None
    for ordinal, step, e in sorted(events, key=lambda row: row[0]):
        state = e["window"]
        require(ordinal == previous["window"]["ordinal"]+1 and previous["doneUnixMs"] <= e["atUnixMs"] <= e["doneUnixMs"]
                and all(e[k] == opening[k] for k in scope) and e["available"] and not e["open"]
                and e["revision"] == anchor["revision"] and state["applied"] == anchor["seq"]
                and state["resumeAt"] == 0, "changed closed window")
        if step:
            require(not fill and int(e["seq"]) == current+1, "nonconsecutive opening step")
            current += 1
        else:
            require(e["accepted"] is False and e["previousApplied"] == anchor["seq"] and int(e["headSeq"]) == current,
                    "changed pose during fill")
        require(state["pending"] == current-base and state["draining"] == (current == head),
                "inconsistent opening depth")
        if not fill and state["draining"]:
            fill = dict(ordinal=ordinal, doneUnixMs=e["doneUnixMs"], initial=w["pending"], added=head-initial)
        previous = e
    require(fill, "opening before full window")
    commands = [s for s in trace["steps"] if base < int(s["seq"]) <= head]
    require(len(commands) == head-base, "incomplete closed path")
    for seq, s in enumerate(commands, base+1):
        require(int(s["seq"]) == seq and all(s[k] == opening[k] for k in scope) and s["available"]
                and not s["open"] and s["revision"] == anchor["revision"]
                and ((s["window"]["ordinal"] < w["ordinal"] and s["doneUnixMs"] <= anchor["doneUnixMs"])
                     if seq <= initial else
                     (s["window"]["ordinal"] > w["ordinal"] and s["doneUnixMs"] <= fill["doneUnixMs"])),
                "invalid closed path input")
    return fill


def verify_fill_replay(panel, opening):
    """Match the closed command proof to the collision replay."""
    fill = panel.get("fill")
    replay = opening.get("fill")
    if fill is None and replay is None:
        return
    require(fill and replay and all(replay.get(k) == v for k, v in fill.items())
            and 0 <= replay.get("max_error_m", math.inf) < .0001, "changed closed fill replay")


def camera_deadlines(trace, event, pose, steps, clock, spread, start, end, regional,
                     frames, times, feet, first, inline_cost=None, offset=None):
    """Move only the first private prefix. Keep subsequent pose arrivals and the frozen head."""
    actor, base, tail = event["actor"], int(event["restart"])-1, int(event["tail"])
    head = int(pose["headSeq"])
    require(base < tail <= head <= base+48, "invalid frozen camera prefix")
    opening = next(s for s in trace["states"] if s["source"] == "observe" and s["revision"] == event["revision"])
    require(opening["open"] and opening["available"] and opening["previous"]["open"] is False
            and opening["ownerEpoch"] == event["epoch"] and opening["actor"] == actor
            and opening["session"] == event["session"], "wrong camera panel")
    frozen = next((a for a in reversed(trace["acks"]) if a["accepted"] and int(a["seq"]) == base), None)
    require(frozen and not frozen["open"]
            and int(frozen["admittedThrough"]) == base and int(frozen["revision"])+1 == int(event["revision"])
            and all(frozen[k] == opening[k] for k in ("actor", "session", "generation", "realm", "ownerEpoch")),
            "unverified closed camera anchor")
    fill = None
    if frozen["window"]["draining"]:
        require(frozen["window"]["pending"] == head-base and int(frozen["headSeq"]) == head,
                "unverified closed camera anchor")
    else:
        fill = closed_window_fill(trace, opening, frozen, head)
    anchor = steps[actor, base][3]
    radii = [0.]
    for seq in range(base+1, head+1):
        _, _, panel, foot = steps[actor, seq]
        require(panel == "Open", "closed frozen path")
        radii.append(max(radii[-1], horizontal(anchor, foot)))
    updates = []
    for ack in trace["acks"]:
        if not ack["accepted"] or int(ack["seq"]) <= base:
            continue
        seq, admitted = int(ack["seq"]), int(ack["admittedThrough"])
        require(ack["actor"] == actor and ack["session"] == event["session"]
                and ack["generation"] == opening["generation"] and ack["realm"] == opening["realm"]
                and int(ack["headSeq"]) == head and seq <= admitted <= head
                and ack["window"]["draining"] == (seq < head), "changed frozen camera window")
        updates.append((ack["doneUnixMs"], admitted))
        if seq == head:
            break
    require(updates and seq == head and all(a[0] <= b[0] for a, b in zip(updates, updates[1:])),
            "incomplete camera drain")
    stamps = [at for at, _ in regional]
    grid = []
    while (at := start+len(grid)*1000/60) < end:
        grid.append((at, regional[bisect_right(stamps, at)-1][1]))
    allowed = len(grid)-math.ceil(.95*len(grid))
    admission = int(event["admittedUs"])/1000

    def evaluate(i, hz):
        # An eligible host offset must put the first draw after admission.
        bounds = [max(clock[0], admission-frames[i][0])-spread, clock[1]+spread]
        draws = [f[0] for f in frames]
        if hz:
            count = max(1, math.ceil((end-bounds[0]-frames[i][2])*hz/1000)+1)
            draws = draws[:i]+[draws[i]+k*1000/hz for k in range(count)]
        reach = horizontal(anchor, feet[i-1])
        distances = list(feet[:i])
        limit = tail
        cursor = 0
        for draw in draws[i:]:
            while cursor < len(updates) and updates[cursor][0] <= draw:
                limit = max(limit, updates[cursor][1])
                cursor += 1
            reach += .10
            if cursor < len(updates):
                reach = min(reach, radii[limit-base])
            distances.append(reach)
        def misses(cap):
            shown = [min(t, f[2]+cap) for t, f in zip(times, frames)]
            if hz:
                shown = shown[:i]+[shown[i]+k*1000/hz for k in range(count)]
            return travel_floor(grid, shown, distances, i, anchor, bounds)

        # Sweep every whole millisecond. Do not assume monotone error on a
        # held sample that can fall on either side of a presentation.
        longest = max(0, math.ceil(max(t-f[2] for t, f in zip(times, frames))))
        sweep = [misses(ms) for ms in range(longest+1)]
        passing = [ms for ms, n in enumerate(sweep) if n <= allowed]
        return dict(linked=sweep[-1], immediate=sweep[0],
                    largest_passing_cap_ms=max(passing, default=None), passing_caps=len(passing))

    candidates = []
    for i in range(1, first+1):
        draw = frames[i][0]
        if draw < max(opening["atUnixMs"], frozen["doneUnixMs"]) or draw+clock[1] < admission:
            continue
        candidates.append(dict(draw_before_receipt_ms=event["at"]-draw,
                               delay_from_admission_ms=[draw+c-admission for c in clock],
                               actual=i == first, certain=draw+clock[0] >= admission,
                               cadence={str(hz or "recorded"): evaluate(i, hz) for hz in (0, 20, 30, 60)}))
    require(candidates and candidates[-1]["actual"], "no eligible opening frame")
    # Report indices into the start sweep. A range denotes uncertainty
    # about which callback can first use the hypothetical delivery.
    delivery = {}
    for delay in (40, 50):
        delivery[str(delay)] = [next((i for i, row in enumerate(candidates)
                                      if row["delay_from_admission_ms"][side] >= delay), None)
                                for side in (1, 0)]
    extra = {}
    if inline_cost is not None:
        timing = trace["timeline"]
        displays = {(e["ts"]+offset)/1000 for e in timing["events"]
                    if e["name"] == "Display::FrameDisplayed" and e["ph"] == "I"}
        for label in ("40", "50", "observed"):
            arrivals = [event["at"]] if label == "observed" else [admission+int(label)-c for c in clock]
            if min(arrivals) > pose["doneUnixMs"]:
                extra[label] = dict(stale=True)
                continue
            # Only compare unambiguous callback order. The interval ends
            # bracket blocking and overlap, not every possible clock tie.
            indices = [bisect_left([f[0] for f in frames], a) for a in arrivals]
            if (len(set(indices)) != 1 or max(arrivals) >= pose["doneUnixMs"]
                    or any(f[0] in arrivals for f in frames)):
                extra[label] = dict(ambiguous=True)
                continue
            i = indices[0]
            if i > first:
                extra[label] = dict(after_original_start=True)
                continue
            if not i or min(arrivals) < max(opening["atUnixMs"], frozen["doneUnixMs"]):
                extra[label] = dict(outside_open_window=True)
                continue
            endpoints = []
            for arrival in sorted(set(arrivals)):
                row = extra_slot(frames, times, displays, i, arrival, inline_cost, spread)
                row["arrival_unix_ms"] = arrival
                # Preserve each recorded frame duration, consuming only idle
                # gaps. Leave acknowledgements at their original timestamps,
                # giving delayed frames the benefit of all intervening poses.
                shifted = list(frames)
                free = arrival+row["completion_ms"]
                for j in range(i, len(frames)):
                    shift = max(0, free-frames[j][0])
                    if not shift:
                        break
                    shifted[j] = [t+shift for t in frames[j]]
                    free = shifted[j][4]
                fits = all(f[2] <= t+spread for f, t in zip(shifted[i:], times[i:]))
                row["schedule_fits"] = fits
                args = (grid, times, feet, shifted, i, anchor, [clock[0]-spread, clock[1]+spread],
                        updates, radii, base, tail)
                row["replaced_misses"] = paired_floor(*args) if fits else None
                for key in ("first_slot", "new_slot", "queued_slot"):
                    slot = row.pop(key)
                    row[key+"_ms"] = None if slot is None else slot-arrival
                    row[key+"_misses"] = None if slot is None or not fits else paired_floor(*args, slot=slot)
                endpoints.append(row)
            extra[label] = dict(endpoints=endpoints)
    panel_at = opening["atUnixMs"]
    k = bisect_left([f[0] for f in frames], panel_at)
    require(0 < k <= first, "missing first open frame")
    movement = steps[actor, base+1][0]
    limits = first_open_budget(grid, allowed, feet[k-1], times[k:], movement)
    def relative(at, uncertainty=0):
        return [at+clock[0]-uncertainty-movement, at+clock[1]+uncertainty-movement]

    panel = dict(first_step_unix_ms=movement, admission_ms=admission-movement,
                 observed_ms=relative(panel_at), notice_ms=relative(event["at"]),
                 draw_ms=relative(frames[k][0]), completed_ms=relative(frames[k][2]),
                 presented_ms=relative(times[k], spread), latest_presentation_ms=limits,
                 latest_draw_ms={name: limit-(times[k]-frames[k][0])+spread for name, limit in limits.items()})
    if trace.get("openingPaths") and tail > base+4 and updates[0][1] > base+4 and end >= movement+800:
        panel["preview_extension"] = preview_extension(trace, regional, movement, clock, anchor, radii[4],
                                                        event["at"], updates[0][0])
    if fill:
        panel["fill"] = fill
    return dict(allowed=allowed, samples=len(grid), frozen=head-base, prefix=tail-base, panel=panel,
                starts=candidates, delivery_indices=delivery, extra=extra)


def preview_interval(trace, interval):
    setting = trace.get("previewSetting")
    require(setting in (None, "150"), "invalid preview refresh")
    return 150 if setting else interval


def camera_backlog(trace, opening, receipt, shown, times, spread):
    """Count prior completed, linked frames that still await presentation."""
    frames, samples = trace["walkFrames"], trace["walkDisplays"]
    held = trace.get("heldFrames", [])
    setting = trace.get("frozenSetting")
    require(setting in (None, "33", "60", "120"), "invalid frozen refresh")
    interval = int(setting or 120)
    preview_ms = preview_interval(trace, interval)
    held_gaps = []
    windows = {row["window"]["ordinal"]: row["window"] for row in trace["steps"]+trace["acks"]}
    panel = next(s for s in trace["states"] if s["source"] == "observe" and s["atUnixMs"] == opening)
    previous = -math.inf
    for row in held:
        i, at = row["index"], row["at"]
        refresh = preview_ms if row["open"] else interval
        require(row.get("interval", None if "frozenSetting" in trace else 120) == refresh,
                "changed frozen refresh")
        require(0 < i < len(frames) and previous < at <= (receipt if row["open"] else opening) and
                frames[i-1][4] <= at <= frames[i][0] and at-frames[i-1][0] < refresh+.001,
                "invalid held callback time")
        state = windows.get(row["ordinal"])
        if row["open"]:
            preview = samples[i-1]
            require(opening <= frames[i-1][0] and row["revision"] == panel["revision"] and
                    preview.get("phase") == "projected" and 0 <= preview["index"] <= 4 and
                    preview.get("receipt") is None, "invalid held preview")
            if trace.get("previewSetting"):
                index = preview["index"]
                if index:
                    targets = [span["feet"][index-span["from"]-1] for span in trace["openingPaths"]
                               if span["from"] < index <= span["to"] and span["end"] <= frames[i-1][1]]
                else:
                    targets = [a["feet"] for a in trace["acks"] if a["accepted"] and a["seq"] == row["applied"]
                               and a["doneUnixMs"] <= frames[i-1][0]]
                    targets = targets[-1:]
                require(len(targets) == 1 and not any(a["accepted"] and
                        preview["ordinal"] < a["window"]["ordinal"] <= row["ordinal"] for a in trace["acks"]),
                        "changed preview evidence")
                gap = math.dist(preview["foot"], targets[0])
                require(gap <= .0005, "held moving preview")
                held_gaps.append(gap)
        else:
            require(row["revision"] == panel["previous"]["revision"], "wrong held panel")
        require(state and state["draining"] and row["draining"] and row["available"]
                and row["ownerEpoch"] == panel["ownerEpoch"]
                and state["pending"] == row["pending"] and state["applied"] == row["applied"]
                and samples[i-1]["ordinal"] <= row["ordinal"] <= samples[i]["ordinal"],
                "held callback outside frozen drain")
        previous = at

    def depth(at):
        return [sum(frames[i][2] <= at and t+offset > at for i, t in zip(shown, times))
                for offset in (-spread, spread)]

    def timing(at):
        slot = next((k for k, i in enumerate(shown) if frames[i][0] >= at), None)
        require(slot is not None and slot > 0 and times[0]+spread < at, "missing backlog window")
        frame = frames[shown[slot]]
        return dict(pending=depth(at), wait_ms=frame[0]-at, work_ms=frame[2]-frame[0],
                    presentation_ms=times[slot]-frame[2], total_ms=times[slot]-at)

    previews = [s for f, s in zip(frames, samples) if opening <= f[0] < receipt
                and s.get("phase") == "projected"]
    require(all(0 <= s["index"] <= 4 and s.get("receipt") is None for s in previews),
            "unbounded preview refresh")
    return dict(frozen_ms=int(setting) if setting else None, previews=len(previews),
                preview_ms=preview_ms, held_gaps_m=held_gaps,
                held=len(held), preview_held=sum(row["open"] for row in held), opening=timing(opening), evidence=timing(receipt))


def replay_clocks(folder, assets, wire, event, pose):
    fifo = runpy.run_path(str(Path(__file__).with_name("check-door-fifo-wait.py")))
    _, _, _, snapshots, _ = fifo["regional"](folder/"region.log", wire["actor"], wire["session"])
    tail, head = int(event["tail"]), int(pose["headSeq"])
    extensions = []
    for at, _, admitted in snapshots:
        if tail < admitted <= head:
            extensions.append([at, str(admitted)])
            tail = admitted
    require(tail == head, "missing frozen FIFO extension")
    return replay_camera(folder, assets, "--camera-clocks", extensions)


CONTROL_MODULES = ("walker.js", "prediction.js", "door-motion.js", "bollard-motion.js",
                   "walk-drain-view.js", "walk-restart-view.js", "client.js")
CONTROL_TOOLS = ("check-walk-starts.mjs", "replay-walk-frames.mjs", "replay-walk-restart.mjs",
                 "walk-frame-gaps.mjs", "walk-presented.mjs")


def control_sources(folder, source, destination=None):
    """Pin served modules to the trial and retain the exact local replay tools."""
    network_bytes = (folder/"network.json").read_bytes()
    network = json.loads(network_bytes)
    network_hash = hashlib.sha256(network_bytes).hexdigest()
    positions = json.loads((folder/"positions-and-latency.json").read_bytes())
    require(network["complete"] and network_hash == positions["files"]["network.json"],
            "changed presentation network receipt")
    modules = CONTROL_MODULES
    for name in ("walk-idle-sweep.js", "walk-projection-timer.js"):
        if "/route/"+name in network["served_assets"]:
            modules += (name,)
    files = {name: (source/name).read_bytes() for name in modules+CONTROL_TOOLS}
    hashes = {name: hashlib.sha256(data).hexdigest() for name, data in files.items()}
    for name in modules:
        require(network["served_assets"].get("/route/"+name) == hashes[name],
                "different served module "+name)
    receipt = dict(network_sha256=network_hash, files=hashes)
    if destination is None:
        require(receipt == json.loads((source/"control.json").read_bytes()), "changed control archive")
    else:
        destination.mkdir(mode=0o700)
        for name, data in files.items():
            (destination/name).write_bytes(data)
        (destination/"control.json").write_text(json.dumps(receipt, indent=2)+"\n")
    return receipt


def projection_tools(folder, source, tools, stage):
    """Run current measurement code with the exact archived browser modules."""
    receipt = control_sources(folder, source)
    for name, digest in receipt["files"].items():
        if name.endswith(".js"):
            data = (source/name).read_bytes()
            require(hashlib.sha256(data).hexdigest() == digest, "changed projection module")
            (stage/name).write_bytes(data)
    # The event consumer belongs to the current measurement, not the
    # historical browser receipt.
    for name in CONTROL_TOOLS:
        (stage/name).write_bytes((tools/name).read_bytes())
    # Older prefix visits did not serve this module. The current
    # preparation probe uses it to test a hypothetical idle sweep.
    if "walk-projection-timer.js" not in receipt["files"]:
        (stage/"walk-projection-timer.js").write_bytes((tools/"walk-projection-timer.js").read_bytes())
    if "walk-idle-sweep.js" not in receipt["files"]:
        (stage/"walk-idle-sweep.js").write_bytes((tools/"walk-idle-sweep.js").read_bytes())
    # System temporary directories sit outside Node's dependency tree.
    packages = next((base/"node_modules" for base in (tools, *tools.parents)
                     if (base/"node_modules/@dimforge/rapier3d-compat").is_dir()), None)
    if packages:
        (stage/"node_modules").symlink_to(packages.resolve(), target_is_directory=True)
    return stage/"check-walk-starts.mjs"


def replay_camera(folder, assets, mode, data=None):
    script = Path(__file__).parent/"visit/route/check-walk-starts.mjs"
    if mode in ("--return-travel", "--preview-pacing") and len(assets) == 3:
        manifest, wasm, source = assets
        control_sources(folder, source)
        script = source/"check-walk-starts.mjs"
        assets = (manifest, wasm)
    def run(entry, payload):
        return json.loads(subprocess.check_output(
            ["node", entry, *assets, folder, mode], input=json.dumps(payload).encode()))

    if mode == "--projection-slots" and data.get("source"):
        with TemporaryDirectory(prefix="projection-") as stage:
            entry = projection_tools(folder, Path(data["source"]), script.parent, Path(stage))
            replay = run(entry, dict(data, source=None))
    else:
        replay = run(script, data)
    for name in ("network.json", "network-client.json", "network-trace.json", "positions-and-latency.json", "walk-bytes.json"):
        require(replay["files"][name] == hashlib.sha256((folder/name).read_bytes()).hexdigest(),
                "camera replay inputs changed")
    return replay


def replay_feet(samples, ids, trigger, rows):
    require(rows and trigger+len(rows) <= len(samples) and "index" not in rows[-1], "incomplete camera return")
    previous = samples[trigger-1]["foot"]
    for row in rows:
        require(horizontal(previous, row["foot"]) <= 4*1.4/60+.0001, "replay exceeded four steps")
        previous = row["foot"]
    return [samples[i]["foot"] if i < trigger else rows[i-trigger]["foot"] if i < trigger+len(rows)
            else samples[i]["foot"] if samples[i].get("restart")
            else samples[i].get("ordinary", samples[i]["foot"]) for i in ids]


def admission_targets(control, rows, first, extra):
    """Audit the ordinary FIFO limit independently of the capsule sweeps."""
    require(len(rows) == len(control) and rows and "index" not in rows[-1],
            "changed admission return")
    changes = []
    for i, original in enumerate(control, first):
        if "index" not in original:
            break
        row = rows[i-first]
        old, tail = original["index"], original["tail"]
        expected = max(old, min(old+extra, tail))
        require(row["tail"] == tail and row["index"] == expected, "changed admission target")
        if expected != old:
            changes.append(dict(draw=i, original=old, target=expected, admitted=tail))
    return changes


def district_freshness(trace, timing, down):
    """Time changed, rendered feet from local receipt to linked presentation."""
    closed = next(s for s in trace["states"] if s["source"] == "observe" and s["revision"] == "2")
    require(not closed["open"] and closed["atUnixMs"] < down, "missing district stop")
    return district_draws(trace, timing, closed["atUnixMs"], down)


def district_draws(trace, timing, start, end, actor=None):
    """Compare consecutive submitted rigs, optionally restricted to one remote player."""
    require(start < end, "empty district window")
    frames, samples, links = trace["walkFrames"], trace["walkDisplays"], timing["presented"]
    require(len(frames) == len(samples) == len(links), "incomplete district frames")
    result = {}
    for kind, player in (("players", True), ("passers", False)):
        previous, actors, ages, intervals, distances = {}, set(), [], [], []
        waits, work, lags = [], [], []
        count = 0
        for i, (frame, sample, link) in enumerate(zip(frames, samples, links)):
            if not start <= frame[0] < end:
                continue
            current = {}
            for row in sample.get("district", []):
                if row["player"] is not player:
                    continue
                name = row["name"]
                if actor is not None and name != "district-player/"+actor:
                    continue
                require(name not in current and name.startswith("district-player/" if player else "district-passer/")
                        and row["received"] <= frame[0] <= frame[2] and link["index"] == i and "display_us" in link,
                        "unmatched district draw")
                shown = (link["display_us"]+timing["offset_us"])/1000
                require(shown+timing["spread_us"]/1000 >= frame[2], "early district display")
                count += 1
                current[name] = row, shown
                if name not in previous:
                    continue
                last, before = previous[name]
                step = horizontal(row["foot"], last["foot"])
                if step < .001:
                    continue
                require(int(row["tick"]) > int(last["tick"]) and row["received"] >= last["received"]
                        and shown > before, "unordered district motion")
                actors.add(name)
                ages.append(shown-row["received"])
                waits.append(frame[0]-row["received"])
                work.append(frame[2]-frame[0])
                lags.append(shown-frame[2])
                intervals.append(shown-before)
                distances.append(step)
            previous = current
        result[kind] = dict(draws=count, moving_actors=len(actors), changes=len(ages),
                            receipt_to_display_ms=POSE["stats"](ages), display_interval_ms=POSE["stats"](intervals),
                            receipt_to_callback_ms=POSE["stats"](waits), work_ms=POSE["stats"](work),
                            completion_to_display_ms=POSE["stats"](lags),
                            displacement_m=POSE["stats"](distances))
    return result


def closing_transition(trace, timing):
    """Measure the last camera draw before observing closure and the first one after."""
    panel = next(s for s in trace["states"] if s["source"] == "observe" and s["revision"] == "4")
    frames, samples, links = trace["walkFrames"], trace["walkDisplays"], timing["presented"]
    at = panel["atUnixMs"]
    i = bisect_left([f[0] for f in frames], at)
    require(not panel["open"] and panel["previous"]["revision"] == "3" and
            0 < i < len(frames) and frames[i-1][4] <= at and
            all(links[k]["index"] == k and "display_us" in links[k] for k in (i-1, i)),
            "unlinked closing transition")
    left, right = samples[i-1:i+1]
    gap = (links[i]["display_us"]-links[i-1]["display_us"])/1000
    require(gap > 0, "unordered closing transition")
    marked = [k for k, s in enumerate(samples) if s.get("closing")]
    travel = []
    if marked:
        require(left.get("phase") == "returning" and marked == list(range(i, i+len(marked))) and
                panel["previous"].get("open") and panel.get("ownerEpoch") is not None and
                panel["ownerEpoch"] == panel["previous"].get("ownerEpoch"), "invalid closing sequence")
        for k in marked:
            s = samples[k]
            joined = k == marked[-1]
            step = horizontal(samples[k-1]["foot"], s["foot"])
            require(links[k]["index"] == k and "display_us" in links[k] and
                    links[k]["display_us"] > links[k-1]["display_us"] and
                    s.get("phase") == ("joined" if joined else "returning") and
                    not s.get("trigger") and s.get("index") is None and
                    "ordinary" in s and (not joined or s["foot"] == s["ordinary"]) and
                    0 <= s["cap_m"] <= 4*1.4/60 and step <= s["cap_m"]+.0001,
                    "invalid closing return")
            travel.append(step)
    return dict(index=i, before=left.get("phase"), after=right.get("phase"), travel_m=travel,
                before_close_ms=at-frames[i-1][0], after_close_ms=frames[i][0]-at,
                interval_ms=gap, jump_m=horizontal(left["foot"], right["foot"]),
                residual_m=horizontal(left["foot"], left.get("ordinary", left["foot"])))


def operator_peak_context(trace, operator, windows, spread_ms):
    """Locate operator submissions relative to each longest walker presentation interval."""
    frames = operator["buffer"]["frames"]
    retreat = operator["keys"][2]["atUnixMs"]
    full = operator["buffer"]["full"]
    first = next((f["at"] for f in frames if f["at"] >= retreat and f["size"] != full), None)
    for window in windows:
        for peak in window["peaks"]:
            i = peak["index"]
            left, right = trace["walkFrames"][i-1:i+1]
            start, end = left[2]+peak["previous_lag_ms"], right[2]+peak["lag_ms"]
            require(abs(end-start-peak["gap_ms"]) < .001, "inconsistent operator display interval")
            # Operator timestamps are taken after render returns. They do
            # not reveal when a software renderer began work on the frame.
            draws = [f for f in frames if start <= f["at"] < end]
            peak["operator"] = dict(start_ms=start-retreat, end_ms=end-retreat,
                draws=len(draws), reduced=sum(f["size"] != full for f in draws),
                first_reduced_ms=None if first is None else first-retreat,
                first_reduced_after_end_ms=None if first is None else
                [first-end-spread_ms, first-end+spread_ms])


def operator_buffer(operator, quality, projection=None, restart=None):
    """Check buffer dimensions at the renderer during the operator's two keyboard gestures."""
    capture = operator.get("buffer")
    if quality is None and capture is None:
        return None
    require(quality in ("default", "motion", "fixed") and capture and capture["quality"] == quality,
            "wrong operator quality")
    frames, full = capture["frames"], capture["full"]
    require(len(full) == 2 and all(type(n) is int and n > 1 for n in full), "invalid operator viewport")
    small = [math.floor(.65*n) for n in full]
    enabled = quality == "motion"
    fixed = quality == "fixed"
    expected = small if fixed else full
    setup = capture.get("setup")
    require(not fixed or setup, "missing fixed operator setup")
    stamps = [key["atUnixMs"] for key in operator["keys"]]
    require(frames and frames[0]["at"] < stamps[0] and stamps[-1] < frames[-1]["at"] and
            frames[-1]["size"] == expected, "incomplete operator recording")
    if setup:
        require(setup["full"] == setup["css"] == full and setup["viewport"] == [480, 360] and
                setup["at"] < frames[0]["at"] and setup["ratio"] == (.65 if fixed else 1),
                "invalid operator setup")
    for f in frames:
        if setup:
            require(f["viewport"] == setup["viewport"] and f["css"] == setup["css"] and
                    f["ratio"] == (.65 if f["size"] == small else 1), "changed operator viewport or scale")
        require(f["enabled"] is enabled and (f["size"] == expected or enabled and f["size"] == small)
                and len(f["eye"]) == 3 and all(math.isfinite(x) for x in f["eye"]),
                "invalid operator render")
    transitions, windows = [], []
    for a, b in zip(frames, frames[1:]):
        require(a["at"] <= b["at"], "unordered operator frames")
        if a["size"] != b["size"]:
            transitions.append(dict(at=b["at"], size=b["size"]))
    for down, up in zip(stamps[::2], stamps[1::2]):
        draws = [f for f in frames if down <= f["at"] < up]
        moving = [b for a, b in zip(draws, draws[1:]) if horizontal(a["eye"], b["eye"]) > .015]
        reduced = sum(f["size"] == small for f in moving)
        windows.append(dict(draws=len(draws), moving=len(moving), reduced=reduced))
    require(windows[-1]["moving"] > 0 and (not enabled or windows[-1]["reduced"] > 0),
            "missing moving operator resolution")
    overlap = None
    if projection:
        draws = [f for f in frames if projection[0] <= f["at"] < projection[1]]
        overlap = dict(draws=len(draws), reduced=sum(f["size"] == small for f in draws),
                       duration_ms=projection[1]-projection[0])
    observed = None
    if setup and restart:
        start, end = restart
        require(stamps[1] < start < end <= frames[-1]["at"], "incomplete operator restart coverage")
        draws = [f for f in frames if start <= f["at"] < end]
        require(draws, "no operator render during restart")
        # These are operator render completions. Only the walker has linked
        # presentation timestamps. Do not mix the two cadence measurements.
        spacing = [b["at"]-a["at"] for a, b in zip(draws, draws[1:])]
        observed = dict(draws=len(draws), reduced=sum(f["size"] == small for f in draws),
                        render_spacing_ms=POSE["stats"](spacing),
                        before_key=frames[0]["size"], after_restart=frames[-1]["size"])
    return dict(quality=quality, full=full, small=small, frames=len(frames), transitions=transitions,
                attributes=capture.get("attributes"), context_lost=capture.get("lost", False),
                webgl=capture.get("webgl"),
                viewport=setup and setup["viewport"], restart=observed,
                projected=overlap, missed_target=operator.get("missedTarget", False),
                approach=windows[0], retreat=windows[1])


def operator_previews(trace, timing, actor, path, clock, skipped=()):
    """Measure operator movement during each linked open preview on the walking page."""
    stamps = [at for at, _ in path]
    positions = {tuple(p) for _, p in path}
    spread = timing["spread_us"]/1000
    links = timing["presented"]
    def endpoints(stamp):
        low = bisect_left(stamps, stamp+clock[0]-spread)-1
        high = bisect_right(stamps, stamp+clock[1]+spread)
        require(0 <= low < high, "missing operator preview history")
        return [p for _, p in path[low:high]]
    rows = []
    for i, sample in enumerate(trace["walkDisplays"]):
        if sample.get("phase") != "projected":
            continue
        if sample["index"] > 4:
            break
        if i in skipped:
            continue
        following = i+1
        while following in skipped:
            following += 1
        require(following < len(links) and all(links[k]["index"] == k and "display_us" in links[k]
                for k in range(i, following+1)), "unlinked operator preview")
        left, right = [(links[k]["display_us"]+timing["offset_us"])/1000 for k in (i, following)]
        require(left < right, "unordered operator preview")
        drawn = [p for p in sample.get("district", []) if p["name"] == "district-player/"+actor]
        require(len(drawn) <= 1, "duplicate operator preview")
        row = dict(index=i, duration_ms=right-left,
                   holds=sum(h["open"] and h["index"] == i+1 for h in trace.get("heldFrames", [])))
        if drawn:
            foot = drawn[0]["foot"]
            require(drawn[0]["player"] and tuple(foot) in positions, "unverified preview translation")
            begin, end = endpoints(left), endpoints(right)
            moves = [horizontal(a, b) for a in begin for b in end]
            errors = [horizontal(foot, b) for b in end]
            row.update(displacement_m=[min(moves), max(moves)], end_error_m=[min(errors), max(errors)])
        rows.append(row)
    return rows


def preview_receipts(trace, actor, path):
    """Compare the available operator translation with the last submitted one."""
    samples, frames = trace["walkDisplays"], trace["walkFrames"]
    first = next((i for i, s in enumerate(samples) if s.get("phase") == "projected"), None)
    if first is None or samples[first]["index"] != 4:
        return None
    positions = {tuple(p) for _, p in path}
    name = "district-player/"+actor
    start = frames[first][0]
    def read(rows, at):
        matches = [r for r in rows if r["name"] == name]
        require(len(matches) <= 1, "duplicate operator receipt")
        if not matches:
            return None
        r = matches[0]
        require(r["player"] and tuple(r["foot"]) in positions and r["received"] <= at
                and r["tick"].isdigit(), "invalid operator receipt")
        return r
    base = read(samples[first].get("district", []), start)
    if not base:
        return None
    report = dict(first=first, callbacks=[])
    previous = submitted = base
    for i in range(first+1, len(frames)):
        s = samples[i]
        if s.get("phase") != "projected":
            break
        callbacks = [(h["at"], h.get("players", []), True) for h in trace.get("heldFrames", [])
                     if h["open"] and h["index"] == i]
        callbacks.append((frames[i][0], s.get("district", []), False))
        for at, players, held in callbacks:
            require(frames[i-1][0] <= at <= frames[i][0], "misplaced operator callback")
            row = dict(index=i, held=held, at_ms=at-start)
            report["callbacks"].append(row)
            current = read(players, at)
            if not current:
                if not held:
                    submitted = None
                continue
            require(int(current["tick"]) >= int(previous["tick"]) and current["received"] >= previous["received"]
                    and (current["tick"] != previous["tick"]
                         or (current["received"] == previous["received"] and current["foot"] == previous["foot"])),
                    "stale operator receipt")
            row.update(received_ms=current["received"]-start, tick=current["tick"])
            if submitted:
                row.update(new_tick=current["tick"] != submitted["tick"],
                           change_m=math.dist(current["foot"], submitted["foot"]))
            previous = current
            if not held:
                submitted = current
                if current["foot"] != base["foot"]:
                    report["first_changed_draw"] = i
                    return report
    return report


def pacing_metrics(trace, timing, actor, path, clock, pacing):
    """Retain measured presentation times and remove only the selected preview draws."""
    if "excluded" in pacing:
        return pacing
    first, end = pacing["first"], pacing["end"]
    samples, frames = trace["walkDisplays"], trace["walkFrames"]
    require(0 < first < end < len(frames) and samples[end].get("index", 0) > 4
            and all(samples[i].get("phase") == "projected" and samples[i].get("index") == 4
                    for i in range(first, end)), "changed preview range")
    require([(r["interval"], r["near"]) for r in pacing["arms"]] ==
            list(product((33, 150), (False, True))), "missing preview comparison arm")
    for row in pacing["arms"]:
        kept = {d["index"]: d["gap_mm"] for d in row["kept"]}
        skipped = row["skipped"]
        require(first in kept and len(kept) == len(row["kept"]) and sorted([*kept, *skipped]) == list(range(first, end)),
                "unaccounted preview draw")
        for i in skipped:
            j = max(k for k in kept if k < i)
            require(0 <= kept[j] <= (.5 if row["near"] else 0)
                    and 0 < frames[i][0]-frames[j][0] < row["interval"], "ineligible skipped preview")
        row["operator"] = operator_previews(trace, timing, actor, path, clock, skipped)
        require([d["index"] for d in row["operator"]] == list(kept), "changed operator preview range")
        row["omitted_work_ms"] = sum(frames[i][2]-frames[i][0] for i in skipped)
    return pacing


def pending_at_construction(history, index, constructed_us, clock):
    """Bound time without any outstanding read from packet construction to delivery."""
    read = history[index]
    request, done = read["requestedUnixMs"], read["readUnixMs"]
    earliest = constructed_us[0]/1000-clock[1]
    latest = min(done, constructed_us[1]/1000-clock[0])
    require(history[0]["requestedUnixMs"] <= earliest <= latest <= done,
            "incomplete packet read interval")
    intervals = []
    for row in history[:index+1]:
        left, right = row["requestedUnixMs"], row["readUnixMs"]
        if right < earliest:
            continue
        if intervals and left <= intervals[-1][1]:
            intervals[-1][1] = max(right, intervals[-1][1])
        else:
            intervals.append([left, right])
    def uncovered(start):
        cursor, idle = start, 0
        for left, right in intervals:
            idle += max(0, left-cursor)
            cursor = max(cursor, right)
        return idle
    pending = "uncertain"
    if any(left < earliest and latest < right for left, right in intervals):
        pending = "yes"
    elif all(left > latest or right < earliest for left, right in intervals):
        pending = "no"
    return dict(before_request_ms=[max(0, request-t) for t in (latest, earliest)],
                awaiting_target_ms=[done-max(request, t) for t in (latest, earliest)],
                no_pending_ms=[uncovered(t) for t in (latest, earliest)], pending_at_construction=pending)


def score_operator_replacements(age, operator, timing, steps, clock):
    """Change one submitted translation at fixed display times, leaving every other record alone."""
    actor = operator["actor"]
    path = [(tick, at, foot) for (who, _), (at, tick, _, foot) in steps.items() if who == actor]
    ticks, stamps, feet = zip(*path)
    require(list(ticks) == sorted(ticks) and list(stamps) == sorted(stamps), "unordered replacement history")
    def foot(tick):
        i = bisect_right(ticks, tick)-1
        require(i >= 0, "missing replacement history")
        return feet[i]
    choices = {}
    for source in age["sources"]:
        candidates = [s["tick"] for s in source["replacement"].get("newer", []) if s["definite"]]
        if candidates:
            choices[source["tick"]] = max(candidates)
    spread = timing["spread_us"]/1000
    for image, original in zip(age["images"], operator["restart_800ms"]["images"], strict=True):
        i, tick = image["index"], image["tick"]
        require(original["index"] == i and int(original["tick"]) == tick, "wrong replacement image")
        if tick not in choices:
            continue
        link = timing["presented"][i]
        require(link["index"] == i, "unlinked replacement image")
        shown = (link["display_us"]+timing["offset_us"])/1000
        left = bisect_left(stamps, shown-spread+clock[0])-1
        right = bisect_right(stamps, shown+spread+clock[1])
        require(0 <= left < right, "missing replacement display history")
        def errors(point):
            distances = [horizontal(point, other) for other in feet[left:right]]
            return [min(distances), max(distances)]
        require(errors(foot(tick)) == original["display_m"], "changed replacement baseline")
        image["substitution"] = dict(tick=choices[tick], original_m=original["display_m"],
                                     projected_m=errors(foot(choices[tick])))
    return age


def operator_replacements(trace, age, queue, history, fields, actor, walker, session, steps):
    """Check later accepted offers against construction bounds, keeping mixed records intact."""
    samples, offers = queue
    accepted = {s["offered"] for group in offers.values() for s in group}
    transforms = {n: set(map(str, charges)) for n, (charges, _) in fields.items()}
    for read in history:
        if "tick" not in read or "transforms" not in read:
            continue
        candidates = offers.get((int(read["tick"]), int(read["preparedUs"]), read["bytes"]), [])
        if len(candidates) != 1:
            continue
        n = candidates[0]["offered"]
        ids = set(read["transforms"])
        require(len(ids) == len(read["transforms"]) and (n not in transforms or transforms[n] == ids),
                "operator transform roster mismatch")
        transforms[n] = ids
    poses = {}
    for ack in trace["acks"]:
        packet = ack.get("packet") or {}
        link = packet.get("read") or {}
        if link.get("lane") == "wt-datagram" and packet["session"] == session and ack["actor"] == walker:
            poses.setdefault(link["index"], []).append(ack)
    path = [(tick, foot) for (who, _), (_, tick, _, foot) in steps.items() if who == actor]
    def position(tick):
        i = bisect_right(path, tick, key=lambda p: p[0])-1
        require(i >= 0, "missing operator replacement position")
        return path[i][1]
    for row in age["sources"]+age["intermediate"]:
        read = history[row["read"]]
        candidates = row["packet"]["candidate_offers"]
        if len(candidates) != 1:
            row["replacement"] = dict(excluded="ambiguous fragment")
            continue
        n, = candidates
        require(n in accepted and actor in transforms[n], "unconfirmed operator offer")
        low, high = row["packet"]["constructed_unix_us"]
        newer, covered, uncertain = [], set(), []
        for offer in samples[n:]:
            if offer["send_us"] > high:
                break
            j = offer["offered"]
            if j not in accepted or offer["tick"] <= row["tick"]:
                continue
            if j not in transforms:
                uncertain.append(j)
                continue
            definite = offer["after_us"] < low
            if definite:
                covered.update(transforms[j])
            if actor in transforms[j]:
                newer.append(dict(offer=j, tick=offer["tick"], definite=definite,
                                  change_m=horizontal(position(row["tick"]), position(offer["tick"]))))
        acknowledgements = []
        for ack in poses.get(row["read"], []):
            packet = ack["packet"]
            require(packet["tick"] == read["tick"] and packet["preparedUs"] == read["preparedUs"]
                    and all(read.get(k) == v for k, v in packet["read"].items()),
                    "wrong operator packet acknowledgement")
            acknowledgements.append(dict(seq=ack["seq"], accepted=ack["accepted"]))
        others = fields[n][1] if fields else None
        require(others is None or others >= len(acknowledgements), "missing operator packet component")
        row["replacement"] = dict(offer=n, newer=newer, unknown_offers=uncertain,
                                  other_transforms=sorted(transforms[n]-{actor}),
                                  uncovered=sorted(transforms[n]-covered), other_values=others,
                                  acknowledgements=acknowledgements)
    age["roster"] = "sender" if fields else "delivered"
    return age


def operator_packets(folder, trace, age, session, connection, events, clock, cut, replacements=None):
    audit = runpy.run_path(str(Path(__file__).with_name("summarize-door-admission.py")))
    history = audit["datagram_history"](trace["datagramReads"], connection, session, events or None, clock, cut)
    queue = audit["quic_samples"](folder/"region.log", session, events or None, history)
    for row in age["sources"]+age["intermediate"]:
        read = history[row["read"]]
        require(int(read["tick"]) == row["tick"], "unmatched operator packet")
        packet = audit["packetization"](queue, read, clock)
        packet.update(pending_at_construction(history, read["index"], packet["constructed_unix_us"], clock))
        prepared = int(read["preparedUs"])/1000
        packet["prepared_from_restore_ms"] = prepared-cut[1]
        packet["phase"] = ("before", "cut", "restored")[bisect_right(cut, prepared)]
        row["packet"] = packet
    if replacements:
        actor, walker, steps = replacements
        log = folder/"region.log"
        with log.open() as stream:
            recorded = any("osage_datagram_values:" in line for line in stream)
        fields = {}
        if recorded:
            sampler = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
            fields = sampler["transform_fields"](log, session, queue[0])
        return operator_replacements(trace, age, queue, history, fields, actor, walker, session, steps)
    return age


def operator_age(trace, operator, steps, clock, session, connection, events):
    """Match each restart submission to a unique state carrying this operator."""
    actor = operator["actor"]
    history = [(tick, at, foot) for (who, _), (at, tick, _, foot) in steps.items() if who == actor]
    ticks = [tick for tick, _, _ in history]
    require(ticks and ticks == sorted(ticks) and clock[0] <= clock[1], "unordered operator history")
    reads = {}
    for i, read in enumerate(trace["datagramReads"]):
        if actor not in read.get("transforms", []):
            continue
        require(read["index"] == i and read["connection"] == connection and read["lane"] == "wt-datagram"
                and read["transforms"].count(actor) == 1 and read["requestedUnixMs"] <= read["readUnixMs"],
                "invalid operator datagram")
        reads.setdefault(int(read["tick"]), []).append(read)

    def player(i):
        matches = [r for r in trace["walkDisplays"][i].get("district", [])
                   if r["name"] == "district-player/"+actor]
        require(len(matches) <= 1, "duplicate submitted operator")
        return matches[0] if matches else None

    images, sources = [], {}
    for image in operator["restart_800ms"]["images"]:
        i, tick = image["index"], int(image["tick"])
        row, previous = player(i), player(i-1) if i else None
        require(row and row["player"] and row["tick"] == image["tick"] and len(reads.get(tick, [])) == 1,
                "missing or ambiguous operator datagram")
        read, = reads[tick]
        prepared = int(read["preparedUs"])
        index = bisect_right(ticks, tick)-1
        require(index >= 0 and history[index][2] == row["foot"] and history[index][1] <= prepared/1000,
                "operator differs from regional tick")
        received, done, enter = row["received"], read["readUnixMs"], trace["walkFrames"][i][0]
        require(prepared/1000 <= done+clock[1] and done <= received <= enter,
                "unordered operator receipt")
        repeated = previous is not None and previous["tick"] == row["tick"]
        if repeated:
            require(previous["received"] == received and previous["foot"] == row["foot"],
                    "changed repeated operator receipt")
        source = dict(tick=tick, read=read["index"], prepared_us=prepared,
                      prepare_to_read_ms=[done+c-prepared/1000 for c in clock],
                      read_to_slot_ms=received-done)
        if events:
            key = (int(session), tick, "state", 0)
            require((key, "offer") in events and (key, "pop") in events and (key, "failed") not in events,
                    "missing operator gateway timing")
            offer, end, stamp = events[key, "offer"]
            pop, finish, popped = events[key, "pop"]
            require(stamp == popped == prepared and prepared <= offer <= end and offer <= pop == finish
                    and pop/1000 <= done+clock[1], "unmatched operator gateway timing")
            source.update(prepare_to_offer_ms=(offer-prepared)/1000, offer_to_pop_ms=(pop-offer)/1000,
                          pop_to_read_ms=[done+c-pop/1000 for c in clock])
        require(sources.setdefault(tick, source) == source, "inconsistent operator source")
        images.append(dict(index=i, tick=tick, repeated=repeated, slot_to_draw_ms=enter-received,
                           prepare_to_draw_ms=[enter+c-prepared/1000 for c in clock]))
    # A missing submission can still have a corresponding datagram. Examine
    # every received transform between the first and last submitted ticks.
    intermediate = []
    observed = sorted(t for t in reads if sources and min(sources) <= t <= max(sources))
    for tick, nxt in zip(observed, observed[1:]):
        if tick in sources:
            continue
        require(len(reads[tick]) == len(reads[nxt]) == 1, "ambiguous intermediate transform")
        current, following = reads[tick][0], reads[nxt][0]
        left, right = current["readUnixMs"], following["readUnixMs"]
        # A reordered or tied read pair cannot establish a positive display interval.
        intermediate.append(dict(tick=tick, read=current["index"], next_tick=nxt, read_gap_ms=right-left,
                                 draws=[i for i, frame in enumerate(trace["walkFrames"]) if left < frame[0] < right],
                                 holds=sum(left < h["at"] < right for h in trace.get("heldFrames", []))))
    return dict(images=images, sources=list(sources.values()), intermediate=intermediate)


def operator_motion(trace, actor):
    """Estimate velocity from distinct submitted ticks available by callback entry."""
    previous = direction = None
    estimates = {}
    for i, (frame, sample) in enumerate(zip(trace["walkFrames"], trace["walkDisplays"], strict=True)):
        rows = [r for r in sample.get("district", []) if r["name"] == "district-player/"+actor]
        require(len(rows) <= 1, "duplicate operator motion")
        if not rows:
            previous = direction = None
            continue
        row = rows[0]
        require(isinstance(row["tick"], str) and row["tick"].isdigit(), "invalid operator tick")
        tick, foot, at = int(row["tick"]), row["foot"], row["received"]
        require(row["player"] and at <= frame[0] and tick >= 0 and len(foot) == 3 and all(map(math.isfinite, foot)),
                "invalid operator motion")
        if previous is None:
            velocity, reason = (0, 0), "baseline"
        elif tick == previous[0]:
            require((foot, at) == previous[1:], "changed repeated operator tick")
        else:
            gap = tick-previous[0]
            require(gap > 0 and at >= previous[2], "unordered operator motion")
            prior_speed = math.hypot(*velocity)
            velocity = (0, 0)
            dx, dz = foot[0]-previous[1][0], foot[2]-previous[1][2]
            length = math.hypot(dx, dz)
            if gap > 10 or length > gap*1.4/30+.0001:
                reason, direction = "gap", None
            elif length < .001:
                reason, direction = "stop", None
            else:
                if direction and dx*direction[0]+dz*direction[1] <= 0:
                    reason = "turn"
                else:
                    scale = min(30/gap, 1.4/length)
                    velocity = (dx*scale, dz*scale)
                    reason = "braking" if length*scale+.01 < prior_speed else "moving"
                direction = (dx, dz)
        previous = tick, foot, at
        def project(seconds):
            return [foot[0]+seconds*velocity[0], foot[1], foot[2]+seconds*velocity[1]]
        # Leave 0.1 mm for rounding at the ten-centimetre boundary.
        guard = min(.1, .0999/math.hypot(*velocity)) if reason == "moving" else 0
        estimates[i] = dict(reason=reason, age=project(min(100, frame[0]-at)/1000),
                            lead=project(.1), guarded=project(guard))
    return estimates


def operator_swaps(frames, timing, start, end):
    """Align swap starts for a whole callback window, including absent players."""
    spread = timing["spread_us"]/1000
    lower = -spread
    swaps = {}
    previous = None
    for i, frame in enumerate(frames):
        if not start <= frame[0] < end:
            continue
        link = timing["presented"][i]
        pipe = link.get("pipeline")
        if not pipe or "swap_us" not in pipe or "display_us" not in link:
            return {}, "missing swap timing"
        require(link["index"] == i and pipe["swap_us"] >= 0, "invalid operator swap")
        swap = (link["display_us"]-pipe["swap_us"]+timing["offset_us"])/1000
        if previous is not None and swap <= previous:
            return {}, "unordered swap starts"
        lower = max(lower, frame[2]-swap)
        if lower > spread:
            return {}, "swap precedes completion"
        swaps[i] = swap
        previous = swap
    return {i: (at+lower, at+spread) for i, at in swaps.items()}, None


def moving_operator(trace, timing, client, steps, clock, restart, quality=None):
    """Verify the two key gestures and link the operator's drawn feet to regional movement."""
    operator = client["movingOperator"]
    actor, keys = operator["actor"], operator["keys"]
    require(actor != client["actor"] and all(m["operator"]["actor"] == actor and
            m["operator"]["session"] == client["sessions"]["operator"] for m in client["markers"]),
            "wrong moving operator")
    require([(k["code"], k["name"]) for k in keys] ==
            [(code, event) for code in ("KeyW", "KeyS") for event in ("keydown", "keyup")]
            and all(k["trusted"] and k["target"] == "walk" for k in keys)
            and all(a["atUnixMs"] < b["atUnixMs"] for a, b in zip(keys, keys[1:])),
            "wrong operator movement")
    path = [(t, pos) for (who, _), (t, _, _, pos) in steps.items() if who == actor]
    stamps = [t for t, _ in path]
    require(stamps and stamps == sorted(stamps), "missing operator authority")
    positions = {tuple(p) for _, p in path}
    spread = timing["spread_us"]/1000

    estimates = operator_motion(trace, actor)

    def positions_at(at, uncertainty=0):
        return positions_between(at-uncertainty, at+uncertainty)

    def positions_between(left, right):
        first = bisect_left(stamps, left+clock[0])-1
        last = bisect_right(stamps, right+clock[1])
        require(0 <= first < last, "missing operator stage history")
        return [pos for _, pos in path[first:last]]

    def separation(left, right):
        # Allow every endpoint pairing, including incompatible clock offsets.
        # This widens the range when two stages straddle the same regional step.
        distances = [horizontal(a, b) for a in left for b in right]
        return [min(distances), max(distances)]

    def window(start, end, stages=False):
        stats = district_draws(trace, timing, start, end, actor)["players"]
        feet = [pos for t, pos in path if start+clock[0] <= t <= end+clock[1]]
        stats["regional_steps"] = len(feet)
        stats["regional_displacement_m"] = horizontal(feet[0], feet[-1]) if feet else 0
        # A pose can stay stale across many images. Score every submitted
        # position, including repeated feet, at the actual display time.
        errors, images, replay = [], [], []
        swaps, exclusion = operator_swaps(trace["walkFrames"], timing, start, end)
        if exclusion:
            stats["swap_excluded"] = exclusion
        for frame, sample, link in zip(trace["walkFrames"], trace["walkDisplays"], timing["presented"]):
            if not start <= frame[0] < end:
                continue
            for row in sample.get("district", []):
                if row["name"] != "district-player/"+actor:
                    continue
                foot = row["foot"]
                require(row["player"] and tuple(foot) in positions, "unverified operator translation")
                shown = (link["display_us"]+timing["offset_us"])/1000
                displayed = positions_at(shown, spread)
                completed = positions_at(frame[2])
                estimate = estimates[link["index"]]
                candidates = dict(held=foot, age=estimate["age"], lead=estimate["lead"], guarded=estimate["guarded"])
                targets = dict(display=displayed, completion=completed)
                if not exclusion:
                    targets["swap"] = positions_between(*swaps[link["index"]])
                scores = {stage: {key+"_m": separation([point], target) for key, point in candidates.items()}
                          for stage, target in targets.items()}
                errors.append(scores["display"]["held_m"])
                outcome = dict(index=link["index"], reason=estimate["reason"], **scores.pop("display"), **scores)
                replay.append(outcome)
                if stages:
                    drawn = positions_at(frame[0])
                    # Diagnostic only. Do not feed regional positions into operator_motion.
                    ages = []
                    for ticks in (0, 1, 2, 3, 5):
                        at = frame[0]-ticks*1000/30
                        if at+clock[0] <= stamps[0]:
                            break
                        source = positions_at(at)
                        ages.append(dict(ticks=ticks, **{stage+"_m": separation(source, target)
                                                        for stage, target in targets.items()}))
                    outcome["source_ages"] = ages
                    images.append(dict(index=link["index"], tick=row["tick"],
                                       receipt_m=separation([foot], positions_at(row["received"])),
                                       draw_m=separation([foot], drawn), completion_m=separation([foot], completed),
                                       display_m=errors[-1], fresh_draw_m=separation(drawn, displayed),
                                       fresh_completion_m=separation(completed, displayed),
                                       receipt_to_draw_ms=frame[0]-row["received"],
                                       draw_to_completion_ms=frame[2]-frame[0],
                                       completion_to_display_ms=shown-frame[2]))
                    if "pipeline" in link:
                        pipe = link["pipeline"]
                        cursor = link["mark_us"]
                        wait = (cursor+timing["offset_us"])/1000-frame[2]
                        require(wait >= -spread and cursor+pipe["to_submit_us"] == pipe["submit_us"],
                                "invalid operator submission")
                        phases = dict(to_mark=wait)
                        for name in ("to_submit", "receive", "wait_draw", "draw", "swap"):
                            duration = pipe[name+"_us"]
                            require(duration >= 0, "negative operator stage")
                            cursor += duration
                            phases[name] = duration/1000
                        require(cursor == link["display_us"], "incomplete operator pipeline")
                        images[-1]["pipeline_ms"] = phases
        stats["display_error_m"] = [POSE["stats"](values) for values in zip(*errors)] or None
        stats["motion"] = replay
        if stages:
            require(len(images) == stats["draws"], "incomplete operator stages")
            stats["images"] = images
            for stage in ("receipt", "draw", "completion", "fresh_draw", "fresh_completion"):
                bounds = zip(*(image[stage+"_m"] for image in images))
                stats[stage+"_error_m"] = [POSE["stats"](values) for values in bounds] or None
        return stats
    press = client["presses"][-1]
    closed = next(s for s in trace["states"] if s["source"] == "observe" and s["revision"] == "2")
    first = window(closed["atUnixMs"], press["downAtUnixMs"])
    # Only include draws inside restart under both clock bounds.
    during = window(restart-clock[0], restart+800-clock[1], stages=True)
    last = window(keys[2]["atUnixMs"], keys[3]["atUnixMs"]+500)
    require(last["regional_displacement_m"] > .1, "operator did not move on return")
    projection = None
    if quality:
        indices = [i for i, s in enumerate(trace["walkDisplays"]) if s.get("phase") == "projected"]
        require(indices and indices == list(range(indices[0], indices[-1]+1)) and
                indices[-1]+1 < len(trace["walkFrames"]), "missing projected operator window")
        projection = [trace["walkFrames"][i][0] for i in (indices[0], indices[-1]+1)]
    buffer = operator_buffer(operator, quality, projection, (restart-clock[0], restart+800-clock[1]))
    return dict(actor=actor, buffer=buffer,
                previews=operator_previews(trace, timing, actor, path, clock) if quality else None,
                receipts=preview_receipts(trace, actor, path) if quality else None,
                stopped=first, restart_800ms=during, returning=last,
                closing=closing_transition(trace, timing))


def idle_approach(trace, timing, down, up):
    """Audit the final closed idle interval, including the cost to other scene updates."""
    frames, samples = trace["walkFrames"], trace["walkDisplays"]
    closed = next(s for s in trace["states"] if s["source"] == "observe" and s["revision"] == "2")
    require(not closed["open"] and closed["atUnixMs"] < down < up, "wrong closed idle interval")
    events = {e["window"]["ordinal"]: e for e in trace["acks"]+trace["steps"]}
    setting = trace.get("idleSetting", "100")
    require(setting in ("50", "100"), "invalid idle setting")
    interval = int(setting)
    anchor, previous, last_slot = None, -math.inf, None
    skipped, gaps, held_images = [], [], []
    refreshes = 0
    for row in trace["idleFrames"]:
        require(row.get("interval", 100 if "idleSetting" not in trace else None) == interval,
                "changed idle interval")
        at, i = row["at"], row["index"]
        if not closed["atUnixMs"] <= at < up:
            continue
        require(previous < at < down and 0 <= i < len(frames) and not row["open"]
                and row["available"] and row["revision"] == "2" and row["ownerEpoch"] == closed["ownerEpoch"],
                "idle callback outside closed stop")
        previous = at
        event = events[row["ordinal"]]
        state = event["window"]
        require(not state["pending"] and not state["draining"] and not row["pending"]
                and state["applied"] == row["applied"] and row["grounded"] and row["stable"]
                and math.hypot(*row["offset"]) < .001 and math.dist(row["foot"], event["after"]) < .0001
                and all(event[k] == closed[k] for k in ("actor", "session", "generation", "realm")),
                "idle callback without stable predictor")
        if not row["skipped"]:
            require(at == frames[i][0] and row["ordinal"] == samples[i]["ordinal"], "unmatched idle refresh")
            anchor = row
            refreshes += 1
            continue
        require(anchor and anchor["index"]+1 == i and frames[i-1][4] <= at <= frames[i][0]
                and 0 < at-anchor["at"] < interval+.001 and math.dist(row["foot"], anchor["foot"]) < .001
                and all(row[k] == anchor[k] for k in ("applied", "yaw", "pitch"))
                and samples[i-1]["ordinal"] <= row["ordinal"] <= samples[i]["ordinal"],
                "invalid idle skip")
        skipped.append(at)
        if i != last_slot:
            gaps.append(frames[i][0]-frames[i-1][0])
            left, right = timing["presented"][i-1:i+1]
            require("display_us" in left and "display_us" in right, "missing idle presentation")
            held_images.append((right["display_us"]-left["display_us"])/1000)
        last_slot = i
    first = next(f for f in frames if f[0] >= down)
    return dict(interval_ms=interval, refreshes=refreshes, skipped=len(skipped), skip_intervals=len(gaps),
                last_skip_before_key_ms=down-skipped[-1] if skipped else None,
                first_callback_ms=first[0]-down, render_intervals_ms=POSE["stats"](gaps),
                display_intervals_ms=POSE["stats"](held_images))


def live_approach(trace, timing, down, cut, clock, opening):
    """Verify the held-forward stop before the return crossing."""
    frames, samples = trace["walkFrames"], trace["walkDisplays"]
    marked = [i for i, sample in enumerate(samples) if sample.get("approach") and frames[i][1] >= down]
    require(marked and marked == list(range(marked[0], marked[-1]+1)), "incomplete live approach")
    base = samples[marked[0]]["approach"]["base"]
    anchor = next((a for a in reversed(trace["acks"]) if a["accepted"] and a["doneUnixMs"] < down), None)
    require(anchor and anchor["seq"] == base and anchor["revision"] == "2" and not anchor["open"]
            and not anchor["window"]["pending"] and not anchor["window"]["draining"], "wrong approach anchor")
    steps = [e for e in trace["steps"] if down <= e["atUnixMs"] and e["window"]["ordinal"] <= samples[marked[-1]]["ordinal"]]
    require(len(steps) >= 4 and all(int(s["seq"]) == int(base)+j+1 and s["forward"] == 1
            and not s["right"] and not s["run"] and s["revision"] == "2" and not s["open"]
            and all(s[k] == anchor[k] for k in ("actor", "session", "generation", "realm", "ownerEpoch"))
            for j, s in enumerate(steps)), "invalid closed approach inputs")
    require(all(horizontal(s["before"], s["after"]) < .0001 for s in steps[-4:]), "approach still moving")
    gaps, displays = [], []
    for i in marked:
        sample, link = samples[i], timing["presented"][i]
        mark = sample["approach"]
        require(link["index"] == i and "display_us" in link and sample["buffer"]["enabled"]
                and mark["base"] == base and not mark["stopped"] and mark["caught"] == (i == marked[-1])
                and not sample.get("phase") and not sample.get("restart"), "invalid approach draw")
        gaps.append(horizontal(sample["foot"], sample["ordinary"]))
        displays.append((link["display_us"]+timing["offset_us"])/1000)
    spread = timing["spread_us"]/1000
    require(gaps[-1] < .0001 and displays[-1]+spread < opening and displays[-1]+spread+clock[1] < cut,
            "approach did not rejoin before cut")
    first = marked[0]
    link = timing["presented"][first]
    pipeline = None
    if "pipeline" in link:
        mark = (link["mark_us"]+timing["offset_us"])/1000
        pipeline = dict(callback_wait=frames[first][0]-down, work=frames[first][2]-frames[first][0],
                        completion_to_mark=mark-frames[first][2])
        for field in ("to_submit_us", "receive_us", "wait_draw_us", "draw_us", "swap_us"):
            pipeline[field[:-3]] = link["pipeline"][field]/1000
        require(abs(sum(pipeline.values())-(displays[0]-down)) < .001, "incomplete first approach pipeline")
    ready = [(i, row) for i, row in enumerate(timing["presented"][:first]) if frames[i][2] <= down]
    require(all("display_us" in row for i, row in ready if down-500 <= frames[i][2]),
            "unlinked display before approach")
    prior = [(row["display_us"]+timing["offset_us"])/1000 for i, row in ready if "display_us" in row]
    recent = [(row["display_us"]+timing["offset_us"])/1000 for i, row in ready if down-500 <= frames[i][2]]
    intervals = [b-a for a, b in zip(recent, recent[1:])]
    require(all(x > 0 for x in intervals), "unordered display before approach")
    return dict(base=base, steps=len(steps), draws=len(marked), first_step_ms=steps[0]["doneUnixMs"]-down,
                first_pipeline_ms=pipeline, prior_pending=[sum(t+c > down for t in prior) for c in (-spread, spread)],
                pre_key_draws=len(recent), pre_key_intervals_ms=POSE["stats"](intervals),
                first_display_ms=displays[0]-down, first_gap_m=gaps[0], max_gap_m=max(gaps),
                caught_before_cut_ms=[cut-displays[-1]-clock[1]-spread, cut-displays[-1]-clock[0]+spread],
                caught_before_open_ms=opening-displays[-1])


def reserve_vectors(steps, moving, pending, earliest, latest):
    """Bound the net two-step reserve offset over possible elapsed ticks."""
    require(0 <= earliest <= latest and 0 <= pending <= moving <= len(steps), "invalid reserve range")
    # At moving+1 ticks the reserve is empty. Later ticks give the same foot.
    offsets = []
    for tick in range(min(earliest, moving+1), min(latest, moving+1)+1):
        hidden = max(0, min(4, pending, moving-max(1+tick/2, tick-1)))
        delta = [sum((steps[moving-1-j]["after"][axis]-steps[moving-1-j]["before"][axis])
                     *min(1, hidden-j) for j in range(math.ceil(hidden))) for axis in (0, 2)]
        if delta not in offsets:
            offsets.append(delta)
    return offsets


def reserve_displacement(vectors):
    offsets = [math.hypot(*v) for v in vectors]
    return [min(offsets), max(offsets)]


def restart_window(trace, head, up, close):
    """Bound the steps still deferrable at each draw, independent of live reserve marks."""
    events = sorted(trace["acks"] + trace["steps"], key=lambda e: e["window"]["ordinal"])
    release = next(e for e in events if e.get("accepted") and e["seq"] == head and not e["window"]["pending"])
    start = release["window"]["ordinal"]
    fresh = [e for e in trace["steps"] if e["window"]["ordinal"] > start]
    # A support change can require another neutral after the first stop.
    # It advances the input cursor without adding any deferrable travel.
    commands = next((i for i, e in enumerate(fresh) if not e["forward"]), len(fresh))
    require(0 < commands < len(fresh) and
            fresh[commands-1]["doneUnixMs"] <= up <= fresh[commands]["atUnixMs"] and
            all(int(e["seq"]) == int(head)+i+1 and not e["right"] and not e["run"] and
                (e["forward"] == 0 if i >= commands else
                 e["forward"] == 1 and e["heading"] == fresh[0]["heading"])
                for i, e in enumerate(fresh)), "unexpected restart inputs")
    frames, samples = trace["walkFrames"], trace["walkDisplays"]
    join = next((i for i, s in enumerate(samples) if s.get("phase") == "joined" and s["ordinal"] >= start), None)
    last = max(close, join+1 if join is not None else close)
    require(0 < close <= last < len(samples), "incomplete restart window")
    by_order = {e["window"]["ordinal"]: e for e in events}
    # sample() follows step() synchronously. Bound its time between step
    # completion and the next event or draw, even when no mark was emitted.
    first = fresh[0]
    ordinal = first["window"]["ordinal"]
    lower = first["doneUnixMs"]
    first_draw = next(f[1] for f, s in zip(frames, samples) if s["ordinal"] >= ordinal)
    upper = min(by_order[ordinal+1]["atUnixMs"], first_draw)
    require(lower <= upper, "unordered restart sample")
    rows = []
    caught = False
    lengths = [horizontal(x["before"], x["after"]) for x in fresh[:commands]]
    for i, s in enumerate(samples[:last+1]):
        if s["ordinal"] < start:
            continue
        e = by_order[s["ordinal"]]
        w = e["window"]
        applied = int(w["applied"])-int(head)
        count = applied+w["pending"]
        require(all(e[k] == release[k] for k in ("realm", "generation", "session", "actor", "ownerEpoch"))
                and not w["draining"] and 0 <= applied <= count <= len(fresh)
                and count == sum(x["window"]["ordinal"] <= s["ordinal"] for x in fresh)
                and e["doneUnixMs"] <= frames[i][1], "invalid restart cursor")
        moving = min(commands, count)
        pending = max(0, moving-applied)
        # Earliest draw and latest first step give the largest possible reserve.
        elapsed = max(0, math.floor((frames[i][0]-upper-.001)*60/1000))
        hidden = max(0, min(4, pending, moving-max(1+elapsed/2, elapsed-1)))
        shift = sum(lengths[moving-1-j]*min(1, hidden-j) for j in range(math.ceil(hidden)))
        latest = max(0, math.floor((frames[i][1]-lower+.001)*60/1000))
        vectors = reserve_vectors(fresh, moving, pending, elapsed, latest)
        offset_range = reserve_displacement(vectors)
        require(offset_range[1] <= shift+1e-8, "reserve exceeds path bound")
        ordinary = s.get("ordinary", s["foot"])
        residual = horizontal(s["foot"], ordinary)
        # Even a perfectly aligned shift leaves this much distance to cover.
        extra = math.ceil(max(0, residual-shift-.0001)/(4*1.4/60+.0001))
        gate = ("closed" if i >= close else "camera" if join is None or i <= join else
                "caught" if caught else "ready" if moving else "waiting")
        mark = s.get("restart")
        if mark:
            # The client rounds the epoch timestamp to whole microseconds.
            # Converting it back to float milliseconds can move an exact tie.
            require(gate == "ready" and mark["base"] == head and mark["count"] == count and
                    mark["moving"] == moving and math.floor(lower*1000+.5) <= mark["firstUs"]
                    <= math.floor(upper*1000+.5),
                    "invalid restart gate")
            require(residual <= shift+.0001, "excess restart shift")
            caught = mark["caught"]
        rows.append(dict(index=i, from_up_ms=frames[i][0]-up, gate=gate, pending=w["pending"],
                         moving_pending=pending, reserve_steps_upper=hidden, marked=bool(mark),
                         offset_range_m=offset_range,
                         vectors=vectors,
                         residual_m=residual, shift_upper_m=shift, extra_draws_lower=extra))
    require(rows and rows[-1]["index"] == last, "missing restart draws")
    return dict(empty_ms=release["doneUnixMs"]-up, first_ms=lower-up, neutral_ms=fresh[commands]["doneUnixMs"]-up,
                neutral_count=len(fresh)-commands,
                moving=commands, join=join, last_open=close-1, draws=rows)


def prior_views(trace, timing, first, pending, actor, positions):
    """Compare pending draws and two recent controls with their predecessors."""
    frames, samples, links = trace["walkFrames"], trace["walkDisplays"], timing["presented"]
    events = {e["window"]["ordinal"]: e for e in trace["steps"]+trace["acks"]}
    panel = next(s for s in trace["states"] if s["source"] == "observe" and s["revision"] == "3")
    marker = links[first]["mark_us"]
    submit = links[first]["pipeline"]["submit_us"]
    begin = first-max(2, pending)
    require(begin > 0 and links[begin-1]["display_us"] <= marker, "missing earlier presentation")
    operator = "district-player/"+actor

    def finite(values, size):
        return len(values) == size and all(math.isfinite(x) for x in values)

    def state(i):
        s, link, frame = samples[i], links[i], frames[i]
        e = events[s["ordinal"]]
        require(link["index"] == i and "display_us" in link and e["doneUnixMs"] <= frame[1]
                and frame[0] < panel["atUnixMs"] and e["available"] and not e["open"]
                and e["revision"] == panel["previous"]["revision"] and e["ownerEpoch"] == panel["ownerEpoch"]
                and finite(s["foot"], 3), "unverified closed draw")
        actors = {}
        for a in s.get("district", []):
            name = a["name"]
            require(name not in actors and name.startswith("district-player/" if a["player"] else "district-passer/")
                    and a["received"] <= frame[1] and finite(a["foot"], 3), "invalid prior actor")
            if name == operator:
                require(tuple(a["foot"]) in positions, "unverified prior operator")
            rig = a.get("rig")
            if rig:
                delta = rig["boneDelta"]
                require(finite(rig["rotation"], 4) and math.isfinite(rig["time"]) and rig["clip"] and rig["lod"]
                        and (delta is None or math.isfinite(delta) and delta >= 0), "invalid prior rig")
            actors[name] = a
        r = s["renderer"]
        camera = r.get("camera")
        if camera:
            x, y, z = s["foot"]
            require(finite(camera["eye"], 3) and math.dist(camera["eye"], [x, y+1.65, z]) < .0001
                    and finite(camera["rotation"], 4) and finite(camera["projection"], 16)
                    and len(r["panel"]) == 4 and all(finite(c, 3) for c in r["panel"]), "invalid prior camera")
        return s, e["window"], actors, r

    rows = []
    left, window, previous, renderer = state(begin-1)
    for i in range(begin, first):
        right, current, actors, r = state(i)
        shown = links[i]["display_us"]
        require(links[i-1]["display_us"] < shown < links[first]["display_us"]
                and left["ordinal"] <= right["ordinal"], "unordered prior displays")
        changes = []
        unknown = bool(left.get("unmatchedDistrict") or right.get("unmatchedDistrict"))
        if set(actors) != set(previous):
            changes.append("membership")
        movement, ticks, animation, bones = [], [], [], {}
        for name in sorted(actors.keys() & previous.keys()):
            a, b = previous[name], actors[name]
            require(int(a["tick"]) <= int(b["tick"]) and a["received"] <= b["received"], "stale prior actor")
            if a["tick"] != b["tick"]:
                ticks.append(name)
            if math.dist(a["foot"], b["foot"]) >= .001:
                require(name in ticks, "prior motion without update")
                movement.append(name)
            x, y = a.get("rig"), b.get("rig")
            if not x or not y or y["boneDelta"] is None:
                unknown = True
            else:
                bones[name] = y["boneDelta"]
                if y["boneDelta"] > 0 or any(x[k] != y[k] for k in ("clip", "lod", "rotation", "time")):
                    animation.append(name)
        if movement:
            changes.append("translation")
        if animation:
            changes.append("rig")
        distance = math.dist(left["foot"], right["foot"])
        if distance >= .001:
            changes.append("foot")
        if renderer.get("camera") and r.get("camera"):
            if any(renderer["camera"][k] != r["camera"][k] for k in ("rotation", "projection")):
                changes.append("view")
            if renderer["panel"] != r["panel"]:
                changes.append("panel")
        else:
            unknown = True
        if any(renderer[k] != r[k] for k in ("ratio", "calls", "triangles")):
            changes.append("render")
        frozen = all(w["draining"] and w["pending"] and w["resumeAt"] == 0 for w in (window, current))
        rows.append(dict(index=i, pending_at_mark=shown > marker, pending_at_submit=shown > submit,
                         frozen=frozen, applied_changed=window["applied"] != current["applied"],
                         foot_m=distance, operator=operator in actors, actors=sorted(actors), updates=ticks,
                         moved=movement, animated=animation, bone_delta=bones, changes=changes, incomplete=unknown))
        left, window, previous, renderer = right, current, actors, r
    require(sum(r["pending_at_mark"] for r in rows) == pending, "changed prior display count")
    return rows


def early_misses(trace, timing, clock, start, end, regional, panel_at, notice):
    """Classify held-foot misses before the first projected presentation."""
    frames, samples, links = trace["walkFrames"], trace["walkDisplays"], timing["presented"]
    spread = timing["spread_us"]/1000
    bounds = [clock[0]-spread, clock[1]+spread]
    first = next((i for i, f in enumerate(frames) if f[0] >= panel_at), None)
    require(first and samples[first].get("phase") == "projected" and not samples[first].get("trigger"),
            "missing scheduled first projection")
    enter, draw, done = frames[first][:3]
    link = links[first]
    require(panel_at <= enter <= draw <= done and link["index"] == first and "pipeline" in link,
            "missing projection pipeline")
    pipe = link["pipeline"]
    mark = link["mark_us"]
    require(mark+pipe["to_submit_us"] == pipe["submit_us"], "changed projection submission")
    def local(t):
        return (t+timing["offset_us"])/1000
    def interval(t, uncertainty=0):
        return [t+clock[0]-uncertainty, t+clock[1]+uncertainty]
    stages = [("before_panel", interval(panel_at)), ("callback_wait", interval(enter)),
              ("preparation", interval(draw)), ("draw", interval(done))]
    require(done <= local(mark)+spread, "mark before projection completion")
    cursor = mark
    for name in ("to_submit", "receive", "wait_draw", "compositor_draw", "swap"):
        duration = pipe[("draw" if name == "compositor_draw" else name)+"_us"]
        require(duration >= 0, "negative projection stage")
        cursor += duration
        stages.append((name, interval(local(cursor), spread)))
    require(cursor == link["display_us"], "incomplete projection pipeline")
    # Include any work between completion and the mark in the submission stage.
    prior = next((i for i in reversed(range(first)) if "display_us" in links[i]
                  and local(links[i]["display_us"])+bounds[1] < start), None)
    require(prior is not None and all(links[i]["index"] == i and "display_us" in links[i]
            for i in range(prior, first+1)), "incomplete early display links")
    times = [local(l["display_us"]) for l in links[prior:first+1]]
    feet = [s["foot"] for s in samples[prior:first+1]]
    reference = score(times, feet, bounds, start, end, regional, informed=times[-1])
    stamps = [r[0] for r in regional]
    counts = {name: [0, 0] for name, _ in stages}
    cumulative = {name: [0, 0] for name, _ in stages}
    renderer = samples[first].get("renderer")
    nested = {}
    if renderer:
        for name, span in (("resize", renderer.get("resize")), ("render", renderer)):
            if span:
                require(draw <= span["start"] <= span["end"] <= done, "invalid projection draw span")
                nested[name] = dict(start=interval(span["start"]), end=interval(span["end"]),
                                    duration_ms=span["end"]-span["start"], misses=[0, 0])
    rows = []
    for tick in range(reference["samples"]):
        at = start+tick*1000/60
        lo = bisect_left(times, at-bounds[1])-1
        hi = min(len(times)-1, bisect_right(times, at-bounds[0]))
        if lo >= hi:
            continue
        foot = regional[bisect_right(stamps, at)-1][1]
        errors = [horizontal(foot, p) for p in feet[lo:hi]]
        if max(errors) <= .10:
            continue
        definite = at < stages[-1][1][0] and min(errors) > .10
        choices = []
        lower = [-math.inf, -math.inf]
        for span in nested.values():
            span["misses"][0] += definite and span["start"][1] < at < span["end"][0]
            span["misses"][1] += span["start"][0] <= at <= span["end"][1]
        for name, upper in stages:
            cumulative[name][0] += definite and at < upper[0]
            cumulative[name][1] += at <= upper[1]
            if lower[0] <= at <= upper[1]:
                choices.append(name)
                counts[name][1] += 1
                counts[name][0] += definite and lower[1] < at < upper[0]
            lower = upper
        require(choices, "unclassified early miss")
        rows.append(dict(tick=tick, definite=definite, stages=choices))
    require([sum(r["definite"] for r in rows), len(rows)] == reference["before"],
            "changed early miss count")
    # Use Chromium timestamps directly to avoid inferring ordering from
    # page clock alignment. Preserve the final earlier presentation.
    previous = links[first-1]["display_us"]
    require(previous < cursor and local(links[prior]["display_us"]) <= local(mark),
            "unordered projection backlog")
    earlier = links[prior:first]
    until_previous = interval(local(previous), spread)
    older = [0, 0]
    for row in rows:
        at = start+row["tick"]*1000/60
        older[0] += row["definite"] and at < until_previous[0]
        older[1] += at <= until_previous[1]
    backlog = dict(prior_pending_at_mark=sum(l["display_us"] > mark for l in earlier),
                   prior_pending_at_submit=sum(l["display_us"] > pipe["submit_us"] for l in earlier),
                   last_prior_from_mark_ms=(previous-mark)/1000,
                   last_prior_to_projection_ms=(cursor-previous)/1000,
                   misses_by_last_prior=older)
    return dict(first=first, backlog=backlog, before=reference["before"], stages=counts, misses=rows, cumulative=cumulative,
                allowed=reference["samples"]-math.ceil(.95*reference["samples"]), nested=nested,
                notice_from_panel_ms=notice-panel_at, notice_used=samples[first].get("receipt") == notice,
                callback_wait_ms=enter-panel_at, preparation_ms=draw-enter, draw_ms=done-draw,
                completion_to_display_ms=local(cursor)-done, swap_ms=pipe["swap_us"]/1000,
                boundaries_from_cut_ms={name: [x-start for x in pair] for name, pair in stages})


def projection_deficit(samples, opening):
    """Bound the gap already present when the final projected draw was built."""
    ids = [i for i, row in enumerate(samples) if row.get("phase") == "projected"]
    require(ids and ids[0] > 0 and ids == list(range(ids[0], ids[-1]+1)), "incomplete projection run")
    path = opening["path"]
    require(len(path) == int(opening["head"])-int(opening["base"])+1, "wrong projected path")
    budget = travel = 0
    for i in ids:
        row = samples[i]
        cap = row["cap_m"]
        moved = horizontal(samples[i-1]["foot"], row["foot"])
        require(0 <= row["index"] < len(path) and 0 <= cap <= 4*1.4/60+.0001
                and moved <= cap+.0001, "invalid projected travel")
        budget += cap
        travel += moved
    last = samples[ids[-1]]
    ordinary = last["ordinary"]
    target = path[last["index"]]
    distance = horizontal(samples[ids[0]-1]["foot"], ordinary)
    floor = max(0, distance-budget-len(ids)*.0001)
    gap = horizontal(last["foot"], ordinary)
    require(floor <= gap+1e-8, "inconsistent projected distance")
    return dict(first=ids[0], last=ids[-1], draws=len(ids), frozen=len(path)-1,
                target_index=last["index"], travel_m=travel, allowance_m=budget,
                start_to_ordinary_m=distance, target_to_ordinary_m=horizontal(target, ordinary),
                target_gap_m=horizontal(last["foot"], target), ordinary_gap_m=gap,
                minimum_gap_m=floor, extra_draws_lower_bound=math.ceil(floor/(4*1.4/60+.0001)))


def projection_windows(gap, work, occupied, *, pipeline=True, feedback=False):
    """Inclusive microsecond ranges for a single start, plus spacing between copies."""
    start, end = gap["start"], gap["next"]
    require(work > 0 and start < gap["done"] <= end and gap["draw"] >= 0,
            "invalid projected callback gap")
    # Keep one refresh interval on either side. A copy translates all
    # compositor stages by the same shift from the original callback.
    spacing = max(work, 16667)
    cursor = max(gap["done"]+1, gap["stamp"]+16667)
    latest = min(gap["release"]-work, end-spacing)-1
    if pipeline:
        spacing = max(spacing, gap["draw"])
        cursor = max(cursor, start+gap["draw"])
        latest = min(latest, start+gap["latest_shift"])
    if feedback:
        latest = min(latest, start+gap["release"]-gap["display"]-1)
    windows = []
    for left, right in occupied+[(latest+work, latest+work)]:
        if cursor > latest:
            break
        if right <= cursor:
            continue
        if cursor+work <= left:
            windows.append((cursor, min(latest, left-work)))
        cursor = max(cursor, right)
    return windows, spacing


def projection_slots(gap, work, occupied, *, pipeline=True, feedback=False):
    """Pack equal copies at their earliest starts in one fixed callback gap."""
    windows, spacing = projection_windows(gap, work, occupied, pipeline=pipeline, feedback=feedback)
    result = []
    for start, end in windows:
        # Moving an equal copy earlier never bars a later copy.
        cursor = max(start, result[-1]+spacing) if result else start
        result.extend(range(cursor, end+1, spacing))
    return result


def projection_pose_cost(trace, index, gap):
    """Remove only active passer evaluation from a known-target copy."""
    r = trace["walkDisplays"][index]["renderer"]
    draw_setup(trace["walkFrames"][index][1], r)
    counts = rig_work(trace, [index])
    costs = district_costs(r, True)
    pose_reuse([r])
    require(counts["players"]["evaluations"] == counts["players"]["actors"],
            "missing projected player updates")
    active = round(costs["passers"]*1000)
    # The district clock precedes every pose and clip switch. None of
    # their disjoint intervals can widen its sampling window.
    clock = round(max(0, costs["district"]-costs["active"]-costs["switch"])*1000)
    retained = gap["known_target_us"]-active
    require(retained >= gap["renderer_us"] > 0, "invalid projected passer cost")
    passers = counts["passers"]
    # Full savings are an optimistic bound. For the 50 ms cadence
    # comparison require fresh poses and eligibility for the whole group.
    fresh = passers["evaluations"] == passers["actors"] == passers["eligible"] > 0
    return dict(passers=passers, players=counts["players"]["evaluations"],
                player_us=round(costs["players"]*1000), active_us=active, clock_span_us=clock,
                latest_clock_us=round(r["setup"]["tag"]*1000)-gap["start"]+clock,
                path_us=gap["done"]-gap["start"]-gap["known_target_us"],
                fresh_eligible=fresh, copy_us=retained)


def projection_pose_age(gap, at):
    """Bound the interval between district clock reads in the two callbacks."""
    poses = gap["poses"]
    # Keep the pre-clock setup except for the already completed path.
    delta = at-gap["start"]-poses["path_us"]
    return [delta-poses["clock_span_us"], delta+poses["clock_span_us"]]


def projection_deadline(gap, shifts, spread, *, reuse=True):
    """Largest contiguous budget with an optional pose reuse deadline at entry."""
    # Grant the latest possible prior clock read and a microsecond
    # of conversion uncertainty. Retain all other page and pipeline work.
    deadline = gap["poses"]["latest_clock_us"]+50001 if reuse else gap["latest_shift"]
    bounded = dict(gap, latest_shift=min(gap["latest_shift"], deadline))
    work, start, shift = 0, None, None
    for delta in shifts:
        lo, hi = (-spread, spread) if delta is None else (delta, delta)
        occupied = sorted(gap["page"]+[(x+lo, y+hi) for x, y in gap["tasks"]])
        low, high = work, gap["next"]-gap["start"]
        while high-low > 1:
            mid = (low+high)//2
            possible = projection_slots(bounded, mid, occupied)
            if possible:
                low = mid
                start, shift = possible[0], delta
            else:
                high = mid
        work = low
    return dict(deadline_us=deadline, max_work_us=work, at=start, shift_us=shift,
                renderer_us=gap["renderer_us"])


def projection_preparation(trace, opening, gaps, spread):
    """Compare next targets with the prefix admitted at the previous draw."""
    base, head = int(opening["base"]), int(opening["head"])
    samples, path = trace["walkDisplays"], opening["path"]
    panel, = [e for e in trace["states"] if e["source"] == "observe" and e["revision"] == "3"]
    require(panel["open"] and panel["available"], "missing projection panel")
    notice, rows = 0, []
    for gap in gaps[:-1]:
        i = gap["after"]
        current, following = samples[i:i+2]
        ack = next((e for e in reversed(trace["acks"]) if e["accepted"] and
                    e["window"]["ordinal"] <= current["ordinal"]), None)
        require(ack and ack["window"]["draining"] and not ack["window"]["resumeAt"]
                and int(ack["headSeq"]) == head and int(ack["seq"])+ack["window"]["pending"] == head
                and ack["doneUnixMs"]*1000 <= current["nowUs"]+.5
                and all(ack[k] == panel[k] for k in ("actor", "realm", "generation", "session", "ownerEpoch"))
                and base <= int(ack["seq"]) <= int(ack["admittedThrough"]) <= head,
                "invalid projection preparation admission")
        pose = int(ack["admittedThrough"])-base
        if current.get("receipt") is not None:
            matches = [e for e in trace["privateOpenings"] if e["at"] == current["receipt"]]
            require(len(matches) == 1 and not notice, "ambiguous preparation notice")
            event = matches[0]
            require(event["actor"] == panel["actor"] and event["session"] == panel["session"]
                    and event["epoch"] == panel["ownerEpoch"] and event["revision"] == panel["revision"]
                    and int(event["applied"]) == base and int(event["restart"]) == base+1
                    and base < int(event["tail"]) <= head and event["at"]*1000 <= current["nowUs"]+.5,
                    "invalid preparation notice")
            notice = int(event["tail"])-base
        # opening_work has verified every built point against collision replay.
        built = max(s["to"] for s in trace["openingPaths"] if s["index"] <= i)
        previous, target = current["index"], following["index"]
        tail = max(pose, notice)
        eligible = not (current.get("trigger") or following.get("trigger")) and following["cap_m"] == 4*1.4/60
        distance = horizontal(current["foot"], path[target])
        later = eligible and target > previous and distance >= .0001
        admitted = later and target <= tail
        predicted = min(pose, built+4) if pose > built else None
        hit = admitted and target == predicted
        extension = sum(round(s["end"]*1000)-round(s["start"]*1000) for s in trace["openingPaths"]
                        if s["index"] == i+1 and s["handler"] == "draw")
        # Single contiguous window, preserving the recorded page tasks.
        # Do not charge a partial draw extension as if it built the full
        # prefix when the archive already did some of the work at idle.
        moved_at_idle = any(s["index"] == i+1 and s["handler"] == "idle" for s in trace["openingPaths"])
        room = None
        if admitted and target > built and not moved_at_idle and gap["next"] > gap["done"]:
            room = path_task_slots(gap["done"], gap["next"], gap["tasks"], gap["page"],
                                   spread, extension+6000)["conservative"]
        rows.append(dict(after=i, previous=previous, target=target, built=built, pose=pose, notice=notice,
                         predicted=predicted, later=later, admitted=admitted, ready=admitted and target <= built,
                         within_four=admitted and target <= built+4, hit=hit,
                         extension_us=extension, guarded_ms=room["longest_ms"] if room else None,
                         room=bool(room and room["fits"]), fits=bool(hit and room and room["fits"])))
    counts = {key: sum(row[key] for row in rows)
              for key in ("later", "admitted", "ready", "within_four", "hit", "room", "fits")}
    return dict(counts=counts, rows=rows)


def projection_capacity(trace, timing, deficit, travel, *, profiles=None):
    """Compare collision proposals with an optimistic count of additional callbacks."""
    # A zero geometric bound can still leave a real gap when early
    # targets constrain travel. Any change then takes at least one copy.
    required = max(1, deficit["extra_draws_lower_bound"])
    plan, = [v for v in travel["fill"] if v["allowWork"] and v["intervalUs"] == 33334]
    slots = travel["slots"]
    require([(g["after"], s["at"]) for g in slots["gaps"] for s in g["slots"]]
            == [(s["after"], s["at"]) for s in plan["inserted"]], "different projection proposals")
    proposal = {k: slots[k] for k in ("proposed", "occupied", "pipeline", "fit", "feasible_gaps", "without_ack_gaps")}
    proposal["empty_gap_m"] = plan["empty_gap_m"]
    first, last = deficit["first"], deficit["last"]
    costs = opening_work(trace, travel["opening"])["costs"]
    frames, links = trace["walkFrames"], timing["presented"]
    release = next(e for e in trace["acks"] if e["accepted"] and e["seq"] == travel["opening"]["head"]
                   and not e["window"]["pending"])
    def us(ms):
        return round(ms*1000)
    stop = us(release["atUnixMs"])
    offset, spread = timing["offset_us"], timing["spread_us"]
    pid, tid = map(int, timing["main"].split(":"))
    tasks = [(e["ts"]+offset, e["ts"]+offset+e["dur"]) for e in trace["timeline"]["events"]
             if (e["pid"], e["tid"], e["name"], e["ph"]) == (pid, tid, "RunTask", "X")]
    page = [(us(e.get("timer", e)["atUnixMs"]), us(e["doneUnixMs"]))
            for e in trace["steps"]+trace["acks"]+trace["sendCalls"]]
    page.extend((us(e["start"]), us(e["end"])) for e in trace["pageWork"]["rows"] if e["type"] == "longtask")
    require(tasks and 0 <= spread <= 1000 and all(a <= b for a, b in tasks+page),
            "invalid projection task evidence")
    def draw(p):
        return p["submit_us"]+p["receive_us"]+p["wait_draw_us"]
    gaps = []
    for i in range(first, last+1):
        a, b = links[i:i+2]
        require(a["index"] == i and b["index"] == i+1 and a.get("pipeline") and b.get("pipeline"),
                "missing projection pipeline")
        left, right = a["pipeline"], b["pipeline"]
        start, done, end = us(frames[i][0]), us(frames[i][4]), us(frames[i+1][0])
        require(done <= stop and a["display_us"] < b["display_us"] and left["submit_us"] < right["submit_us"],
                "unordered projection pipeline")
        latest = min(right["submit_us"]-left["submit_us"]-1, draw(right)-draw(left)-left["draw_us"],
                     b["display_us"]-a["display_us"]-1)
        gap = dict(after=i, start=start, done=done, stamp=trace["walkDisplays"][i]["nowUs"],
                   next=end, release=stop, draw=left["draw_us"], latest_shift=latest,
                   display=a["display_us"]+offset)
        # A second sweep toward the same known target needs no new
        # opening path extension. Keep the sweep and all original work.
        saved = sum(us(c["duration_ms"]) for c in costs if c["index"] == i and c["handler"] == "draw")
        require(0 <= saved <= us(frames[i][1])-start and saved < done-start, "invalid projected path cost")
        gap["known_target_us"] = done-start-saved
        renderer = trace["walkDisplays"][i].get("renderer")
        if renderer:
            require(frames[i][1] <= renderer["start"] <= renderer["end"] <= frames[i][2],
                    "invalid projection renderer interval")
            gap["renderer_us"] = max(1, us(renderer["end"])-us(renderer["start"]))
            if "poseSamples" in renderer:
                gap["poses"] = projection_pose_cost(trace, i, gap)
                gap["reuse_us"] = gap["poses"]["copy_us"]
        gap["page"] = [(x, y) for x, y in page if x < y and x < end and y > done]
        gap["tasks"] = [(x, y) for x, y in tasks if x < y and x-spread < end and y+spread > done]
        gaps.append(gap)

    leads = [stop-offset-link["display_us"] for link in links[:last+1]]
    result = dict(required=required, proposal=proposal,
                  **pack_projection_gaps(gaps, spread, required, profiles=profiles, leads=leads))
    if profiles is not None:
        sends = sorted(us(e["doneUnixMs"]) for e in trace["sendCalls"])
        dispatch = result["dispatch"] = {}
        events = result["dispatch_events"] = []
        for trigger, after_send in (("timer", False), ("send", True)):
            for label, budget in (("refresh", 16667), ("reserve", 11111)):
                dispatch[trigger+"_"+label] = projection_dispatch(
                    gaps, trace["walkDisplays"], travel["opening"]["path"], sends, spread, budget, after_send,
                    events=events if after_send and label == "reserve" else None)
        dispatch["send_cadence"] = projection_cadence(dispatch["send_reserve"], trace["sendCalls"])
        decision = dispatch["send_cadence"]
        if decision["outcome"] != "idle":
            attempt = dispatch["send_reserve"]
            slot = attempt["slot"]
            events.append(dict(after=slot["after"], at=slot["at"], work_us=slot["work_us"],
                               due_us=attempt["due_us"], cadence=decision["cadence"],
                               outcome="veto" if decision["outcome"] == "veto" else "dispatch"))
        if "projectionTimers" in trace:
            result["observed_timer"] = check_projection_timer(
                trace["projectionTimers"], gaps, trace["walkDisplays"], travel["opening"]["path"], trace["sendCalls"],
                [us(release["doneUnixMs"]) if g["release"] <= g["next"] else us(frames[g["after"]+1][4])
                 for g in gaps])
            result["observed_timer"]["comparison"] = compare_projection_wake(
                trace, timing, gaps, travel["opening"]["path"], WAKE_DELAYS)
        result["scheduler"], result["_wake_records"] = projection_wakes(
            gaps, trace["walkDisplays"], travel["opening"]["path"], trace["sendCalls"], spread, WAKE_DELAYS)
        profiles["guarded"]["dispatch"] = {name: row["slot"] for name, row in dispatch.items()
                                           if row["outcome"] == "pending"}
    if trace.get("pathMode") in ("prefix", "idle"):
        result["preparation"] = projection_preparation(trace, travel["opening"], gaps, spread)
    return result


def projection_timer(start, done, stamp, remaining, budget, send=None):
    """Arm from the just drawn foot, with an optional observed send completion."""
    if remaining < .0001 or done-start > budget:
        return None
    ready = max(stamp+16667, done+1000)
    if send is None:
        return ready
    return send+1000 if send >= ready else None


def projection_cadence(attempt, calls):
    """Veto the first send-reserve dispatch using only completed calls."""
    if "slot" not in attempt:
        return dict(cancelled=attempt["cancelled"], outcome="idle")
    slot = attempt["slot"]
    at = slot["at"]
    history = sorted((round(e["doneUnixMs"]*1000), i, e["pending"])
                     for i, e in enumerate(calls) if round(e["doneUnixMs"]*1000) <= at)[-4:]
    require(history, "missing projection send history")
    last, _, pending = history[-1]
    intervals = [b[0]-a[0] for a, b in zip(history, history[1:])]
    # Keep one third of the shortest observed interval for other
    # tasks. Charge timer delivery against the remaining two thirds.
    available = min(intervals)*2//3-(at-last) if len(intervals) == 3 else None
    evidence = dict(available_us=available, intervals_us=intervals, pending=pending)
    if last != attempt["due_us"]-1000 or pending < 4 or available is None or available < slot["work_us"]:
        return dict(cancelled=attempt["cancelled"], outcome="veto", after=slot["after"], cadence=evidence)
    return dict(attempt, cadence=evidence)


def check_projection_timer(receipt, gaps, samples, path, calls, cancel_limits):
    """Match the page timer against recorded frames, send cycles and actual wake times."""
    require(receipt.get("version") == 1 and receipt["frames"] == [g["after"] for g in gaps],
            "incomplete projection timer frames")
    arms, events = receipt["arms"], receipt["events"]
    require(len(arms) == len(events), "unmatched projection timer")
    times = [round(e["doneUnixMs"]*1000) for e in calls]
    cycles = {e["cycle"]: i for i, e in enumerate(calls)}
    require(len(cycles) == len(calls) and times == sorted(times), "unordered projection sends")
    count = 0
    outcome = "idle"
    delay = None
    for g, limit in zip(gaps, cancel_limits, strict=True):
        i = g["after"]
        sample = samples[i]
        remaining = horizontal(sample["foot"], path[sample["index"]])
        ready = projection_timer(g["start"], g["done"], g["stamp"], remaining, 11111)
        if ready is None:
            continue
        index = bisect_left(times, ready)
        boundary = min(g["next"], g["release"])
        if index == len(times) or times[index] >= boundary:
            continue
        work = g["done"]-g["start"]
        ticket = dict(after=i, work_us=work, due_us=times[index]+1000)
        require(count < len(arms) and arms[count] == dict(ticket, cycle=calls[index]["cycle"]),
                "different projection timer request")
        event = events[count]
        count += 1
        at = event["at"]
        last = cycles.get(event["last_cycle"])
        require(type(at) is int and last is not None and last >= index and times[last] <= at
                and (last+1 == len(times) or times[last+1] >= at), "different projection send prefix")
        if event["outcome"] == "cancel":
            require(boundary <= at <= limit and event == dict(ticket, at=at, last_cycle=calls[last]["cycle"], outcome="cancel"),
                    "invalid projection cancellation")
            outcome = "cancelled"
            continue
        delay = at-ticket["due_us"]
        require(delay >= 0 and at <= boundary, "invalid projection wake")
        attempt = dict(cancelled=count-1, outcome="dispatch", due_us=ticket["due_us"],
                       slot=dict(after=i, work_us=work, at=at))
        decision = projection_cadence(attempt, calls[max(0, last-3):last+1])
        refresh = 11111-1000-delay
        outcome = "veto" if refresh < work else decision["outcome"]
        require(event == dict(ticket, at=at, last_cycle=calls[last]["cycle"], outcome=outcome,
                              cadence=decision["cadence"], refresh_us=refresh), "different projection wake decision")
        break
    require(count == len(arms), "unexpected projection timer request")
    return dict(requests=count, cancelled=sum(e["outcome"] == "cancel" for e in events),
                outcome=outcome, delay_us=delay)


def projection_dispatch(gaps, samples, path, sends, spread, budget, after_send, *, events=None, delay_us=0):
    """Dispatch once. A task already executing delays delivery, future work cannot veto it."""
    cancelled = 0
    for g in gaps:
        i = g["after"]
        sample = samples[i]
        remaining = horizontal(sample["foot"], path[sample["index"]])
        args = (g["start"], g["done"], g["stamp"], remaining, budget)
        due = projection_timer(*args)
        if due is None:
            continue
        if after_send:
            index = bisect_left(sends, due)
            if index == len(sends) or sends[index] >= min(g["next"], g["release"]):
                continue
            due = projection_timer(*args, sends[index])
        at = due+delay_us
        for left, right in sorted(g["tasks"]+g["page"]):
            if left > at:
                break
            at = max(at, right)
        if at >= min(g["next"], g["release"]):
            if events is not None:
                events.append(dict(after=i, work_us=g["done"]-g["start"], due_us=due,
                                   at=min(g["next"], g["release"]), outcome="cancel"))
            cancelled += 1
            continue
        score = score_projection_wake(g, at, spread)
        return dict(cancelled=cancelled, due_us=due, remaining_m=remaining, **score)
    return dict(cancelled=cancelled, outcome="idle")


def score_projection_wake(g, at, spread):
    """Score only after delivery, without changing its time or decision."""
    i = g["after"]
    work = g["done"]-g["start"]
    end = at+work
    shift = at-g["start"]
    lead = g["release"]-g["display"]-spread-shift
    occupied = g["page"]+[(x-spread, y+spread) for x, y in g["tasks"]]
    conflicts = []
    if any(x < end and y > at for x, y in occupied):
        conflicts.append("page")
    if at+max(work, 16667) >= g["next"]:
        conflicts.append("next")
    if end >= g["release"]:
        conflicts.append("release")
    if not g["draw"] <= shift <= g["latest_shift"]:
        conflicts.append("pipeline")
    slot = dict(after=i, at=at, work_us=work, display_lead_us=lead)
    # Retrospective tolerance only. Never move the attempted callback.
    windows, _ = projection_windows(dict(g, display=g["display"]+spread), work,
                                    sorted(occupied), feedback=True)
    offsets = [[left-at, right-at] for left, right in windows]
    require(any(left <= 0 <= right for left, right in offsets) == (not conflicts and lead > 0),
            "dispatch window disagrees with interference")
    return dict(slot=slot, windows_us=offsets, conflicts=conflicts,
                outcome="conflict" if conflicts else "late" if lead <= 0 else "pending")


WAKE_DELAYS = [*range(4001), 8000, 16000, 32000, 64000, 128000]


def projection_wakes(gaps, samples, path, calls, spread, delays):
    """Score delayed delivery, including replacement after a cancelled request."""
    ordered = sorted(calls, key=lambda e: e["doneUnixMs"])
    sends = [round(e["doneUnixMs"]*1000) for e in ordered]
    records, leads, runs = [], [], []
    counts = dict(idle=0, cancelled=0, veto=0, dispatch=0)
    conflicts = dict(page=0, next=0, release=0, pipeline=0, late=0)
    cancellations = rejected_fit = cadence_unsafe = unsafe = 0
    for delay in delays:
        events = []
        attempt = projection_dispatch(gaps, samples, path, sends, spread, 11111, True,
                                      events=events, delay_us=delay)
        cancellations += len(events)
        outcome = "cancelled" if events else "idle"
        if "slot" in attempt:
            slot = attempt["slot"]
            at = slot["at"]
            index = bisect_right(sends, at)
            choice = projection_cadence(attempt, ordered[max(0, index-4):index])
            refresh = 11111-1000-(at-attempt["due_us"])
            cadence = choice["outcome"] != "veto"
            fits = attempt["outcome"] == "pending"
            outcome = "dispatch" if cadence and refresh >= slot["work_us"] else "veto"
            events.append(dict(after=slot["after"], at=at, work_us=slot["work_us"],
                               due_us=attempt["due_us"], cadence=choice["cadence"],
                               outcome=outcome, refresh_us=refresh))
            cadence_unsafe += int(cadence and not fits)
            if outcome == "dispatch":
                unsafe += int(not fits)
                leads.append(slot["display_lead_us"])
                for name in attempt["conflicts"]:
                    conflicts[name] += 1
                conflicts["late"] += int(slot["display_lead_us"] <= 0)
            elif fits:
                rejected_fit += 1
        counts[outcome] += 1
        records.append(events)
        if runs and runs[-1]["last_us"]+1 == delay and runs[-1]["outcome"] == outcome:
            runs[-1]["last_us"] = delay
        else:
            runs.append(dict(first_us=delay, last_us=delay, outcome=outcome))
    return dict(counts=counts, cancellations=cancellations, rejected_fit=rejected_fit,
                cadence_unsafe=cadence_unsafe, unsafe=unsafe, conflicts=conflicts, runs=runs,
                minimum_display_lead_us=min(leads, default=None)), records


def compare_projection_wake(trace, timing, gaps, path, delays):
    """Bound probe interference and find sampled host delays reproducing the receipt."""
    events = trace["projectionTimers"]["events"]
    timeline = trace["timeline"]["events"]
    marks = [e for e in timeline if e["name"].startswith("osage.projection.")]
    delivered = events and events[-1]["outcome"] != "cancel"
    require(len(marks) == int(bool(delivered)), "missing or unexpected projection mark")
    if not events:
        return None
    spread, offset = timing["spread_us"], timing["offset_us"]
    result = {}
    if delivered:
        event, mark = events[-1], marks[0]
        at, frame = event["at"], event["after"]
        require(mark["name"] == f"osage.projection.{frame}" and mark["ph"] == "I" and
                f'{mark["pid"]}:{mark["tid"]}' == timing["main"], "different projection mark")
        def enclosing(name):
            spans = [(e["ts"], e["ts"]+e["dur"]) for e in timeline
                     if (e["pid"], e["tid"], e["name"], e["ph"]) == (mark["pid"], mark["tid"], name, "X")
                     and e["ts"] <= mark["ts"] <= e["ts"]+e["dur"]]
            require(len(spans) == 1, "ambiguous projection "+name)
            return spans[0]
        start, end = enclosing("RunTask")
        fire, finish = enclosing("TimerFire")
        require(start <= fire <= finish <= end and fire+offset-spread <= at <= mark["ts"]+offset+spread,
                "projection wake outside timer")
        gap, = [g for g in gaps if g["after"] == frame]
        task = (start+offset, end+offset)
        require(gap["tasks"].count(task) == 1, "missing projection task")
        # This second bound removes the entire host task. It may also
        # remove unrelated work. Keep the original trace for every other score.
        trimmed = dict(gap, tasks=[span for span in gap["tasks"] if span != task])
        result.update(task_us=end-start, with_task=score_projection_wake(gap, at, spread),
                      without_task=score_projection_wake(trimmed, at, spread))
        gaps = [trimmed if g is gap else g for g in gaps]
    # The browser cancels inside the next display or release handler,
    # whereas the model cancels at entry. Compare the ticket in both cases.
    expected = []
    for event in events:
        row = dict(event)
        del row["last_cycle"]
        if row["outcome"] == "cancel":
            gap, = [g for g in gaps if g["after"] == row["after"]]
            row["at"] = min(gap["next"], gap["release"])
        expected.append(row)
    _, records = projection_wakes(gaps, trace["walkDisplays"], path, trace["sendCalls"], spread, delays)
    matches = []
    for delay, record in zip(delays, records, strict=True):
        if record != expected:
            continue
        if matches and matches[-1][1]+1 == delay:
            matches[-1][1] = delay
        else:
            matches.append([delay, delay])
    result["matching_host_delays_us"] = matches
    return result


def score_projection_dispatch(capacity, movement, trace, timing, opening, deficit):
    replays = movement.pop("dispatch")
    for name, row in capacity["dispatch"].items():
        if row["outcome"] != "pending":
            continue
        choice = dict(shift_us=None, slots=[row["slot"]], replay=replays.pop(name))
        image = projection_visible(trace, timing, opening, deficit, "guarded", choice)
        require(image is not None, "missing timely projection display")
        control = movement["full_cost"]["target"]["control"]
        gain = control["target_gap_m"]-image["target_gap_m"]
        row.update(visible=image, control=control, gain_m=gain, replay=choice["replay"],
                   outcome="gain" if gain >= .0001 else "loss" if gain <= -.0001 else "neutral")
    require(not replays, "unused projection dispatch replay")


def projection_visible(trace, timing, opening, deficit, mode, choice):
    """Last displayed foot on the chosen schedule, including delayed originals."""
    samples = trace["walkDisplays"]
    first, last = deficit["first"], deficit["last"]
    release = next(e for e in trace["acks"] if e["accepted"] and e["seq"] == opening["head"]
                   and not e["window"]["pending"])
    shift = choice["shift_us"]
    if shift is None:
        # The unmodified control admits any alignment.
        shift = timing["spread_us"] * (1 if mode == "guarded" else -1)
    deadline = round(release["atUnixMs"]*1000)-timing["offset_us"]-shift
    links = timing["presented"]
    replay = choice["replay"]
    feet = replay.pop("originals")
    require(len(feet) == last-first+1, "missing projection feet")
    images = []
    for i, foot in enumerate(feet, first):
        images.append((deadline-links[i]["display_us"], i, None, foot))
    for slot, step in zip(choice["slots"], replay["inserted"], strict=True):
        i = slot["after"]
        lead = deadline-links[i]["display_us"]-(slot["at"]-round(trace["walkFrames"][i][0]*1000))
        require(lead == slot["display_lead_us"] and step["after"] == i and step["at"] == slot["at"],
                "inconsistent projection display")
        images.append((lead, i, slot["at"], step["foot"]))
    visible = [row for row in images if row[0] > 0]
    if not visible:
        for i in range(first-1, -1, -1):
            lead = deadline-links[i]["display_us"]
            if lead > 0:
                visible.append((lead, i, None, samples[i]["foot"]))
                break
    if not visible:
        return None
    lead, i, at, foot = min(visible, key=lambda row: row[0])
    target = opening["path"][samples[last]["index"]]
    return dict(index=i, inserted_at_us=at, display_lead_us=lead, shift_us=shift, foot=foot,
                target_gap_m=horizontal(foot, target), ordinary_gap_m=horizontal(foot, samples[last]["ordinary"]))


def projection_profiles(pack, shifts, first, size, feedback):
    """Retain the highest work fraction for every maximal vector of per-gap counts."""
    profiles = {}

    def frontier(fraction):
        choices = {}
        for delta in shifts:
            slots = pack(delta, fraction, feedback=feedback)
            counts = [0]*size
            for slot in slots:
                counts[slot["after"]-first] += 1
            key = tuple(counts)
            if key not in choices:
                choices[key] = dict(shift_us=delta, slots=slots, permille=fraction)
        # One alignment must supply all the counts. A larger vector at
        # this fraction can reproduce any subset of a smaller one.
        kept = set()
        for key in sorted(choices, key=sum, reverse=True):
            if any(all(a <= b for a, b in zip(key, other)) for other in kept):
                continue
            kept.add(key)
            if any(key) and (key not in profiles or profiles[key]["permille"] < fraction):
                profiles[key] = choices[key]
        return kept

    def split(lo, lower, hi, upper):
        # Shorter work preserves every feasible subset, even when the
        # earliest starts or the winning common alignment change.
        if lower == upper or hi-lo == 1:
            return
        mid = (lo+hi)//2
        middle = frontier(mid)
        split(lo, lower, mid, middle)
        split(mid, middle, hi, upper)

    split(1, frontier(1), 1000, frontier(1000))
    return sorted(profiles.values(), key=lambda row: -row["permille"])


def projection_prefixes(leads, shifts, spread):
    """Alignments with different last visible originals need separate searches."""
    groups = {}
    for shift in shifts:
        delta = spread if shift is None else shift
        last = next((i for i in reversed(range(len(leads))) if leads[i] > delta), None)
        if last is not None:
            groups.setdefault(last, []).append(shift)
    return groups


def pack_projection_gaps(gaps, spread, required, *, profiles=None, leads=None):
    """Use one integer clock alignment across the whole projected run."""
    require(0 <= spread <= 1000 and required > 0, "invalid projection capacity request")
    def pack(shift, permille=1000, *, pipeline=True, feedback=False, busy=True, cost=None, cadence=None):
        result = []
        # None expands every task by the full uncertainty. A specific
        # offset moves every task and the display deadline together.
        lo, hi = (-spread, spread) if shift is None else (shift, shift)
        for g in gaps:
            work = (g[cost] if cost else
                    max(1, ((g["done"]-g["start"])*permille+999)//1000))
            occupied = sorted(g["page"]+[(x+lo, y+hi) for x, y in g["tasks"]]) if busy else []
            shifted = dict(g, display=g["display"]+hi)
            for at in projection_slots(shifted, work, occupied, pipeline=pipeline, feedback=feedback):
                slot = dict(after=g["after"], at=at, work_us=work,
                            display_lead_us=g["release"]-shifted["display"]-(at-g["start"]))
                if cost == "reuse_us":
                    poses = g["poses"]
                    age = projection_pose_age(g, at)
                    if cadence and (not poses["fresh_eligible"] or
                                    (age[1] >= 49999 if cadence == "short" else age[0] > 50001)):
                        break
                    slot.update(poses=poses, district_age_us=age)
                result.append(slot)
        return result

    def best(shifts, permille=1000, **kw):
        return max(((delta, pack(delta, permille, **kw)) for delta in shifts), key=lambda row: len(row[1]))

    report = dict(compositor_only=pack(None, busy=False))
    for mode, shifts in (("guarded", [None]), ("best", range(-spread, spread+1))):
        if profiles is not None:
            profiles[mode] = {name: projection_profiles(pack, shifts, gaps[0]["after"], len(gaps), feedback)
                              for name, feedback in (("completed", False), ("presented", True))}
            if leads is not None:
                visible = []
                for last, group in projection_prefixes(leads, shifts, spread).items():
                    # Include the unchanged visit at full cost for every cutoff.
                    visible.append(dict(last=last, shift_us=group[0], slots=[], permille=1000))
                    plans = (profiles[mode]["presented"] if len(group) == len(shifts) else
                             projection_profiles(pack, group, gaps[0]["after"], len(gaps), True))
                    visible.extend(dict(plan, last=last) for plan in plans)
                if visible:
                    profiles[mode]["visible"] = visible
        shift, joint = best(shifts)
        # Shorten only the inserted page work. All recorded times and
        # the relative submission and display delays remain unchanged.
        lo, hi = 0, 1001
        while hi-lo > 1:
            mid = (lo+hi)//2
            if len(best(shifts, mid)[1]) >= required:
                lo = mid
            else:
                hi = mid
        delta, threshold = best(shifts, lo) if lo else (None, [])
        report[mode] = dict(page_only=best(shifts, pipeline=False)[1], joint=joint, shift_us=shift,
                            displayed_before_release=best(shifts, feedback=True)[1],
                            max_work_permille=lo or None, threshold_shift_us=delta, threshold_slots=threshold)
        for name, cost in (("renderer_only", "renderer_us"), ("known_target", "known_target_us")):
            if all(cost in g for g in gaps):
                delta, candidates = best(shifts, cost=cost)
                report[mode][name] = dict(shift_us=delta, slots=candidates)
        if all("poses" in g for g in gaps):
            for name, cadence in (("free_passers", None), ("possibly_short", "possible"), ("short", "short")):
                delta, candidates = best(shifts, cost="reuse_us", cadence=cadence)
                report[mode][name] = dict(shift_us=delta, slots=candidates)
            for slot in report[mode]["free_passers"]["slots"]:
                gap = next(g for g in gaps if g["after"] == slot["after"])
                slot["at_entry"] = projection_deadline(gap, shifts, spread)
                full = projection_deadline(gap, shifts, spread, reuse=False)
                full["saving_needed_us"] = max(0, gap["known_target_us"]-full["max_work_us"])
                slot["fresh_poses"] = full
    return report


def travel_limits(folder, assets):
    return visit(folder, operator_only=True, limit_assets=assets)


def travel_scores(result, window, samples, timing, clock, start, end, regional, recorded):
    """Hold each linked camera foot until the next recorded presentation."""
    links = timing["presented"]
    spread = timing["spread_us"]/1000
    bounds = [clock[0]-spread, clock[1]+spread]
    def stamp(i):
        require(links[i]["index"] == i and "display_us" in links[i], "unlinked travel draw")
        return (links[i]["display_us"]+timing["offset_us"])/1000

    first = next(i for i in reversed(range(len(links))) if "display_us" in links[i] and stamp(i)+bounds[1] < start)
    control = result["limits"][0]
    begin = control["draws"][0]["i"]
    require(window["join"] is not None and first < begin, "missing travel baseline")
    last = max(window["join"], window["last_open"])+1
    require(last < len(links), "missing post-return draw")
    # Keep the original recovery grid. Add a common interval including the
    # stop, since the reserve may only become visible after key release.
    recovery_last = next(i for i in range(first+1, len(links)) if stamp(i)+bounds[0] >= end)
    ids = range(first, max(last, recovery_last)+1)
    times = [stamp(i) for i in ids]
    require(all(a < b for a, b in zip(times, times[1:])), "unordered travel display")
    frames = [samples[i]["foot"] for i in ids]
    reference = score(times, frames, bounds, start, end, regional, informed=stamp(begin))
    result["before_projection"] = reference["before"]
    result["allowed_misses"] = reference["samples"]-math.ceil(.95*reference["samples"])
    require(all(reference[k] == recorded[k] for k in ("samples", "misses", "p95_m")), "changed recovery grid")
    stop = stamp(last)+bounds[0]
    require(stop > end, "missing stop window")
    vectors = {d["index"]: d["vectors"] for d in window["draws"]}
    def measure(feet):
        return dict(recovery=score(times, feet, bounds, start, end, regional),
                    through_stop=score(times, feet, bounds, start, stop, regional),
                    peak_m=max(horizontal(feet[i-1-first], feet[i-first]) for i in range(begin, last+1)))

    result["observed"] = measure(frames)
    result["last_display"] = last
    for row in result["limits"]:
        join = row["join"]
        if join is None:
            continue
        require([d["i"] for d in row["draws"]] == list(range(begin, join+1)) and join < last,
                "incomplete travel replay")
        feet = frames.copy()
        for d in row["draws"]:
            feet[d["i"]-first] = d["foot"]
        for i in ids:
            if i > join:
                feet[i-first] = samples[i].get("ordinary", samples[i]["foot"])
        row["camera"] = measure(feet)
        active = range(join+1, window["last_open"]+1)
        options = [vectors[i] for i in active]
        require(all(options) and math.prod(map(len, options)) <= 4096, "unsupported travel alternatives")
        # Independent tick choices give an envelope. Adjacent choices may
        # correspond to different possible first sample timestamps.
        trials = []
        for offsets in product(*options):
            shifted = feet.copy()
            for i, (dx, dz) in zip(active, offsets):
                x, y, z = feet[i-first]
                shifted[i-first] = [x-dx, y, z-dz]
            trials.append(measure(shifted))
        reserved = dict(alternatives=len(trials), peak_m=[fn(t["peak_m"] for t in trials) for fn in (min, max)])
        for name in ("recovery", "through_stop"):
            reserved[name] = {k: [fn(t[name][k][side] for t in trials)
                                  for side, fn in enumerate((min, max))] for k in ("misses", "p95_m")}
        row["reserved"] = reserved
    return result


def presentation_control(first, last, join, windows, timing):
    """Measure all open images from the start of the recorded projection."""
    links = timing["presented"]
    require(0 <= first <= last < len(links), "invalid four-step interval")
    missing, swaps = [], []
    for i in range(first, last+1):
        link = links[i]
        require(link["index"] == i and "display_us" in link, "unlinked four-step image")
        duration = link.get("pipeline", {}).get("swap_us")
        if duration is None:
            missing.append(i)
        else:
            require(math.isfinite(duration) and duration >= 0, "invalid four-step swap")
            swaps.append(duration/1000)
    ordered = sorted(swaps)
    def rank(q):
        return ordered[math.ceil(q*len(ordered))-1] if ordered and not missing else None
    expected = list(range(join+1, last+1)) if join is not None else []
    require([d["index"] for d in windows] == expected, "incomplete four-step reserve")
    definite = [d for d in windows if d["definite"]]
    return dict(first=first, last_open=last, join=join, images=last-first+1,
                swaps_ms=dict(count=len(swaps), missing=missing, p50=rank(.5), p95=rank(.95), maximum=rank(1)),
                open_after_join=len(windows), definite_shifts=len(definite),
                first_definite=definite[0] if definite else None,
                visible_before_release=[sum(d["visible_before_release"][k] for d in windows) for k in (0, 1)])


def swap_sensitivity(stages, anchor, relative):
    """Shorten swaps only. Keep the recorded receipt, residual wait and compositor draw."""
    # A row gives the feedback timestamp for its predecessor, then the
    # actual receipt, residual wait, draw duration, swap and display time.
    def finish(start, cap):
        end = stages[start][0]
        for previous, ready, wait, draw, swap, display in stages[start:]:
            spacing = min(16667, display-previous)
            end = max(end+spacing, max(ready, end)+wait+draw+min(cap, swap))
        return end

    count = len(stages)
    recorded = stages[-1][-1]
    require(stages[0][0] == anchor and finish(0, math.inf) == recorded, "changed swap control")
    cases = []
    for cap in (0, 16667, 33333):
        all_end = finish(0, cap)
        last_end = finish(count-1, cap)
        require(all_end <= last_end <= recorded, "nonmonotone swap replay")
        # Holding a longer recorded prefix cannot improve the final display.
        # Find the longest prefix with the same result as the full replay.
        lo, hi = 0, count
        while hi-lo > 1:
            mid = (lo+hi)//2
            if finish(mid, cap) == all_end:
                lo = mid
            else:
                hi = mid
        cases.append(dict(cap_us=cap, final_only_ms=relative(last_end), chain_ms=relative(all_end),
                          final_gain_us=recorded-last_end, predecessor_gain_us=last_end-all_end,
                          suffix_images=0 if recorded == all_end else count-lo))
    return cases


def reserve_chain(indices, timing, frames, up, *, swaps=False):
    """Advance submissions from the preceding idle boundary without dropping images."""
    if not indices:
        return dict(count=0, candidates=[])
    links = timing["presented"]
    first, last = min(indices), max(indices)
    while first and links[first-1]["display_us"] > links[first]["mark_us"]:
        first -= 1
    offset, spread = timing["offset_us"], timing["spread_us"]
    low = -spread
    anchor = links[first-1]["display_us"] if first else 0
    ends = dict(recorded=anchor, early=anchor, immediate_draw=anchor)
    rows, stages = [], []
    for i in range(first, last+1):
        link = links[i]
        p = link.get("pipeline")
        if not p or link["index"] != i:
            return dict(excluded="missing chain pipeline", index=i)
        mark, display = link["mark_us"], link["display_us"]
        low = max(low, frames[i][2]*1000-offset-mark)
        submit, receive = p["submit_us"], p["receive_us"]
        wait, draw, swap = p["wait_draw_us"], p["draw_us"], p["swap_us"]
        if (low > spread or min(receive, wait, draw, swap, submit-mark) < 0
                or submit-mark != p["to_submit_us"]
                or (i > first and (mark < links[i-1]["mark_us"]
                                    or submit < links[i-1]["pipeline"]["submit_us"]))):
            return dict(excluded="invalid chain timing", index=i)
        # Keep the wait left after receipt and the previous presentation.
        slack = submit+receive+wait-max(submit+receive, ends["recorded"])
        if slack < 0:
            return dict(excluded="overlapping compositor work", index=i)
        if swaps:
            stages.append((ends["recorded"], submit+receive, slack, draw, swap, display))
        for mode, previous in ends.items():
            ready = (submit if mode == "recorded" else mark)+receive
            delay = 0 if mode == "immediate_draw" else slack
            ends[mode] = max(ready, previous)+delay+draw+swap
        if ends["recorded"] != display:
            return dict(excluded="chain display mismatch", index=i)
        if i in indices:
            rows.append((i, ends.copy()))
    def relative(stamp):
        return [(stamp+offset+delta)/1000-up for delta in (low, spread)]
    return dict(first=first, count=last-first+1, candidates=[
        dict(index=i, release_ms={mode: relative(end) for mode, end in times.items()},
             **(dict(swaps=swap_sensitivity(stages[:i-first+1], anchor, relative),
                     recent_service=[dict(index=j, draw_us=stages[j-first][3], swap_us=stages[j-first][4])
                                     for j in range(max(first, i-3), i+1)]) if swaps else {}))
        for i, times in rows])


def reserve_pipeline(i, timing, frames, up):
    """Count prior linked images and intersect their swap intervals with each phase."""
    links = timing["presented"]
    link = links[i]
    offset, spread = timing["offset_us"], timing["spread_us"]
    require(i > 0 and link["index"] == i and spread >= 0 and "pipeline" in link
            and "display_us" in link and "mark_us" in link, "missing reserve pipeline")
    pipe, mark = link["pipeline"], link["mark_us"]
    done = frames[i][2]*1000-offset
    earliest, latest = done-spread, min(mark, done+spread)
    require(earliest <= latest and mark+pipe["to_submit_us"] == pipe["submit_us"],
            "invalid reserve submission")
    # Earlier feedback on the same Chromium clock needs no page offset.
    pending = []
    end = link["display_us"]
    for j in range(i-1, -1, -1):
        previous = links[j]
        require(previous["index"] == j and "display_us" in previous and previous["display_us"] < end,
                "incomplete reserve backlog")
        end = previous["display_us"]
        if end <= earliest:
            break
        pending.append(previous)
    if any("pipeline" not in p for p in pending):
        return dict(index=i, excluded="missing prior pipeline")
    intervals = []
    for previous in pending:
        duration = previous["pipeline"]["swap_us"]
        require(duration >= 0, "negative prior swap")
        intervals.append((previous["display_us"]-duration, previous["display_us"]))
    swaps = []
    for left, right in sorted(intervals):
        if swaps and left <= swaps[-1][1]:
            swaps[-1] = swaps[-1][0], max(swaps[-1][1], right)
        else:
            swaps.append((left, right))
    def count(at):
        return sum(p["display_us"] > at for p in pending)
    cursor = mark
    phases = {}
    for key in ("to_submit", "receive", "wait_draw", "draw", "swap"):
        duration = pipe[key+"_us"]
        require(duration >= 0, "negative reserve stage")
        stop = cursor+duration
        overlap = sum(max(0, min(stop, b)-max(cursor, a)) for a, b in swaps)
        phases[key] = dict(duration_ms=duration/1000, prior_swap_ms=overlap/1000,
                           pending_after=count(stop))
        cursor = stop
    require(cursor == link["display_us"], "incomplete reserve pipeline")
    swap = cursor-pipe["swap_us"]
    # Keep earlier images fixed. Even a free submission and compositor
    # cannot display this image first while maintaining presentation order.
    previous = links[i-1]["display_us"]
    prior_ms = [(previous+offset+delta)/1000-up for delta in (-spread, spread)]
    order_floor = [max(frames[i][2]-up, t) for t in prior_ms]
    # A separate diagnostic keeps the measured swap length and serializes
    # swaps. Only apply it if the actual swap followed the prior display.
    serial_floor = [t+pipe["swap_us"]/1000 for t in order_floor] if swap >= previous else None
    return dict(index=i, pending_at_completion=[count(latest), count(earliest)],
                pending_at_mark=count(mark), pending_at_submit=count(pipe["submit_us"]),
                mark_to_swap_ms=(swap-mark)/1000, completion_to_swap_ms=[(swap-t)/1000 for t in (latest, earliest)],
                last_prior_to_swap_ms=(swap-previous)/1000, phases=phases,
                prior_display_ms=prior_ms, ordered_floor_ms=order_floor, serial_swap_floor_ms=serial_floor)


def reserve_window(window, join, timing, up, frames):
    """Distinguish a free open callback from a visible, nonzero reserve before release."""
    result = []
    if join is None:
        return result
    spread = timing["spread_us"]/1000
    for d in window["draws"]:
        i = d["index"]
        if not join < i <= window["last_open"]:
            continue
        link = timing["presented"][i]
        require(link["index"] == i and "display_us" in link, "unlinked reserve presentation")
        shown = (link["display_us"]+timing["offset_us"])/1000-up
        low, high = d["offset_range_m"]
        done = frames[i][2]-up
        require(0 <= low <= high and d["from_up_ms"] <= done <= shown+spread, "invalid reserve window")
        swap = None
        if "pipeline" in link:
            duration = link["pipeline"]["swap_us"]/1000
            require(duration >= 0 and shown-duration+spread >= done, "invalid reserve swap")
            swap = [max(done, shown-duration-spread), shown-duration+spread]
        result.append(dict(index=i, entry_ms=d["from_up_ms"], completion_ms=done,
                           swap_ms=swap, display_ms=[max(done, shown-spread), shown+spread],
                           shift_m=[low, high], possible=high > .0001, definite=low > .0001,
                           visible_before_release=[low > .0001 and shown+spread < 0,
                                                   high > .0001 and max(done, shown-spread) < 0]))
    return result


def limit_windows(window, limits):
    """Only draws strictly after the camera join can use an open-panel reserve."""
    require([r["limit"] for r in limits] == list(range(4, 17)) and limits[0]["join"] == window["join"],
            "missing travel control or changed join")
    last = window["last_open"]
    results = []
    for row in limits:
        join = row["join"]
        eligible = [d for d in window["draws"] if join is not None and join < d["index"] <= last]
        if eligible:
            require([d["index"] for d in eligible] == list(range(join+1, last+1)), "missing travel window draw")
        else:
            require(join is None or join >= last, "missing travel window")
        results.append(dict(row, first_open_after_join=eligible[0]["index"] if eligible else None,
                            offset_ranges_m=[d["offset_range_m"] for d in eligible],
                            first_shift_upper_m=eligible[0]["shift_upper_m"] if eligible else None,
                            max_shift_upper_m=max((d["shift_upper_m"] for d in eligible), default=None)))
    return dict(last_open=last, limits=results)


def ordinary_sources(trace, index, events):
    """Account for the ordinary prediction between two actual display calls."""
    left, right = trace["walkDisplays"][index-1:index+1]
    begin, end = left["ordinal"], right["ordinal"]
    if begin not in events:
        return dict(excluded="missing prior prediction")
    prior = events[begin]
    frame, following = trace["walkFrames"][index-1:index+1]
    scope = ("realm", "actor", "session", "generation")
    def same(row):
        return all(row[k] == prior[k] for k in scope)
    def delta(a, b):
        require(len(a) == len(b) == 3, "invalid target vector")
        return [x-y for x, y in zip(a, b)]
    base = prior["after"]
    offset = delta(left["ordinary"], base)
    applied = int(prior["window"]["applied"])
    head = applied+prior["window"]["pending"]
    steps, acks, ignored = [], [], []
    cursor = frame[2]
    require(prior["doneUnixMs"] <= frame[1] and begin <= end, "invalid prior prediction")
    for ordinal in range(begin+1, end+1):
        e = events.get(ordinal)
        require(e and same(e) and e["ownerEpoch"] == prior["ownerEpoch"]
                and cursor <= e["atUnixMs"] <= e["doneUnixMs"] <= following[1]
                and e["before"] == base, "discontinuous target prediction")
        cursor = e["doneUnixMs"]
        if "accepted" in e:
            require(int(e["headSeq"]) == head and int(e["previousApplied"]) == applied,
                    "changed target acknowledgement cursor")
            if e["accepted"]:
                applied = int(e["seq"])
                require(int(e["previousApplied"]) <= applied <= head and e["replayCount"] == head-applied,
                        "invalid target replay count")
                acks.append(e)
            else:
                require(e["before"] == e["after"] and not e["replayCount"], "moving ignored acknowledgement")
                ignored.append(e["seq"])
        else:
            head += 1
            require(int(e["seq"]) == head, "missing numbered target step")
            steps.append(e)
        require(int(e["window"]["applied"]) == applied and e["window"]["pending"] == head-applied,
                "changed target prediction window")
        base = e["after"]

    batches = []
    for call in trace["sendCalls"]:
        timer = call.get("timer")
        if not timer or not same(call) or not frame[2] <= call["atUnixMs"] <= following[1]:
            continue
        batch = [e for e in steps if timer["atUnixMs"] <= e["atUnixMs"] and e["doneUnixMs"] <= call["atUnixMs"]]
        if batch:
            require(frame[2] <= timer["atUnixMs"] <= call["atUnixMs"] <= call["doneUnixMs"] <= following[1]
                    and int(call["applied"])+call["pending"] == int(batch[-1]["seq"])
                    and all(e["window"]["applied"] == call["applied"] for e in batch),
                    "unmatched target timer cursor")
            batches.append(dict(source=timer["source"], seq=[e["seq"] for e in batch],
                                at_ms=timer["atUnixMs"]-frame[2], done_ms=call["doneUnixMs"]-frame[2]))
    require([seq for batch in batches for seq in batch["seq"]] == [e["seq"] for e in steps]
            and all(a["done_ms"] <= b["at_ms"] for a, b in zip(batches, batches[1:])),
            "ambiguous target timer batches")

    # Reconciliation moves the base but subtracts the same displacement
    # from the offset. Only the released part affects this display.
    seconds = right["seconds"]
    require(math.isfinite(seconds) and seconds >= 0, "invalid target display interval")
    release = 1-math.exp(-12*seconds)
    def movement(rows):
        return [math.fsum(e["after"][j]-e["before"][j] for e in rows) for j in range(3)]
    ack = movement(acks)
    parts = dict(steps=movement(steps), reconciliation=[release*x for x in ack],
                 prior_offset=[-release*x for x in offset])
    target = delta(right["ordinary"], left["ordinary"])
    error = math.dist(target, [math.fsum(v[j] for v in parts.values()) for j in range(3)])
    if not error <= 1e-8:
        return dict(excluded="ordinary display mismatch", error_m=error)
    # Signed projections add to the horizontal jump even on a turn.
    length = math.hypot(target[0], target[2])
    along = {k: (v[0]*target[0]+v[2]*target[2])/length for k, v in parts.items()} if length else None
    return dict(batches=batches, steps=len(steps), acknowledgements=[e["seq"] for e in acks],
                ignored=ignored, replayed=sum(e["replayCount"] for e in acks),
                display_seconds=seconds, release=release, raw_correction_m=ack,
                vectors_m=parts, along_m=along, error_m=error)


def return_batch_slots(trace, timing, index, batches):
    """Can the measured page callback fit between any two step batches?"""
    pid, tid = map(int, timing["main"].split(":"))
    page = [e for e in trace["timeline"]["events"]
            if (e["pid"], e["tid"]) == (pid, tid) and e["ph"] == "X"]
    mark = timing["presented"][index]["mark_us"]
    fires = [e for e in page if e["name"] == "FireAnimationFrame" and e["ts"] <= mark <= e["ts"]+e["dur"]]
    tasks = [(e["ts"]+timing["offset_us"], e["ts"]+e["dur"]+timing["offset_us"])
             for e in page if e["name"] == "RunTask"]
    if len(fires) != 1 or not tasks:
        return dict(excluded="missing target callback or tasks")
    duration = fires[0]["dur"]
    renderer = trace["walkDisplays"][index].get("renderer")
    render_ms = None
    if renderer:
        frame = trace["walkFrames"][index]
        require(frame[1] <= renderer["start"] <= renderer["end"] <= frame[2], "invalid target renderer span")
        render_ms = renderer["end"]-renderer["start"]
    anchor = trace["walkFrames"][index-1][2]
    rows = []
    for left, right in zip(batches, batches[1:]):
        start = math.ceil((anchor+left["done_ms"])*1000)
        end = math.floor((anchor+right["at_ms"])*1000)
        require(left["at_ms"] <= left["done_ms"] <= right["at_ms"] <= right["done_ms"],
                "overlapping target timer batches")
        gaps = path_task_slots(start, max(start, end), tasks, [], timing["spread_us"], duration)
        best = gaps["best_contiguous"]
        rows.append(dict(after=left["seq"][-1], before=right["seq"][0], elapsed_ms=max(0, end-start)/1000,
                         longest_ms=gaps["conservative"]["longest_ms"], best_ms=best["longest_ms"],
                         fits=best["fits"]))
    return dict(callback_ms=duration/1000, renderer_ms=render_ms, slots=rows)


def resumed_pipeline(trace, timing, step, reserve):
    """Distinguish the first draw with the new input from the first marked reserve."""
    samples, frames, links = trace["walkDisplays"], trace["walkFrames"], timing["presented"]
    order, first = step["window"]["ordinal"], step["doneUnixMs"]
    if "ordinal" not in samples[reserve]:
        return dict(excluded="missing draw ordinals")
    i = reserve
    while i and samples[i-1]["ordinal"] >= order:
        i -= 1
    require(i > 0 and order <= samples[i]["ordinal"] and first <= frames[i][1]
            and all(samples[j-1]["ordinal"] <= samples[j]["ordinal"] for j in range(i, reserve+1)),
            "unmatched resumed input")
    offset, spread = timing["offset_us"], timing["spread_us"]
    indices = sorted({i, reserve})
    if any("pipeline" not in links[j] for j in range(i, reserve+1)):
        return dict(excluded="missing resumed pipeline")

    def relative(stamp):
        return [(stamp+offset+d)/1000-first for d in (-spread, spread)]

    transition = []
    events = None
    if "steps" in trace and "acks" in trace and any(c.get("timer") for c in trace.get("sendCalls", [])):
        ordered = trace["steps"]+trace["acks"]
        events = {e["window"]["ordinal"]: e for e in ordered}
        require(len(events) == len(ordered), "duplicate target event ordinal")
    for j in range(i, reserve+1):
        previous, link = links[j-1], links[j]
        if ("display_us" not in previous or "display_us" not in link or link["index"] != j
                or link["display_us"] <= previous["display_us"]):
            return dict(excluded="unlinked resumed transition", index=j)
        sample = samples[j]
        item = dict(index=j, phase=sample.get("phase"), reserve=j == reserve,
                    display_ms=relative(link["display_us"]),
                    interval_ms=(link["display_us"]-previous["display_us"])/1000)
        if "foot" in sample and "foot" in samples[j-1]:
            points = [samples[j-1]["foot"], sample["foot"]]
            if "ordinary" in sample:
                points.append(sample["ordinary"])
            require(all(len(p) == 3 and all(map(math.isfinite, p)) for p in points),
                    "invalid resumed transition foot")
            item["movement_m"] = horizontal(*points[:2])
            if len(points) == 3:
                item["ordinary_gap_m"] = horizontal(*points[1:])
                # Hold the last displayed foot fixed as the prediction moves,
                # then measure how much the new foot closes on that target.
                if sample.get("phase") in ("returning", "joined") and "ordinary" in samples[j-1]:
                    old = samples[j-1]["ordinary"]
                    require(len(old) == 3 and all(map(math.isfinite, old)), "invalid previous ordinary foot")
                    before = horizontal(points[0], points[2])
                    prior_gap = horizontal(points[0], old)
                    closed = before-item["ordinary_gap_m"]
                    cap = sample.get("cap_m")
                    if cap is not None:
                        require(0 <= cap <= 5*1.4/60+.0001 and item["movement_m"] <= cap+.0001,
                                "invalid resumed travel cap")
                    item["return_gap"] = dict(previous_m=prior_gap, target_travel_m=horizontal(old, points[2]),
                                              target_effect_m=before-prior_gap, before_m=before,
                                              closed_m=closed, cap_m=cap)
                    if events is not None:
                        sources = item["target_sources"] = ordinary_sources(trace, j, events)
                        if sources.get("steps", 0) > 4 and "timeline" in trace:
                            sources["between_batches"] = return_batch_slots(trace, timing, j, sources["batches"])
        transition.append(item)
    delays = submission_delays(trace, timing, indices) if "timeline" in trace else None
    rows = []
    for j in indices:
        link = links[j]
        pipe = link["pipeline"]
        draw, done = frames[j][1:3]
        require(first <= draw <= done, "unordered resumed draw")
        stages = reserve_pipeline(j, timing, frames, first)
        if "excluded" in stages:
            return stages
        submit = pipe["submit_us"]
        received = submit+pipe["receive_us"]
        prior = []
        for k in range(j-1, j-1-stages["pending_at_submit"], -1):
            predecessor = links[k]
            if predecessor["pipeline"]["submit_us"] > submit:
                return dict(excluded="reversed resumed submissions", index=j)
            queued = dict(index=k, display_ms=relative(predecessor["display_us"]))
            if k and all("foot" in samples[n] for n in (k-1, k, k+1)):
                before, current, after = (samples[n]["foot"] for n in (k-1, k, k+1))
                require(all(len(p) == 3 and all(map(math.isfinite, p)) for p in (before, current, after)),
                        "invalid queued foot")
                # Omit only this image. A short chord alone cannot certify clearance.
                queued.update(phase=samples[k].get("phase"), movement_m=horizontal(before, current),
                              next_m=horizontal(current, after), skipped_m=horizontal(before, after))
            prior.append(queued)
        previous = links[j-1]["display_us"]
        wait = pipe["wait_draw_us"]
        overlap = min(wait, max(0, previous-received))
        # Leave earlier displays, receipt cost, residual wait and service fixed.
        # An earlier submission only helps until its receipt reaches the prior display.
        service = pipe["draw_us"]+pipe["swap_us"]
        residual = wait-overlap
        submit_gain = min(pipe["to_submit_us"], max(0, received-previous))
        sensitivity = dict(immediate_submit_gain_ms=submit_gain/1000,
                           without_prior_wait_ms=relative(received+residual+service))
        if delays and "excluded" not in delays:
            callback = delays["callback"][j]
            sensitivity.update(mark_to_callback_end_ms=callback/1000,
                               callback_end_to_submit_ms=(pipe["to_submit_us"]-callback)/1000)
        rows.append(dict(index=j, ordinal=samples[j]["ordinal"], phase=samples[j].get("phase"),
                         draw_ms=draw-first, draw_to_completion_ms=done-draw,
                         completion_ms=done-first, sensitivity=sensitivity,
                         mark_ms=relative(link["mark_us"]), submit_ms=relative(submit),
                         display_ms=relative(link["display_us"]), pending=prior[::-1],
                         wait_before_previous_display_ms=overlap/1000,
                         wait_after_previous_display_ms=(wait-overlap)/1000, pipeline=stages))
    return dict(step=step["seq"], ordinal=order, first_input_draw=i, first_reserve_draw=reserve,
                draws=rows, transition=transition, chain=reserve_chain(indices, timing, frames, first, swaps=True))


def returning_queue(trace, timing, first, reserve, up):
    """Shorten only unfinished predecessor swaps at the first return mark."""
    links, samples = timing["presented"], trace["walkDisplays"]
    require(0 < first < reserve < len(links) and len(links) == len(samples), "invalid return queue indices")
    joins = [i for i in range(first, reserve) if samples[i].get("phase") == "joined"]
    if len(joins) != 1:
        return dict(excluded="missing queue join")
    join, = joins
    mark = links[first]["mark_us"]
    start = first
    while start and links[start-1].get("display_us", -1) > mark:
        start -= 1
    if not start or "display_us" not in links[start-1]:
        return dict(excluded="missing queue anchor")
    if start == first:
        return dict(excluded="empty return queue")
    anchor = links[start-1]["display_us"]
    previous, stages, pending = anchor, [], []
    for i in range(start, reserve+1):
        link, sample = links[i], samples[i]
        p = link.get("pipeline")
        if not p or link["index"] != i or "display_us" not in link:
            return dict(excluded="unlinked queue image", index=i)
        end = link["display_us"]
        ready = p["submit_us"]+p["receive_us"]
        draw, swap = p["draw_us"], p["swap_us"]
        swap_start = ready+p["wait_draw_us"]+draw
        residual = swap_start-draw-max(ready, previous)
        require(end > previous and swap_start+swap == end and
                link["mark_us"]+p["to_submit_us"] == p["submit_us"] and
                min(p["to_submit_us"], p["receive_us"], p["wait_draw_us"], draw, swap) >= 0,
                "invalid return queue pipeline")
        if residual < 0:
            return dict(excluded="overlapping queue service", index=i)
        if i > start and (p["submit_us"] < links[i-1]["pipeline"]["submit_us"]
                          or link["mark_us"] < links[i-1]["mark_us"]):
            return dict(excluded="reversed queue submissions", index=i)
        if i < reserve:
            if sample.get("phase") not in ("projected", "returning", "joined"):
                return dict(excluded="untracked queue movement", index=i)
            cap = sample.get("cap_m")
            travel = horizontal(samples[i-1]["foot"], sample["foot"])
            if cap is None or cap > 4*1.4/60+.0001:
                return dict(excluded="not a four-step return", index=i)
            require(0 <= cap and travel <= cap+.0001,
                    "invalid return queue travel")
        # No savings before the decision. An active swap keeps its elapsed
        # service. All later images still pay the measured receipt and draw.
        spent = max(0, mark-swap_start)
        require(spent <= swap, "completed swap in return queue")
        if i < first:
            pending.append(dict(index=i, elapsed_us=spent, remaining_us=swap-spent,
                                movement_m=travel,
                                skipped_m=horizontal(samples[i-1]["foot"], samples[i+1]["foot"])))
        stages.append((i, ready, residual, draw, spent, swap-spent, min(16667, end-previous), end))
        previous = end

    # Even perfect presentation cannot expose a target that the camera
    # cannot reach. Credit the full travel tolerance on every draw and
    # ignore obstacles, turns and the recorded sweep direction.
    origin = samples[first-1]["foot"]
    reach, allowance = [], 0
    for i in range(first, join+1):
        sample = samples[i]
        target = sample["ordinary"]
        require(all(math.isfinite(x) for x in target), "invalid return queue target")
        allowance += sample["cap_m"]+.0001
        distance = horizontal(origin, target)
        shortfall = max(0, distance-allowance)
        reach.append(dict(index=i, callback_from_key_up_ms=trace["walkFrames"][i][0]-up,
                          target_m=distance, allowance_m=allowance, minimum_gap_m=shortfall,
                          extra_draws=math.ceil(shortfall/(4*1.4/60+.0001))))
    require(reach[-1]["minimum_gap_m"] == 0, "joined outside return queue allowance")

    def replay(cap, select):
        prior, gains, images = anchor, [], []
        for i, ready, wait, draw, spent, remaining, spacing, recorded in stages:
            group = "active" if spent else "waiting"
            cut = i < first and select in ("all", group)
            duration = spent+(min(remaining, cap) if cut else remaining)
            end = max(prior+spacing, max(prior, ready)+wait+draw+duration)
            require(mark <= end <= recorded and (cap is not None or end == recorded),
                    "changed return queue control")
            if i >= first:
                gains.append(recorded-end)
                images.append(end)
            prior = end
        offset, spread = timing["offset_us"], timing["spread_us"]
        cutoff = round(up*1000)
        joined = images[join-first]+offset-cutoff
        return dict(gain_us=gains, join_from_key_up_ms=[(joined+d)/1000 for d in (-spread, spread)],
                    before_key_up=[sum(end+offset+shift < cutoff for end in images[:-1])
                                   for shift in (spread, -spread)])

    recorded = replay(None, "none")
    fastest = replay(0, "all")
    def extra_image(k):
        # Largest common remaining swap cap that admits another image
        # on the same side of the alignment interval as the control.
        baseline = recorded["before_key_up"][k]
        if fastest["before_key_up"][k] <= baseline:
            return None
        lo, hi = 0, max(p["remaining_us"] for p in pending)
        while hi-lo > 1:
            mid = (lo+hi)//2
            if replay(mid, "all")["before_key_up"][k] > baseline:
                lo = mid
            else:
                hi = mid
        return lo
    return dict(first=first, join=join, reserve=reserve, pending=pending, reach=reach,
                recorded=recorded, active_only=replay(0, "active"),
                waiting_only=replay(0, "waiting"), remaining_zero=fastest,
                remaining_60hz=replay(16667, "all"), remaining_30hz=replay(33333, "all"),
                extra_image_cap_us=[extra_image(k) for k in (0, 1)])


def live_restart(trace, timing, head, up):
    """Measure live post-drain draws, including the stop beyond the key-held score."""
    samples = trace["walkDisplays"]
    frames = trace["walkFrames"]
    marked = [i for i, sample in enumerate(samples) if sample.get("restart")]
    require(marked and marked == list(range(marked[0], marked[-1]+1)), "incomplete live restart")
    joins = [i for i, sample in enumerate(samples) if sample.get("phase") == "joined"]
    require(len(joins) == 1 and joins[0] < marked[0], "restart before camera return")
    release = next(a for a in trace["acks"] if a["accepted"] and a["seq"] == head and not a["window"]["pending"])
    fresh = [s for s in trace["steps"] if s["window"]["ordinal"] > release["window"]["ordinal"]]
    require(fresh and fresh[0]["forward"] == 1 and int(fresh[0]["seq"]) == int(head)+1,
            "wrong first restart step")
    neutral = next((s for s in fresh if not s["forward"] and not s["right"]), None)
    require(neutral and neutral["atUnixMs"] >= up, "missing restart stop")
    stamps, gaps = [], []
    for i in marked:
        sample = samples[i]
        link, mark = timing["presented"][i], sample["restart"]
        require(link["index"] == i and "display_us" in link and mark["base"] == head
                and sample["buffer"]["enabled"], "unlinked restart display")
        stamps.append((link["display_us"]+timing["offset_us"])/1000)
        gaps.append(horizontal(sample["foot"], sample["ordinary"]))
        require(mark["caught"] == (i == marked[-1]) and (not mark["caught"] or mark["stopped"] and gaps[-1] < .0001),
                "incomplete restart catch-up")
    require(all(b > a for a, b in zip(stamps, stamps[1:])) and frames[marked[-1]][0] >= up,
            "unordered restart display")
    # Count actual linked restart images, including ones whose reserve
    # displacement is zero. A presentation exactly at key-up is too late.
    spread = timing["spread_us"]
    cutoff = round(up*1000)
    def count_before_release(indices):
        visible = [0, 0]
        for i in indices:
            shown = timing["presented"][i]["display_us"]+timing["offset_us"]
            earliest = max(round(frames[i][2]*1000), shown-spread)
            require(earliest <= shown+spread, "restart presentation before completion")
            visible[0] += shown+spread < cutoff
            visible[1] += earliest < cutoff
        return visible

    pipeline = resumed_pipeline(trace, timing, fresh[0], marked[0])
    if "transition" in pipeline:
        first_input = pipeline.get("first_input_draw")
        if first_input is not None and samples[first_input].get("phase") == "returning":
            pipeline["return_queue"] = returning_queue(trace, timing, first_input, marked[0], up)
        pipeline["before_key_up"] = {
            phase: count_before_release(d["index"] for d in pipeline["transition"] if d["phase"] == phase)
            for phase in ("returning", "joined")}
    first = fresh[0]["doneUnixMs"]
    first_distance = horizontal(samples[joins[0]]["foot"], samples[marked[0]]["foot"])
    require(first_distance > 0 and frames[marked[0]][1] >= first, "first restart step not shown")
    return dict(resumed_pipeline=pipeline,
                first_step_from_empty_ms=first-release["doneUnixMs"],
                first_distance_m=first_distance,
                first_draw_from_step_ms=frames[marked[0]][1]-first,
                first_display_from_step_ms=stamps[0]-first,
                first_batch=samples[marked[0]]["restart"]["moving"], first_gap_m=gaps[0],
                displays=len(marked), displays_before_key_up=count_before_release(marked),
                max_gap_m=max(gaps), neutral_from_key_up_ms=neutral["doneUnixMs"]-up,
                caught_draw_from_key_up_ms=frames[marked[-1]][1]-up,
                caught_display_from_key_up_ms=stamps[-1]-up, spread_ms=timing["spread_us"]/1000)


def page_wait(page, start, end):
    """Report only the intersection of observed page activity with callback wait."""
    if page is None:
        return None
    require(end >= start, "backwards callback clock")
    totals = {}
    for kind in ("longtask", "long-animation-frame"):
        ranges = []
        for row in page["rows"]:
            if row["type"] != kind:
                continue
            left, right = row["start"], row["end"]
            require(left <= right, "invalid page interval")
            if kind == "long-animation-frame":
                if row["render"] is None:
                    continue
                right = min(right, row["render"])
            if max(start, left) < min(end, right):
                ranges.append((max(start, left), min(end, right)))
        elapsed, cursor = 0, start
        for left, right in sorted(ranges):
            elapsed += max(0, right-max(left, cursor))
            cursor = max(cursor, right)
        totals["long_task_ms" if kind == "longtask" else "before_render_ms"] = elapsed
    return totals


def visible_intervals(times, indices, bounds, restart):
    """Keep entire presentation gaps that intersect the regional restart window."""
    end = restart+800
    lo, hi = bounds
    require(len(times) == len(indices) and len(times) > 1 and lo <= hi and
            times[0]+hi <= restart and times[-1]+lo >= end and
            all(a < b for a, b in zip(times, times[1:])) and
            all(a+1 == b for a, b in zip(indices, indices[1:])), "incomplete restart presentations")
    # Membership changes only when a display crosses a window edge.
    edges = sorted({lo, hi} | {edge-t for t in times for edge in (restart, end) if lo < edge-t < hi})
    offsets = edges + [(a+b)/2 for a, b in zip(edges, edges[1:])]
    # Compare offsets to differences to preserve equality at large epoch stamps.
    ranges = {(sum(restart-t >= c for t in times)-1, sum(end-t > c for t in times)) for c in offsets}
    gaps = [round(b-a, 3) for a, b in zip(times, times[1:])]
    windows = []
    for first, last in sorted(ranges):
        selected = gaps[first:last]
        require(0 <= first < last < len(times), "empty presentation window")
        windows.append(dict(first=indices[first], last=indices[last-1], intervals=len(selected),
                            over_33_3=sum(g > 33.3 for g in selected), **POSE["stats"](selected)))
    return windows


def preview_restart(trace, timing, clock, restart, receipt, regional, end):
    """Align skipped callbacks and the actual held images independently to regional motion."""
    held = [h for h in trace.get("heldFrames", []) if h["open"]]
    links = timing["presented"]
    spread = timing["spread_us"]/1000
    bounds = [clock[0]-spread, clock[1]+spread]
    times = [h["at"] for h in held]
    stamps = [r[0] for r in regional]
    require(stamps and stamps == sorted(stamps) and stamps[0] <= restart < end
            and clock[0] <= clock[1] and spread >= 0, "missing restart grid")
    require(all(a < b for a, b in zip(times, times[1:])) and all(t <= receipt for t in times),
            "unordered preview callbacks")
    def relative(at, uncertainty=clock):
        return [at-restart+c for c in uncertainty]

    images = []
    for i in sorted({h["index"] for h in held}):
        require(0 < i < len(links) and all(links[k]["index"] == k and "display_us" in links[k]
                for k in (i-1, i)), "missing linked preview")
        left, right = [(links[k]["display_us"]+timing["offset_us"])/1000 for k in (i-1, i)]
        require(left < right, "unordered preview presentations")
        foot = trace["walkDisplays"][i-1]["foot"]
        samples, misses = [0, 0], [0, 0]
        for tick in range(48):
            at = restart+tick*1000/60
            if at >= end:
                break
            # At either display boundary the previous image can still be visible.
            certain = left+bounds[1] < at < right+bounds[0]
            possible = left+bounds[0] <= at <= right+bounds[1]
            error = horizontal(foot, regional[bisect_right(stamps, at)-1][1])
            for j, active in enumerate((certain, possible)):
                samples[j] += int(active)
                misses[j] += int(active and error > .10)
        # Compare with the first real regional step outside the preview's
        # tolerance, including steps between adjacent scoring samples.
        deadline = next((t for t, position in regional if restart <= t < end
                         and horizontal(foot, position) > .10), None)
        images.append(dict(index=i-1, start_from_restart_ms=relative(left, bounds),
                           first_outside_ms=None if deadline is None else deadline-restart,
                           evidence_budget_ms=None if deadline is None else
                           [deadline-receipt-c for c in reversed(clock)],
                           replacement_late_ms=None if deadline is None else
                           [right-deadline+c for c in bounds],
                           end_from_restart_ms=relative(right, bounds), interval_ms=right-left,
                           samples=samples, misses=misses))
    return dict(callbacks=len(times), callback_from_restart_ms=[relative(t) for t in times],
                after_restart=[sum(t+c > restart for t in times) for c in clock],
                evidence_from_restart_ms=relative(receipt),
                last_hold_to_evidence_ms=receipt-times[-1] if times else None, images=images)


def draw_thread_bounds(frame, callback, timing):
    """Bound elapsed draw time outside main-thread execution using the enclosing callback."""
    start, end = [round(t*1000) for t in frame[1:3]]
    origin = callback["ts"] + timing["offset_us"]
    spread = timing["spread_us"]
    wall, cpu = callback["dur"], callback["tdur"]
    require(start <= end and spread >= 0 and 0 <= cpu <= wall+2, "invalid draw clock")
    # At either alignment extreme only the intersecting part is covered
    # by the callback timer. The minimum overlap occurs at an endpoint.
    overlap = min(max(0, min(end, t+wall)-max(start, t)) for t in (origin-spread, origin+spread))
    # Assign all available CPU to that overlap for the lower bound. For
    # the upper bound allow the entire uncovered part to be off CPU.
    lower = max(0, overlap-cpu)
    upper = end-start-max(0, overlap-max(0, wall-cpu))
    return dict(elapsed_ms=(end-start)/1000, overlap_ms=overlap/1000,
                lower_ms=lower/1000, upper_ms=upper/1000)


def callback_input_window(events, previous, current, draw_ms, timing, tasks, lo, hi, duration):
    """Intersect the gap between actual callbacks with completion of the recorded input prefix."""
    require(hi >= lo and duration > 0 and timing["spread_us"] >= 0, "invalid callback window")
    require(0 <= previous <= current and current in events and (previous == 0 or previous in events),
            "missing callback input endpoint")
    require(current-previous <= len(events), "incomplete callback input order")
    counts = dict(step=0, accepted=0, ignored=0)
    for ordinal in range(previous+1, current+1):
        require(ordinal in events, "incomplete callback input order")
        event = events[ordinal]
        require((ordinal == 1 or events[ordinal-1]["doneUnixMs"] <= event["atUnixMs"])
                and event["atUnixMs"] <= event["doneUnixMs"],
                "unordered callback input")
        counts["step" if "accepted" not in event else "accepted" if event["accepted"] else "ignored"] += 1
    done = events[current]["doneUnixMs"]
    require(done <= draw_ms, "callback input completed after draw")
    # Keep all task and callback boundaries in Chromium time. Only the
    # prediction timestamp crosses clocks. Round its upper bound outwards.
    stamp = done*1000-timing["offset_us"]
    ready = math.ceil(stamp+timing["spread_us"])
    start = min(hi, max(lo, ready))
    cursor = start
    gaps = []
    for task in tasks:
        a, b = task["ts"], task["ts"]+task["dur"]
        if b <= cursor or a >= hi or a == b:
            continue
        if a > cursor:
            gaps.append(a-cursor)
        cursor = min(hi, max(cursor, b))
    if cursor < hi:
        gaps.append(hi-cursor)
    longest = max(gaps, default=0)
    return dict(previous=previous, current=current, inputs=counts,
                lead_ms=[(hi-ready)/1000, (hi-math.floor(stamp-timing["spread_us"]))/1000],
                after_prefix_ms=(hi-start)/1000, uncovered_ms=sum(gaps)/1000,
                longest_ms=longest/1000, callback_ms=duration/1000, fits=longest >= duration)


def restart_dispatch(trace, timing, intervals, *, task_details=False, input_windows=False):
    """Match the two marks to their actual rAF callbacks on the page thread."""
    events = trace["timeline"]["events"]
    frames = trace["walkFrames"]
    pid, tid = map(int, timing["main"].split(":"))
    page = [e for e in events if (e["pid"], e["tid"]) == (pid, tid)]
    fires = [e for e in page if e["name"] == "FireAnimationFrame" and e["ph"] == "X"]
    requests = [e for e in page if e["name"] == "RequestAnimationFrame"]
    tasks = sorted((e for e in page if e["name"] == "RunTask" and e["ph"] == "X"), key=lambda e: e["ts"])

    events_by_order = {}
    if input_windows:
        for event in trace.get("steps", [])+trace["acks"]:
            order = (event.get("window") or event.get("drawOrder") or {}).get("ordinal")
            if order is not None:
                require(order not in events_by_order, "duplicate callback input")
                events_by_order[order] = event

    def enclosing(i):
        mark = timing["presented"][i]["mark_us"]
        require(sum(e["ts"] == mark and e["name"] == f"osage.walk.{i+1}" for e in page) == 1,
                "unmatched walking mark")
        matches = [e for e in fires if e["ts"] <= mark <= e["ts"]+e["dur"]]
        return matches[0] if len(matches) == 1 else None

    for row in intervals:
        i = row["index"]
        start, end = frames[i-1][2], frames[i][0]
        cursor = start
        batches = []
        for ack in trace["acks"]:
            if not ack["replayCount"] or ack["doneUnixMs"] <= start or ack["atUnixMs"] >= end:
                continue
            require(ack["accepted"] and cursor <= ack["atUnixMs"] <= ack["doneUnixMs"] <= end
                    and int(ack["headSeq"])-int(ack["seq"]) == ack["replayCount"],
                    "invalid replay during callback wait")
            cursor = ack["doneUnixMs"]
            batches.append(ack)
        row["reconciliation"] = dict(steps=[a["replayCount"] for a in batches],
                                     elapsed_ms=sum(a["doneUnixMs"]-a["atUnixMs"] for a in batches))
        left, right = enclosing(i-1), enclosing(i)
        row["dispatch"] = None
        if not left or not right:
            continue
        lo, hi = left["ts"]+left["dur"], right["ts"]
        require(lo <= hi, "overlapping frame callbacks")
        cursor, busy, cpu, count, timed_wall = lo, 0, 0, 0, 0
        for task in tasks:
            a, b = task["ts"], task["ts"]+task["dur"]
            if a >= hi or b <= lo:
                continue
            busy += max(0, min(hi, b)-max(cursor, a))
            if lo <= a and b <= hi and a >= cursor and task.get("tdur") is not None:
                cpu += task["tdur"]
                timed_wall += b-a
                count += 1
            cursor = max(cursor, b)
        data = dict(between_callbacks_ms=(hi-lo)/1000, task_union_ms=busy/1000,
                    timed_tasks=count, timed_task_cpu_ms=cpu/1000, request_to_fire_ms=None)
        if task_details:
            data.update(uncovered_ms=(hi-lo-busy)/1000, timed_wall_ms=timed_wall/1000,
                        timed_off_cpu_ms=(timed_wall-cpu)/1000, other_task_ms=(busy-timed_wall)/1000)
        # Chromium supplies thread time for the whole callback. Its nested
        # draw and function calls cannot be summed as separate CPU costs.
        if right.get("tdur") is not None:
            require(0 <= right["tdur"] <= right["dur"]+2, "invalid callback thread time")
            data.update(callback_wall_ms=right["dur"]/1000, callback_thread_ms=right["tdur"]/1000)
            if "offset_us" in timing and "spread_us" in timing:
                data["draw_off_cpu"] = draw_thread_bounds(frames[i], right, timing)
                if trace.get("walkDisplays") and "renderer" in trace["walkDisplays"][i]:
                    r = trace["walkDisplays"][i]["renderer"]
                    data["draw_setup_off_cpu"] = draw_thread_bounds(
                        [None, frames[i][1], r["start"]], right, timing)
                    data["render_off_cpu"] = draw_thread_bounds([None, r["start"], r["end"]], right, timing)
        if events_by_order and tasks and trace["walkDisplays"][i].get("ordinal"):
            samples = trace["walkDisplays"]
            data["input_window"] = callback_input_window(
                events_by_order, samples[i-1]["ordinal"], samples[i]["ordinal"], frames[i][1],
                timing, tasks, lo, hi, right["dur"])
        row["dispatch"] = data
        if not requests:
            continue
        # A closed preview can keep requesting callbacks without drawing.
        # Walk backwards by request ID and independently match every hold.
        held = [h["at"] for h in trace.get("heldFrames", []) if h["index"] == i]
        held.extend(h["at"] for h in trace.get("idleFrames", []) if h["skipped"] and h["index"] == i)
        chain = []
        current = right
        for stamp in [*sorted(held, reverse=True), None]:
            key = current.get("callback")
            matches = [e for e in requests if e.get("callback") == key
                       and left["ts"] <= e["ts"] <= current["ts"]]
            if len(matches) != 1 or key is None:
                break
            requested = matches[0]["ts"]
            owners = [e for e in fires if e["ts"] <= requested <= e["ts"]+e["dur"]
                      and e["ts"]+e["dur"] <= current["ts"]]
            if len(owners) != 1:
                break
            owner = owners[0]
            if stamp is None:
                if owner is not left:
                    break
            else:
                at = stamp*1000-timing["offset_us"]
                spread = timing["spread_us"]+1
                if owner is left or not owner["ts"]-spread <= at <= owner["ts"]+owner["dur"]+spread:
                    break
            require(not any(e["name"] in ("CancelAnimationFrame", "FireAnimationFrame", "RequestAnimationFrame")
                            and e.get("callback") == key and requested < e["ts"] < current["ts"] for e in page),
                    "interrupted animation request")
            chain.append(dict(callback=key, request_to_fire_ms=(current["ts"]-requested)/1000,
                              request_to_return_ms=(owner["ts"]+owner["dur"]-requested)/1000))
            current = owner
        else:
            data.update(**chain[0], holds=len(held), requests=list(reversed(chain)))


def restart_intervals(frames, timing, indices, page=None, *, minimum_us=33300):
    """Split display gaps into completed-frame spacing and signed changes in downstream delay."""
    def stages(i):
        link = timing["presented"][i]
        require(link["index"] == i and "display_us" in link, "missing restart presentation")
        end = frames[i][2]
        shown = (link["display_us"]+timing["offset_us"])/1000
        if "pipeline" not in link:
            return shown, None
        elapsed = dict(completion_to_mark=(link["mark_us"]+timing["offset_us"])/1000-end)
        for key in ("to_submit_us", "receive_us", "wait_draw_us", "draw_us", "swap_us"):
            elapsed[key[:-3]] = link["pipeline"][key]/1000
        require(abs(end+sum(elapsed.values())-shown) < .001, "incomplete restart pipeline")
        return shown, elapsed

    slow = []
    for a, b in zip(indices, indices[1:]):
        left, earlier = stages(a)
        right, later = stages(b)
        require(b == a+1 and right > left, "unordered restart interval")
        gap = timing["presented"][b]["display_us"]-timing["presented"][a]["display_us"]
        if gap <= minimum_us:
            continue
        wait = frames[b][0]-frames[a][2]
        work = frames[b][2]-frames[b][0]
        delta = right-left-wait-work
        change = None
        if earlier and later:
            change = {k: later[k]-earlier[k] for k in later}
            require(abs(sum(change.values())-delta) < .002, "inconsistent restart interval")
        slow.append(dict(index=b, gap_ms=gap/1000, next_callback_ms=wait, work_ms=work,
                         before_draw_ms=frames[b][1]-frames[b][0], draw_ms=frames[b][2]-frames[b][1],
                         previous_lag_ms=left-frames[a][2], lag_ms=right-frames[b][2],
                         page_overlap=page_wait(page, frames[a][2], frames[b][0]),
                         lag_change_ms=delta, stage_changes_ms=change, stages_ms=later))
    return slow


def longest_visible(windows, intervals):
    """Retain tied maxima independently for each possible restart window."""
    by_end = {r["index"]: r for r in intervals}
    result = []
    for window in windows:
        first, last = window["first"], window["last"]
        # Window indices name the leading draw. Interval rows name the trailing draw.
        rows = [by_end.get(i+1) for i in range(first, last+1)]
        require(rows and all(rows) and len(rows) == window["intervals"], "missing visible interval")
        largest = max(r["gap_ms"] for r in rows)
        require(abs(largest-window["max"]) < .001, "inconsistent visible maximum")
        timed = [r["dispatch"] for r in rows if (r.get("dispatch") or {}).get("callback_thread_ms") is not None]
        callbacks = dict(measured=len(timed), total=len(rows))
        if len(timed) == len(rows):
            wall = [r["callback_wall_ms"] for r in timed]
            thread = [r["callback_thread_ms"] for r in timed]
            callbacks.update(wall_ms=POSE["stats"](wall), thread_ms=POSE["stats"](thread),
                             difference_ms=POSE["stats"]([a-b for a, b in zip(wall, thread)]))
            for name in ("draw_off_cpu", "render_off_cpu"):
                if not all(name in r for r in timed):
                    continue
                bounds = [r[name] for r in timed]
                callbacks[name] = dict(
                    elapsed_ms=sum(r["elapsed_ms"] for r in bounds),
                    lower_ms=sum(r["lower_ms"] for r in bounds),
                    upper_ms=sum(r["upper_ms"] for r in bounds),
                    above_33_ms=sum(r["lower_ms"] > 33.3 for r in bounds),
                    longest=max(bounds, key=lambda r: r["lower_ms"]))
        # Sum contiguous intervals once. Presentation lag can decrease while
        # a long draw drains the queue, so retain its sign across the window.
        totals = {k: sum(r[k] for r in rows) for k in
                  ("gap_ms", "next_callback_ms", "before_draw_ms", "draw_ms", "lag_change_ms")}
        require(abs(totals["gap_ms"]-totals["next_callback_ms"]-totals["before_draw_ms"]
                    -totals["draw_ms"]-totals["lag_change_ms"]) < .002,
                "inconsistent visible window duration")
        dispatches = [r["dispatch"] for r in rows if (r.get("dispatch") or {}).get("task_union_ms") is not None]
        if len(dispatches) == len(rows):
            totals.update(between_callbacks_ms=sum(d["between_callbacks_ms"] for d in dispatches),
                          task_union_ms=sum(d["task_union_ms"] for d in dispatches))
        # Absolute latency of trailing draws can be long even with small
        # changes in latency. Overlapping pipelines do not add to wall time.
        pipeline = None
        if all(r.get("stages_ms") for r in rows):
            pipeline = {k: sum(r["stages_ms"][k] for r in rows)/len(rows) for k in rows[0]["stages_ms"]}
            require(abs(sum(pipeline.values())-sum(r["lag_ms"] for r in rows)/len(rows)) < .002,
                    "inconsistent mean presentation latency")
        result.append(dict(first=first, last=last, callbacks=callbacks, totals=totals, mean_pipeline_ms=pipeline,
                           peaks=[r for r in rows if r["gap_ms"] == largest]))
    return result


def motion_scale(trace):
    setting = trace.get("motionScale")
    require(setting in (None, "50"), "unknown motion scale")
    return .5 if setting == "50" else .65


def renderer_costs(frames, samples, scale=.65):
    """Split the walking draw at the actual WebGLRenderer method boundaries."""
    if not any("renderer" in s for s in samples):
        return None
    rows = []
    previous = None
    for i, (frame, sample) in enumerate(zip(frames, samples, strict=True)):
        r, buf = sample.get("renderer"), sample["buffer"]
        require(r and frame[1] <= r.get("start", -1) <= r.get("end", -1) <= frame[2]
                and all(type(r.get(k)) is int and r[k] >= 0 for k in ("calls", "triangles")),
                "invalid renderer interval")
        ratio = r.get("ratio")
        require(ratio in (1, scale) and [math.floor(n*ratio) for n in buf["full"]] ==
                [buf["width"], buf["height"]], "wrong renderer dimensions")
        resize = r.get("resize")
        if resize is not None:
            require(frame[1] <= resize["start"] <= resize["end"] <= r["start"]
                    and resize["from"] in (1, scale) and resize["from"] != ratio == resize["to"]
                    and (previous is None or resize["from"] == previous), "invalid resize interval")
        else:
            require(previous is None or previous == ratio, "unrecorded renderer resize")
        previous = ratio
        resize_ms = resize["end"]-resize["start"] if resize else 0
        rows.append(dict(index=i, ratio=ratio, resized=resize is not None,
                         draw_ms=frame[2]-frame[1], render_ms=r["end"]-r["start"],
                         resize_ms=resize_ms, before_ms=r["start"]-frame[1]-resize_ms,
                         after_ms=frame[2]-r["end"],
                         calls=r["calls"], triangles=r["triangles"]))
    return rows


def renderer_gestures(trace, client):
    """Match buffer changes to uninterrupted trusted pressure on each side of the door."""
    scale = motion_scale(trace)
    hold = trace.get("motionHold")
    require(hold in (None, "key", "ready"), "unknown motion hold")
    frames, samples = trace["walkFrames"], trace["walkDisplays"]
    rows = []
    for press in client["presses"]:
        down, up = press["downAtUnixMs"], press["upAtUnixMs"]
        keys = [k for k in client["keys"] if down <= k["atUnixMs"] <= up]
        require([(k["name"], k["atUnixMs"]) for k in keys] == [("keydown", down), ("keyup", up)]
                and all(k["trusted"] and k["target"] == "walk" for k in keys), "invalid motion hold keys")
        ids = [i for i, f in enumerate(frames) if down <= f[0] and f[2] <= up]
        reduced = [i for i in ids if samples[i]["renderer"]["ratio"] == scale]
        changes = [i for i in ids if "resize" in samples[i]["renderer"]]
        if hold:
            require(reduced and reduced == list(range(reduced[0], ids[-1]+1)), "full buffer during held motion")
        rows.append(dict(side=press["side"], draws=len(ids), reduced=len(reduced), changes=changes,
                         resize_ms=sum(samples[i]["renderer"]["resize"]["end"]-
                                       samples[i]["renderer"]["resize"]["start"] for i in changes)))
    require([r["side"] for r in rows] == ["street", "courtyard"], "incomplete motion gestures")
    restored = next((f[2]-up for f, s in zip(frames, samples) if f[0] > up and s["renderer"]["ratio"] == 1), None)
    if hold:
        require(restored is not None and samples[-1]["renderer"]["ratio"] == 1, "missing final full buffer")
    cycles = []
    previous = None
    for i, sample in enumerate(samples):
        change = sample["renderer"].get("resize")
        if not change:
            continue
        if sample["renderer"]["ratio"] == scale:
            previous = (i, change)
        elif previous:
            j, reduction = previous
            cycles.append(dict(reduced=j, restored=i, resize_ms=reduction["end"]-reduction["start"],
                               after_resize_ms=change["start"]-reduction["end"]))
            previous = None
    if hold == "ready":
        require(cycles and all(c["after_resize_ms"] >= 500 for c in cycles),
                "missing or short post-resize dwell")
    return dict(hold=hold, presses=rows, full_after_release_ms=restored, cycles=cycles)


def renderer_groups(rows):
    def group(selected):
        long = [r for r in selected if r["draw_ms"] > 33.3]
        return dict(count=len(selected), long=len(long),
                    render_over_33_3=sum(r["render_ms"] > 33.3 for r in selected),
                    draw_ms=POSE["stats"]([r["draw_ms"] for r in selected]),
                    render_ms=POSE["stats"]([r["render_ms"] for r in selected]),
                    resize_ms=POSE["stats"]([r["resize_ms"] for r in selected if r["resized"]]),
                    longest=max(selected, key=lambda r: r["draw_ms"], default=None))
    return dict(resized=group([r for r in rows if r["resized"]]),
                stable=group([r for r in rows if not r["resized"]]))


def motion_buffers(frames, samples, timing, quality, clock, approach, recovery, opening, trigger, restart=None, page=None, scale=.65):
    """Group linked draws by callback start. Keep the error scorer on its regional grid."""
    links = timing["presented"]
    require(quality in ("default", "motion") and len(links) == len(samples) == len(frames)
            and 0 < trigger < len(frames), "invalid motion capture")
    full = samples[0].get("buffer", {}).get("full")
    require(isinstance(full, list) and len(full) == 2 and all(type(n) is int and n > 1 for n in full),
            "missing full buffer size")
    reduced = [math.floor(n*scale) for n in full]
    transitions, rows = [], []
    offset = sum(clock)/2
    for i, (frame, sample, link) in enumerate(zip(frames, samples, links)):
        buf = sample.get("buffer")
        require(buf and buf["enabled"] is (quality == "motion") and buf["full"] == full
                and link["index"] == i, "changed motion control or viewport")
        size = [buf["width"], buf["height"]]
        small = size == reduced
        require(size == full or (small and quality == "motion"), "unexpected drawing buffer")
        at = frame[0]+offset
        if not rows or rows[-1]["reduced"] != small:
            transitions.append(dict(index=i, size=size, from_open_ms=frame[0]-opening))
        lag = None
        if "display_us" in link:
            lag = (link["display_us"]+timing["offset_us"])/1000-frame[2]
            require(lag >= -timing["spread_us"]/1000, "buffer presented before completion")
        rows.append(dict(index=i, at=at, reduced=small, work=frame[2]-frame[0], lag=lag,
                         display=None if lag is None else frame[2]+lag))

    def summary(group):
        require(all(row["lag"] is not None for row in group), "unlinked motion draw")
        gaps = [b["display"]-a["display"] for a, b in zip(group, group[1:])]
        require(all(gap > 0 for gap in gaps), "unordered motion presentation")
        return dict(draws=len(group), reduced=sum(row["reduced"] for row in group),
                    display_interval_ms=POSE["stats"](gaps),
                    work_ms=POSE["stats"]([row["work"] for row in group]),
                    presentation_ms=POSE["stats"]([row["lag"] for row in group]))

    def window(bounds):
        return [r for r in rows if bounds[0] <= r["at"] < bounds[1]]

    before, after = window(approach), window(recovery)
    require(before and after, "missing motion window")
    if quality == "motion":
        require(all(any(r["reduced"] for r in group) for group in (before, after)),
                "motion option never reduced the buffer in a measured window")
    matched = None
    if restart is not None and recovery[0] <= restart and restart+800 <= recovery[1]:
        group = window((restart, restart+800))
        matched = summary(group)
        matched["over_33_3_ms"] = restart_intervals(frames, timing, [r["index"] for r in group], page)
    return dict(quality=quality, full=full, scale=scale, small=reduced, transitions=transitions, restart_800ms=matched,
                approach=summary(before), recovery=summary(after),
                preview=summary(window((opening+offset, rows[trigger]["at"]))),
                correction=summary(window((rows[trigger]["at"], recovery[1]))))


def restart_grid(restart, regional):
    grid = [restart + i*1000/60 for i in range(48)]
    stamps = [r[0] for r in regional]
    require(stamps and stamps == sorted(stamps) and stamps[0] <= restart, "invalid regional history")
    return grid, [regional[bisect_right(stamps, at)-1][1] for at in grid]


def restart_clock_cells(times, grid, lo, hi, *, extra=()):
    """Split one common offset into exact ties and the open intervals between."""
    differences = [[t-at for t in times] for at in grid]
    edges = sorted({-lo, -hi} | {d for row in [*differences, extra] for d in row if -hi < d < -lo})
    for i, edge in enumerate(edges):
        first = tuple(bisect_left(row, edge)-1 for row in differences)
        last = tuple(bisect_right(row, edge)-1 for row in differences)
        yield -edge, -edge, first, last
        if i+1 < len(edges):
            yield -edges[i+1], -edge, last, last


def restart_caps(completed, displayed, feet, clock, spread, restart, regional):
    """Clip each linked presentation to a completion deadline on the same clock pair."""
    lo, hi = clock
    grid, targets = restart_grid(restart, regional)
    require(lo <= hi and spread >= 0 and len(completed) == len(displayed) == len(feet) > 1
            and displayed[0]-restart < -hi-spread and completed[-1]-grid[-1] > -lo
            and all(a < b for times in (completed, displayed) for a, b in zip(times, times[1:]))
            and all(len(p) == 3 and all(map(math.isfinite, p)) for p in feet),
            "invalid restart cap evidence")
    # Only use alignments where no frame is presented before completion.
    lower = max(-spread, max(c-t for c, t in zip(completed, displayed)))
    require(lower <= spread, "no causal presentation alignment")
    displays = list(restart_clock_cells(displayed, grid, lo+lower, hi+spread))
    # Report when a third miss would occur if the last observed foot
    # stayed fixed. A tied change can still save this sample.
    deadlines_by_anchor = {}
    for _, _, first, _ in displays:
        anchor = first[0]
        if anchor in deadlines_by_anchor:
            continue
        changed = next((i for i in range(anchor+1, len(feet)) if feet[i] != feet[anchor]), None)
        stale = [i for i, p in enumerate(targets) if horizontal(feet[anchor], p) > .10]
        deadline = grid[stale[2]] if len(stale) > 2 else None
        row = dict(anchor=anchor, changed=changed,
                   deadline_ms=None if deadline is None else stale[2]*1000/60)
        if deadline is not None and changed is not None:
            row["completion_margin_ms"] = [deadline-completed[changed]-offset for offset in (hi, lo)]
            row["display_margin_ms"] = [deadline-displayed[changed]-offset for offset in (hi+spread, lo+lower)]
        deadlines_by_anchor[anchor] = row
    rows = []
    for ticks in [*range(7), None]:
        delay = ticks*1000/60 if ticks is not None else None
        # The uncapped control always selects the recorded presentation.
        if delay is None:
            empty = (-1,)*len(grid)
            deadlines = [(lo, hi, empty, empty)]
        else:
            deadlines = restart_clock_cells([c+delay for c in completed], grid, lo, hi)
        windows = set()
        for a, b, early, late in deadlines:
            for x, y, before, after in displays:
                # The difference of any two cells is open unless both are points.
                if a == b and x == y:
                    if not a+lower <= x <= a+spread:
                        continue
                elif y <= a+lower or x >= b+spread:
                    continue
                # A draw is visible once either deadline or actual display has passed.
                first = tuple(map(max, early, before))
                last = tuple(map(max, late, after))
                fixed = frozen_window(feet, before[0], first, last)
                if fixed is None:
                    return dict(comparable=False, reason="changed pre-restart position")
                windows.add(fixed)
        require(windows, "missing restart cap schedule")
        rows.append(dict(cap_ms=delay, **restart_schedule(targets, windows, feet)))
    return dict(comparable=True, rows=rows[:-1], recorded=rows[-1],
                frozen_deadlines=list(deadlines_by_anchor.values()))


def restart_schedule(targets, windows, feet):
    bound = restart_requirements(targets, windows, feet)["anchored"]
    misses, errors, frozen = [], [], []
    for first, last in windows:
        values = [[horizontal(target, p) for p in feet[i:j+1]]
                  for i, j, target in zip(first, last, targets)]
        # A tie may or may not have left the initial stationary position.
        for indices in (first, last):
            frozen.append(sum(i == first[0] and horizontal(target, feet[first[0]]) > .10
                              for i, target in zip(indices, targets)))
        for choice in (min, max):
            gaps = [choice(v) for v in values]
            misses.append(sum(g > .10 for g in gaps))
            errors.append(POSE["stats"](gaps)["p95"])
    return dict(anchored=bound, frozen_misses=[min(frozen), max(frozen)],
                misses=[min(misses), max(misses)], p95_m=[min(errors), max(errors)])


def frozen_window(feet, anchor, first, last):
    if any(p != feet[anchor] for p in feet[anchor+1:first[0]+1]):
        return None
    # Repeated frozen draws offer no movement until the first changed foot.
    while anchor+1 < len(feet) and feet[anchor+1] == feet[anchor]:
        anchor += 1
    return tuple(max(anchor, i) for i in first), tuple(max(anchor, i) for i in last)


def restart_constraints(targets, first, last, feet):
    """Emit positive travel requirements in order of the later regional sample."""
    anchor = first[0]
    for j, target in enumerate(targets):
        if feet is not None:
            gap = horizontal(feet[anchor], target)-.10
            require(math.isfinite(gap), "invalid regional travel")
            if gap > 0:
                yield -1, j, anchor, last[j], gap
        for i in range(j):
            gap = horizontal(targets[i], target)-.20
            require(math.isfinite(gap), "invalid regional travel")
            if gap > 0:
                yield i, j, first[i], last[j], gap


def minimum_peak(costs, excluded):
    # To improve the worst pair one endpoint must become a miss.
    worst, a, b = max((pair for pair in costs if pair[1] not in excluded and pair[2] not in excluded),
                      default=(0, None, None))
    if not worst or len(excluded) == 2:
        return worst
    # Index -1 is the measured anchor and cannot spend a miss.
    return min(minimum_peak(costs, excluded | {i}) for i in (a, b) if i >= 0)

def first_conflicts(targets, windows, feet, indices):
    """Find the shortest prefix that no choice of two missed samples can cover."""
    limit = 4*1.4/60+.0001

    def prove(edges, excluded):
        for edge in edges:
            i, j = edge["samples"]
            if i in excluded or j in excluded:
                continue
            if len(excluded) == 2:
                return dict(failure=j, edge=edge)
            choices = []
            for endpoint in (i, j):
                if endpoint == -1:
                    continue
                child = prove(edges, excluded | {endpoint})
                if child is None:
                    return None
                choices.append(dict(miss=endpoint, **child))
            return dict(failure=max(c["failure"] for c in choices), edge=edge, choices=choices)
        return None

    proofs = []
    shift = math.inf
    for first, last in sorted(windows):
        edges = []
        for i, j, a, b, gap in restart_constraints(targets, first, last, feet):
            if gap > (b-a)*limit:
                edges.append(dict(samples=[i, j], draws=[indices[a], indices[b]],
                                  transitions=b-a, short_m=gap-(b-a)*limit))
        # A shift can close at most its own length on an anchor edge.
        # It cannot change a distance between two regional samples.
        if feet is not None:
            costs = [(e["short_m"] if e["samples"][0] == -1 else math.inf, *e["samples"]) for e in edges]
            shift = min(shift, minimum_peak(costs, set()))
        proof = prove(edges, set())
        if proof is not None and proof not in proofs:
            proofs.append(proof)
        if proof is None:
            return dict(failure=None, proofs=[], **({"shift_lower_m": 0} if feet is not None else {}))
    failure = max(p["failure"] for p in proofs)
    result = dict(failure=failure, at_ms=failure*1000/60, proofs=proofs)
    if feet is not None:
        result["shift_lower_m"] = None if math.isinf(shift) else shift
    return result


def preview_window(trace, timing, observed):
    """Keep the original callback and adjacent linked displays fixed."""
    frames, links = trace["walkFrames"], timing["presented"]
    i = next((i for i, s in enumerate(trace["walkDisplays"]) if s.get("phase") == "projected"), None)
    if not i or not frames[i-1][4] <= observed < frames[i][0]:
        return None
    spread = timing["spread_us"]/1000
    pair = links[i-1:i+1]
    require(len(pair) == 2 and all(l["index"] == j and "display_us" in l
                                    for j, l in enumerate(pair, i-1)), "missing preview display")
    events = {e["ts"] for e in trace["timeline"]["events"]
              if e["name"] == "Display::FrameDisplayed" and e["ph"] == "I"}
    left, right = [link["display_us"] for link in pair]
    require(left < right and {left, right} <= events, "unverified preview displays")
    between = [(t+timing["offset_us"])/1000 for t in events if left < t < right]
    available = frames[i][0]-observed
    path = sum(span["end"]-span["start"] for span in trace["openingPaths"]
               if span["handler"] == "draw" and span["index"] == i)
    preparation = frames[i][1]-frames[i][0]
    require(0 <= path <= preparation, "invalid preview preparation")
    rows = []
    for source in (i-1, i):
        draw = frames[source][2]-frames[source][1]
        require(draw >= 0, "negative preview draw cost")
        done = observed+preparation+draw
        fits = done <= frames[i][0]
        # An existing presentation must follow completion and precede the
        # next completion to rule out replacement by that next draw.
        possible = sum(t+spread >= done and t-spread <= frames[i][2] for t in between)
        rows.append(dict(source=source, draw_ms=draw, available_for_preparation_ms=available-draw,
                         slack_ms=frames[i][0]-done, fits=fits, possible=possible if fits else 0))
    return dict(index=i, available_ms=available, preparation_ms=preparation, path_ms=path,
                between=len(between), costs=rows)


def shared_preview_floor(targets, windows, feet, grid, earliest):
    """Grant an instantaneous preview sharing the next draw's four steps."""
    limit = 4*1.4/60+.0001
    cases, shifts = [], []
    for first, last in sorted(windows):
        anchor = first[0]
        misses, deficits = [], []
        for j, target in enumerate(targets):
            # Even allow the whole first allowance at observation. The next
            # linked draw cannot spend it again if the inline frame is lost.
            transitions = max(last[j]-anchor, int(grid[j] >= earliest))
            deficit = horizontal(feet[anchor], target)-(.10+limit*transitions)
            if deficit > 0:
                misses.append(j)
                deficits.append(deficit)
        cases.append(misses)
        # Even grant the second sweep's gain in every direction from the start.
        shifts.append(sorted(deficits, reverse=True)[2] if len(deficits) > 2 else 0)
    return dict(minimum_misses=min(map(len, cases)), unavoidable=sorted(set.intersection(*map(set, cases))),
                extra_travel_lower_m=min(shifts))


def restart_swap(completed, displayed, feet, links, clock, spread, restart, regional, *, observation=None):
    """Advance linked feedback to swap start without changing earlier pipeline stages."""
    grid, targets = restart_grid(restart, regional)
    lo, hi = clock
    require(len(completed) == len(displayed) == len(feet) == len(links) and spread >= 0 and lo <= hi,
            "invalid swap inputs")
    start = bisect_left(displayed, restart-hi-spread)-1
    stop = bisect_right(completed, restart+800-lo)
    if start < 0 or stop >= len(completed):
        return dict(comparable=False, reason="incomplete swap window")
    window = slice(start, stop+1)
    times, feet = displayed[window], feet[window]
    swapped = []
    for t, link in zip(times, links[window]):
        pipeline = link.get("pipeline")
        if not pipeline or "swap_us" not in pipeline:
            return dict(comparable=False, reason="missing swap timing")
        require(pipeline["swap_us"] >= 0, "negative swap duration")
        swapped.append(t-pipeline["swap_us"]/1000)
    if not all(a < b for a, b in zip(swapped, swapped[1:])):
        return dict(comparable=False, reason="unordered swap starts")
    lower = max(-spread, max(c-t for c, t in zip(completed[window], swapped)))
    if lower > spread:
        return dict(comparable=False, reason="swap precedes completion")
    windows, raw = set(), set()
    # Both events live on the same Chromium clock. Split additionally at
    # recorded displays crossing restart so the original anchor stays fixed.
    for a, b, first, last in restart_clock_cells(swapped, grid, lo+lower, hi+spread,
                                                extra=[t-restart for t in times]):
        offset = (a+b)/2
        anchor = sum(restart-t > offset for t in times)-1
        fixed = frozen_window(feet, anchor, first, last)
        if fixed is None:
            return dict(comparable=False, reason="changed pre-restart position")
        windows.add(fixed)
        raw.add((first, last))
    indices = [link["index"] for link in links[window]]
    require(all(b == a+1 for a, b in zip(indices, indices[1:])), "missing linked swap draw")
    conflicts = dict(anchored=first_conflicts(targets, windows, feet, indices),
                     free=first_conflicts(targets, windows, None, indices),
                     cadence=first_conflicts(targets, raw, None, indices))
    result = dict(comparable=True, conflicts=conflicts, **restart_schedule(targets, windows, feet))
    if observation is not None:
        observed, projected = observation
        if all(first[0]+1 < len(indices) and indices[first[0]+1] == projected for first, _ in windows):
            result["shared_preview"] = shared_preview_floor(targets, windows, feet, grid, observed+lo)
    return result


def restart_travel_bound(times, bounds, restart, regional, feet=None):
    """Necessary peak horizontal travel per linked frame for 46 of 48 hits."""
    grid, targets = restart_grid(restart, regional)
    lo, hi = bounds
    require(len(times) > 1 and all(a < b for a, b in zip(times, times[1:]))
            and lo <= hi and restart-times[0] > hi and grid[-1]-times[-1] < lo,
            "incomplete travel bound window")
    if feet is not None:
        require(len(feet) == len(times) and all(len(p) == 3 and all(map(math.isfinite, p)) for p in feet),
                "invalid travel anchors")
    windows = {(first, last) for _, _, first, last in restart_clock_cells(times, grid, lo, hi)}
    return restart_requirements(targets, windows, feet)


def restart_requirements(targets, windows, feet):
    best = anchored = math.inf
    for first, last in windows:
        costs = [(gap/(b-a) if b > a else math.inf, i, j)
                 for i, j, a, b, gap in restart_constraints(targets, first, last, feet)]
        best = min(best, minimum_peak([pair for pair in costs if pair[1] >= 0], set()))
        if feet is not None:
            anchored = min(anchored, minimum_peak(costs, set()))
    result = dict(samples=len(targets), allowed_misses=2, impossible=math.isinf(best),
                  minimum_peak_m=None if math.isinf(best) else best)
    if feet is not None:
        result["anchored"] = dict(impossible=math.isinf(anchored),
                                  minimum_peak_m=None if math.isinf(anchored) else anchored)
    return result


def first_motion_stages(trace, caps, shown, intervals, costs, clock, spread, restart, observed):
    """Match the first changed foot and the first projected foot to linked draws."""
    if not costs or not caps["comparable"]:
        return None
    samples, frames = trace["walkDisplays"], trace["walkFrames"]
    projected = next((i for i, s in enumerate(samples) if s.get("phase") == "projected"), None)
    changes = {shown[d["changed"]] for d in caps["frozen_deadlines"] if d["changed"] is not None}
    by_index = {r["index"]: r for r in intervals}
    rows = []
    for i in sorted(changes | ({projected} if projected is not None else set())):
        if i not in by_index:
            continue
        interval, renderer = by_index[i], costs[i]
        start, draw, end = frames[i][:3]
        require(renderer["index"] == i and frames[i-1][2] <= start <= draw <= end
                and abs(interval["next_callback_ms"]-(start-frames[i-1][2])) < .001
                and abs(interval["work_ms"]-(end-start)) < .001,
                "inconsistent first movement interval")
        preparation = draw-start
        path = sum(span["end"]-span["start"] for span in trace.get("openingPaths", [])
                   if span["handler"] == "draw" and span["index"] == i)
        require(0 <= path <= preparation, "invalid movement path duration")
        render = renderer["render_ms"]
        other = renderer["before_ms"] + renderer["resize_ms"] + renderer["after_ms"]
        require(abs(end-draw-render-other) < .001, "inconsistent first movement render")
        lag = interval["lag_ms"]
        dispatch = interval.get("dispatch") or {}
        row = dict(index=i, changed=i in changes, projected=i == projected,
                   callback_ms=[start-restart+c for c in clock],
                   observed_to_callback_ms=start-observed,
                   previous_completion_to_callback_ms=interval["next_callback_ms"],
                   request_to_fire_ms=dispatch.get("request_to_fire_ms"),
                   callback_thread_ms=dispatch.get("callback_thread_ms"),
                   draw_setup_off_cpu=dispatch.get("draw_setup_off_cpu"),
                   render_off_cpu=dispatch.get("render_off_cpu"),
                   preparation_ms=preparation, path_ms=path, other_draw_ms=other,
                   before_render_ms=renderer["before_ms"], resize_ms=renderer["resize_ms"],
                   after_render_ms=renderer["after_ms"],
                   render_ms=render, completion_ms=[end-restart+c for c in clock],
                   pipeline_ms=interval["stages_ms"],
                   presentation_ms=[lag-spread, lag+spread],
                   displayed_ms=[end-restart+lag+clock[0]-spread, end-restart+lag+clock[1]+spread])
        pipeline = interval["stages_ms"]
        if pipeline is not None:
            swap = pipeline["swap"]
            require(0 <= swap <= lag+spread and abs(sum(pipeline.values())-lag) < .001,
                    "invalid first movement swap")
            # Leave every other display fixed. Equality with the previous
            # display is an optimistic limit, not a second visible frame.
            advance = min(swap, interval["gap_ms"])
            row["swap_limit"] = dict(advance_ms=advance, order_limited=advance < swap,
                                     earliest_ms=[t-advance for t in row["displayed_ms"]])
        for deadline in caps["frozen_deadlines"]:
            if deadline["changed"] is None or shown[deadline["changed"]] != i or deadline["deadline_ms"] is None:
                continue
            # Cross-check the late end against the independently scored display deadline.
            require(abs(row["displayed_ms"][1]+deadline["display_margin_ms"][0]-deadline["deadline_ms"]) < .002,
                    "changed first movement deadline")
            if pipeline is not None:
                row["swap_limit"]["margin_ms"] = [deadline["deadline_ms"]-t
                                                   for t in reversed(row["swap_limit"]["earliest_ms"])]
        rows.append(row)
    return rows


def restart_at_completion(frames, samples, shown, clock, restart, regional, direction, *, sample_errors=None):
    """Hold the same linked feet from local draw completion instead of presentation."""
    times = [frames[i][2] for i in shown]
    require(times and times[0]+clock[1] < restart and times[-1]+clock[0] >= restart+800,
            "incomplete restart completion window")
    return score(times, [samples[i]["foot"] for i in shown], clock, restart, restart+800,
                 regional, direction=direction, sample_errors=sample_errors)


def first_draw_budget(completed, feet, clock, restart, regional, first, observed):
    """Largest tested whole-ms delay after observation with at most two misses."""
    require(0 < first < len(completed)-1 and completed[first-1] < observed <= completed[first],
            "invalid first completion")
    times = completed.copy()
    latest = [None, None]
    # Earlier feet can also increase error. Include the last integer in
    # every interval of unchanged sample ownership and test ties separately.
    limit = math.floor(completed[first]-observed)
    delays = {0, limit}
    for i in range(48):
        for offset in clock:
            cut = math.floor(restart+i*1000/60-offset-observed)
            delays.update(t for t in (cut-1, cut, cut+1) if 0 <= t <= limit)
    for delay in sorted(delays):
        times[first] = observed+delay
        outcome = score(times, feet, clock, restart, restart+800, regional)
        for k, count in enumerate(outcome["misses"]):
            if count <= 2:
                latest[k] = delay
    return dict(optimistic_ms=latest[0], guaranteed_ms=latest[1], recorded_ms=completed[first]-observed)


def projection_start(completed, feet, clock, restart, regional, direction, first, join,
                     observed, callback, path_ms):
    """Advance only the first four-step preview. Keep the next draw and join fixed."""
    require(0 < first < join < len(completed) and completed[first-1] < observed <= callback
            and 0 <= path_ms <= completed[first]-callback, "invalid projection window")
    require(horizontal(feet[first-1], feet[first]) <= 4*1.4/60+.0001, "preview exceeds four steps")
    work = completed[first]-callback
    schedules = dict(recorded=completed[first], immediate_callback=observed+work,
                     free_path=observed+(work-path_ms), free_draw=observed)
    rows = {}
    for mode, done in schedules.items():
        times = completed.copy()
        times[first] = done
        errors = []
        result = score(times, feet, clock, restart, restart+800, regional,
                       direction=direction, joined=join, sample_errors=errors)
        if mode == "recorded":
            baseline = errors
        rows[mode] = dict(advance_ms=completed[first]-done, error=result,
                          transitions=restart_transitions(baseline, errors))
    # From the second completion onward the first draw can no longer be visible.
    fixed, misses = [], []
    for i, error in enumerate(baseline):
        at = restart+i*1000/60
        if at <= completed[first+1]+clock[1]:
            continue
        fixed.append(error)
        if error[1] > .10:
            low = bisect_left(completed, at-clock[1])-1
            high = bisect_right(completed, at-clock[0])-1
            misses.append(dict(sample=i, linked=[low, high], definite=error[0] > .10))
    return dict(rows=rows, fixed_windows=misses, fixed_samples=len(fixed), fixed_misses=[
        sum(e[k] > .10 for e in fixed) for k in (0, 1)])


def restart_transitions(displayed, completed):
    """Classify the same 60 Hz samples before and after removing presentation delay."""
    require(len(displayed) == len(completed) == 48, "incomplete paired restart")
    counts = dict(both_miss=0, both_hit=0, recovered=0, regressed=0, uncertain=0)
    for (lo, hi), (early_lo, early_hi) in zip(displayed, completed):
        require(0 <= lo <= hi and 0 <= early_lo <= early_hi, "invalid restart error bounds")
        if lo <= .10 < hi or early_lo <= .10 < early_hi:
            counts["uncertain"] += 1
        elif lo > .10:
            counts["both_miss" if early_lo > .10 else "recovered"] += 1
        else:
            counts["regressed" if early_lo > .10 else "both_hit"] += 1
    return counts


def observed_scores(frames, samples, timing, receipt, clock, start, end, regional, *, approach=None, fallback=None, evidence=None, inline_cost=None, replay=None, quality=None, direction=None, reserves=None, approach_rows=None):
    links = timing["presented"]
    require(len(frames) == len(samples) == len(links), "incomplete camera trace")
    spread = timing["spread_us"]/1000
    bounds = [clock[0]-spread, clock[1]+spread]
    first = next((i for i in reversed(range(len(links))) if "display_us" in links[i]
                  and (links[i]["display_us"]+timing["offset_us"])/1000+bounds[1] < start), -1)
    last = bisect_right([f[2] for f in frames], end-bounds[0])+1
    require(0 <= first < last <= len(frames), "missing camera boundaries")
    indices = range(first, last)
    pre_cut = None
    if approach is not None:
        down, cut = approach
        require(down < cut < start, "invalid approach")
        # Use the same host-time 60 Hz grid convention as recovery.
        begin = next((i for i in reversed(range(first+1)) if "display_us" in links[i]
                      and (links[i]["display_us"]+timing["offset_us"])/1000+bounds[1] < down), -1)
        require(begin >= 0, "missing preceding approach frame")
        ids, stamps = [], []
        for i in range(begin, first+1):
            row = links[i]
            require(row["index"] == i and "display_us" in row, "missing approach presentation")
            stamp = (row["display_us"]+timing["offset_us"])/1000
            require(stamp+spread >= frames[i][2], "presentation before approach draw")
            ids.append(i)
            stamps.append(stamp)
            if (frames[i][2] if direction is not None else stamp)+bounds[0] >= cut:
                break
        require(stamps[-1]+bounds[0] >= cut, "incomplete approach")
        positions = [samples[i]["foot"] for i in ids]
        pre_cut = score(stamps, positions, bounds, down, cut, regional, direction=direction)
        if any(samples[i].get("approach") for i in ids):
            ordinary = [samples[i].get("ordinary", samples[i]["foot"]) for i in ids]
            pre_cut["no_reserve"] = score(stamps, ordinary, bounds, down, cut, regional, direction=direction)
        if approach_rows is not None:
            expected = [i for i, f in enumerate(frames) if down-clock[1] <= f[1] <= cut-clock[0]]
            require(expected and [r["index"] for r in approach_rows] == expected
                    and all(len(r["feet"]) == 4 for r in approach_rows), "incomplete approach displays")
            choices = {r["index"]: r["feet"] for r in approach_rows}
            pre_cut["reserves"] = [
                score(stamps, [choices[i][n] if i in choices else samples[i]["foot"] for i in ids],
                      bounds, down, cut, regional, direction=direction)
                for n in range(4)]
        if direction is not None:
            require(frames[ids[-1]][2]+bounds[0] >= cut, "missing approach completion")
            pre_cut["caps"] = []
            for ticks in range(7):
                delay = ticks*1000/60
                earlier = [min(t, frames[i][2]+delay) for t, i in zip(stamps, ids)]
                report = score(earlier, positions, bounds, down, cut, regional, direction=direction)
                pre_cut["caps"].append(dict(cap_ms=delay, **report))
    triggered = [i for i in indices if samples[i].get("trigger")]
    marked = [i for i in indices if samples[i].get("receipt") is not None]
    # Pre-marker captures had inline draws only.
    inline = bool(triggered)
    if fallback is not None:
        require(not marked and not inline, "stale notice changed the camera")
        receipt = fallback["doneUnixMs"]
        trigger = next((i for i in indices if frames[i][0] >= receipt), None)
        require(trigger is not None and samples[trigger]["ordinal"] >= fallback["window"]["ordinal"],
                "missing pose fallback")
    elif marked:
        require(len(marked) == 1 and samples[marked[0]]["receipt"] == receipt
                and (not inline or triggered == marked), "mismatched camera receipt")
    else:
        require(len(triggered) == 1, "expected one triggered camera draw")
    if fallback is None:
        trigger = (marked or triggered)[0]
    if not inline:
        require(samples[trigger].get("phase") == "projected" and
                0 < samples[trigger].get("cap_m", 0) <= 4*1.4/60+.0001, "invalid deferred correction")
    require(first < trigger < last-1 and frames[trigger-1][4] <= receipt <= frames[trigger][0],
            "unrelated camera trigger")
    around = [samples[i]["foot"] for i in range(trigger-1, trigger+1+int(inline))]
    combined = sum(horizontal(a, b) for a, b in zip(around, around[1:]))
    shown, times = [], []
    for i in indices:
        sample = samples[i]
        if i > first and "cap_m" in sample:
            require(0 <= sample["cap_m"] <= 5*1.4/60+.0001 and
                    horizontal(sample["foot"], samples[i-1]["foot"]) <= sample["cap_m"]+.0001,
                    "camera exceeded draw budget")
        row = links[i]
        require(row["index"] == i, "misaligned camera mark")
        if "display_us" not in row:
            require(inline and i == trigger and row.get("missing") == "render", "missing animation presentation")
            continue
        t = (row["display_us"]+timing["offset_us"])/1000
        require(t+spread >= frames[i][2], "presentation before camera draw")
        times.append(t)
        shown.append(i)
    require(times[0]+bounds[1] < start and times[-1]+bounds[0] >= end, "incomplete linked window")
    def measure(ids, stamps, uncertainty, ordinary=False, *, bound=False, feet=None):
        if feet is None:
            feet = [samples[i].get("ordinary", samples[i]["foot"]) if ordinary else samples[i]["foot"] for i in ids]
        informed = stamps[bisect_left(ids, trigger)]
        after = []
        reach = [] if bound else None
        result = score(stamps, feet, uncertainty, start, end, regional, informed=informed, after=after, reach=reach)
        if reach is not None:
            result["optimistic_floor"] = dict(misses=sum(e > .10 for e in reach),
                                              allowed=len(reach)-math.ceil(.95*len(reach)),
                                              p95_m=POSE["stats"](reach)["p95"])
        result["after"] = dict(samples=len(after),
                               misses=[sum(e > .10 for e in values) for values in zip(*after)],
                               p95_m=[POSE["stats"](list(values))["p95"] for values in zip(*after)])
        return result
    projections, capped = {}, {}
    if replay is not None:
        require(not inline and replay.get("fallback", False) == (fallback is not None)
                and replay["first"] == trigger, "wrong camera replay trigger")
        for name, rows in replay["cases"].items():
            feet = replay_feet(samples, shown, trigger, rows)
            projections[name] = measure(shown, times, bounds, feet=feet)
            if name.startswith("prepared"):
                capped[name] = []
                for delay in range(0, 151, 5):
                    stamps = [min(t, frames[i][2]+delay) for t, i in zip(times, shown)]
                    report = measure(shown, stamps, bounds, feet=feet)
                    capped[name].append(dict(cap_ms=delay, **report))
    first_use = bisect_left(shown, trigger)
    linked_frame = frames[shown[first_use]]
    backlog = None
    if evidence:
        trace, event, _, _ = evidence
        panel = next(s for s in trace["states"] if s["source"] == "observe" and s["revision"] == event["revision"])
        backlog = camera_backlog(trace, panel["atUnixMs"], receipt, shown, times, spread)
    deadlines = camera_deadlines(*evidence, clock, spread, start, end, regional,
                                 [frames[i] for i in shown], times, [samples[i]["foot"] for i in shown],
                                 first_use, inline_cost, timing["offset_us"]) if evidence else None
    buffers = None
    if quality is not None:
        require(evidence and approach and not inline, "motion comparison requires scheduled opening")
        restart = deadlines["panel"]["first_step_unix_ms"]
        extension = deadlines["panel"].get("preview_extension")
        if extension and extension["extension"] in shown:
            i = extension["extension"]
            if trace.get("timeline"):
                extension["window"] = extension_window(trace, timing, extension, extension["at"], restart, clock)
            display = times[shown.index(i)]
            extension["display_margin_ms"] = [extension["deadline_ms"]-(display-restart)-offset
                                               for offset in reversed(bounds)]
            pipeline = links[i].get("pipeline")
            if pipeline:
                extension["swap_margin_ms"] = [margin+pipeline["swap_us"]/1000
                                                for margin in extension["display_margin_ms"]]
        scale = motion_scale(trace)
        buffers = motion_buffers(frames, samples, timing, quality, clock, approach,
                                 (start, end), panel["atUnixMs"], trigger, restart, trace.get("pageWork"), scale)
        buffers["preview_restart"] = preview_restart(trace, timing, clock, restart, receipt, regional, end)
        costs = renderer_costs(frames, samples, scale)
        buffers["renderer"] = renderer_groups(costs) if costs else None
        if buffers["restart_800ms"] and trace.get("timeline"):
            restart_dispatch(trace, timing, buffers["restart_800ms"]["over_33_3_ms"])
        joins = [j for j, i in enumerate(shown) if i > trigger and samples[i].get("phase") == "joined"]
        require(len(joins) <= 1, "ambiguous return to ordinary walking")
        if joins:
            j, sample = joins[0], samples[shown[joins[0]]]
            require(horizontal(sample["foot"], sample["ordinary"]) < .0001, "unverified camera return")
            result = score(times, [samples[i]["foot"] for i in shown], bounds, start, end, regional,
                           direction=direction, joined=j)
            buffers["join_ms"] = [times[j]+c-restart for c in bounds]
            buffers["join_phases"] = result["join_phases"]
            if any(samples[i].get("restart") for i in shown):
                ordinary = [samples[i]["ordinary"] if samples[i].get("restart") else samples[i]["foot"]
                            for i in shown]
                buffers["no_reserve"] = score(times, ordinary, bounds, start, end, regional,
                                              direction=direction, joined=j)
            if reserves is not None:
                require([r["index"] for r in reserves] == list(range(shown[j]+1, shown[j]+1+len(reserves)))
                        and all(len(r["feet"]) == 4 for r in reserves), "incomplete restart displays")
                by_index = {r["index"]: r["feet"] for r in reserves}
                require(all(i in by_index for i, t in zip(shown[j+1:], times[j+1:]) if t+bounds[0] < end),
                        "missing visible restart display")
                buffers["reserves"] = []
                for n in range(4):
                    feet = [by_index[i][n] if i in by_index else samples[i]["foot"] for i in shown]
                    buffers["reserves"].append(score(times, feet, bounds, start, end, regional,
                                                     direction=direction, joined=j))
        if buffers["restart_800ms"] is not None:
            matched = buffers["restart_800ms"]
            windows = visible_intervals(times, shown, bounds, restart)
            matched["visible_intervals_ms"] = windows
            visible = range(min(w["first"] for w in windows), max(w["last"] for w in windows)+2)
            intervals = restart_intervals(frames, timing, visible, trace.get("pageWork"), minimum_us=0)
            if trace.get("timeline"):
                restart_dispatch(trace, timing, intervals)
            matched["visible_over_33_3_ms"] = [r for r in intervals if r["gap_ms"] > 33.3]
            matched["longest_visible"] = longest_visible(windows, intervals)
            if costs:
                for w in matched["longest_visible"]:
                    w["renderer"] = renderer_groups(costs[w["first"]+1:w["last"]+2])
            linked_feet = [samples[i]["foot"] for i in shown]
            completed = [frames[i][2] for i in shown]
            matched["caps"] = restart_caps(completed, times, linked_feet, clock, spread, restart, regional)
            matched["swap"] = restart_swap(completed, times, linked_feet, [links[i] for i in shown],
                                           clock, spread, restart, regional,
                                           observation=(panel["atUnixMs"], next((i for i in shown
                                               if samples[i].get("phase") == "projected"), None)))
            if trace.get("timeline") and trace.get("openingPaths"):
                matched["preview_window"] = preview_window(trace, timing, panel["atUnixMs"])
            matched["first_motion"] = first_motion_stages(
                trace, matched["caps"], shown, intervals, costs, clock, spread, restart, panel["atUnixMs"])
            matched["travel_bound"] = dict(
                displayed=restart_travel_bound(times, bounds, restart, regional, linked_feet),
                completed=restart_travel_bound(completed, clock, restart, regional, linked_feet))
            early_errors, displayed_errors = [], []
            matched["at_completion"] = restart_at_completion(
                frames, samples, shown, clock, restart, regional, direction, sample_errors=early_errors)
            matched["error"] = score(times, linked_feet, bounds, restart, restart+800, regional,
                                     direction=direction, sample_errors=displayed_errors)
            matched["completion_transitions"] = restart_transitions(displayed_errors, early_errors)
            if replay and replay.get("admission"):
                control = replay["cases"][replay["control"]]
                candidates = {}
                for name, rows in replay["cases"].items():
                    extra = 0 if name == replay["control"] else math.inf if name == "tail" else int(name[5:])
                    changes = admission_targets(control, rows, trigger, extra)
                    feet = replay_feet(samples, shown, trigger, rows)
                    join = trigger+len(rows)-1
                    require(samples[join].get("phase") == "joined" and "display_us" in links[join],
                            "missing linked admission return")
                    joined = shown.index(join) if join in shown else None
                    if joined is None:
                        require(join > shown[-1] and frames[join][2]+clock[0] > restart+800,
                                "unverified admission return outside sample window")
                    row = dict(changes=changes, join=join)
                    for label, stamps, uncertainty, original in (
                            ("completion", completed, clock, early_errors),
                            ("display", times, bounds, displayed_errors)):
                        errors = []
                        outcome = score(stamps, feet, uncertainty, restart, restart+800, regional,
                                        direction=direction, joined=joined, sample_errors=errors)
                        if not extra:
                            require(errors == original, "changed admission control")
                        row[label] = dict(error=outcome, transitions=restart_transitions(original, errors))
                    candidates[name] = row
                matched["admission"] = dict(control=replay["control"], candidates=candidates)
            preview = matched.get("preview_window")
            if preview and direction is not None and preview["index"] in shown:
                i = preview["index"]
                observed, callback = panel["atUnixMs"], frames[i][0]
                if (joins and shown[joins[0]] > i and samples[i].get("index") == 4 and frames[i-1][2] < observed
                        and not any(observed <= e["doneUnixMs"] <= callback
                                    for group in ("steps", "acks") for e in trace[group])):
                    projection = projection_start(
                        completed, linked_feet, clock, restart, regional, direction, shown.index(i),
                        joins[0], observed, callback, preview["path_ms"])
                    for miss in projection["fixed_windows"]:
                        miss["draws"] = [shown[k] for k in miss.pop("linked")]
                    matched["projection_start"] = projection
                    if "admission" in matched:
                        for name, row in matched["admission"]["candidates"].items():
                            feet = replay_feet(samples, shown, trigger, replay["cases"][name])
                            earlier = projection_start(completed, feet, clock, restart, regional,
                                                       direction, shown.index(i), joins[0], observed,
                                                       callback, preview["path_ms"])
                            row["earlier_projection"] = {
                                mode: arm["error"]["misses"] for mode, arm in earlier["rows"].items()}
                            row["first_draw_budget"] = first_draw_budget(
                                completed, feet, clock, restart, regional, shown.index(i), observed)
    # Preserve linked frame identity, work and order. Only shorten the
    # completion-to-presentation interval. This is a counterfactual schedule.
    caps = []
    for ticks in range(7):
        delay = ticks*1000/60
        earlier = [min(t, frames[i][2]+delay) for t, i in zip(times, shown)]
        report = measure(shown, earlier, bounds, bound=True)
        caps.append(dict(cap_ms=delay, p95_m=report["p95_m"], misses=report["misses"],
                         floor_misses=report["optimistic_floor"]["misses"]))
    return dict(mode="pose" if fallback is not None else "inline" if inline else "frame", pre_cut=pre_cut, deadlines=deadlines, backlog=backlog, buffers=buffers,
                projections=projections, capped_projections=capped, first_linked_ms=times[first_use]-receipt, spread_ms=spread, presentation_caps=caps,
                wait_ms=linked_frame[0]-receipt, work_ms=linked_frame[2]-linked_frame[0],
                presentation_ms=times[first_use]-linked_frame[2],
                trigger_linked=trigger in shown, trigger_cost_ms=frames[trigger][2]-receipt,
                paired_travel_m=combined, paired_budget_met=combined <= 4*1.4/60+.0001,
                linked_count=len(shown), corrected=measure(shown, times, bounds, bound=True),
                ordinary=measure(shown, times, bounds, True),
                draw_end=measure(indices, [frames[i][2] for i in indices], clock))


def visit(folder, entry=None, construction=None, channels=None, *, inline_cost=None, assets=None, restart_assets=None, approach_assets=None, operator_only=False, age_only=False, packets=False, replacements=False, limit_assets=None, early_only=False, pacing_assets=None, recorded_control=False, admission_assets=None, slot_assets=None):
    def read(name):
        return json.loads((folder/name).read_bytes())
    positions = read("positions-and-latency.json")
    for name in ("network-trace.json", "network-client.json", "region.log"):
        require(hashlib.sha256((folder/name).read_bytes()).hexdigest() == positions["files"][name],
                "changed draw input")
    wire = read("walk-bytes.json")
    if entry is None:
        script = Path(__file__).parent/"visit/route/walk-frame-gaps.mjs"
        replay_assets = limit_assets or slot_assets
        if replay_assets and len(replay_assets) == 3:
            source = replay_assets[2]
            control_sources(folder, source)
            script = source/"walk-frame-gaps.mjs"
        report, = json.loads(subprocess.check_output(["node", script, folder/"network-trace.json"]))
        entry = dict(trace=report["sha256"], observed=report["timeline"])
    require(wire["trace_sha256"] == entry["trace"] == positions["files"]["network-trace.json"]
            and wire["actor"] == positions["actor"], "different draw trace")
    trace = read("network-trace.json")
    clock = wire["host_minus_predictor_clock_ms"]
    start = positions["cut_removed_unix_ms"]
    client = read("network-client.json")
    press = client["presses"][-1]
    up = press["upAtUnixMs"]
    end = up+clock[0]
    if "observed" in entry:
        for name in ("region.log", "network-client.json"):
            require(hashlib.sha256((folder/name).read_bytes()).hexdigest() == positions["files"][name],
                    "changed camera input "+name)
    publications = {}
    steps, decisions = POSE["regional"](folder/"region.log", publications=publications)
    regional = [(at, foot) for (actor, _), (at, _, _, foot) in steps.items() if actor == wire["actor"]]
    if "observed" in entry:
        require(hashlib.sha256((folder/"network.json").read_bytes()).hexdigest() == positions["files"]["network.json"],
                "changed camera network profile")
        event = next(e for e in trace["privateOpenings"] if e["revision"] == "3")
        prefix = next(e for e in wire["private_openings"] if e["revision"] == 3)
        require(prefix["restart"] == int(event["restart"]) and prefix["applied"] == int(event["applied"])
                and prefix["tail"] == int(event["tail"]) and prefix["admitted_us"] == int(event["admittedUs"])
                and wire["network_sha256"] == positions["files"]["network.json"], "unverified camera receipt")
        pose = next((a for a in trace["acks"] if a["accepted"] and a["actor"] == event["actor"]
                     and a["session"] == event["session"] and int(a["seq"]) >= prefix["restart"]), None)
        require(pose and int(pose["previousApplied"])+1 == prefix["restart"], "missing restart pose")
        lead = pose["doneUnixMs"]-event["at"]
        late = prefix["applied"] >= prefix["restart"]
        require((late and lead <= 0 and pose["window"]["draining"] and pose["open"]
                 and pose["revision"] == event["revision"] and pose["ownerEpoch"] == event["epoch"])
                or (not late and lead >= 0 and prefix["applied"]+1 == prefix["restart"]),
                "inconsistent restart order")
        replay = replay_clocks(folder, assets, wire, event, pose) if assets else None
        if admission_assets:
            replay = replay_camera(folder, admission_assets, "--admission-travel")
        reserves = replay_camera(folder, restart_assets, "--restart-displays")["rows"] if restart_assets else None
        approach_rows = replay_camera(folder, approach_assets, "--approach-displays")["rows"] if approach_assets else None
        result = observed_scores(trace["walkFrames"], trace["walkDisplays"], entry["observed"],
                                 event["at"], clock, start, end, regional, fallback=pose if late else None,
                                 evidence=(trace, event, pose, steps), inline_cost=inline_cost, replay=replay,
                                 approach=(press["downAtUnixMs"]+clock[1], positions["cut_installed_unix_ms"]),
                                 direction=press["normalXZ"] if client["observer"].get("quality") else None,
                                 reserves=reserves, approach_rows=approach_rows, quality=client["observer"].get("quality"))
        if admission_assets:
            return dict(trace=entry["trace"], **result["buffers"]["restart_800ms"]["admission"])
        if result.get("buffers") and result["buffers"].get("renderer"):
            result["buffers"]["gestures"] = renderer_gestures(trace, client)
        if operator_only:
            require(client.get("movingOperator") and read("network.json").get("moving_operator"),
                    "missing moving operator visit")
            movement = result["deadlines"]["panel"]["first_step_unix_ms"]
            operator = moving_operator(trace, entry["observed"], client, steps, clock, movement,
                                             read("network.json").get("operator_quality"))
            if age_only or packets or replacements:
                audit = runpy.run_path(str(Path(__file__).with_name("audit-mirror-s5.py")))
                events = audit["read_server"](folder/"region.log")
                require(pose["packet"]["session"] == wire["session"], "wrong operator observer session")
                connection = pose["packet"]["read"]["connection"]
                age = operator_age(trace, operator, steps, clock, wire["session"], connection, events)
                if packets or replacements:
                    report = operator_packets(folder, trace, age, wire["session"], connection, events, clock,
                                            [positions["cut_installed_unix_ms"], start],
                                            (operator["actor"], wire["actor"], steps) if replacements else None)
                    if replacements:
                        return score_operator_replacements(report, operator, entry["observed"], steps, clock)
                    return report
                return age
            matched = result["buffers"]["restart_800ms"]
            if operator["buffer"] and matched:
                operator_peak_context(trace, client["movingOperator"], matched["longest_visible"],
                                      entry["observed"]["spread_us"]/1000)
            marks = trace["walkDisplays"]
            window = restart_window(trace, pose["headSeq"], up, operator["closing"]["index"])
            if recorded_control:
                projected = [i for i, mark in enumerate(marks) if mark.get("phase") == "projected"]
                require(projected and projected == list(range(projected[0], projected[-1]+1)),
                        "missing or discontinuous projection")
                windows = reserve_window(window, window["join"], entry["observed"], up, trace["walkFrames"])
                control = presentation_control(projected[0], window["last_open"], window["join"], windows, entry["observed"])
                if "fill" in result["deadlines"]["panel"]:
                    control["fill"] = result["deadlines"]["panel"]["fill"]
                return dict(control, trace=entry["trace"], reserve_window=windows)
            if slot_assets:
                travel = replay_camera(folder, slot_assets, "--return-travel")
                require(travel["files"]["network-trace.json"] == entry["trace"], "changed path timing trace")
                verify_fill_replay(result["deadlines"]["panel"], travel["opening"])
                report = opening_slots(trace, entry["observed"], travel["opening"])
                if "fill" in travel["opening"]:
                    report["opening"]["fill"] = travel["opening"]["fill"]
                if report["opening"]["mode"] == "idle":
                    report["savings"] = path_savings(trace, entry["observed"], report["batches"],
                                                     movement, regional, clock, matched)
                    setup = report["savings"].get("restart_setup")
                    if setup and "rig_work" in setup:
                        inputs, _ = camera_inputs(folder)
                        require("district-walkers" in inputs["scripts"], "missing district renderer")
                        setup["district_sha256"] = inputs["scripts"]["district-walkers"]
                        if trace.get("poseMode") == "shared":
                            require("passer-pose" in inputs["scripts"], "missing shared pose renderer")
                            setup["pose_sha256"] = inputs["scripts"]["passer-pose"]
                        if any("poseSamples" in (d.get("renderer") or {}) for d in trace["walkDisplays"]):
                            report["all_draw_poses"] = all_draw_poses(trace)
                return dict(trace=entry["trace"], **report)
            if pacing_assets:
                travel = replay_camera(folder, pacing_assets, "--preview-pacing")
                require(travel["files"]["network-trace.json"] == entry["trace"], "changed preview trace")
                opening_work(trace, travel["opening"])
                actor = operator["actor"]
                path = [(t, pos) for (who, _), (t, _, _, pos) in steps.items() if who == actor]
                return pacing_metrics(trace, entry["observed"], actor, path, clock, travel["pacing"])
            if early_only:
                opening = next(s for s in trace["states"] if s["source"] == "observe" and s["revision"] == event["revision"])
                early = early_misses(trace, entry["observed"], clock, start, end, regional, opening["atUnixMs"], event["at"])
                actor = client["movingOperator"]["actor"]
                positions = {tuple(p) for (who, _), (_, _, _, p) in steps.items() if who == actor}
                early["prior_views"] = prior_views(trace, entry["observed"], early["first"],
                                                   early["backlog"]["prior_pending_at_mark"], actor, positions)
                return early
            if limit_assets:
                travel = replay_camera(folder, limit_assets, "--return-travel")
                require(travel["files"]["network-trace.json"] == entry["trace"], "changed travel trace")
                def compare(key):
                    result_set = limit_windows(window, travel[key])
                    report = travel_scores(result_set, window, marks, entry["observed"],
                                           clock, start, end, regional, result["corrected"])
                    for candidate in report["limits"]:
                        candidate["reserve_window"] = reserve_window(window, candidate["join"], entry["observed"], up, trace["walkFrames"])
                    return report
                verify_fill_replay(result["deadlines"]["panel"], travel.get("opening", {}))
                combined = compare("limits")
                if "fill" in travel.get("opening", {}):
                    combined["fill"] = travel["opening"]["fill"]
                for key in ("projectionOnly", "returnOnly"):
                    separate = compare(key)
                    require(separate["limits"][0] == combined["limits"][0], "changed four-step control")
                    combined[key] = separate["limits"]
                usable = {d["index"] for key in ("limits", "projectionOnly", "returnOnly")
                          for row in combined[key] for d in row["reserve_window"] if d["possible"]}
                combined["restart_pipeline"] = [reserve_pipeline(i, entry["observed"], trace["walkFrames"], up)
                                                for i in sorted(usable)]
                control = combined["limits"][0]
                require(control["projection"] == control["returning"] == 4, "not a four-step control")
                combined["four_step_control"] = presentation_control(
                    control["draws"][0]["i"], combined["last_open"], control["join"],
                    control["reserve_window"], entry["observed"])
                combined["restart_chain"] = reserve_chain(usable, entry["observed"], trace["walkFrames"], up)
                if "opening" in travel:
                    combined["projection_deficit"] = projection_deficit(marks, travel["opening"])
                    deficit = combined["projection_deficit"]
                    if "slots" in travel and ("projectionTimers" in trace or
                                               max(deficit["ordinary_gap_m"], deficit["target_gap_m"]) >= .0001):
                        profiles = {}
                        capacity = projection_capacity(trace, entry["observed"], deficit, travel, profiles=profiles)
                        plans = []
                        for mode in ("guarded", "best"):
                            plan = capacity[mode]
                            if plan["threshold_slots"]:
                                plans.append((plan, "threshold_"))
                            for name in ("renderer_only", "known_target", "free_passers", "possibly_short", "short"):
                                if plan.get(name, {}).get("slots"):
                                    plans.append((plan[name], ""))
                        if profiles or plans or "preparation" in capacity:
                            data = dict(source=str(limit_assets[2]) if len(limit_assets) == 3 else None,
                                        schedules=[plan[prefix+"slots"] for plan, prefix in plans], profiles=profiles)
                            if "preparation" in capacity:
                                data["preparation"] = capacity["preparation"]["rows"]
                            data["eventClock"] = {key: entry["observed"][key] for key in ("main", "offset_us")}
                            data["eventClock"]["delays"] = WAKE_DELAYS
                            checked = replay_camera(folder, limit_assets[:2], "--projection-slots", data)
                            for delay, expected, actual in zip(WAKE_DELAYS, capacity.pop("_wake_records"),
                                                               checked["wakes"], strict=True):
                                require(actual == expected, f"different scheduler decisions at {delay} us")
                            require(checked["dispatchEvents"] == capacity["dispatch_events"],
                                    "different projection timer decisions")
                            for mode in profiles:
                                movement = checked["movement"][mode]
                                if mode == "guarded":
                                    score_projection_dispatch(capacity, movement, trace, entry["observed"],
                                                              travel["opening"], deficit)
                                for group in movement.values():
                                    for name in ("target", "ordinary"):
                                        choice = group[name]
                                        choice["visible"] = projection_visible(
                                            trace, entry["observed"], travel["opening"], deficit, mode, choice)
                                        if "control" in choice:
                                            image = choice["visible"]
                                            require(image and image["index"] == choice["control"]["index"]
                                                    and math.dist(image["foot"], choice.pop("visible_foot")) < 1e-8,
                                                    "different visible projection prefix")
                                            key = name+"_gap_m"
                                            choice["gain_m"] = choice["control"][key]-image[key]
                                            require(choice["gain_m"] >= -1e-8, "worse than visible control")
                                capacity[mode]["movement"] = movement
                            if "preparation" in capacity:
                                capacity["preparation"]["replay"] = checked["preparation"]
                                if "posePath" in checked:
                                    capacity["preparation"]["pose_path"] = checked["posePath"]
                            require(abs(checked["control"]["ordinary_gap_m"]-deficit["ordinary_gap_m"]) < .0001,
                                    "changed projection control gap")
                            for (plan, prefix), replay in zip(plans, checked["results"], strict=True):
                                plan[prefix+"replay"] = replay
                        combined["projection_capacity"] = capacity
                if "projectionTimers" in trace:
                    require("observed_timer" in combined.get("projection_capacity", {}),
                            "missing projection timer replay")
                    timer = Path(__file__).parent/"visit/route/walk-projection-timer.js"
                    require(read("network.json")["served_assets"].get("/route/walk-projection-timer.js") ==
                            hashlib.sha256(timer.read_bytes()).hexdigest(), "different served projection timer")
                return combined
            return dict(trace=entry["trace"], operator=operator, backlog=result["backlog"],
                        walker_full=result["buffers"]["full"], walker_quality=result["buffers"]["quality"],
                        walker_scale=result["buffers"]["scale"], walker_small=result["buffers"]["small"],
                        recovery=result["corrected"], renderer=result["buffers"]["renderer"],
                        panel=result["deadlines"]["panel"],
                        gestures=result["buffers"].get("gestures"),
                        restart_window=window,
                        restart_marks=sum(bool(s.get("restart")) for s in marks),
                        joins=sum(s.get("phase") == "joined" for s in marks),
                        restart_800ms=result["buffers"]["restart_800ms"],
                        preview=result["buffers"]["preview_restart"])
        if restart_assets:
            require(result["buffers"] and "reserves" in result["buffers"], "missing restart comparison")
        if "/route/walk-restart-view.js" in read("network.json")["served_assets"]:
            require(result["buffers"] and result["buffers"]["quality"] == "motion", "wrong live restart option")
            result["live_restart"] = live_restart(trace, entry["observed"], pose["headSeq"], up)
            neutral = next(s for s in trace["steps"] if s["doneUnixMs"] >= up and not s["forward"] and not s["right"])
            seq = int(neutral["seq"])
            ack = next(a for a in trace["acks"] if a["accepted"] and int(a["seq"]) >= seq)
            applied, _, _, stopped = steps[wire["actor"], seq]
            require(ack["actor"] == wire["actor"] and ack["session"] == event["session"]
                    and ack["doneUnixMs"]+clock[1] >= applied >= neutral["atUnixMs"]+clock[0],
                    "invalid stop acknowledgement")
            result["live_restart"].update(stop_sequence=seq,
                stop_applied_from_key_up_ms=[applied-up-c for c in reversed(clock)],
                stop_ack_from_key_up_ms=ack["doneUnixMs"]-up,
                stopped_error_m=horizontal(stopped, neutral["after"]))
            if restart_assets:
                require(result["buffers"]["reserves"][1]["misses"] == result["corrected"]["misses"],
                        "changed live restart score")
        panel = result["deadlines"]["panel"]
        movement = panel["first_step_unix_ms"]
        if client.get("movingOperator"):
            result["operator"] = moving_operator(trace, entry["observed"], client, steps, clock, movement,
                                             read("network.json").get("operator_quality"))
        revision = int(event["revision"])
        decision, opened = decisions[revision]
        require(opened and decision <= start <= movement, "wrong door decision time")
        panel.update(decision_ms=decision-movement, restored_ms=start-movement, published_ms=None)
        observation = next(s["atUnixMs"] for s in trace["states"] if s["source"] == "observe"
                           and s["revision"] == event["revision"])
        stream = opening_read(client, event, pose, observation)
        if "idleSetting" in trace:
            require(trace["idleSetting"] in (None, "50", "100") and
                    bool(trace["idleSetting"]) == bool(trace.get("idleFrames")), "inactive idle setting")
            result["district"] = district_freshness(trace, entry["observed"], press["downAtUnixMs"])
        if trace.get("idleFrames"):
            result["idle_approach"] = idle_approach(trace, entry["observed"], press["downAtUnixMs"], up)
        if "no_reserve" in result["pre_cut"]:
            result["live_approach"] = live_approach(trace, entry["observed"], press["downAtUnixMs"],
                                                   positions["cut_installed_unix_ms"], clock, observation)
            if approach_assets:
                require(result["pre_cut"]["reserves"][1]["misses"] == result["pre_cut"]["misses"],
                        "changed live approach score")
        panel["stream_requested_ms"] = [stream["requestedUnixMs"]+c-movement for c in clock]
        panel["stream_read_ms"] = [stream["readUnixMs"]+c-movement for c in clock]
        panel["read_to_observation_ms"] = observation-stream["readUnixMs"]
        if publications:
            published, opened = publications.get((event["door"], revision), (None, False))
            require(opened and decision <= published <= start, "unverified panel publication")
            panel["published_ms"] = published-movement
        if replay:
            reports = result["projections"]
            require(reports["delay0"] == reports["instantPrepared4"], "different zero-delay clocks")
            result["projection_control"] = replay["control"]
            result["direct_opening"] = replay["direct"]
            original = reports[replay["control"]]
            require(original["misses"] == result["corrected"]["misses"]
                    and original["after"]["misses"] == result["corrected"]["after"]["misses"]
                    and original["after"]["samples"] == result["corrected"]["after"]["samples"],
                    "camera replay changed control misses")
            result["extension_delays"] = [dict(lo=lo, hi=hi, **reports.pop("delay"+str(lo)))
                                          for lo, hi in replay["intervals"]]
        return dict(result, notice_lead_ms=lead)
    frames = trace["walkFrames"][entry["draws"]["first"]:]
    require(frames and all(f[1] <= f[2] for f in frames), "unordered draw endpoints")
    result = {}
    if "live" in entry:
        event = next(e for e in trace["privateOpenings"] if e["revision"] == "3")
        require(entry["live"]["event"] == event and wire["network_sha256"] == positions["files"]["network.json"],
                "different independent receipt")
        receipt = event["at"]
    else:
        receipt = trace["datagramReads"][entry["read"]]["readUnixMs"]
    for mode, data in entry["draws"]["result"].items():
        paths = data["paths"]
        n = len(paths["instant"])
        trigger = data.get("trigger")
        source = frames[:n-int(trigger is not None)]
        require(1 < n == len(source)+int(trigger is not None) and source[-1][1] > up
                and all(len(v) == n for v in paths.values()), "incomplete draw replay")
        report = dict(joined_ms=data["joinedMs"], first_use_ms=data["firstUseMs"])
        if mode.startswith("preview"):
            draws = {f[1]: i for i, f in enumerate(source)}
            previews = data.get("previews", [])
            for preview in previews:
                at = preview["draw"]
                panel = next(s for s in reversed(trace["states"]) if s["source"] == "observe" and s["atUnixMs"] < at)
                require(at in draws and (mode in ("previewLoss", "previewLoss4") or at <= receipt) and panel["available"]
                        and panel["open"] and panel["revision"] == "3" and 1 <= preview["index"] <= 4,
                        "invalid preview evidence")
                foot = trace["walkDisplays"][entry["draws"]["first"]+draws[at]]["foot"]
                require(all(horizontal(foot, path[draws[at]]) <= .10 for path in paths.values()),
                        "preview exceeds stationary allowance")
            report["preview_draws"] = len(previews)
        if trigger is not None:
            schedule, inserted, delays = trigger_schedule(source, receipt, trigger["cost"])
            require(schedule == trigger["schedule"] and inserted == trigger["index"]
                    and data["firstUseMs"] == 0, "different trigger schedule")
            report.update(cost_ms=trigger["cost"], next_delay_ms=delays[0],
                          delayed_frames=sum(d > 0 for d in delays))
            if trigger["cost"] == 0:
                report["budget"] = trigger_budget(source, inserted, receipt, paths["instant"], clock,
                                                 start, end, regional)
        else:
            schedule = [[f[1], f[2]] for f in source]
        for label, column in (("draw", 0), ("rendered", 1)):
            times = [f[column] for f in schedule]
            informed = None
            if data["firstUseMs"] is not None:
                i = next(i for i, f in enumerate(schedule) if f[0]-receipt == data["firstUseMs"])
                informed = times[i]
            report[label] = {key: score(times, feet, clock, start, end, regional, informed=informed)
                             for key, feet in paths.items()}
            if trigger is None:
                ordinary = [r["foot"] for r in trace["walkDisplays"][entry["draws"]["first"]:][:n]]
                report[label]["ordinary"] = score(times, ordinary, clock, start, end, regional)
            if informed is not None:
                count = report[label]["instant"]["samples"]
                report[label]["before_notice"] = dict(allowed=count-math.ceil(.95*count),
                    delay_ms=informed-receipt, misses={k: report[label][k]["before"] for k in paths})
        result[mode] = report
    report = dict(trace=entry["trace"], scores=result)
    if "timing" in entry:
        report["browser"] = browser_scores(entry, frames, receipt, clock, start, end, regional)
    require("offer" not in entry or construction is not None, "missing writer queue evidence")
    if construction is not None:
        require("timing" in entry, "carrier comparison requires browser timing")
        report["carrier"] = carrier_window(folder, trace, wire, positions, entry, construction)
    if channels is not None:
        require("offer" in entry and "independent" in entry, "missing independent fixture")
        report["independent"] = channel_comparison(entry, trace, frames, clock, start, end, regional, channels)
    return report


def camera_inputs(folder):
    """Match the S5 setup and the unchanged movement scripts across camera variants."""
    net = json.loads((folder/"network.json").read_bytes())
    require(net["complete"] and net["private_opening"] and net["walk_admission_hint"]
            and net["transport"] == "webtransport", "missing private WebTransport trial")
    served = (folder/"live-served.ndjson").read_bytes()
    require(hashlib.sha256(served).hexdigest() == net["served_sha256"], "changed camera asset log")
    events = [json.loads(line) for line in served.splitlines()]
    scripts = {}
    names = ["prediction", "shared", "walker", "client", "walk-drain-view"]
    if "/route/district-walkers.js" in net["served_assets"]:
        names.append("district-walkers")
    if "/route/passer-pose.js" in net["served_assets"]:
        names.append("passer-pose")
    for name in names:
        path = "/route/"+name+".js"
        digest = net["served_assets"][path]
        require({e["sha256"] for e in events if e["path"] == path} == {digest}, "mixed camera scripts")
        scripts[name] = digest
    variant = {key: scripts.pop(key) for key in ("client", "walk-drain-view")}
    common = {key: net[key] for key in ("profile", "server_sha256", "manifest_sha256", "launcher_sha256",
                                        "s5_profile_sha256", "network_helper_sha256", "walker_send_query")}
    if "operator_quality" in net:
        common["operator_quality"] = net["operator_quality"]
    return dict(common, scripts=scripts, moving_operator=net.get("moving_operator", False)), variant


def host_idle_samples(path):
    """Read three interval samples from vmstat 1 4, skipping the since-boot row."""
    lines = path.read_text().splitlines()
    require(len(lines) == 6 and lines[0].startswith("procs"), "expected vmstat 1 4")
    names = lines[1].split()
    require(names.count("id") == 1, "missing vmstat CPU idle column")
    values = []
    for line in lines[3:]:
        fields = line.split()
        require(len(fields) == len(names), "incomplete vmstat interval")
        idle = int(fields[names.index("id")])
        require(0 <= idle <= 100, "invalid vmstat CPU idle percentage")
        values.append(idle)
    return values


def restart_host_activity(path, restart_ms):
    """Keep all vmstat -t intervals possibly overlapping the first 800 ms."""
    zone = datetime.fromtimestamp(restart_ms/1000).astimezone()
    lines = path.read_text().splitlines()
    require(len(lines) >= 4 and lines[0].startswith("procs"), "expected timestamped vmstat")
    names = lines[1].split()
    require(names.count("id") == 1 and names[-1] == zone.tzname(), "wrong vmstat columns or timezone")
    previous = None
    idle = []
    rows = iter(lines[2:])
    for line in rows:
        if line == lines[0]:
            require(next(rows, "").split() == names, "changed vmstat columns")
            continue
        fields = line.split()
        require(len(fields) == len(names)+1, "incomplete timestamped interval")
        stamp = datetime.fromisoformat(" ".join(fields[-2:])).replace(tzinfo=zone.tzinfo).timestamp()*1000
        value = int(fields[names.index("id")])
        require(0 <= value <= 100, "invalid vmstat CPU idle percentage")
        if previous is None:
            require(stamp+1000 <= restart_ms, "missing vmstat start")
        else:
            require(previous <= stamp <= previous+2000, "discontinuous vmstat timestamps")
            # Each printed timestamp is truncated to a whole second.
            if previous < restart_ms+800 and stamp+1000 > restart_ms:
                idle.append(value)
        previous = stamp
    require(idle and previous >= restart_ms+800, "missing vmstat end")
    return idle


def compare_controls(roots, assets):
    """Compare two chronological four-step visits without inferring host isolation."""
    require(len(roots) == 2, "expected two four-step visits")
    rows = []
    for root in roots:
        folder = root/"trial"
        common, scripts = camera_inputs(folder)
        net = json.loads((folder/"network.json").read_bytes())
        sources = control_sources(folder, root/"control")
        trace = json.loads((folder/"network-trace.json").read_bytes())
        states = (folder/"door-states.json").read_bytes()
        require(hashlib.sha256(states).hexdigest() == net["states_sha256"], "changed door states")
        client = json.loads(states)
        require(common["moving_operator"] and client["mode"] == "page" and client["revision"] == 4,
                "missing completed moving-operator visit")
        inputs = dict(common, view=scripts, modules=sources["files"], probe=net["probe_sha256"],
                      region_log_filter=net["region_log_filter"],
                      browser=client["browser"], quality=client["observer"]["quality"],
                      render=trace["webgl"]["initial"], settings={k:trace.get(k) for k in (
                          "motionHold", "motionScale", "pathMode", "frozenSetting", "reuseClosed",
                          "previewSetting", "idleSetting")})
        if rows:
            require(inputs == reference, "changed four-step inputs")
            require(rows[-1]["end_ns"] < net["start_ns"], "overlapping or reversed four-step visits")
        else:
            reference = inputs
        travel = travel_limits(folder, (*assets, root/"control"))
        control = travel["four_step_control"]
        require(not control["swaps_ms"]["missing"], "incomplete four-step swap coverage")
        report, = json.loads(subprocess.check_output(
            ["node", root/"control/walk-frame-gaps.mjs", folder/"network-trace.json"]))
        observed = visit(folder, dict(trace=report["sha256"], observed=report["timeline"]))
        window = observed["buffers"]["restart_800ms"]
        projection = window.get("projection_start")
        if projection:
            pacing = replay_camera(folder, (*assets, root/"control"), "--preview-pacing")["pacing"]
            require(pacing.get("first") == control["first"] and pacing.get("arms") and all(
                arm["kept"] and arm["kept"][0]["index"] == control["first"] and arm["kept"][0]["gap_mm"] < .1
                for arm in pacing["arms"]), "missing verified four-step preview")
        matched = window["error"]
        require(matched["samples"] == 48 and observed.get("live_restart"), "incomplete restart window")
        monitor = root/"host-during.txt"
        restart_ms = observed["deadlines"]["panel"]["first_step_unix_ms"]
        phases = POSE["reduce"](assets[0], folder)["phases"]
        require([r["opening"] for r in phases] == [1, 3], "missing door crossing")
        rows.append(dict(folder=str(folder), start_ns=net["start_ns"], end_ns=net["probe_end_ns"],
                         network_sha256=sources["network_sha256"],
                         cpu_idle_before=host_idle_samples(root/"host-before.txt"),
                         cpu_idle_after=host_idle_samples(root/"host-after.txt"),
                         cpu_idle_near_restart=restart_host_activity(monitor, restart_ms) if monitor.exists() else None,
                         acknowledgements=[r["delivered_acks"] for r in phases],
                         matched_recovery=matched, first_gap_m=observed["live_restart"]["first_gap_m"],
                         at_completion=window["at_completion"],
                         completion_bound=window["travel_bound"]["completed"]["anchored"],
                         projection_start=projection,
                         completion_transitions=window["completion_transitions"],
                         recovery=travel["limits"][0]["camera"]["recovery"], control=control))
    before, after = [row["control"] for row in rows]
    return dict(inputs=reference, visits=rows,
                swap_change_ms={k:after["swaps_ms"][k]-before["swaps_ms"][k] for k in ("p50", "p95")},
                reserve_change=[b-a for a,b in zip(before["visible_before_release"], after["visible_before_release"])])


def successor_windows(rows):
    """Count each successor once, even when several deadlines share a draw."""
    if not rows:
        return None
    windows = {}
    for row in rows:
        dispatch = row.get("dispatch") or {}
        window = dispatch.get("input_window")
        if not window or dispatch.get("request_to_fire_ms") is None:
            return dict(excluded="incomplete callback chain or input coverage", index=row["index"])
        require(row["index"] not in windows, "duplicate successor draw")
        windows[row["index"]] = dict(window, holds=dispatch["holds"], deadlines=row["deadlines"],
                                     gap_ms=dispatch["between_callbacks_ms"], task_ms=dispatch["task_union_ms"])
    return dict(draws=windows, fits=[i for i, w in windows.items() if w["fits"]],
                totals_ms={key: sum(w[key] for w in windows.values())
                           for key in ("gap_ms", "task_ms", "after_prefix_ms", "uncovered_ms")})


def replay_commits(trace):
    """Count actual kinematic moves separately from closed fixed points."""
    mode = trace.get("replayMode")
    require(mode in (None, "kinematic") and (not mode or trace["reuseClosed"]), "invalid replay mode")
    offset = commits = reused = 0
    for ack in trace["acks"]:
        n = ack["replayCount"]
        require(type(n) is int and n >= 0 and (not n or ack["accepted"]), "invalid replay size")
        for step in trace["replays"][offset:offset+n]:
            if "kinematic" in step:
                require(mode and n > 1 and step["kinematic"] is True and not step.get("reused")
                        and step["ackSeq"] == ack["seq"], "unexpected kinematic commit")
                commits += 1
            if step.get("reused"):
                reused += 1
        offset += n
    require(offset == len(trace["replays"]), "unmatched replay rows")
    return dict(mode=mode or "world", steps=offset, commits=commits, reused=reused,
                other=offset-commits-reused)


def replay_overlap(trace, windows):
    """Compare adjacent accepted batches inside one successor gap, preserving all recorded events."""
    if not windows or "excluded" in windows:
        return None

    def scope(event):
        return tuple(event[k] for k in ("realm", "generation", "session", "actor"))

    def panel(event):
        return tuple(event[k] for k in ("ownerEpoch", "revision", "open", "available"))

    first = {(scope(step), int(step["seq"])): step for step in trace["steps"]}
    require(len(first) == len(trace["steps"]), "duplicate original input")
    batches = {}
    cursor = 0
    for ack in trace["acks"]:
        count = ack["replayCount"]
        require(type(count) is int and count >= 0 and (ack["accepted"] or not count), "invalid replay size")
        order = ack["window"]["ordinal"]
        require(order not in batches, "duplicate replay ordinal")
        batches[order] = ack, trace["replays"][cursor:cursor+count]
        cursor += count
    require(cursor == len(trace["replays"]), "unmatched replay rows")
    observations = [(name, e[start], e[end]) for name, start, end in (
        ("states", "atUnixMs", "atUnixMs"), ("sendCalls", "atUnixMs", "doneUnixMs"),
        ("openingPaths", "start", "end"), ("heldFrames", "at", "at"), ("idleFrames", "at", "at"))
        for e in trace.get(name, [])]
    total = 0
    costs = {kind: dict(steps=0, elapsed_ms=0) for kind in ("moving", "stationary", "reused")}
    pairs = []
    for index, window in windows["draws"].items():
        prior = None
        for ordinal in range(window["previous"]+1, window["current"]+1):
            if ordinal not in batches or not batches[ordinal][1]:
                prior = None
                continue
            ack, rows = batches[ordinal]
            base = int(ack["seq"])
            require(base+len(rows) == int(ack["headSeq"]), "unexpected replay head")
            foot = ack["feet"]
            for seq, row in enumerate(rows, base+1):
                source = first.get((scope(ack), seq))
                require(source and scope(row) == scope(ack) and int(row["ackSeq"]) == base
                        and int(row["seq"]) == seq and panel(source) == panel(row)
                        and source["window"]["ordinal"] < ordinal, "unmatched historical replay input")
                require(foot == row["before"] and ack["atUnixMs"] <= row["atUnixMs"] <= ack["doneUnixMs"],
                        "discontinuous replay input")
                end = rows[seq-base]["atUnixMs"] if seq < base+len(rows) else ack["doneUnixMs"]
                require(end >= row["atUnixMs"], "unordered replay steps")
                kind = "stationary" if foot == row["after"] else "moving"
                if row.get("reused"):
                    require(kind == "stationary" and row["open"] is False and seq > base+1
                            and rows[seq-base-2]["before"] == foot, "invalid fixed point reuse")
                    kind = "reused"
                costs[kind]["steps"] += 1
                costs[kind]["elapsed_ms"] += end-row["atUnixMs"]
                foot = row["after"]
            require(foot == ack["after"], "unexpected replay result")
            total += len(rows)
            if prior and scope(prior[0]) == scope(ack) and panel(prior[0]) == panel(ack):
                old, history = prior
                require(old["headSeq"] == ack["headSeq"] and old["seq"] == ack["previousApplied"]
                        and base >= int(old["seq"]), "changed adjacent replay history")
                same = [a["before"] == b["before"] and a["after"] == b["after"]
                        for a, b in zip(history[-len(rows):], rows, strict=True)]
                suffix = next((i for i, match in enumerate(reversed(same)) if not match), len(rows))
                between = sorted({name for name, start, end in observations
                                  if start <= ack["atUnixMs"] and end >= old["doneUnixMs"]})
                pairs.append(dict(draw=index, previous=old["seq"], applied=ack["seq"], repeated=len(rows),
                                  reused=sum(bool(r.get("reused")) for r in rows), exact=sum(same),
                                  exact_suffix=suffix, intervening=between))
            prior = ack, rows
    return dict(steps=total, costs=costs, pairs=pairs,
                totals={key: sum(pair[key] for pair in pairs)
                        for key in ("repeated", "reused", "exact", "exact_suffix")})


def pose_visit_metrics(slots, observed, shared):
    """Check actual playback across the whole trace and the scored restart."""
    setup = slots["savings"]["restart_setup"]
    for window in (slots["all_draw_poses"], setup):
        work = window["rig_work"]
        require(work["mode"] == "far-20hz-offscreen" and work["players"]["evaluations"] == window["draws"]
                and work["passers"]["evaluations"] > 0, "missing walking pose coverage")
        require(work.get("pose_mode") == ("shared" if shared else None)
                and work.get("shared_evaluations", 0) == (work["passers"]["evaluations"] if shared else 0),
                "mixed passer playback")
    error = observed["buffers"]["restart_800ms"]["error"]
    display = slots["savings"]["display"]["recorded"]
    require(observed.get("live_restart") and error["samples"] == 48
            and all(error[key] == display[key] for key in ("samples", "misses", "p95_m")),
            "unmatched restart displays")
    clips = setup["clips"]["passers"]
    count = setup["rig_work"]["passers"]["evaluations"]
    require(sum(c["evaluations"] for c in clips.values()) == count, "missing restart pose timings")
    pose_ms = sum(c["total_ms"] for c in clips.values())
    district = setup["stages_ms"]["district"]
    return dict(mode="shared" if shared else "mixer", trace=slots["trace"],
                evaluations=slots["all_draw_poses"]["rig_work"]["passers"]["evaluations"],
                restart_draws=setup["draws"], restart_evaluations=count, clips=clips,
                pose_ms=pose_ms, us_per_pose=1000*pose_ms/count,
                district_ms=district, district_ms_per_draw=district["total"]/setup["draws"],
                display=error, free_passer_poses=slots["savings"].get("free_passer_poses"),
                successor_windows=successor_windows(slots["savings"].get("successors", {}).get("draws")),
                post_input_path=slots["savings"].get("successors", {}).get("post_input_path"))


def collision_profile(folder, assets, trace, row):
    """Time the exact nonempty replay batches selected by the successor analysis."""
    overlap = row["replay_overlap"]
    require(overlap and overlap["steps"], "missing successor replays")
    windows = row["successor_windows"]["draws"].values()
    selected = [a for a in trace["acks"] if a["replayCount"] and any(
        w["previous"] < a["window"]["ordinal"] <= w["current"] for w in windows)]
    target = [a["seq"] for a in selected]
    require(len(target) == len(set(target)), "ambiguous confirmation sequence")
    script = Path(__file__).parent/"visit/route/check-walk-starts.mjs"
    profile = json.loads(subprocess.check_output([
        "node", script, *assets, folder, "--confirmation-replay", ",".join(target),
        "--collision-stages", "--kinematic"]))
    require(profile["files"]["network-trace.json"] == row["trace"]
            and profile["files"]["network.json"] == hashlib.sha256((folder/"network.json").read_bytes()).hexdigest()
            and profile["enabled"] == trace["reuseClosed"], "changed collision replay inputs")
    require([(r["seq"], r["steps"]) for r in profile["rows"]] ==
            [(a["seq"], a["replayCount"]) for a in selected], "wrong collision batches")
    expected = {k: v["steps"] for k, v in overlap["costs"].items() if v["steps"]}
    for mode in ("stages", "kinematic"):
        require({k: v["steps"] for k, v in profile[mode].items()} == expected,
                "changed collision step coverage")
    return profile


def verify_replay_batches(folder, assets, trace, row):
    """Check all multiple-input batches, including approaches outside restart."""
    report = replay_camera(folder, assets, "--replay-batches")
    commits = row["replay_commits"]
    require(report["files"]["network-trace.json"] == row["trace"]
            and report["enabled"] == trace["reuseClosed"], "changed batch replay inputs")
    rows = report["rows"]
    require([(r["seq"], r["steps"]) for r in rows] ==
            [(a["seq"], a["replayCount"]) for a in trace["acks"] if a["replayCount"] > 1],
            "missing multiple-input replay")
    require(sum(r.get("commits", 0) for r in rows) == commits["commits"]
            and sum(r["hits"] for r in rows) == commits["reused"], "changed replay commits")
    return dict(batches=len(rows), steps=sum(r["steps"] for r in rows))


def presentation_coverage(folder, trace):
    """Count verified links without inferring any unobserved display time."""
    script = Path(__file__).parent/"visit/route/walk-frame-gaps.mjs"
    report, = json.loads(subprocess.check_output(["node", script, folder/"network-trace.json"]))
    files = json.loads((folder/"positions-and-latency.json").read_bytes())["files"]
    require(report["sha256"] == files["network-trace.json"]
            and hashlib.sha256((folder/"network.json").read_bytes()).hexdigest() == files["network.json"],
            "changed presentation evidence")
    timeline = report["timeline"]
    links = timeline["presented"]
    require(len(links) == len(trace["walkFrames"]) == len(trace["walkDisplays"]) > 0,
            "incomplete presentation marks")
    return presentation_counts(links, timeline["submission"], report["sha256"])


def presentation_counts(links, summary, digest):
    """Distinguish linked marks from unique, ordered display feedback."""
    stamps = [link["display_us"] for link in links if "display_us" in link]
    counts = dict(marks=len(links), linked=len(stamps), complete=sum("pipeline" in link for link in links))
    require(all(summary[k] == v for k, v in counts.items()) and all(
        link["index"] == i and ("pipeline" not in link or "display_us" in link)
        and ("pipeline" in link) != ("missing" in link) for i, link in enumerate(links)),
        "inconsistent presentation coverage")
    missing = {}
    for link in links:
        if "missing" in link:
            reason = link.get("display_failure", link["missing"])
            missing[reason] = missing.get(reason, 0)+1
    return dict(counts, missing=missing, trace=digest,
                ordered=all(left < right for left, right in zip(stamps, stamps[1:])))


def compare_poses(roots, assets, *, collisions=False, kinematics=False, presentation=False, coverage=False, opaque=False):
    """Vary playback, replay commits or presentation on one chronological build."""
    require(len(roots) >= 2, "expected at least two visits")
    presentation = presentation or coverage or opaque
    rows = []
    pose_digest = None
    for root in roots:
        folder = root/"trial"
        common, view = camera_inputs(folder)
        net = json.loads((folder/"network.json").read_bytes())
        states = (folder/"door-states.json").read_bytes()
        require(hashlib.sha256(states).hexdigest() == net["states_sha256"], "changed door states")
        client = json.loads(states)
        require(common["moving_operator"] and client["mode"] == "page" and client["revision"] == 4,
                "missing completed moving-operator visit")
        trace = json.loads((folder/"network-trace.json").read_bytes())
        shared = trace["poseMode"] == "shared"
        commits = replay_commits(trace)
        if kinematics and commits["mode"] == "kinematic":
            require(commits["commits"] > 0, "missing kinematic work")
        served = net["served_assets"].copy()
        events = map(json.loads, (folder/"live-served.ndjson").read_bytes().splitlines())
        require({(event["path"], event["sha256"]) for event in events} == set(served.items()),
                "mixed pose trial assets")
        module = served.pop("/route/passer-pose.js", None)
        require(bool(module) == shared and common["scripts"].pop("passer-pose", None) == module,
                "wrong pose module")
        if shared:
            require(pose_digest in (None, module), "changed pose module")
            pose_digest = module
        settings = {k: trace[k] for k in ("motionHold", "motionScale", "pathMode", "frozenSetting",
                                          "reuseClosed", "previewSetting", "idleSetting", "webgl")}
        if presentation:
            settings["webgl"] = presentation_evidence(trace, opaque=opaque)
            if opaque:
                opacity = opacity_evidence(trace)
                settings["opacity_size"] = [opacity["width"], opacity["height"]]
        else:
            settings["presentationMode"] = trace.get("presentationMode")
        if kinematics or presentation:
            settings["poseMode"] = trace["poseMode"]
        if not kinematics:
            settings["replayMode"] = commits["mode"]
        inputs = dict(common, view=view, served=served, probe=net["probe_sha256"],
                      region_log_filter=net["region_log_filter"], browser=client["browser"],
                      quality=client["observer"]["quality"], settings=settings)
        if rows:
            require(inputs == reference, "changed pose trial inputs")
            require(rows[-1]["end_ns"] < net["start_ns"], "overlapping or reversed pose visits")
            if presentation:
                require(rows[-1]["presentation_mode"] != trace["presentationMode"], "expected alternating presentation")
            elif kinematics:
                require(rows[-1]["replay_commits"]["mode"] != commits["mode"], "expected alternating commits")
            else:
                require((rows[-1]["mode"] == "shared") != shared, "expected alternating playback")
        else:
            reference = inputs
        if coverage or opaque:
            feedback = presentation_coverage(folder, trace)
            if opaque:
                feedback["opacity"] = opacity
            if coverage:
                rows.append(dict(feedback, presentation_mode=trace["presentationMode"],
                                 folder=str(folder), start_ns=net["start_ns"], end_ns=net["probe_end_ns"]))
                continue
            require(feedback["complete"] == feedback["marks"] and feedback["ordered"],
                    "incomplete or unordered opaque display coverage")
        observed = visit(folder)
        slots = visit(folder, operator_only=True, slot_assets=assets)
        row = pose_visit_metrics(slots, observed, shared)
        row["replay_commits"] = commits
        row["resumed_pipeline"] = observed["live_restart"]["resumed_pipeline"]
        if presentation:
            row["presentation_mode"] = trace["presentationMode"]
            if opaque:
                row["feedback"] = feedback
            pipeline = row["resumed_pipeline"]
            require(pipeline.get("draws") and pipeline["chain"].get("candidates"), "missing presentation chain")
            if opaque:
                for draw in pipeline["transition"]:
                    if draw["phase"] in ("returning", "joined"):
                        gap = draw.get("return_gap")
                        require(gap and gap["cap_m"] is not None and gap["cap_m"] <= 4*1.4/60+.0001,
                                "missing four-step return evidence")
        row["replay_overlap"] = replay_overlap(trace, row["successor_windows"])
        if kinematics:
            row["verified_replays"] = verify_replay_batches(folder, assets, trace, row)
        if collisions:
            row["collision_profile"] = collision_profile(folder, assets, trace, row)
        monitor = root/"host-during.txt"
        restart = observed["deadlines"]["panel"]["first_step_unix_ms"]
        rows.append(dict(row, folder=str(folder), start_ns=net["start_ns"], end_ns=net["probe_end_ns"],
                         cpu_idle_before=host_idle_samples(root/"host-before.txt"),
                         cpu_idle_after=host_idle_samples(root/"host-after.txt"),
                         cpu_idle_near_restart=restart_host_activity(monitor, restart) if monitor.exists() else None))
    return dict(inputs=reference, pose_sha256=pose_digest, visits=rows)


def compare_idle(folders, assets):
    """Compare a matched three-way sweep or one or two opposing pairs."""
    require(len(folders) in (2, 3, 4), "expected idle pairs or a sweep")
    rows = []
    for folder in folders:
        common, scripts = camera_inputs(folder)
        net = json.loads((folder/"network.json").read_bytes())
        report = visit(folder, approach_assets=assets, restart_assets=assets)
        require(report.get("live_approach") and report.get("live_restart")
                and report["buffers"]["quality"] == "motion", "missing live reserves")
        inputs = dict(common, probe=net["probe_sha256"], full=report["buffers"]["full"],
                      reserve=net["served_assets"]["/route/walk-restart-view.js"])
        if not rows:
            reference = inputs
        if len(folders) == 3:
            require("district" in report, "missing district capture")
            require("/route/district-walkers.js" in net["served_assets"], "missing district renderer")
        require(reference == inputs, "changed idle trial inputs")
        if rows:
            require(rows[-1]["end_ns"] < net["start_ns"], "overlapping or repeated idle visits")
        idle = report.get("idle_approach")
        require(idle is None or idle["skipped"] > 0, "no verified idle skip")
        rows.append(dict(folder=str(folder), start_ns=net["start_ns"], end_ns=net["probe_end_ns"],
                         scripts=scripts, idle=idle, district=report.get("district"), approach=report["live_approach"],
                         pre_cut=report["pre_cut"], recovery=report["corrected"],
                         restart=report["live_restart"], matched=report["buffers"]["restart_800ms"]))
    order = [r["idle"].get("interval_ms", 100) if r["idle"] else 0 for r in rows]
    if len(rows) == 3:
        require(sorted(order) == [0, 50, 100], "expected all three idle settings")
        require(rows[0]["scripts"] == rows[1]["scripts"], "different page scripts in idle sweep")
    else:
        require(order[0] != order[1] and (len(order) == 2 or order[2:] == order[1::-1]),
                "expected opposing idle settings and reversed repeat")
    require(rows[-1]["scripts"] == rows[-2]["scripts"], "different page scripts in final idle pair")
    return dict(inputs=reference, same_first_scripts=rows[0]["scripts"] == rows[1]["scripts"], visits=rows)


def compare_reuse(folders, assets, *, frozen=False):
    """Match fixed-point replay trials and verify every reported reuse against ordinary physics."""
    require(len(folders) in (2, 4), "expected one or two closed replay pairs")
    visits = []
    for folder in folders:
        common, scripts = camera_inputs(folder)
        net = json.loads((folder/"network.json").read_bytes())
        replay = replay_camera(folder, assets, "--closed-replays")
        report = visit(folder, approach_assets=assets, restart_assets=assets)
        require(report.get("live_approach") and report.get("live_restart") and not report.get("idle_approach")
                and report["buffers"]["quality"] == "motion", "wrong closed replay controls")
        inputs = dict(common, view=scripts, probe=net["probe_sha256"], full=report["buffers"]["full"],
                      reserve=net["served_assets"]["/route/walk-restart-view.js"])
        if visits:
            require(inputs == reference and visits[-1]["end_ns"] < net["start_ns"],
                    "changed inputs or overlapping closed replay visits")
        else:
            reference = inputs
        matched = report["buffers"]["restart_800ms"]
        require(matched and all(r["dispatch"] and r["dispatch"]["request_to_fire_ms"] is not None
                                for r in matched["over_33_3_ms"]+matched["visible_over_33_3_ms"]), "unlinked restart request")
        batches = [r for r in replay["rows"] if r["revision"] == "3" and r["eligible"]]
        enabled = replay["enabled"]
        require(type(enabled) is bool and batches and all(0 < r["eligible"] < r["steps"]
                and r["hits"] == (r["eligible"] if enabled else 0) for r in batches), "unverified closed sweep")
        backlog = report["backlog"]
        require(bool(net.get("moving_operator")) == bool(report.get("operator")),
                "moving operator capture mismatch")
        if report.get("operator"):
            require(report["operator"]["returning"]["changes"] > 0, "missing submitted operator motion")
        if frozen:
            require(enabled and backlog.get("frozen_ms") in (33, 60, 120) and
                    backlog["held"] > backlog["preview_held"], "inactive frozen refresh")
        visits.append(dict(folder=str(folder), enabled=enabled, end_ns=net["probe_end_ns"],
                           operator=report.get("operator"), frozen_ms=backlog.get("frozen_ms"), previews=backlog.get("previews"),
                           held=backlog.get("held"), opening=backlog.get("opening"),
                           approach=report["live_approach"], preview=report["buffers"]["preview_restart"],
                           evidence=report["backlog"]["evidence"], panel=report["deadlines"]["panel"],
                           batches=batches, elapsed_ms=sum(r["elapsed_ms"] for r in batches),
                           steps=sum(r["steps"] for r in batches), reused=sum(r["hits"] for r in batches),
                           pre_cut=report["pre_cut"], recovery=report["corrected"], matched=matched))
    if frozen:
        settings = [v["frozen_ms"] for v in visits]
        require(120 in settings[:2], "missing 120 ms control")
    else:
        require(len({v["frozen_ms"] for v in visits}) == 1, "changed frozen refresh")
        settings = [v["enabled"] for v in visits]
    require(settings[0] != settings[1], "repeated closed replay setting")
    require(len(settings) == 2 or settings[2:] == settings[1::-1], "reverse the closed replay settings")
    return dict(inputs=reference, visits=visits)


def path_task_slots(start, end, tasks, page, spread, work):
    """Bound uninterrupted openings in the page thread, in integer microseconds."""
    require(start <= end and 0 <= spread <= 1000 and work > 0, "invalid path slot interval")
    require(all(a <= b for a, b in tasks+page), "negative path task")
    tasks = [(a, b) for a, b in tasks if a < b and a-spread < end and b+spread > start]
    page = [(a, b) for a, b in page if a < end and b > start]

    def measure(shift, margin=0):
        occupied = page+[(a+shift-margin, b+shift+margin) for a, b in tasks]
        cursor, holes = start, []
        for a, b in sorted(occupied):
            if b <= cursor or a >= end or a == b:
                continue
            if cursor < a:
                holes.append((cursor, a))
            cursor = max(cursor, b)
        if cursor < end:
            holes.append((cursor, end))
        lengths = sorted((b-a for a, b in holes), reverse=True)
        longest = lengths[0] if lengths else 0
        result = dict(total_ms=sum(lengths)/1000, longest_ms=longest/1000,
                      fits=longest >= work, fragments=len(holes), two_largest_ms=sum(lengths[:2])/1000)
        if margin == spread and shift == 0:
            result["start_ranges_ms"] = [[(a-start)/1000, (b-work-start)/1000]
                                         for a, b in holes if b-a >= work]
            # Keep order. For each second slot, the largest preceding slot
            # covers every shorter first chunk that an earlier slot could run.
            ranges, prior = [], 0
            for a, b in holes:
                duration = b-a
                if prior+duration >= work and prior:
                    ranges.append([max(0, work-duration)/1000, min(work, prior)/1000])
                prior = max(prior, duration)
            result["first_chunk_ranges_ms"] = ranges
        return result

    # Keep one clock offset for every task. Shrinking individual tasks
    # independently would invent gaps between adjacent short tasks.
    best = max((measure(delta) for delta in range(-spread, spread+1)), key=lambda r:r["longest_ms"])
    return dict(conservative=measure(0, spread), aligned=measure(0), best_contiguous=best)


def pending_path_window(events, span, previous, callback, ready, tasks, page, spread):
    """Measure the final frame gap while an idle request is still outstanding."""
    event = next((e for e in reversed(events) if round(e["at"]*1000) <= callback), None)
    if not event or event["status"] != "requested":
        return None
    requested = round(event["at"]*1000)
    extension = round(span["start"]*1000)
    require(event["index"] <= span["index"] and previous <= callback <= extension,
            "inconsistent idle request window")
    row = dict(request_index=event["index"], request_ordinal=event["ordinal"],
               callback_ms=(callback-requested)/1000, extension_ms=(extension-requested)/1000)
    if ready is None:
        return row
    start = max(previous, ready, requested)
    duration = round(span["end"]*1000)-extension
    slots = path_task_slots(start, callback, tasks, page, spread, duration)
    row.update(eligible_ms=(start-requested)/1000, available_ms=(callback-start)/1000,
               slots=slots, within_four=span["to"]-span["from"] <= 4)
    return row


def ordered_path_display(completed, displayed, clock, spread, restart, interval, *, queued=False, floors=None):
    """Keep all pre-restart displays fixed, optionally advancing queued images."""
    require(len(completed) == len(displayed) and interval > 0 and spread >= 0
            and all(a < b for stamps in (completed, displayed) for a, b in zip(stamps, stamps[1:])),
            "invalid path presentation order")
    shifted = []
    if floors is not None:
        require(len(floors) == len(displayed) and all(f <= t for f, t in zip(floors, displayed)),
                "invalid path presentation floor")
    for i, (done, shown) in enumerate(zip(completed, displayed)):
        require(done <= shown+spread, "path display before completion")
        earliest = restart-clock[0]+spread+.001
        if not i or shown <= earliest or (not queued and done+clock[0] <= restart):
            shifted.append(shown)
            continue
        # Never stretch a shorter recorded interval. Leave the full clock
        # spread after completion when advancing a presentation.
        spacing = min(interval, shown-displayed[i-1])
        floor = done if floors is None else floors[i]
        shifted.append(min(shown, max(earliest, floor, done+spread, shifted[-1]+spacing)))
    return shifted


def chain_swap_budget(links, first, last, deadline):
    """Keep earlier feedback, receipt and draw costs. Submit at the mark and remove waits."""
    anchor = links[first-1]["display_us"] if first else 0
    def finish(cap):
        end = anchor
        for i in range(first, last+1):
            link = links[i]
            p = link["pipeline"]
            ready = link["mark_us"]+p["receive_us"]
            end = max(end, ready)+p["draw_us"]+min(p["swap_us"], cap)
        return end
    high = max(links[i]["pipeline"]["swap_us"] for i in range(first, last+1))
    def budget(limit):
        # A tie can still show the previous foot.
        lo, hi = -1, high+1
        while hi-lo > 1:
            mid = (lo+hi)//2
            if finish(mid) < limit:
                lo = mid
            else:
                hi = mid
        return None if lo < 0 else lo/1000
    return dict(guaranteed_ms=budget(deadline[0]), optimistic_ms=budget(deadline[1]),
                zero_swap_us=finish(0), measured_swap_us=finish(high))


def submission_evidence(trace, timing, index, restart, sample, clock, advance_ms):
    """Keep earlier images fixed, then replay from the last empty compositor queue."""
    links = timing["presented"]
    link, previous = links[index], links[index-1]
    pipe = link["pipeline"]
    mark, submit = link["mark_us"], pipe["submit_us"]
    offset, spread = timing["offset_us"], timing["spread_us"]
    deadline = restart+sample*1000/60
    pid, tid = map(int, timing["main"].split(":"))
    page = [e for e in trace["timeline"]["events"] if (e["pid"], e["tid"]) == (pid, tid)]
    callbacks = [e for e in page if e["name"] == "FireAnimationFrame" and e["ph"] == "X"
                 and e["ts"] <= mark <= e["ts"]+e["dur"]]
    require(len(callbacks) == 1, "ambiguous submission callback")
    callback_end = callbacks[0]["ts"]+callbacks[0]["dur"]
    require(mark <= callback_end <= submit, "callback ends after submission")
    tasks = sorted((e["ts"], e["ts"]+e["dur"]) for e in page
                   if e["name"] == "RunTask" and e["ph"] == "X")
    busy, cursor = 0, callback_end
    for a, b in tasks:
        busy += max(0, min(b, submit)-max(a, cursor))
        cursor = max(cursor, b)
    frames = trace["walkFrames"]
    pipeline = reserve_pipeline(index, timing, frames, deadline)
    require("phases" in pipeline, "missing earlier submission stages")
    chain = reserve_chain({index}, timing, frames, deadline)
    def lateness(stamp):
        return [(stamp+offset+delta)/1000+c-deadline for delta, c in zip((-spread, spread), clock)]
    if "first" in chain:
        limits = [(deadline-clock[1])*1000-offset-spread, (deadline-clock[0])*1000-offset+spread]
        budget = chain_swap_budget(links, chain["first"], index, limits)
        for key in ("zero_swap", "measured_swap"):
            budget[key+"_late_ms"] = lateness(budget.pop(key+"_us"))
        chain["swap_cap"] = budget
    proposed = submit-advance_ms*1000
    require(previous["pipeline"]["submit_us"] <= submit, "unordered submissions")
    earlier = [l["display_us"] for l in links[:index] if "display_us" in l]
    return dict(index=index, sample=sample, deadline_ms=sample*1000/60,
                completion_to_mark_ms=(mark+offset)/1000-frames[index][2],
                mark_to_callback_end_ms=(callback_end-mark)/1000,
                callback_end_to_submit_ms=(submit-callback_end)/1000,
                page_task_overlap_ms=busy/1000, pipeline=pipeline,
                previous_display_late_ms=lateness(previous["display_us"]),
                submission_late_ms=lateness(submit), advance_ms=advance_ms,
                proposed_late_ms=lateness(proposed),
                after_callback_and_previous_submission=proposed >= max(callback_end, previous["pipeline"]["submit_us"]),
                proposed_pending=sum(t > proposed for t in earlier), chain=chain)


def serial_cap_ranges(schedule, limit, feet, bounds, restart, regional):
    """Partition integer swap caps where ownership of a 60 Hz sample changes."""
    cache = {}
    def stamps(cap):
        if cap not in cache:
            cache[cap] = schedule(cap)
        return cache[cap]
    cuts = {0, limit+1}
    domain = range(limit+1)
    for j, (early, late) in enumerate(zip(stamps(0), stamps(limit), strict=True)):
        require(early <= late, "nonmonotone swap timing")
        for i in range(48):
            at = restart+i*1000/60
            # score() includes both possible owners at exact equality.
            for edge, search in ((at-bounds[1], bisect_left), (at-bounds[0], bisect_right)):
                if early <= edge <= late:
                    cuts.add(search(domain, edge, key=lambda cap: stamps(cap)[j]))
    rows = []
    ordered = sorted(cuts)
    for lo, stop in zip(ordered, ordered[1:]):
        result = score(stamps(lo), feet, bounds, restart, restart+800, regional)
        require(result["samples"] == 48, "incomplete serial restart grid")
        pair = dict(misses=result["misses"], p95_m=result["p95_m"])
        if rows and rows[-1]["error"] == pair:
            rows[-1]["last_us"] = stop-1
        else:
            rows.append(dict(first_us=lo, last_us=stop-1, error=pair))
    return rows


def submission_delays(trace, timing, ids):
    """Bound submission by the end of the animation callback containing each mark."""
    pid, tid = map(int, timing["main"].split(":"))
    callbacks = [(e["ts"], e["ts"]+e["dur"]) for e in trace["timeline"]["events"]
                 if (e["pid"], e["tid"]) == (pid, tid) and e["ph"] == "X" and e["name"] == "FireAnimationFrame"]
    delays = dict(callback={}, recorded={})
    for i in ids:
        link = timing["presented"][i]
        mark = link["mark_us"]
        ends = [b for a, b in callbacks if a <= mark <= b]
        delay = link["pipeline"]["to_submit_us"]
        if len(ends) != 1 or ends[0]-mark > delay:
            return dict(excluded="missing or ambiguous callback before submission", index=i)
        delays["callback"][i] = ends[0]-mark
        delays["recorded"][i] = delay
    return delays


def serial_display(previous, ready, draw, swap, spacing, earliest):
    return max(earliest, previous+spacing, max(ready, previous)+draw+swap)


def serial_path_grid(links, ids, feet, bounds, restart, regional, offset, advance=None, delays=None,
                     *, constraints=None, omit_receive=(), omit_draw=(), following=None):
    """Retain receipt and draw cost, serialize swaps and respect the selected submission delays."""
    advance = advance or {}
    require(len(ids) == len(feet) > 1 and all(i in ids[1:] and v >= 0 for i, v in advance.items()),
            "invalid serial path advance")
    anchor = links[ids[0]]["display_us"]
    prior = anchor
    submitted = links[ids[0]]["pipeline"]["submit_us"]
    stages = []
    for i in ids[1:]:
        link = links[i]
        p = link["pipeline"]
        draw_start = p["submit_us"]+p["receive_us"]+p["wait_draw_us"]
        require(draw_start+p["draw_us"]+p["swap_us"] == link["display_us"]
                and p["submit_us"] == link["mark_us"]+p["to_submit_us"]
                and min(p[k+"_us"] for k in ("to_submit", "receive", "wait_draw", "draw", "swap")) >= 0,
                "inconsistent serial pipeline")
        if draw_start < prior:
            return dict(excluded="overlapping compositor work", index=i)
        mark = link["mark_us"]-advance.get(i, 0)
        require(mark > links[i-1]["mark_us"], "path work crosses previous mark")
        delay = 0 if delays is None else delays[i]
        require(0 <= delay <= p["to_submit_us"], "invalid serial submission delay")
        submitted = max(submitted, mark+delay)
        receive = 0 if i in omit_receive else p["receive_us"]
        draw = 0 if i in omit_draw else p["draw_us"]
        stages.append((submitted+receive, draw, p["swap_us"],
                       min(1000000/60, link["display_us"]-prior)))
        prior = link["display_us"]
    require(stages and all(s[3] > 0 for s in stages), "unordered serial display")
    earliest = (restart-bounds[0])*1000-offset+1
    def schedule(cap, record=None):
        end = anchor
        times = [(anchor+offset)/1000]
        for i, (ready, draw, swap, spacing) in zip(ids[1:], stages):
            if record is not None:
                record[i] = (end, spacing, earliest)
            end = serial_display(end, ready, draw, min(cap, swap), spacing, earliest)
            times.append((end+offset)/1000)
        return times
    times = schedule(0, constraints)
    if following is not None and times[-1]+bounds[0] <= restart+47*1000/60:
        # A local cut can move the closing image inside the scoring window.
        # Bring in exactly one unchanged successor and validate its pipeline.
        i = ids[-1]+1
        require(delays is None and i < len(links) and links[i].get("pipeline")
                and i < len(following), "missing serial successor for coverage")
        return serial_path_grid(links, [*ids, i], [*feet, following[i]["foot"]], bounds, restart,
                                regional, offset, advance, constraints=constraints,
                                omit_receive=omit_receive, omit_draw=omit_draw)
    require(times[0]+bounds[1] < restart and times[-1]+bounds[0] > restart+47*1000/60,
            "incomplete serial display coverage")
    ranges = serial_cap_ranges(schedule, max(s[2] for s in stages), feet, bounds, restart, regional)
    errors = []
    score(times, feet, bounds, restart, restart+800, regional, sample_errors=errors)
    misses = []
    for i, error in enumerate(errors):
        if error[1] <= .10:
            continue
        at = restart+i*1000/60
        lo = bisect_left(times, at-bounds[1])-1
        hi = bisect_right(times, at-bounds[0])-1
        misses.append(dict(sample=i, draws=[ids[lo], ids[hi]], error_m=error,
                           next_late_ms=[times[lo+1]+c-at for c in bounds]))
    passing = dict(optimistic=[], guaranteed=[])
    for k, intervals in enumerate(passing.values()):
        for row in ranges:
            if row["error"]["misses"][k] <= 2:
                if intervals and intervals[-1][1]+1 == row["first_us"]:
                    intervals[-1][1] = row["last_us"]
                else:
                    intervals.append([row["first_us"], row["last_us"]])
    return dict(first=ids[0], last=ids[-1], advance_us=advance, zero_swap_misses=misses,
                ranges=ranges, passing_us=passing)


def draw_setup(draw, renderer):
    setup = renderer["setup"]
    keys = ("entry", "camera", "audio", "conditions", "tag", "district")
    require(isinstance(setup, dict) and set(setup) == set(keys), "incomplete walking draw setup")
    edges = [draw, *(setup[k] for k in keys), renderer["start"]]
    require(all(a <= b for a, b in zip(edges, edges[1:])), "unordered walking draw setup")
    labels = ("before_entry", *keys[1:], "motion_to_render")
    return dict(zip(labels, (b-a for a, b in zip(edges, edges[1:]))))


def district_costs(renderer, switches):
    """Measure active mixer updates only. The rest includes clock and observer overhead."""
    roles = ("players", "passers")
    poses = renderer.get("poseMs")
    rigs = renderer.get("rigs", {})
    require(isinstance(poses, dict) and set(poses) == set(roles), "incomplete district pose timing")
    for role in roles:
        ms = poses[role]
        count = rigs.get(role, {})
        require(type(ms) in (float, int) and math.isfinite(ms) and ms >= 0
                and (not ms or count.get("evaluations", 0) > 0), "invalid district pose timing")
        require(count.get("evaluations", 0) == count.get("actors", 0)-count.get("deferred", 0),
                "multiple pose evaluations in timed draw")
    setup = renderer["setup"]
    district = setup["district"]-setup["tag"]
    active = sum(poses.values())
    # Setup boundaries use epoch milliseconds. Pose deltas stay on the page clock.
    require(active <= district+.001, "pose updates exceed district time")
    result = dict(**poses, active=active, other=max(0, district-active), district=district)
    if switches:
        clip = renderer.get("clipSwitch")
        require(isinstance(clip, dict) and set(clip) == {"count", "ms"}, "incomplete clip switch timing")
        count, ms = clip["count"], clip["ms"]
        require(type(count) is int and 0 <= count <= sum(r["evaluations"] for r in rigs.values())
                and type(ms) in (float, int) and math.isfinite(ms) and ms >= 0 and (count or not ms),
                "invalid clip switch timing")
        require(active+ms <= district+.001, "clip and pose updates exceed district time")
        result.update(switch=ms, residual=max(0, district-active-ms))
    return result


def pose_reuse(renderers):
    """Count exact same-draw matches, keeping players outside the reuse pool."""
    clips = ("Idle_Loop", "Walk_Loop", "Jog_Fwd_Loop")
    roles = ("players", "passers")
    result = {role: {} for role in roles}
    for renderer in renderers:
        samples = renderer.get("poseSamples")
        require(isinstance(samples, dict) and set(samples) == set(roles), "incomplete pose samples")
        for role, rows in samples.items():
            n = renderer.get("rigs", {}).get(role, {}).get("evaluations", 0)
            require(isinstance(rows, list) and len(rows) == n, "pose sample count mismatch")
            seen, phases = set(), set()
            total = 0
            for row in rows:
                require(isinstance(row, list) and len(row) == 4, "incomplete pose sample")
                clip, time, body, ms = row
                require(clip in clips and type(body) is int and body in (0, 1)
                        and all(type(x) in (float, int) and math.isfinite(x) and x >= 0 for x in (time, ms)),
                        "invalid pose sample")
                total += ms
                stats = result[role].setdefault(clip, dict(evaluations=0, total_ms=0))
                stats["evaluations"] += 1
                stats["total_ms"] += ms
                if role == "passers":
                    if "same_body" not in stats:
                        stats.update(same_body=0, any_body=0, repeated_ms=0)
                    if (clip, time, body) in seen:
                        stats["same_body"] += 1
                        stats["repeated_ms"] += ms
                    if (clip, time) in phases:
                        stats["any_body"] += 1
                    seen.add((clip, time, body))
                    phases.add((clip, time))
            require(math.isclose(total, renderer["poseMs"][role], rel_tol=0, abs_tol=1e-6),
                    "pose sample time mismatch")
    return result


def all_draw_poses(trace):
    """Report the full capture separately from the restart brackets."""
    frames, displays = trace["walkFrames"], trace["walkDisplays"]
    require(len(frames) == len(displays) > 0, "missing pose draw")
    totals = rig_work(trace, range(len(frames)))
    for frame, display in zip(frames, displays):
        renderer = display.get("renderer") or {}
        require("setup" in renderer and "start" in renderer, "missing pose setup timing")
        draw_setup(frame[1], renderer)
        district_costs(renderer, True)
    return dict(draws=len(frames), rig_work=totals, clips=pose_reuse(d["renderer"] for d in displays))


def district_intervals(trace, ids):
    """Bound the gap between the two clock reads inside consecutive district draws."""
    result = {k: dict(draws=0, eligible=0, deferred=0) for k in ("due", "short", "uncertain", "unpaired")}
    displays = trace["walkDisplays"]
    timed = any("poseMs" in displays[i]["renderer"] for i in ids)
    switches = any("clipSwitch" in displays[i]["renderer"] for i in ids)
    require(not switches or timed, "clip timing without pose timing")
    sampled = any("poseSamples" in displays[i]["renderer"] for i in ids)
    require(not sampled or timed, "pose samples without timing")
    by_group = {group: [] for group in result}
    costs = {group: [] for group in result}
    for i in ids:
        renderer = displays[i]["renderer"]
        current = renderer["setup"]
        previous = (displays[i-1].get("renderer") or {}).get("setup") if i else None
        group = "unpaired"
        if previous is not None:
            # The district clock is sampled after tag completion and before
            # district completion. Leave a margin for Unix ms conversion.
            lo = current["tag"]-previous["district"]
            hi = current["district"]-previous["tag"]
            require(0 <= lo <= hi, "overlapping district draws")
            group = "due" if lo > 50.001 else "short" if hi < 49.999 else "uncertain"
        counts = renderer.get("rigs", {}).get("passers", {})
        result[group]["draws"] += 1
        if timed:
            costs[group].append(district_costs(renderer, switches))
            if sampled:
                by_group[group].append(renderer)
            if switches:
                row = result[group]
                row["switches"] = row.get("switches", 0)+renderer["clipSwitch"]["count"]
        for key in ("eligible", "deferred"):
            result[group][key] += counts.get(key, 0)
    require(not result["due"]["deferred"], "passer deferred beyond animation deadline")
    for group, rows in costs.items():
        if rows:
            if sampled:
                result[group]["clips"] = pose_reuse(by_group[group])
            result[group]["cost_ms"] = {}
            for name in rows[0]:
                values = [row[name] for row in rows]
                result[group]["cost_ms"][name] = dict(**POSE["stats"](values), total=sum(values))
    return result


def rig_work(trace, ids):
    """Distinguish eligibility from a frame with no animation mixer evaluation."""
    mode = trace.get("animationMode")
    require(mode in (None, "far-20hz-offscreen"), "unknown walking animation mode")
    pose = trace.get("poseMode")
    require(pose in (None, "shared"), "unknown walking pose mode")
    shared = 0
    keys = ("actors", "eligible", "deferred", "evaluations")
    totals = {role: dict.fromkeys(keys, 0) for role in ("players", "passers")}
    for i in ids:
        rigs = (trace["walkDisplays"][i].get("renderer") or {}).get("rigs", {})
        require(isinstance(rigs, dict) and rigs.keys() <= totals.keys(), "unknown walking rig group")
        for role, counts in rigs.items():
            require(isinstance(counts, dict) and (counts.keys() - {"shared"}) == totals[role].keys()
                    and all(type(v) is int and v >= 0 for v in counts.values()), "invalid walking rig counts")
            actors, eligible, deferred, evaluations = (counts[k] for k in keys)
            if "shared" in counts:
                require(pose == "shared" and role == "passers" and 0 < counts["shared"] <= evaluations,
                        "unexpected shared pose work")
                shared += counts["shared"]
            require(actors > 0 and deferred <= eligible <= actors
                    and actors-deferred <= evaluations <= 2*(actors-deferred),
                    "inconsistent walking rig work")
            require(not eligible or (mode and role == "passers"), "unexpected animation reduction")
            for key in keys:
                totals[role][key] += counts[key]
    report = dict(mode=mode, **totals)
    if pose:
        report.update(pose_mode=pose, shared_evaluations=shared,
                      mixer_passers=totals["passers"]["evaluations"]-shared)
    return report


def restart_setup(trace, ids):
    """Include both bracketing frames, independent of the zero-swap schedule."""
    rows = {}
    for i in ids:
        renderer = trace["walkDisplays"][i].get("renderer") or {}
        if "setup" in renderer:
            rows[i] = draw_setup(trace["walkFrames"][i][1], renderer)
    if not rows:
        return None
    require(len(rows) == len(ids), "partial restart setup coverage")
    totals = {i: sum(row.values()) for i, row in rows.items()}
    stages = {}
    for name in rows[ids[0]]:
        values = {i: row[name] for i, row in rows.items()}
        stages[name] = dict(**POSE["stats"](values.values()), total=sum(values.values()),
                            peak_draw=max(values, key=values.get))
    report = dict(first=ids[0], last=ids[-1], draws=len(rows), stages_ms=stages,
                  setup_ms=POSE["stats"](totals.values()), total_ms=sum(totals.values()))
    if "animationMode" in trace:
        report["rig_work"] = rig_work(trace, ids)
        report["district_intervals"] = district_intervals(trace, ids)
        if any("poseSamples" in trace["walkDisplays"][i]["renderer"] for i in ids):
            report["clips"] = pose_reuse(trace["walkDisplays"][i]["renderer"] for i in ids)
    return report


def successor_arrivals(trace, timing, misses, clock, restart):
    """Locate the next draw after each zero-swap miss, including uncertain owners."""
    frames, links = trace["walkFrames"], timing["presented"]
    rows = {}
    for miss in misses:
        lo, hi = miss["draws"]
        require(0 <= lo <= hi < len(frames)-1, "missing successor after serial miss")
        for i in range(lo+1, hi+2):
            rows.setdefault(i, dict(index=i, deadlines=[]))["deadlines"].append(miss["sample"])
    if not rows:
        return []
    restart_dispatch(trace, timing, rows.values(), task_details=True, input_windows=True)
    for i, row in rows.items():
        renderer = trace["walkDisplays"][i].get("renderer")
        if not renderer:
            row["excluded"] = "missing renderer timing"
            continue
        start, draw, done = frames[i][:3]
        stamps = [frames[i-1][2], start, draw, renderer["start"], renderer["end"], done]
        require(all(a <= b for a, b in zip(stamps, stamps[1:])), "unordered successor work")
        costs = dict(zip(("gap", "preparation", "setup", "render", "tail"),
                         (b-a for a, b in zip(stamps, stamps[1:]))))
        path = sum(e["end"]-e["start"] for e in trace.get("openingPaths", [])
                   if e["index"] == i and e["handler"] == "draw")
        require(0 <= path <= costs["preparation"]+.001, "path outside successor preparation")
        pipe = links[i]["pipeline"]
        downstream = (pipe["receive_us"]+pipe["draw_us"])/1000
        row.update(cost_ms=costs, path_ms=path, receive_and_draw_ms=downstream)
        if "setup" in renderer:
            row["setup_ms"] = draw_setup(draw, renderer)
        mark = (links[i]["mark_us"]+timing["offset_us"])/1000
        row["late_ms"] = {}
        for sample in row["deadlines"]:
            at = restart+sample*1000/60
            row["late_ms"][sample] = {label: [stamp+c-at for c in clock] for label, stamp in
                                      (("start", start), ("draw", draw), ("render", renderer["start"]), ("done", done))}
            row["late_ms"][sample]["mark"] = [mark+c+d-at for c, d in
                                               zip(clock, (-timing["spread_us"]/1000, timing["spread_us"]/1000))]
            # Even a mark at callback entry must pay for receipt and compositor drawing.
            row["late_ms"][sample]["instant_work_floor"] = [start+c+downstream-at for c in clock]
    return list(rows.values())


def compositor_constraints(link, previous, spacing, earliest, offset, bounds, restart, samples):
    """Hold earlier zero-swap displays fixed while changing the current image alone."""
    pipe = link["pipeline"]
    mark = link["mark_us"]
    receive, draw = pipe["receive_us"], pipe["draw_us"]
    ready = mark+receive
    def end(receipt, drawing):
        return serial_display(previous, mark+receipt, drawing, 0, spacing, earliest)
    baseline = end(receive, draw)
    stamps = dict(previous=previous, spacing_floor=previous+spacing, received=ready,
                  display=baseline, without_receive=end(0, draw), without_draw=end(receive, 0),
                  without_both=end(0, 0), without_prior=max(earliest, ready+draw))
    late = {}
    for sample in samples:
        at = restart+sample*1000/60
        late[sample] = {k: [(stamp+offset)/1000+c-at for c in bounds] for k, stamp in stamps.items()}
    return dict(receive_us=receive, draw_us=draw, recorded_wait_us=pipe["wait_draw_us"],
                recorded_swap_us=pipe["swap_us"], blocked_us=max(0, previous-ready),
                spacing_us=spacing, extra_spacing_us=max(0, previous+spacing-(max(previous, ready)+draw)),
                late_ms=late)


def successor_path_advances(rows):
    """Price a draw-time path batch only when one post-input gap covers it."""
    advances = {}
    for row in rows:
        dispatch = row.get("dispatch") or {}
        window = dispatch.get("input_window")
        if not window or dispatch.get("holds") != 0:
            return None
        cost = round(row["path_ms"]*1000)
        if 0 < cost <= round(window["longest_ms"]*1000):
            advances[row["index"]] = cost
    return advances


def successor_savings(trace, timing, grid, ids, feet, bounds, restart, regional, clock, constraints):
    """Remove selected intervals only from successor marks, without moving later callbacks."""
    rows = successor_arrivals(trace, timing, grid["zero_swap_misses"], clock, restart)
    report = dict(draws=rows)
    if not rows or any("excluded" in row for row in rows):
        return report
    links = timing["presented"]
    targets = {row["index"] for row in rows}
    for row in rows:
        i = row["index"]
        row["compositor"] = compositor_constraints(links[i], *constraints[i], timing["offset_us"],
                                                  bounds, restart, row["deadlines"])
    def replay_case(**changes):
        replay = serial_path_grid(links, ids, feet, bounds, restart, regional, timing["offset_us"],
                                  following=trace["walkDisplays"], **changes)
        if "excluded" in replay:
            return replay
        case = dict(zero_swap=replay["ranges"][0]["error"], misses=replay["zero_swap_misses"],
                    passing_us=replay["passing_us"])
        if replay["last"] != ids[-1]:
            case["coverage_draw"] = replay["last"]
        return case
    path = successor_path_advances(rows)
    if path is not None:
        report["post_input_path"] = dict(advance_us=path, **replay_case(advance=path))
    for name, receive, draw in (("receive", targets, ()), ("compositor_draw", (), targets),
                                ("receive_and_draw", targets, targets)):
        report[name] = replay_case(omit_receive=receive, omit_draw=draw)
    stages = ["preparation", "setup", "render", "before_render", "start_to_completion"]
    if all("render_off_cpu" in (row["dispatch"] or {}) for row in rows):
        stages.append("render_off_cpu_floor")
    for stage in stages:
        advances = {}
        for row in rows:
            i, costs = row["index"], row["cost_ms"]
            if stage == "before_render":
                ms = costs["preparation"]+costs["setup"]
            elif stage == "render_off_cpu_floor":
                ms = row["dispatch"]["render_off_cpu"]["lower_ms"]
            elif stage == "start_to_completion":
                ms = sum(v for k, v in costs.items() if k != "gap")
            else:
                ms = costs[stage]
            # Do not let a hypothetical zero-cost callback precede the previous mark.
            advances[i] = min(round(ms*1000), links[i]["mark_us"]-links[i-1]["mark_us"]-1)
        report[stage] = dict(advance_us=advances, **replay_case(advance=advances))
    return report


def passer_pose_advances(trace, links, ids):
    """Remove only measured active passer costs, keeping the anchor and prior marks fixed."""
    advances = {}
    for i in ids[1:]:
        renderer = trace["walkDisplays"][i]["renderer"]
        poses = renderer.get("poseMs", {})
        cost = poses.get("passers", 0)
        gap = links[i]["mark_us"]-links[i-1]["mark_us"]
        require(gap > 0 and math.isfinite(cost) and cost >= 0, "invalid passer pose advance")
        advances[i] = min(round(cost*1000), gap-1)
    return advances


def path_savings(trace, timing, batches, restart, regional, clock, matched):
    """Replay observed feet with path work moved off the draw and all other costs fixed."""
    links = timing["presented"]
    frames = trace["walkFrames"]
    spread = timing["spread_us"]/1000
    bounds = [clock[0]-spread, clock[1]+spread]
    def display(i):
        return (links[i]["display_us"]+timing["offset_us"])/1000
    first = max(i for i, link in enumerate(links) if "display_us" in link and display(i)+bounds[1] < restart)
    last = next(i for i in range(first+1, len(frames)) if frames[i][2]+clock[0] >= restart+800)
    ids = range(first, last+1)
    feet = [trace["walkDisplays"][i]["foot"] for i in ids]
    pending = [b for b in batches if b.get("pending")]
    fits = [b for b in pending if b["pending"].get("within_four")
            and b["pending"]["slots"]["conservative"]["fits"]]
    reports = {}
    setup = restart_setup(trace, ids)
    if setup:
        reports["restart_setup"] = setup
    for label, stamps, uncertainty, control in (
            ("completion", [frames[i][2] for i in ids], clock, matched["at_completion"]),
            ("display", [display(i) for i in ids], bounds, matched["error"])):
        require(stamps[-1]+uncertainty[0] >= restart+800, "missing path window end")
        original = []
        recorded = score(stamps, feet, uncertainty, restart, restart+800, regional, sample_errors=original)
        require(all(recorded[k] == control[k] for k in ("samples", "misses", "p95_m")),
                "changed path timing control")
        cases = {}
        for name, selected in (("fitting", fits), ("free", pending)):
            cuts = {b["index"]: b["cost_ms"] for b in selected if b["index"] in ids}
            shifted = [t-cuts.get(i, 0) for i, t in zip(ids, stamps)]
            errors = []
            outcome = score(shifted, feet, uncertainty, restart, restart+800, regional, sample_errors=errors)
            cases[name] = dict(draws=list(cuts), moved_ms=sum(cuts.values()), error=outcome,
                               transitions=restart_transitions(original, errors))
        reports[label] = dict(recorded=recorded, **cases)
    completed = [frames[i][2] for i in ids]
    displayed = [display(i) for i in ids]
    reports["ordered"] = {}
    floors = dict(serial=None, refresh=None, queued=None)
    if all(links[i].get("pipeline") for i in ids):
        constraints = {}
        reports["serial_grid"] = serial_path_grid(links, ids, feet, bounds, restart, regional,
                                                  timing["offset_us"], constraints=constraints)
        if "zero_swap_misses" in reports["serial_grid"]:
            reports["successors"] = successor_savings(trace, timing, reports["serial_grid"], ids, feet,
                                                       bounds, restart, regional, clock, constraints)
        if setup and "clips" in setup and "zero_swap_misses" in reports["serial_grid"]:
            advances = passer_pose_advances(trace, links, ids)
            replay = serial_path_grid(links, ids, feet, bounds, restart, regional, timing["offset_us"],
                                      advance=advances, following=trace["walkDisplays"])
            if "excluded" in replay:
                reports["free_passer_poses"] = replay
            else:
                reports["free_passer_poses"] = dict(advance_us=advances, last=replay["last"],
                    baseline=reports["serial_grid"]["ranges"][0]["error"],
                    zero_swap=replay["ranges"][0]["error"], passing_us=replay["passing_us"])
        early = {b["index"]: round(b["cost_ms"]*1000) for b in batches
                 if b["index"] in ids[1:] and b.get("notice") and b["notice"]["slots"]["conservative"]["fits"]}
        if early:
            reports["early_path"] = serial_path_grid(links, ids, feet, bounds, restart, regional,
                                                     timing["offset_us"], early)
        delays = submission_delays(trace, timing, ids[1:])
        reports["submission_delays_us"] = delays
        if "excluded" not in delays:
            for name, delay in delays.items():
                reports[name+"_grid"] = serial_path_grid(links, ids, feet, bounds, restart, regional,
                                                         timing["offset_us"], early, delay)
            recorded = reports["recorded_grid"]
            if "zero_swap_misses" in recorded:
                # Advance only the next images after a miss, leaving all other
                # submission delays intact, including older queued images.
                targets = {m["draws"][0]+1 for m in recorded["zero_swap_misses"]}
                changed = {i: delays["callback"][i] if i in targets else delay
                           for i, delay in delays["recorded"].items()}
                reports["targeted_grid"] = serial_path_grid(links, ids, feet, bounds, restart, regional,
                                                            timing["offset_us"], early, changed)
                reports["targeted_grid"]["targets"] = sorted(targets)
        remaining = displayed.copy()
        for stage in ("swap", "draw", "wait_draw", "receive"):
            durations = [links[i]["pipeline"][stage+"_us"] for i in ids]
            require(min(durations) >= 0, "negative path presentation stage")
            remaining = [t-d/1000 for t, d in zip(remaining, durations)]
            floors[stage+"_start"] = remaining
        require(all(abs(t-(links[i]["pipeline"]["submit_us"]+timing["offset_us"])/1000) < .002
                    for i, t in zip(ids, remaining)), "inconsistent path submission")
    for label, floor in floors.items():
        interval = .001 if label == "serial" else 1000/60
        shifted = ordered_path_display(completed, displayed, clock, spread, restart, interval,
                                       queued=label not in ("serial", "refresh"), floors=floor)
        errors = []
        result = score(shifted, feet, bounds, restart, restart+800, regional, sample_errors=errors)
        result["miss_windows"] = [dict(sample=i, error_m=e, draws=[
            ids[bisect_left(shifted, restart+i*1000/60-bounds[1])-1],
            ids[bisect_right(shifted, restart+i*1000/60-bounds[0])-1]])
            for i, e in enumerate(errors) if e[1] > .10]
        result["queued_draws"] = [dict(index=i, recorded_ms=t-restart, shifted_ms=s-restart)
                                  for i, c, t, s in zip(ids, completed, displayed, shifted)
                                  if c+clock[0] <= restart and t > s]
        reports["ordered"][label] = result
    if "receive_start" in floors:
        # After removing downstream costs, how much earlier would submission
        # have to move? Preserve completion, presentation order and the anchor.
        submitted = floors["receive_start"]
        limit = math.ceil(max(t-c for t, c in zip(submitted, completed)))
        sweep = []
        for advance in range(max(0, limit)+1):
            shifted = ordered_path_display(completed, displayed, clock, spread, restart, 1000/60,
                                           queued=True, floors=[t-advance for t in submitted])
            outcome = score(shifted, feet, bounds, restart, restart+800, regional)
            sweep.append(dict(advance_ms=advance, misses=outcome["misses"], p95_m=outcome["p95_m"]))
        reports["submission_sweep"] = sweep
        advance = next((r["advance_ms"] for r in sweep if r["misses"][1] <= 2), None)
        if advance is not None:
            baseline = reports["ordered"]["receive_start"]["miss_windows"]
            shifted = ordered_path_display(completed, displayed, clock, spread, restart, 1000/60,
                                           queued=True, floors=[t-advance for t in submitted])
            errors = []
            score(shifted, feet, bounds, restart, restart+800, regional, sample_errors=errors)
            evidence = []
            for window in baseline:
                sample = window["sample"]
                if errors[sample][1] > .10:
                    continue
                at = restart+sample*1000/60
                lo = bisect_left(shifted, at-bounds[1])-1
                hi = bisect_right(shifted, at-bounds[0])-1
                if lo == hi and ids[lo] > window["draws"][1]:
                    evidence.append(submission_evidence(trace, timing, ids[lo], restart, sample, clock, advance))
            reports["submission_evidence"] = evidence
    return reports


def first_notice_window(trace, opening, panel, tasks, page, spread):
    """Bound the first draw extension even when a later pose also admits it."""
    spans = trace["openingPaths"]
    at = next((k for k, s in enumerate(spans) if s["handler"] == "draw" and s["from"] >= 4), None)
    if at is None:
        return None
    span = spans[at]
    i = span["index"]
    sample = trace["walkDisplays"][i]
    notice = next(n for n in trace["privateOpenings"] if n["revision"] == panel["revision"])
    if sample.get("receipt") != notice["at"]:
        return dict(index=i, consumed=False)
    base, head = int(opening["base"]), int(opening["head"])
    tail = int(notice["tail"])-base
    received = round(notice["at"]*1000)
    admitted = int(notice["admittedUs"])
    end = round(trace["walkFrames"][i][0]*1000)
    require(panel["open"] and panel["available"] and panel["atUnixMs"] <= notice["at"]
            and notice["actor"] == panel["actor"] and notice["session"] == panel["session"]
            and notice["epoch"] == panel["ownerEpoch"] and int(notice["applied"]) == base
            and int(notice["restart"]) == base+1 and 0 < tail <= head-base
            and 0 < admitted and abs(received-admitted) <= 1000000 and received <= end
            and i > 0 and at > 0 and spans[at-1]["to"] == span["from"]
            and sample["index"] == span["to"], "invalid first extension notice")
    # Earlier work (including an acknowledgement step or notice construction)
    # must finish before the measured suffix can start on the same walker.
    start = max(received, round(trace["walkFrames"][i-1][4]*1000), round(spans[at-1]["end"]*1000))
    duration = round(span["end"]*1000)-round(span["start"]*1000)
    require(start <= end and duration >= 0, "invalid first extension chronology")
    # The notice branch of openingIndex at receipt, without future pose or draw time.
    known = min(tail, 6+max(0, (received-admitted)*60//1000000))
    covered = tail >= span["to"]
    slots = path_task_slots(start, end, tasks, page, spread, duration) if covered and duration else None
    return dict(index=i, consumed=True, built=span["from"], target=span["to"], tail=tail,
                receipt_index=known, receipt_steps=max(0, min(known, span["to"])-span["from"]),
                covered=covered, lead_ms=(end-received)/1000, window_ms=(end-start)/1000,
                cost_ms=duration/1000, slots=slots)


def opening_slots(trace, timing, opening):
    """Check ordinary admission and private restart windows separately."""
    work = opening_work(trace, opening)
    require(work["mode"] in ("prefix", "idle", "ack", "posted", "direct"), "expected incremental opening")
    frames, samples = trace["walkFrames"], trace["walkDisplays"]
    pid, tid = map(int, timing["main"].split(":"))
    offset, spread = timing["offset_us"], timing["spread_us"]
    tasks = [(e["ts"]+offset, e["ts"]+offset+e["dur"]) for e in trace["timeline"]["events"]
             if (e["pid"], e["tid"]) == (pid, tid) and e["ph"] == "X" and e["name"] == "RunTask"]
    require(tasks, "missing path task trace")
    def us(t):
        return round(t*1000)
    page = [(us(e.get("timer", e)["atUnixMs"]), us(e["doneUnixMs"]))
            for group in ("steps", "acks", "sendCalls") for e in trace[group]]
    page.extend((us(e["start"]), us(e["end"])) for e in trace["pageWork"]["rows"] if e["type"] == "longtask")
    panel, = [s for s in trace["states"] if s["source"] == "observe" and s["revision"] == "3"]
    rows = []
    for span in trace["openingPaths"]:
        i = span["index"]
        if i == work["first"] or span["handler"] != "draw":
            continue
        previous, end = us(frames[i-1][4]), us(frames[i][0])
        duration = us(span["end"])-us(span["start"])
        target = int(opening["base"])+span["to"]
        ack = next((a for a in trace["acks"] if a["accepted"] and a["open"] and a["revision"] == "3"
                    and a["window"]["ordinal"] <= samples[i]["ordinal"] and us(a["doneUnixMs"]) <= end
                    and int(a["admittedThrough"]) >= target), None)
        interval, = restart_intervals(frames, timing, [i-1, i], minimum_us=0)
        restart_dispatch(trace, timing, [interval], task_details=True)
        require(interval["dispatch"] and interval["dispatch"]["request_to_fire_ms"] is not None,
                "missing deferred callback chain")
        row = dict(index=i, steps=span["to"]-span["from"], target=target, cost_ms=duration/1000,
                   interval=interval, admitted=None)
        ready = None
        if ack:
            require(all(ack[k] == panel[k] for k in ("realm", "actor", "session", "generation", "ownerEpoch"))
                    and ack["window"]["draining"] and ack["headSeq"] == opening["head"]
                    and int(ack["seq"]) <= int(ack["admittedThrough"]) <= int(opening["head"]),
                    "changed path admission")
            ready = us(ack["doneUnixMs"])
            row["admitted"] = dict(seq=ack["seq"], after_completion_ms=(ready-us(frames[i-1][2]))/1000,
                                   slots=path_task_slots(max(previous, ready), end, tasks, page, spread, duration))
        elif samples[i].get("receipt") is not None:
            notices = [n for n in trace["privateOpenings"] if n["revision"] == panel["revision"]
                       and n["at"] == samples[i]["receipt"] and int(n["restart"]) == int(opening["base"])+1
                       and int(n["applied"]) == int(opening["base"]) and target <= int(n["tail"]) <= int(opening["head"])]
            if notices and us(samples[i]["receipt"]) <= end and span["from"] == 4:
                notice, = notices
                require(notice["actor"] == panel["actor"] and notice["session"] == panel["session"]
                        and notice["epoch"] == panel["ownerEpoch"], "changed private path identity")
                start = max(previous, us(notice["at"]), us(trace["openingPaths"][0]["end"]))
                row["notice"] = dict(tail=notice["tail"], to_callback_ms=(end-start)/1000,
                                     slots=path_task_slots(start, end, tasks, page, spread, duration))
        if work["mode"] == "idle":
            row["pending"] = pending_path_window(trace["pathIdle"], span, previous, end, ready, tasks, page, spread)
        rows.append(row)
    return dict(opening=work, spread_us=spread, batches=rows,
                first_notice=first_notice_window(trace, opening, panel, tasks, page, spread))


def opening_budget(trace, first, costs, reference_ms=13):
    """Partition panel observation to first projected completion without double counting."""
    frames, samples = trace["walkFrames"], trace["walkDisplays"]
    renderers = renderer_costs(frames, samples, motion_scale(trace))
    if not renderers:
        return None
    panel, = [s for s in trace["states"] if s["source"] == "observe" and s["revision"] == "3"]
    observed = panel["atUnixMs"]
    callback, draw, done = frames[first][:3]
    require(panel["open"] and observed <= trace["openingPaths"][0]["start"]
            and observed <= callback <= draw <= done, "invalid projected draw chronology")
    renderer = renderers[first]
    notice = sum(c["duration_ms"] for c in costs if c["handler"] == "notice")
    path = sum(c["duration_ms"] for c in costs if c["index"] == first and c["handler"] == "draw")
    posted = sum(c["duration_ms"] for c in costs if c["index"] == first and c["handler"] == "posted")
    stages = dict(wait_ms=callback-observed-notice-posted, notice_path_ms=notice, draw_path_ms=path,
                  other_preparation_ms=draw-callback-path, before_render_ms=renderer["before_ms"],
                  resize_ms=renderer["resize_ms"], render_ms=renderer["render_ms"],
                  after_render_ms=renderer["after_ms"])
    if posted:
        stages["posted_path_ms"] = posted
    require(min(stages.values()) >= 0 and abs(sum(stages.values())-(done-observed)) < .001,
            "inconsistent projected draw stages")
    deferred = [c for c in costs if c["index"] > first]
    return dict(stages=stages, elapsed_ms=done-observed, reference_ms=reference_ms,
                first_four_ms=costs[0]["duration_ms"] if costs[0]["steps"] == 4 else None,
                deferred_ms=sum(c["duration_ms"] for c in deferred),
                deferred_steps=sum(c["steps"] for c in deferred),
                without_path_ms=done-observed-notice-posted-path,
                without_wait_or_path_ms=done-callback-path,
                margin_ms=reference_ms-(done-observed))


def posted_path_receipt(trace, opening):
    """Bind the one posted job to its accepted notice and actual next draw."""
    events = trace["noticeTasks"]
    spans = [s for s in trace["openingPaths"] if s["handler"] == "posted"]
    if not events:
        require(not spans, "unrequested posted extension")
        for sample in trace["walkDisplays"]:
            if sample.get("receipt") is not None:
                notice, = [n for n in trace["privateOpenings"] if n["at"] == sample["receipt"]]
                require(min(int(notice["tail"])-int(opening["base"]), 6) <= trace["openingPaths"][0]["to"],
                        "missing posted request")
        return dict(status="none", steps=0)
    require(len(events) <= 2 and events[0]["status"] in ("unsupported", "requested"),
            "invalid posted request")
    request = events[0]
    panel, = [s for s in trace["states"] if s["source"] == "observe" and s["revision"] == "3"]
    notice = next(n for n in trace["privateOpenings"] if n["revision"] == panel["revision"])
    base, head = int(opening["base"]), int(opening["head"])
    i = request["index"]
    frames = trace["walkFrames"]
    now, admitted = request["nowUs"], int(notice["admittedUs"])
    require(0 < i < len(frames) and panel["open"] and panel["available"]
            and panel["atUnixMs"] <= notice["at"] == request["receipt"]
            and frames[i-1][4] <= notice["at"] <= request["at"] <= frames[i][0]
            and round(notice["at"]*1000) <= now <= round(request["at"]*1000)
            and trace["walkDisplays"][i].get("receipt") == notice["at"]
            and notice["actor"] == panel["actor"] and notice["session"] == panel["session"]
            and notice["epoch"] == panel["ownerEpoch"] and int(notice["applied"]) == base
            and int(notice["restart"]) == base+1 and base < int(notice["tail"]) <= head
            and 0 < admitted and abs(now-admitted) <= 1000000, "invalid posted notice")
    built = request["from"]
    target = min(built+4, int(notice["tail"])-base, 6+max(0, (now-admitted)*60//1000000))
    earlier = [s for s in trace["openingPaths"] if s["handler"] in ("draw", "notice")
               and s["end"] <= request["at"] and (s["index"] < i or s["handler"] == "notice")]
    require(earlier and earlier[-1]["to"] == built < target == request["to"], "invalid posted target")
    status = "pending" if request["status"] == "requested" else "unsupported"
    result = dict(status=status, index=i, steps=0, target=target, lead_ms=frames[i][0]-request["at"])
    if len(events) == 2:
        event = events[1]
        status = event["status"]
        require(request["status"] == "requested" and status in ("stale", "run")
                and event["index"] >= i and event["at"] >= request["at"]
                and all(event[k] == request[k] for k in ("receipt", "nowUs", "from", "to")),
                "invalid posted callback")
        result.update(status=status, wait_ms=event["at"]-request["at"])
    require(len(spans) == int(status == "run"), "unmatched posted path")
    if spans:
        span, = spans
        require(event["index"] == span["index"] == i and event["at"] <= span["start"] <= span["end"]
                <= frames[i][0] and span["from"] == built and span["to"] == target
                and target <= trace["walkDisplays"][i]["index"], "posted path outside frame gap")
        result.update(steps=target-built, elapsed_ms=span["end"]-span["start"])
    return result


def pose_path_receipt(trace, opening):
    """Match each one-step extension to its own accepted pose between draws."""
    panel, = [s for s in trace["states"] if s["source"] == "observe" and s["revision"] == "3"]
    frames, acks = trace["walkFrames"], trace["acks"]
    base, head = int(opening["base"]), int(opening["head"])
    last, durations, by_frame = -1, [], {}
    for span in trace["openingPaths"]:
        if span["handler"] != "ack":
            continue
        i, ordinal = span["index"], span["ordinal"]
        ack = next((a for a in reversed(acks) if a["window"]["ordinal"] <= ordinal), None)
        require(ack and ordinal > last and ack["window"]["ordinal"] == ordinal and ack["accepted"]
                and ack["window"]["draining"] and not ack["window"]["resumeAt"]
                and ack["seq"] == ack["window"]["applied"]
                and int(ack["seq"])+ack["window"]["pending"] == head and ack["headSeq"] == opening["head"]
                and ack["seq"] == span["applied"] and ack["admittedThrough"] == span["admitted"]
                and base <= int(ack["seq"]) <= int(span["admitted"]) <= head
                and ack["open"] and ack["revision"] == "3" and panel["open"]
                and all(ack[k] == panel[k] for k in ("realm", "actor", "session", "generation", "ownerEpoch"))
                and 0 < i < len(frames)
                and trace["walkDisplays"][i-1]["ordinal"] < ordinal <= trace["walkDisplays"][i]["ordinal"]
                and frames[i-1][4] <= ack["doneUnixMs"] <= span["start"]
                <= span["end"] <= frames[i][0] and span["from"] >= 4
                and span["from"]+1 == span["to"] <= int(span["admitted"])-base,
                "invalid pose path extension")
        require(not any(ordinal < other["window"]["ordinal"] and other["atUnixMs"] < span["end"]
                        for other in acks), "intervening pose during path extension")
        last = ordinal
        durations.append(span["end"]-span["start"])
        by_frame.setdefault(i, []).append(durations[-1])
    return dict(steps=len(durations), elapsed_ms=sum(durations), maximum_ms=max(durations, default=0),
                frames=len(by_frame), most_steps=max(map(len, by_frame.values()), default=0),
                maximum_frame_ms=max(map(sum, by_frame.values()), default=0))


def idle_path_receipt(trace, opening):
    """Bind each idle extension to a callback and a previously received admission."""
    events = trace["pathIdle"]
    counts = dict(requested=0, short=0, stale=0, run=0)
    spans = [s for s in trace["openingPaths"] if s["handler"] == "idle"]
    pending, last, steps, elapsed = False, 0, 0, 0
    panel, = [s for s in trace["states"] if s["source"] == "observe" and s["revision"] == "3"]
    for event in events:
        status = event["status"]
        require(status in counts and last <= event["at"] and pending == (status != "requested"),
                "invalid path idle callback order")
        pending = status == "requested"
        last = event["at"]
        if status == "short":
            require(0 <= event["remaining"] < 6, "invalid short idle budget")
        if status == "run":
            require(event["remaining"] >= 6 and counts["run"] < len(spans), "invalid idle budget or span")
            span = spans[counts["run"]]
            i = event["index"]
            require(i == span["index"] and i > 0 and span["ordinal"] == event["ordinal"]
                    and trace["walkFrames"][i-1][4] <= last <= span["start"] <= span["end"]
                    <= trace["walkFrames"][i][0], "idle work outside frame gap")
            ack = next((a for a in reversed(trace["acks"]) if a["accepted"]
                        and a["window"]["ordinal"] <= span["ordinal"]), None)
            require(ack and ack["doneUnixMs"] <= last and ack["window"]["draining"]
                    and ack["seq"] == span["applied"] and ack["admittedThrough"] == span["admitted"]
                    and ack["headSeq"] == opening["head"] and ack["open"] and ack["revision"] == "3"
                    and all(ack[k] == panel[k] for k in ("realm", "actor", "session", "generation", "ownerEpoch")),
                    "unverified idle admission")
            tail = int(span["admitted"])-int(opening["base"])
            require(int(span["applied"]) <= int(span["admitted"]) <= int(opening["head"])
                    and span["from"] < span["to"] == min(span["from"]+4, tail), "invalid idle extension")
            steps += span["to"]-span["from"]
            elapsed += span["end"]-span["start"]
            last = span["end"]
        counts[status] += 1
    require(counts["run"] == len(spans), "missing idle callback")
    return dict(**counts, pending=pending, steps=steps, elapsed_ms=elapsed)


def opening_work(trace, opening):
    """Check all newly computed feet against a separate complete collision replay."""
    mode = trace.get("pathMode")
    require(mode in (None, "prefix", "idle", "ack", "posted", "direct") and trace.get("openingPaths"), "missing opening path timing")
    idle = idle_path_receipt(trace, opening) if mode == "idle" else None
    pose = pose_path_receipt(trace, opening) if mode == "ack" else None
    posted = posted_path_receipt(trace, opening) if mode == "posted" else None
    path = opening["path"]
    count = int(opening["head"])-int(opening["base"])
    require(0 < count <= 48 and len(path) == count+1, "invalid opening path length")
    frames, samples = trace["walkFrames"], trace["walkDisplays"]
    projected = [i for i, s in enumerate(samples) if s.get("phase") == "projected"]
    require(projected and projected == list(range(projected[0], projected[-1]+1)), "incomplete path projections")
    notice = next(e["at"] for e in trace["privateOpenings"] if e["revision"] == "3")
    built, last, costs = 0, 0, []
    for span in trace["openingPaths"]:
        i, start, end = span["index"], span["start"], span["end"]
        if mode == "direct":
            require(type(span.get("commits")) is int and span["commits"] == span["to"],
                    "missing direct path commit")
        else:
            require("commits" not in span, "unexpected direct path commit")
        source, target = span["handler"], span["to"]
        within = i in projected or (source in ("idle", "ack") and i == projected[-1]+1)
        require(within and last <= start <= end and span["from"] == built < target <= count
                and all(span[k] == opening[k] for k in ("base", "head")), "invalid opening path span")
        expected = count if mode is None else min(4, count) if not built else samples[i].get("index")
        if source == "notice":
            require(not built and i == projected[0] and notice <= start <= end <= frames[i][0],
                    "opening path outside notice")
        elif source == "posted":
            require(posted and posted["status"] == "run" and built >= 4, "posted extension without prefix")
            expected = posted["target"]
        elif source == "ack":
            require(pose and built >= 4, "pose extension without prefix")
            expected = built+1
        elif source == "idle":
            require(idle and built >= 4, "idle extension without prefix")
            expected = min(built+4, int(span["admitted"])-int(opening["base"]))
        else:
            require(source == "draw" and frames[i][0] <= start <= end <= frames[i][1],
                    "opening path outside preparation")
        require(target == expected and len(span["feet"]) == target-built, "unexpected opening prefix")
        for actual, wanted in zip(span["feet"], path[built+1:target+1], strict=True):
            require(len(actual) == 3 and math.dist(actual, wanted) < .0001, "opening path replay mismatch")
        costs.append(dict(index=i, handler=source, steps=target-built, duration_ms=end-start))
        last, built = end, target
    require(costs[0]["index"] == projected[0], "late opening path initialization")
    for i in projected:
        available = sum(c["steps"] for c in costs if c["index"] <= i)
        require(0 <= samples[i]["index"] <= available, "unbuilt opening target")
    first = projected[0]
    return dict(mode=mode or "full", frozen=count, computed=built, first=first, costs=costs, idle=idle,
                **({"pose": pose} if pose else {}), **({"posted": posted} if posted else {}),
                **({"commits": built} if mode == "direct" else {}),
                budget=opening_budget(trace, first, costs),
                first_target=samples[first]["index"], first_steps=sum(c["steps"] for c in costs if c["index"] == first),
                notice_ms=sum(c["duration_ms"] for c in costs if c["handler"] == "notice"),
                first_draw_ms=sum(c["duration_ms"] for c in costs if c["index"] == first and c["handler"] == "draw"),
                first_preparation_ms=frames[first][1]-frames[first][0],
                total_ms=sum(c["duration_ms"] for c in costs))


def framebuffer_evidence(context, role):
    """Check the default framebuffer at both ends of a route."""
    require(context and context.get("lost") is False and context.get("initial")
            and context["initial"] == context.get("final"), f"changed or missing {role} context")
    snapshot = context["initial"]
    attributes = snapshot.get("attributes")
    samples = snapshot.get("samples")
    require("setting" in context and context["setting"] in (None, "off") and attributes
            and snapshot.get("defaultBuffer") is True and type(samples) is int and samples >= 0,
            "invalid antialias observation")
    expected = context["setting"] is None
    require(attributes.get("antialias") is expected and (samples > 1 if expected else samples == 0),
            f"{role} antialias mismatch")
    return dict(enabled=expected, samples=samples,
                attributes={k: v for k, v in attributes.items() if k != "antialias"})


def opacity_evidence(trace):
    """Check a pre-recording pixel read and the clear on every timed draw."""
    pixels = trace.get("opacity")
    frames, draws = trace["walkFrames"], trace["walkDisplays"]
    require(pixels and frames and len(frames) == len(draws)
            and all(type(pixels.get(k)) is int and pixels[k] > 0 for k in ("width", "height"))
            and type(pixels.get("translucent")) is int and pixels["translucent"] == 0
            and 0 < pixels.get("at", 0) < frames[0][0], "invalid pre-recording opacity read")
    full = draws[0]["buffer"]["full"]
    sizes = [full, [math.floor(n*motion_scale(trace)) for n in full]]
    require([pixels["width"], pixels["height"]] in sizes and all(
        d["buffer"]["full"] == full and d["renderer"].get("solidBackground") is True
        for d in draws), "missing solid scene background")
    return dict(pixels, solid_draws=len(draws))


def presentation_evidence(trace, *, opaque=False):
    """Match the requested presentation mode to the actual live WebGL context."""
    mode = trace.get("presentationMode")
    state = framebuffer_evidence(trace.get("webgl"), "walker")
    attrs = state["attributes"]
    if opaque:
        require(mode in ("sync", "opaque") and not state["enabled"]
                and attrs.get("desynchronized") is False
                and attrs.pop("alpha", None) is (mode == "sync"), "walker opacity mismatch")
    else:
        require(mode in ("sync", "desync") and not state["enabled"]
                and attrs.pop("desynchronized", None) is (mode == "desync"),
                "walker presentation mismatch")
    return state


def antialias_evidence(trace, operator, vary_operator=False):
    walker = framebuffer_evidence(trace.get("webgl"), "walker")
    context = operator.get("webgl")
    require(operator.get("attributes") and operator.get("context_lost") is False,
            "changed operator antialias")
    if context is not None or vary_operator:
        other = framebuffer_evidence(context, "operator")
        require(context["initial"]["attributes"] == operator["attributes"], "changed operator context")
        if vary_operator:
            require(not walker["enabled"], "walker must keep antialiasing off")
            return other
    # Older walker-only trials recorded just the operator's attributes.
    require(operator["attributes"].get("antialias") is True, "changed operator antialias")
    return walker


def path_restart_delta(rows):
    """Report direct minus prefix regardless of launch order. Keep clock uncertainty."""
    modes = [r["opening"]["mode"] for r in rows]
    require(len(rows) == 2 and set(modes) == {"direct", "prefix"}, "expected direct and prefix paths")
    for row in rows:
        live = row.get("live_restart")
        require(live and live["displays"] > 0 and live["displays"] == row["reserve_draws"]
                and row["restart_error"]["samples"] == 48, "incomplete path restart")
        require(row.get("cpu_idle_near_restart"), "missing restart CPU samples")
    direct, prefix = [rows[modes.index(name)] for name in ("direct", "prefix")]
    require(direct["opening"].get("commits") == direct["opening"]["computed"] > 0
            and "commits" not in prefix["opening"], "unverified direct path")
    def difference(left, right):
        return [left[0]-right[1], left[1]-right[0]]
    def delay(row):
        live = row["live_restart"]
        value, spread = live["first_display_from_step_ms"], live["spread_ms"]
        return [value-spread, value+spread]
    def idle(row):
        samples = row["cpu_idle_near_restart"]
        return [min(samples), max(samples)]
    return dict(order=modes, steps=direct["opening"]["computed"]-prefix["opening"]["computed"],
                path_ms=direct["opening"]["total_ms"]-prefix["opening"]["total_ms"],
                first_display_ms=difference(delay(direct), delay(prefix)),
                displays_before_key_up=difference(direct["live_restart"]["displays_before_key_up"],
                                                  prefix["live_restart"]["displays_before_key_up"]),
                misses=difference(direct["restart_error"]["misses"], prefix["restart_error"]["misses"]),
                p95_m=difference(direct["restart_error"]["p95_m"], prefix["restart_error"]["p95_m"]),
                cpu_idle_points=difference(idle(direct), idle(prefix)))


def compare_path_restarts(roots, assets):
    """Require post-join coverage on both paths in addition to the timing diagnostic."""
    require(len(roots) in (2, 4), "expected a path pair or reversed repeat")
    folders = [root/"trial" for root in roots]
    comparison = compare_operator(folders, assets, path=True)
    rows = comparison["visits"]
    direct_module = None
    for root, folder, row in zip(roots, folders, rows, strict=True):
        sources = control_sources(folder, root/"control")
        files = dict(sources["files"])
        module = files.pop("walk-idle-sweep.js", None)
        if row["opening"]["mode"] == "direct":
            require(module and (direct_module is None or direct_module == module), "changed direct path module")
            direct_module = module
        else:
            require(module is None, "unexpected optional path module")
        if root == roots[0]:
            reference = files
        require(files == reference, "changed path control sources")
        observed = visit(folder)
        window = observed["buffers"]["restart_800ms"]
        require(window["error"] == row["restart_error"], "different restart score")
        restart = observed["deadlines"]["panel"]["first_step_unix_ms"]
        row.update(network_sha256=sources["network_sha256"], live_restart=observed.get("live_restart"),
                   cpu_idle_before=host_idle_samples(root/"host-before.txt"),
                   cpu_idle_after=host_idle_samples(root/"host-after.txt"),
                   cpu_idle_near_restart=restart_host_activity(root/"host-during.txt", restart))
    comparison.update(direct_module=direct_module,
                      direct_minus_prefix=[path_restart_delta(rows[i:i+2]) for i in range(0, len(rows), 2)])
    return comparison


def compare_operator(folders, assets, *, hold=False, path=False, antialias=False, scale=False, preview=False):
    """Match the two software browsers. Keep reserve acceptance separate from this diagnostic."""
    require(len(folders) in (2, 4), "expected an operator pair or reversed repeat")
    varying_operator = antialias == "operator"
    rows = []
    for folder in folders:
        common, scripts = camera_inputs(folder)
        net = json.loads((folder/"network.json").read_bytes())
        report = visit(folder, operator_only=True)
        buffer = report["operator"]["buffer"]
        matched = report["restart_800ms"]
        require(buffer and common["moving_operator"] and report["walker_quality"] == "motion"
                and matched and matched["visible_intervals_ms"], "missing operator comparison evidence")
        trace = json.loads((folder/"network-trace.json").read_bytes())
        require(trace["reuseClosed"] and not trace["idleSetting"] and
                report["backlog"]["frozen_ms"] == int(trace["frozenSetting"]), "wrong operator settings")
        require(common.pop("operator_quality", None) == buffer["quality"], "changed operator quality")
        inputs = dict(common, view=scripts, probe=net["probe_sha256"], full=report["walker_full"],
                      operator_full=buffer["full"], viewport=buffer.get("viewport"), frozen=trace["frozenSetting"],
                      reserve=net["served_assets"]["/route/walk-restart-view.js"])
        aa = antialias_evidence(trace, buffer, varying_operator) if antialias or scale or preview else None
        ratio = motion_scale(trace)
        if scale or preview:
            require(not aa["enabled"] and framebuffer_evidence(buffer.get("webgl"), "operator")["samples"] == 4,
                    "changed motion scale antialiasing")
            require(report.get("walker_scale") == ratio and
                    report.get("walker_small") == [math.floor(n*ratio) for n in report["walker_full"]]
                    and matched.get("draws") and matched["draws"] == matched.get("reduced"),
                    "missing reduced restart coverage")
        if not scale:
            inputs["motion_scale"] = ratio
        preview_ms = preview_interval(trace, int(trace["frozenSetting"]))
        if preview:
            require(ratio == .65 and report["backlog"]["preview_ms"] == preview_ms and
                    report["preview"]["callbacks"] == report["backlog"]["preview_held"],
                    "changed preview comparison")
        else:
            inputs["preview_ms"] = preview_ms
        if not varying_operator:
            inputs["operator_webgl"] = buffer.get("webgl")
        if antialias or scale or preview:
            require(buffer["quality"] == "default" and buffer.get("restart") and buffer.get("viewport")
                    and report.get("renderer") and report.get("gestures") and trace.get("pathMode") is None
                    and report["gestures"]["hold"] == trace.get("motionHold") == "key"
                    and trace["frozenSetting"] == "33", "changed antialias route")
            if varying_operator:
                inputs.update(walker_context=trace["webgl"], operator_context=aa["attributes"])
            else:
                inputs.update(walker_context=aa["attributes"], operator_context=buffer["attributes"])
        else:
            inputs["webgl"] = trace.get("webgl")
        if not path:
            inputs["path_mode"] = trace.get("pathMode")
        if path:
            inputs["path_settings"] = {key: trace.get(key) for key in
                                       ("animationMode", "poseMode", "replayMode", "motionScale")}
            require(buffer["quality"] == "default" and buffer.get("restart") and buffer.get("viewport")
                    and report.get("renderer") and report.get("gestures") and report["gestures"]["hold"] == trace.get("motionHold"),
                    "missing path comparison evidence")
        if hold:
            require(buffer["quality"] == "default" and buffer.get("restart") and buffer.get("viewport")
                    and report.get("gestures") and report.get("renderer")
                    and report["gestures"]["hold"] == trace.get("motionHold"), "missing motion hold evidence")
        else:
            inputs["motion_hold"] = trace.get("motionHold")
        if rows:
            require(inputs == reference and rows[-1]["end_ns"] < net["start_ns"],
                    "changed inputs or overlapping operator visits")
        else:
            reference = inputs
        travel = replay_camera(folder, assets, "--return-travel")
        require(travel["files"]["network-trace.json"] == report["trace"], "changed operator trace")
        sweep = travel.get("extensionSweep")
        if sweep is not None and report.get("panel", {}).get("preview_extension"):
            extension = report["panel"]["preview_extension"]
            require(sweep["index"] == extension["extension"] and sweep["source"] == extension["source"]
                    and sweep["at"] == extension["at"], "changed extension evidence")
        shifts = [d["residual_m"] for d in report["restart_window"]["draws"] if d["marked"]]
        require(len(shifts) == report["restart_marks"], "reserve outside restart window")
        rows.append(dict(folder=str(folder), quality=buffer["quality"], start_ns=net["start_ns"],
                         end_ns=net["probe_end_ns"], buffer=buffer, recovery=report["recovery"],
                         operator=report["operator"]["restart_800ms"], joins=report["joins"],
                         restart_window=report["restart_window"],
                         reserve_draws=len(shifts), max_reserve_shift_m=max(shifts, default=None),
                         gestures=report.get("gestures"), renderer=report.get("renderer"),
                         antialias=aa, walker_scale=ratio, walker_small=report.get("walker_small"),
                         opening=opening_work(trace, travel["opening"]) if path or antialias or scale or preview else None,
                         empty_gap_m=travel["empty_gap_m"],
                         slots=travel["slots"], visible=matched["visible_intervals_ms"],
                         longest=matched["longest_visible"],
                         restart_draws=matched.get("draws"), restart_reduced=matched.get("reduced"),
                         extension_sweep=sweep, preview_window=matched.get("preview_window"), preview_sweep=travel.get("previewSweep"),
                         operator_previews=report["operator"].get("previews"),
                         preview_ms=preview_ms, preview=report.get("preview"), backlog=report["backlog"],
                         first_motion=matched.get("first_motion"), swap=matched.get("swap"),
                         travel_bound=matched.get("travel_bound"), caps=matched.get("caps"),
                         restart_error=matched.get("error"), at_completion=matched.get("at_completion"),
                         panel=report.get("panel"),
                         work=matched["work_ms"], presentation=matched["presentation_ms"]))
    if preview:
        order = [r["preview_ms"] for r in rows]
        require(set(order[:2]) == {33, 150} and (len(rows) == 2 or order[2:] == order[1::-1]),
                "expected opposing preview intervals and reversed repeat")
        return dict(inputs=reference, visits=rows, varied="preview_ms")
    if scale:
        order = [r["walker_scale"] for r in rows]
        require(set(order[:2]) == {.5, .65} and (len(rows) == 2 or order[2:] == order[1::-1]),
                "expected opposing motion scales and reversed repeat")
        return dict(inputs=reference, visits=rows, varied="motion_scale")
    if antialias:
        order = [r["antialias"]["enabled"] for r in rows]
        require(set(order[:2]) == {False, True} and (len(rows) == 2 or order[2:] == order[1::-1])
                and len({r["antialias"]["samples"] for r in rows}) == 2,
                "expected opposing antialias settings and reversed repeat")
        return dict(inputs=reference, visits=rows, varied="operator" if varying_operator else "walker")
    if path:
        order = [r["opening"]["mode"] for r in rows]
        require("prefix" in order[:2] and len(set(order[:2])) == 2
                and set(order[:2]) <= {"prefix", "full", "idle", "ack", "posted", "direct"}
                and (len(rows) == 2 or order[2:] == order[1::-1]),
                "expected opposing path settings and reversed repeat")
        return dict(inputs=reference, visits=rows)
    if hold:
        order = [r["gestures"]["hold"] for r in rows]
        require(set(order[:2]) in ({None, "key"}, {"key", "ready"})
                and (len(rows) == 2 or order[2:] == order[1::-1]),
                "expected opposing motion holds and reversed repeat")
        return dict(inputs=reference, visits=rows)
    order = [r["quality"] for r in rows]
    if "fixed" in order:
        require(all(r["buffer"].get("restart") and r["buffer"].get("viewport") for r in rows),
                "missing fixed operator comparison coverage")
    require(set(order[:2]) in ({"default", "motion"}, {"default", "fixed"})
            and (len(rows) == 2 or order[2:] == order[1::-1]),
            "expected opposing operator settings and reversed repeat")
    return dict(inputs=reference, visits=rows)


def compare_motion(folders):
    """Keep the rendered page, server and network profile identical across the two settings."""
    if len(folders) == 4:
        pairs = [compare_motion(folders[:2]), compare_motion(folders[2:])]
        first, second = [pair["visits"] for pair in pairs]
        require(pairs[0]["inputs"] == pairs[1]["inputs"], "changed motion repeats")
        require(list(first) == list(reversed(second)), "repeat the settings in reverse order")
        rows = [*first.values(), *second.values()]
        require(all(a["end_ns"] < b["start_ns"] for a, b in zip(rows, rows[1:])),
                "motion visits overlap or are out of order")
        require(len({tuple(row["buffers"]["full"]) for row in rows}) == 1, "changed repeat resolution")
        return dict(inputs=pairs[0]["inputs"], pairs=[first, second])
    require(len(folders) == 2, "need a default and a motion visit")
    rows = {}
    for folder in folders:
        common, scripts = camera_inputs(folder)
        net = json.loads((folder/"network.json").read_bytes())
        setup = dict(common, view=scripts, probe=net["probe_sha256"])
        if not rows:
            reference = setup
        require(setup == reference, "different motion trial inputs")
        report = visit(folder)
        buffers = report["buffers"]
        require(buffers and buffers["quality"] not in rows, "missing or repeated motion arm")
        if rows:
            require(buffers["full"] == next(iter(rows.values()))["buffers"]["full"],
                    "different full resolution")
        rows[buffers["quality"]] = dict(folder=str(folder), buffers=buffers, mode=report["mode"],
                                        start_ns=net["start_ns"], end_ns=net["probe_end_ns"],
                                        frozen=report["deadlines"]["frozen"],
                                        pre_cut=report["pre_cut"], recovery=report["corrected"],
                                        panel=report["deadlines"]["panel"], allowed=report["deadlines"]["allowed"])
    require(set(rows) == {"default", "motion"}, "missing motion arm")
    return dict(inputs=reference, visits=rows)


def compare_cameras(folders):
    variants, traces, rows = [], set(), []
    require(len(folders) >= 2, "need multiple camera visits")
    # Use the fastest measured inline receipt-to-completion time. Check
    # the source again against its verified score before emitting results.
    costs = []
    for folder in folders:
        trace = json.loads((folder/"network-trace.json").read_bytes())
        event = next(e for e in trace["privateOpenings"] if e["revision"] == "3")
        costs.extend(f[2]-event["at"] for f, sample in zip(trace["walkFrames"], trace["walkDisplays"])
                     if sample.get("trigger") and f[0] >= event["at"])
    require(costs, "missing inline control")
    cost = min(costs)
    for folder in folders:
        setup, variant = camera_inputs(folder)
        if not rows:
            reference = setup
        require(setup == reference, "different camera trial inputs")
        trace = hashlib.sha256((folder/"network-trace.json").read_bytes()).hexdigest()
        require(trace not in traces, "duplicate camera visit")
        traces.add(trace)
        if variant not in variants:
            variants.append(variant)
        log = (folder/"chrome-door.log").read_bytes()
        errors = sum(b"Cannot write to disk" in line or b"Failed to save user data" in line
                     for line in log.splitlines())
        rows.append(dict(folder=str(folder), trace=trace, scripts=variants.index(variant),
                         browser_write_errors=errors, **visit(folder, inline_cost=cost)))
    require({"inline", "frame"} <= {row["mode"] for row in rows}, "missing camera comparison arm")
    require(cost == min(r["trigger_cost_ms"] for r in rows if r["mode"] == "inline"), "wrong inline cost")
    return dict(inputs=reference, scripts=variants, inline_cost_ms=cost, visits=rows)


def audit(matrix, replay, construction=None, channel_root=None):
    channels = channel_delays(channel_root) if channel_root else None
    source = json.loads(construction.read_bytes()) if construction else None
    rows = json.loads(replay.read_bytes())
    require(len(rows) == len({row["trace"] for row in rows}) == 4 and
            {(r["clock"], r["arm"]) for r in rows} ==
            {(c, a) for c in ("frame", "wake") for a in ("control", "extended")}, "missing draw arm")
    output = {}
    for row in rows:
        clock, arm = row["clock"], row["arm"]
        group = clock if arm == "extended" else "wake" if clock == "frame" else "frame"
        output[clock+"_"+arm] = visit(matrix/group/("frame-"+clock), row,
                                           source[clock][arm] if source is not None else None, channels)
    return output


if __name__ == "__main__":
    if sys.argv[1] == "--early-misses":
        print(json.dumps(visit(Path(sys.argv[2]), operator_only=True, early_only=True), indent=2))
    elif sys.argv[1] == "--preview-pacing":
        folder, manifest, wasm = map(Path, sys.argv[2:])
        print(json.dumps(visit(folder, operator_only=True, pacing_assets=(manifest, wasm)), indent=2))
    elif sys.argv[1] == "--recorded-control":
        print(json.dumps(visit(Path(sys.argv[2]), operator_only=True, recorded_control=True), indent=2))
    elif sys.argv[1] == "--compare-path-restarts":
        manifest, wasm, *roots = map(Path, sys.argv[2:])
        print(json.dumps(compare_path_restarts(roots, (manifest, wasm)), indent=2))
    elif sys.argv[1] == "--compare-controls":
        manifest, wasm, *roots = map(Path, sys.argv[2:])
        print(json.dumps(compare_controls(roots, (manifest, wasm)), indent=2))
    elif sys.argv[1] == "--archive-control":
        folder, destination = map(Path, sys.argv[2:])
        print(json.dumps(control_sources(folder, Path(__file__).parent/"visit/route", destination), indent=2))
    elif sys.argv[1] == "--travel-limits":
        folder, manifest, wasm, *source = map(Path, sys.argv[2:])
        require(len(source) <= 1, "expected at most one local control archive")
        print(json.dumps(travel_limits(folder, (manifest, wasm, *source)), indent=2))
    elif sys.argv[1] == "--approach-displays":
        folder, manifest, wasm = map(Path, sys.argv[2:])
        print(json.dumps(visit(folder, approach_assets=(manifest, wasm)), indent=2))
    elif sys.argv[1] == "--restart-displays":
        folder, manifest, wasm = map(Path, sys.argv[2:])
        print(json.dumps(visit(folder, restart_assets=(manifest, wasm)), indent=2))
    elif sys.argv[1] == "--path-slots":
        folder, manifest, wasm, *source = map(Path, sys.argv[2:])
        require(len(source) <= 1, "expected at most one local control archive")
        print(json.dumps(visit(folder, operator_only=True, slot_assets=(manifest, wasm, *source)), indent=2))
    elif sys.argv[1] == "--admission-travel":
        folder, manifest, wasm = map(Path, sys.argv[2:])
        print(json.dumps(visit(folder, admission_assets=(manifest, wasm)), indent=2))
    elif sys.argv[1] == "--camera-clocks":
        folder, manifest, wasm = map(Path, sys.argv[2:])
        print(json.dumps(visit(folder, assets=(manifest, wasm)), indent=2))
    elif sys.argv[1] in ("--compare-reuse", "--compare-frozen"):
        manifest, wasm, *folders = map(Path, sys.argv[2:])
        print(json.dumps(compare_reuse(folders, (manifest, wasm), frozen=sys.argv[1] == "--compare-frozen"), indent=2))
    elif sys.argv[1] in ("--presentation-coverage", "--opaque-coverage"):
        print(json.dumps(compare_poses(list(map(Path, sys.argv[2:])), None, coverage=True,
                                       opaque=sys.argv[1] == "--opaque-coverage"), indent=2))
    elif sys.argv[1] in ("--compare-poses", "--compare-collisions", "--compare-kinematics",
                         "--compare-presentation", "--compare-opaque"):
        manifest, wasm, *roots = map(Path, sys.argv[2:])
        print(json.dumps(compare_poses(roots, (manifest, wasm), collisions=sys.argv[1] in ("--compare-collisions", "--compare-kinematics"),
                                       presentation=sys.argv[1] == "--compare-presentation",
                                       opaque=sys.argv[1] == "--compare-opaque",
                                       kinematics=sys.argv[1] == "--compare-kinematics"), indent=2))
    elif sys.argv[1] == "--compare-idle":
        manifest, wasm, *folders = map(Path, sys.argv[2:])
        print(json.dumps(compare_idle(folders, (manifest, wasm)), indent=2))
    elif sys.argv[1] in ("--compare-operator", "--compare-hold", "--compare-path", "--compare-aa", "--compare-operator-aa", "--compare-scale", "--compare-preview"):
        manifest, wasm, *folders = map(Path, sys.argv[2:])
        print(json.dumps(compare_operator(folders, (manifest, wasm), hold=sys.argv[1] == "--compare-hold",
                                          preview=sys.argv[1] == "--compare-preview",
                                          path=sys.argv[1] == "--compare-path", scale=sys.argv[1] == "--compare-scale",
                                          antialias={"--compare-aa": "walker", "--compare-operator-aa": "operator"}.get(sys.argv[1])), indent=2))
    elif sys.argv[1] == "--compare-motion":
        print(json.dumps(compare_motion(list(map(Path, sys.argv[2:]))), indent=2))
    elif sys.argv[1] == "--compare-cameras":
        print(json.dumps(compare_cameras(list(map(Path, sys.argv[2:]))), indent=2))
    elif sys.argv[1] == "--operator-replacements":
        print(json.dumps(visit(Path(sys.argv[2]), operator_only=True, replacements=True), indent=2))
    elif sys.argv[1] == "--operator-packets":
        print(json.dumps(visit(Path(sys.argv[2]), operator_only=True, packets=True), indent=2))
    elif sys.argv[1] == "--operator-age":
        print(json.dumps(visit(Path(sys.argv[2]), operator_only=True, age_only=True), indent=2))
    elif sys.argv[1] == "--operator":
        print(json.dumps(visit(Path(sys.argv[2]), operator_only=True), indent=2))
    elif sys.argv[1] == "--observed":
        print(json.dumps(visit(Path(sys.argv[2])), indent=2))
    elif sys.argv[1] == "--live":
        folder, replay = map(Path, sys.argv[2:])
        entry = json.loads(replay.read_bytes())
        require("live" in entry, "missing independent receipt")
        print(json.dumps(visit(folder, entry), indent=2))
    else:
        print(json.dumps(audit(*map(Path, sys.argv[1:])), indent=2))
