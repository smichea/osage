#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Distinguish original-socket STREAM retransmissions before and during the sporting outage."""
import argparse
import json
from pathlib import Path
import runpy

HERE = Path(__file__).resolve().parent
QUIC = runpy.run_path(str(HERE/'check-tag-quic.py'))
SCORE = runpy.run_path(str(HERE/'check-tag-score.py'))


def audit(cell):
    trial = json.loads((cell/'probe.log').read_bytes().splitlines()[-1])
    cut = trial['cut']
    if not (cut['drops'] and cut['upstreamDrops'] and cut['heldMs']>=2000 and not cut['replySeenBeforeDisconnect']):
        raise ValueError('missing isolated two-second bidirectional loss and lost-reply evidence')
    last = SCORE['audit'](cell)['rows'][-1]
    if not last['recovered'] or last['commit']['revision']!=trial['journalRevision']:
        raise ValueError('missing durable score for the retried operation')
    commit = last['commit']['committed_us']/1000
    endpoints = trial['regionalEndpoints']
    n = len(trial['backgroundPlayers'])
    client = QUIC['client_trace'](cell/'netlog.json',endpoints,trial['retry']['duplicateSessionRefusals'],n,trial['admissions'])
    if client['endpoint']!=(f"127.0.0.1:{cut['socket']['clientPort']}",f"127.0.0.1:{cut['socket']['serverPort']}"):
        raise ValueError('cut addresses differ from the original browser connection')
    server = QUIC['server_trace'](cell/'server.log',endpoints,n)
    guard = QUIC['GUARD_MS']
    # The harness issues only the cut operation between the stale answer and the observed durable commit,
    # after nft installed the destination-specific drop. Identify that send independently from NetLog.
    candidates = [p for p in client['packets'] if p['ranges'] and trial['stale']['endUnixMs']+guard<p['time']<=commit+guard
                  and p['kind']=='NOT_RETRANSMISSION']
    if len(candidates)!=1 or sum(b-a for a,b in candidates[0]['ranges'])!=trial['retry']['answer']['requestFrameBytes']:
        raise ValueError('could not isolate exactly one new game request of the replayed frame length')
    request = candidates[0]
    ordinary_begin = trial['rounds'][0]['startUnixMs']
    ordinary_end = trial['rounds'][-1]['endUnixMs']
    # The upstream block is installed after the commit and is held for heldMs before either rule is removed.
    # This is a proven subset of downlink loss. Events on uncertain edges are listed separately by timestamp.
    lo,hi = request['time']+guard, min(commit+cut['heldMs']-guard,server['end_ms'])
    game = QUIC['GAME_STREAM']
    repeats = [r for r in server['repeats'] if r['stream']==game]
    ordinary = [r for r in repeats if ordinary_begin<=r['at_ms']<=ordinary_end]
    witnessed = [r for r in repeats if lo<=r['at_ms']<=hi]
    frames = [(t,i) for t,rs in server['events'] if lo<=t<=hi for i in rs if i[0]<i[1]]
    return dict(input_sha256={k:QUIC['digest'](cell/k) for k in ('probe.log','netlog.json','server.log','target-server.log')},
                socket=client['endpoint'],source=client['source'],quinn_handle=server['handle'],
                commit_revision=last['commit']['revision'],commit_ms=commit,guard_ms=guard,
                ordinary_server_game_repeats=len(ordinary),
                ordinary_client_game_repeats=sum(r['stream']==game and ordinary_begin<=r['at_ms']<=ordinary_end for r in client['repeats']),
                late_server_game_repeats=[r for r in repeats if r['at_ms']>ordinary_end],
                original_request=dict(time_ms=request['time'],ranges=request['ranges'],packet_number=request['number']),
                downlink_proven_interval_ms=[lo,hi],server_game_frames_in_proven_interval=len(frames),
                server_game_bytes_framed_in_interval=sum(b-a for _,(a,b) in frames),
                server_game_repeats_in_proven_interval=witnessed,
                original_browser_last_game_observation_ms=client['received'][-1][0],
                downstream_drops=cut['drops'],upstream_drops=cut['upstreamDrops'],held_ms=cut['heldMs'])


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cell',type=Path)
    print(json.dumps(audit(parser.parse_args().cell),indent=2,allow_nan=False))
