#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Audit the three original QUIC score recipients from the same regional S5 trial."""
import argparse
from bisect import bisect_left, bisect_right
from collections import Counter
import json
from pathlib import Path
import runpy

HERE = Path(__file__).parent
quic = runpy.run_path(str(HERE / 'check-tag-quic.py'))
scores = runpy.run_path(str(HERE / 'check-tag-score.py'))
PEERS = scores['PEERS']
GUARD = quic['GUARD_MS']


def only(values, what):
    values = list(values)
    if len(values) != 1:
        raise ValueError(f'Cannot identify one {what}: {values}')
    return values[0]


def match_ranges(received, sent, begin, end):
    times = [t for t, _ in sent]
    matched = 0
    for t, ranges in received:
        if not begin <= t <= end:
            continue
        offsets = quic['merged'](ranges)
        size = sum(b-a for a, b in offsets)
        if not size:
            continue
        nearby = sent[bisect_left(times, t-1000):bisect_right(times, t+GUARD)]
        framed = quic['merged']([r for _, group in nearby for r in group])
        if quic['overlap'](offsets, framed) != size:
            raise ValueError('Received game stream offsets have no matching server emission')
        matched += 1
    return matched


def verify_identity(peer, entry, joined, subject):
    region = 'A' if peer == 'a' else 'B'
    name = f"guest-{entry['sessionId']}" if peer == 'o' else f'tag-wire-{peer}'
    if (entry['region'] != region or joined != name or entry.get('perWorldId') != name
            or entry.get('actor') != subject or (subject is None) != (peer == 'o')):
        raise ValueError(f'Wrong account, region or controlled entity for {peer}')


def connections(cell, doc, trial, begin, end):
    endpoints = trial['regionalEndpoints']
    logs = {r:quic['parse_server_log']((cell/file).read_text(), True)
            for r, file in [('A', 'server.log'), ('B', 'target-server.log')]}
    clock = int(doc['constants']['timeTickOffset'])
    ready_event = doc['constants']['logEventTypes']['QUIC_SESSION_WEBTRANSPORT_SESSION_READY']
    ready = [(e['source']['id'], int(e['time'])+clock) for e in doc['events'] if e['type']==ready_event]
    result = {}
    for p in PEERS:
        entry = only((e for e in trial['admissions'] if e['name']==p and e.get('sessionId') and e['endMs']<begin),
                     f'{p} successful browser admission')
        # Admission windows end at Welcome, and each new player starts only after the previous welcome.
        lo, hi = entry['startMs']-GUARD, entry['endMs']+GUARD
        region = entry['region']
        joins, leaves, by_handle = logs[region]
        session = int(entry['sessionId'])
        joined = only((name for time, sid, name in joins if sid == session and lo <= time <= hi),
                      f'{p} regional admission')
        verify_identity(p, entry, joined, trial['subjects'][p])
        stop = only((t for t, sid in leaves if sid==session and t>end), f'{p} original session departure')
        stream_id = quic['GAME_STREAM']
        handle = only((h for h, streams in by_handle.items()
                       if streams.get(stream_id) and lo<=streams[stream_id][0][0]<=hi), f'{p} Quinn handle')
        source = only((s for s, t in ready if lo<=t<=hi), f'{p} Chromium source')
        client = quic['decode_client_session'](doc, source, endpoints[region])
        streams = {s:[e for e in frames if e[0]<=stop] for s, frames in by_handle[handle].items()}
        sent = [(t, ranges) for t, ranges, _ in streams[stream_id]]
        for name, frames in [('server', sent), ('browser', client['received'])]:
            if not frames or frames[0][0]>=begin:
                raise ValueError(f'{p} {name} trace starts too late')
            if frames[-1][0]<=end:
                raise ValueError(f'{p} {name} trace ends too early')
        matches = match_ranges(client['received'], sent, begin, end)
        if matches < len(trial['rounds']):
            raise ValueError(f'Too few matched stream ranges for {p}')
        times = {
            'server_stream_repeat': [r['at_ms'] for r in quic['stream_repeats'](streams)],
            'client_stream_repeat': [r['at_ms'] for r in client['repeats']],
            'client_retry_packet': [pkt['time'] for pkt in client['packets'] if pkt['kind']!='NOT_RETRANSMISSION'],
        }
        result[p] = dict(region=region, session=session, quinn_handle=handle, source=source,
                         udp=client['endpoint'], matched_stream_ranges=matches, times=times)
    if (len({c['source'] for c in result.values()})!=3
            or len({(c['region'], c['quinn_handle']) for c in result.values()})!=3):
        raise ValueError('Multiple score readers attributed to the same original connection')
    return result


def audit(cell):
    trial = json.loads((cell/'probe.log').read_text().splitlines()[-1])
    if trial['transport']!='webtransport':
        raise ValueError('Expected a traced regional WebTransport cell')
    rows = [r for r in scores['audit'](cell)['rows'] if not r['recovered']]
    start = rows[0]['commit']['committed_us']/1000-GUARD
    stop = max(r['commit']['committed_us']/1000+v[1] for r in rows
               for obs in r['post_save_to_sdk_ms'].values() for v in obs.values())+GUARD
    doc = json.loads((cell/'netlog.json').read_bytes())
    peers = connections(cell, doc, trial, start, stop)
    out = []
    for row in rows:
        commit = row['commit']['committed_us']/1000
        for field, obs in row['post_save_to_sdk_ms'].items():
            late = [p for p in PEERS if obs[p][1] >= max(v[0] for v in obs.values())]
            excludes = {p:[cause for cause, times in peers[p]['times'].items()
                           if any(commit-GUARD <= t <= commit+obs[p][1]+GUARD for t in times)] for p in PEERS}
            out.append(dict(revision=row['commit']['revision'], field=field, latency_ms=obs,
                            possible_last=late, exclusions=excludes))
    summary = {}
    for field in ('action','target'):
        values = [v for v in out if v['field']==field]
        clean = [v for v in values if not any(v['exclusions'].values())]
        def summarize(samples):
            latest = [[max(r['latency_ms'][p][i] for p in PEERS) for i in (0,1)] for r in samples]
            result = {'n': len(samples)}
            if samples:
                result.update(all_three=scores['distribution'](latest),
                              per_socket={p:scores['distribution']([r['latency_ms'][p] for r in samples]) for p in PEERS})
            return result
        per_reader = {}
        for p in PEERS:
            quiet = [v['latency_ms'][p] for v in values if not v['exclusions'][p]]
            per_reader[p] = {'n': len(quiet)}
            if quiet:
                per_reader[p].update(scores['distribution'](quiet))
        summary[field] = dict(raw=summarize(values), all_connections_quiet=summarize(clean),
                              quiet_on_recipient=per_reader,
                              last_or_tied=dict(Counter('/'.join(v['possible_last']) for v in values)))
    return dict(connections={p:{k:v for k,v in peer.items() if k!='times'} for p,peer in peers.items()},
                input_sha256={name:quic['digest'](cell/name) for name in
                              ['probe.log','netlog.json','server.log','target-server.log']},
                guard_ms=GUARD, summary=summary, rows=out)


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cell', type=Path)
    print(json.dumps(audit(parser.parse_args().cell), indent=2, allow_nan=False))
