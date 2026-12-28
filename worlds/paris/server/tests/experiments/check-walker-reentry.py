#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Reconstruct the first SDK re-entry, its host-time bounds and the peer's progress from raw observations."""
import argparse
from collections import Counter
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import re
import runpy

HERE = Path(__file__).resolve().parent
CLOCK = runpy.run_path(str(HERE.parents[3]/'ville-paris/visit/route/reentry_clock.py'))
PROJECTION = runpy.run_path(str(HERE/'check-peer-projection.py'))


def continuous_cadence(ticks, release, last):
    """Check every ticket from SIGCONT through the final healthy window."""
    origin = release['after_ns']
    start = release['tick']
    rows = [row for row in ticks if start < row['tick'] <= last]
    assert last > start and len(rows) == last - start, 'incomplete recovery clock'
    previous = origin
    delays, gaps = [], []
    for index, row in enumerate(rows, 1):
        assert row['tick'] == start + index
        due = origin + index * 1_000_000_000 // 30
        following = origin + (index + 1) * 1_000_000_000 // 30
        assert due <= row['before_ns'] <= row['after_ns'] < following, f"missed 30 Hz slot at {row['tick']}"
        delays.append(row['after_ns'] - due)
        gaps.append(row['after_ns'] - previous)
        previous = row['after_ns']
    return dict(tickets=len(rows), hz=len(rows)*1e9/(previous-origin),
                max_late_ms=max(delays)/1e6, max_gap_ms=max(gaps)/1e6)


def peer_catchup(path, actor, start, entered, last):
    """Distinguish a worker matching B from B matching the external ticket."""
    world, worker = {}, {}
    for line in (path/'region-B.log').read_text().splitlines():
        if 'shared region update tick=' in line:
            fields = dict(re.findall(r'(\w+)=(\w+)', line))
            table, tick, released = world, int(fields['tick']), int(fields['released'])
        elif 'walker checkpoint finished worker_tick=' in line:
            fields = dict(re.findall(r'(\w+)=(\w+)', line))
            if fields['actor'] != actor:
                continue
            table, tick, released = worker, int(fields['worker_tick']), int(fields['released_tick'])
            if start < tick <= last:
                assert fields['present'] == 'true'
        else:
            continue
        if start < tick <= last:
            assert tick not in table and released >= tick
            table[tick] = released - tick
    expected = list(range(start+1, last+1))
    assert list(world) == list(worker) == expected, 'missing or unordered peer observation'
    aligned = [tick for tick in expected if world[tick] == worker[tick] == 0]
    return dict(first_aligned_tick=aligned[0] if aligned else None,
                worker_lag_at_entry=worker[entered], world_lag_at_entry=world[entered],
                max_world_lag=max(world.values()), aligned_in_last_60=sum(t>last-60 for t in aligned))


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
    pacing = receipt.get('reentry_clock', 'paced' if 'diagnostic_pause' in receipt else 'settle')
    cadence = None
    if pacing == 'continuous':
        assert load('inputs.json')['reentry_clock'] == pacing and receipt['diagnostic_pause'] is None
        window = receipt['healthy_after']['clock']
        assert window['first'] >= entered and window['last'] == window['first'] + 60
        cadence = continuous_cadence(ticks, release, window['last'])
        cadence['peer'] = peer_catchup(path, actor, release['tick'], entered, window['last'])
    files = ['observer-samples.jsonl','resumed','released-ticks.json','region-B.log','receipt.json']
    return {'server':load('inputs.json')['server'],'transport':receipt['transport'],'actor':actor,
            'session':observation['session'],'epoch':receipt['frozen']['epoch'],'held_tick_releases':tick_depth,
            'hold_ms':receipt['hold_at_least_ms'],'sigcont_call_ms':(release['after_ns']-release['before_ns'])/1e6,
            'observation':observation,'phases':phases,'pacing':pacing,'cadence':cadence,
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


def checkpoint_state(image, ledger, manifest):
    """Match the native replay's cleared namespace after checking the actual ledger."""
    header = ledger.read_text().splitlines()[1]
    assert header.startswith('namespace ')
    namespace = bytes(json.loads(header.removeprefix('namespace ')))
    assert len(namespace) == 16
    # WalkerCheckpoint fields 3 and 4 are consecutive length-delimited bytes.
    manifest_field = bytes([0x1a, 32]) + bytes.fromhex(manifest)
    prefix = manifest_field + bytes([0x22, 16]) + namespace
    raw = bytes(image['data'])
    assert raw.count(prefix) == 1, 'checkpoint does not match manifest and ledger'
    return hashlib.sha256(raw.replace(prefix, manifest_field)).hexdigest()


def successor_timing(log, folded, home, peer):
    """Intersect A's stages at T+1 with B's post-lease wait at T."""
    oracle = runpy.run_path(str(HERE/'check-walker-fold.py'))
    successors = {t+1 for t in folded}
    rows = oracle['transactions'](log, 'A', successors)
    expected = [(t, t, t+1, t) if batch else (t+1, t, t+1, t+1)
                for t in folded for batch in (True, False)]
    assert folded and [r[:4] for r in rows] == expected, 'missing successor transaction'
    simulation = {}
    for line in log.splitlines():
        if 'osage_walker_recovery: simulated home batch ' not in line:
            continue
        fields = dict(re.findall(r'(\w+)=(\w+)', line))
        tick = int(fields['tick']) - 1
        if tick in home:
            assert tick not in simulation, 'duplicate home batch'
            simulation[tick] = fields
    assert list(simulation) == folded, 'missing or unordered home batch'
    totals = dict(before_batch=0, batch=0, activate=0, simulate=0, read=0,
                  receipt=0, prepare=0, save=0)
    for i, t in enumerate(folded):
        batch, persisted, active, simulated = (
            int(simulation[t][key+'_ns']) for key in ('batch', 'persisted', 'active', 'simulated'))
        wait, ready, saved = (int(home[t][key+'_ns']) for key in ('wait', 'ready', 'saved'))
        lease = int(peer[t]['lease_ns'])
        # save_us is truncated to microseconds and ends just before the observer.
        saving = saved - rows[2*i+1][-1]*1000
        assert 0 < batch <= persisted <= active <= simulated <= wait <= ready <= saving <= saved
        assert sum(rows[2*i][4:])*1000 <= persisted-batch, 'batch transaction outside phase'
        assert sum(rows[2*i+1][4:])*1000 <= saved-ready, 'checkpoint outside phase'
        left = lease
        for key, end in zip(totals, (batch, persisted, active, simulated, wait, ready, saving, saved), strict=True):
            totals[key] += max(0, end-left)
            left = max(left, end)
    return totals


def fold_timing(logs, ticks, actor, folded, samples, successor=False):
    """Join same-host wall timestamps and bound them by B's monotonic clock."""
    def events(region, message):
        rows = {}
        for line in logs[region].decode().splitlines():
            if 'osage_walker_recovery: ' + message + ' ' not in line:
                continue
            fields = dict(re.findall(r'(\w+)=(\w+)', line))
            tick = int(fields['tick'])
            if tick in ticks:
                assert tick not in rows, 'duplicate receipt timer'
                rows[tick] = fields
        assert list(rows) == folded, 'receipt timer does not match co-commits'
        return rows

    home = events('A', 'saved mirror receipt')
    peer = events('B', 'sealed mirror receipt')
    totals = dict(lease=0, successor=0, reacquire=0, sync=0, remainder=0)
    early = exclusive = polls = 0
    for tick in folded:
        row = peer[tick]
        assert row['actor'] == actor and row['exclusive'] in ('true', 'false')
        assert int(row['polls']) > 0
        polls += int(row['polls'])
        exclusive += row['exclusive'] == 'true'
        saved = int(home[tick]['saved_ns'])
        start, lease, seen, guard, synced, elapsed = (
            int(row[k+'_ns']) for k in ('start', 'lease', 'seen', 'guard', 'synced', 'elapsed'))
        assert 0 < start <= lease <= seen <= guard <= synced
        assert start <= saved <= guard, 'successor outside receipt interval'
        confirm = samples[tick]['confirm_ns']
        # The monotonic sample also includes releasing the guard. Reject
        # clock disagreement beyond 1 ms, even on a descheduled worker.
        discrepancy = abs(synced-start-elapsed)
        assert discrepancy <= 1_000_000, f'receipt timer discrepancy at tick {tick}: {discrepancy} ns'
        assert max(elapsed, synced-start) <= confirm, f'receipt outside confirmation at tick {tick}'
        early += seen < saved
        # A can consume the offer before B returns from writing the lease.
        boundary = max(lease, saved)
        totals['lease'] += lease-start
        totals['successor'] += boundary-lease
        totals['reacquire'] += guard-boundary
        totals['sync'] += synced-guard
        totals['remainder'] += confirm-(synced-start)
    result = dict(ms={k:v/1e6 for k,v in totals.items()}, polls=polls,
                  visible_before_save=early, exclusive=exclusive)
    if successor and folded:
        parts = successor_timing(logs['A'].decode(), folded, home, peer)
        assert sum(parts.values()) == totals['successor']
        result['successor_ms'] = {k:v/1e6 for k,v in parts.items()}
    return result


def save_cost(logs, ticks, rows):
    """Split whole journal saves using only local monotonic deltas."""
    transaction = runpy.run_path(str(HERE/'check-walker-fold.py'))['TRANSACTION']
    names = ('create', 'encode_flush', 'file_sync', 'rename', 'directory_sync', 'return')
    groups = dict(batch=[], checkpoint=[], direct=[])
    for region, expected in rows.items():
        seen = []
        for line in logs[region].decode().splitlines():
            match = transaction.search(line)
            if not match:
                continue
            who, *numbers = match.groups()
            row = tuple(map(int, numbers))
            start, finish = row[2:4]
            if start not in ticks or row[:2] == row[2:4]:
                continue
            assert who == region
            seen.append(row)
            fields = re.findall(r'(\w+)_ns=(\d+)', line[match.end():])
            assert len(fields) == len(names)+1 and {k for k,_ in fields} == {*names, 'save'}, (
                f'incomplete save stages for {region} at {start}')
            parts = {k:int(v) for k,v in fields}
            total = parts.pop('save')
            assert sum(parts.values()) == total and total//1000 == row[-1], (
                f'inconsistent save stages for {region} at {start}')
            group = 'direct' if region == 'B' else ('checkpoint' if finish == start else 'batch')
            groups[group].append(parts)
        assert seen == expected
    return {key:dict(saves=len(group), ms={k:sum(r[k] for r in group)/1e6 for k in names})
            for key, group in groups.items()}


def mirror_cost(logs, actor, stop, entry, bounds, require_phases=False, require_fold=False,
                successor=False, saves=False, completion_us=None, closure=False):
    """Measure whole worker ticks strictly inside the release-to-entry interval."""
    # The first tick includes SIGSTOP. The returning image may be published
    # before its own acknowledgement finishes. Exclude both boundary ticks.
    ticks = range(stop+2, entry)
    assert ticks, 'no complete interior mirror tick'
    work = runpy.run_path(str(HERE/'check-walker-fold.py'))['confirmation_work']
    rows, direct, folded, _ = work(logs, ticks, actor)
    result = dict(first=ticks.start, last=ticks.stop-1, ticks=len(ticks), folded=len(folded))
    for region, marks in rows.items():
        result[region] = dict(saves=len(marks), **{
            name:sum(row[i] for row in marks)/1000
            for i, name in enumerate(('lock_ms', 'change_ms', 'save_ms'), 4)})
    if saves:
        result['save_stages'] = save_cost(logs, ticks, rows)
    if not (require_phases or require_fold or successor or saves):
        return result

    phases = ('decision_ns', 'home_ns', 'observe_ns', 'confirm_ns')
    samples = {}
    folded_set = set(folded)
    offered_direct = []
    for line in logs['B'].decode().splitlines():
        if 'osage_walker_recovery: settled mirror phases ' not in line:
            continue
        fields = dict(re.findall(r'(\w+)=(\w+)', line))
        tick = int(fields['tick'])
        if tick not in ticks:
            continue
        assert fields['actor'] == actor and tick not in samples
        assert fields['offered'] in ('true','false')
        assert tick not in folded_set or fields['offered']=='true'
        sample = {name:int(fields[name]) for name in phases}
        assert sum(sample.values()) == int(fields['total_ns']), 'inconsistent mirror timer'
        # Timestamps are truncated to microseconds. Allow one unit of rounding.
        if completion_us is not None and sum(sample.values()) > (completion_us[tick]+1)*1000:
            raise ValueError(f'worker phases exceed completion interval at {tick}')
        if tick not in folded_set and fields['offered'] == 'true':
            if sample['confirm_ns'] < 33_000_000:
                raise ValueError(f'independent save before offer deadline at {tick}')
            offered_direct.append(tick)
        samples[tick] = sample
    assert list(samples) == list(ticks), 'missing or unordered mirror timer'
    for tick, row in zip(direct, rows['B'], strict=True):
        assert sum(row[4:])*1000 <= samples[tick]['confirm_ns'], 'transaction outside confirmation'
    if closure:
        result['offered_direct_ticks'] = offered_direct
    if successor and not folded and not closure:
        raise ValueError('successor timing requires a folded run')
    if require_fold or successor:
        result['receipt'] = fold_timing(logs, ticks, actor, folded, samples, successor)
    totals = {name:sum(row[name] for row in samples.values()) for name in phases}
    elapsed = sum(totals.values())/1e6
    if bounds is not None:
        assert elapsed <= bounds[1], 'worker phases exceed SDK return bound'
    result.update(worker_ms={name.removesuffix('_ns'):value/1e6 for name,value in totals.items()},
                  direct_confirm_ms=sum(samples[t]['confirm_ns'] for t in direct)/1e6,
                  folded_confirm_ms=sum(samples[t]['confirm_ns'] for t in folded)/1e6,
                  other_ms=[max(0,b-elapsed) for b in bounds] if bounds is not None else None)
    return result


def incomplete_cost(path):
    """Diagnose an absent traveller at the end of a full 60 s continuous trial."""
    def load(name):
        return json.loads((path/name).read_bytes())

    receipt = load('receipt.json')
    assert not receipt['complete'] and receipt['reentry_clock'] == 'continuous'
    assert receipt['diagnostic_pause'] is None
    release = load('resumed')
    actor = receipt['frozen']['actor']
    end = release['tick'] + 1800
    ticks = load('released-ticks.json')
    cadence = continuous_cadence(ticks, release, end)
    logs = {name:(path/f'region-{name}.log').read_bytes() for name in ('A','B')}
    projections = {}
    for line in logs['B'].decode().splitlines():
        if 'walker projection world_tick=' not in line:
            continue
        row = dict(re.findall(r'(\w+)=(\w+)', line))
        tick = int(row['world_tick'])
        if release['tick'] < tick <= end and row['actor'] == actor:
            assert row['present'] == 'false' and tick not in projections
            projections[tick] = int(row['worker_tick'])
    assert list(projections) == list(range(release['tick']+1, end+1))
    # Count only confirmations finished by the last scheduled projection.
    last = projections[end]
    result = mirror_cost(logs, actor, receipt['frozen']['tick'], last+1, None, True)
    return dict(complete=False, cadence=cadence, last_world_tick=end, last_finished=last,
                lag=end-last, cost=result, closure=gap_closure(logs, actor, release['tick'], end))


def remaining_backlog(log, actor, release, entry, previous_ceiling):
    """Follow the mirror after the fixed interval, including the SDK snapshot tick."""
    lag, world, projections = {}, {}, {}
    for line in log.decode().splitlines():
        if 'walker checkpoint finished worker_tick=' in line:
            table, key = lag, 'worker_tick'
        elif 'shared region update tick=' in line:
            table, key = world, 'tick'
        elif 'walker projection world_tick=' in line:
            table, key = projections, 'world_tick'
        else:
            continue
        fields = dict(re.findall(r'(\w+)=(\w+)', line))
        tick = int(fields[key])
        if not release < tick <= entry:
            continue
        if tick != release+1+len(table) or (table is not world and fields['actor'] != actor):
            raise ValueError(f'wrong or unordered recovery event at {tick}')
        if table is projections:
            if fields['present'] == 'true' and int(fields['image_tick']) != tick:
                raise ValueError(f'wrong projected image at {tick}')
            table[tick] = fields
        else:
            ceiling = int(fields['released' if table is world else 'released_tick'])
            if ceiling < tick or (table is lag and fields['present'] != 'true'):
                raise ValueError(f'incomplete recovery event at {tick}')
            if table is lag:
                if ceiling < previous_ceiling:
                    raise ValueError(f'worker release regressed at {tick}')
                previous_ceiling = ceiling
            table[tick] = ceiling-tick
    if any(len(table) != entry-release for table in (lag, world, projections)):
        raise ValueError('incomplete recovery through SDK entry')
    if projections[entry]['present'] != 'true':
        raise ValueError('missing projection at SDK entry')

    def first(rows):
        return next((tick for tick, gap in rows.items() if not gap), None)

    visible = next(t for t, row in projections.items() if row['present']=='true')
    waits = [t for t, row in projections.items() if int(row['budget_ms']) > 0]
    return dict(first_world_current=first(world), first_worker_current=first(lag),
                first_joint_current=next((t for t in lag if not lag[t] and not world[t]), None),
                first_wait=waits[0] if waits else None, first_visible=visible,
                entry=entry, entry_wait_us=int(projections[entry]['wait_us']),
                worker_lag_at_entry=lag[entry], world_lag_at_entry=world[entry],
                worker_lag_by_tick=list(lag.values()), world_lag_by_tick=list(world.values()))


def completion_window(logs, actor, first, last, minimum):
    """Use the first completion as the time origin for the following intervals."""
    stamps = []
    ceilings = []
    for line in logs['B'].decode().splitlines():
        if 'osage_walker_peer: walker checkpoint finished ' not in line:
            continue
        fields = dict(re.findall(r'(\w+)=(\w+)', line))
        tick = int(fields['worker_tick'])
        if not first <= tick <= last:
            continue
        stamp = datetime.fromisoformat(line.split()[0].replace('Z', '+00:00'))
        ceiling = int(fields['released_tick'])
        if (tick != first+len(stamps) or fields['actor'] != actor or fields['present'] != 'true'
                or stamp.utcoffset() is None or ceiling < max(tick, minimum)
                or (stamps and (stamp <= stamps[-1] or ceiling < ceilings[-1]))):
            raise ValueError(f'inconsistent fixed backlog completion at {tick}')
        stamps.append(stamp)
        ceilings.append(ceiling)
    if len(stamps) != last-first+1:
        raise ValueError('missing fixed backlog completion')
    unit = timedelta(microseconds=1)
    intervals = {tick:(end-start)//unit for tick, start, end in
                 zip(range(first+1, last+1), stamps[:-1], stamps[1:], strict=True)}
    return intervals, {t:c-t for t,c in enumerate(ceilings, first)}


def gap_closure(logs, actor, release, end, successor=False):
    """Stop at the last completed image sampled before a positive wait or timeout."""
    previous = release
    last = observed = None
    wait = None
    for line in logs['B'].decode().splitlines():
        if 'walker projection world_tick=' not in line:
            continue
        row = dict(re.findall(r'(\w+)=(\w+)', line))
        tick = int(row['world_tick'])
        if not release < tick <= end:
            continue
        if row['actor'] != actor or tick != previous+1:
            raise ValueError(f'inconsistent projection before wait at {tick}')
        if int(row['budget_ms']) not in (0, 100):
            raise ValueError(f'unknown projection budget at {tick}')
        if int(row['budget_ms']) > 0:
            wait = tick
            break
        finished = int(row['worker_tick'])
        seen = int(row['observed_tick'])
        if (row['present'] != 'false' or not finished <= seen < tick or seen > finished+1
                or (last is not None and (finished < last or seen < observed))):
            raise ValueError(f'inconsistent pre-wait progress at {tick}')
        last, observed, previous = finished, seen, tick
    if wait is None and previous != end:
        raise ValueError('missing final projection before timeout')
    if last is None or last <= release:
        return dict(first_wait=wait, last_finished=last, measured=False)

    intervals, gaps = completion_window(logs, actor, release, last, release)
    if last+gaps[last] > previous:
        raise ValueError('worker completion exceeds sampled projection')
    half = next((t for t,g in gaps.items() if g <= gaps[release]//2), None)
    ten = next((t for t,g in gaps.items() if g <= 10), None)

    def segment(start, finish):
        if start is None or start == finish:
            return None
        elapsed = sum(intervals[t] for t in range(start+1, finish+1))/1000
        cost = mirror_cost(logs, actor, start-1, finish+1, None,
                           require_phases=True, completion_us=intervals, successor=successor, closure=True)
        segment_cost = dict(start=start, finish=finish, elapsed_ms=elapsed,
                            net_ticks_per_second=(gaps[start]-gaps[finish])*1000/elapsed,
                            worker_ms=cost['worker_ms'], folded=cost['folded'],
                            offered_direct_ticks=cost['offered_direct_ticks'],
                            folded_confirm_ms=cost['folded_confirm_ms'],
                            direct_confirm_ms=cost['direct_confirm_ms'])
        if successor:
            segment_cost['receipt'] = cost['receipt']
        return segment_cost

    return dict(first_wait=wait, last_finished=last, measured=True,
                initial=gaps[release], minimum=min(gaps.values()), final=gaps[last],
                half_tick=half, ten_tick=ten, initial_segment=segment(release, half or last),
                after_half=segment(half, last), from_ten=segment(ten, last))


def fixed_backlog(logs, actor, stop, release, entry, bounds, saves, successor=False):
    """Compare B after its first post-stop completion through the release ceiling."""
    if not stop + 1 < release < entry:
        raise ValueError('fixed backlog needs a complete interval before SDK entry')
    intervals, gaps = completion_window(logs, actor, stop+1, release, release)
    ceiling = release+gaps[release]
    cost = mirror_cost(logs, actor, stop, release+1, None, require_phases=True,
                       saves=saves, completion_us=intervals)
    elapsed = sum(intervals.values())/1000
    phases = sum(cost['worker_ms'].values())
    if not phases <= elapsed <= bounds[1]:
        raise ValueError('fixed backlog clock outside worker or SDK bounds')
    cost.update(recovery=remaining_backlog(logs['B'], actor, release, entry, ceiling),
                closure=gap_closure(logs, actor, release, entry, successor),
                completion_ms=elapsed, between_phases_ms=elapsed-phases,
                released_at_finish=ceiling, remaining_ticks=gaps[release])
    return cost


def compare(paths, require_phases=False, require_fold=False, saves=False, fixed=False, successor=False):
    """Match the durable image and clock depth before comparing observer absences."""
    work = runpy.run_path(str(HERE/'check-walker-fold.py'))['confirmation_work']
    results = []
    common = None
    for path in paths:
        report = audit(path)
        spec = json.loads((path/'inputs.json').read_bytes())
        receipt = json.loads((path/'receipt.json').read_bytes())
        frozen = receipt['frozen']
        stop = frozen['tick']
        release = report['observation']['release']['tick']
        assert report['pacing'] in ('paced', 'continuous') and report['pacing'] == spec.get('reentry_clock', 'paced')
        assert stop == spec['checkpoint_tick'] and frozen['confirmedApplied'] == '1'
        assert release == stop + 1 + spec['held_ticks'] == receipt['held_clock_end']
        assert report['phases']['hold']['observed_tick_lag_at_end'] == release - stop
        for phase in ('stopped', 'before-resume'):
            image = json.loads((path/phase/'walker.json').read_bytes())['operation']['confirmed']
            assert image['tick'] == stop and hashlib.sha256(bytes(image['data'])).hexdigest() == frozen['sha256']
        identity = {k:v for k,v in spec.items() if k != 'confirmation'}
        state = checkpoint_state(image, path/'region.ids', spec['manifest'])
        comparable = {k:v for k,v in frozen.items() if k != 'sha256'}
        comparable['state_sha256'] = state
        identity.update(transport=report['transport'], frozen=comparable, release=release)
        if common is None:
            common = identity
        assert common == identity, 'different builds, checkpoint or release depth'
        logs = {name:(path/f'region-{name}.log').read_bytes() for name in ('A','B')}
        rows, _, folds, _ = work(logs, range(stop+1,release+1), frozen['actor'])
        assert bool(folds) == (spec['confirmation']=='folded'), 'requested mode not observed'
        events = report['observation']['events']
        first = report['observation']['events_after_release'][0]
        assert first['sequence'] >= 2
        left = events[first['sequence']-2]
        assert left['kind']=='left' and left['sequence']+1==first['sequence']
        assert first['at'] > left['at']
        pause = report['diagnostic_pause']
        results.append(dict(cell=path.name, confirmation=spec['confirmation'], checkpoint_sha256=frozen['sha256'],
            cadence=report['cadence'],
            cost=mirror_cost(logs, frozen['actor'], stop, int(first['snapshotTick']),
                             report['observation']['first_reentry_ms'], require_phases, require_fold, saves=saves),
            diagnostic_pause_ms=(pause['after_ns']-pause['before_ns'])/1e6 if pause else 0,
            missed_ticks=report['phases']['recovery']['projected'].get('false',0),
            worst_lag=report['phases']['recovery']['max_observed_tick_lag'],
            first_absence_ms=first['at']-left['at'], reentry_ms=report['observation']['first_reentry_ms'],
            diagnostic_pause=report['diagnostic_pause'], healthy_exact=report['healthy_exact'],
            folded=len(folds), saves=sum(map(len,rows.values()))))
        if fixed:
            results[-1]['fixed_backlog'] = fixed_backlog(
                logs, frozen['actor'], stop, release, int(first['snapshotTick']),
                report['observation']['first_reentry_ms'], saves, successor and bool(folds))
    assert {r['confirmation'] for r in results} == {'ordinary','folded'}
    return dict(common=common, runs=results)


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path)
    parser.add_argument('--worker-bounds', action='store_true',
                        help='bound the time until each missed checkpoint could become observable')
    parser.add_argument('--compare', type=Path, nargs='+', help='additional matched browser receipts')
    parser.add_argument('--fixed-backlog', action='store_true',
                        help='compare worker completions over the common released ticks')
    parser.add_argument('--save-cost', action='store_true', help='reconcile journal save stages for completed runs')
    parser.add_argument('--successor-cost', action='store_true', help='split a folded run or fixed comparison closure segments by home stage')
    parser.add_argument('--fold-timing', action='store_true', help='also reconcile co-commit and mirror seal timers')
    parser.add_argument('--mirror-cost', action='store_true', help='require per-tick mirror phase timers in a comparison')
    parser.add_argument('--incomplete-cost', action='store_true', help='diagnose an incomplete 60 s trial separately')
    args = parser.parse_args()
    if args.fixed_backlog and not args.compare:
        parser.error('--fixed-backlog requires --compare')
    if args.successor_cost and (args.incomplete_cost or (args.compare and not args.fixed_backlog)):
        parser.error('use --successor-cost on one folded run or with --compare and --fixed-backlog')
    if args.incomplete_cost:
        if args.compare or args.worker_bounds or args.mirror_cost or args.fold_timing or args.save_cost:
            parser.error('incomplete trials cannot be used in a return comparison')
        print(json.dumps(incomplete_cost(args.directory), indent=2))
        raise SystemExit
    if args.fold_timing and not args.compare:
        parser.error('--fold-timing requires --compare')
    if args.mirror_cost and not args.compare:
        parser.error('--mirror-cost requires --compare')
    if args.compare:
        if args.worker_bounds:
            parser.error('use --worker-bounds separately on each receipt')
        print(json.dumps(compare([args.directory, *args.compare], args.mirror_cost, args.fold_timing,
                                 args.save_cost, args.fixed_backlog, args.successor_cost), indent=2))
        raise SystemExit
    report = audit(args.directory)
    if args.successor_cost or args.save_cost:
        frozen = json.loads((args.directory/'receipt.json').read_bytes())['frozen']
        logs = {name:(args.directory/f'region-{name}.log').read_bytes() for name in ('A','B')}
        observation = report['observation']
        entry = int(observation['events_after_release'][0]['snapshotTick'])
        report['cost'] = mirror_cost(logs, frozen['actor'], frozen['tick'], entry,
                                     observation['first_reentry_ms'], successor=args.successor_cost, saves=args.save_cost)
    if args.worker_bounds:
        report['worker_bounds'] = worker_bounds(args.directory, report)
    print(json.dumps(report, indent=2))
