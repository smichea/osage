#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare matches between browser input, actual packets and the fixed-step authority."""
import argparse
from collections import Counter
import json
import math
from pathlib import Path
import runpy

idle = runpy.run_path(str(Path(__file__).with_name('check-walk-idle.py')))
queue = idle['QUEUE']


def measure(directory):
    receipt_path = directory / 'receipt.json'
    receipt = json.loads(receipt_path.read_text())
    assert receipt['complete'] and receipt['scope']['fixed_walk_substeps'] == 2
    log = directory / 'gateway.log'
    logs = queue['server_trace'](log)
    results = []
    for run in receipt['runs']:
        oracle = run['oracle']
        path = directory / (oracle['transport']+'-poses.json')
        assert queue['digest'](path) == run['samples_sha256']
        trace = json.loads(path.read_text())
        events = logs[int(oracle['actor'])]
        motion = idle['analyse'](path, oracle, events, True, True)
        rows = trace['samples']
        sends = [r for r in rows if r['kind']=='send']
        issued = [r for r in rows if r['kind']=='physical' and r['numbered']]
        applied = Counter(n for e in events if e['stage']=='applied' for n in range(e['first'],e['last']+1))
        for step in issued:
            assert applied[step['n']]==1
        assert all(s['count']==s['n']-s['first']+1 and 1<=s['count']<=24 for s in sends)
        keys = [s for s in rows if s['kind']=='keydown' and s['trusted'] and s['code']=='KeyW']
        assert len(keys)==2
        endpoints=(trace['starts'][0]['stopped'],trace['beforeCut'])
        states=[s for s in rows if s['kind']=='server']
        for key, phase, end in zip(keys, motion['movements'], endpoints):
            number = phase['first']['sequence']
            first = next(i for i,s in enumerate(sends) if s['first']<=number<=s['n'])
            packet = sends[first]
            # Keep only the middle of each constant-heading straight segment.
            steady=[s for s in states if key['t']+500 < s['server'] < end-150]
            a,b=steady[0],steady[-1]
            metres=math.dist(a['p'][::2],b['p'][::2])
            assert b['n']>a['n']
            phase['authority_m_s_per_simulated_second']=round(60*metres/(b['n']-a['n']),3)
            phase['authority_m_s_per_wall_second']=round(1000*metres/(b['server']-a['server']),3)
            phase.update(key_to_first_send_ms=round(packet['t']-key['t'],2),
                         first_packet_bytes=packet['bytes'], first_packet_count=packet['count'],
                         first_new_commands=packet['n']-max(number-1,sends[first-1]['n'] if first else 0),
                         next_four_packet_counts=[s['count'] for s in sends[first+1:first+5]])
        extra = oracle['independence'].copy()
        a,b = extra['block']
        if extra['numbered']:
            arrivals = [e for e in events if e['stage']=='gateway'
                        and a < e['time']-trace['timeOrigin'] < b and e['last']>=extra['firstNumber']]
            extra['gateway_accepts_during_stall']=len(arrivals)
            assert arrivals
        results.append(dict(transport=oracle['transport'],issued=len(issued),applied_once=len(issued),
                            motion=motion, independent=extra,
                            same_time_walk_p95_m=oracle['same_time_p95_m'],
                            same_time_recovery_p95_m=oracle['recovery_same_time_p95_m'],
                            settled_error_m=oracle['final_capsule_error_m']))
    return dict(receipt_sha256=queue['digest'](receipt_path), gateway_sha256=queue['digest'](log),
                server=receipt['server_binary_sha256'],runs=results)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('control',type=Path)
    parser.add_argument('candidate',type=Path)
    args=parser.parse_args()
    control,candidate=map(measure,(args.control,args.candidate))
    assert control['server']==candidate['server']
    print(json.dumps(dict(control=control,candidate=candidate),indent=2,allow_nan=False))
