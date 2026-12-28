#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare a linked Paris tag region and its single-region control on the same operator clock."""
import argparse
import json
from pathlib import Path
import runpy
from statistics import median

CLOCK = runpy.run_path(str(Path(__file__).with_name("check-tag-action-clock.py")))
PERIOD = 33_333_333


def captures(log):
    result = {}
    for line in log.read_text().splitlines():
        if "osage_tag_timing:" in line:
            event = CLOCK["fields"](line)
            if event["stage"] == "capture":
                tick = int(event["frame_tick"])
                assert tick not in result and int(event["window_ns"]) == 200_000_000
                result[tick] = int(event["unix_us"]), int(event["frame_ns"])
    return result


def between_cutoffs(a, r):
    """Both gateway observations strictly between the two empty polls."""
    early, late = sorted((a, r), key=lambda row: row["cutoff_unix_us"][0])
    return all(early["cutoff_unix_us"][1] < row["gateway_unix_us"] < late["cutoff_unix_us"][0]
               for row in (a, r))


def poll_order(a, r, *, enqueue=False):
    """Compare either gateway timestamps or complete enqueue bounds with the polls."""
    sends = [row["enqueue_us"] if enqueue else [row["gateway_unix_us"]]*2 for row in (a, r)]
    polls = sorted(row["cutoff_unix_us"] for row in (a, r))
    if all(polls[0][1] < lo and hi < polls[1][0] for lo, hi in sends):
        return "gateways_between_polls"
    early, late = sorted(sends)
    if all(early[1] < lo and hi < late[0] for lo, hi in polls):
        return "polls_between_gateways"
    if any(start <= hi and end >= lo for start, end in sends for lo, hi in polls):
        return "overlap"
    return "other"


def schedule(crossed):
    if crossed:
        block = [(ms, region, first) for ms in range(32, 37)
                 for region, first in (("A", False), ("B", True), ("B", False), ("A", True))]
    else:
        block = [(ms, "A", False) for ms in (0, 20, 26, 28, 30, 31, 32, 33, 34, 36)]
    return block + block[::-1]


def dispatch_order(trial, linked, first):
    assert trial["reference_first"] is first
    a, r = trial[linked], trial["R"]
    earlier, later = (r, a) if first else (a, r)
    for receipt in (earlier, later):
        assert receipt["trigger_us"] <= receipt["sent_us"] <= receipt["received_us"]
    assert earlier["sent_us"] <= later["trigger_us"] <= earlier["received_us"]
    return a["trigger_us"] - r["trigger_us"]


def phase_trial(i, ms, linked, trial):
    offset = 6000 + (ms-32)*250
    lead = linked if i//2 % 4 < 2 else "R"
    advanced = lead if i % 4 in (0, 3) else None
    assert trial["release_offset_us"] == offset and trial["advanced"] == advanced
    release = trial["releases"][0][0]
    start = min(trial[r]["trigger_us"] for r in (linked, "R"))
    assert release+offset <= start
    return dict(release_offset_us=offset, advanced=advanced, block=i//2,
                dispatch_late_us=start-release-offset,
                delays={r: 6000 if r == advanced else 7000 for r in "ABR"})


def compare(sdk, actions, frames, polls):
    crossed = sdk.get("crossed", False)
    assert isinstance(crossed, bool)
    plan = schedule(crossed)
    paired = sdk.get("compare_wait", False)
    assert isinstance(paired, bool) and (not paired or crossed)
    phase = sdk.get("phase", False)
    assert isinstance(phase, bool) and (not phase or (paired and sdk["offset_base"] is None))
    if paired:
        base = 32 if phase else sdk["offset_base"]
        assert base in (32, 37)
        plan = [(ms+base-32, region, first) for ms, region, first in plan for _ in range(2)]
    assert len(sdk["linked"]) == len(actions["R"]) == len(plan)
    assert len(actions["A"]) == (40 if paired else 20)
    if crossed:
        assert len(actions["B"]) == len(actions["A"])
        assert all(len(sdk[k]) == len(set(sdk[k])) == 2 for k in ("actors", "reference_actors"))
    results = []
    previous = 0
    identities = {}
    sequences = {"A": 0, "B": 0}
    for i, (trial, (ms, linked, first)) in enumerate(zip(sdk["linked"], plan)):
        peer = "B" if linked == "A" else "A"
        player = int(linked == "B")
        assert peer not in trial
        view = trial[linked]["view_tick"]
        index = sequences[linked]
        sequences[linked] += 1
        a, r = actions[linked][index], actions["R"][i]
        trigger = view + 5
        ready = trial["ready_us"]
        assert view > previous and (phase or trial["offset_ms"] == ms)
        releases = trial["releases"]
        assert len(releases) == 3
        last = ready
        for step, (lo, hi) in enumerate(releases, 1):
            assert last <= lo <= hi
            last = hi
            tick = trigger + step
            for region in "ABR":
                before, after = polls[region][tick]
                assert lo <= before <= after <= frames[region][tick][0]
        for tick in range(view, trigger + 4):
            assert len({frames[r][tick][1] for r in "ABR"}) == 1
            assert frames["A"][tick][1] - frames["A"][view][1] == (tick-view)*PERIOD
        previous = trigger + 2
        for region, row in ((linked, a), ("R", r)):
            receipt = trial[region]
            assert all(row[k] == receipt[k] for k in ("actor", "session", "principal", "sequence",
                                                      "request", "view_tick", "reason"))
            identity = (row["actor"], row["principal"], row["session"])
            assert identities.setdefault((linked, region), identity) == identity
            assert row["view_tick"] == view and receipt["trigger_tick"] == trigger
            assert row["sequence"] == index+1 and row["request"] == 901+i
            assert row["durable_result"] == receipt["result"]
            start, end = receipt["trigger_us"], receipt["received_us"]
            assert frames[region][trigger][0] <= ready <= start <= row["gateway_unix_us"]
            assert row["gateway_unix_us"] <= row["region_unix_us"] <= row["lookup_unix_us"]
            assert row["lookup_unix_us"] <= row["recorded_unix_us"] <= row["reply_queued_unix_us"] <= end
            tick = row["adjudication_tick"]
            assert trigger < tick <= trigger+3 and row["age_ns"] == (tick-view)*PERIOD
            assert frames[region][tick][0] <= row["lookup_unix_us"]
            if crossed:
                actors = sdk["reference_actors" if region == "R" else "actors"]
                assert row["actor"] == actors[player]
                target = actors[1-player]
            else:
                target = sdk["target_" + region.lower()]
            if tick == trigger+1:
                assert row["status"] == "Ok"
                result = CLOCK["uint_fields"](receipt["result"])
                assert result[1] == 1 and result[2] == target
            else:
                assert row["status"] == "Rejected" and row["reason"] == "view tick expired"
                assert row["eviction"]["tick"] == trigger+2 and row["eviction"]["over_window"]
            row.update(trigger_tick=trigger, next_capture_unix_us=frames[region][trigger+1][0],
                       dispatch_delay_us=start-ready, sdk_roundtrip_us=end-start, extra_ticks=tick-trigger-1)
            CLOCK["check_cutoffs"]([row], polls[region])
        assert a["principal"] == r["principal"]
        pair = {"offset_ms": ms, linked: a, "R": r, "releases": releases, "ready_us": ready,
                "peer_cutoff_us": polls[peer][trigger+1], "peer_capture_us": frames[peer][trigger+1][0],
                "between_cutoffs": between_cutoffs(a, r),
                "gateway_skew_us": a["gateway_unix_us"]-r["gateway_unix_us"],
                "decision_delta": a["adjudication_tick"]-r["adjudication_tick"]}
        if crossed:
            lo, hi = a["cutoff_unix_us"]
            ref_lo, ref_hi = r["cutoff_unix_us"]
            pair.update(receiver=linked, reference_first=first, poll_order=poll_order(a, r),
                        dispatch_skew_us=dispatch_order(trial, linked, first),
                        cutoff_skew_us=[lo-ref_hi, hi-ref_lo])
            assert ("enqueue_us" in a) == ("enqueue_us" in r)
            if "enqueue_us" in a:
                pair["enqueue_order"] = poll_order(a, r, enqueue=True)
        if phase:
            del pair["offset_ms"]
            pair.update(phase_trial(i, ms, linked, trial))
        elif paired:
            expected = (0, 7000, 7000, 0)[i % 4]
            assert trial["hold_us"] == expected
            pair.update(hold_us=expected, block=i//2)
        results.append(pair)
    if crossed:
        assert identities["A", "A"][1] != identities["B", "B"][1]
        assert identities["A", "R"][2] != identities["B", "R"][2]
    return results


def pace_events(path):
    events = {}
    for line in path.read_text().splitlines():
        if "osage_tag_pace:" in line:
            event = CLOCK["fields"](line)
            key = event["stage"]
            if key == "assemble":
                key = "display" if event["for_display"] == "true" else "presence"
        elif "osage_mirror_queue:" in line:
            event = CLOCK["fields"](line)
            if event["lane"] != "state" or event["stage"] != "offer":
                continue
            key = "offers"
        else:
            continue
        row = events.setdefault(int(event["tick"]), {})
        if key == "offers":
            row.setdefault(key, []).append(event)
        else:
            assert key not in row
            row[key] = event
    return events


def measure_tick(event, region, release, delay, poll, capture, following):
    wait = event["wait"]
    start, end = int(wait["before_us"]), int(wait["after_us"])
    assert int(wait["target_us"]) == release + delay
    assert release <= start <= end <= poll[0] <= poll[1] <= capture
    assert end >= release + delay
    row = dict(wait_us=end-start, poll_us=poll[1]-release, capture_us=capture-release)
    if region != "R":
        assembly = event["display"]
        before, after = int(assembly["before_us"]), int(assembly["after_us"])
        assert capture <= before <= after
        row.update(assembly_us=after-before, complete=assembly["complete"] == "true")
        if "presence" in event:
            check = event["presence"]
            lo, hi = int(check["before_us"]), int(check["after_us"])
            assert capture <= lo <= hi <= before and check["complete"] == "true"
            row["presence_us"] = hi-lo
    offers = event["offers"]
    prepared = min(int(e["prepared_us"]) for e in offers)
    last = max(int(e["after_us"]) for e in offers)
    assert capture <= prepared <= last
    if region != "R":
        assert after <= prepared
    assert all(int(e["prepared_us"]) <= int(e["before_us"]) <= int(e["after_us"]) for e in offers)
    row.update(prepared_us=prepared-release, published_us=last-release,
               sessions=sorted({int(e["session"]) for e in offers}))
    if following:
        row["slack_us"] = following-last
    return row


def audit(folder):
    logs = {r: folder / (r + ".log") for r in "ABR"}
    journals = {"A": folder / "score.json", "R": folder / "reference-score.json"}
    sdk = folder / "sdk.json"
    receipt = json.loads(sdk.read_text())
    files = [sdk, *logs.values(), *journals.values()]
    if receipt.get("crossed"):
        journals["B"] = journals["A"]
    actions = {r: sorted(CLOCK["reduce"](logs[r], logs[r], journal), key=lambda row: row["request"])
               for r, journal in journals.items()}
    frames = {r: captures(path) for r, path in logs.items()}
    polls = {r: CLOCK["inbox_cutoffs"](path) for r, path in logs.items()}
    pairs = compare(receipt, actions, frames, polls)
    if receipt.get("compare_wait"):
        events = {r: pace_events(path) for r, path in logs.items()}
        sessions = {}
        for pair in pairs:
            pair["updates"] = []
            for i, (release, _) in enumerate(pair["releases"]):
                tick = pair["R"]["trigger_tick"] + i + 1
                following = pair["releases"][i+1][0] if i < 2 else None
                updates = {}
                for region in "ABR":
                    delay = pair["delays"][region] if "delays" in pair else pair["hold_us"]
                    row = measure_tick(events[region][tick], region, release, delay,
                                       polls[region][tick], frames[region][tick][0], following)
                    assert len(row["sessions"]) == (1 if region == "A" else 2)
                    assert sessions.setdefault(region, row["sessions"]) == row["sessions"]
                    updates[region] = row
                pair["updates"].append(updates)
            for region in (pair["receiver"], "R"):
                assert pair[region]["session"] in sessions[region]
            for i, updates in enumerate(pair["updates"]):
                for region in "AB":
                    presence = (region == pair["receiver"] and pair[region]["status"] == "Ok"
                                and pair[region]["extra_ticks"] == i)
                    assert ("presence_us" in updates[region]) == presence
    return {"inputs": {path.name: CLOCK["sha"](path) for path in files}, "pairs": pairs}


def distribution(values):
    ordered = sorted(values)
    if not ordered:
        return None
    return dict(count=len(ordered), median=median(ordered),
                p95=ordered[(95*len(ordered)+99)//100-1], maximum=ordered[-1])


def summarize_arm(pairs):
    shots = [p[r] for p in pairs for r in (p["receiver"], "R")]
    summary = dict(pairs=len(pairs), splits=sum(p["decision_delta"] != 0 for p in pairs),
                   expired=sum(row["status"] == "Rejected" for row in shots),
                   roundtrip_us=distribution(r["sdk_roundtrip_us"] for r in shots))
    summary["ticks"] = []
    for i in range(3):
        tick = {}
        for role, regions in (("linked", "AB"), ("single", "R")):
            rows = [p["updates"][i][r] for p in pairs for r in regions]
            stats = {k: distribution(row[k] for row in rows if k in row)
                     for k in ("wait_us", "poll_us", "capture_us", "assembly_us", "presence_us",
                               "prepared_us", "published_us")}
            if i < 2:
                stats.update(min_slack_us=min(r["slack_us"] for r in rows),
                             crossed_release=sum(r["slack_us"] <= 0 for r in rows))
            if role == "linked":
                stats["incomplete"] = sum(not r["complete"] for r in rows)
            tick[role] = stats
        summary["ticks"].append(tick)
    return summary


def phase_summary(reports):
    """Match the same request plan with one regional floor advanced by 1 ms."""
    assert len({r["inputs"]["sdk.json"] for r in reports}) == len(reports)
    blocks = []
    for report in reports:
        rows = report["pairs"]
        assert len(rows) == 80
        for i in range(0, len(rows), 2):
            aligned, shifted = sorted(rows[i:i+2], key=lambda p: p["advanced"] is not None)
            assert aligned["advanced"] is None and shifted["advanced"] in (aligned["receiver"], "R")
            assert all(aligned[k] == shifted[k] for k in ("block", "receiver", "reference_first", "release_offset_us"))
            blocks.append((aligned, shifted))
    summary = {}
    for name in ("aligned", "linked_advanced", "reference_advanced"):
        selected = [(a, b) for a, b in blocks if name == "aligned" or
                    (name == "reference_advanced") == (b["advanced"] == "R")]
        pairs = [a if name == "aligned" else b for a, b in selected]
        arm = summarize_arm(pairs)
        arm["dispatch_late_us"] = distribution(p["dispatch_late_us"] for p in pairs)
        arm["linked_minus_reference_poll_us"] = distribution(
            p["updates"][0][p["receiver"]]["poll_us"] - p["updates"][0]["R"]["poll_us"] for p in pairs)
        arm["split_enqueue_order"] = {
            label: sum(p["decision_delta"] != 0 and p["enqueue_order"] == label for p in pairs)
            for label in ("gateways_between_polls", "polls_between_gateways", "overlap", "other")}
        arm["by_offset"] = {}
        for offset in range(6000, 7001, 250):
            group = [p for p in pairs if p["release_offset_us"] == offset]
            assert len(group) == len(reports)*(8 if name == "aligned" else 4)
            arm["by_offset"][offset] = dict(pairs=len(group),
                splits=sum(p["decision_delta"] != 0 for p in group),
                linked_expired=sum(p[p["receiver"]]["status"] == "Rejected" for p in group),
                reference_expired=sum(p["R"]["status"] == "Rejected" for p in group))
        if name != "aligned":
            arm.update(introduced=sum(not a["decision_delta"] and bool(b["decision_delta"]) for a, b in selected),
                       resolved=sum(bool(a["decision_delta"]) and not b["decision_delta"] for a, b in selected),
                       advanced_expired_alone=sum(b[b["advanced"]]["status"] == "Rejected"
                           and b[b["receiver"] if b["advanced"] == "R" else "R"]["status"] == "Ok"
                           for _, b in selected))
        summary[name] = arm
    return summary


def summarize(reports):
    assert len({r["inputs"]["sdk.json"] for r in reports}) == len(reports)
    blocks = []
    for report in reports:
        pairs = report["pairs"]
        assert len(pairs) == 80
        for i in range(0, len(pairs), 2):
            control, held = sorted(pairs[i:i+2], key=lambda p: p["hold_us"])
            assert (control["hold_us"], held["hold_us"]) == (0, 7000)
            assert all(control[k] == held[k] for k in ("block", "receiver", "reference_first", "offset_ms"))
            blocks.append((control, held))
    result = {}
    for base in (32, 37):
        subset = [(a, b) for a, b in blocks if base <= a["offset_ms"] < base+5]
        if not subset:
            continue
        deltas = []
        for i in range(3):
            deltas.append({key: distribution(b["updates"][i][r][key]-a["updates"][i][r][key]
                                             for a, b in subset for r in "AB")
                           for key in ("poll_us", "assembly_us", "published_us")})
        result[base] = dict(control=summarize_arm([a for a, _ in subset]),
                            held=summarize_arm([b for _, b in subset]),
                            resolved=sum(bool(a["decision_delta"]) and not b["decision_delta"] for a, b in subset),
                            introduced=sum(not a["decision_delta"] and bool(b["decision_delta"]) for a, b in subset),
                            paired_linked_delta_us=deltas)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folders", type=Path, nargs="+")
    parser.add_argument("--pace-summary", type=Path)
    args = parser.parse_args()
    reports = [audit(folder) for folder in args.folders]
    if args.pace_summary:
        summary = phase_summary(reports) if "advanced" in reports[0]["pairs"][0] else summarize(reports)
        args.pace_summary.write_text(json.dumps(summary, indent=2) + "\n")
    for folder, report in zip(args.folders, reports):
        (folder / "linked.json").write_text(json.dumps(report, indent=2) + "\n")
