#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Recompute the four-worker fixture from per-update and per-client samples."""
import argparse
import json
import re
import sys
from math import ceil, isfinite
from pathlib import Path


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


def natural(n):
    return type(n) is int and n >= 0


def rank(values, p):
    ordered = sorted(values)
    require(ordered, "missing samples")
    return ordered[ceil(len(ordered) * p / 100) - 1]


def delivery(players, name, start, end, field):
    visit = ["balanced", "packed", "returned"].index(name)
    begin, finish = start * 1000000, end * 1000000
    maxima = []
    silent = 0
    for i, player in enumerate(players):
        arrivals = {peer["actors"][visit if j % 4 else 0]: [begin]
                    for j, peer in enumerate(players)
                    if i != j and (visit == 1 or i % 4 == j % 4)}
        for at, actor in player[field]:
            if begin <= at < finish and actor in arrivals:
                arrivals[actor].append(at)
        for times in arrivals.values():
            silent += len(times) == 1
            times.append(finish)
            maxima.append(max(b - a for a, b in zip(times, times[1:])))
    return dict(pairs=len(maxima), silent=silent, worst_us=max(maxima),
                p95_max_gap_us=rank(maxima, 95))


def packed_repeats(players):
    """Screen validated translations only. No packet sizes or orientations are inferred."""
    avatars = {actor for player in players for actor in player["actors"]}
    total = nonplayer = repeats = candidates = 0
    original, retained, guarded = [], [], []
    for player in players:
        require(player.get("warm_frames") and player.get("packed_frames"), "repeat analysis needs warm and packed frames")
        history = {}
        streams = {}
        for _, tick, _, roots in player["warm_frames"] + player["packed_frames"]:
            packed = tick >= 211
            for actor, xyz in roots:
                total += packed
                if actor in avatars:
                    continue
                nonplayer += packed
                previous, run, last, kept = history.get(actor, (None, 0, None, None))
                run = run + 1 if xyz == previous else 1
                skip = packed and run >= 3 and last // 30 == tick // 30
                if packed and last is not None:
                    repeats += run >= 2
                    candidates += skip
                    original.append(tick - last)
                    if not skip:
                        retained.append(tick - kept)
                history[actor] = xyz, run, tick, kept if skip else tick
                streams.setdefault(actor, []).append((tick, skip))
        for stream in streams.values():
            # Offline only. Keep the last opportunity before a gap or the end.
            prior = stream[0][0]
            for i, (tick, skip) in enumerate(stream[1:], 1):
                if skip and i + 1 < len(stream) and stream[i + 1][0] - prior <= 30:
                    continue
                if tick >= 211:
                    guarded.append(tick - prior)
                prior = tick

    def gaps(values):
        return dict(intervals=len(values), over_30=sum(v > 30 for v in values),
                    max_ticks=max(values, default=None), p95_ticks=rank(values, 95) if values else None)

    return dict(roots=total, nonplayer=nonplayer, repeated=repeats, candidates=candidates,
                ten_percent=total > 0 and candidates * 10 >= total,
                guarded_candidates=len(original) - len(guarded),
                original=gaps(original), retained=gaps(retained), guarded=gaps(guarded))


def packed_timing(data):
    """Diagnose incomplete capture without substituting for strict playout."""
    epoch, hub = data["epoch_us"], data["workers"][0]
    expected = range(211, 360)
    require(len(data["players"]) == 64 and len(hub) >= 359, "incomplete packed timing population")
    missing = duplicates = outside = late = without_self = 0
    start, stamp, receipt, total = [], [], [], []
    worst = None
    final_margin = []
    for i, player in enumerate(data["players"]):
        actor = player["actors"][1 if i % 4 else 0]
        seen = set()
        for at, tick, sent, roots in player["packed_frames"]:
            require(natural(tick) and natural(at) and natural(sent), "invalid packed timing sample")
            if tick not in expected:
                outside += 1
                continue
            if tick in seen:
                duplicates += 1
                continue
            seen.add(tick)
            late += at >= 12000000
            if tick == 359:
                final_margin.append(12000000 - at)
            without_self += actor not in dict(roots)
            require(hub[tick-1]["tick"] == tick, "mismatched hub timing")
            begin = hub[tick-1]["begin_us"]
            scheduled = tick * 1000000 // 30
            start.append(begin - epoch - scheduled)
            stamp.append(sent - begin)
            receipt.append(epoch + at - sent)
            total.append(at - scheduled)
            if worst is None or total[-1] > worst["total_us"]:
                worst = dict(reader=i, tick=tick, start_us=start[-1], before_stamp_us=stamp[-1],
                             after_stamp_us=receipt[-1], total_us=total[-1])
        missing += len(expected) - len(seen)

    def stats(values):
        if values:
            return dict(min=min(values), p50=rank(values, 50), p95=rank(values, 95),
                        p99=rank(values, 99), max=max(values))
        return None

    return dict(expected=64*len(expected), received=len(total), missing=missing, duplicate=duplicates,
                outside=outside, late=late, without_self=without_self, worst=worst,
                start_us=stats(start), before_stamp_us=stats(stamp), after_stamp_us=stats(receipt),
                total_us=stats(total), final_missing=64-len(final_margin),
                final_late=sum(v <= 0 for v in final_margin), final_margin_us=stats(final_margin))


def check_packed_poses(players, active, frames):
    own = {actor: [dict(row[3])[actor] for row in stream]
           for actor, stream in zip(active, frames, strict=True)}
    for player, actor, stream in zip(players, active, frames, strict=True):
        observed, last = [], {}
        for i, (frame, poses) in enumerate(zip(stream, player["packed_poses"], strict=True)):
            seen = set()
            for peer, applied, xyz in poses:
                require(natural(peer) and peer != actor and peer in own and peer not in seen,
                        "unexpected remote pose")
                require(natural(applied) and applied >= last.get(peer, 0), "remote sequence regression")
                require(xyz == own[peer][i], "remote pose disagrees with current root")
                seen.add(peer)
                last[peer] = applied
                observed.append([frame[0], peer])
        expected = [r for r in player["remote_poses"] if stream[0][0] <= r[0] <= stream[-1][0]]
        require(observed == expected, "packed poses disagree with SDK")


def check_certificates(report, players):
    """The aligned fixture separately verifies every XYZ against the same-tick owner."""
    mode = report.get("certified_translations")
    require(type(mode) is bool and report.get("warm_history") is True, "missing projection declaration")
    total = certified = 0
    for player in players:
        flags = player.get("pose_certificates")
        require(type(flags) is list, "missing pose certificates")
        poses = (pose for packet in player["warm_poses"] + player["packed_poses"] for pose in packet)
        for flag, (_, applied, _) in zip(flags, poses, strict=True):
            require(flag is (mode and applied > 0), "wrong pose certificate")
            certified += flag
            total += 1
    require(total and (not mode or certified), "no projection evidence")
    return dict(observed=total, certified=certified)


def check_entries(report, players):
    require(report.get("hub_entries") is True and report.get("warm_history") is True, "hub entry declaration")
    actors = {p["actors"][1 if i % 4 else 0] for i, p in enumerate(players)}
    positions = {}
    for p in players:
        prior, seen = 0, set()
        for arrival, actor, tick, position in p.get("hub_entries", []):
            require(natural(arrival) and prior <= arrival <= p["warm_frames"][0][0], "late hub entry")
            require(natural(actor) and actor in actors and actor not in seen, "invalid hub actor")
            require(natural(tick) and tick < 190 and len(position) == 3 and all(map(isfinite, position)),
                    "bad hub entry")
            require(positions.setdefault((actor, tick), position) == position, "conflicting hub entry")
            prior = arrival
            seen.add(actor)
        require(seen == actors, "missing hub actor")


def check_history(report, players, hub, epoch):
    require(report.get("warm_history") is True and report.get("packed_poses") is True,
            "missing warm history declaration")
    require(all(w["members"] == 64 for w in hub[189:210]), "warm history population")
    joined = []
    for p in players:
        require(len(p.get("warm_frames", [])) == len(p.get("warm_poses", [])) == 21, "warm frame count")
        joined.append(dict(p, packed_frames=p["warm_frames"] + p["packed_frames"],
                           packed_poses=p["warm_poses"] + p["packed_poses"]))
    check_playout(joined, hub, epoch, start=190)


def check_playout(players, hub, epoch, start=211):
    """Match the packed replay to SDK arrivals and each sender's own 30 Hz stream."""
    active = [p["actors"][1 if i % 4 else 0] for i, p in enumerate(players)]
    frames = [p["packed_frames"] for p in players]
    require(all(len(stream) == 360 - start for stream in frames), "packed frame count")
    for actor, stream, player in zip(active, frames, players, strict=True):
        prior = 0
        received = []
        for at, _, _, roots in stream:
            require(natural(at) and prior <= at < 12000000, "packed arrival")
            prior = at
            received.extend([at, peer] for peer, _ in roots if peer != actor)
        expected = [r for r in player["transforms"] if stream[0][0] <= r[0] <= stream[-1][0]]
        require(received == expected, "packed arrivals disagree with SDK")
    previous = epoch
    for tick, packets in enumerate(zip(*frames, strict=True), start):
        stamp = packets[0][2]
        require(natural(stamp) and previous < stamp and hub[tick-1]["begin_us"] <= stamp < hub[tick]["begin_us"],
                "packed server time")
        previous = stamp
        samples = []
        for actor, (_, index, sent, roots) in zip(active, packets, strict=True):
            require(index == tick and sent == stamp, "packed clock disagreement")
            positions = dict(roots)
            require(actor in positions and len(positions) == len(roots), "missing or duplicate root")
            for peer, xyz in roots:
                require(natural(peer) and len(xyz) == 3 and all(isfinite(x) for x in xyz), "bad root")
            samples.append(positions)
        reference = {actor: poses[actor] for actor, poses in zip(active, samples, strict=True)}
        for poses in samples:
            require(all(poses[k] == reference[k] for k in poses.keys() & reference.keys()), "wrong remote root")

    if any("packed_poses" in p for p in players):
        require(all("packed_poses" in p for p in players), "partial packed pose coverage")
        check_packed_poses(players, active, frames)


def resident_cost(data):
    report = data["report"]
    mode = report["resident_mode"]
    commits = report["resident_commits"]
    require(mode in ("clock", "checkpoints", "async") and len(commits) == 4, "resident mode or worker count")
    saves, updates, other = [], [], []
    signatures = []
    writers = report.get("resident_writers", [])
    require(("resident_writers" in report) == (mode == "async") and
            len(writers) == (4 if mode == "async" else 0), "resident writer count")
    fences, completions, lags, main = [], [], [], []
    for i, (worker, records) in enumerate(zip(data["workers"], commits, strict=True)):
        prior, anchors = 0, 0
        signature = []
        for record in records:
            require(all(map(natural, record.values())), "invalid resident sample")
            tick, ns = record["tick"], record["ns"]
            require(prior < tick <= 660 and 0 < ns <= worker[tick-1]["ns"], "resident tick or duration")
            require(record["residents"] == record["active"] == 128, "incomplete resident population")
            require(record["saved"] == (128 if mode != "clock" else 0), "resident snapshot size")
            require(record["corrected"] in (0, 1) and anchors <= record["anchors"] <= 128, "resident anchors")
            if mode != "clock":
                require(tick - prior <= 30, "late checkpoint")
            if record["corrected"]:
                signature.append((tick, record["anchors"]))
            else:
                require(mode != "clock" and tick - prior == 30 and anchors == record["anchors"],
                        "unexpected resident write")
            prior, anchors = tick, record["anchors"]
            saves.append(ns)
            updates.append(worker[tick-1]["ns"])
        require(anchors >= 64 and signature, "missing detours")
        require(mode == "clock" or 660 - prior < 30, "missing final checkpoint")
        signatures.append(signature)
        written = {r["tick"]: r["ns"] for r in records}
        costs = [written.get(t, 0) for t in range(1, 661)]
        if writers:
            writer = writers[i]
            last = 0
            for tick, (at, durable, wait) in zip(range(1, 661), writer["fences"], strict=True):
                require(all(map(natural, (at, durable, wait))) and tick == at and
                        last <= durable < tick <= durable + 30 and (not durable or durable in written),
                        "invalid resident recovery floor")
                require(wait <= written.get(tick, worker[tick-1]["ns"]), "resident wait exceeds update")
                if tick not in written:
                    costs[tick-1] = wait
                fences.append(wait)
                lags.append(tick - durable)
                last = durable
            for tick, (at, elapsed) in zip(written, writer["durable"], strict=True):
                require(natural(at) and at == tick and natural(elapsed) and elapsed > 0,
                        "invalid resident completion")
                completions.append(elapsed)
        main.extend(costs)
        other.extend(s["ns"] for s in worker if s["tick"] not in written)
    require(all(v == signatures[0] for v in signatures), "resident corrections differ between regions")

    def distribution(samples):
        return dict(count=len(samples), p50_us=rank(samples, 50)/1000, p95_us=rank(samples, 95)/1000,
                    p99_us=rank(samples, 99)/1000, max_us=max(samples)/1000)

    result = dict(mode=mode, corrections_per_worker=len(signatures[0]), main_updates=distribution(main),
                  main_ms=sum(main)/1e6, writing_updates=distribution(updates), other_updates=distribution(other))
    if writers:
        result.update(submissions=distribution(saves), completion=distribution(completions),
                      fences=distribution(fences), max_lag_ticks=max(lags))
    else:
        result["commits"] = distribution(saves)
    return result


def compare_residents(data, baseline):
    report, control = data["report"], baseline["report"]
    require(report.get("certified_translations", False) == control.get("certified_translations", False),
            "comparison changed translation certification")
    require((report.get("resident_mode"), control.get("resident_mode")) in
            (("checkpoints", "clock"), ("async", "checkpoints")), "wrong resident baseline")
    for key in ("manifest", "cpu_sets", "profile", "state_identity_defaults"):
        require(report[key] == control[key], f"resident comparison changed {key}")

    def corrections(records):
        return [(entry["tick"], entry["anchors"]) for entry in records if entry["corrected"]]

    require(report.get("websocket_nodelay", False) == control.get("websocket_nodelay", False),
            "resident comparison changed TCP setting")
    extra = []
    for saves, sparse in zip(report["resident_commits"], control["resident_commits"], strict=True):
        require(corrections(saves) == corrections(sparse), "different arrival correction schedule")
        if report["resident_mode"] == "async":
            require([s["tick"] for s in saves] == [s["tick"] for s in sparse], "different checkpoint schedule")
        extra.append(sum(s["ns"] for s in saves) - sum(s["ns"] for s in sparse))
    if report["resident_mode"] == "async":
        trial, reference = resident_cost(data), resident_cost(baseline)
        return dict(control=reference, saved_main_ms=reference["main_ms"] - trial["main_ms"],
                    p95_halved=2 * trial["main_updates"]["p95_us"] <= reference["main_updates"]["p95_us"]
                    and 2 * trial["submissions"]["p95_us"] <= reference["commits"]["p95_us"])
    return dict(control=resident_cost(baseline), extra_commit_ms_by_worker=[v / 1e6 for v in extra],
                extra_commit_us_per_update=sum(extra) / 2640000)


def membership_cost(data):
    require(data["report"].get("membership_timing") is True, "membership trace declaration")
    for worker in data["workers"]:
        for sample in worker:
            require(all(natural(sample.get(key)) for key in ("entries", "cached", "membership_ns")),
                    "missing membership sample")
            require(0 < sample["membership_ns"] <= sample["ns"], "membership exceeds update")
            require(sample["cached"] <= min(1024, sample["entries"]), "invalid entry cache size")
    hub = data["workers"][0]
    observed = {}
    for player in data["players"]:
        for _, _, tick, _ in player["hub_entries"]:
            observed[tick] = observed.get(tick, 0) + 1
    for tick, count in observed.items():
        require(1 <= tick <= len(hub) and count <= hub[tick-1]["entries"], "missing hub entries")
    convergence = [s for s in hub if 6000000 <= s["begin_us"] - data["epoch_us"] < 8000000]
    require(convergence, "missing hub convergence")
    worst = max(convergence, key=lambda s: s["ns"])
    return dict(tick=worst["tick"], members=worst["members"], entries=worst["entries"],
                cached=worst["cached"], step_ms=worst["ns"]/1e6, membership_ms=worst["membership_ns"]/1e6,
                total_entries=sum(s["entries"] for s in convergence),
                total_membership_ms=sum(s["membership_ns"] for s in convergence)/1e6)


def check_sockets(report):
    mode = report.get("websocket_nodelay")
    sockets = report.get("accepted_sockets", [])
    require(type(mode) is bool and len(sockets) == 4, "missing socket configuration")
    for observed, count in zip(sockets, (64, 32, 32, 32), strict=True):
        require(len(observed) == count and all(setting is mode for setting in observed),
                "unexpected accepted socket setting or count")
    return mode


def matched_delivery(data, baseline):
    report, control = data["report"], baseline["report"]
    require(report.get("resident_mode") == "async", "expected async resident fixture")
    for key in ("manifest", "cpu_sets", "profile", "resident_mode", "state_identity_defaults",
                "hub_entries", "membership_timing", "warm_history", "packed_poses"):
        require(key in report and report[key] == control.get(key), f"delivery comparison changed {key}")

    def schedule(source):
        return [[(row["tick"], row["corrected"], row["anchors"]) for row in worker]
                for worker in source["resident_commits"]]

    require(schedule(report) == schedule(control), "delivery comparison changed saves")
    trial, reference = packed_timing(data), packed_timing(baseline)
    for row in (trial, reference):
        require(row["received"] == row["expected"] and
                not any(row[key] for key in ("late", "duplicate", "outside", "without_self")),
                "invalid packed delivery comparison")
    return trial, reference


def compare_membership(data, baseline):
    report, control = data["report"], baseline["report"]
    require(report.get("certified_translations") is True and control.get("certified_translations") is True,
            "expected certified translations in both membership captures")
    require(check_sockets(report) and check_sockets(control), "membership comparison needs immediate writes")
    matched_delivery(data, baseline)

    def cost(source):
        # Same 149 hub ticks as the packed receiver samples, independent of start lag.
        rows = source["workers"][0][210:359]
        require(len(rows) == 149 and all(r["tick"] == i and r["members"] == 64
                                        for i, r in enumerate(rows, 211)), "packed membership population")
        times = [r["membership_ns"] for r in rows]
        return dict(median_ns=rank(times, 50), p95_ns=rank(times, 95),
                    updates_with_entries=sum(r["entries"] > 0 for r in rows),
                    entries=sum(r["entries"] for r in rows),
                    total_step_p99_ns=rank([r["ns"] for r in rows], 99))

    return dict(control=cost(baseline), trial=cost(data))


def compare_translations(data, baseline):
    report, control = data["report"], baseline["report"]
    require(report.get("certified_translations") is True and control.get("certified_translations") is False,
            "expected enabled and disabled translation certification")
    require(check_sockets(report) == check_sockets(control), "changed TCP setting")
    matched_delivery(data, baseline)

    def metrics(source):
        phases = source["report"]["phases"]
        packed = next(p for p in phases if p["phase"] == "packed")
        return dict(**check_certificates(source["report"], source["players"]),
                    state_bps=max(p["worst_client_p95_state_bps"] for p in phases),
                    transform_gap_us=packed["delivery"]["p95_max_gap_us"],
                    pose_gap_us=packed["remote_poses"]["p95_max_gap_us"])

    return dict(control=metrics(baseline), enabled=metrics(data))


def compare_sockets(data, baseline):
    report, control = data["report"], baseline["report"]
    require(report.get("certified_translations", False) == control.get("certified_translations", False),
            "comparison changed translation certification")
    require(check_sockets(report) and not check_sockets(control), "expected immediate then ordinary TCP")
    trial, reference = matched_delivery(data, baseline)
    old, new = reference["after_stamp_us"]["p99"], trial["after_stamp_us"]["p99"]
    require(old > 0 and new > 0, "nonpositive timing percentile")
    return dict(control=reference, immediate=trial, p99_target_met=new*5 <= old*4)


def worker_memory(data):
    """Compare equal populations on the two sides of the short convergence."""
    rows = data["report"]["worker_memory"]
    require(len(rows) == 22 and all(len(row) == 4 for row in rows), "memory sample count")
    pids = [item["pid"] for item in rows[0]]
    require(len(set(pids)) == 4 and all(natural(p) and p for p in pids), "worker PIDs")
    windows = (3, 9, 19)
    durations = []
    previous = 0
    for second, row in enumerate(rows):
        for index, item in enumerate(row):
            require(set(item) == {"pid", "begin_us", "end_us", "rss", "pss", "anonymous"}
                    and all(map(natural, item.values())), "memory sample fields")
            require(item["pid"] == pids[index], "worker PID changed")
            start, end = item["begin_us"], item["end_us"]
            require(max(previous, second*1000000+500000) <= start <= end < (second+1)*1000000,
                    "memory collection window")
            durations.append(end-start)
            previous = end
            require(0 < item["pss"] <= item["rss"] and item["anonymous"] <= item["rss"]
                    and all(item[key] % 1024 == 0 for key in ("rss","pss","anonymous")), "memory units")
            if any(w <= second < w+3 for w in windows):
                expected = (64 if index == 0 else 0) if 9 <= second < 12 else 16
                nearby = [s for s in data["workers"][index]
                          if start-100000 <= s["begin_us"]-data["epoch_us"] <= end+100000]
                require(nearby and nearby[0]["begin_us"]-data["epoch_us"] <= start
                        and nearby[-1]["begin_us"]-data["epoch_us"] >= end
                        and all(s["members"] == expected for s in nearby), "memory population")
    workers = []
    for i in range(4):
        values = {key:[rank([row[i][key] for row in rows[w:w+3]],50) for w in windows]
                  for key in ("rss","pss","anonymous")}
        warm, _, returned = values["rss"]
        workers.append(dict(**values, peak_rss=max(row[i]["rss"] for row in rows),
                            drift=(returned-warm)/warm, within_five_percent=abs(returned-warm)*20 <= warm))
    return dict(workers=workers, read_p95_us=rank(durations,95), read_max_us=max(durations))


def contraction_tick(rows, steps, lower_empty_floor=False):
    """Return the first release after a fresh start or a completed cooldown."""
    peak = peak_members = 0
    eligible = False
    for row in rows:
        step = steps[row["tick"]-1]
        used = row["allocated"]+row["mapped"]
        if used > peak:
            peak, peak_members = used, step["members"]
        floor = (3 if lower_empty_floor and step["members"] == 0 else 4) * 1024**2
        low = (step["lag"] == 0 and peak_members > 0 and 2*step["members"] <= peak_members
               and used*3 <= 2*peak and min(peak-used,row["free"]) >= floor)
        if eligible and low:
            return row["tick"]
        eligible = low
    return None


def worker_heap(data):
    report = data["report"]
    mode = report.get("heap_mode")
    traces = report.get("worker_heap", [])
    require(mode in ("observe","trim","adaptive") and len(traces) == 4 and "worker_memory" in report,
            "incomplete heap probe")
    results = []
    spatial = mode == "adaptive" or any("views" in row for trace in traces for row in trace)
    for i, trace in enumerate(traces):
        samples = []
        trim = None
        actual = None
        counters = []
        for row in trace:
            require(all(map(natural,row.values())), "invalid heap counters")
            if "trim_ns" in row:
                require(set(row) == {"tick","released","trim_ns"} and trim is None
                        and row["released"] in (0,1) and 1 <= row["tick"] <= 660 and
                        ((mode == "trim" and row["tick"] == 480 and len(samples) == 16) or
                         (mode == "adaptive" and counters and row["tick"] == counters[-1]["tick"])),
                        "invalid trim event")
                actual = row["tick"]
                step = data["workers"][i][actual-1]
                require((mode != "trim" or step["members"] == 16) and 0 < row["trim_ns"] <= step["ns"], "trim step")
                trim = dict(ns=row["trim_ns"], step_ns=step["ns"], released=row["released"])
            else:
                second = len(samples)
                fields = {"tick","allocated","free","mapped"}
                if spatial:
                    fields.update(("views","stale","subscriptions"))
                require(set(row) == fields and row["allocated"] > 0
                        and second < 22 and row["tick"] == 15+30*second, "heap sample tick")
                step = data["workers"][i][row["tick"]-1]
                if spatial:
                    require(row["views"] == step["members"] and row["stale"] == 0 and row["subscriptions"] == 0,
                            "unexpected district spatial views")
                counters.append(row)
                rss = report["worker_memory"][second][i]
                if second in (3,4,5,9,10,11,15,16,19,20,21):
                    expected = (64 if i == 0 else 0) if 9 <= second < 12 else 16
                    require(step["members"] == expected and
                            abs(step["begin_us"]-data["epoch_us"]-rss["begin_us"]) <= 100000,
                            "unmatched heap population or time")
                samples.append(dict(used=row["allocated"]+row["mapped"], free=row["free"],
                                    mapped=row["mapped"], rss=rss["rss"]))
        require(len(samples) == 22, "missing heap observations")
        expected_tick = 480 if mode == "trim" else None
        if mode == "adaptive":
            expected_tick = contraction_tick(counters, data["workers"][i])
        require(actual == expected_tick, "unexpected heap release schedule")
        medians = {k:[rank([r[k] for r in samples[w:w+3]],50) for w in (3,9,19)] for k in samples[0]}
        results.append(dict(**medians, trim=trim, trim_tick=actual, rss_change_at_16=samples[16]["rss"]-samples[15]["rss"],
                            used_change_at_16=samples[16]["used"]-samples[15]["used"]))
    return dict(mode=mode,workers=results,views_checked=88 if spatial else 0)


def compare_memory(data, baseline, *, heap=False):
    report, control = data["report"], baseline["report"]
    require("worker_memory" in report and ("worker_memory" in control) == heap, "unexpected memory controls")
    require(heap or ("heap_mode" not in report and "heap_mode" not in control), "unexpected heap probe")
    for key in ("manifest","cpu_sets","profile","resident_mode","certified_translations","websocket_nodelay",
                "state_identity_defaults","membership_timing","packed_poses","warm_history","hub_entries"):
        require(report.get(key) == control.get(key), f"memory comparison changed {key}")

    def measures(source):
        phases = source["phases"]
        return dict(worst_step_p99_us={p["phase"]: max(w["p99_us"] for w in p["workers"]) for p in phases},
                    worst_state_p95_bps=max(p["worst_client_p95_state_bps"] for p in phases),
                    recovery_s=source["recovery_window_end_s"])

    return dict(sampled=measures(report), control=measures(control))


def verify(data):
    report, workers, players = data["report"], data["workers"], data["players"]
    epoch = data["epoch_us"]
    if "websocket_nodelay" in report or "accepted_sockets" in report:
        check_sockets(report)
    require(data["version"] in (1, 2, 3) and natural(epoch), "invalid version or time origin")
    require(len(workers) == 4 and len(players) == report["clients"] == 64, "population")
    require(re.fullmatch("[0-9a-f]{64}", report["manifest"]), "manifest digest")
    sample_fields = [("transforms", "delivery"), ("remote_poses", "remote_poses")][:data["version"] - 1]
    actors = set()
    for i, player in enumerate(players):
        require(len(player["actors"]) == (3 if i % 4 else 1), "wrong number of joins")
        for actor in player["actors"]:
            require(natural(actor) and actor > 1000 and actor not in actors, "reused avatar")
            actors.add(actor)
        for field, _ in sample_fields:
            previous = 0
            for at, actor in player[field]:
                require(natural(at) and previous <= at < 23000000 and natural(actor), field)
                previous = at
        for key in ("state", "reliable", "steps"):
            require(len(player[key]) == 23 and all(map(natural, player[key])), key)
    for worker in workers:
        require(len(worker) == 660, "missing worker updates")
        previous = epoch
        for tick, sample in enumerate(worker, 1):
            require(all(map(natural, sample.values())), "negative or invalid sample")
            require(sample["tick"] == tick and tick + sample["lag"] <= 660, "tick or release")
            require(sample["begin_us"] >= previous and sample["ns"] > 0, "clock or duration")
            previous = sample["begin_us"]

    if "warm_history" in report or any("warm_frames" in p or "warm_poses" in p for p in players):
        check_history(report, players, workers[0], epoch)
    if "hub_entries" in report or any("hub_entries" in p for p in players):
        check_entries(report, players)
    if "packed_poses" in report or any("packed_poses" in p for p in players):
        require(report.get("packed_poses") is True and
                all("packed_poses" in p and "packed_frames" in p for p in players), "packed pose capture")
    if any("packed_frames" in p for p in players):
        require(data["version"] == 3, "playout requires v3")
        check_playout(players, workers[0], epoch)

    if "certified_translations" in report or any("pose_certificates" in p for p in players):
        check_certificates(report, players)
    if "membership_timing" in report or any(
            {"membership_ns", "entries", "cached"}.intersection(s) for w in workers for s in w):
        membership_cost(data)

    def window(worker, start, end):
        return [s for s in worker if start * 1000000 <= s["begin_us"] - epoch < end * 1000000]

    if "resident_mode" in report or "resident_commits" in report or "resident_writers" in report:
        resident_cost(data)

    failures = []
    schedule = [
        ("balanced", 2, 6, [16] * 4, 25000000),
        ("converging", 6, 8, None, 33300000),
        ("packed", 8, 12, [64, 0, 0, 0], 33300000),
        ("dispersing", 12, 14, None, 33300000),
        ("returned", 14, 22, [16] * 4, 25000000),
    ]
    for phase, (name, a, b, targets, limit) in zip(report["phases"], schedule, strict=True):
        require((phase["phase"], phase["start_s"], phase["end_s"]) == (name, a, b), name)
        for field, key in sample_fields:
            expected = delivery(players, name, a, b, field) if targets else None
            require(phase[key] == expected, f"{name} {key}")
            if expected and expected["silent"]:
                failures.append(f"{name} {key} silent pairs {expected['silent']}")
        if data["version"] < 3:
            require("remote_poses" not in phase, "unexpected pose statistics")
        if data["version"] < 2:
            require("delivery" not in phase, "unexpected delivery statistics")
        for i, (worker, recorded) in enumerate(zip(workers, phase["workers"], strict=True)):
            samples = window(worker, a, b)
            step = rank([s["ns"] for s in samples], 99)
            population = [s["members"] for s in samples]
            if targets:
                require(set(population) == {targets[i]}, f"{name} worker {i} membership")
            expected = dict(samples=len(samples), p99_us=step / 1000, within_step_budget=step <= limit,
                            members_min=min(population), members_max=max(population),
                            max_lag_ticks=max(s["lag"] for s in samples))
            require(recorded == expected, f"{name} worker {i} statistics")
            if step > limit:
                failures.append(f"{name} worker {i} step")
        for key in ("state", "reliable"):
            rates = [8 * rank(p[key][a:b], 95) for p in players]
            require(phase[f"worst_client_p95_{key}_bps"] == max(rates), f"{name} {key}")
            if key == "state":
                over = sum(r > 128000 for r in rates)
                require(phase["clients_over_128kbps"] == over, "over-budget count")
                if over:
                    failures.append(f"{name} state {over}/64")
        minimum = min(sum(p["steps"][a:b]) for p in players)
        require(phase["min_applied_steps"] == minimum and (not targets or minimum > 0), "steps")

    def ready(samples):
        return len(samples) >= 30 and all(
            s["members"] == 16 and s["lag"] == 0 and s["ns"] <= 25000000 for s in samples
        )

    recovery = next((t - 11 for t in range(12, 22) if all(ready(window(w, t, t + 1)) for w in workers)), None)
    require(recovery == report["recovery_window_end_s"], "recovery")
    if recovery is None:
        failures.append("recovery")
    if "worker_memory" in report:
        for i, sample in enumerate(worker_memory(data)["workers"]):
            if not sample["within_five_percent"]:
                failures.append(f"worker {i} RSS drift")
    if "worker_heap" in report or "heap_mode" in report:
        heap = worker_heap(data)
        if heap["mode"] == "adaptive" and [w["trim_tick"] is not None for w in heap["workers"]] != [True,False,False,False]:
            failures.append("adaptive release targeting")
    return failures


def rss_excursions(warm, results):
    """Count returns before the final gate, keeping the initial warm reference."""
    affected = set()
    workers = []
    for i, initial in enumerate(warm):
        deltas = [row["end"][i]-initial for row in results[:-1]]
        worst = max(range(len(deltas)), key=lambda j: abs(deltas[j]))
        failed = [j for j,row in enumerate(results[:-1],1) if not row["within_five_percent"][i]]
        affected.update(failed)
        workers.append(dict(missed_cycles=failed, worst_cycle=worst+1,
                            worst_delta_bytes=deltas[worst], worst_drift=deltas[worst]/initial))
    return dict(cycles_checked=len(results)-1, cycles_over_limit=len(affected),
                endpoints_over_limit=sum(len(w["missed_cycles"]) for w in workers), workers=workers)


def scheduling(header, rows):
    """Difference adjacent per-task counters without billing new or departing tasks."""
    if "scheduler" not in header:
        require(not any("scheduler" in item for row in rows for item in row), "undeclared scheduler")
        return None
    require(header["scheduler"]=="schedstat/1", "scheduler version")
    previous = [None]*4
    windows = []
    costs = []
    for second,row in enumerate(rows):
        window = []
        for i,item in enumerate(row):
            sample = item.get("scheduler")
            require(isinstance(sample,dict) and natural(sample.get("cost_us"))
                    and sample["cost_us"]<=item["end_us"]-item["begin_us"], "scheduler sample")
            tasks = sample.get("tasks")
            require(isinstance(tasks,dict) and item["pid"]==rows[0][i]["pid"] and str(item["pid"]) in tasks
                    and all(re.fullmatch("[1-9][0-9]*",tid) and isinstance(pair,list) and len(pair)==2
                            and all(map(natural,pair)) for tid,pair in tasks.items()), "scheduler tasks")
            costs.append(sample["cost_us"])
            old,previous[i] = previous[i],tasks
            if second:
                run = wait = 0
                for tid in old.keys() & tasks.keys():
                    a,b = old[tid]
                    x,y = tasks[tid]
                    require(x>=a and y>=b, "scheduler counter reversal")
                    run += x-a
                    wait += y-b
                window.append(dict(run_ns=run,wait_ns=wait,joined=len(tasks.keys()-old.keys()),
                                   left=len(old.keys()-tasks.keys())))
        if second:
            windows.append(window)
    return dict(max_cost_us=max(costs),p95_cost_us=rank(costs,95),intervals=windows)


def endurance(data):
    """Check all cycles against a single warm footprint on the same workers."""
    from bisect import bisect_left
    header, players, rows, heaps, workers = data
    cycles, epoch = header["cycles"], header["epoch_us"]
    mode = header.get("heap_mode","adaptive")  # D-609 and D-610 only ran adaptive.
    require(mode in ("adaptive","adaptive-empty"), "endurance heap mode")
    require(header["format"] == "osage.district-endurance/1" and header["release"] is True
            and natural(cycles) and 2 <= cycles <= 160 and natural(epoch)
            and re.fullmatch("[0-9a-f]{64}", header["manifest"]), "endurance header")
    seconds = cycles*45
    require(len(players) == 64 and len(workers) == len(heaps) == 4 and len(rows) == seconds
            and all(len(row) == 4 for row in rows), "endurance dimensions")
    actors = set()
    scheduler = scheduling(header,rows)
    gaps = {}
    affected = 0
    for i, player in enumerate(players):
        ids = player["actors"]
        require(len(ids) == (1 if i%4 == 0 else 1+2*cycles) and all(natural(v) and v > 1000 for v in ids),
                "admissions")
        actors.update(ids)
        for key in ("state","reliable","steps"):
            require(len(player[key]) == seconds+1 and all(map(natural,player[key])), "client history")
        if not all(player["state"][2:seconds]):
            affected += 1
            for second in range(2,seconds):
                if not player["state"][second]:
                    gaps[second] = gaps.get(second,0)+1
    if gaps:
        starts = {t:[0]*4 for t in sorted(gaps)[:8]}
        for worker,steps in enumerate(workers):
            for step in steps:
                second = (step["begin_us"]-epoch)//1000000
                if second in starts:
                    starts[second][worker] += 1
        windows = ", ".join(f"{t} (cycle {t//45+1}+{t%45}, clients {gaps[t]}, starts {counts})"
                            for t,counts in starts.items())
        if scheduler:
            windows += f", scheduler intervals ending in those seconds {[(t,scheduler['intervals'][t-1]) for t in starts]}"
        raise ValueError(f"missing client state for {affected} clients over {len(gaps)} seconds "
                         f"({sum(gaps.values())} client-seconds), first windows {windows}")
    require(len(actors) == 64+96*cycles, "reused actor")
    pids = [r["pid"] for r in rows[0]]
    require(len(set(pids)) == 4, "distinct workers")
    trims, counters, timeline, calls = [], [], [], []
    for i, steps in enumerate(workers):
        require(len(steps) == seconds*30, "worker step count")
        times = []
        for tick, step in enumerate(steps,1):
            t = step["begin_us"]-epoch
            require(step["tick"] == tick and tick+step["lag"] <= seconds*30 and all(map(natural,step.values())) and step["ns"] > 0
                    and t >= (tick*1000000)//30-2000 and (not times or t >= times[-1]),
                    "worker update order")
            times.append(t)
        timeline.append(times)
        samples, events = [], []
        for row in heaps[i]:
            require(all(map(natural,row.values())), "heap values")
            tick = row["tick"]
            if "trim_ns" in row:
                require(samples and samples[-1]["tick"] == tick and row["released"] in (0,1)
                        and 0 < row["trim_ns"] <= steps[tick-1]["ns"], "trim cost")
                events.append(tick)
                step = steps[tick-1]
                calls.append(dict(worker=i,tick=tick,members=step["members"],cost_ns=row["trim_ns"],
                                  released=row["released"],step_ns=step["ns"]))
                continue
            second = len(samples)
            require(second < seconds and tick == 15+30*second and row["allocated"] > 0
                    and row["views"] == steps[tick-1]["members"] and row["stale"] == row["subscriptions"] == 0,
                    "heap population")
            samples.append(row)
        require(len(samples) == seconds, "heap sample count")
        expected = []
        start = 0
        while start < seconds:
            trigger = contraction_tick(samples[start:],steps,mode == "adaptive-empty")
            if trigger is None:
                break
            expected.append(trigger)
            start = trigger//30+31
        require(events == expected, "adaptive schedule")
        trims.append(events)
        counters.append(samples)

    previous = 0
    offsets = []
    for second, row in enumerate(rows):
        for i, item in enumerate(row):
            a,b = item["begin_us"],item["end_us"]
            require(all(natural(v) for k,v in item.items() if k!="scheduler") and item["pid"] == pids[i] > 0 and
                    max(previous,second*1000000+500000) <= a <= b < (second+1)*1000000
                    and 0 < item["pss"] <= item["rss"] and item["anonymous"] <= item["rss"]
                    and all(item[k]%1024 == 0 for k in ("rss","pss","anonymous")), "memory sample")
            previous = b
            phase = second%45
            if phase in (3,4,5,9,10,11,19,20,21,42,43,44):
                times = timeline[i]
                offset = times[second*30+14]-a
                if abs(offset) > 100000:
                    offsets.append((second,i,offset))
                    continue
                left = bisect_left(times,a)-1
                right = bisect_left(times,b)
                target = (0 if i else 64) if 9 <= phase < 12 else 16
                require(0 <= left < right < len(times) and a-times[left] <= 100000 and times[right]-b <= 100000
                        and all(s["members"] == target for s in workers[i][left:right+1]), "RSS membership")

    if offsets:
        windows = []
        for t,i,delta in offsets[:16]:
            wait = f", wait {scheduler['intervals'][t-1][i]['wait_ns']} ns" if scheduler else ""
            windows.append(f"{t} (cycle {t//45+1}+{t%45}, worker {i}, {delta:+d} us{wait})")
        raise ValueError(f"heap sampling time for {len(offsets)} pairs, tick minus scan: "+", ".join(windows))

    def footprint(start):
        metrics = {key:[] for key in ("used","free","mapped","anonymous")}
        for i, samples in enumerate(counters):
            batch = samples[start:start+3]
            for key in ("free","mapped"):
                metrics[key].append(rank([s[key] for s in batch],50))
            metrics["used"].append(rank([s["allocated"]+s["mapped"] for s in batch],50))
            metrics["anonymous"].append(rank([row[i]["anonymous"] for row in rows[start:start+3]],50))
        return metrics

    def rss(start):
        return [rank([row[i]["rss"] for row in rows[start:start+3]],50) for i in range(4)]

    def window(i,a,b):
        times = timeline[i]
        return workers[i][bisect_left(times,a*1000000):bisect_left(times,b*1000000)]

    warm = rss(3)
    results, misses = [], []
    for cycle in range(cycles):
        base = cycle*45
        phases = []
        for lo,hi,target in [(2 if not cycle else 0,6,16),(6,8,None),(8,12,64),
                             (12,14,None),(14,22,16),(22,45,16)]:
            a,b = base+lo,base+hi
            costs = []
            for i in range(4):
                batch = window(i,a,b)
                require(len(batch) >= 30*(hi-lo)-2, "short phase")
                if target:
                    require(all(s["members"] == (0 if target == 64 and i else target) for s in batch),
                            "phase population")
                costs.append(rank([s["ns"] for s in batch],99))
            peak = max(costs)
            rate = max(8*rank(p["state"][a:b],95) for p in players)
            if target:
                require(all(sum(p["steps"][a:b]) > 0 for p in players), "stationary player")
            if peak > (25000000 if target == 16 else 33300000):
                misses.append(f"second {a} step")
            if rate > 128000:
                misses.append(f"second {a} state")
            phases.append(dict(start=a,p99_ms=peak/1e6,worker_p99_ns=costs,state_p95_bps=rate))

        def recovered(batch):
            return len(batch) >= 30 and all(s["members"] == 16 and not s["lag"] and s["ns"] <= 25000000
                                           for s in batch)

        recovery = next((t-11 for t in range(12,22)
                         if all(recovered(window(i,base+t,base+t+1)) for i in range(4))),None)
        if recovery is None:
            misses.append(f"cycle {cycle+1} recovery")
        end = rss(base+42)
        drift = [(v-w)/w for v,w in zip(end,warm)]
        results.append(dict(phases=phases,recovery_s=recovery,packed=rss(base+9),returned=rss(base+19),
                            end=end,footprint=footprint(base+42),drift=drift,
                            within_five_percent=[abs(v-w)*20 <= w for v,w in zip(end,warm)]))
    for i,ok in enumerate(results[-1]["within_five_percent"]):
        if not ok:
            misses.append(f"worker {i} final RSS")
    if mode == "adaptive-empty":
        for call in calls:
            if call["members"] != (0 if call["worker"] else 16):
                misses.append(f"unexpected release population at {call['tick']}")
    return dict(**({"scheduler":scheduler} if scheduler else {}),
                seconds=seconds, heap_mode=mode, calls=calls, manifest=header["manifest"], warm=warm, warm_footprint=footprint(3),
                cycles=results, trims=trims, budget_misses=misses,
                intermediate_rss=rss_excursions(warm,results),
                glibc_tunables=header["glibc_tunables"])


def endurance_comparison(control, trial, *, empty):
    base = "glibc.malloc.tcache_count=1"
    trial_env = base if empty else base+":glibc.malloc.mmap_threshold=131072"
    require(control["manifest"] == trial["manifest"] and control["seconds"] == trial["seconds"]
            and control["heap_mode"] == "adaptive" and control["glibc_tunables"] == base
            and trial["heap_mode"] == ("adaptive-empty" if empty else "adaptive")
            and trial["glibc_tunables"] == trial_env, "mismatched endurance control")

    def change(before, after):
        return [v-w for v,w in zip(after,before,strict=True)]

    deltas = [{key:change(a[key],b[key]) for key in ("packed","returned","end")}
              for a,b in zip(control["cycles"],trial["cycles"],strict=True)]
    delta = deltas[-1]["end"]
    warm_delta = change(control["warm"],trial["warm"])
    return dict(rss_delta=delta, growth_delta=change(warm_delta,delta), lower_on_returning_workers=all(v < 0 for v in delta[1:]),
                control_mapped=control["cycles"][-1]["footprint"]["mapped"],
                trial_mapped=trial["cycles"][-1]["footprint"]["mapped"],
                warm_delta=warm_delta,cycle_deltas=deltas,
                control_misses=control["budget_misses"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("receipt", type=Path)
    parser.add_argument("--packed-repeats", action="store_true",
                        help="screen repeated non-player translations in validated warm and packed traces")
    parser.add_argument("--packed-timing", action="store_true",
                        help="print a timing diagnostic on stderr before strict validation")
    parser.add_argument("--require-budgets", action="store_true")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--empty-baseline", type=Path, help="compare against the standard adaptive floor")
    group.add_argument("--mapping-baseline", type=Path, help="compare two continuous mapping trials")
    group.add_argument("--endurance", action="store_true", help="check the continuous 45-second cycles")
    group.add_argument("--heap-baseline", type=Path, help="compare trim with the observe-only heap probe")
    group.add_argument("--memory-baseline", type=Path, help="compare RSS sampling with a matching unsampled run")
    group.add_argument("--checkpoint-baseline", type=Path, help="compare async with synchronous checkpoints")
    group.add_argument("--membership-baseline", type=Path, help="compare packed membership on matching certified visits")
    group.add_argument("--translation-baseline", type=Path, help="compare certified playback inputs with unmarked poses")
    group.add_argument("--tcp-baseline", type=Path, help="compare immediate writes against ordinary TCP")
    group.add_argument("--clock-baseline", type=Path, help="check the matching resident clock receipt")
    args = parser.parse_args()
    data = json.loads(args.receipt.read_text())
    baseline = args.empty_baseline or args.mapping_baseline
    if args.endurance or baseline:
        summary = endurance(data)
        if baseline:
            control = endurance(json.loads(baseline.read_text()))
            summary["comparison"] = endurance_comparison(control,summary,empty=bool(args.empty_baseline))
            if not summary["comparison"]["lower_on_returning_workers"]:
                summary["budget_misses"].append("returning workers RSS comparison")
        print(json.dumps(summary))
        raise SystemExit(int(args.require_budgets and bool(summary["budget_misses"])))
    if args.packed_timing:
        print(json.dumps(packed_timing(data)), file=sys.stderr, flush=True)
    misses = verify(data)
    summary = {"updates": 2640, "clients": 64, "budget_misses": misses}
    if "certified_translations" in data["report"]:
        summary["translations"] = check_certificates(data["report"], data["players"])
    if "worker_memory" in data["report"]:
        summary["worker_memory"] = worker_memory(data)
    if "worker_heap" in data["report"]:
        summary["worker_heap"] = worker_heap(data)
    if args.packed_repeats:
        summary["packed_repeats"] = packed_repeats(data["players"])
    if "membership_timing" in data["report"]:
        summary["hub_convergence"] = membership_cost(data)
    if "resident_mode" in data["report"]:
        summary["residents"] = resident_cost(data)
    if args.heap_baseline:
        control = json.loads(args.heap_baseline.read_text())
        misses.extend(f"heap control {failure}" for failure in verify(control))
        require(data["report"].get("heap_mode") in ("trim","adaptive") and control["report"].get("heap_mode") == "observe",
                "expected release and observe heap runs")
        summary["heap_control"] = worker_heap(control)
        require(summary["worker_heap"]["views_checked"] == summary["heap_control"]["views_checked"],
                "inconsistent spatial probe")
        summary["heap_timing"] = compare_memory(data, control, heap=True)
        if summary["worker_heap"]["mode"] == "adaptive":
            delta = summary["worker_heap"]["workers"][0]["rss"][2]-summary["heap_control"]["workers"][0]["rss"][2]
            summary["returned_hub_delta_bytes"] = delta
            if delta >= 0:
                misses.append("adaptive hub RSS reduction")
    if args.memory_baseline:
        control = json.loads(args.memory_baseline.read_text())
        misses.extend(f"memory control {failure}" for failure in verify(control))
        summary["memory_comparison"] = compare_memory(data, control)
    if args.membership_baseline:
        control = json.loads(args.membership_baseline.read_text())
        misses.extend(f"membership control {failure}" for failure in verify(control))
        summary["membership_comparison"] = compare_membership(data, control)
    if args.translation_baseline:
        control = json.loads(args.translation_baseline.read_text())
        misses.extend(f"unmarked {failure}" for failure in verify(control))
        summary["translation_comparison"] = compare_translations(data, control)
    if args.tcp_baseline:
        control = json.loads(args.tcp_baseline.read_text())
        misses.extend(f"ordinary TCP {failure}" for failure in verify(control))
        summary["socket_comparison"] = compare_sockets(data, control)
        if not summary["socket_comparison"]["p99_target_met"]:
            misses.append("after stamp p99")
    if args.clock_baseline or args.checkpoint_baseline:
        expected = "clock" if args.clock_baseline else "checkpoints"
        control = json.loads((args.clock_baseline or args.checkpoint_baseline).read_text())
        require(control["report"].get("resident_mode") == expected, "wrong control mode")
        misses.extend(f"{expected} {failure}" for failure in verify(control))
        summary["comparison"] = compare_residents(data, control)
        if not summary["comparison"].get("p95_halved", True):
            misses.append("resident p95")
    print(json.dumps(summary))
    if args.require_budgets and misses:
        raise SystemExit(1)
