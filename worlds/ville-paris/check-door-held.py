#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Bound displayed walking error and separate ingress delay from moving recovery."""
import argparse
from bisect import bisect_right
import json
import math
from pathlib import Path
import runpy
import subprocess

HERE = Path(__file__).resolve().parent
AUDIT = runpy.run_path(str(HERE / "check-door-network-trace.py"))
TRIGGER = runpy.run_path(str(HERE / "check-door-draw-trigger.py"))
require, read, digest = (AUDIT[key] for key in ("require", "read", "digest"))


def latest_range(times, early, late):
    require(times and early <= late and times[0] <= early and late <= times[-1], "sample outside history")
    return range(bisect_right(times, early) - 1, bisect_right(times, late))


def visible_range(ends, displays, at, spread):
    # The latest display at either clock extreme bounds possible event indices.
    # Allow every compatible completed draw even if the two uncertainties correlate.
    events = latest_range(displays, at - spread, at + spread)
    return latest_range(ends, displays[events.start] - spread, min(at, displays[events.stop - 1] + spread))


def presentation_window(timing, first, last):
    """Require successive draws with unique presentation feedback across every sample."""
    rows = timing["presented"]
    linked = [(i, (r["display_us"] + timing["offset_us"]) / 1000)
              for i, r in enumerate(rows) if "display_us" in r]
    require(all(i == row["index"] for i, row in enumerate(rows)), "reordered draw indices")
    times = [t for _, t in linked]
    require(times and all(a < b for a, b in zip(times, times[1:])), "ambiguous display order")
    window = latest_range(times, first, last)
    left = linked[window.start][0]
    # A missing draw between the last held foot and its successor could
    # already be visible. Require the next numbered frame as well.
    require(window.stop < len(linked), "missing presentation after scoring window")
    right = linked[window.stop][0]
    require(right - left == len(window), "missing presentation in scoring window")
    return linked, times


def draw_stride(trace):
    frames = trace["walkFrames"]
    if "drawTrigger" in trace:
        TRIGGER["verify"](trace)
        return 2
    if "skippedDraws" not in trace:
        return 1
    skipped = trace["skippedDraws"]
    require(len(frames) > 1 and len(skipped) in (len(frames) - 1, len(frames)), "missing skipped callback")
    for i, t in enumerate(skipped):
        require(frames[i][4] <= t and (i + 1 == len(frames) or t <= frames[i + 1][0]),
                "skipped callback outside its frame gap")
    return 2


def motion_metrics(timing, frames, feet, press, stop):
    rows = timing["presented"]
    require(len(rows) == len(frames) == len(feet) and all("pipeline" in r for r in rows),
            "cadence requires complete compositor histories")
    down = press["downAtUnixMs"]
    nx, nz = press["normalXZ"]
    require(abs(math.hypot(nx, nz) - 1) < .001, "invalid approach direction")
    before = bisect_right([f[1] for f in frames], down) - 1
    require(before >= 0, "missing pre-key foot")
    x, _, z = feet[before]
    times = [(r["display_us"] + timing["offset_us"]) / 1000 for r in rows]
    require(all(a < b for a, b in zip(times, times[1:])), "ambiguous display order")
    spread = timing["spread_us"] / 1000
    progress = [(a - x) * nx + (b - z) * nz for a, _, b in feet]

    def onset(distance):
        i = next((i for i in range(before + 1, len(rows)) if progress[i] >= distance), None)
        require(i is not None and times[i] + spread < stop, "no visible movement before outage")
        return [times[i] - down - spread, times[i] - down + spread]

    intervals = [(b["display_us"] - a["display_us"]) / 1000 for a, b in zip(rows, rows[1:])]
    active = [dt for dt, a, b in zip(intervals, times, times[1:]) if down <= a - spread and b + spread < stop]
    require(active, "no complete presentation interval during approach")
    jumps = [AUDIT["horizontal"](feet[i-1], feet[i]) for i in range(1, len(feet))
             if down <= times[i] - spread and times[i] + spread < stop]
    delays = [(r["display_us"] - r["mark_us"]) / 1000 for r, t in zip(rows, times)
              if down <= t - spread and t + spread < stop]
    return {"onset_ms": onset(.001), "ten_cm_ms": onset(.10), "half_metre_ms": onset(.50),
            "all_intervals_ms": AUDIT["stats"](intervals), "approach_intervals_ms": AUDIT["stats"](active),
            "approach_intervals": len(active), "approach_jump_m": AUDIT["stats"](jumps),
            "approach_latency_ms": AUDIT["stats"](delays), "submission": timing["submission"]}


def restored_error(timing, feet, times, path, restored, clock, duration=1500, normal=None):
    """Hold the host sample fixed and bracket compatible visible frames."""
    lo, hi = clock
    spread = timing["spread_us"] / 1000
    linked, presented = presentation_window(timing, restored - hi - spread, restored + duration - 1 - lo + spread)
    return held_history(presented, [feet[i] for i, _ in linked], times, path, restored,
                        (lo - spread, hi + spread), duration, normal)


def held_history(stamps, feet, times, path, start, clock, duration, normal=None):
    """Compare the last observed client foot at each compatible time to a fixed host foot."""
    lo, hi = clock
    require(len(stamps) == len(feet) and all(a <= b for a, b in zip(stamps, stamps[1:])),
            "invalid client foot history")
    bounds, signed = [], []
    for i in range(duration):
        host = start + i
        region, = latest_range(times, host, host)
        visible = latest_range(stamps, host - hi, host - lo)
        reference = path[region][3]
        errors = [AUDIT["horizontal"](feet[j], reference) for j in visible]
        bounds.append((min(errors), max(errors)))
        if normal is not None:
            nx, nz = normal
            offsets = [(feet[j][0] - reference[0]) * nx + (feet[j][2] - reference[2]) * nz for j in visible]
            signed.append((min(offsets), max(offsets)))
    result = {"samples": len(bounds), "p95_m": [AUDIT["stats"](v)["p95"] for v in zip(*bounds)]}
    if signed:
        lower, upper = zip(*signed)
        result["ahead_10cm_ms"] = [sum(x > .1 for x in edge) for edge in (lower, upper)]
        result["behind_10cm_ms"] = [sum(x < -.1 for x in edge) for edge in (upper, lower)]
    return result


def predictor_events(trace, wire):
    events = sorted(trace["steps"] + trace["acks"], key=lambda e: e["window"]["ordinal"])
    require(all(e["window"]["ordinal"] == i and e["actor"] == wire["actor"] and e["session"] == wire["session"]
                for i, e in enumerate(events, 1)), "incomplete predictor history")
    require(len({(e["realm"], e["generation"]) for e in events}) == 1, "changed predictor")
    require(all(a["doneUnixMs"] <= b["doneUnixMs"] for a, b in zip(events, events[1:])),
            "predictor clock regressed")
    return events


def pending_at_press(events, down, clock, fifo, applied):
    """Split the unacknowledged prefix using actual admission and application times."""
    i = bisect_right([e["doneUnixMs"] for e in events], down)
    require(0 < i < len(events) and events[i-1]["doneUnixMs"] < down < events[i]["atUnixMs"],
            "ambiguous predictor state at key press")
    window = events[i-1]["window"]
    head = int(window["applied"])
    pending = range(head + 1, head + 1 + window["pending"])
    steps = [e for e in events[:i] if "forward" in e and int(e["seq"]) > head]
    require([int(e["seq"]) for e in steps] == list(pending), "missing pending input at key press")
    require(all(n in fifo and n in applied and fifo[n] <= applied[n] for n in pending),
            "missing service for pending input")
    lo, hi = clock
    early, late = down + lo, down + hi

    def depth(at):
        return sum(fifo[n] <= at < applied[n] for n in pending)

    # A queue can grow and shrink inside the clock interval.
    depths = [depth(at) for at in [early, late] + [t for n in pending for t in (fifo[n], applied[n])
                                                  if early < t < late]]
    return {"pending": len(pending), "neutral": sum(e["forward"] == e["right"] == 0 for e in steps),
            "distinct_headings": len({e["heading"] for e in steps}),
            "already_applied": [sum(applied[n] <= t for n in pending) for t in (early, late)],
            "queued": [min(depths), max(depths)],
            "not_admitted": [sum(fifo[n] > t for n in pending) for t in (late, early)]}


def restart_corrections(events, times, path, start, clock, normal):
    """Compare both predictor positions to the same regional foot at callback completion."""
    nx, nz = normal
    lo, hi = clock
    rows = []
    for e in events:
        if not e.get("accepted"):
            continue
        end = e["doneUnixMs"]
        if end + lo < start or end + hi >= start + 1000:
            continue
        n = int(e["seq"])
        count = int(e["headSeq"]) - n
        require(n == int(e["window"]["applied"]) and count == e["replayCount"] == e["window"]["pending"],
                "inconsistent accepted replay")
        refs = latest_range(times, end + lo, end + hi)

        def project(a, b):
            return (a[0] - b[0]) * nx + (a[2] - b[2]) * nz

        def error(foot):
            offsets = [project(foot, path[j][3]) for j in refs]
            return [min(offsets), max(offsets)]

        before, after = error(e["before"]), error(e["after"])
        rows.append({"seq": n, "completion_ms": [end + lo - start, end + hi - start],
                     "draining": e["window"]["draining"], "replayed": count,
                     "before_m": before, "after_m": after,
                     "anchor_shift_m": project(e["feet"], e["before"]),
                     "replay_shift_m": project(e["after"], e["feet"]),
                     "correction_m": project(e["after"], e["before"]),
                     "lag_to_lead": before[1] < -.10 and after[0] > .10})
    return rows


def replay_paths(acks, replays):
    """Keep replay batches separate even when consecutive poses share an applied head."""
    paths, offset = {}, 0
    for ack in acks:
        count = ack["replayCount"]
        require(count >= 0 and offset + count <= len(replays), "missing replay batch")
        if not ack["accepted"]:
            require(count == 0, "rejected pose replayed inputs")
            continue
        seq = int(ack["seq"])
        require(seq + count == int(ack["headSeq"]), "wrong replay head")
        path = [ack["feet"]]
        for j, step in enumerate(replays[offset:offset + count], 1):
            require(all(step[key] == ack[key] for key in ("actor", "session", "realm", "generation"))
                    and int(step["ackSeq"]) == seq and int(step["seq"]) == seq + j, "mixed replay batch")
            require(math.dist(path[-1], step["before"]) < .0001, "discontinuous replay")
            path.append(step["after"])
        require(math.dist(path[-1], ack["after"]) < .0001, "wrong final replay foot")
        paths[ack["window"]["ordinal"]] = path
        offset += count
    require(offset == len(replays), "unclaimed replay steps")
    return paths


def drain_draws(trace, events, clock):
    """Offline draw controls using only the recorded replay against historical panels."""
    paths = replay_paths(trace["acks"], trace["replays"])
    views = {name: [] for name in ("full", "admitted", "timed")}
    choices = []
    current = None
    cursor = 0
    midpoint = sum(clock) / 2
    for frame, display in zip(trace["walkFrames"], trace["walkDisplays"], strict=True):
        ordinal = display["ordinal"]
        require(cursor <= ordinal <= len(events), "invalid draw ordinal")
        for e in events[cursor:ordinal]:
            if not e["window"]["draining"]:
                current = None
            elif e.get("accepted"):
                current = e if e["open"] and "admittedThrough" in e else None
        cursor = ordinal
        draw = frame[1]
        require((not cursor or events[cursor-1]["doneUnixMs"] <= draw)
                and (cursor == len(events) or events[cursor]["atUnixMs"] >= draw), "draw outside callback order")
        choices.append([display["foot"]])
        if current is None:
            for feet in views.values():
                feet.append(display["foot"])
            continue
        path = paths[current["window"]["ordinal"]]
        choices[-1].extend(path)
        admitted = int(current["admittedThrough"]) - int(current["seq"])
        require(0 <= admitted < len(path), "invalid replay admission")
        age_ms = draw + midpoint - int(current["packet"]["preparedUs"]) / 1000
        require(age_ms >= 0, "pose prepared after draw")
        steps = round(age_ms * 60000) // 1000000
        views["full"].append(path[-1])
        views["admitted"].append(path[admitted])
        views["timed"].append(path[min(admitted, steps)])
    return views, choices


def replay_floor(timing, choices, times, path, start, clock, duration, normal, *, before_ms=None):
    """Allow a new, perfect choice of replay prefix and blend at every host millisecond."""
    nx, nz = normal
    require(abs(math.hypot(nx, nz) - 1) < .001, "invalid approach direction")
    length = math.hypot(nx, nz)

    def project(foot):
        return (foot[0] * nx + foot[2] * nz) / length

    spans = []
    for feet in choices:
        points = [project(foot) for foot in feet]
        spans.append((min(points), max(points)))
    lo, hi = clock
    spread = timing["spread_us"] / 1000
    linked, stamps = presentation_window(timing, start - hi - spread, start + duration - 1 - lo + spread)
    errors = []
    for i in range(duration):
        t = start + i
        region, = latest_range(times, t, t)
        target = project(path[region][3])
        visible = latest_range(stamps, t - hi - spread, t - lo + spread)
        ranges = (spans[linked[j][0]] for j in visible)
        errors.append(min(max(a - target, target - b, 0) for a, b in ranges))
    result = {"p95_lower_m": AUDIT["stats"](errors)["p95"], "over_10cm_lower_ms": sum(x > .1 for x in errors)}
    if before_ms is not None:
        result["over_10cm_before_flip_lower_ms"] = sum(x > .1 and i < before_ms for i, x in enumerate(errors))
    return result


def approach_input(trace, wire, press, fifo, applied):
    down = press["downAtUnixMs"]
    rows = [e for e in trace["steps"] if e["actor"] == wire["actor"] and e["session"] == wire["session"]
            and down <= e["atUnixMs"] < press["upAtUnixMs"] and e["forward"] > 0]
    require(rows, "missing forward input")
    first = min(rows, key=lambda e: int(e["seq"]))
    seq = int(first["seq"])
    require(seq in fifo and seq in applied and fifo[seq] <= applied[seq], "missing forward service")
    lo, hi = wire["host_minus_predictor_clock_ms"]
    return {"seq": seq, "pending_after": first["window"]["pending"], "step_ms": first["atUnixMs"] - down,
            "queued_ms": [fifo[seq] - down - hi, fifo[seq] - down - lo], "fifo_ms": applied[seq] - fifo[seq]}


def regional_onset(times, path, press, clock, cut):
    """Measure forward movement from a common stationary reference at the key press."""
    down = press["downAtUnixMs"]
    nx, nz = press["normalXZ"]
    lo, hi = clock
    refs = latest_range(times, down + lo, down + hi)
    origin = path[refs.start][3]
    require(all(AUDIT["horizontal"](path[i][3], origin) < .001 for i in refs),
            "moving regional reference at key press")
    progress = [(at, (foot[0] - origin[0]) * nx + (foot[2] - origin[2]) * nz)
                for at, _, _, foot in path[refs.stop:] if at < cut]

    def onset(distance):
        at = next((t for t, delta in progress if delta >= distance), None)
        require(at is not None, "missing regional approach")
        return [at - down - hi, at - down - lo]

    return {"onset_ms": onset(.001), "ten_cm_ms": onset(.10), "half_metre_ms": onset(.50)}


def movement_index(times, path, restored):
    previous = bisect_right(times, restored) - 1
    require(previous >= 0, "missing pre-restoration position")
    origin = path[previous][3]
    moved = next((i for i in range(previous + 1, len(path))
                  if AUDIT["horizontal"](origin, path[i][3]) >= .001), None)
    require(moved is not None, "no regional movement after restoration")
    return moved


def receive_pause(samples, restored, entry):
    """Longest proven interval of unchanged connection UDP receive count before ingress."""
    rows = [s for s in samples if s["before_us"] >= restored * 1000 and s["send_us"] <= entry * 1000]
    require(rows and "udp_rx" in rows[0], "no path snapshots before ingress")
    start = rows[0]
    best = (0, None)
    for row in rows:
        if row["udp_rx"] != start["udp_rx"]:
            start = row
        # Both counter reads are bracketed. Only the inner gap is certain.
        gap = (row["before_us"] - start["send_us"]) / 1000
        if gap > best[0]:
            best = gap, [start["send_us"] / 1000 - restored, row["before_us"] / 1000 - restored]
    return {"quiet_lower_ms": best[0], "quiet_window_ms": best[1],
            "udp_rx_delta": rows[-1]["udp_rx"] - rows[0]["udp_rx"], "snapshots": len(rows)}


def endpoint_offers(writes, last, restored, entry, clock):
    """Enclose all matching ends, including possible offers during the outage."""
    lo, hi = clock
    possible = [w["atUnixMs"] for w in writes
                if int(w["last"]) == last and w["atUnixMs"] + lo <= entry]
    require(possible, "no compatible offer for gateway endpoint")
    early, late = min(possible) + lo, min(entry, max(possible) + hi)
    return {"last": last, "offers": len(possible), "offer_ms": [early - restored, late - restored],
            "to_gateway_ms": [entry - late, entry - early]}


def resumption(trace, wire, gateway, fifo, restored, restart):
    """Report separate observed boundaries, without matching duplicate packet offers."""
    actor, session = wire["actor"], wire["session"]
    lo, hi = wire["host_minus_predictor_clock_ms"]

    def first(rows):
        stamps = [r["atUnixMs"] - restored for r in rows if r["atUnixMs"] + lo >= restored]
        require(stamps, "missing post-restoration observation")
        return [min(stamps) + lo, min(stamps) + hi]

    writes = [w for w in trace["walkWrites"] if w.get("actor") == actor and w["lane"] == "wt-datagram"
              and w.get("predictor", {}).get("session") == session]
    acks = [a for a in trace["acks"] if a["actor"] == actor and a["session"] == session and a["accepted"]]
    entry = min((t for t, _ in gateway if t >= restored), default=None)
    queued = min((t for t in fifo.values() if t >= restored), default=None)
    require(entry is not None and queued is not None, "missing ingress after restoration")
    ends = {last for t, last in gateway if t == entry}
    require(len(ends) == 1, "ambiguous first gateway endpoint")
    endpoint = endpoint_offers(writes, ends.pop(), restored, entry, (lo, hi))
    return {"endpoint": endpoint, "first_offer_ms": first(writes), "first_accepted_pose_ms": first(acks),
            "first_gateway_ms": entry - restored, "first_extension_ms": queued - restored,
            "gateway_to_movement_ms": restart - entry}


def presentation_misses(timing, feet, eligible, times, path, start, clock, duration, phases=None):
    """Count misses on the original display that a replacement cannot address."""
    lo, hi = clock
    spread = timing["spread_us"] / 1000
    linked, stamps = presentation_window(timing, start - hi - spread, start + duration - 1 - lo + spread)
    first, last = min(eligible), max(eligible)
    categories = ("before", "after", "gap", "eligible", "fixed")
    if phases is not None:
        categories += ("projected", "returning", "ordinary")
    counts = {name: [0, 0] for name in categories}
    for i in range(duration):
        t = start + i
        region, = latest_range(times, t, t)
        visible = latest_range(stamps, t - hi - spread, t - lo + spread)
        misses = []
        for j in visible:
            index = linked[j][0]
            category = ("before" if index < first else "after" if index > last else
                        "eligible" if index in eligible else "gap")
            missed = set()
            if AUDIT["horizontal"](feet[index], path[region][3]) > .10:
                missed.add(category)
                if phases is not None and category == "eligible":
                    missed.add(phases.get(index, "ordinary"))
                if category != "eligible":
                    missed.add("fixed")
            misses.append(missed)
        for name in categories:
            counts[name][0] += all(name in m for m in misses)
            counts[name][1] += any(name in m for m in misses)
    return counts


def stalled_floor(timing, feet, early, fresh, times, path, start, clock, duration):
    """Minimum unavoidable misses with an ideal point inside the stationary 10 cm disc."""
    lo, hi = clock
    spread = timing["spread_us"] / 1000
    linked, stamps = presentation_window(timing, start - hi - spread, start + duration - 1 - lo + spread)
    opening, anchor = early[0]["index"], early[0]["foot"]
    misses = 0
    for offset in range(duration):
        t = start + offset
        region, = latest_range(times, t, t)
        reference = path[region][3]
        visible = latest_range(stamps, t - hi - spread, t - lo + spread)
        # Allow a new optimal point every millisecond, even during a held draw.
        # Two closed 10 cm discs can intersect at exactly 20 cm separation.
        for j in visible:
            i = linked[j][0]
            if i >= fresh:
                break
            if i < opening:
                if AUDIT["horizontal"](feet[i], reference) <= .10:
                    break
            elif AUDIT["horizontal"](anchor, reference) <= .20:
                break
        else:
            misses += 1
    return misses


def last_replaceable_draw(timing, feet, times, path, start, clock, duration):
    """Last draw that can leave at most 5% misses if all replacements are perfect."""
    lo, hi = clock
    spread = timing["spread_us"] / 1000
    linked, stamps = presentation_window(timing, start - hi - spread, start + duration - 1 - lo + spread)
    definite, possible = [], []
    for i in range(duration):
        t = start + i
        region, = latest_range(times, t, t)
        visible = latest_range(stamps, t - hi - spread, t - lo + spread)
        missed = [linked[j][0] for j in visible
                  if AUDIT["horizontal"](feet[linked[j][0]], path[region][3]) > .10]
        # Replacing from draw k leaves only misses at indices strictly below k.
        if missed:
            possible.append(min(missed))
        if len(missed) == len(visible):
            definite.append(max(missed))
    budget = duration // 20

    def threshold(indices):
        return sorted(indices)[budget] if len(indices) > budget else None

    return threshold(possible), threshold(definite)


def known_inputs(trace, ordinal, first_moving):
    """Include even ignored poses when testing what the page could have learned."""
    prior = [a for a in trace["acks"] if a["window"]["ordinal"] <= ordinal]
    require(prior, "missing pose history at deadline")
    applied = max(int(a["seq"]) for a in prior)
    admitted = max(int(a.get("admittedThrough", a["seq"])) for a in prior)
    return {"first_moving": first_moving, "highest_applied": applied, "highest_admitted": admitted,
            "movement_confirmed": applied >= first_moving, "movement_admitted": admitted >= first_moving}


def movement_ingress(first_moving, fifo, gateway):
    """The first logged packet end reaching the sequence need not identify the admitting packet."""
    require(first_moving in fifo, "missing admission for restart sequence")
    entry = next((t for t, last in gateway if last >= first_moving), None)
    require(entry is not None and entry <= fifo[first_moving], "missing gateway prefix before admission")
    return {"sequence": first_moving, "gateway": entry, "admitted": fifo[first_moving]}


def fixed_delay_misses(draws, feet, moving, opened, admitted, received, delay):
    """Perfect correction from each independent evidence boundary on fixed draw starts."""
    times, path, start, (lo, hi), duration, _ = moving
    require(delay >= 0 and len(draws) == len(feet) and all(a < b for a, b in zip(draws, draws[1:])),
            "invalid fixed-delay schedule")
    counts = {name: [0, 0] for name in ("open", "admission", "both", "read")}
    for i in range(duration):
        t = start + i
        region, = latest_range(times, t, t)
        # Work relative to the host sample to retain submillisecond precision.
        visible = latest_range(draws, t - delay - hi, t - delay - lo)
        blocked = []
        for j in visible:
            if AUDIT["horizontal"](feet[j], path[region][3]) <= .10:
                blocked.append((set(), set()))
                continue
            draw = draws[j]
            # This draw is visible for offsets in (t-delay-next, t-delay-draw].
            # Use the same offset to test the host admission event.
            low = max(lo, t - draws[j+1] - delay) if j+1 < len(draws) else lo
            high = min(hi, t - draw - delay)
            fixed = set()
            if draw < opened:
                fixed.update(("open", "both"))
            if draw < received:
                fixed.add("read")
            certain, possible = fixed.copy(), fixed.copy()
            if high < admitted - draw:
                certain.update(("admission", "both"))
            if low < admitted - draw:
                possible.update(("admission", "both"))
            blocked.append((certain, possible))
        for name in counts:
            counts[name][0] += all(name in a for a, _ in blocked)
            counts[name][1] += any(name in b for _, b in blocked)
    return {"delay_ms": delay, **counts}


def notification_profile(network):
    """Check the WebTransport queue actually used by the S5 visit."""
    profile = network["profile"]
    delay, jitter = profile["one_way_delay_ms"], profile["jitter_ms"]
    require(network["transport"] == "webtransport" and network["protocol"] == "udp"
            and 0 <= jitter <= delay, "invalid admission profile")
    for key in ("queues_before", "queues_after"):
        queues = [q for q in network[key] if q["handle"] == "40:" and q["kind"] == "netem"]
        require(len(queues) == 1, "missing WebTransport queue")
        options = queues[0]["options"]
        require(options["delay"]["delay"] == delay / 1000 and options["delay"]["jitter"] == jitter / 1000
                and options["loss-random"]["loss"] == profile["quic_udp_loss_percent"] / 100,
                "different WebTransport impairment")
    return [delay - jitter, delay, delay + jitter]


def notification_budget(draws, stamps, feet, moving, opened, admitted, delays, spread=0,
                        *, chromium_clock=False):
    """Hold one clock alignment over the moving second and sweep all changes of visible draw."""
    times, path, start, (lo, hi), duration, _ = moving
    require(len(draws) == len(stamps) == len(feet) and lo <= hi and spread >= 0
            and all(a < b for a, b in zip(stamps, stamps[1:]))
            and all(a < b for a, b in zip(draws, draws[1:])), "invalid notification schedule")
    # Centre the clocks before taking submillisecond differences.
    slots = [t - start for t in stamps]
    left, right = lo - spread, hi + spread
    latest_range(slots, -right, duration - 1 - left)
    counts = [0] * len(slots)
    changes = {}
    for i in range(duration):
        region, = latest_range(times, start + i, start + i)
        reference = path[region][3]
        visible = latest_range(slots, i - right, i - left)
        previous = None
        for j in reversed(visible):
            miss = int(AUDIT["horizontal"](feet[j], reference) > .10)
            if previous is None:
                counts[j] += miss
            else:
                changes.setdefault(i - slots[j+1], []).append((j, miss, previous))
            previous = miss

    # At exact equality the newer frame is already visible. Each transition
    # takes effect strictly above the boundary, including simultaneous changes.
    budgets, deadlines = [], []
    for edge in sorted(set(changes) | {right}):
        remaining = duration // 20
        for j, misses in enumerate(counts):
            if misses > remaining:
                deadlines.append(j)
                base = draws[j] - admitted
                if chromium_clock:
                    # Update and presentation share the Chromium clock.
                    # Only the opening observation uses the page clock.
                    first_open = draws[j] - opened + max(-spread, left - hi)
                    last_open = draws[j] - opened + min(spread, edge - lo)
                    budgets.append((base + left if first_open >= 0 else -math.inf,
                                    base + edge if last_open >= 0 else -math.inf))
                elif draws[j] < opened:
                    budgets.append((-math.inf, -math.inf))
                else:
                    budgets.append((base + max(lo, left - spread), base + min(hi, edge + spread)))
                break
            remaining -= misses
        else:
            budgets.append((math.inf, math.inf))
        for j, add, remove in changes.get(edge, []):
            counts[j+1] -= remove
            counts[j] += add
        left = edge
    lower = min(a for a, _ in budgets)
    upper = max(b for _, b in budgets)

    def limit(value):
        if math.isfinite(value):
            return value
        return "opening_late" if value < 0 else "already_within_target"

    return {"draw_indices": sorted(set(deadlines)), "budget_ms": [limit(lower), limit(upper)],
            "delivery": [{"delay_ms": d, "fits": "all" if d <= lower else "none" if d > upper else "some"}
                         for d in delays]}


def correction_window(draws, shown, feet, moving, opened, admitted, delays, spread):
    """Bound when the first perfect replacement must appear on the original timeline."""
    times, path, start, (lo, hi), duration, _ = moving
    possible, certain = [], []
    for i in range(duration):
        t = start + i
        region, = latest_range(times, t, t)
        visible = latest_range(shown, t - hi - spread, t - lo + spread)
        misses = [AUDIT["horizontal"](feet[j], path[region][3]) > .10 for j in visible]
        if any(misses):
            possible.append(i)
        if all(misses):
            certain.append(i)
    allowance = duration // 20
    if len(certain) <= allowance:
        return None
    earliest, latest = possible[allowance], certain[allowance]
    trials = []
    for delay in delays:
        # Over-approximate the compatible choices. Even the earliest
        # possible draw cannot use evidence before it reaches the page.
        first = next((j for j, t in enumerate(draws) if t >= opened and t - admitted + hi >= delay), None)
        last = next((j for j, t in enumerate(draws) if t >= opened and t - admitted + lo >= delay), None)
        require(first is not None and last is not None, "missing draw after notification")
        arrival = admitted - start + delay
        draw = [max(arrival, draws[first] - start + lo), draws[last] - start + hi]
        display = [max(draw[0], shown[first] - start + lo - spread), shown[last] - start + hi + spread]
        trials.append({"delay_ms": delay, "arrival_ms": arrival, "draw_indices": [first, last],
                       "first_draw_ms": draw, "first_display_ms": display,
                       "required_advance_ms": [max(0, display[0] - latest), max(0, display[1] - earliest)]})
    return {"deadline_ms": [earliest, latest], "delivery": trials}


def idle_anchor(trace, feet, moving, installed, restored):
    """Diagnostic only. Show the accepted stationary anchor without smoothing during drain."""
    times, path, start, (lo, hi), _, _ = moving
    previous = bisect_right(times, installed) - 1
    end = bisect_right(times, restored) - 1
    require(0 <= previous <= end, "missing cut history")
    travel = [i for i in range(previous + 1, end + 1)
              if AUDIT["horizontal"](path[i-1][3], path[i][3]) >= .001]
    report = {"cut_moving_steps": len(travel),
              "cut_displacement_m": AUDIT["horizontal"](path[previous][3], path[end][3]),
              "cut_open_steps": sum(path[i][2] == "Open" for i in travel), "anchors": []}
    view = feet.copy()
    accepted = {a["window"]["ordinal"]: a for a in trace["acks"] if a["accepted"]}
    anchor = None
    cursor = 0
    for j, display in enumerate(trace["walkDisplays"]):
        for ordinal in range(cursor + 1, display["ordinal"] + 1):
            if ordinal not in accepted:
                continue
            a = accepted[ordinal]
            anchor = None
            if (a["doneUnixMs"] + lo >= restored and a["doneUnixMs"] + hi < start
                    and a["window"]["draining"] and a.get("admittedThrough") == a["seq"]):
                anchor = a
                report["anchors"].append({"seq": a["seq"], "open": a["open"],
                    "completion_ms": [a["doneUnixMs"] - start + d for d in (lo, hi)],
                    "correction_m": AUDIT["horizontal"](a["before"], a["feet"]), "frames": 0})
        cursor = display["ordinal"]
        if anchor:
            view[j] = anchor["feet"]
            report["anchors"][-1]["frames"] += 1
    return report, view


def projection_deadline(trace, timing, row, feet, moving, ingress, delays, cut=None):
    times, path, start, clock, duration, _ = moving
    lo, hi = clock
    ack, = [a for a in trace["acks"] if a["window"]["ordinal"] == row["preparedOrdinal"]]
    require(ack["accepted"] and ack["seq"] == row["seq"] and ack["open"], "unmatched projection anchor")
    packet = ack["packet"]
    hints = [a for a in trace["acks"] if int(a.get("admittedThrough", a["seq"])) >= ingress["sequence"]]
    require(hints, "missing admission evidence")
    earliest = min(hints, key=lambda a: a["packet"]["read"]["readUnixMs"])["packet"]
    observed, = [s for s in trace["states"] if s["source"] == "observe" and s["open"]
                 and all(s[k] == ack[k] for k in ("realm", "actor", "session", "generation", "revision", "ownerEpoch"))]
    for part in (earliest, packet):
        read = part["read"]
        require(read["lane"] == "wt-datagram" and any(
            all(r[k] == read[k] for k in ("connection", "index", "lane", "readUnixMs"))
            and r.get("tick") == part["tick"] and r.get("preparedUs") == part["preparedUs"]
            for r in trace["datagramReads"]), "missing pose datagram")
    evidence = earliest["read"]["readUnixMs"]
    read_at, done = packet["read"]["readUnixMs"], ack["doneUnixMs"]
    require(read_at <= done <= trace["walkFrames"][row["index"]][1], "reversed projection clock")
    prepared = int(packet["preparedUs"]) / 1000
    spread = timing["spread_us"] / 1000

    def deadline(i):
        if i is None:
            return None
        draw = trace["walkFrames"][i][1]
        shown = (timing["presented"][i]["display_us"] + timing["offset_us"]) / 1000
        knowledge = known_inputs(trace, trace["walkDisplays"][i]["ordinal"], ingress["sequence"])
        return {"index": i, "inputs": knowledge, "draw_ms": [draw - start + lo, draw - start + hi],
                "display_ms": [shown - start + lo - spread, shown - start + hi + spread],
                "since_gateway_ms": [draw - ingress["gateway"] + d for d in clock],
                "since_admission_ms": [draw - ingress["admitted"] + d for d in clock],
                "since_open_ms": draw - observed["atUnixMs"],
                "since_preparation_ms": [draw - prepared + lo, draw - prepared + hi],
                "since_evidence_ms": draw - evidence,
                "since_read_ms": draw - read_at, "since_callback_ms": draw - done}

    early, late = last_replaceable_draw(timing, feet, times, path, start, clock, duration)
    draws = [f[1] for f in trace["walkFrames"]]
    sweep = [fixed_delay_misses(draws, feet, moving, observed["atUnixMs"], ingress["admitted"], evidence, n * 1000 / 60)
             for n in range(7)]
    def budget(stamps, uncertainty=0):
        return notification_budget(draws, stamps, feet, moving, observed["atUnixMs"], ingress["admitted"],
                                   delays, uncertainty)

    for result in sweep:
        result["notification"] = budget([d + result["delay_ms"] for d in draws])
    stages = {"completed": budget([f[2] for f in trace["walkFrames"]])}
    boundaries = {"submitted": [], "compositor_draw": [], "swap": [], "presented": []}
    for r in timing["presented"]:
        pipeline = r["pipeline"]
        submit = pipeline["submit_us"]
        draw = submit + pipeline["receive_us"] + pipeline["wait_draw_us"]
        swap = draw + pipeline["draw_us"]
        require(swap + pipeline["swap_us"] == r["display_us"], "inconsistent presentation clock")
        for stage, stamp in zip(boundaries, (submit, draw, swap, r["display_us"]), strict=True):
            boundaries[stage].append((stamp + timing["offset_us"]) / 1000)
    for name, stamps in boundaries.items():
        stages[name] = budget(stamps, spread)
    # Hold the real presentation slots fixed. A later update is an
    # optimistic timing control, with no claim the browser accepts it.
    updates = {"completed": notification_budget([f[2] for f in trace["walkFrames"]],
                                            boundaries["presented"], feet, moving, observed["atUnixMs"],
                                            ingress["admitted"], delays, spread)}
    for name, stamps in boundaries.items():
        updates[name] = notification_budget(stamps, boundaries["presented"], feet, moving, observed["atUnixMs"],
                                         ingress["admitted"], delays, spread, chromium_clock=True)
    window = correction_window(draws, boundaries["presented"], feet, moving, observed["atUnixMs"],
                               ingress["admitted"], delays, spread)
    anchor = None
    if cut is not None:
        anchor, view = idle_anchor(trace, feet, moving, *cut)
        anchor["window"] = correction_window(draws, boundaries["presented"], view, moving, observed["atUnixMs"],
                                             ingress["admitted"], delays, spread)
        anchor["notification"] = notification_budget(draws, boundaries["presented"], view, moving,
                                                      observed["atUnixMs"], ingress["admitted"], delays, spread)
        anchor["largest_jump_m"] = max(AUDIT["horizontal"](a, b) for a, b in zip(view, view[1:]))
    prepared_lag = int(earliest["preparedUs"]) / 1000 - ingress["admitted"]
    require(prepared_lag >= 0, "pose predates admission")
    return {"conservative": deadline(early), "optimistic": deadline(late), "fixed_delay": sweep,
            "first_evidence_preparation_ms": prepared_lag, "notification": stages,
            "late_update": updates, "correction_window": window, "idle_anchor": anchor}


def trigger_control(trace, timing, feet, moving, extra):
    control = TRIGGER["hold_previous"](feet, extra)
    score = restored_error(timing, control, *moving)
    score["response"] = TRIGGER["response"](trace, timing, control, moving[-1])
    return {"response": TRIGGER["response"](trace, timing, feet, moving[-1]), "without_extra": score}


def bounded_history(frames, feet, projected, bounded, extra_steps=None):
    """Check the collision replay independently, through the first ordinary foot it rejoins."""
    targets = {row["index"]: row["foot"] for row in projected}
    view = feet.copy()
    require(targets and bounded and bounded[0]["index"] == min(targets) > 0, "missing bounded projection")
    previous = None
    joined = True
    reports = []
    for row in bounded:
        i = row["index"]
        require(0 < i < len(frames) and (previous is None or i > previous)
                and (joined or i == previous + 1), "gap in bounded path")
        phase = row["phase"]
        require((i in targets and phase == "projected") or
                (i not in targets and not joined and phase in ("returning", "joined")), "invalid bounded phase")
        target = targets.get(i, feet[i])
        elapsed = round(frames[i][1] * 1000) - round(frames[i-1][1] * 1000)
        extra = extra_steps.get(i, 0) if extra_steps else 0
        cap = (math.ceil(elapsed * 60 / 1e6) + 1 + extra) * 1.4 / 60
        jump = AUDIT["horizontal"](view[i-1], row["foot"])
        gap = AUDIT["horizontal"](view[i-1], target)
        residual = AUDIT["horizontal"](row["foot"], target)
        require(elapsed > 0 and abs(row["cap_m"] - cap) < 1e-8 and jump <= cap + .0001,
                "bounded draw exceeds travel")
        require(abs(gap - row["target_gap_m"]) < 1e-8 and abs(residual - row["residual_m"]) < 1e-8,
                "bounded path used a different target")
        joined = phase == "joined"
        require(not joined or row["foot"] == feet[i], "incorrect return foot")
        reports.append(dict(index=i, phase=phase, jump_m=jump, cap_m=cap, residual_m=residual))
        view[i] = row["foot"]
        previous = i
    require(joined and targets.keys() <= {r["index"] for r in reports}, "unfinished bounded projection")
    return view, reports


def opening_history(trace, early, first):
    """Match each early target to the last accepted pose visible on that draw."""
    frames, displays = trace["walkFrames"], trace["walkDisplays"]
    accepted = [a for a in trace["acks"] if a["accepted"]]
    fresh = next((a for a in accepted if a["open"] and a["window"]["draining"]
                 and a["window"]["ordinal"] <= displays[first]["ordinal"]
                 and a["revision"] == "3"), None)
    require(fresh, "missing fresh opening pose")
    observed = next((s for s in trace["states"] if s["source"] == "observe" and s["open"] and s["available"]
                     and s["revision"] == fresh["revision"] and s["ownerEpoch"] == fresh["ownerEpoch"]
                     and s["atUnixMs"] <= fresh["doneUnixMs"]), None)
    require(observed, "opening not observed at draw")
    prior = next((a for a in reversed(accepted) if a["doneUnixMs"] < observed["atUnixMs"]), None)
    eligible = prior and not prior["open"] and prior["window"]["draining"] and prior.get("admittedThrough") is not None
    expected = [i for i in range(first) if eligible and observed["atUnixMs"] <= frames[i][1] < fresh["doneUnixMs"]]
    require([r["index"] for r in early] == expected, "invalid opening draw sequence")
    for row in early:
        i = row["index"]
        ordinal = displays[i]["ordinal"]
        pose = next((a for a in reversed(accepted) if a["window"]["ordinal"] <= ordinal), None)
        require(pose is prior and row["ordinal"] == ordinal and row["poseOrdinal"] == pose["window"]["ordinal"]
                and pose["ownerEpoch"] == observed["ownerEpoch"] and int(pose["revision"]) + 1 == int(observed["revision"])
                and row["seq"] == pose["seq"] and row["admittedThrough"] == pose["admittedThrough"],
                "opening used a different pose")
        count = int(row["admittedThrough"]) - int(row["seq"])
        require(0 <= count <= pose["window"]["pending"] and (count or row["foot"] == pose["feet"]),
                "opening exceeded admission")
    return observed, prior, fresh


NOTIFICATION_MODES = ("paced", "direct", "paced_hold", "direct_hold", "paced_extend", "direct_extend")


def carried_rows(frames, rows, stamp, admission, control):
    """Check absolute command numbers independently of path coordinates."""
    mode = control["mode"]
    sequences = {d["index"]: int(d["seq"]) for d in control.get("prefixes", control["draws"]) if "seq" in d}
    require(sequences.keys() == {r["index"] for r in rows}, "missing carried target")
    targets = []
    for row in rows:
        i, applied = row["index"], int(row["seq"])
        last = applied + len(row["path"]) - 1
        require(applied >= admission["head"] and last >= admission["tail"], "regressed confirmed prefix")
        ceiling = last if mode.endswith("_extend") else admission["tail"]
        if mode.startswith("paced"):
            elapsed = round(frames[i][1] * 1000) - stamp
            ceiling = min(ceiling, admission["head"] + elapsed * 60 // 1000000)
        timed = min(last, applied + math.floor(row["age_ms"] * 60000 + .5) // 1000000)
        if mode.endswith("_age"):
            ceiling = min(last, timed + 4)
        seq = sequences[i]
        require(applied <= seq <= last and seq == max(timed, ceiling), "incorrect carried sequence")
        targets.append(dict(row, foot=row["path"][seq - applied]))
    return targets


EARLY_EXTRA = {"direct_plus_one_age": 1, "direct_plus_two_age": 2}
SERVICE_LEAD = {f"service_{steps}_age": steps for steps in (0, 2, 4, 6)}
RECEIPT_MODES = ("timestamp_age", "receipt_age", "receipt_base_age")
CUMULATIVE_MODES = ("paced_extend", "direct_extend", "paced_age", "direct_age",
                    *EARLY_EXTRA, "direct_open_age", *SERVICE_LEAD)


def service_counts(frames, early, limits, admitted, clock, lead, pending):
    """Use the original clock midpoint, never the offset inferred from later arrivals."""
    midpoint_us = math.floor(sum(clock) * 500 + .5)
    counts = {}
    for row in early:
        i = row["index"]
        if not limits[i]:
            counts[i] = min(4, pending)
            continue
        elapsed = max(0, round(frames[i][1] * 1000) - round(admitted * 1000) + midpoint_us)
        counts[i] = min(limits[i], max(4, elapsed * 60 // 1000000 + lead))
    return counts


def local_history(frames, feet, early, rows, observed, prior, fresh, local_path, control, normal, admission=None):
    """Check speculative travel against both a stationary anchor and the first fresh target."""
    path = local_path["path"]
    stamp = local_path["observedUs"]
    limit = control["limit"]
    if admission:
        require(admission["head"] == int(prior["seq"]) and limit == admission["tail"] - admission["head"]
                and 0 < limit < len(path) and control["mode"] in NOTIFICATION_MODES + CUMULATIVE_MODES + RECEIPT_MODES
                and (control["index"] in {r["index"] for r in early} or
                     ("prefixes" in control and control["index"] == rows[0]["index"])), "invalid notification prefix")
    else:
        require(limit in (4, 48), "invalid speculation limit")
    require(prior and prior["admittedThrough"] == prior["seq"] and path and path[0] == prior["feet"]
            and len(path) == prior["window"]["pending"] + 1
            and stamp == round(observed["atUnixMs"] * 1000), "invalid local opening path")
    require(all(AUDIT["horizontal"](a, b) <= 1.4 / 60 + .0001 for a, b in zip(path, path[1:])),
            "local step exceeds walking speed")
    targets = []
    for row in early:
        i = row["index"]
        elapsed = round(frames[i][1] * 1000) - stamp
        require(elapsed >= 0 and row["foot"] == path[0], "invalid local start")
        waiting = admission and i < control["index"]
        available = control.get("early_limits", {}).get(i, limit)
        count = min(elapsed * 60 // 1000000, 4 if waiting else available, len(path) - 1)
        if waiting and control["mode"] == "direct_open_age":
            count = min(4, len(path) - 1)
        if admission and not waiting and control["mode"].startswith("direct"):
            count = available
        if "service_counts" in control:
            count = control["service_counts"][i]
        targets.append(dict(index=i, foot=path[count]))
    if admission and "_" in control["mode"]:
        rows = carried_rows(frames, rows, stamp, admission, control)
    extra = EARLY_EXTRA.get(control.get("mode"), 0)
    budgets = {i: extra for i, count in control.get("early_limits", {}).items() if count}
    view, draws = bounded_history(frames, feet, targets + rows, control["draws"], budgets)
    if admission:
        by_index = {row["index"]: row["foot"] for row in rows}
        for step in draws:
            if step["index"] in by_index:
                step["target"] = by_index[step["index"]]
    nx, nz = normal

    def forward(a, b):
        return (a[0] - b[0]) * nx + (a[2] - b[2]) * nz

    first = rows[0]["index"]
    previous = view[first-1]
    require(early and early[-1]["index"] == first-1 and frames[first-1][1] < fresh["doneUnixMs"] <= frames[first][1],
            "missing first draw after fresh pose")
    return view, draws, dict(limit=limit,
        stalled_peak_m=max([0] + [forward(view[r["index"]], path[0]) for r in early]),
        stalled_path_m=max(forward(point, path[0]) for point in path[:limit+1]),
        fresh_anchor_gap_m=forward(fresh["feet"], previous),
        draw_anchor_gap_m=forward(rows[0]["path"][0], previous),
        fresh_target_gap_m=forward(rows[0]["foot"], previous),
        fresh_advance_m=forward(view[first], previous))


def admission_event(ingress, snapshots):
    # Preserve the first extension even if another packet has the same timestamp.
    event = next((s for s in snapshots if s[2] >= ingress["sequence"]), None)
    require(event, "missing admission snapshot")
    at, head, tail = event
    require(at == ingress["admitted"] and head < ingress["sequence"] <= tail, "wrong admission event")
    return dict(ingress, head=head, tail=tail)


def receipt_slots(draws, arrival, clock):
    """Clock offsets selecting each first eligible draw. None waits for the fresh pose."""
    lo, hi = clock
    require(lo <= hi and all(a < b for a, b in zip(draws, draws[1:])), "invalid receipt schedule")
    upper = hi
    for i, draw in enumerate(draws):
        edge = arrival - draw
        if edge <= upper:
            yield i, (max(lo, edge), upper)
        if edge <= lo:
            return
        # The preceding draw wins at equality. Close the interval for a
        # conservative presentation bound, without adding an impossible slot.
        upper = min(upper, edge)
    yield None, (lo, upper)


def missing_admission(tail, draw, clock, region, path, sequences, fifo, window_end):
    """Locate the first later regional command within tolerance, only for retrospective scoring."""
    first = bisect_right(sequences, tail)
    require(first <= region, "confirmed path too short despite covering the regional sequence")
    needed = next(sequences[k] for k in range(first, region+1)
                  if AUDIT["horizontal"](path[k][3], path[region][3]) <= .10)
    if needed > window_end:
        return "outside_window"
    require(needed in fifo, "missing FIFO timestamp for required sequence")
    budget = draw - fifo[needed]
    if budget + clock[1] < 0:
        return "not_queued"
    if budget + clock[0] < 0:
        return "uncertain"
    return "queued_40" if budget + clock[0] >= 40 else "queued"


def projection_limits(timing, view, steps, rows, times, path, start, offsets, duration, normal, evidence=None):
    """Compare the same visible draws with instantaneous targets and confirmed prefixes."""
    nx, nz = normal
    length = math.hypot(nx, nz)
    require(abs(length - 1) < .001, "invalid projected direction")
    targets = {s["index"]: s["target"] for s in steps if "target" in s}
    instant = view.copy()
    choices = {}
    held = {}
    transitions = set()
    for row in rows:
        i = row["index"]
        instant[i] = targets.get(i, row["foot"])
        require(instant[i] in row["path"] and 0 < i < len(view) - 1, "target outside confirmed projection")
        choices[i] = row["path"]
        held[i] = [0] * len(row["path"])
        transitions.update((i, i+1))

    lo, hi = offsets
    spread = timing["spread_us"] / 1000
    linked, stamps = presentation_window(timing, start - hi - spread, start + duration - 1 - lo + spread)
    counts = {name: [0, 0] for name in ("bounded", "target", "travel", "selection", "short", "other", "introduced")}
    if evidence:
        frames, sequences, fifo, end = evidence
        tails = {r["index"]: int(r["seq"]) + len(r["path"]) - 1 for r in rows}
        counts.update({key: [0, 0] for key in ("outside_window", "not_queued", "uncertain", "queued", "queued_40")})
    horizontal = AUDIT["horizontal"]
    for offset in range(duration):
        t = start + offset
        region, = latest_range(times, t, t)
        reference = path[region][3]
        visible = latest_range(stamps, t - hi - spread, t - lo + spread)
        hits = []
        for j in visible:
            i = linked[j][0]
            missed = set()
            hits.append(missed)
            if i not in choices:
                continue
            errors = [horizontal(point, reference) > .10 for point in choices[i]]
            if len(visible) == 1:
                for k, error in enumerate(errors):
                    held[i][k] += error
            if horizontal(instant[i], reference) > .10:
                missed.add("target")
            if horizontal(view[i], reference) <= .10:
                if "target" in missed:
                    missed.add("introduced")
                continue
            missed.add("bounded")
            if "target" not in missed:
                missed.add("travel")
            elif not all(errors):
                missed.add("selection")
            elif all((reference[0]-x)*nx + (reference[2]-z)*nz > .10 * length for x, _, z in choices[i]):
                missed.add("short")
                if evidence:
                    missed.add(missing_admission(tails[i], frames[i][1], offsets, region, path, sequences, fifo, end))
            else:
                missed.add("other")
        for key in set.union(*hits):
            counts[key][0] += all(key in h for h in hits)
            counts[key][1] += 1
    score = restored_error(timing, instant, times, path, start, offsets, duration, normal)
    score["max_jump_m"] = max(horizontal(instant[i], instant[i-1]) for i in transitions)
    score["max_reversal_m"] = max([0] + [((instant[i-1][0]-instant[i][0])*nx +
                                         (instant[i-1][2]-instant[i][2])*nz) / length for i in transitions])
    # Choose one prefix per draw, optimistically ignoring ambiguous samples.
    return dict(misses_ms=counts, instant=score, held_prefix_floor_ms=sum(min(v) for v in held.values()))


def score_branch(timing, frames, rows, moving, index, offsets, branch, evidence):
    times, path, start, _, duration, normal = moving
    fresh_onward = set(range(rows[0]["index"], len(frames)))
    view, steps, details = branch
    result = restored_error(timing, view, times, path, start, offsets, duration, normal)
    phases = {s["index"]: s["phase"] for s in steps if s["phase"] != "joined"}
    misses = presentation_misses(timing, view, fresh_onward, times, path, start, offsets, duration, phases)
    result["late_ms"] = {name: misses[name] for name in ("projected", "returning", "ordinary")}
    nx, nz = normal
    advances = [(view[i][0] - view[i-1][0]) * nx + (view[i][2] - view[i-1][2]) * nz
                for i in (s["index"] for s in steps) if i in fresh_onward]
    result["max_reversal_m"] = max([0] + [-d for d in advances])
    result["before_fresh_ms"] = misses["before"]
    result["from_fresh_ms"] = misses["eligible"]
    result["limits"] = projection_limits(timing, view, steps, rows, times, path, start, offsets, duration, normal, evidence)
    require(result["limits"]["misses_ms"]["bounded"] == misses["projected"], "projected phase mismatch")
    return dict(result, index=index, clock_ms=offsets, fresh_advance_m=details["fresh_advance_m"],
                max_jump_m=max(s["jump_m"] for s in steps))



def notified_scores(timing, frames, early, rows, ingress, delays, moving, branches, evidence=None):
    _, _, _, clock, duration, _ = moving
    draws = [frames[r["index"]][1] for r in early]

    def score(index, offsets):
        return score_branch(timing, frames, rows, moving, index, offsets, branches[index], evidence)

    slots = []
    for row, draw in zip(early, draws):
        i = row["index"]
        if draw - ingress["admitted"] + clock[1] >= 0:
            offsets = max(clock[0], ingress["admitted"] - draw), clock[1]
            slots.append(dict(score(i, offsets), delay_budget_ms=[draw - ingress["admitted"] + d for d in offsets]))
    delivery = []
    for delay in delays:
        choices = [score(None if j is None else early[j]["index"], offsets)
                   for j, offsets in receipt_slots(draws, ingress["admitted"] + delay, clock)]
        delivery.append(dict(delay_ms=delay, choices=choices))
    def latest(predicate):
        return next((s["index"] for s in reversed(slots) if predicate(s)), None)

    return dict(slots=slots, delivery=delivery,
                last_before_fresh=latest(lambda s: s["before_fresh_ms"][1] <= duration // 20),
                last_passing=latest(lambda s: s["p95_m"][1] <= .10))


def cumulative_schedules(frames, extensions, delays, clock):
    """Use one page offset across every arrival. Equality permits receipt on the draw."""
    draws = [f[1] for f in frames]
    lo, hi = clock
    require(lo <= hi and all(a < b for a, b in zip(draws, draws[1:])), "invalid cumulative clock")
    schedules = []
    for delay in delays:
        # Subtract large timestamps first to preserve the measured offset precision.
        thresholds = [[at - draw + delay for draw in draws] for at, _ in extensions]
        edges = sorted({lo} | {t for row in thresholds for t in row if lo < t <= hi})
        for left, right in zip(edges, edges[1:] + [hi]):
            events = []
            for row, (_, tail) in zip(thresholds, extensions):
                index = next((i for i, t in enumerate(row) if left >= t), None)
                if index is not None:
                    events.append([index, str(tail)])
            schedules.append(dict(delay_ms=delay, clock_ms=[left, right], events=events))
    return schedules


def receipt_schedules(frames, extensions, delays, clock):
    """Split at every receipt and whole service period under one fixed page clock."""
    low, base, high = delays
    draws = [math.floor(f[1] * 1000 + .5) for f in frames]
    require(extensions and all(a < b for a, b in zip(draws, draws[1:])), "invalid receipt history")
    profiles = {f"fixed_{delay}": [delay] for delay in delays}
    profiles.update(fast_first=[low, high], slow_first=[high, low],
                    lost_first=[base], stale=[base])
    schedules = []
    for name, pattern in profiles.items():
        packets = sorted((round(at * 1000) + round(pattern[j % len(pattern)] * 1000), tail)
                         for j, (at, tail) in enumerate(extensions) if name != "lost_first" or j)
        if name == "stale" and len(packets) > 1:
            packets.insert(2, (packets[1][0], packets[0][1]))
        for window, events, arrival in packet_slots(draws, packets, clock, round(base * 1000)):
            schedules.append(dict(profile=name, clock_ms=window, events=events,
                                  receipt_us=arrival, base_us=round(base * 1000)))
    return schedules


def packet_slots(draws, packets, clock, base_us=None):
    """Split at delivery and, for local clocks, whole elapsed periods."""
    lo, hi = clock
    require(lo <= hi, "invalid packet clock")
    edges = {lo}
    if packets:
        origin = packets[0][0]
        for draw in draws:
            for at, _ in packets:
                edge = (at - draw) / 1000
                if lo < edge <= hi:
                    edges.add(edge)
            # The local estimator can change without another notification.
            for credit in (() if base_us is None else (0, base_us)):
                elapsed = draw + math.floor(lo * 1000) + credit - origin
                step = max(1, elapsed * 60 // 1000000 + 1)
                while step <= 48:
                    edge = (origin - draw - credit + (step * 1000000 + 59) // 60) / 1000
                    if edge > hi:
                        break
                    if edge > lo:
                        edges.add(edge)
                    step += 1
    edges = sorted(edges)
    for left, right in zip(edges, edges[1:] + [hi]):
        offset_us = round(left * 1000) if left != lo else math.floor(left * 1000)
        events = []
        for at, tail in packets:
            i = bisect_right(draws, at - offset_us - 1)
            if i < len(draws):
                events.append([i, str(tail)])
        yield [left, right], events, packets[0][0] - offset_us if events else None


REPEAT_PERIOD_US = 16667


def transmission_slots(draws, clock, slots, lookup, sent, pattern, drop):
    """Apply delays in send order, then retain only surviving arrivals."""
    arrivals = sorted((at + round(pattern[j % len(pattern)] * 1000), n)
                      for j, (at, n) in enumerate(sent) if j >= drop)
    ids = []
    for window, events, _ in packet_slots(draws, arrivals, clock):
        # The regional estimate depends only on delivery draws and tails.
        key = (*window, tuple(map(tuple, events)))
        if key not in lookup:
            lookup[key] = len(slots)
            slots.append(dict(profile="repeat", clock_ms=window, events=events))
        ids.append(lookup[key])
    return ids


def reserved_sends(sends, hold_us, gap_us=REPEAT_PERIOD_US):
    """Reserve one copy. Recover its cost only on actual supersession."""
    require(sends and gap_us > 0 and hold_us >= 0 and all(a <= b and x < y for (a, x), (b, y) in zip(sends, sends[1:])),
            "invalid reserved history")
    first, tail = sends[0]
    due = first + gap_us
    if len(sends) > 1 and sends[1][0] <= due:
        # A newer admission has already been sent when the timer fires.
        return sends, "cancelled"
    output = [sends[0], (due, tail)]
    pending = None
    recovered = False
    for at, current in sends[1:]:
        if pending is not None:
            deadline, previous = pending
            pending = None
            if at <= deadline:
                # The current extension covers the entire waiting prefix.
                recovered = True
            else:
                output.append((deadline, previous))
        if recovered or not hold_us:
            output.append((at, current))
        else:
            pending = (at + hold_us, current)
    if pending is not None:
        output.append(pending)
    require(len(output) == len(sends) + int(not recovered) and output[-1][1] == sends[-1][1],
            "unbalanced repeat reserve")
    return output, "recovered" if recovered else "spent"


def reserve_schedules(frames, extensions, delays, clock):
    """Compare a reserved copy with the original sends under the same loss times."""
    draws = [math.floor(f[1] * 1000 + .5) for f in frames]
    require(all(a < b for a, b in zip(draws, draws[1:])), "invalid reserve draws")
    sends = [(round(at * 1000), tail) for at, tail in extensions]
    first = sends[0][0]
    profiles = {f"fixed_{delay}": [delay] for delay in delays}
    profiles.update(fast_first=[delays[0], delays[2]], slow_first=[delays[2], delays[0]])
    slots, lookup, plans = [], {}, {}
    variants = [("original", None, None)]
    variants.extend((str(hold), hold, REPEAT_PERIOD_US) for hold in (0, 16667, 33334, 50000))
    # Keep the outage fixed while changing only the copy timer.
    variants.extend((f"gap_{ms}", 0, ms * 1000) for ms in range(17, 34))
    for label, hold, gap in variants:
        sent, status = (sends, "baseline") if hold is None else reserved_sends(sends, hold, gap)
        cases = {}
        for loss, cutoff in (("intact", first-1), ("first", first), ("joint", first+REPEAT_PERIOD_US)):
            drop = sum(at <= cutoff for at, _ in sent)
            for name, pattern in profiles.items():
                cases[loss + "_" + name] = transmission_slots(draws, clock, slots, lookup, sent, pattern, drop)
        plans[label] = dict(hold_us=hold, gap_us=gap, status=status,
                            sends=[[at-first, str(tail)] for at, tail in sent], profiles=cases)
    return slots, plans


def reserve_report(plans, scores):
    """Compare the worst compatible score per visit against its matching control."""
    def worst(ids):
        require(ids and all(0 <= i < len(scores) for i in ids), "missing reserve interval")
        return {key: max(scores[i][key][1] for i in ids) for key in ("p95_m", "behind_10cm_ms")}

    reference = {name: worst(ids) for name, ids in plans["original"]["profiles"].items()}
    report = {}
    for key, plan in plans.items():
        paired = {}
        require(plan["profiles"].keys() == reference.keys(), "unpaired reserve profiles")
        for name, ids in plan["profiles"].items():
            result = worst(ids)
            paired[name] = dict(passes=result["p95_m"] <= .10,
                                delta_m=result["p95_m"] - reference[name]["p95_m"],
                                delta_ms=result["behind_10cm_ms"] - reference[name]["behind_10cm_ms"])
        report[key] = dict(plan, paired=paired)
    return dict(period_us=REPEAT_PERIOD_US, plans=report, scores=scores)


def repeat_schedules(frames, extensions, delays, clock):
    """Spend a later extension on a copy. Both transmissions count even on loss."""
    draws = [math.floor(f[1] * 1000 + .5) for f in frames]
    require(all(a < b for a, b in zip(draws, draws[1:])), "invalid repeat draws")
    sends = [(round(at * 1000), tail) for at, tail in extensions]
    if len(sends) < 2:
        return [], {}
    first, tail = sends[0]
    gap = sends[1][0] - first
    low, base, high = delays
    slots, lookup, cases = [], {}, {}

    def add(name, after, pattern, lost, skip=1):
        require(0 <= after < gap, "repeat outside reserved interval")
        require(0 < skip < len(sends), "missing replacement transmission")
        sent = [sends[0], (first + after, tail), *sends[1:skip], *sends[skip+1:]]
        cases[name] = transmission_slots(draws, clock, slots, lookup, sent, pattern, int(lost))

    if REPEAT_PERIOD_US < gap:
        profiles = {f"fixed_{delay}": [delay] for delay in delays}
        profiles.update(fast_first=[low, high], slow_first=[high, low])
        for skip, prefix in ((1, ""), (2, "third_")):
            if skip >= len(sends):
                continue
            for name, pattern in profiles.items():
                add(prefix + "intact_" + name, REPEAT_PERIOD_US, pattern, False, skip)
                add(prefix + "lost_" + name, REPEAT_PERIOD_US, pattern, True, skip)
    for ms in range(0, (gap + 999) // 1000):
        add(ms, ms * 1000, [base], True)
    return slots, cases


def repeat_report(extensions, cases, scores):
    """Group consecutive whole milliseconds only when every compatible score agrees."""
    profiles, sweep = {}, []
    for name, ids in cases.items():
        require(ids and all(0 <= i < len(scores) for i in ids), "missing repeat interval")
        if isinstance(name, str):
            profiles[name] = ids
        elif sweep and sweep[-1]["slots"] == ids and sweep[-1]["last_ms"] + 1 == name:
            sweep[-1]["last_ms"] = name
        else:
            sweep.append(dict(first_ms=name, last_ms=name, slots=ids))
    def passes(ids):
        return all(scores[i]["p95_m"][1] <= .10 for i in ids)

    # A later copy can avoid an early overcorrection. Keep disjoint ranges.
    passing = []
    for row in sweep:
        if passes(row["slots"]):
            if passing and passing[-1][1] + 1 == row["first_ms"]:
                passing[-1][1] = row["last_ms"]
            else:
                passing.append([row["first_ms"], row["last_ms"]])
    return dict(messages=len(extensions), period_us=REPEAT_PERIOD_US, profiles=profiles,
                passing_profiles=[name for name, ids in profiles.items() if passes(ids)],
                passing_ms=passing, sweep=sweep, scores=scores)


def receipt_counts(frames, early, limits, receipt_us, credit_us, pending):
    counts = {}
    for row in early:
        i = row["index"]
        if not limits[i]:
            counts[i] = min(4, pending)
            continue
        elapsed = math.floor(frames[i][1] * 1000 + .5) - receipt_us
        require(elapsed >= 0, "local clock used before receipt")
        counts[i] = min(limits[i], max(4, 4 + (elapsed + credit_us) * 60 // 1000000))
    return counts


def cumulative_rows(rows, events, prefixes):
    require([p["index"] for p in prefixes] == [r["index"] for r in rows], "missing cumulative draw")
    result = []
    tail = 0
    for row, prefix in zip(rows, prefixes):
        applied = int(row["seq"])
        confirmed = applied + len(row["path"]) - 1
        tail = max([confirmed, tail] + [int(n) for i, n in events if i <= row["index"]])
        points = row["path"] + prefix["extra"]
        require(tail == int(prefix["tail"]) and len(points) == tail - applied + 1,
                "incorrect cumulative admission")
        require(all(AUDIT["horizontal"](a, b) <= 1.4 / 60 + .0001
                    for a, b in zip(points[len(row["path"])-1:], prefix["extra"])), "invalid extended motion")
        result.append(dict(row, path=points))
    return result


def early_reach(timing, moving, clock, early, first_fresh, limits, local_path, branch):
    """Optimistic forward reach on a level approach, with pre-evidence draws fixed."""
    times, path, start, _, duration, (nx, nz) = moving
    view, steps, _ = branch
    length = math.hypot(nx, nz)
    require(abs(length - 1) < .001, "invalid reach direction")
    first = early[0]["index"]
    require(list(limits) == list(range(first, first_fresh)), "missing early reach draw")
    ready = next((i for i in limits if limits[i]), first_fresh)
    seed = view[ready-1]

    def forward(foot):
        return ((foot[0]-seed[0])*nx + (foot[2]-seed[2])*nz) / length

    # Ignore collision losses. Each budget includes the same numerical
    # tolerance used to check the bounded trajectory.
    caps = {s["index"]: s["cap_m"] for s in steps}
    reach = [0.0] * 3
    draws = {}
    ceiling = 0
    for i in range(ready, first_fresh):
        count = limits[i]
        require(0 < count < len(local_path), "unavailable early prefix")
        ceiling = max(ceiling, max(map(forward, local_path[:count+1])))
        reach = [min(ceiling, value + caps[i] + extra * 1.4 / 60) + .0001
                 for extra, value in enumerate(reach)]
        require(forward(view[i]) <= reach[0] + 1e-8, "observed foot exceeds reach")
        draws[i] = dict(index=i, commands=count, cap_m=caps[i], available_m=ceiling,
                        reach_m=reach, required_m=None)

    lo, hi = clock
    spread = timing["spread_us"] / 1000
    linked, stamps = presentation_window(timing, start-hi-spread, start+duration-1-lo+spread)
    names = ("before", "opening", "waiting", "fixed", "prefix", "travel", "remaining")
    counts = {name: [0, 0] for name in names}
    floors = [0] * len(reach)
    for offset in range(duration):
        t = start + offset
        region, = latest_range(times, t, t)
        reference = path[region][3]
        needed = forward(reference) - .10
        visible = latest_range(stamps, t-hi-spread, t-lo+spread)
        categories, forced = [], []
        for j in visible:
            i = linked[j][0]
            miss = i < first_fresh and AUDIT["horizontal"](view[i], reference) > .10
            tags = {"before"} if miss else set()
            categories.append(tags)
            if i < ready:
                if miss:
                    tags.update(("fixed", "opening" if i < first else "waiting"))
                forced.append([miss] * len(reach))
            elif i >= first_fresh:
                forced.append([False] * len(reach))
            else:
                row = draws[i]
                required = row["required_m"]
                row["required_m"] = ([needed, needed] if required is None else
                                     [min(required[0], needed), max(required[1], needed)])
                forced.append([needed > value for value in row["reach_m"]])
                if miss:
                    if needed > row["available_m"] + .0001:
                        tags.add("prefix")
                    elif forced[-1][0]:
                        tags.add("travel")
                    else:
                        tags.add("remaining")
        for key in set.union(*categories):
            counts[key][0] += all(key in tags for tags in categories)
            counts[key][1] += 1
        for k, column in enumerate(zip(*forced)):
            floors[k] += all(column)
    return dict(first_usable=ready if draws else None, draws=list(draws.values()),
                misses_ms=counts, lower_ms=floors)


def service_pause(timing, moving, clock, view, first_fresh, anchor, periods):
    """Delay recorded progress while holding notification and presentation times fixed."""
    times, path, start, _, duration, (nx, nz) = moving
    lo, hi = clock
    spread = timing["spread_us"] / 1000
    linked, stamps = presentation_window(timing, start-hi-spread, start+duration-1-lo+spread)
    ahead = [0, 0]
    peak = 0
    for ms in range(duration):
        t = start + ms
        visible = latest_range(stamps, t-hi-spread, t-lo+spread)
        if linked[visible.start][0] >= first_fresh:
            break
        if ms * 60 < periods * 1000:
            reference = anchor
        else:
            region = bisect_right(times, t - periods * 1000 / 60) - 1
            require(region >= 0, "missing delayed regional position")
            reference = path[region][3]
        leads = []
        for j in visible:
            i = linked[j][0]
            if i >= first_fresh:
                leads.append(0)
                continue
            x, _, z = view[i]
            leads.append((x-reference[0])*nx + (z-reference[2])*nz)
        peak = max(peak, max(leads))
        ahead[0] += min(leads) > .10
        ahead[1] += max(leads) > .10
    return dict(periods=periods, ahead_10cm_ms=ahead, peak_lead_m=peak)


def cumulative_scores(timing, frames, feet, early, rows, observed, prior, fresh, local_path, ingress,
                      moving, evidence, schedules, arms, modes=CUMULATIVE_MODES):
    require([(a["schedule"], a["mode"]) for a in arms] ==
            [(j, m) for j in range(len(schedules)) for m in modes], "missing cumulative replay")
    reports = {m: [] for m in modes}
    for arm in arms:
        slot = schedules[arm["schedule"]]
        events = slot["events"]
        head = ingress["head"]
        if "profile" not in slot:
            require(events and int(events[0][1]) == ingress["tail"], "missing initial extension")
        index = next((r["index"] for r in early if events and r["index"] >= events[0][0]), None)

        limits = {r["index"]: max([0] + [int(n) - head for i, n in events if i <= r["index"]]) for r in early}
        extended = cumulative_rows(rows, events, arm["prefixes"])
        control = dict(arm, index=rows[0]["index"] if index is None else index, limit=ingress["tail"]-head, early_limits=limits)
        if arm["mode"] in SERVICE_LEAD or arm["mode"] in RECEIPT_MODES:
            if arm["mode"] in ("receipt_age", "receipt_base_age"):
                credit = slot["base_us"] if arm["mode"] == "receipt_base_age" else 0
                counts = receipt_counts(frames, early, limits, slot["receipt_us"], credit, prior["window"]["pending"])
            else:
                counts = service_counts(frames, early, limits, ingress["admitted"], moving[3],
                                        SERVICE_LEAD.get(arm["mode"], 4), prior["window"]["pending"])
            require({d["index"]: int(d["earlySeq"]) - head for d in arm["draws"] if "earlySeq" in d} == counts,
                    "incorrect admission-time target")
            control["service_counts"] = counts
        branch = local_history(frames, feet, early, extended, observed, prior, fresh, local_path, control,
                               moving[-1], ingress)
        result = score_branch(timing, frames, extended, moving, index, slot["clock_ms"], branch, evidence)
        result["extended_draws"] = sum(bool(p["extra"]) for p in arm["prefixes"])
        if arm["mode"] in ("direct_open_age", "service_4_age", "service_6_age", *RECEIPT_MODES):
            result["pause"] = [service_pause(timing, moving, slot["clock_ms"], branch[0], rows[0]["index"],
                                             prior["feet"], periods) for periods in (0, 2, 4, 6)]
            require(result["pause"][0]["ahead_10cm_ms"][1] <= result["ahead_10cm_ms"][1],
                    "early lead exceeds whole moving count")
        if arm["mode"] in ("direct_age", "direct_open_age"):
            bound = early_reach(timing, moving, slot["clock_ms"], early, rows[0]["index"],
                                limits, local_path["path"], branch)
            require(bound["misses_ms"]["before"] == result["before_fresh_ms"], "early display mismatch")
            result["reach"] = bound
        if arm["mode"] == "direct_open_age":
            waiting = [r for r in early if not limits[r["index"]]]
            result["waiting_displacement_m"] = max((AUDIT["horizontal"](branch[0][r["index"]], prior["feet"])
                                                    for r in waiting), default=0)
            result["waiting_draws"] = len(waiting)
        if arm["mode"] in EARLY_EXTRA:
            baseline = reports["direct_age"][arm["schedule"]]
            floor = baseline["reach"]["lower_ms"][EARLY_EXTRA[arm["mode"]]]
            require(result["before_fresh_ms"][0] >= floor, "early travel bound exceeded")
        if "profile" in slot:
            result["profile"] = slot["profile"]
        else:
            result["delay_ms"] = slot["delay_ms"]
        reports[arm["mode"]].append(result)
    return reports


def open_panel(folder, assets, trace, timing, moving, latency, ingress, sequences, fifo, snapshots):
    end = int(next(s["seq"] for s in trace["steps"] if s["window"]["draining"]))
    extensions = []
    for at, _, tail in snapshots:
        if tail >= ingress["tail"] and (not extensions or tail > extensions[-1][1]):
            extensions.append((at, min(tail, end)))
            if tail >= end:
                break
    delays = notification_profile(read(folder / "network.json"))
    schedules = cumulative_schedules(trace["walkFrames"], extensions, delays, moving[3])
    receipts = receipt_schedules(trace["walkFrames"], extensions, delays, moving[3])
    repeats, cases = repeat_schedules(trace["walkFrames"], extensions, delays, moving[3])
    reserve, plans = reserve_schedules(trace["walkFrames"], extensions, delays, moving[3])
    payload = [[event + ([s["receipt_us"]] if j == 0 else []) for j, event in enumerate(s["events"])]
               for s in receipts]
    replay = json.loads(subprocess.check_output([
        "node", HERE / "visit/route/check-walk-starts.mjs", *assets, folder, "--presentation",
        "--admission-tail=" + str(ingress["tail"]),
        "--admission-us=" + str(round(ingress["admitted"] * 1000)),
        "--repeat-schedules=" + json.dumps([s["events"] for s in repeats + reserve], separators=(",", ":")),
        "--receipt-schedules=" + json.dumps(payload),
        "--admission-schedules=" + json.dumps([s["events"] for s in schedules])]))
    for name in ("network.json", "network-client.json", "network-trace.json",
                 "positions-and-latency.json", "walk-bytes.json"):
        require(digest(folder / name) == replay["files"][name], "changed replay input " + name)
    rows = replay.pop("projected")
    displays = trace["walkDisplays"]
    indices = [r["index"] for r in rows]
    require(indices and indices == sorted(set(indices)) and 0 <= indices[0] <= indices[-1] < len(displays),
            "invalid projection order")
    require(all(displays[r["index"]]["ordinal"] == r["ordinal"] for r in rows), "projection callback mismatch")
    times, path, start, clock, duration, _ = moving
    feet = [s["foot"] for s in displays]
    first = indices[0]
    spread = timing["spread_us"] / 1000
    shown = (timing["presented"][first]["display_us"] + timing["offset_us"]) / 1000
    draw = trace["walkFrames"][first][1]
    lo, hi = clock
    positions = read(folder / "positions-and-latency.json")
    cut = positions["cut_installed_unix_ms"], positions["cut_removed_unix_ms"]
    replay["deadline"] = projection_deadline(trace, timing, rows[0], feet, moving, ingress, delays, cut)
    window = replay["deadline"]["correction_window"]
    if window and "skippedDraws" in trace and "drawTrigger" not in trace:
        replay["available_slots"] = TRIGGER["available_slots"](trace, start, clock, window["deadline_ms"])
    replay.update(draws=len(rows), first_index=first, first_seq=rows[0]["seq"],
                  first_draw_ms=[draw - start + lo, draw - start + hi],
                  first_display_ms=[shown - start + lo - spread, shown - start + hi + spread],
                  recorded_misses_ms=presentation_misses(timing, feet, set(indices), times, path, start, clock, duration))
    if "drawTrigger" in trace:
        replay["first_prefix"] = TRIGGER["first_prefix"](trace, rows[0], moving[-1])
    choices = [[foot] for foot in feet]
    timed, advanced = feet.copy(), feet.copy()
    for row in rows:
        i = row["index"]
        timed[i] = row["foot"]
        choices[i].extend(row["path"])
        # A fixed horizon from the pre-cut approach, independent of the later display slots.
        steps = math.floor((row["age_ms"] + latency) * .06)
        advanced[i] = row["path"][min(steps, len(row["path"]) - 1)]
    bounded, bounded_steps = bounded_history(trace["walkFrames"], feet, rows, replay.pop("bounded"))
    early = replay.pop("early")
    observed, prior, fresh = opening_history(trace, early, first)
    opening, opening_steps = bounded_history(trace["walkFrames"], feet, early + rows, replay.pop("fromOpening"))
    replay["floor"] = replay_floor(timing, choices, *moving)
    replay["horizon_ms"] = latency
    variants = {"timed": (timed, None, {}), "advanced": (advanced, None, {}),
                "bounded": (bounded, bounded_steps, {}), "opening": (opening, opening_steps, {})}
    local_path = replay.pop("localPath", None)
    controls = replay.pop("locals")
    notifications = replay.pop("notifications")
    cumulative = replay.pop("cumulative")
    receipt_arms = replay.pop("receipts")
    repeat_arms = replay.pop("repeats")
    require([c["limit"] for c in controls] == [4, 48], "missing local controls")
    if early and prior["seq"] == prior["admittedThrough"]:
        require(local_path, "missing local path")
        replay["stalled_floor_ms"] = stalled_floor(timing, feet, early, first, times, path, start, clock, duration)
        for control in controls:
            variants["local_" + str(control["limit"])] = local_history(
                trace["walkFrames"], feet, early, rows, observed, prior, fresh, local_path, control, moving[-1])
        require([(c["index"], c["mode"]) for c in notifications] ==
                [(r["index"], m) for r in early for m in NOTIFICATION_MODES], "missing notification branch")
        accepted = {a["window"]["ordinal"]: a for a in trace["acks"] if a["accepted"]}
        for row in rows:
            pose = accepted[row["preparedOrdinal"]]
            require(pose["seq"] == row["seq"] and pose["feet"] == row["path"][0]
                    and int(pose["admittedThrough"]) - int(row["seq"]) == len(row["path"]) - 1,
                    "projection does not match confirmed prefix")
        evidence = trace["walkFrames"], sequences, fifo, int(prior["seq"]) + prior["window"]["pending"]
        replay["cumulative"] = cumulative_scores(timing, trace["walkFrames"], feet, early, rows, observed,
                                                  prior, fresh, local_path, ingress, moving, evidence, schedules,
                                                  cumulative)
        replay["receipt"] = cumulative_scores(timing, trace["walkFrames"], feet, early, rows, observed,
                                               prior, fresh, local_path, ingress, moving, evidence, receipts,
                                               receipt_arms, RECEIPT_MODES)
        repeated = cumulative_scores(timing, trace["walkFrames"], feet, early, rows, observed,
                                     prior, fresh, local_path, ingress, moving, evidence, repeats + reserve,
                                     repeat_arms, ("timestamp_age",))
        scores = repeated["timestamp_age"]
        replay["repeat"] = repeat_report(extensions, cases, scores[:len(repeats)])
        replay["reserve"] = reserve_report(plans, scores[len(repeats):])
        replay["notified"] = {"admission": ingress}
        for mode in NOTIFICATION_MODES:
            branches = {None: variants["local_4"]}
            for control in notifications:
                if control["mode"] == mode:
                    branches[control["index"]] = local_history(
                        trace["walkFrames"], feet, early, rows, observed, prior, fresh, local_path, control,
                        moving[-1], ingress)
            replay["notified"][mode] = notified_scores(
                timing, trace["walkFrames"], early, rows, ingress, delays, moving, branches, evidence)
    for name, (view, steps, details) in variants.items():
        score = restored_error(timing, view, *moving)
        score["max_jump_m"] = max(AUDIT["horizontal"](a, b) for a, b in zip(view, view[1:]))
        score["misses_ms"] = presentation_misses(timing, view, set(indices), times, path, start, clock, duration)
        if name == "opening":
            score["early"] = early
        if name == "opening" or details:
            score.update(details)
            score["before_fresh_ms"] = score["misses_ms"]["before"]
            score["misses_ms"] = presentation_misses(timing, view, set(indices) | {r["index"] for r in early},
                                                      times, path, start, clock, duration)
        if steps:
            score["draws"] = steps
            score["first_jump_m"] = steps[0]["jump_m"]
            score["max_bounded_jump_m"] = max(s["jump_m"] for s in steps)
            score["return_jump_m"] = steps[-1]["jump_m"]
        if "drawTrigger" in trace:
            extra = TRIGGER["verify"](trace)
            score.update(trigger_control(trace, timing, view, moving, extra))
            affected = ([r["index"] for r in steps] if steps else
                        sorted(set(indices) | {i+1 for i in indices if i+1 < len(view)}))
            score["max_projection_jump_m"] = max(AUDIT["horizontal"](view[i-1], view[i]) for i in affected)
            score["first_jump_m"] = AUDIT["horizontal"](view[affected[0]-1], view[affected[0]])
            score["first_promoted"] = affected[0] in extra
        replay[name] = score
    return replay


def held(folder, *, cadence=False, assets=None):
    trace_path = folder / "network-trace.json"
    trace = read(trace_path)
    positions = read(folder / "positions-and-latency.json")
    client = read(folder / "network-client.json")
    wire = read(folder / "walk-bytes.json")
    for name in ("network-trace.json", "network-client.json", "network.json", "region.log"):
        require(digest(folder / name) == positions["files"][name], "changed input " + name)
    require(wire["trace_sha256"] == positions["files"]["network-trace.json"]
            and wire["network_sha256"] == positions["files"]["network.json"]
            and wire["actor"] == positions["actor"], "different clock capture")
    report, = json.loads(subprocess.check_output([
        "node", HERE / "visit/route/walk-frame-gaps.mjs", trace_path]))
    require(report["sha256"] == wire["trace_sha256"], "timeline trace changed")
    timing = report["timeline"]
    spread = timing["spread_us"] / 1000
    displays = sorted((e["ts"] + timing["offset_us"]) / 1000 for e in trace["timeline"]["events"]
                      if e["name"] == "Display::FrameDisplayed" and e["ph"] == "I")
    frames = trace["walkFrames"]
    starts = [f[1] for f in frames]
    ends = [f[2] for f in frames]
    feet = [s["foot"] for s in trace["walkDisplays"]]
    require(len(feet) == len(frames), "missing displayed foot")
    steps, _ = AUDIT["regional"](folder / "region.log")
    sequences = sorted(n for actor, n in steps if actor == positions["actor"])
    path = [steps[positions["actor"], n] for n in sequences]
    times = [v[0] for v in path]
    require(times and times == sorted(times), "regional time regression")
    lo, hi = wire["host_minus_predictor_clock_ms"]
    press = client["presses"][-1]
    require(press["opening"] == 3, "missing courtyard approach")
    down = press["downAtUnixMs"]
    stop = positions["cut_installed_unix_ms"] - hi
    require(down < stop < press["upAtUnixMs"], "invalid pre-cut interval")

    def score(samples, indices):
        bounds = []
        for t in samples:
            refs = latest_range(times, t + lo, t + hi)
            errors = [AUDIT["horizontal"](feet[i], path[j][3]) for i in indices(t) for j in refs]
            bounds.append((min(errors), max(errors)))
        require(bounds, "empty scoring interval")
        return {"samples": len(bounds), "p95_m": [AUDIT["stats"](v)["p95"] for v in zip(*bounds)]}

    draws = [t for t in starts if down <= t < stop]
    samples = [down + i for i in range(math.ceil(stop - down)) if down + i < stop]
    def drawn(t):
        return latest_range(starts, t, t)

    result = {
        "trace_sha256": report["sha256"], "clock_ms": [lo, hi], "spread_ms": spread,
        "draw": score(draws, drawn), "held": score(samples, drawn),
        "completed": score(samples, lambda t: latest_range(ends, t, t)),
        "display_proxy": score(samples, lambda t: visible_range(ends, displays, t, spread)),
    }

    if cadence:
        require("presented" in timing, "missing presentation feedback")
        require(any(k["trusted"] and k["name"] == "keydown" and k["atUnixMs"] == down for k in client["keys"]),
                "missing trusted key press")
        result["stride"] = draw_stride(trace)
        result["motion"] = motion_metrics(timing, frames, feet, press, stop)
        result["regional_motion"] = regional_onset(times, path, press, (lo, hi), positions["cut_installed_unix_ms"])
        restored = positions["cut_removed_unix_ms"]
        moved = movement_index(times, path, restored)
        restart = times[moved]
        fifo_audit = runpy.run_path(str(HERE / "check-door-fifo-wait.py"))
        fifo, applied, _, snapshots, gateway = fifo_audit["regional"](folder / "region.log", wire["actor"], wire["session"])
        result["approach_input"] = approach_input(trace, wire, press, fifo, applied)
        result["resumption"] = resumption(trace, wire, gateway, fifo, restored, restart)
        if "osage_datagram_queue=trace" in read(folder / "network.json").get("region_log_filter", ""):
            admission = runpy.run_path(str(HERE / "summarize-door-admission.py"))
            log = folder / "region.log"
            events = admission["MIRROR"]["read_server"](log)
            samples_quic, *_ = admission["quic_samples"](log, wire["session"], events)
            if "udp_rx" in samples_quic[0]:
                entry = restored + result["resumption"]["first_gateway_ms"]
                result["receive"] = receive_pause(samples_quic, restored, entry)
        if "drawTrigger" in trace:
            result["trigger"] = TRIGGER["score"](trace, timing, restart, (lo, hi))
        result["restart_delay_ms"] = restart - restored
        result["restored_1500ms"] = restored_error(timing, feet, times, path, restored, (lo, hi))
        moving = times, path, restart, (lo, hi), 1000, press["normalXZ"]
        result["moving_1000ms"] = restored_error(timing, feet, *moving)
        if "trigger" in result:
            extra = result["trigger"]["extra_indices"]
            result["trigger"].update(trigger_control(trace, timing, feet, moving, extra))
        result["moving_completed_1000ms"] = held_history(ends, feet, *moving)
        if assets:
            horizon = result["motion"]["approach_latency_ms"]["median"]
            ingress = admission_event(movement_ingress(sequences[moved], fifo, gateway), snapshots)
            result["open_panel"] = open_panel(folder, assets, trace, timing, moving, horizon, ingress, sequences, fifo, snapshots)
        callbacks = predictor_events(trace, wire)
        result["drain_draws"] = {}
        views, choices = drain_draws(trace, callbacks, (lo, hi))
        corrections = restart_corrections(callbacks, times, path, restart, (lo, hi), press["normalXZ"])
        result["restart_corrections"] = corrections
        flip = next((row["completion_ms"][0] for row in corrections if row["lag_to_lead"]), None)
        result["replay_floor"] = replay_floor(timing, choices, *moving, before_ms=flip)
        for name, view in views.items():
            view_score = restored_error(timing, view, *moving)
            # Include switches back to the recorded view on drain release.
            view_score["max_jump_m"] = max(AUDIT["horizontal"](a, b) for a, b in zip(view, view[1:]))
            result["drain_draws"][name] = view_score
        result["pending_at_press"] = pending_at_press(callbacks, down, (lo, hi), fifo, applied)
        result["moving_predictor_1000ms"] = held_history(
            [e["doneUnixMs"] for e in callbacks], [e["after"] for e in callbacks], *moving)

    if "presented" in timing:
        require(len(timing["presented"]) == len(feet), "missing frame marks")
        linked, presented = presentation_window(timing, samples[0] - spread, samples[-1] + spread)

        def at_display(t):
            return [linked[i][0] for i in latest_range(presented, t - spread, t + spread)]

        # Optimistic control. Preserve the observed display slots, replacing
        # a frame only with a successor whose mark already exists at that slot.
        rows = timing["presented"]

        def one_newer(t):
            return [i + 1 if i + 1 < len(rows) and rows[i + 1]["mark_us"] <= rows[i]["display_us"] else i
                    for i in at_display(t)]

        result["one_newer"] = score(samples, one_newer)
        result["presented"] = score(samples, at_display)
        if cadence:
            require(len(samples) >= 400, "incomplete initial movement interval")
            result["initial_400ms"] = score(samples[:400], at_display)
        result["presented"]["outside_proxy"] = sum(
            set(at_display(t)).isdisjoint(visible_range(ends, displays, t, spread)) for t in samples)
    return result


def check_pair_inputs(control, candidate):
    for key in ("assets", "server_sha256", "manifest_sha256", "probe_files_sha256",
                "audit_files_sha256", "scenario_sha256", "observer_sha256", "turn_ms"):
        require(control[key] == candidate[key], "different pair input " + key)
    orders = []
    for report in (control, candidate):
        require(report["comparison"] == "frame-pair", "expected frame-pair capture")
        trials = sorted(report["trials"], key=lambda t: t["order"])
        require([t["order"] for t in trials] == [1, 2], "expected two ordered visits")
        names = [t["name"] for t in trials]
        require(set(names) == {"frame-frame", "frame-wake"}, "missing clock")
        require(all(t["complete"] and t["name"] == t["directory"] and t["mode"] == "page"
                    and t["transport"] == "webtransport" for t in trials), "invalid visit")
        orders.append(names)
    require(orders[0] == orders[1][::-1], "clock order must be reversed")


def check_chronology(windows):
    previous = None
    for start, end in windows:
        require(start < end and (previous is None or previous < start), "overlapping or reordered visits")
        previous = end


def compare_pairs(control, candidate, assets=None, *, triggers=False):
    paths = [control, candidate]
    reports = [read(p / "paired-trials.json") for p in paths]
    check_pair_inputs(*reports)
    results = {}
    for stride, (path, report) in enumerate(zip(paths, reports), 1):
        for trial in report["trials"]:
            folder = path / trial["directory"]
            require(digest(folder / "network.json") == trial["network_sha256"], "changed trial receipt")
            metrics = held(folder, cadence=True, assets=assets)
            require(metrics["trace_sha256"] == trial["trace_sha256"], "wrong trace")
            if triggers:
                mode = ("observe", "promote")[stride - 1]
                require(metrics["stride"] == 2 and metrics.get("trigger", {}).get("mode") == mode,
                        "wrong trigger arm")
            else:
                require("trigger" not in metrics and metrics["stride"] == stride, "wrong draw stride")
            clock = trial["name"].removeprefix("frame-")
            turn = read(folder / "network-client.json")["turn"]
            require(turn["clock"] == clock and turn["targetMs"] == report["turn_ms"], "wrong turn")
            results.setdefault(clock, []).append(metrics)
    return results


def compare_orders(paths, assets=None):
    """Require alternating clock order across four chronological pairs on one host boot."""
    spaced_a, ordinary_a, ordinary_b, spaced_b = paths
    reports = [read(p / "paired-trials.json") for p in paths]
    # The adjacent ordinary pairs tie the two independent comparisons together.
    check_pair_inputs(reports[1], reports[2])
    windows = []
    for path, report in zip(paths, reports):
        for trial in sorted(report["trials"], key=lambda t: t["order"]):
            receipt = read(path / trial["directory"] / "network.json")
            require(receipt["clock"] == "time.monotonic_ns on the local Linux host", "wrong trial clock")
            windows.append((receipt["start_ns"], receipt["probe_end_ns"]))
    check_chronology(windows)
    return {"spaced_first": compare_pairs(ordinary_a, spaced_a, assets),
            "ordinary_first": compare_pairs(ordinary_b, spaced_b, assets)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--cadence", action="store_true")
    modes.add_argument("--trigger-pairs", action="store_true", help="compare observed and promoted spaced draws")
    modes.add_argument("--stride-pairs", action="store_true", help="compare ordinary and spaced pair directories")
    modes.add_argument("--stride-orders", action="store_true",
                       help="four chronological pairs on one host boot, spaced ordinary ordinary spaced")
    parser.add_argument("--open-panel", type=Path, nargs=2, metavar=("MANIFEST", "WASM"),
                        help="score independent open-panel draws with cadence checks")
    parser.add_argument("folders", type=Path, nargs="+")
    args = parser.parse_args()
    if args.stride_orders:
        if len(args.folders) != 4:
            parser.error("--stride-orders requires four pair directories")
        output = compare_orders(args.folders, args.open_panel)
    elif args.stride_pairs or args.trigger_pairs:
        if len(args.folders) != 2:
            parser.error("expected two pair directories")
        output = compare_pairs(*args.folders, assets=args.open_panel, triggers=args.trigger_pairs)
    else:
        output = [held(folder, cadence=args.cadence or bool(args.open_panel), assets=args.open_panel) for folder in args.folders]
    print(json.dumps(output, allow_nan=False, indent=2))
