#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Try bounded, prospective continuation on the frozen fixed-region S5 admissions and poses."""
import argparse
from bisect import bisect_right
from collections import Counter, deque
import json
import math
from pathlib import Path
import runpy
import subprocess

ELAPSED = runpy.run_path(str(Path(__file__).with_name("check-elapsed-walk.py")))
REGION = ELAPSED["REGION"]
QUEUE = REGION["QUEUE"]
STEP_CM = 140 / 60
LIMITS = (0, 1, 2, 4)


def plan(slots, inputs, commands, limit, trace):
    """Match a predicted prefix on admission. Never move back or acknowledge unknown input."""
    pending = deque()
    verified = 0
    applied_at = {}
    actions, verified_at, guessed_at = [], [], []
    guesses, wrong, matches = [], [], []
    for i, slot in enumerate(slots):
        # The region polls before its current pair of steps. Take the cutoff from
        # the captured accepted prefix, without peeking at not-yet-admitted input.
        while pending and verified < slot["tail"]:
            n = verified + 1
            guess = pending[0]
            if guess["command"] != commands[n]:
                # These physical displacements already occurred. Invalidate every
                # speculative claim and apply the numbered suffix by normal steps.
                wrong.extend(dict(g, discovered=n) for g in pending)
                pending.clear()
                break
            matches.append(pending.popleft())
            verified = n
            applied_at[n] = max(inputs[n]["queued"], slots[guess["slot"]]["at"])
        if verified < slot["tail"]:
            verified += 1
            applied_at[verified] = slot["at"]
            action = commands[verified]
        elif verified and commands[verified][0] and len(pending) < limit:
            action = commands[verified]
            guess = dict(n=verified+len(pending)+1, command=action, slot=i,
                         phase=ELAPSED["phase_at"](slot["at"], trace))
            guesses.append(guess)
            pending.append(guess)
        else:
            action = (0, 0)
        if not limit:
            assert verified == slot["actual"]
        actions.append(action)
        verified_at.append(verified)
        guessed_at.append(len(pending))
    assert verified == max(commands) and len(applied_at) == verified
    assert all(applied_at[n] >= inputs[n]["queued"] for n in commands)
    assert len(guesses) == len(matches) + len(wrong) + len(pending)
    return actions, verified_at, guessed_at, applied_at, guesses, matches, wrong


def grid_positions(executable, assets, initial, actions):
    data = json.dumps(dict(feet=initial, steps=actions))
    result = subprocess.run([executable, *assets], input=data, capture_output=True, text=True, check=True)
    positions = json.loads(result.stdout)
    assert len(positions) == len(actions)
    return positions


def outage_witness(slots, inputs, commands, actions, guesses, positions, binaries, limit, trace):
    """Branch at a real empty prefix. Stop/turn inputs arrive on the original admission timeline."""
    bursts = []
    for guess in guesses:
        i, n = guess["slot"], guess["n"]
        if not (trace["beforeCut"]-250 <= slots[i]["at"] < trace["restored"]):
            continue
        if inputs[n]["queued"] < trace["restored"]-100:
            continue
        if (not bursts or bursts[-1][-1]["slot"] + 1 != i
                or slots[i]["tail"] >= bursts[-1][0]["n"]):
            bursts.append([])
        bursts[-1].append(guess)
    if not bursts:
        return None
    burst = max(bursts, key=len)
    first, last = burst[0], burst[-1]
    assert last["slot"] - first["slot"] == len(burst) - 1
    assert all(slots[i]["tail"] < first["n"] for i in range(first["slot"], last["slot"] + 1))
    before = positions[first["slot"] - 1]
    result = {}
    for label, value in (("stop", (0, first["command"][1])),
                         ("turn_90", (1, first["command"][1] + math.pi/2))):
        other = commands.copy()
        for n in range(first["n"], first["n"] + len(burst)):
            other[n] = value
        alternate, *_ = plan(slots, inputs, other, limit, trace)
        assert alternate[:last["slot"] + 1] == actions[:last["slot"] + 1]
        intended = grid_positions(*binaries, before, [value] * len(burst))
        result[label + "_disagreement_cm"] = 100 * math.dist(intended[-1], positions[last["slot"]])
    return dict(slots=len(burst), first_sequence=first["n"], first_tick=slots[first["slot"]]["tick"],
                blind_until_admission_ms=inputs[first["n"]]["queued"] - slots[first["slot"]]["at"], **result)


def summarize(root, run, events, binaries, pooled):
    oracle = run["oracle"]
    pose_file = root / (oracle["transport"] + "-poses.json")
    assert QUEUE["digest"](pose_file) == run["samples_sha256"]
    trace = json.loads(pose_file.read_text())
    source = events[int(oracle["actor"])]
    samples = trace["samples"]
    inputs, _ = REGION["stages"](samples, source, trace["timeOrigin"])
    slots = ELAPSED["timeline"](source, trace["timeOrigin"])
    commands = {s["n"]:(s["forward"], s["heading"]) for s in samples if s["kind"] == "physical" and s["numbered"]}
    assert max(commands) == oracle["final_ack"]
    initial = next(s["p"] for s in samples if s["kind"] == "transform")
    tick_end = {s["tick"]:i for i,s in enumerate(slots)}
    physical = [s for s in samples if s["kind"] == "physical"]
    times = [s["t"] for s in physical]
    snapshots = [s for s in samples if s["kind"] == "server"]
    start, = trace["starts"]
    windows = [(start["started"]+500, start["stopped"]-300), (start["restarted"]+500, trace["beforeCut"]-300)]
    cap = next(s for s in physical if trace["beforeCut"]<=s["t"]<trace["restored"] and s["n"]-s["ack"]==48)
    resumed = next(s for s in physical if s["t"]>=trace["restored"] and s["n"]>cap["n"])
    windows.append((resumed["t"],trace["released"]))
    summaries = {}
    for limit in LIMITS:
        actions, ack, provisional, applied, guesses, matches, wrong = plan(slots, inputs, commands, limit, trace)
        positions = grid_positions(*binaries, initial, actions)
        if not limit:
            errors = [math.dist(positions[tick_end[int(s["tick"])]],s["p"])
                      for s in snapshots if int(s["tick"]) in tick_end]
            assert max(errors)<.0001, "baseline grid failed to reconstruct authoritative samples"
            baseline = positions
            by_sequence = {n:p for n,p in zip(ack,baseline)}
            by_sequence.setdefault(0,initial)
            assert all(n in by_sequence for n in commands)
            baseline_max_um = max(errors) * 1e6
        maximum_step = max(math.hypot(p[0]-q[0],p[2]-q[2]) for p,q in zip([initial]+positions[:-1],positions))
        assert maximum_step <= STEP_CM/100 + .00001
        end_indices = list(tick_end.values())
        pose_mismatch = [100 * math.dist(positions[i], by_sequence[ack[i]]) for i in end_indices]
        true_conflicts = [g for g in wrong if g["command"] != commands[g["n"]]]
        session = dict(guesses=len(guesses), confirmed=len(matches), invalidated=len(wrong),
                       true_conflicts=len(true_conflicts), baseline_max_um=baseline_max_um,
                       tick_ends=len(end_indices), wrong_ack_pose_ticks=sum(e > .1 for e in pose_mismatch),
                       max_ack_pose_discrepancy_cm=max(pose_mismatch),
                       guess_phases=dict(Counter(g["phase"] for g in guesses)),
                       issued_after_guess=sum(g["n"]>max(inputs) or inputs[g["n"]]["local"]>slots[g["slot"]]["at"]
                                              for g in guesses),
                       horizon_ms=limit*1000/60, max_horizontal_step_cm=100*maximum_step,
                       cut_cap_gain_ms=inputs[cap["n"]]["applied"]-applied[cap["n"]],
                       final_pose_error_cm=100*math.dist(positions[-1],baseline[-1]),
                       final_ack=ack[-1], windows=[])
        report = pooled.setdefault(limit, dict(walking_errors=[], recovery_errors=[], walking_queue=[],
                                               recovery_queue=[], confirmed_pose_walking=[], walking_depth=[], provisional_stamps=0))
        for j,(left,right) in enumerate(windows):
            poses = {s["n"]:s for s in snapshots if left<=s["server"]<right}
            distances, waits, historical = [], [], []
            exposed = 0
            for s in poses.values():
                i = tick_end[int(s["tick"])]
                local = physical[bisect_right(times,s["server"])-1]
                distances.append(100*math.dist(local["p"],positions[i]))
                historical.append(100*math.dist(local["p"],by_sequence[ack[i]]))
                exposed += int(provisional[i]>0)
            for n,entry in inputs.items():
                if entry["moving"] and left<=entry["local"]<right:
                    waits.append(applied[n]-entry["queued"])
            phase = "walking" if j<2 else "recovery"
            if j<2:
                report["confirmed_pose_walking"].extend(historical)
                report["walking_depth"].extend(slots[i]["tail"]-ack[i] for i in end_indices if left<=slots[i]["at"]<right)
            report[phase+"_errors"].extend(distances)
            report[phase+"_queue"].extend(waits)
            report["provisional_stamps"] += exposed
            session["windows"].append(dict(samples=len(distances), provisional_stamps=exposed,
                                           simultaneous_cm=QUEUE["stats"](distances),
                                           confirmed_wait_ms=QUEUE["stats"](waits)))
        # The request held W through its real interruption. Branch the first
        # unseen input on the same captured admissions to exercise stop and turn.
        taken = [g for g in guesses if g["phase"]=="cut"]
        session["cut_guesses"] = len(taken)
        session["cut_wrong"] = sum(g["phase"]=="cut" for g in wrong)
        if limit:
            session["outage_witness"] = outage_witness(slots, inputs, commands, actions, guesses,
                                                       positions, binaries, limit, trace)
        session["mismatches"] = [dict(sequence=g["n"], guess=g["command"], actual=commands[g["n"]],
                                       discovered=g["discovered"], phase=g["phase"]) for g in wrong]
        summaries[limit] = session
    return dict(transport=oracle["transport"], actor=oracle["actor"],
                raw_pose_sha256=run["samples_sha256"], policies=summaries)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--grid", type=Path, required=True, help="built trace_walk_grid example")
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("directories", type=Path, nargs="+")
    args = parser.parse_args()
    manifest = json.loads(args.manifest.read_text())
    assets=[]
    for key in ("walkHeader","walkHeights"):
        entry=manifest["files"][key]
        file=args.manifest.parent.parent/entry["path"]
        assert QUEUE["digest"](file)==entry["sha256"]
        assets.append(file)
    cells, pooled = [], {}
    for root in args.directories:
        receipt_file = root/"receipt.json"
        receipt = json.loads(receipt_file.read_text())
        assert receipt["complete"] and receipt["scope"]["fixed_walk_substeps"] == 2
        assert receipt["scope"]["long_walk"] and receipt["scope"]["confirmed_idle"]
        assert receipt["manifest_sha256"] == QUEUE["digest"](args.manifest)
        log = root/"gateway.log"
        events = QUEUE["server_trace"](log)
        cells.append(dict(trial=root.name, receipt=QUEUE["digest"](receipt_file), log=QUEUE["digest"](log),
                          sessions=[summarize(root,r,events,(args.grid,assets),pooled) for r in receipt["runs"]]))
    summary = {limit:{k:QUEUE["stats"](v) if isinstance(v,list) else v for k,v in r.items()}
               for limit,r in pooled.items()}
    report = dict(manifest_sha256=QUEUE["digest"](args.manifest),
                  header_sha256=QUEUE["digest"](assets[0]), heights_sha256=QUEUE["digest"](assets[1]),
                  trials=cells, pooled=summary)
    print(json.dumps(report, indent=2, allow_nan=False))


if __name__=="__main__":
    main()
