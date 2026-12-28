#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Join opt-in osage_input_timing server logs to the controlled S5 browser's actual numbered inputs."""
import argparse
import hashlib
import json
import math
import re
from collections import defaultdict
from datetime import datetime
from pathlib import Path


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def stats(values):
    if not values:
        return None
    ordered = sorted(values)
    def rank(p):
        return round(ordered[math.ceil(p * len(ordered)) - 1], 2)
    return dict(n=len(values), p50=rank(.5), p95=rank(.95), maximum=rank(1))


def server_trace(path):
    actors = defaultdict(list)
    for line in path.read_text().splitlines():
        line = re.sub(r'\x1b\[[0-9;]*m', '', line)
        if 'osage_input_timing:' not in line:
            continue
        fields = dict(re.findall(r'(\w+)=("[^"]*"|\d+)', line))
        row = {k: int(v) for k, v in fields.items() if k != 'stage'}
        row['stage'] = fields['stage'].strip('"')
        row['time'] = datetime.fromisoformat(line.split()[0]).timestamp() * 1000
        actors[row['actor']].append(row)
    return actors


def measure(path, oracle, events, fixed, step_rows=None):
    trace = json.loads(path.read_text())
    origin = trace['timeOrigin']
    cut = trace['beforeCut']
    inputs, stamps = {}, {}
    ack = 0
    for s in trace['samples']:
        if s['t'] >= cut:
            break
        if s['kind'] == 'physical':
            ack = s['ack']
            inputs.setdefault(s['n'], dict(local=s['t'], moving=bool(s['forward'])))
        elif s['kind'] == 'replay':
            ack = s['n']
        elif s['kind'] == 'send':
            assert 0 < s['n'] - ack <= 24
            for n in range(ack + 1, s['n'] + 1):
                inputs[n].setdefault('send', s['t'])
        elif s['kind'] == 'server':
            stamps.setdefault(s['n'], (s['server'], s['t']))
    ticks = defaultdict(lambda: dict(enqueued=0, applied=0, calls=0))
    admitted = arrived = 0
    # A cut can fall between the two physical substeps of a region tick.
    # Service statistics compare only ticks which finished before the cut.
    unfinished = {e['tick'] for e in events if e['stage']=='applied' and e['time']-origin>=cut}
    for event in events:
        t = event['time'] - origin
        if t >= cut:
            continue
        stage, last = event['stage'], event['last']
        if stage == 'gateway':
            for n in range(arrived+1, last+1):
                if n in inputs:
                    inputs[n]['gateway'] = t
            arrived = max(arrived, last)
            continue
        if event['tick'] in unfinished:
            continue
        tick = ticks[event['tick']]
        if stage == 'queued':
            tail = event['applied'] + event['pending']
            assert tail >= admitted
            for n in range(admitted+1, tail+1):
                assert n <= last
                if n in inputs:
                    inputs[n].update(queued=t, ahead=n-event['applied']-1, admit_tick=event['tick'])
            tick['enqueued'] += tail-admitted
            admitted = tail
        elif stage == 'applied':
            first = event['first']
            for n in range(first, last+1):
                if n in inputs:
                    inputs[n].update(applied=t, apply_tick=event['tick'])
            tick.update(end=t, pending=event['pending'])
            tick['applied'] += last+1-first
            tick['calls'] += 1
    first = next(n for n,s in inputs.items() if s['moving'])
    start = inputs[first]['local']
    rows = {}
    for n, s in inputs.items():
        if 'applied' not in s:
            continue
        gateway = s['gateway']-s['send']
        poll = s['queued']-s['gateway']
        wait = s['applied']-s['queued']
        assert min(gateway, poll, wait) >= -1, (n, s)
        row = dict(sequence=n, local_to_send_ms=s['send']-s['local'], send_to_gateway_ms=gateway,
                   gateway_to_queue_ms=poll, queue_to_apply_ms=wait, send_to_apply_ms=s['applied']-s['send'],
                   queued_ahead=s['ahead'], region_ticks_waited=s['apply_tick']-s['admit_tick'])
        if n in stamps:
            stamp, received = stamps[n]
            row.update(apply_to_stamp_ms=stamp-s['applied'], send_to_stamp_ms=stamp-s['send'],
                       stamp_to_browser_ms=received-stamp)
        rows[n] = row
    def interval(indices):
        keys = sorted({k for n in indices for k in rows[n]} - {'sequence'})
        return {k: stats([rows[n][k] for n in indices if k in rows[n]]) for k in keys}
    def service(selected):
        assert selected
        if fixed:
            assert all(t['calls']==2 and t['applied']<=2 for t in selected)
        duration = (selected[-1]['end'] - selected[0]['end']) / 1000
        return dict(ticks=len(selected), ticks_per_s=round((len(selected)-1)/duration, 2),
                    unused_of_two_slots=sum(max(0, 2-t['applied']) for t in selected),
                    ticks_applying_over_two=sum(t['applied']>2 for t in selected),
                    commands_admitted=sum(t['enqueued'] for t in selected),
                    commands_applied=sum(t['applied'] for t in selected),
                    empty_ticks=sum(t['applied']==0 for t in selected),
                    arrivals_per_tick=stats([t['enqueued'] for t in selected]),
                    applied_per_tick=stats([t['applied'] for t in selected]),
                    end_pending=stats([t['pending'] for t in selected]),
                    first_end_pending=selected[0]['pending'], last_end_pending=selected[-1]['pending'])
    idle=[n for n in rows if start-500 <= inputs[n]['local'] < start]
    walk=[n for n in rows if start+500 <= inputs[n]['local'] and inputs[n]['moving']]
    assert (idle or step_rows is not None) and len(walk)>=60 and rows[first]['queued_ahead']>=0
    if step_rows is not None:
        step_rows.update(rows)
    series=[t for _,t in sorted(ticks.items()) if 'end' in t]
    next_snapshot=next(n for n in sorted(stamps) if n>=first)
    return dict(transport=oracle['transport'], actor=oracle['actor'], first_moving_input=rows[first],
                first_motion_visible_in_state_ms=round(stamps[next_snapshot][0]-inputs[first]['send'],2),
                last_half_second_idle=interval(idle), steady_movement=interval(walk),
                before_key_service=service([t for t in series if t['end']<start]),
                moving_service=service([t for t in series if start+500 <= t['end'] < cut]),
                counts=dict(local_before_cut=len(inputs), applied_matched=len(rows)))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    args=parser.parse_args()
    receipt=json.loads((args.directory/'receipt.json').read_text())
    assert receipt['complete']
    log=args.directory/'gateway.log'
    events=server_trace(log)
    rows=[]
    for run in receipt['runs']:
        oracle=run['oracle']
        path=args.directory/(oracle['transport']+'-poses.json')
        assert digest(path)==run['samples_sha256']
        rows.append(measure(path,oracle,events[int(oracle['actor'])],receipt['scope']['fixed_walk_substeps']==2))
    print(json.dumps(dict(server_log_sha256=digest(log),receipt_sha256=digest(args.directory/'receipt.json'),
                          binary_sha256=receipt['server_binary_sha256'], runs=rows),indent=2,allow_nan=False))


if __name__=='__main__':
    main()
