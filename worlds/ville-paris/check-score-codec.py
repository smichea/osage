#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare negotiated pose formats, reliable byte counts and per-reader score timing in an S5 cell."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path
import runpy

HERE = Path(__file__).resolve().parent
QUIC = runpy.run_path(str(HERE/'check-tag-quic.py'))
SCORE = runpy.run_path(str(HERE/'check-tag-score.py'))
CLASSES = ('welcome','snapshot','pose-absolute','pose-suffix','other')
READERS = ('a','b','o','load-0','load-1','load-2','load-3')
COMPACT = {'b','load-0','load-1'}


def validate_ledger(a):
    counts = a['wireCounts']
    if (not counts or set(counts)-set(CLASSES) or
            any(v['frames']<1 or v['bytes']<v['frames'] for v in counts.values()) or
            sum(v['bytes'] for v in counts.values())!=a['wireEnd']):
        raise ValueError('invalid reliable admission byte counters')
    if a['name'] not in ('a','b','o'):
        return
    totals = Counter()
    end, previous = 0, None
    for limit,kind in a['reliableClasses']:
        if kind not in CLASSES or kind==previous or limit<=end:
            raise ValueError('invalid ordered frame-class boundaries')
        totals[kind] += limit-end
        end,previous = limit,kind
    if (dict(totals)!={k:v['bytes'] for k,v in counts.items()} or
            a['reliableClasses'][0]!=[a['welcomeFrame']['end'],'welcome'] or end!=a['wireEnd']):
        raise ValueError('frame-class byte totals disagree with socket counters')


def netlog_prefixes(path):
    doc = json.loads(path.read_bytes())
    c = doc['constants']
    types = c['logEventTypes']
    off = int(c['timeTickOffset'])
    ready, peers, spans = {},defaultdict(set),defaultdict(list)
    for e in doc['events']:
        typ, source, p = e['type'],e['source']['id'],e.get('params',{})
        if typ==types['QUIC_SESSION_WEBTRANSPORT_SESSION_READY']:
            ready[source]=int(e['time'])+off
        elif typ==types['QUIC_SESSION_PACKET_RECEIVED']:
            peers[source].add(p['peer_address'])
        elif typ==types['QUIC_SESSION_STREAM_FRAME_RECEIVED'] and p['stream_id']==QUIC['GAME_STREAM']:
            spans[source].append((p['offset'],p['offset']+p['length']))
    return [(s,t,peers[s],QUIC['merged'](spans[s])) for s,t in ready.items()]


def population(trial, sources):
    window = trial['codecWindow']
    mode = window['mode']
    lower,upper=window['before'],window['after']
    if (mode not in ('off','mixed') or lower['unixMs']>=upper['unixMs'] or
            any(set(v['readers'])!=set(READERS) for v in (lower,upper))):
        raise ValueError('wrong ordinary measurement population or window')
    duration=(upper['unixMs']-lower['unixMs'])/1000
    results=[]
    for a in trial['admissions']:
        if 'sessionId' not in a:
            continue
        name=a['name']
        compact=mode=='mixed' and name in COMPACT
        region = 'A' if name in ('a','load-0','load-2') else 'B'
        if (name not in READERS or a['region']!=region or a['offeredSuffix']!=(['paris.tag_display/1'] if compact else [])
                or a['negotiatedSuffix']!=([dict(id=a['poseType'],name='paris.tag_display/1')] if compact else [])):
            raise ValueError('mixed/off roster differs from negotiated Welcome')
        validate_ledger(a)
        if bool(a['wireCounts'].get('pose-suffix'))!=compact:
            raise ValueError('actual compact envelopes differ from negotiation')
        matches=[(s,i) for s,t,ep,i in sources if a['startMs']-3<=t<=a['endMs']+3
                 and ep=={trial['regionalEndpoints'][a['region']]}]
        if len(matches)!=1 or not matches[0][1] or matches[0][1][0][0]!=0 or matches[0][1][0][1]<a['wireEnd']:
            raise ValueError(f"missing browser STREAM bytes for {name} admission {a['sessionId']}")
        r=dict(reader=name,session=a['sessionId'],region=a['region'],source=matches[0][0],format='suffix' if compact else 'absolute',
               lifetime=a['wireCounts'],observed_end=a['wireEnd'],netlog_prefix=matches[0][1][0][1])
        old,new=lower['readers'][name],upper['readers'][name]
        if a['sessionId']==old['session']:
            if old['session']!=new['session'] or not old['end']<new['end']<=a['wireEnd']:
                raise ValueError('ordinary interval crossed a reconnect or exceeded its wire evidence')
            counts={k:{v:new['counts'].get(k,{}).get(v,0)-old['counts'].get(k,{}).get(v,0)
                       for v in ('frames','bytes')} for k in CLASSES}
            size=sum(v['bytes'] for v in counts.values())
            if size!=new['end']-old['end'] or any(v<0 for c in counts.values() for v in c.values()):
                raise ValueError('ordinary reliable window byte counts disagree')
            poses=[counts[k] for k in ('pose-absolute','pose-suffix')]
            pose_bytes=sum(x['bytes'] for x in poses)
            frames=sum(x['frames'] for x in poses)
            if not frames or bool(counts['pose-suffix']['frames'])!=compact:
                raise ValueError('missing witnessed ordinary pose format')
            r.update(counts=counts,bytes=size,bytes_per_s=round(size/duration,2),pose_bytes=pose_bytes,
                     pose_bytes_per_frame=round(pose_bytes/frames,3),poses=frames)
        results.append(r)
    if (Counter(r['reader'] for r in results)!=Counter([*READERS,'a']) or
            len({r['source'] for r in results})!=len(results) or
            {r['reader'] for r in results if 'counts' in r}!=set(READERS)):
        raise ValueError('expected seven original readers and one fresh shooter socket')
    return duration,results


def percentile(values):
    return [round(sorted(row[i] for row in values)[math.ceil(.95*len(values))-1],3) for i in (0,1)]


def audit(cell, running_report=None):
    raw=(cell/'probe.log').read_bytes()
    trial=json.loads(raw.splitlines()[-1])
    qualifying=(cell/'score-stream.json').exists()
    suffix='' if qualifying else '-unconfirmed'
    def result(name):
        return json.loads((cell/(name+suffix+'.json')).read_bytes())
    streams,publication,browser=(result(name) for name in ('score-stream','score-publication','score-browser'))
    receipt = running_report if running_report is not None else json.loads((cell.parent/'receipt.json').read_bytes())
    if ((running_report is None and not receipt['complete']) or receipt['score_reader_format']!=trial['codecWindow']['mode'] or
        len(trial['rounds'])!=96 or sum(r['decision']==1 for r in trial['rounds'])!=48 or
        len(streams['rows'])!=435 or len(browser['rows'])!=435 or
        hashlib.sha256(raw).hexdigest()!=streams['inputs_sha256']['probe.log'] or
        hashlib.sha256((cell/('score-stream'+suffix+'.json')).read_bytes()).hexdigest()!=browser['stream_sha256'] or
        streams['historical_control']!=('qualified' if qualifying else 'unconfirmed')):
        raise ValueError('inputs differ or campaign did not complete')
    for source in ('server.log','target-server.log','netlog.json'):
        if QUIC['digest'](cell/source)!=streams['inputs_sha256'][source]:
            raise ValueError('different original source from stream receipt: '+source)
    measured = {s['commit']['revision']:s for s in SCORE['audit'](cell)['rows']}

    duration,sockets=population(trial,netlog_prefixes(cell/'netlog.json'))
    commits={r['revision']:r for r in publication['rows'] if r['field']=='target'}
    actions={r['revision']:r for r in trial['rounds']}
    rows=[]
    for r in streams['rows']:
        if r['field']!='target': continue
        p,rev=r['reader'],r['revision']
        obs=(trial['cut']['cutScoreObservations'] if r['recovered'] else actions[rev]['scoreObservations'])[p]['target']
        frame=obs['reliableFrame']
        if (frame['start'],frame['end'])!=(r['writer']['start'],r['writer']['end']):
            raise ValueError('joined a different application frame')
        c=commits[rev]
        score=measured[rev]
        if score['commit']!=c['commit'] or score['post_save_to_sdk_ms']['target'][p]!=c['commit_to_sdk_ms'][p]:
            raise ValueError('derived commit-to-World timing differs from journal and browser stamps')
        at=score['commit']['committed_us']/1000
        gap=r['netlog']['contiguous_ms']-r['netlog']['complete_ms']
        raf=obs.get('firstRafUnixMs')
        rows.append(dict(revision=rev,reader=p,session=r['connection']['session'],recovered=r['recovered'],
            quiet=r['all_connections_quiet'],world_ms=c['commit_to_sdk_ms'][p],prefix_gap_ms=[max(0,gap-1),gap+1],
            gap_observed=gap>0,raf_ms=None if raf is None else [round(raf-at-3,3),round(raf-at+3,3)]))
    summary={}
    for p in ('a','b','o'):
        groups={'ordinary':[r for r in rows if r['reader']==p and not r['recovered']]}
        if qualifying:
            groups['quiet']=[r for r in groups['ordinary'] if r['quiet']]
        summary[p]={}
        for k,v in groups.items():
            if not v: continue
            raf=[r['raf_ms'] for r in v if r['raf_ms'] is not None]
            summary[p][k]=dict(n=len(v),raf_count=len(raf),gaps=sum(r['gap_observed'] for r in v),
                 world_p95_ms=percentile([r['world_ms'] for r in v]),raf_p95_ms=percentile(raf) if raf else None,
                 prefix_gap_p95_ms=percentile([r['prefix_gap_ms'] for r in v]))
    return dict(format=trial['codecWindow']['mode'],historical_control=streams['historical_control'],
                duration_s=duration,source_hashes=streams['inputs_sha256'],server_sha256=receipt['server_sha256'],
                sdk_session_sha256=receipt['sdk_session_sha256'],sdk_suffix_sha256=receipt['sdk_suffix_sha256'],
                sockets=sockets,summary=summary,points=rows)


def compare(root):
    cells,configuration={},None
    previous_end=0
    for name in ('off-1','mixed-1','mixed-2','off-2'):
        directory=root/name
        cell=directory/'webtransport'
        receipt=json.loads((directory/'receipt.json').read_bytes())
        settings={k:receipt[k] for k in ('server_sha256','sdk_session_sha256','sdk_framing_sha256','sdk_suffix_sha256',
                  'probe_sha256','score_rounds','score_background_players','profile','chromium')}
        settings['manifest']=receipt['inputs']['manifest']
        if configuration is None:
            configuration=settings
        if settings!=configuration or receipt['score_reader_format']!=name.split('-')[0]:
            raise ValueError('campaigns differ in generation, workload, profile or counterbalanced format')
        out=audit(cell)
        suffix='' if out['historical_control']=='qualified' else '-unconfirmed'
        if out!=json.loads((cell/('score-codec'+suffix+'.json')).read_bytes()):
            raise ValueError('saved codec metrics disagree with the trial and byte spans')
        trial=json.loads((cell/'probe.log').read_bytes().splitlines()[-1])
        window=trial['codecWindow']
        if window['before']['unixMs']<=previous_end:
            raise ValueError('ordinary measurement windows overlap or are out of order')
        previous_end=window['after']['unixMs']
        original=[s for s in out['sockets'] if 'counts' in s]
        population={p:{k:v for k,v in s.items() if k in ('format','bytes','bytes_per_s','pose_bytes','poses',
                        'pose_bytes_per_frame','counts')} for p in READERS for s in original if s['reader']==p}
        cells[name]=dict(historical_control=out['historical_control'],duration_s=out['duration_s'],
            receipt_sha256=QUIC['digest'](directory/'receipt.json'),codec_sha256=QUIC['digest'](cell/('score-codec'+suffix+'.json')),
            population=population,points=out['summary'])
    return dict(configuration=configuration,cells=cells)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('path',type=Path)
    parser.add_argument('--compare',action='store_true',help='Verify and compare four counterbalanced cell directories')
    args=parser.parse_args()
    print(json.dumps(compare(args.path) if args.compare else audit(args.path),indent=2,allow_nan=False))
