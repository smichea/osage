#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Trace the first delivery of both score frames to the target's authenticated QUIC packets."""
import argparse
import hashlib
import json
from pathlib import Path
import runpy

CHANNEL = runpy.run_path(str(Path(__file__).with_name('check-score-channel.py')))
QUIC = CHANNEL['QUIC']
only = CHANNEL['STREAM']['only']


def first_copies(events, end):
    # Preserve file order even if Chromium timestamps several packets in the same millisecond.
    first = [None] * end
    for frame, (at, packet, lo, hi) in enumerate(events):
        for i in range(lo, min(hi, end)):
            if first[i] is None:
                first[i] = (frame, packet, at)
    if None in first:
        raise ValueError('missing independent stream bytes')
    return first


def received(doc, source, stream, endpoints):
    kinds = doc['constants']['logEventTypes']
    offset = int(doc['constants']['timeTickOffset'])
    packet = None
    authenticated = False
    for event in doc['events']:
        if event['source']['id'] != source:
            continue
        kind, args = event['type'], event.get('params', {})
        if kind == kinds['QUIC_SESSION_PACKET_RECEIVED']:
            if (args['self_address'], args['peer_address']) != endpoints:
                raise ValueError('target UDP tuple changed')
            packet, authenticated = None, False
        elif kind == kinds['QUIC_SESSION_UNAUTHENTICATED_PACKET_HEADER_RECEIVED']:
            packet = args.get('packet_number') if args.get('header_format') == 'IETF_QUIC_SHORT_HEADER_PACKET' else None
            authenticated = False
        elif kind == kinds['QUIC_SESSION_PACKET_AUTHENTICATED']:
            authenticated = True
        elif kind == kinds['QUIC_SESSION_STREAM_FRAME_RECEIVED'] and args['stream_id'] == stream and args['length']:
            if not authenticated or packet is None:
                raise ValueError('independent frame outside an authenticated short-header packet')
            yield offset + int(event['time']), packet, args['offset'], args['offset'] + args['length']


def replay(cell):
    receipt = json.loads((cell / 'score-channel.json').read_bytes())
    for name in ('probe.log', 'netlog.json', 'target-server.log'):
        if QUIC['digest'](cell / name) != receipt['inputs_sha256'][name]:
            raise ValueError(f'source changed: {name}')
    trial = json.loads((cell / 'probe.log').read_bytes().splitlines()[-1])
    admission = only([a for a in trial['admissions'] if a['name'] == 'b' and 'sessionId' in a], 'target admission')
    rows = [r for r in receipt['rows'] if r['reader'] == 'b' and not r['recovered']]
    source, stream = only({(r['source'], r['stream']) for r in rows}, 'target independent stream')
    if admission['region'] != 'B' or not admission['negotiatedChannel'] or any(
        r['lane'] != 'independent' or r['session'] != admission['sessionId'] for r in rows
    ):
        raise ValueError('inconsistent target admission')
    log = (cell / 'target-server.log').read_text()
    writes = CHANNEL['STREAM']['writer_records'](log)[int(admission['sessionId'])]
    welcome = only([w for w in writes if w['kind'] == 'welcome'], 'target Welcome')
    peer = (welcome['peer'], trial['regionalEndpoints']['B'])
    _, _, handles = QUIC['parse_server_log'](log, True)
    handle = only([h for h, streams in handles.items() if any(
        welcome['before_us'] / 1000 - .002 <= t <= admission['endMs'] + 3 and any(a == 0 and b > a for a, b in spans)
        for t, spans, _ in streams.get(4, []))], 'target Quinn handle')
    last_read = max(stamp['afterReadMs'] for shot in trial['rounds'] for stamp in shot['scoreObservations']['b'].values())
    send = [(t, None, lo, hi) for t, spans, _ in handles[handle][stream]
            for lo, hi in spans if admission['startMs'] - 3 <= t <= last_read + 3 and hi > lo]
    receive = list(received(json.loads((cell / 'netlog.json').read_bytes()), source, stream, peer))
    if not all(events[0][2:] == (0, 3) for events in (send, receive)):
        raise ValueError('missing isolated WebTransport stream preamble')
    extent = 3 + max(r['end'] for r in rows)
    sent, seen = first_copies(send, extent), first_copies(receive, extent)
    writer = {(w['start'], w['end']): w for w in writes if w.get('lane') == 'independent'}
    states = {(r['revision'], r['field']): r for r in rows}
    pairs = []
    for shot in trial['rounds']:
        if shot['decision'] != 1:
            continue
        action, target = [states[shot['revision'], field] for field in ('action', 'target')]
        if action['end'] != target['start']:
            raise ValueError('target pair not adjacent in action/target order')
        call_bounds = []
        for row in (action, target):
            w = writer[row['start'], row['end']]
            stamp = shot['scoreObservations']['b'][row['field']]['channelFrame']
            if ((row['start'], row['end']) != (stamp['start'], stamp['end']) or
                hashlib.sha256(CHANNEL['framed'](stamp['wirePayload'])).hexdigest() != w['frame_digest']):
                raise ValueError('writer and SDK bytes differ')
            bounds = int(w['call_start']), int(w['call_end'])
            if not bounds[0] <= row['start'] < row['end'] <= bounds[1]:
                raise ValueError('score frame outside writer call')
            call_bounds.append(bounds)
        lo, mid, hi = (3 + v for v in (action['start'], action['end'], target['end']))
        prefix_wait = max(x[2] for x in seen[:hi]) - max(x[2] for x in seen[mid:hi])
        if prefix_wait != target['prefix_wait_ms']:
            raise ValueError('source packet times disagree with contiguous STREAM receipt')
        packets = sorted({x[1] for x in seen[lo:hi]})
        pairs.append(dict(revision=shot['revision'], stream_offsets=[lo, mid, hi],
                          shared_write=call_bounds[0] == call_bounds[1],
                          first_send_frames=len({x[0] for x in sent[lo:hi]}),
                          first_receive_frames=len({x[0] for x in seen[lo:hi]}),
                          first_receive_packets=packets, target_prefix_wait_ms=prefix_wait))
    if len(pairs) * 2 != len(trial['rounds']):
        raise ValueError('expected alternating scoring and blocked rounds')
    report = dict(target_session=admission['sessionId'], netlog_source=source, quinn_handle=handle, stream=stream,
                source_sha256=receipt['inputs_sha256'], pairs=pairs)


    return report, dict(send=send, seen=seen, writer=writer, states=states)


def audit(cell):
    report, _ = replay(cell)
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cell', type=Path)
    print(json.dumps(audit(parser.parse_args().cell), indent=2))
