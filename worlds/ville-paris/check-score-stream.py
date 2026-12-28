#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Bind score frames leaving the reliable FIFO to Quinn STREAM construction and Chromium reception."""
import argparse
from bisect import bisect_left
from collections import defaultdict
import json
from pathlib import Path
import re
import runpy

HERE = Path(__file__).resolve().parent
PUBLIC = runpy.run_path(str(HERE/'check-tag-publication.py'))
DELIVERY = runpy.run_path(str(HERE/'check-score-delivery.py'))
QUIC = DELIVERY['quic']
GUARD = QUIC['GUARD_MS']
only = DELIVERY['only']


class StreamRanges:
    """Observed STREAM byte intervals and earliest time each contiguous prefix became available."""
    def __init__(self, events):
        self.frames = []
        self.prefixes = []
        self.prefix_times = []
        received = []
        for at, ranges in events:
            for a,b in ranges:
                if b <= a:
                    continue
                self.frames.append((a,b,at))
                received = QUIC['merged']([*received,(a,b)])
                if received[0][0] == 0 and (not self.prefixes or received[0][1] > self.prefixes[-1]):
                    self.prefixes.append(received[0][1])
                    self.prefix_times.append(at)
        # A delayed or repeated range can predate a higher byte offset.
        self.frames.sort()
        self.starts = [a for a,_,_ in self.frames]
        self.longest = max((b-a for a,b,_ in self.frames), default=0)

    def cover(self, start, end):
        if not 0 <= start < end:
            raise ValueError(f'invalid application frame [{start},{end})')
        lo = bisect_left(self.starts, start-self.longest+1)
        hi = bisect_left(self.starts, end)
        matches = sorted((t,a,b) for a,b,t in self.frames[lo:hi] if b>start)
        spans, frames, complete, repeats = [], [], None, 0
        for t,a,b in matches:
            clipped = (max(a,start),min(b,end))
            repeated = QUIC['overlap'](spans,[clipped])
            spans = QUIC['merged']([*spans,clipped])
            frames.append(dict(at_ms=t,start=a,end=b,matching=list(clipped),repeated_bytes=repeated,
                               straddles_start=a<start,straddles_end=b>end))
            repeats += repeated
            if complete is None and spans==[(start,end)]:
                complete = t
        index = bisect_left(self.prefixes,end)
        if complete is None or index==len(self.prefixes):
            raise ValueError(f'incomplete STREAM evidence for [{start},{end}), intervals={spans}')
        return dict(first_ms=matches[0][0],complete_ms=complete,contiguous_ms=self.prefix_times[index],
                    repeated_bytes=repeats,frames=frames)


def match_arrivals(sent, arrived, guard):
    """A receiver STREAM need not have the same boundaries as a Quinn STREAM.
    Preserve every compatible source interval; packet copies cannot be identified by offset alone.
    """
    for arrival in arrived['frames']:
        a,b = arrival['matching']
        candidates = []
        for event in sent['frames']:
            x,y = event['matching']
            left,right = max(x,a),min(y,b)
            if left<right and event['at_ms']<=arrival['at_ms']+guard:
                candidates.append(dict(at_ms=event['at_ms'],matching=[left,right]))
        ranges = [e['matching'] for e in candidates]
        if QUIC['merged'](ranges)!=[(a,b)]:
            raise ValueError('received bytes without a causally compatible Quinn emission')
        arrival['quinn_candidates'] = candidates
        arrival['ambiguous_copy'] = sum(y-x for x,y in ranges)>b-a


def writer_records(text):
    records = defaultdict(list)
    for line in text.splitlines():
        if ' osage_stream_write: ' not in line:
            continue
        f = {k:v.strip('"') for k,v in re.findall(r'(\w+)=("[^"]*"|\S+)',line.split(' osage_stream_write: ')[1])}
        for k in ('session','entity','stream','start','end','dequeued_us','before_us','after_us'):
            f[k] = int(f[k])
        if (not f['dequeued_us']<=f['before_us']<=f['after_us'] or f['end']<=f['start']
                or not re.fullmatch('[0-9a-f]{64}',f['frame_digest'])):
            raise ValueError(f'invalid writer stamp: {f}')
        records[f['session']].append(f)
    return records


def writers(text):
    records = writer_records(text)
    for items in records.values():
        if (items[0]['kind']!='welcome' or items[0]['start']!=0
                or len({(r['stream'],r['peer']) for r in items})!=1
                or any(a['end']>b['start'] or a['after_us']>b['dequeued_us']
                       for a,b in zip(items,items[1:]))):
            raise ValueError('writer stream did not begin at Welcome or reliable writes changed order')
    return records


def sessions(cell,trial,doc,delivery):
    ready = doc['constants']['logEventTypes']['QUIC_SESSION_WEBTRANSPORT_SESSION_READY']
    tick_offset = int(doc['constants']['timeTickOffset'])
    ready = [(e['source']['id'],tick_offset+int(e['time'])) for e in doc['events'] if e['type']==ready]
    result = {}
    for side,log in [('A','server.log'),('B','target-server.log')]:
        text = (cell/log).read_text()
        writes = writers(text)
        joins,_,by_handle = QUIC['parse_server_log'](text, True)
        admissions = [a for a in trial['admissions'] if a['region']==side and a.get('sessionId')]
        for a in admissions:
            p = a['name']
            if p not in ('a','b','o'):
                continue
            session = int(a['sessionId'])
            items = writes[session]
            if not items:
                raise ValueError(f'no writer for {side}/{session}')
            welcome = items[0]
            stream = welcome['stream']
            browser_welcome = a['welcomeFrame']
            if (browser_welcome['start'],browser_welcome['end']) != (0,welcome['end']):
                raise ValueError('SDK Welcome length disagrees with the first server frame')
            lo,hi = a['startMs']-GUARD, a['endMs']+GUARD
            name = only((n for t,s,n in joins if s==session and lo<=t<=hi),'SDK admission')
            DELIVERY['verify_identity'](p,a,name,a.get('actor'))
            source = only((s for s,t in ready if lo<=t<=hi),'Chromium admission')
            decoded = QUIC['decode_client_session'](doc,source,trial['regionalEndpoints'][side])
            if stream!=QUIC['GAME_STREAM'] or decoded['endpoint'][0]!=welcome['peer']:
                raise ValueError('writer and browser have different UDP tuples or reliable stream IDs')
            handle = only((h for h,streams in by_handle.items()
                           if any(lo<=t<=hi and any(x==0 and y>0 for x,y in ranges)
                                  for t,ranges,_ in streams.get(stream,[]))), 'Quinn Welcome')
            # Quinn can reuse a handle once an old connection is retired. Bound it by
            # the first new Welcome on that handle from the next SDK admission.
            next_open = [t for t,rs,_ in by_handle[handle][stream] if t>hi
                         and any(x==0 and y>0 for x,y in rs)
                         and any(b['startMs']-GUARD<=t<=b['endMs']+GUARD for b in admissions if b['startMs']>hi)]
            end = min(next_open, default=float('inf'))
            sent = StreamRanges([(t,rs) for t,rs,_ in by_handle[handle][stream] if lo<=t<end])
            received = StreamRanges(decoded['received'])
            old = delivery['connections'][p]
            if session==old['session'] and (old['quinn_handle']!=handle or old['source']!=source):
                raise ValueError('independent quiet-window audit selected a different original peer')
            sent.cover(0,welcome['end'])
            received.cover(0,welcome['end'])
            result[side,session] = (items,sent,received,
                dict(region=side,session=session,quinn_handle=handle,source=source,udp=decoded['endpoint'],
                     stream=stream,welcome_end=welcome['end'],welcome_hash=welcome['frame_digest']))
    return result


def delta(begin, end, error=0):
    # Signed observed time difference with an explicit clock/quantization envelope.
    return [round(end-begin-error,3),round(end-begin+error,3)]


def audit(cell, unconfirmed=False):
    trial = json.loads((cell/'probe.log').read_bytes().splitlines()[-1])
    if trial['transport']!='webtransport' or trial['cut']['heldMs']<2000 or trial['cut']['replySeenBeforeDisconnect']:
        raise ValueError('expected regional WebTransport with a real two-second lost-reply retry')
    doc = json.loads((cell/'netlog.json').read_bytes())
    if unconfirmed:
        publication = PUBLIC['verified'](cell,'score-publication-unconfirmed.json',
                                        lambda path: PUBLIC['audit'](path,True))
        # Publication reproduces the precise failed positive control from the underlying trace.
        # Independently establish all original sockets without using its quiet-window classification.
        ordinary = [r for r in publication['rows'] if not r['recovered']]
        begin = ordinary[0]['commit']['committed_us']/1000-GUARD
        end = max(v['sdk_read_us'][1]/1000 for r in ordinary for v in r['readers'].values())+GUARD
        delivery = dict(connections=DELIVERY['connections'](cell,doc,trial,begin,end),
                        input_sha256={f:QUIC['digest'](cell/f) for f in
                                      ('probe.log','server.log','target-server.log','netlog.json')})
        transport = {'summary':None}
    else:
        publication = PUBLIC['verified'](cell,'score-publication.json',PUBLIC['audit'])
        transport = PUBLIC['verified'](cell,'transport.json',QUIC['audit'])
        delivery = json.loads((cell/'score-delivery.json').read_bytes())  # verified inside publication audit
    streams = sessions(cell,trial,doc,delivery)
    observations = {r['revision']:r['scoreObservations'] for r in trial['rounds']}
    rows = []
    for row in publication['rows']:
        rev, field = row['revision'],row['field']
        stamps = trial['cut']['cutScoreObservations'] if row['recovered'] else observations[rev]
        for p,socket in row['readers'].items():
            stamp = stamps[p][field]
            accepted = socket['publication']
            items,sent,received,identity = streams[accepted['region'],int(accepted['session'])]
            ref = stamp['reliableFrame']
            w = only((w for w in items if w['entity']==int(accepted['entity']) and w['digest']==accepted['digest']
                      and w['kind']==accepted['kind'] and (w['start'],w['end'])==(ref['start'],ref['end'])),
                     f'writer of {field} revision {rev} for {p}')
            if w['accepted']!='true' or w['dequeued_us']<accepted['before_us']:
                raise ValueError('score writer precedes enqueue or failed')
            emitted = sent.cover(w['start'],w['end'])
            arrived = received.cover(w['start'],w['end'])
            match_arrivals(emitted,arrived,GUARD)
            # NetLog's integer-millisecond monotonic clock is mapped by Chromium to Unix ms;
            # the same 3 ms guard used by the independent QUIC auditor covers the JS mapping.
            if (emitted['first_ms']+0.002 < w['before_us']/1000 or
                    arrived['complete_ms']+GUARD < emitted['complete_ms'] or
                    ref['readUnixMs']+GUARD < arrived['contiguous_ms']):
                raise ValueError(f'causally impossible writer/STREAM/SDK stages for {rev}/{field}/{p}')
            stages = dict(fifo_to_dequeue=[round(max(0,w['dequeued_us']-accepted[x])/1000,3)
                                           for x in ('after_us','before_us')],
                          prepare_write=delta(w['dequeued_us']/1000,w['before_us']/1000),
                          write_call=delta(w['before_us']/1000,w['after_us']/1000),
                          write_return_to_first_stream=delta(w['after_us']/1000,emitted['first_ms']),
                          stream_complete_to_arrival=delta(emitted['complete_ms'],arrived['complete_ms'],GUARD),
                          arrival_to_contiguous=delta(arrived['complete_ms'],arrived['contiguous_ms'],1),
                          contiguous_to_sdk_read=delta(arrived['contiguous_ms'],ref['readUnixMs'],GUARD))
            rows.append(dict(revision=rev,field=field,reader=p,recovered=row['recovered'],
                all_connections_quiet=row['all_connections_quiet'],exclusions=(row['quic_exclusions'] or {}).get(p),
                connection=identity,publication=accepted,writer=w,quinn=emitted,netlog=arrived,stages_ms=stages))
    summary = {}
    for field in ('target','action'):
        summary[field]={}
        groups = ('regular','recovery') if unconfirmed else ('regular','all_connections_quiet','with_repetitions','recovery')
        for group in groups:
            sample=[r for r in rows if r['field']==field and
                    (r['recovered'] if group=='recovery' else not r['recovered'] and
                    (group=='regular' or (r['all_connections_quiet'] if group=='all_connections_quiet' else bool(r['exclusions']))))]
            groups={}
            for p in PUBLIC['PEERS']:
                selected=[r for r in sample if r['reader']==p]
                groups[p]=dict(n=len(selected),stages={k:PUBLIC['DIST']([r['stages_ms'][k] for r in selected])
                    for k in (selected[0]['stages_ms'] if selected else [])})
            summary[field][group]=groups
    return dict(historical_control='unconfirmed' if unconfirmed else 'qualified',
                unconfirmed_quic_control=publication.get('unconfirmed_quic_control'),
                guard_ms=GUARD,inputs_sha256=delivery['input_sha256'],positive_control=transport['summary'],
                summary=summary,rows=rows)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cell',type=Path)
    parser.add_argument('--unconfirmed-quic',action='store_true')
    args=parser.parse_args()
    print(json.dumps(audit(args.cell,args.unconfirmed_quic),indent=2,allow_nan=False))
