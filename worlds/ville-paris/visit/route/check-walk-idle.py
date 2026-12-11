#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Measure initial walking, an acknowledged stop, a stationary turn and restarted walking."""
import argparse
import json
import math
import runpy
from pathlib import Path

QUEUE=runpy.run_path(str(Path(__file__).with_name('check-walk-queue.py')))


def analyse(path, oracle, events, fixed, candidate):
    rows={}
    QUEUE['measure'](path,oracle,events,fixed,rows)
    trace=json.loads(path.read_text())
    start,=trace['starts']
    samples=trace['samples']
    physical=[r for r in samples if r['kind']=='physical']
    issued=[r for r in physical if r['numbered']]
    authority=[r for r in samples if r['kind']=='server']
    submissions=[r for r in samples if r['kind']=='send']
    headings=[r for r in physical if start['stopped']<=r['t']<start['restarted'] and not r['forward']]
    original_heading=headings[0]['heading']
    rotation=next(r for r in headings if abs(r['heading']-original_heading)>.01)
    assert rotation['numbered']
    poses=[r for r in samples if r['kind']=='transform' and r.get('rotation')
           and rotation['t']<=r['t']<start['restarted']]
    def rotation_error(row):
        _,y,_,w=row['rotation']
        return abs(math.remainder(2*math.atan2(y,w)-rotation['heading'], 2*math.pi))
    assert poses and min(map(rotation_error,poses))<.001, 'server did not rotate the stationary actor'
    assert all(b['n']==a['n']+1 for a,b in zip(issued,issued[1:])), 'noncontiguous producer history'
    def movement(begin,end):
        steps=[r for r in issued if begin<=r['t']<end and r['forward'] and r['n'] in rows]
        first=steps[0]
        settled=[rows[r['n']] for r in steps if r['t']>=first['t']+500]
        before=[r for r in physical if r['t']<first['t']]
        # Only the final half-second of the stationary interval.
        quiet=[r for r in before if r['t']>=before[-1]['t']-500]
        return dict(first=rows[first['n']], last_idle_numbered=sum(r['numbered'] for r in quiet),
                    last_idle_submissions=sum(quiet[0]['t']<=r['t']<=quiet[-1]['t'] for r in submissions),
                    steady_queue_ms=QUEUE['stats']([s['queue_to_apply_ms'] for s in settled]),
                    steady_send_to_stamp_ms=QUEUE['stats']([s['send_to_stamp_ms'] for s in settled if 'send_to_stamp_ms' in s]),
                    steady_depth=QUEUE['stats']([s['queued_ahead'] for s in settled]))
    movements=[]
    transitions=[r for a,r in zip(physical,physical[1:]) if r['forward'] and not a['forward'] and r['t']<trace['beforeCut']]
    assert len(transitions)==2
    for row,end in zip(transitions,(start['stopped'],trace['beforeCut'])):
        movements.append(movement(row['t'],end))
    # The release and the turn both reach the authority before the second key-down.
    stop=next(r for a,r in zip(physical,physical[1:]) if a['forward'] and not r['forward'])
    ack=next(r for r in authority if r['n']>=stop['n'])
    turn_ack=next(r for r in authority if r['n']>=rotation['n'])
    assert stop['numbered'] and ack['t']<start['restarted'] and turn_ack['t']<start['restarted']
    stop_positions=[r['p'] for r in authority if ack['t']<=r['t']<start['restarted']]
    excursion=max(math.dist(stop_positions[0],p) for p in stop_positions)
    assert excursion<.001
    if candidate:
        assert all(m['last_idle_numbered']==0 and m['last_idle_submissions']==0 for m in movements)
        assert authority[-1]['n']==issued[-1]['n']
    return dict(transport=oracle['transport'],movements=movements,stop_ack_ms=round(ack['t']-stop['t'],2),
                turn_ack_ms=round(turn_ack['t']-rotation['t'],2), stationary_displacement_m=excursion,
                heading_change_rad=round(rotation['heading']-original_heading,5),
                final_ack=authority[-1]['n'],final_issued=issued[-1]['n'])


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    directory=parser.parse_args().directory
    receipt=json.loads((directory/'receipt.json').read_text())
    assert receipt['complete'] and receipt['scope']['walk_start_stop']
    events=QUEUE['server_trace'](directory/'gateway.log')
    rows=[]
    for run in receipt['runs']:
        oracle=run['oracle']
        path=directory/(oracle['transport']+'-poses.json')
        assert QUEUE['digest'](path)==run['samples_sha256']
        rows.append(analyse(path,oracle,events[int(oracle['actor'])],receipt['scope']['fixed_walk_substeps']==2,
                            receipt['scope']['confirmed_idle']))
    print(json.dumps(dict(receipt_sha256=QUEUE['digest'](directory/'receipt.json'),
                          gateway_sha256=QUEUE['digest'](directory/'gateway.log'), runs=rows), indent=2))


if __name__=='__main__':
    main()
