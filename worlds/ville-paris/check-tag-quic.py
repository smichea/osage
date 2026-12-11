#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Join one sporting actor's QUIC send-side STREAM ranges and transport ACKs to its timed SDK actions."""
import argparse
from collections import defaultdict
from datetime import datetime
import hashlib
import json
import math
from pathlib import Path
import re

# NetLog event time is integer milliseconds, sent_time_us is monotonic microseconds,
# and the browser Performance clock is mapped to Unix milliseconds separately.
GUARD_MS = 3
GAME_STREAM = 4  # CONNECT is client bidirectional 0. wtransport accept_bi() uses the next stream.
QUINN_STREAM = re.compile(r'drive\{id=(\d+)\}.*?: STREAM id=(client|server) (bidirectional|unidirectional) '
                          r'stream (\d+) off=(\d+) len=(\d+) fin=(true|false)')
JOIN = re.compile(r'session joined session=(\d+) who=([^ ]+)')
LEAVE = re.compile(r'session left session=(\d+)')


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def q95(values):
    return None if not values else round(sorted(values)[math.ceil(.95*len(values))-1], 3)


def merged(intervals):
    out = []
    for a, b in sorted(intervals):
        if a >= b:
            continue
        if out and a <= out[-1][1]:
            out[-1] = out[-1][0], max(b, out[-1][1])
        else:
            out.append((a, b))
    return out


def overlap(seen, ranges):
    return sum(max(0, min(b, d)-max(a, c)) for a,b in seen for c,d in ranges)


def repeats(events):
    """Count only bytes an endpoint already framed on THIS stream. Partial overlaps count."""
    seen = []
    result = []
    for time, ranges in events:
        intervals = merged(ranges)
        count = overlap(seen, intervals)
        if count:
            result.append(dict(at_ms=time, repeated_bytes=count, ranges=intervals))
        seen = merged([*seen, *intervals])
    return result, seen


def stream_repeats(events):
    result = []
    for stream, frames in events.items():
        repeated, _ = repeats([(t, ranges) for t, ranges, _ in frames])
        result.extend(dict(**r, stream=stream) for r in repeated)
        fins = set()
        for t, _, final_offset in frames:
            if final_offset is not None:
                if final_offset in fins:
                    result.append(dict(at_ms=t, stream=stream, repeated_fin=final_offset))
                fins.add(final_offset)
    return sorted(result, key=lambda r:r['at_ms'])


def server_trace(path):
    joins, leaves, streams = [], [], defaultdict(lambda:defaultdict(list))
    for line in path.read_text().splitlines():
        found = QUINN_STREAM.search(line)
        joined = JOIN.search(line)
        left = LEAVE.search(line)
        if not (found or joined or left):
            continue
        t = datetime.fromisoformat(line.split()[0]).timestamp()*1000
        if found:
            handle, initiator, kind, index, off, size, fin = found.groups()
            stream = 4*int(index) + (initiator == 'server') + 2*(kind == 'unidirectional')
            offset, length = int(off), int(size)
            streams[int(handle)][stream].append((t, [(offset, offset+length)], offset+length if fin=='true' else None))
        elif joined:
            joins.append((t, int(joined[1]), joined[2]))
        else:
            leaves.append((t, int(left[1])))
    if len(joins) != 4 or [j[2] for j in joins[:2]] != ['tag-wire-a','tag-wire-b'] or joins[3][2] != 'tag-wire-a':
        raise ValueError('Expected the original actor to connect alone, then the target, observer and actor rejoin')
    # The application stream first sends the actor's Welcome, after authenticating
    # it and before the JS barrier allows the target to connect.
    handles = [h for h, values in streams.items() if values.get(GAME_STREAM) and values[GAME_STREAM][0][0] < joins[1][0]]
    # A second connection can finish its QUIC handshake just before gateway INFO.
    # The earliest game stream must already exist well before the target entry.
    handles.sort(key=lambda h: streams[h][GAME_STREAM][0][0])
    if not handles:
        raise ValueError('Missing server send trace')
    handle = handles[0]
    if len(handles) > 1 and streams[handles[1]][GAME_STREAM][0][0] - streams[handle][GAME_STREAM][0][0] < 100:
        raise ValueError('Original actor handle ambiguous')
    stop = next(t for t,session in leaves if session == joins[0][1])
    all_events = {s:[e for e in frames if e[0]<=stop] for s,frames in streams[handle].items()}
    events = [(t,ranges) for t,ranges,_ in all_events[GAME_STREAM]]
    return dict(handle=handle, start_ms=events[0][0], end_ms=stop, repeats=stream_repeats(all_events), events=events)


def client_trace(path):
    doc = json.loads(path.read_bytes())  # A truncated NetLog cannot support an absence claim.
    c = doc['constants']
    names = {v:k for k,v in c['logEventTypes'].items()}
    ready = [(e['source']['id'], int(e['time'])) for e in doc['events']
             if names[e['type']] == 'QUIC_SESSION_WEBTRANSPORT_SESSION_READY']
    if len(ready) != 4 or len({s for s,_ in ready}) != 4 or ready[1][1]-ready[0][1] < 100:
        raise ValueError('Expected four separate sessions led by the isolated first actor')
    source = ready[0][0]
    clock_offset = int(c['timeTickOffset'])
    pending, packets, acks, received, endpoints = defaultdict(list), [], [], [], set()
    all_streams = defaultdict(list)
    short_header = False
    for e in doc['events']:
        if e['source']['id'] != source:
            continue
        name = names[e['type']].removeprefix('QUIC_SESSION_')
        fields = e.get('params', {})
        t = int(e['time']) + clock_offset
        if name == 'PACKET_RECEIVED':
            endpoints.add((fields['self_address'], fields['peer_address']))
            short_header = False
        elif name == 'UNAUTHENTICATED_PACKET_HEADER_RECEIVED':
            short_header = fields.get('header_format') == 'IETF_QUIC_SHORT_HEADER_PACKET'
        elif name == 'ACK_FRAME_RECEIVED' and short_header:
            acks.append((t, fields))
        elif name == 'STREAM_FRAME_RECEIVED' and fields['stream_id'] == GAME_STREAM:
            off = fields['offset']
            received.append((t, [(off, off+fields['length'])]))
        elif name in ('STREAM_FRAME_SENT','STREAM_FRAME_COALESCED'):
            off = fields['offset']
            pending[fields['stream_id']].append((off, off+fields['length'], fields['fin']))
        elif name == 'PACKET_SENT':
            sent = clock_offset + fields['sent_time_us']/1000
            if fields['encryption_level'] == 'ENCRYPTION_FORWARD_SECURE':
                for stream, frames in pending.items():
                    ranges = merged([(x,y) for x,y,_ in frames])
                    final_offset = next((y for _,y,fin in frames if fin), None)
                    all_streams[stream].append((sent, ranges, final_offset))
                game = merged([(x,y) for x,y,_ in pending.get(GAME_STREAM,[])])
                packets.append(dict(time=sent, number=fields['packet_number'], kind=fields['transmission_type'],
                                    ranges=game))
            pending.clear()
    if len(endpoints) != 1 or next(iter(endpoints))[1] != '127.0.0.1:7879' or not packets or not acks:
        raise ValueError('Missing isolated actor endpoint, 1-RTT packets or transport ACKs')
    return dict(source=source, endpoint=next(iter(endpoints)), packets=packets, acks=acks,
                repeats=stream_repeats(all_streams), received=received)


def classify(row, client, server):
    start, end = row['startUnixMs'], row['endUnixMs']
    lo, hi = start-GUARD_MS, end+GUARD_MS
    if not server['start_ms'] < lo < hi < server['end_ms']:
        raise ValueError('Action lies outside the original server session')
    server_repeat = [r for r in server['repeats'] if lo <= r['at_ms'] <= hi]
    client_repeat = [r for r in client['repeats'] if lo <= r['at_ms'] <= hi]
    batch = [p for p in client['packets'] if lo <= p['time'] <= hi]
    retry_packets = [p['number'] for p in batch if p['kind'] != 'NOT_RETRANSMISSION']
    # Exactly one normal SDK-framed action of the expected length, using the
    # first original packet. Several same-size writes make the identity ambiguous.
    candidates = [p for p in batch if p['kind'] == 'NOT_RETRANSMISSION' and len(p['ranges']) == 1
                  and p['ranges'][0][1] - p['ranges'][0][0] == row['requestFrameBytes']]
    out = dict(sequence=row['sequence'], status=row['status'], action_ms=round(row['actionMs'], 3),
               start_unix_ms=start, end_unix_ms=end, request_frame_bytes=row['requestFrameBytes'],
               server_repeats=server_repeat, client_repeats=client_repeat, client_retry_packets=retry_packets,
               duplicate_control=row['duplicate'], candidate_packet_numbers=[p['number'] for p in candidates])
    if len(candidates) == 1:
        p, = candidates
        n = p['number']
        # Acknowledge this specific packet in the application packet number space.
        ack = next(((at, a) for at,a in client['acks'] if at >= p['time']-1 and
                    a['smallest_observed'] <= n <= a['largest_observed'] and n not in a['missing_packets']), None)
        if ack is not None:
            at, a = ack
            elapsed = at - p['time']
            out.update(request_packet=n, stream_range=p['ranges'][0], packet_sent_unix_ms=p['time'],
                       ack_unix_ms=at, ack_largest=a['largest_observed'], raw_ack_rtt_ms=round(elapsed,3))
            if a['largest_observed'] == n:
                delay = a['delta_time_largest_observed_us']/1000
                if not 0 <= delay < elapsed:
                    raise ValueError('Invalid acknowledgment delay or clock mapping')
                adjusted = elapsed - delay
                out.update(ack_delay_ms=delay, ack_adjusted_rtt_ms=round(adjusted,3),
                           # Integer-ms receive event and peer ACK-delay quantization.
                           conservative_excess_ms=round(row['actionMs']-(adjusted-2.),3))
    out['eligible'] = (not server_repeat and not client_repeat and not retry_packets and not row['duplicate']
                       and 'conservative_excess_ms' in out)
    return out


def audit(cell):
    trial = json.loads((cell/'probe.log').read_text().splitlines()[0])
    client = client_trace(cell/'netlog.json')
    server = server_trace(cell/'server.log')
    rows = [classify(r,client,server) for r in sorted([*trial['rounds'],*trial.get('expiredDuringPlay',[])],
                                                      key=lambda r:r['sequence'])]
    # Independently cross-check the two endpoint identities with server STREAM
    # offsets actually delivered to this browser connection during the measured period.
    positions = [(t,ranges) for t,ranges in client['received']
                 if rows[0]['start_unix_ms']-1000 < t < rows[-1]['end_unix_ms']+100]
    matches = 0
    for at,ranges in positions:
        received = merged(ranges)
        known = merged([i for t,ls in server['events'] if at-1000 <= t <= at+GUARD_MS for i in ls])
        size = sum(b-a for a,b in received)
        if size:
            if overlap(known,received) != size:
                raise ValueError('Browser stream bytes have no matching prior server emission')
            matches += 1
    if matches < len(rows):
        raise ValueError('Insufficient cross-endpoint evidence')
    qualified = [r for r in rows if r['eligible']]
    return dict(source_hashes={name:digest(cell/name) for name in ('probe.log','netlog.json','server.log')},
                actor_netlog_source=client['source'], actor_socket=client['endpoint'], quinn_handle=server['handle'],
                matched_server_to_client_ranges=matches, guard_ms=GUARD_MS,
                server_repeated_frames=len(server['repeats']), client_repeated_packets=len(client['repeats']),
                late_server_repeats=[r for r in server['repeats'] if r['at_ms']>rows[-1]['end_unix_ms']],
                rows=rows, summary=dict(attempts=len(rows), eligible=len(qualified),
                    retransmitted_stream_intervals=sum(bool(r['server_repeats'] or r['client_repeats']) for r in rows),
                    not_precisely_attributable_rtt=sum('ack_adjusted_rtt_ms' not in r for r in rows),
                    eligible_action_p95_ms=q95([r['action_ms'] for r in qualified]),
                    eligible_raw_ack_rtt_p95_ms=q95([r['raw_ack_rtt_ms'] for r in qualified]),
                    eligible_adjusted_rtt_p95_ms=q95([r['ack_adjusted_rtt_ms'] for r in qualified]),
                    conservative_paired_excess_p95_ms=q95([r['conservative_excess_ms'] for r in qualified]),
                    within_two_ticks=sum(r['conservative_excess_ms'] <= 2000/30 for r in qualified)))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cell', type=Path, help='Directory containing probe.log, server.log and Chrome netlog.json')
    args = parser.parse_args()
    print(json.dumps(audit(args.cell), indent=2, allow_nan=False))
