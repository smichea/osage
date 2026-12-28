#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare joint and separate reliable writes for exact same-revision score pairs on Grenelle B."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
import re
from pathlib import Path
import runpy

GAPS = runpy.run_path(str(Path(__file__).with_name('check-score-channel-gaps.py')))
CHANNEL = GAPS['CHANNEL']
digest = GAPS['digest']
distribution = GAPS['distribution']
readers = ('a','b','o','load-0','load-1','load-2','load-3')


def group_bounds(items):
    items=sorted(items,key=lambda w:w['start'])
    start,end=int(items[0]['call_start']),int(items[0]['call_end'])
    cursor=start
    for w in items:
        if (w['accepted']!='true' or cursor!=w['start'] or not cursor<w['end']
            or int(w['call_end'])!=end or any(w[k]!=items[0][k] for k in (
            'before_us','after_us','gather_start_us','gather_end_us','lookup'))):
            raise ValueError('inconsistent or missing bytes within one write')
        cursor=w['end']
    if cursor!=end or len(items) not in (1,2):
        raise ValueError('invalid write group or partial capture')
    return items


def validate_socket(admission, writes, components, ordinary, pairing):
    name=admission['name']
    channel=bool(admission['negotiatedChannel'])
    selected=pairing and admission['region']=='B' and channel
    observed={}
    calls=defaultdict(list)
    for w in writes.values():
        if w['kind']!='change':
            continue
        key=(w['entity'],w['digest'])
        if key not in components:
            continue
        identity=components[key]
        if w['lane'] != ('independent' if channel else 'game') or identity in observed:
            raise ValueError(f'{name}: wrong stream or duplicate authoritative revision')
        observed[identity]=w
        if channel:
            calls[int(w['call_start'])].append(w)
    if set(observed)!=set(components.values()):
        raise ValueError(f'{name}: missing authoritative revisions')
    joint=set()
    for group in calls.values():
        group=group_bounds(group)
        if not selected and group[0]['lookup']!='direct':
            raise ValueError(f'{name}: unexpected gathering on a control writer')
        if len(group)==2:
            left,right=[components[w['entity'],w['digest']] for w in group]
            if not selected or left[1]!='action' or right!= (left[0],'target') or left[0] in joint:
                raise ValueError(f'{name}: unselected or unrelated changes in one write')
            joint.add(left[0])
    if not channel:
        return dict(negotiated=False,revisions=len(observed))
    bins=defaultdict(list)
    for i,shot in enumerate(ordinary):
        rev=shot['revision']
        w=observed[rev,'action']
        category=('joint' if rev in joint else 'separate') if shot['decision']==1 else 'unpaired_action'
        t0,t1=int(w['gather_start_us']),int(w['gather_end_us'])
        if not w['dequeued_us']<=t0<=t1<=w['before_us']<=w['after_us']:
            raise ValueError('writer times are in impossible order')
        bins[category].append(dict(revision=rev,lookup=w['lookup'],gather_us=t1-t0,
            dequeue_to_write_us=w['before_us']-w['dequeued_us']))
    return dict(negotiated=True,revisions=len(observed),joint_revisions=sorted(joint),classes={
        key:dict(n=len(values),lookup=dict(Counter(v['lookup'] for v in values)),
                 gather_us=distribution([v['gather_us'] for v in values]),
                 dequeue_to_write_us=distribution([v['dequeue_to_write_us'] for v in values]))
        for key,values in bins.items()},action_writes=bins)


def audit(run, publish, tick_group=False):
    cell=run/'webtransport'
    receipt=json.loads((run/'receipt.json').read_bytes())
    if (not receipt['complete'] or receipt['score_channel']!='independent' or receipt['profile']!='S5 netem seed 42'
            or receipt.get('score_pair_writes_on') != ('B' if publish and not tick_group else None)
            or receipt.get('score_tick_group_on') != ('B' if publish and tick_group else None)):
        raise ValueError('run did not qualify the requested writer policy')
    saved=json.loads((cell/'score-channel.json').read_bytes())
    if CHANNEL['audit'](cell,'independent')!=saved:
        raise ValueError('stored channel timings do not match the original logs')
    gaps=GAPS['audit'](cell)
    trial=json.loads((cell/'probe.log').read_bytes().splitlines()[-1]);ordinary=trial['rounds']
    admitted=[a for a in trial['admissions'] if 'sessionId' in a]
    sockets=CHANNEL['wire_connections'](cell,trial,admitted)
    by_component={}
    for shot in ordinary:
        for field,stamp in shot['scoreObservations']['a'].items():
            key=int(stamp['entity']),hashlib.sha256(bytes(stamp['scoreBytes'])).hexdigest()
            ident=(shot['revision'],field)
            if key in by_component or GAPS['player'](stamp['scoreBytes'])[
                    'last_tag_revision' if field=='target' else 'last_action_revision']!=shot['revision']:
                raise ValueError('reused or ambiguous component revision')
            by_component[key]=ident
    if len(ordinary)!=96 or len(by_component)!=144 or trial['journalRevision']!=97:
        raise ValueError('expected 96 actions, 48 target updates and a successful retry')
    writers={}
    for a in admitted[:-1]:
        writers[a['name']]=validate_socket(a,sockets[a['region'],int(a['sessionId'])]['writes'],by_component,ordinary,publish)
    if tick_group and publish:
        for name in ('b','load-1'):
            classes=writers[name]['classes']
            if (classes.get('joint',{}).get('lookup')!={'tick_group':48}
                    or classes.get('unpaired_action',{}).get('lookup')!={'direct':48}):
                raise ValueError(f'{name}: expected 48 source groups and 48 unmatched actions with direct writes')
    if set(writers)!=set(readers) or admitted[-1]['name']!='a':
        raise ValueError('wrong set of readers for the workload')
    subset={}
    hits={s['revision'] for s in ordinary if s['decision']==1}
    for p in ('a','b','o'):
        subset[p]={}
        for field in ('target','unpaired_action'):
            rows=[r for r in saved['rows'] if not r['recovered'] and r['reader']==p and
                  (r['field']=='target' if field=='target' else r['field']=='action' and r['revision'] not in hits)]
            subset[p][field]=dict(commit_to_sdk_ms=CHANNEL['SCORE']['distribution']([r['commit_to_sdk_ms'] for r in rows]),
                waited=sum(r['prefix_wait_ms']>0 for r in rows),prefix_wait_ms=distribution([r['prefix_wait_ms'] for r in rows]))
    module_hashes=CHANNEL['served_modules']((run/'site.log').read_text(),Path(receipt['sdk_checkout']))
    pins={k:receipt[k] for k in ('server_sha256','sdk_session_sha256','sdk_protocol_sha256','probe_sha256','walk_probe_sha256',
                                'chromium','profile','inputs')}
    pins['served_module_hashes']=module_hashes
    end_ms=trial['admissions'][-1]['endMs']
    return dict(pins=pins,receipt_sha256=digest(run/'receipt.json'),channel_sha256=digest(cell/'score-channel.json'),
        interval=[admitted[0]['startMs'],end_ms],outcomes=[(s['revision'],s['decision'],s['target']) for s in ordinary],
        writers=writers,reads=subset,traffic=saved['summary']['reliable_bytes'],bytes_per_second=saved['summary']['reliable_bytes_per_second'],
        final_missing={p:{k:s[k] for k in ('targets','delayed','counts','rows')} for p,s in gaps['readers'].items()})


def producer(cell):
    """A separately traced regional cell can establish whether both changes were emitted in one tick."""
    log=cell/'target-server.log'
    trial=json.loads((cell/'probe.log').read_bytes().splitlines()[-1])
    traces=defaultdict(list)
    for line in log.read_text().splitlines():
        if 'osage_region_publication: ' in line:
            v=dict(re.findall(r'(\w+)=(\w+)',line))
            traces[int(v['entity']),v['digest']].append(v)
    rows=[]
    for hit in trial['rounds']:
        if hit['decision']!=1:
            continue
        pair=[]
        for field in ('action','target'):
            stamp=hit['scoreObservations']['b'][field]
            key=(int(stamp['entity']),hashlib.sha256(bytes(stamp['scoreBytes'])).hexdigest())
            v=CHANNEL['STREAM']['only'](traces[key], 'producer publication')
            pair.append({k:int(v[k]) for k in ('entity','tick','before_us','after_us')})
        a,b=pair
        rows.append(dict(revision=hit['revision'],action=a,target=b,same_tick=a['tick']==b['tick'],
                         delta_us=b['before_us']-a['after_us']))
    if len(rows)!=48:
        raise ValueError('expected 48 hits')
    return dict(source_sha256=digest(log),probe_sha256=digest(cell/'probe.log'),same_tick=sum(r['same_tick'] for r in rows),
                delta_us=distribution([r['delta_us'] for r in rows]),rows=rows)


def compare(root,tick_group=False):
    results={};pins=outcomes=None;last=0
    order=('control-1','group-1','control-2','group-2') if tick_group else ('control-1','pair-1','pair-2','control-2')
    for name in order:
        result=audit(root/name,not name.startswith('control'),tick_group)
        pin=result.pop('pins');schedule=result.pop('outcomes')
        if (pins is not None and pin!=pins) or (outcomes is not None and outcomes!=schedule) or result['interval'][0]<=last:
            raise ValueError('cells differ in inputs/outcomes or overlap in time')
        pins,outcomes,last=pin,schedule,result['interval'][1]
        results[name]=result
    return dict(oracle_sha256=digest(Path(__file__)),pins=pins,outcomes=outcomes,cells=results)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path)
    parser.add_argument('--tick-group',action='store_true',help='Require same-tick producer pairs and direct singleton writes')
    mode=parser.add_mutually_exclusive_group()
    mode.add_argument('--single',choices=('control','pair'))
    mode.add_argument('--producer',action='store_true',help='Read the producer ticks from an earlier stage-traced cell')
    args=parser.parse_args()
    if args.producer:
        result=producer(args.directory)
    elif args.single:
        result=audit(args.directory,args.single=='pair',args.tick_group)
    else:
        result=compare(args.directory,args.tick_group)
    print(json.dumps(result,indent=2,allow_nan=False))
