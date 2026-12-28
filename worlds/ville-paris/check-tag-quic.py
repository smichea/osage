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


def parse_server_log(actor_log, require_quic):
    joins, leaves, streams = [], [], defaultdict(lambda:defaultdict(list))
    for line in actor_log.splitlines():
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
            if require_quic and 'transport="webtransport"' not in line:
                raise ValueError('Regional shooter admission must use WebTransport')
            joins.append((t, int(joined[1]), joined[2]))
        else:
            leaves.append((t, int(left[1])))
    return joins, leaves, streams


def server_trace(path, endpoints=None, background=0):
    actor_log = path.read_text()
    joins, leaves, streams = parse_server_log(actor_log, endpoints is not None)
    peer_start = None
    if endpoints:
        # Quinn handles and application session numbers are local to one process.
        # B's log witnesses admissions only. Never merge its STREAM offsets with A's.
        peer_log = path.with_name('target-server.log').read_text().splitlines()
        peer_joins = []
        for line in peer_log:
            if found := JOIN.search(line):
                if 'transport="webtransport"' not in line:
                    raise ValueError('Regional target and observer must use WebTransport')
                peer_joins.append((datetime.fromisoformat(line.split()[0]).timestamp()*1000, found[2]))
        expected_a = ['tag-wire-a',*(f'tag-load-{i}' for i in range(0,background,2)),'tag-wire-a']
        expected_b_extra = [f'tag-load-{i}' for i in range(1,background,2)]
        if ([j[2] for j in joins] != expected_a or len(peer_joins) != 2 + len(expected_b_extra) or
            [p[1] for p in peer_joins[2:]] != expected_b_extra or
            peer_joins[0][1] != 'tag-wire-b' or not re.fullmatch(r'guest-\d+',peer_joins[1][1]) or
            not joins[0][0] < peer_joins[0][0] < peer_joins[1][0] < joins[1][0]):
            raise ValueError('Expected A original and rejoining shooter, B authenticated target then observer')
        if any(f'gateway listening (WebTransport) address={address} ' not in log for address,log in
               [(endpoints['A'],actor_log),(endpoints['B'],'\n'.join(peer_log))]):
            raise ValueError('Regional server traces disagree with the declared WebTransport endpoint')
        peer_start = peer_joins[0][0]
        if len({j[1] for j in joins}) != len(joins):
            raise ValueError('Regional rejoin must be a distinct gateway session')
    elif len(joins) != 4 or [j[2] for j in joins[:2]] != ['tag-wire-a','tag-wire-b'] or joins[3][2] != 'tag-wire-a':
        raise ValueError('Expected the original actor to connect alone, then the target, observer and actor rejoin')
    # The application stream first sends the actor's Welcome, after authenticating
    # it and before the JS barrier allows the target to connect.
    boundary = peer_start if endpoints else joins[1][0]
    handles = [h for h, values in streams.items() if values.get(GAME_STREAM) and values[GAME_STREAM][0][0] < boundary]
    if endpoints and len(handles) != 1:
        raise ValueError('Could not isolate one A game stream before the target joined B')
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
    return dict(handle=handle, session=joins[0][1], start_ms=events[0][0], end_ms=stop,
                repeats=stream_repeats(all_events), events=events)


def client_trace(path, regional=None, refusals=0, background=0, admissions=None):
    doc = json.loads(path.read_bytes())  # A truncated NetLog cannot support an absence claim.
    c = doc['constants']
    names = {v:k for k,v in c['logEventTypes'].items()}
    ready = [(e['source']['id'], int(e['time'])) for e in doc['events']
             if names[e['type']] == 'QUIC_SESSION_WEBTRANSPORT_SESSION_READY']
    count = 4 + (refusals + background if regional else 0)
    if len(ready) != count or len({s for s,_ in ready}) != count or ready[1][1]-ready[0][1] < 100:
        raise ValueError('Unexpected WebTransport admissions or ambiguous first browser session')
    expected_peer = regional['A'] if regional else '127.0.0.1:7879'
    if regional:
        addresses = defaultdict(set)
        sources = {s for s,_ in ready}
        for e in doc['events']:
            if e['source']['id'] in sources and names[e['type']] == 'QUIC_SESSION_PACKET_RECEIVED':
                addresses[e['source']['id']].add(e['params']['peer_address'])
        endpoints = [addresses[s] for s,_ in ready]
        regions = ['A','B','B',*(['A','B']*(background//2)),*(['A']*(refusals+1))]
        if regional['A'] == regional['B'] or endpoints != [{regional[region]} for region in regions]:
            raise ValueError('NetLog endpoints must identify shooter on A, both B sessions, then A rejoin(s)')
        if admissions is not None:
            if len(admissions) != count:
                raise ValueError('Browser admission count does not match the ready transports')
            for row, region, (_,at) in zip(admissions,regions,ready,strict=True):
                ready_ms = int(c['timeTickOffset']) + at
                if row['region'] != region or not row['startMs']-GUARD_MS <= ready_ms <= row['endMs']+GUARD_MS:
                    raise ValueError('QUIC ready outside its SDK admission window')
    return decode_client_session(doc, ready[0][0], expected_peer)


def decode_client_session(doc, source, expected_peer):
    c = doc['constants']
    names = {v:k for k,v in c['logEventTypes'].items()}
    clock_offset = int(c['timeTickOffset'])
    pending, packets, acks, received, endpoints = defaultdict(list), [], [], [], set()
    all_streams = defaultdict(list)
    messages = []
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
        elif name == 'MESSAGE_FRAME_SENT':
            messages.append(fields['message_length'])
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
                if messages:
                    packets[-1]['datagrams'] = messages
            messages = []
            pending.clear()
    if len(endpoints) != 1 or next(iter(endpoints))[1] != expected_peer or not packets or not acks:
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
    exclusions = []
    if server_repeat: exclusions.append('server stream bytes or FIN repeated')
    if client_repeat: exclusions.append('client stream bytes or FIN repeated')
    if retry_packets: exclusions.append('client retransmission packet')
    if row['duplicate']: exclusions.append('deliberate duplicate')
    if len(candidates) != 1: exclusions.append('request packet not unique')
    elif 'raw_ack_rtt_ms' not in out: exclusions.append('no matching ACK')
    elif 'ack_adjusted_rtt_ms' not in out: exclusions.append('packet not largest in first matching ACK')
    out['excluded_because'] = exclusions
    out['eligible'] = not exclusions
    return out


class UnconfirmedLossControl(ValueError):
    """The original connection did not repeat game stream bytes or FIN in the lost-reply control."""


def audit(cell):
    trial = json.loads((cell/'probe.log').read_text().splitlines()[-1])
    endpoints = trial.get('regionalEndpoints')
    background = len(trial.get('backgroundPlayers',[]))
    client = client_trace(cell/'netlog.json', endpoints, trial['retry'].get('duplicateSessionRefusals',0),
                          background,trial.get('admissions'))
    cut = trial['cut'].get('socket')
    if cut:
        expected = (f"127.0.0.1:{cut['clientPort']}", f"127.0.0.1:{cut['serverPort']}")
        if cut['proto'] != 'udp' or client['endpoint'] != expected:
            raise ValueError('Firewall tuple differs from the original shooter QUIC socket')
    server = server_trace(cell/'server.log', endpoints,background)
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
    late_server_repeats = [r for r in server['repeats'] if r['at_ms']>rows[-1]['end_unix_ms']]
    if endpoints and not any(r['stream'] == GAME_STREAM for r in late_server_repeats):
        raise UnconfirmedLossControl('No repeated server game-stream bytes or FIN in the regional lost-reply control')
    qualified = [r for r in rows if r['eligible']]
    sources = ['probe.log','netlog.json','server.log']
    if endpoints:
        sources.append('target-server.log')
    return dict(source_hashes={name:digest(cell/name) for name in sources}, regional_endpoints=endpoints,
                actor_gateway_session=server['session'], actor_netlog_source=client['source'], actor_socket=client['endpoint'], quinn_handle=server['handle'],
                matched_server_to_client_ranges=matches, guard_ms=GUARD_MS,
                server_repeated_frames=len(server['repeats']), client_repeated_packets=len(client['repeats']),
                late_server_repeats=late_server_repeats,
                rows=rows, summary=dict(attempts=len(rows), eligible=len(qualified),
                    exclusions={reason:sum(reason in r['excluded_because'] for r in rows) for reason in
                                sorted({reason for r in rows for reason in r['excluded_because']})},
                    eligible_accepted=sum(r['status'] == 1 for r in qualified),
                    eligible_accepted_paired_excess_p95_ms=q95(
                        [r['conservative_excess_ms'] for r in qualified if r['status'] == 1]),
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
