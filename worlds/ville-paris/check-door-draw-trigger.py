# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Verify promotion of otherwise skipped walking draws in the instrumented page."""
from math import ceil
from pathlib import Path
import runpy

AUDIT = runpy.run_path(str(Path(__file__).with_name("check-door-network-trace.py")))
require, horizontal = AUDIT["require"], AUDIT["horizontal"]


def callbacks(trace):
    """Identify both wakeups from their original callbacks, independently of the scheduler."""
    opening = next((s for s in trace["states"] if s["source"] == "observe" and s["open"]
                    and s["revision"] == "3"), None)
    pose = next((a for a in trace["acks"] if a["accepted"] and a["open"] and a["revision"] == "3"
                 and a["window"]["draining"] and int(a.get("admittedThrough", a["seq"])) > int(a["seq"])), None)
    require(opening and pose and all(opening[k] == pose[k] for k in
            ("actor", "session", "generation", "realm", "ownerEpoch")), "missing or mixed trigger callbacks")
    return opening, pose


def triggers(trace):
    opening, pose = callbacks(trace)
    events = trace["drawTrigger"]["events"]
    require([e["reason"] for e in events] == ["opening", "pose"], "missing or repeated draw trigger")
    first, second = events
    require(first["at"] == opening["atUnixMs"] <= second["at"] == pose["doneUnixMs"]
            and second["ordinal"] == pose["window"]["ordinal"], "wrong trigger clock or ordinal")
    require(trace["drawTrigger"]["mode"] in ("observe", "promote"), "unknown trigger arm")
    return events


def verify(trace):
    """Every ordinary gap contains either one skip or one extra frame."""
    frames = trace["walkFrames"]
    events = triggers(trace)
    promote = trace["drawTrigger"]["mode"] == "promote"
    extra = {}
    for e in events:
        j = e["index"]
        require(0 < j < len(frames) - 1 and frames[j-1][4] <= e["at"] <= frames[j][0],
                "trigger outside the preceding frame gap")
        if "ordinal" in e:
            displays = trace["walkDisplays"]
            require(displays[j-1]["ordinal"] < e["ordinal"] <= displays[j]["ordinal"], "pose outside draw ordinals")
        if promote and "opportunity" in e:
            require(e["at"] <= e["opportunity"] <= frames[j][0]
                    and extra.setdefault(j, e["opportunity"]) == e["opportunity"], "invalid promoted callback")
    require(all(j-1 not in extra for j in extra), "adjacent promoted frames")
    skips = {}
    stamps = trace["skippedDraws"]
    for j in range(1, len(frames)):
        if j in extra or j-1 in extra:
            continue
        require(len(skips) < len(stamps), "missing intermediate callback")
        t = stamps[len(skips)]
        require(frames[j-1][4] <= t <= frames[j][0], "skip outside ordinary gap")
        skips[j] = t
    tail = stamps[len(skips):]
    require(not tail or (len(tail) == 1 and frames[-1][4] <= tail[0]), "unexpected trailing callback")
    for e in events:
        j = e["index"]
        stamp = extra.get(j, skips.get(j))
        if "opportunity" in e:
            require(e["at"] <= e["opportunity"] == stamp, "unmatched trigger opportunity")
        else:
            require(stamp is None or stamp <= e["at"], "unrecorded trigger opportunity")
    return extra


def task_coverage(tasks, start, end):
    """Union of main-thread task spans, clipped to one interval."""
    at, busy = start, 0
    for a, b in tasks:
        if a >= end:
            break
        busy += max(0, min(b, end) - max(at, a))
        at = max(at, b)
    return busy


def score(trace, timing, restart, clock):
    frames, feet = trace["walkFrames"], [d["foot"] for d in trace["walkDisplays"]]
    extra = verify(trace)
    offset = timing["offset_us"]
    spread = timing["spread_us"] / 1000
    rows = timing["presented"]
    tasks = sorted(((r["ts"] + offset) / 1000, (r["ts"] + r["dur"] + offset) / 1000)
                   for r in trace["timeline"]["events"] if r["ph"] == "X" and r["name"] == "RunTask"
                   and f'{r["pid"]}:{r["tid"]}' == timing["main"])
    require(tasks, "missing main thread tasks")
    result = {"mode": trace["drawTrigger"]["mode"], "extra_indices": sorted(extra)}
    for e in trace["drawTrigger"]["events"]:
        j, at = e["index"], e["at"]
        draw, end = frames[j][1:3]
        shown = (rows[j]["display_us"] + offset) / 1000
        following = (rows[j+1]["display_us"] - rows[j]["display_us"]) / 1000
        result[e["reason"]] = {
            "index": j, "promoted": j in extra, "opportunity": "opportunity" in e,
            "to_draw_ms": draw - at, "main_task_ms": task_coverage(tasks, at, draw),
            "draw_ms": end - draw, "end_to_display_ms": [shown - end - spread, shown - end + spread],
            "to_display_ms": [shown - at - spread, shown - at + spread],
            "from_restart_ms": [shown - restart + clock[0] - spread, shown - restart + clock[1] + spread],
            "next_display_ms": following, "jump_m": horizontal(feet[j-1], feet[j]),
            "next_jump_m": horizontal(feet[j], feet[j+1]),
        }
    return result


def hold_previous(feet, indices):
    """Remove only the extra visible samples. Keep later submissions and physics fixed."""
    result = feet.copy()
    for i in indices:
        require(0 < i < len(feet) - 1 and i-1 not in indices, "invalid extra draw index")
        result[i] = feet[i-1]
    return result


def response(trace, timing, feet, normal):
    """First presented forward change relative to the draw preceding the pose callback."""
    pose = trace["drawTrigger"]["events"][1]
    first = pose["index"]
    lo = timing["offset_us"] - timing["spread_us"]
    hi = timing["offset_us"] + timing["spread_us"]
    x, _, z = feet[first-1]
    nx, nz = normal
    progress = [(a - x) * nx + (b - z) * nz for a, _, b in feet]

    def onset(threshold):
        j = next((i for i in range(first, len(feet)) if progress[i] >= threshold), None)
        if j is None:
            return None
        shown = timing["presented"][j]["display_us"]
        return {"index": j, "after_pose_ms": [(shown + offset) / 1000 - pose["at"] for offset in (lo, hi)]}

    return {"first_progress_m": progress[first], "one_mm": onset(.001), "ten_cm": onset(.1)}

def available_slots(trace, restart, clock, deadline):
    """Locate earlier unused opportunities on archived stride-two schedules."""
    opening, pose = callbacks(trace)
    result = {}
    for reason, at in (("opening", opening["atUnixMs"]), ("pose", pose["doneUnixMs"])):
        j = next((i for i, frame in enumerate(trace["walkFrames"]) if frame[0] >= at), None)
        require(j and trace["walkFrames"][j-1][4] <= at, "callback outside recorded gaps")
        stamp = trace["skippedDraws"][j-1]
        entry = trace["walkFrames"][j][0]
        require(stamp != at, "ambiguous order at intermediate callback")
        opportunity = stamp if stamp > at else entry
        early, late = [opportunity - restart + d for d in clock]
        result[reason] = {"free": stamp > at, "wait_ms": opportunity - at, "to_regular_ms": entry - opportunity,
                          "from_restart_ms": [early, late],
                          "remaining_ms": [deadline[0] - late, deadline[1] - early]}
    return result


def first_prefix(trace, row, normal):
    """Furthest forward admitted sample within travel plus one correction step."""
    index = row["index"]
    require(0 < index < len(trace["walkFrames"]), "missing pre-projection draw")
    previous = trace["walkDisplays"][index-1]["foot"]
    elapsed = trace["walkFrames"][index][1] - trace["walkFrames"][index-1][1]
    require(elapsed > 0, "nonpositive draw interval")
    cap = (ceil(elapsed * .06) + 1) * 1.4 / 60
    nx, nz = normal
    options = [((foot[0] - previous[0]) * nx + (foot[2] - previous[2]) * nz, i)
               for i, foot in enumerate(row["path"]) if horizontal(previous, foot) <= cap]
    progress, steps = max(options) if options else (None, None)
    return {"interval_ms": elapsed, "cap_m": cap, "anchor_jump_m": horizontal(previous, row["path"][0]),
            "max_progress_m": progress, "prefix_steps": steps}
