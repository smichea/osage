#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Measure received volatile and reliable bytes on each original WebTransport socket of the codec campaign."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import runpy
import tomllib

HERE = Path(__file__).resolve().parent
QUIC = runpy.run_path(str(HERE/'check-tag-quic.py'))
GUARD_MS = QUIC['GUARD_MS']
CELLS = ('off-1','mixed-1','mixed-2','off-2')
NAMES = ('a','b','o','load-0','load-1','load-2','load-3')
# This sporting build sends only split_state(ServerMessage::State) through wtransport.
AUDITED_SERVER = 'b94e45ea3bc0a92f9caf064095d114f4c75f4629725c0c596b8d9050a4eed0e2'
LOCK = {
    'wtransport': ('0.7.2','b4273ce3157a3262a68665f8d3f20a0ac0c5b8a69ffd67f05ae986832ebec036'),
    'wtransport-proto': ('0.7.2','aad9059572c7dbd6901ccef37f3b7321678cd708dcf58a64b1921dbeab7bfede'),
}
METRICS = ('datagrams','datagram_payload','game_stream_frames','game_stream_payload','game_stream_new','game_stream_repeated')


def window_bins(at, start, end, guard):
    """Bounds for two wall-clock mappings and a half-open receipt interval."""
    if start+guard < at < end-guard:
        return (0,1)
    if start-guard <= at <= end+guard:
        return (1,)
    return ()


def summarize(events, start, end, header):
    counts=[Counter(),Counter()]
    for time, metrics in events:
        for i in window_bins(time,start,end,GUARD_MS):
            counts[i].update(metrics)
    out={k:[c[k] for c in counts] for k in METRICS}
    # Subtract per observation inside each boundary, retaining the covariance of bytes and counts.
    if header is not None:
        out['volatile_protobuf']=[c['datagram_payload']-header*c['datagrams'] for c in counts]
    return out


def trace_sources(doc):
    kinds=doc['constants']['logEventTypes']
    tick_offset=int(doc['constants']['timeTickOffset'])
    ready_type=kinds['QUIC_SESSION_WEBTRANSPORT_SESSION_READY']
    ready={}
    for e in doc['events']:
        if e['type']==ready_type:
            source=e['source']['id']
            if source in ready:
                raise ValueError('multiple WebTransport welcomes share a source')
            ready[source]=(int(e['time'])+tick_offset,e['params']['http_datagram_version'])
    peers,streams,events=defaultdict(set),defaultdict(set),defaultdict(list)
    seen=defaultdict(list)
    for e in doc['events']:
        source=e['source']['id']
        if source not in ready:
            continue
        kind,p=e['type'],e.get('params',{})
        if kind==kinds['QUIC_SESSION_PACKET_RECEIVED']:
            peers[source].add((p['self_address'],p['peer_address']))
        elif kind==kinds['QUIC_SESSION_MESSAGE_FRAME_RECEIVED']:
            size=int(p['message_length'])
            if size<=0:
                raise ValueError('invalid empty game DATAGRAM')
            events[source].append((int(e['time'])+tick_offset,dict(datagrams=1,datagram_payload=size)))
        elif kind in (kinds['QUIC_SESSION_STREAM_FRAME_SENT'],kinds['QUIC_SESSION_STREAM_FRAME_RECEIVED'],
                      kinds['QUIC_SESSION_STREAM_FRAME_COALESCED']):
            stream=p['stream_id']
            if stream%4==0:
                streams[source].add(stream)
            if kind!=kinds['QUIC_SESSION_STREAM_FRAME_RECEIVED'] or stream!=QUIC['GAME_STREAM']:
                continue
            lo,size=p['offset'],p['length']
            if not size:
                continue
            interval=(lo,lo+size)
            repeated=QUIC['overlap'](seen[source],[interval])
            seen[source]=QUIC['merged']([*seen[source],interval])
            events[source].append((int(e['time'])+tick_offset,dict(game_stream_frames=1,
                game_stream_payload=size,game_stream_new=size-repeated,game_stream_repeated=repeated)))
    return ready,peers,streams,events


def locked_stack():
    packages=tomllib.loads((HERE.parents[1]/'Cargo.lock').read_text())['package']
    return {p['name']:(p['version'],p['checksum']) for p in packages if p['name'] in LOCK}


def rates(bounds, duration):
    return [round(x/duration,2) for x in bounds]


def cell_report(cell, expected, stack):
    receipt_path=cell.parent/'receipt.json'
    receipt=json.loads(receipt_path.read_bytes())
    suffix='' if expected['historical_control']=='qualified' else '-unconfirmed'
    codec_path=cell/('score-codec'+suffix+'.json')
    if QUIC['digest'](receipt_path)!=expected['receipt_sha256'] or QUIC['digest'](codec_path)!=expected['codec_sha256']:
        raise ValueError('different experiment or codec receipt from the original comparison')
    codec=json.loads(codec_path.read_bytes())
    raw=(cell/'probe.log').read_bytes()
    netlog=(cell/'netlog.json').read_bytes()
    for name,data in [('probe.log',raw),('netlog.json',netlog)]:
        if hashlib.sha256(data).hexdigest()!=codec['source_hashes'][name]:
            raise ValueError(f'{name} differs from the original SDK/stream evidence')
    trial=json.loads(raw.splitlines()[-1]); window=trial['codecWindow']
    before,after=window['before'],window['after']
    start,end=before['unixMs'],after['unixMs']
    duration=(end-start)/1000
    if not duration==codec['duration_s'] or end-start<=2*GUARD_MS:
        raise ValueError('invalid ordinary measurement interval')
    ready,peers,stream_ids,events=trace_sources(json.loads(netlog))
    eligible=receipt['server_sha256']==AUDITED_SERVER and stack==LOCK
    out={}
    for reader in NAMES:
        session=before['readers'][reader]['session']
        if session!=after['readers'][reader]['session']:
            raise ValueError('socket reconnects inside the ordinary window')
        found=[a for a in trial['admissions'] if a['name']==reader and a.get('sessionId')==session and a['endMs']<start]
        if len(found)!=1:
            raise ValueError('original reader admission is ambiguous')
        a=found[0]; region=a['region']
        endpoint=trial['regionalEndpoints'][region]
        sources=[s for s,(at,_) in ready.items() if a['startMs']-GUARD_MS<=at<=a['endMs']+GUARD_MS
                 and len(peers[s])==1 and next(iter(peers[s]))[1]==endpoint]
        prior=next(s for s in codec['sockets'] if s['reader']==reader and 'counts' in s)
        if sources!=[prior['source']] or prior['session']!=session:
            raise ValueError('DATAGRAM reader differs from the original reliable-stream attribution')
        source=sources[0]
        # The only client bidirectional HTTP streams are the extended CONNECT (0) and game (4).
        # wtransport-proto encodes QStreamId=0 as one byte followed directly by the protobuf payload.
        header=1 if eligible and ready[source][1]=='Rfc' and stream_ids[source]=={0,4} else None
        observed=events[source]
        if not observed or observed[0][0]>=start-GUARD_MS or observed[-1][0]<=end+GUARD_MS:
            raise ValueError('NetLog does not bracket the whole ordinary measurement window')
        metrics=summarize(observed,start,end,header)
        reliable=after['readers'][reader]['end']-before['readers'][reader]['end']
        if (metrics['datagrams'][0]==0 or metrics['game_stream_new'][0]==0 or
                reliable!=prior['bytes'] or reliable!=expected['population'][reader]['bytes']):
            raise ValueError('missing frame evidence or wrong SDK window')
        for index in (0,1):
            if metrics['game_stream_payload'][index]!=metrics['game_stream_new'][index]+metrics['game_stream_repeated'][index]:
                raise ValueError('inconsistent observed STREAM intervals')
        out[reader]=dict(source=source,session=session,region=region,udp=next(iter(peers[source])),
            pose_format=prior['format'],http3_context_bytes=header,http_datagram_version=ready[source][1],
            client_bidi_streams=sorted(stream_ids[source]),sdk_reliable_framed_bytes=reliable,
            sdk_reliable_Bps=round(reliable/duration,2),received=metrics,
            received_Bps={k:rates(v,duration) for k,v in metrics.items() if k not in ('datagrams','game_stream_frames')})
    if len({v['source'] for v in out.values()})!=7:
        raise ValueError('multiple readers attributed to the same source')
    common=set.intersection(*(set(v['received']) for v in out.values()))
    totals={k:[sum(v['received'][k][i] for v in out.values()) for i in (0,1)] for k in sorted(common)}
    return dict(historical_control=codec['historical_control'],source_sha256=codec['source_hashes'],
        window_unix_ms=[start,end],duration_s=duration,readers=out,total_received=totals,
        total_received_Bps={k:rates(v,duration) for k,v in totals.items() if k not in ('datagrams','game_stream_frames')},
        total_sdk_reliable_Bps=round(sum(v['sdk_reliable_framed_bytes'] for v in out.values())/duration,2))


def audit(root):
    comparison=root/'comparison.json'
    prior=json.loads(comparison.read_bytes()); stack=locked_stack()
    if list(prior['cells'])!=list(CELLS):
        raise ValueError('expected the original four counterbalanced cells')
    return dict(comparison_sha256=QUIC['digest'](comparison),guard_ms=GUARD_MS,
                datagram_sender_stack={k:dict(version=v[0],checksum=v[1]) for k,v in stack.items()},
                cells={name:cell_report(root/name/'webtransport',prior['cells'][name],stack) for name in CELLS})


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root',type=Path)
    print(json.dumps(audit(parser.parse_args().root),indent=2,allow_nan=False))
