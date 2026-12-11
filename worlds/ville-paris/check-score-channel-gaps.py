#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Identify whose earlier scores supplied the final missing bytes on each independent reader."""
import argparse
from bisect import bisect_right
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import runpy

HERE = Path(__file__).resolve().parent
CHANNEL = runpy.run_path(str(HERE/'check-score-channel.py'))
GAPS = runpy.run_path(str(HERE/'check-score-gaps.py'))
digest = CHANNEL['QUIC']['digest']


def player(data):
    """All four Paris TagPlayer fields are uint64. Validate the bytes used to name a revision."""
    result = dict.fromkeys(('epoch','times_tagged','last_tag_revision','last_action_revision'), 0)
    names = {8:'epoch',16:'times_tagged',24:'last_tag_revision',32:'last_action_revision'}
    pos = 0
    seen = set()
    while pos < len(data):
        tag = data[pos]
        pos += 1
        if tag in seen or tag not in names:
            raise ValueError('unexpected Paris TagPlayer field')
        seen.add(tag)
        for shift in range(0,64,7):
            if pos >= len(data):
                raise ValueError('incomplete score revision')
            b = data[pos]
            pos += 1
            if shift == 63 and b > 1:
                raise ValueError('oversized score revision')
            result[names[tag]] |= (b & 127) << shift
            if b < 128:
                break
        else:
            raise ValueError('oversized score revision')
    return result


def split_pieces(gaps, header, ends):
    """Keep exact half-open QUIC intervals; index the remaining application bytes after the header."""
    for lo,hi in gaps:
        if lo < header:
            yield lo,min(hi,header),None
            lo = min(hi,header)
        while lo < hi:
            index = bisect_right(ends,lo-header)
            if index == len(ends):
                raise ValueError('missing bytes extend past the final recorded writer')
            end = min(hi,header+ends[index])
            yield lo,end,index
            lo = end


def quinn_timeline(cell, admission, sock, until):
    """Bind the region's Quinn handle by this socket's Welcome, then stop at the last ordinary SDK read."""
    region = admission['region']
    file = 'server.log' if region=='A' else 'target-server.log'
    _,_,handles = CHANNEL['QUIC']['parse_server_log']((cell/file).read_text(),True)
    welcome = CHANNEL['STREAM']['only']((w for w in sock['writes'].values() if w['kind']=='welcome'), 'Welcome')
    candidates = [h for h,streams in handles.items() if any(
        welcome['before_us']/1000-0.002 <= t <= admission['endMs']+3 and any(a==0 and b>0 for a,b in spans)
        for t,spans,_ in streams.get(4,()))]
    handle=CHANNEL['STREAM']['only'](candidates,'Quinn handle')
    sid=sock['streams']['independent']
    data=[(t,spans) for t,spans,_ in handles[handle][sid] if admission['startMs']-3 <= t <= until+3]
    if not any((0,3) in spans for _,spans in data):
        raise ValueError('Quinn did not frame the three-byte preamble')
    return handle,CHANNEL['STREAM']['StreamRanges'](data)


def distribution(values):
    ordered=sorted(values)
    return dict(min=ordered[0],p50=ordered[math.ceil(len(ordered)*.5)-1],
                p95=ordered[math.ceil(len(ordered)*.95)-1],max=ordered[-1])


def writer_pair(shot, reader, sock, stamps, sent, wire):
    bounds={}
    for field in ('action','target'):
        stamp=shot['scoreObservations'][reader][field]
        frame=stamp['channelFrame']
        start,end=frame['start'],frame['end']
        w=sock['writes']['independent',start,end]
        tag=stamps[reader,stamp['session'],start,end]
        if (w['frame_digest'], w['digest'], w['entity']) != (tag['frame_sha256'],tag['component_sha256'],tag['entity']):
            raise ValueError('ordered pair differs from its observed component bytes')
        emitted,arrived=sent.cover(3+start,3+end),wire.cover(3+start,3+end)
        CHANNEL['STREAM']['match_arrivals'](emitted,arrived,3)
        if 'call_start' in w:
            call = {k:int(w[k]) for k in ('call_start','call_end','gather_start_us','gather_end_us')}
            if not (call['call_start'] <= start < end <= call['call_end'] and
                    call['gather_start_us'] <= call['gather_end_us'] <= w['before_us']):
                raise ValueError('invalid writer call scope or collection interval')
            call['lookup']=w['lookup']
        else:
            call={}
        bounds[field]=dict(**call,start=start,end=end,dequeued_us=w['dequeued_us'],before_us=w['before_us'],after_us=w['after_us'],
                           quinn_first_ms=emitted['first_ms'],quinn_complete_ms=emitted['complete_ms'],
                           netlog_first_ms=arrived['first_ms'],netlog_complete_ms=arrived['complete_ms'],
                           netlog_contiguous_ms=arrived['contiguous_ms'],sdk_read_ms=frame['readUnixMs'])
    first,second=sorted(bounds,key=lambda f:bounds[f]['start'])
    a,b=bounds[first],bounds[second]
    same_call=('call_start' in a and a['call_start']==b.get('call_start'))
    if same_call:
        if (a['call_start']!=a['start'] or a['end']!=b['start'] or b['end']!=a['call_end'] or
                any(a[k]!=b[k] for k in ('call_end','before_us','after_us','lookup','gather_start_us','gather_end_us'))):
            raise ValueError('co-written records disagree about their shared call')
    elif a['end']>b['start'] or a['after_us']>b['before_us']:
        raise ValueError('overlapping pair on the single independent writer')
    return dict(revision=shot['revision'],first=first,second=second,same_write=same_call,intervening_bytes=b['start']-a['end'],
                second_dequeue_minus_first_begin_us=b['dequeued_us']-a['before_us'],
                second_begin_minus_first_end_us=0 if same_call else b['before_us']-a['after_us'],frames=bounds)


def audit(cell):
    receipt_path = cell/'score-channel.json'
    receipt = json.loads(receipt_path.read_bytes())
    for filename,wanted in receipt['inputs_sha256'].items():
        if digest(cell/filename) != wanted:
            raise ValueError(f'changed score-channel evidence: {filename}')
    trial = json.loads((cell/'probe.log').read_bytes().splitlines()[-1])
    admitted = [a for a in trial['admissions'] if 'sessionId' in a]
    if trial['channelWindow']['mode'] != 'independent' or trial['transport'] != 'webtransport':
        raise ValueError('independent WebTransport run required')
    sockets = CHANNEL['wire_connections'](cell,trial,admitted)
    ordinary = trial['rounds']
    stamps = {}
    for shot in ordinary:
        for name, readings in shot['scoreObservations'].items():
            for field,stamp in readings.items():
                if 'channelFrame' not in stamp or stamp['channelFrame']['lane'] != 'independent':
                    continue
                frame = stamp['channelFrame']
                entity = trial['subjects']['a' if field == 'action' else 'b']
                state = player(stamp['scoreBytes'])
                if stamp['entity'] != entity or state['last_action_revision' if field=='action' else 'last_tag_revision'] != shot['revision']:
                    raise ValueError('entity or field does not carry the claimed shot revision')
                key = (name,stamp['session'],frame['start'],frame['end'])
                if key in stamps:
                    raise ValueError('duplicate SDK frame attribution')
                stamps[key] = dict(entity=int(entity),field=field,revision=shot['revision'],player=state,
                                   component_sha256=hashlib.sha256(bytes(stamp['scoreBytes'])).hexdigest(),
                                   frame_sha256=hashlib.sha256(CHANNEL['framed'](frame['wirePayload'])).hexdigest())

    report = {}
    for name in ('a','b'):
        admission = next(a for a in admitted if a['name']==name)
        region,session = admission['region'],admission['sessionId']
        sock = sockets[region,int(session)]
        wire = sock['ranges']['independent']
        # On each negotiated connection the receiver sees the complete uni preamble by itself.
        if not any((a,b)==(0,3) for a,b,_ in wire.frames):
            raise ValueError('missing three-byte QUIC header interval')
        writes = sorted((w for (lane,_,_),w in sock['writes'].items() if lane=='independent'),key=lambda w:w['start'])
        ends = []
        for w in writes:
            if w['start'] != (ends[-1] if ends else 0) or w['accepted']!='true':
                raise ValueError('independent score writers are not contiguous')
            ends.append(w['end'])
        scores = [r for r in receipt['rows'] if r['reader']==name and r['field']=='target' and not r['recovered']]
        if len(scores) != sum(s['decision']==1 for s in ordinary):
            raise ValueError('missing ordinary target observations')
        last_read=max(stamp['afterReadMs'] for shot in ordinary for stamp in shot['scoreObservations'][name].values())
        handle,sent=quinn_timeline(cell,admission,sock,last_read)
        pairs=[writer_pair(shot,name,sock,stamps,sent,wire) for shot in ordinary if shot['decision']==1]
        delays = []
        for score in scores:
            if (score['source'],score['stream'],score['lane']) != (sock['source'],sock['streams']['independent'],'independent'):
                raise ValueError('score used a different connection')
            coverage = wire.cover(3+score['start'],3+score['end'])
            complete,contig = coverage['complete_ms'],coverage['contiguous_ms']
            if contig-complete != score['prefix_wait_ms']:
                raise ValueError('NetLog disagrees with reported prefix delay')
            if contig > complete:
                delays.append((contig,score))
        samples = GAPS['received_at']([(t,[(a,b)]) for a,b,t in wire.frames],(t for t,_ in delays))
        identified = []
        counts = Counter()
        for t,score in delays:
            ranges = GAPS['missing'](samples[t,False],3+score['start'])
            if not ranges or GAPS['missing'](samples[t,True],3+score['end']):
                raise ValueError('score did not become contiguous in the claimed millisecond')
            pieces = []
            for start,end,i in split_pieces(ranges,3,ends):
                if i is None:
                    pieces.append(dict(quic=[start,end],kind='header'))
                    counts['header_bytes']+=end-start
                    continue
                w=writes[i]
                stamp=stamps[name,session,w['start'],w['end']]
                if stamp['entity']!=w['entity'] or stamp['component_sha256']!=w['digest'] or stamp['frame_sha256']!=w['frame_digest']:
                    raise ValueError('a missing upstream record differs from the SDK revision')
                counts[stamp['field']+'_bytes']+=end-start
                counts['same_revision_bytes' if stamp['revision']==score['revision'] else 'other_revision_bytes']+=end-start
                entire = (start-3,end-3)==(w['start'],w['end'])
                pieces.append(dict(quic=[start,end],application=[start-3,end-3],writer=[w['start'],w['end']],
                                   entire_frame=entire,**stamp))
            identified.append(dict(target_revision=score['revision'],delay_ms=score['prefix_wait_ms'],pieces=pieces))
        report[name]=dict(region=region,session=session,netlog_source=sock['source'],stream=sock['streams']['independent'],
                          quinn_handle=handle,targets=len(scores),delayed=len(identified),counts=dict(counts),rows=identified,
                          paired_order=dict(first=dict(Counter(p['first'] for p in pairs)),
                              immediately_adjacent=sum(p['intervening_bytes']==0 for p in pairs),
                              second_dequeued_strictly_before_first_write=sum(p['second_dequeue_minus_first_begin_us']<0 for p in pairs),
                              second_dequeue_minus_first_begin_us=distribution([p['second_dequeue_minus_first_begin_us'] for p in pairs]),
                              second_begin_minus_first_end_us=distribution([p['second_begin_minus_first_end_us'] for p in pairs])),
                          pairs=pairs)
    return dict(audit_sha256=digest(Path(__file__)),receipt_sha256=digest(receipt_path),readers=report)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cell',type=Path)
    args=parser.parse_args()
    print(json.dumps(audit(args.cell),indent=2,allow_nan=False))
