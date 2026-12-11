#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Audit a committed score's journal read, component install, region send and per-session delivery."""
import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import re
import runpy

PUBLIC = runpy.run_path(str(Path(__file__).with_name('check-tag-publication.py')))
DIST = PUBLIC['DIST']
EVENT = re.compile(r'\b(osage_score_read|osage_score_component|osage_region_publication|osage_publication_batch|osage_publication): (.*)')
FIELD = re.compile(r'(\w+)=("[^"]*"|\S+)')
NUMERIC = {'tick', 'epoch', 'revision', 'entity', 'action', 'received', 'dispatch', 'session', 'count',
           'before_us', 'after_us', 'read_us', 'received_us', 'locked_us', 'delivered_us'}


def ordered(*times):
    if any(a > b for a, b in zip(times, times[1:])):
        raise ValueError(f'causally impossible score stage timestamps {times}')


def read_events(path, mode):
    data = defaultdict(list)
    digest = hashlib.sha256()
    for line in path.read_text().splitlines():
        hit = EVENT.search(line)
        if not hit:
            continue
        digest.update((line+'\n').encode())
        fields = {k: int(v) if k in NUMERIC else v.strip('"') for k,v in FIELD.findall(hit[2])}
        data[hit[1]].append(fields)
    batches = data['osage_publication_batch']
    if [b['dispatch'] for b in batches] != list(range(1, len(batches)+1)) or not batches:
        raise ValueError('missing or reordered router dispatch')
    stamps = defaultdict(list)
    by_stamp = {}
    for s in data['osage_publication']:
        stamps[s['dispatch']].append(s)
        key = s['session'], s['entity'], s['digest'], s['before_us'], s['after_us']
        if key in by_stamp:
            raise ValueError('duplicate session enqueue')
        by_stamp[key] = s['dispatch']
    for b in batches:
        group = stamps.pop(b['dispatch'], [])
        if b['synchronous'] != str(mode == 'sync').lower() or len(group) != b['count'] or len({s['session'] for s in group}) != b['count']:
            raise ValueError('wrong emission mode or incomplete batch of recipient timestamps')
        b['sessions'] = [s['session'] for s in group]
        cursor = b['locked_us']
        for s in group:
            if [s[k] for k in ('entity','kind','digest')] != [b[k] for k in ('entity','kind','digest')]:
                raise ValueError('recipient fingerprint differs from its dispatch')
            ordered(cursor, s['before_us'], s['after_us'])
            cursor = s['after_us']
        ordered(b['received_us'], b['locked_us'], cursor, b['delivered_us'])
    if stamps:
        raise ValueError('recipient timestamps lack a completed router dispatch')
    return data, by_stamp, digest.hexdigest()


def audit(cell, publication, mode):
    data, lookup, hashes = {}, {}, {}
    for region, file in [('A', 'server.log'), ('B', 'target-server.log')]:
        data[region], lookup[region], hashes[region] = read_events(cell/file, mode)
    trial = json.loads((cell/'probe.log').read_bytes().splitlines()[-1])
    wall_deltas = defaultdict(list)
    for stamps in [r['scoreObservations'] for r in trial['rounds']] + [trial['cut']['cutScoreObservations']]:
        for peer, fields in stamps.items():
            for stamp in fields.values():
                if stamp:
                    wall_deltas[peer].append(stamp['beforeApplyMs'] - stamp['startOfCallbackMs'])
    wall_check = {p:dict(samples=len(v), min_ms=round(min(v),3), max_ms=round(max(v),3)) for p,v in wall_deltas.items()}
    initial = {}
    for a in trial['admissions']:
        if 'sessionId' in a:
            initial.setdefault((a['region'], a['name']), int(a['sessionId']))
    members = {side:{session for (region,_),session in initial.items() if region==side} for side in 'AB'}
    components = defaultdict(list)
    for e in data['B']['osage_score_component']:
        components[e['entity'],e['digest']].append(e)
    reads = {}
    previous = None
    for r in data['B']['osage_score_read']:
        ordered(r['before_us'], r.get('read_us', r['before_us']), r['after_us'])
        if previous:
            if previous['tick']+1 != r['tick']:
                raise ValueError('missing or duplicated journal sample tick')
            ordered(previous['after_us'], r['before_us'])
        previous = r
        if r['outcome'] == 'ok':
            if reads and r['revision'] < next(reversed(reads))[1]:
                raise ValueError('regional journal reader regressed')
            reads.setdefault((r['epoch'],r['revision']), r)
        elif r['outcome'] != 'WouldBlock':
            raise ValueError('regional journal read failed: '+r['outcome'])
    sends = {s: defaultdict(list) for s in 'AB'}
    for side in 'AB':
        for event in data[side]['osage_region_publication']:
            sends[side][event['entity'],event['digest']].append(event)
    rows = []
    for row in publication['rows']:
        c = row['commit']
        rev, field = c['revision'], row['field']
        read = reads.get((c['epoch'],rev))
        if read is None:
            raise ValueError(f'missing first remote journal read of {rev}')
        ordered(c['committed_us'], read['read_us'], read['after_us'])
        regional = {}
        for side in 'AB':
            first = row['regions'][side]['first']
            key = int(first['entity']), first['digest']
            number = lookup[side].get((int(first['session']), *key, first['before_us'], first['after_us']))
            if number is None or first['kind'] != 'change' or len(sends[side][key]) != 1:
                raise ValueError(f'cannot bind original {side} broadcast for {rev}/{field}')
            batch = data[side]['osage_publication_batch'][number-1]
            if set(batch['sessions']) != members[side]:
                raise ValueError(f'incomplete recipient roster for {side}, {rev}/{field}')
            send = sends[side][key][0]
            ordered(c['committed_us'], send['before_us'], send['after_us'])
            ordered(send['before_us'], batch['received_us'], batch['locked_us'], first['before_us'])
            regional[side] = dict(send=send, batch=batch, send_call_ms=(send['after_us']-send['before_us'])/1000,
                                  send_start_to_gateway_ms=(batch['received_us']-send['before_us'])/1000,
                                  fingerprint_and_lock_ms=(batch['locked_us']-batch['received_us'])/1000,
                                  fanout_ms=(batch['delivered_us']-batch['locked_us'])/1000)
        send = regional['B']['send']
        key = send['entity'], send['digest']
        updates = [u for u in components[key] if u['epoch'] == c['epoch']
                   and u['received' if field == 'target' else 'action'] == rev]
        if len(updates) != 1 or updates[0]['role'] != ('local' if field == 'target' else 'mirror'):
            raise ValueError(f'cannot bind one remote ECS write for {rev}/{field}')
        ecs = updates[0]
        ordered(read['tick'],ecs['tick'])
        if send['tick'] != ecs['tick']:
            raise ValueError('component was published on a different region tick')
        ordered(read['after_us'], ecs['before_us'], ecs['after_us'], send['before_us'])
        delays = dict(commit_to_B_read_ms=(read['read_us']-c['committed_us'])/1000,
                      B_journal_read_ms=(read['after_us']-read['read_us'])/1000,
                      B_read_to_component_ms=(ecs['before_us']-read['after_us'])/1000,
                      B_component_write_ms=(ecs['after_us']-ecs['before_us'])/1000,
                      B_component_to_send_ms=(send['before_us']-ecs['after_us'])/1000)
        for side in 'AB':
            for k in ('send_call_ms','send_start_to_gateway_ms','fingerprint_and_lock_ms','fanout_ms'):
                delays[side+'_'+k] = regional[side][k]
        blocked = [r for r in data['B']['osage_score_read'] if r['outcome']=='WouldBlock'
                   and c['committed_us'] <= r['before_us'] < read['read_us']]
        first_attempt_us = max(c['committed_us'], (blocked[0] if blocked else read)['before_us'])
        delays.update(commit_to_B_next_attempt_ms=(first_attempt_us - c['committed_us'])/1000,
                      B_next_attempt_to_read_ms=(read['read_us'] - first_attempt_us)/1000,
                      B_successful_lock_call_ms=(read['read_us'] - read['before_us'])/1000)
        rows.append(dict(revision=rev, field=field, recovered=row['recovered'], quiet=row['all_connections_quiet'],
                         remote_read=read, remote_component=ecs, regional=regional, delays=delays,
                         busy_read_ticks=[r['tick'] for r in blocked], possible_last=row['possible_last'], readers=row['readers'],
                         commit_to_sdk_ms=row['commit_to_sdk_ms']))
    summary = {}
    for field in ('action','target'):
        regular = [r for r in rows if r['field']==field and not r['recovered']]
        parts = {}
        for key, group in [('all', regular), ('quiet', [r for r in regular if r['quiet']])]:
            v = dict(n=len(group), points_with_busy_read=sum(bool(r['busy_read_ticks']) for r in group))
            if group:
                v['p95_ms'] = {k: DIST([[r['delays'][k]]*2 for r in group])['p95'][0] for k in group[0]['delays']}
                v['commit_to_B_read_by_lock_result'] = {}
                for label, busy in [('would_block', True), ('first_attempt', False)]:
                    by_lock = [r['delays']['commit_to_B_read_ms'] for r in group if bool(r['busy_read_ticks']) == busy]
                    v['commit_to_B_read_by_lock_result'][label] = dict(n=len(by_lock),
                        p95_ms=DIST([[d,d] for d in by_lock])['p95'][0] if by_lock else None)
                v['last_reader_ms'] = DIST([[max(x[i] for x in r['commit_to_sdk_ms'].values()) for i in (0,1)] for r in group])
            parts[key] = v
        summary[field] = parts
    return dict(mode=mode, browser_wall_minus_monotonic_at_callback=wall_check, trace_sha256=hashes, probe_sha256=publication['probe_sha256'], summary=summary, rows=rows,
                dispatches={s:len(data[s]['osage_publication_batch']) for s in 'AB'})


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('cell', type=Path)
    cli.add_argument('mode', choices=('deferred','sync'))
    args = cli.parse_args()
    print(json.dumps(audit(args.cell, PUBLIC['audit'](args.cell), args.mode), indent=2, allow_nan=False))
