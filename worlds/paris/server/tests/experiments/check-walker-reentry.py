#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Reconstruct the first SDK re-entry, its host-time bounds and the peer's progress from raw observations."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import runpy

HERE = Path(__file__).resolve().parent
CLOCK = runpy.run_path(str(HERE.parents[3]/'ville-paris/visit/route/reentry_clock.py'))
PROJECTION = runpy.run_path(str(HERE/'check-peer-projection.py'))


def audit(path):
    def load(name):
        return json.loads((path/name).read_bytes())

    receipt = load('receipt.json')
    assert receipt['complete'] and receipt['matches_settled_projection']
    actor = receipt['frozen']['actor']
    release = load('resumed')
    assert release['pid'] == receipt['pids']['A']
    assert receipt['after']['actor'] == actor and receipt['frozen']['epoch']==3
    samples = [json.loads(line) for line in (path/'observer-samples.jsonl').read_text().splitlines()]
    observation = CLOCK['summarize'](samples, release, actor)
    assert observation == load('reentry.json') == receipt['reentry']
    windows = PROJECTION['audit'](path)['windows']

    projection = {}
    for line in (path/'region-B.log').read_text().splitlines():
        if 'walker projection world_tick=' in line:
            fields = dict(re.findall(r'(\w+)=(\w+)',line))
            if fields['actor']==actor:
                tick = int(fields['world_tick'])
                assert tick not in projection
                projection[tick] = fields
    ticks = load('released-ticks.json')
    for a,b in zip(ticks,ticks[1:]):
        assert a['tick']+1==b['tick'] and a['before_ns']<=a['after_ns']<=b['before_ns']
    first = observation['events_after_release'][0]
    if first['snapshotTick'] is None:
        raise ValueError('SDK EntityEnter is missing its negotiated snapshot tick')
    entered = int(first['snapshotTick'])
    assert projection[entered]['present']=='true' and int(projection[entered]['image_tick'])==entered
    phases = {}
    for phase, begin, end in [('hold',receipt['held_clock_start'],release['tick']),
                              ('recovery',release['tick']+1,entered)]:
        rows = [projection[t] for t in range(begin,end+1)]
        phases[phase] = {
            'first_world_tick':begin,'last_world_tick':end,
            'observed_tick_lag_at_start':begin-int(rows[0]['observed_tick']),
            'observed_tick_lag_at_end':end-int(rows[-1]['observed_tick']),
            'max_observed_tick_lag':max(int(r['world_tick'])-int(r['observed_tick']) for r in rows),
            'projected':dict(Counter(r['present'] for r in rows)),
        }
    pre = [r for r in ticks if r['tick']>=release['tick'] and r['before_ns']<=first['upper_ns']]
    gaps = [(b['before_ns'] - a['after_ns'])/1e6 for a,b in zip(pre,pre[1:]) if a['tick']>release['tick']]
    # Work represented by the first Enter, including transport and observer delivery.
    # This is an end-to-end effective rate, distinct from the worker's execution time.
    before_replay=release['tick'] - phases['hold']['observed_tick_lag_at_end']
    count=entered-before_replay
    lower_ms,upper_ms=observation['first_reentry_ms']
    assert lower_ms>0 and count>0
    effective_hz=[1000*count/upper_ms,1000*count/lower_ms]
    tick_depth = receipt['held_clock_end'] - receipt['held_clock_start']
    files = ['observer-samples.jsonl','resumed','released-ticks.json','region-B.log','receipt.json']
    return {'server':load('inputs.json')['server'],'transport':receipt['transport'],'actor':actor,
            'session':observation['session'],'epoch':receipt['frozen']['epoch'],'held_tick_releases':tick_depth,
            'hold_ms':receipt['hold_at_least_ms'],'sigcont_call_ms':(release['after_ns']-release['before_ns'])/1e6,
            'observation':observation,'phases':phases,'pacing':'paced' if 'diagnostic_pause' in receipt else 'settle',
            'diagnostic_pause':receipt.get('diagnostic_pause'),
            'max_post_release_ticket_gap_ms':max(gaps) if gaps else None,
            'durable_ticks_to_first_entry':count,'effective_ticks_per_second_to_SDK':effective_hz,
            'healthy_exact':[windows[name]['exact_checkpoints'] for name in ['before','after']],
            'inputs_sha256':{name:hashlib.sha256((path/name).read_bytes()).hexdigest() for name in files}}


def worker_bounds(path, report):
    """Bound worker observation(t) between the finish of tick t-1 and the finish of t."""
    phase = report['phases']['recovery']
    first, entered = phase['first_world_tick'], phase['last_world_tick']
    finishes, decisions = {}, {}
    epoch = datetime(1970, 1, 1, tzinfo=timezone.utc)
    for line in (path / 'region-B.log').read_text().splitlines():
        if 'osage_walker_peer: walker ' not in line:
            continue
        fields = dict(re.findall(r'(\w+)=(\w+)', line))
        if fields.get('actor') != report['actor']:
            continue
        if 'walker checkpoint finished ' in line:
            tick = int(fields['worker_tick'])
            if not first - 1 <= tick < entered:
                continue
            if fields['present'] != 'true' or int(fields['released_tick']) < tick:
                raise ValueError(f'incomplete worker image at {tick}')
            table = finishes
        elif 'walker projection world_tick=' in line:
            tick = int(fields['world_tick'])
            if not first <= tick < entered:
                continue
            if fields['present'] != 'false' or int(fields['observed_tick']) >= tick:
                raise ValueError(f'expected an earlier, missing projection at {tick}')
            table = decisions
        else:
            continue
        stamp = datetime.fromisoformat(line.split()[0].replace('Z', '+00:00'))
        if tick in table or stamp.utcoffset() is None:
            raise ValueError(f'duplicate or undated worker event at {tick}')
        elapsed = stamp - epoch
        table[tick] = (elapsed.days * 86400 + elapsed.seconds) * 1000000 + elapsed.microseconds
    bounds = []
    for tick in range(first, entered):
        lower = finishes[tick-1] - decisions[tick]
        upper = finishes[tick] - decisions[tick]
        if lower > upper or upper < 0 or (tick > first and decisions[tick] < decisions[tick-1]):
            raise ValueError(f'inconsistent process log times at {tick}')
        bounds.append((tick, max(0, lower), upper))
    budgets = {}
    for frames in (1, 2, 3):
        # Compare integer microseconds with an exact number of 30 Hz frames.
        early = [t for t, _, hi in bounds if 30 * hi <= frames * 1000000]
        late = [t for t, lo, _ in bounds if 30 * lo > frames * 1000000]
        budgets[frames] = {'finished_within':len(early), 'started_too_late':len(late),
                           'uncertain':len(bounds)-len(early)-len(late), 'first_finished_within':min(early, default=None)}
    return {'missing_ticks':len(bounds), 'worker_observation_delay_us':[
        {'tick':t, 'lower':lo, 'upper':hi} for t, lo, hi in bounds], 'extra_30hz_intervals':budgets}


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path)
    parser.add_argument('--worker-bounds', action='store_true',
                        help='bound the time until each missed checkpoint could become observable')
    args = parser.parse_args()
    report = audit(args.directory)
    if args.worker_bounds:
        report['worker_bounds'] = worker_bounds(args.directory, report)
    print(json.dumps(report, indent=2))
