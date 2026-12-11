#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Bound the earliest fixed-substep FIFO service on measured regional, gateway and browser clocks."""
import argparse
from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import runpy

CONTINUE = runpy.run_path(str(Path(__file__).with_name("check-walk-continuation.py")))
ELAPSED = CONTINUE["ELAPSED"]
REGION = ELAPSED["REGION"]
QUEUE = REGION["QUEUE"]
stats = QUEUE["stats"]


def schedule(slots, arrivals):
    """The first index eligible for n, plus one slot beyond n-1 if the FIFO is occupied."""
    next_slot = 0
    applied = []
    eligible = []
    for t in arrivals:
        earliest = bisect_left(slots, t)
        next_slot = max(earliest, next_slot)
        assert next_slot < len(slots) and slots[next_slot] >= t
        eligible.append(earliest)
        applied.append(next_slot)
        next_slot += 1
    return eligible, applied


def first_run(ends, depth, received, slots, used, groups, starts, lo, hi, issued, submitted):
    """First uninterrupted second with positive service-ready depth after both slots of a tick."""
    begin = None
    for i,(t,q) in enumerate(zip(ends,depth)):
        if not lo <= t < hi or not q:
            begin = None
            continue
        if begin is None:
            begin = i
        if t - ends[begin] < 1000:
            continue
        origin = ends[begin-1] if begin else ends[begin]-1000/30
        until = ends[begin]
        prev = bisect_right(received, origin)
        now = bisect_right(received, until)
        packet_sizes = [count for stamp,count in groups.items() if origin < stamp <= until]
        recent = [j for j,v in enumerate(slots) if max(lo,until-1000) <= v <= until]
        sent = submitted[prev:now]
        sent_batches = list(Counter(sent).values())
        hole_origins = Counter()
        for j in recent:
            if j in used:
                continue
            at = slots[j]
            # No service-ready command exists at this free slot; observe whether
            # the missing next number had already been submitted on the browser.
            known = bisect_right(received,at)
            hole_origins["submitted" if bisect_right(submitted,at)>known else
                         "numbered" if bisect_right(issued,at)>known else "unissued"] += 1
        return dict(tick=starts[begin], since_key_ms=round(until-lo,2), first_sequence=prev+1, last_sequence=now,
                    tick_arrivals=now-prev, new_prefixes=packet_sizes, initial_backlog=depth[begin],
                    first_send_batches=sent_batches, first_send_span_ms=round(sent[-1]-sent[0],2),
                    local_span_ms=round(issued[now-1]-issued[prev],2),
                    preceding_holes=hole_origins,
                    incoming_gap_ms=round(received[prev]-received[prev-1],2) if 0<prev<len(received) else None,
                    preceding_idle_slots=sum(j not in used for j in recent),
                    elapsed_confirmed_ms=round(t-until,2))
    return None


def aggregate(values):
    return {k: stats(v) for k,v in values.items()}


def analyse(root, run, src, grid, assets, pooled):
    oracle = run["oracle"]
    file = root / (oracle["transport"]+"-poses.json")
    assert QUEUE["digest"](file) == run["samples_sha256"]
    raw = json.loads(file.read_text())
    samples = raw["samples"]
    inputs, _ = REGION["stages"](samples,src,raw["timeOrigin"])
    slots = ELAPSED["timeline"](src,raw["timeOrigin"])
    real = [s["at"] for s in slots]
    ends = real[1::2]
    ticks = [s["tick"] for s in slots[1::2]]
    assert ticks == list(range(ticks[0],ticks[0]+len(ticks)))
    split = [t for prev,end in zip([ends[0]-1000/30]+ends[:-1],ends) for t in ((prev+end)/2,end)]
    commands = {s["n"]:(s["forward"],s["heading"]) for s in samples if s["kind"]=="physical" and s["numbered"]}
    assert max(commands) == oracle["final_ack"]
    initial = next(s["p"] for s in samples if s["kind"]=="transform")
    prev = 0
    actions = []
    for slot in slots:
        n = slot["actual"]
        actions.append(commands[n] if n>prev else (0,0))
        prev = n
    positions = CONTINUE["grid_positions"](grid,assets,initial,actions)
    # The controlled actor collides only against the fixed height grid. Reordering
    # holds must leave every previously reached numbered pose at rest on this route.
    for movement,p,q in zip(actions,positions,[initial]+positions[:-1]):
        if movement[0] == 0:
            assert math.dist(p,q) < .0001
    poses = {s["actual"]:p for s,p in zip(slots,positions)}
    poses.setdefault(0,initial)
    physical = [s for s in samples if s["kind"]=="physical"]
    local_times = [s["t"] for s in physical]
    snapshots = [s for s in samples if s["kind"]=="server"]
    issued = [s["local"] for s in inputs.values()]
    submitted = [s["send"] for s in inputs.values()]
    gateway = [s["gateway"] for s in inputs.values()]
    admitted = [s["queued"] for s in inputs.values()]
    for stamps in (issued,submitted,gateway,admitted,real,split):
        assert stamps == sorted(stamps)
    start, = raw["starts"]
    cut, restored, released = (raw[k] for k in ("beforeCut","restored","released"))
    cap = next(s for s in physical if cut <= s["t"] < restored and s["n"]-s["ack"]==48)
    new = next(s for s in physical if s["t"]>=restored and s["n"]>cap["n"])
    windows = dict(first=(start["started"]+500,start["stopped"]-300),
                   restart=(start["restarted"]+500,cut-300),cut=(cut,restored),
                   reopening=(restored,new["t"]),fresh=(new["t"],released))
    modes = {}
    measured = [inputs[n]["applied"] for n in inputs]
    tick_cutoffs = [first for first in real[::2] for _ in range(2)]
    schedules = [("observed",real,real,admitted), ("gateway_tick",real,tick_cutoffs,gateway),
                 ("gateway_pair",real,real,gateway), ("gateway_split",split,split,gateway)]
    gate_groups = Counter(gateway)
    send_groups = Counter(submitted)
    for mode, slots_at, cutoffs, available in schedules:
        eligible, service = schedule(cutoffs,available)
        service_at = [slots_at[i] for i in service]
        if mode=="observed":
            assert service_at == measured
        used = set(service)
        end_ack = [bisect_right(service,2*i+1) for i in range(len(ends))]
        depth = [bisect_right(available,t)-n for t,n in zip(ends,end_ack)]
        groups = Counter(available)
        phase_values = {}
        for phase,(lo,hi) in windows.items():
            values = defaultdict(list)
            selected = [n for n,s in inputs.items() if lo <= s["local"] < hi and s["moving"]]
            slot_counts = Counter()
            for n in selected:
                k=n-1
                values["dispatch_to_apply_ms"].append(service_at[k]-gateway[k])
                values["dispatch_to_first_slot_ms"].append(slots_at[eligible[k]]-gateway[k])
                values["available_to_first_slot_ms"].append(slots_at[eligible[k]]-available[k])
                values["contention_ms"].append(service_at[k]-slots_at[eligible[k]])
                values["ahead_of_observed_ms"].append(measured[k]-service_at[k])
            values["new_inputs_per_gateway_prefix"].extend(n for t,n in gate_groups.items() if lo<=t<hi)
            values["new_inputs_per_first_send"].extend(n for t,n in send_groups.items() if lo<=t<hi)
            for n in selected:
                values["first_send_to_gateway_ms"].append(gateway[n-1]-submitted[n-1])
            for i,t in enumerate(ends):
                if lo<=t<hi:
                    values["ready_after_tick"].append(depth[i])
                    old = ends[i-1] if i else t-1000/30
                    values["new_inputs_per_tick"].append(bisect_right(gateway,t)-bisect_right(gateway,old))
            for j,t in enumerate(slots_at):
                if lo<=t<hi:
                    slot_counts["total"]+=1
                    if j not in used:
                        served=bisect_right(service,j)
                        slot_counts["empty"]+=1
                        key=("available_to_gateway" if bisect_right(gateway,t)>served else
                             "submitted_in_flight" if bisect_right(submitted,t)>served else
                             "numbered_unsent" if bisect_right(issued,t)>served else "nothing_numbered")
                        slot_counts[key]+=1
            unique = {s["n"]:s for s in snapshots if lo<=s["server"]<hi}
            for snap in unique.values():
                tick = int(snap["tick"])-ticks[0]
                local=physical[bisect_right(local_times,snap["server"])-1]
                actual_at_stamp = bisect_right(service_at, snap["server"])
                if mode=="observed":
                    assert end_ack[tick]==actual_at_stamp==snap["n"]
                    assert math.dist(snap["p"],poses[snap["n"]]) < .0001
                values["simultaneous_cm"].append(100*math.dist(local["p"],poses[actual_at_stamp]))
            group_phases = (phase, "walking") if phase in ("first", "restart") else (phase,)
            for category in (oracle["transport"], "both"):
                for group_phase in group_phases:
                    totals=pooled[mode][category][group_phase]
                    for k,v in values.items():
                        totals[k].extend(v)
            phase_values[phase]=dict(distributions=aggregate(values),slot_counts=dict(slot_counts))
        witnesses = [first_run(ends,depth,available,slots_at,used,groups,ticks,lo,hi,issued,submitted)
                     for lo,hi in ((start["started"],start["stopped"]),(start["restarted"],cut))]
        modes[mode] = dict(phases=phase_values, first_durable=witnesses,
                           advanced_inputs=sum(a<b for a,b in zip(service_at,measured)),
                           later_inputs=sum(a>b for a,b in zip(service_at,measured)))
    skew = [s["server"]-ends[int(s["tick"])-ticks[0]] for s in snapshots]
    return dict(transport=oracle["transport"], final_ack=oracle["final_ack"], raw_sha256=run["samples_sha256"],
                stamp_after_step_ms=stats(skew), min_stamp_after_step_ms=round(min(skew),3), modes=modes)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--grid", type=Path, required=True)
    p.add_argument("--manifest", type=Path, required=True)
    p.add_argument("directories", nargs="+", type=Path)
    args=p.parse_args()
    manifest=json.loads(args.manifest.read_text())
    assets=[]
    for key in ("walkHeader","walkHeights"):
        ref=manifest["files"][key]
        file=args.manifest.parent.parent/ref["path"]
        assert QUEUE["digest"](file)==ref["sha256"]
        assets.append(file)
    pooled=defaultdict(lambda:defaultdict(lambda:defaultdict(lambda:defaultdict(list))))
    cells=[]
    for root in args.directories:
        receipt=root/"receipt.json"
        meta=json.loads(receipt.read_text())
        assert meta["complete"] and meta["scope"]["fixed_walk_substeps"]==2 and meta["scope"]["long_walk"]
        assert meta["manifest_sha256"]==QUEUE["digest"](args.manifest)
        log=root/"gateway.log"
        src=QUEUE["server_trace"](log)
        cells.append(dict(trial=root.name, receipt_sha256=QUEUE["digest"](receipt), log_sha256=QUEUE["digest"](log),
                          sessions=[analyse(root,r,src[int(r["oracle"]["actor"])],args.grid,assets,pooled)
                                    for r in meta["runs"]]))
    summary={m:{t:{p:aggregate(v) for p,v in phases.items()} for t,phases in transport.items()}
             for m,transport in pooled.items()}
    report = dict(manifest_sha256=QUEUE["digest"](args.manifest), grid_sha256=[QUEUE["digest"](f) for f in assets],
                  trials=cells, pooled=summary)
    print(json.dumps(report, indent=2, allow_nan=False))


if __name__=="__main__":
    main()
