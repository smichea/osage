#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Join the WebTransport writer bounds at enqueue to the scored reader's final missing prefix."""
import argparse
from collections import Counter
import json
from pathlib import Path
import re
import runpy

GAPS = runpy.run_path(str(Path(__file__).with_name('check-score-gaps.py')))
digest = GAPS['QUIC']['digest']


def coverage(pieces, accepted, offered, score_start):
    """Split half-open receiver ranges on both exclusive writer boundaries."""
    if not 0 <= accepted <= offered <= score_start:
        raise ValueError('writer bounds extend into this score or are reversed')
    totals = dict(accepted=0, uncertain=0, unoffered=0)
    previous = 0
    for a, b, _ in pieces:
        if not previous <= a < b <= score_start:
            raise ValueError('overlapping or invalid receiver gap')
        previous = b
        low = max(a, min(b, accepted))
        high = max(a, min(b, offered))
        totals['accepted'] += low-a
        totals['uncertain'] += high-low
        totals['unoffered'] += b-high
    return totals


def stamps(cell):
    result = {}
    last = {}
    for region, log in (('A', 'server.log'), ('B', 'target-server.log')):
        with (cell/log).open() as lines:
            for line in lines:
                if 'osage_publication:' not in line:
                    continue
                v = {k:s.strip('"') for k,s in re.findall(r'(\w+)=("[^"]*"|\S+)', line)}
                if v['accepted'] != 'true':
                    raise ValueError('rejected score enqueue')
                socket = (region, int(v['session']))
                bounds = (int(v['accepted_end']), int(v['offered_end']))
                prior = last.get(socket, (0, 0))
                if bounds[0] > bounds[1] or any(a > b for a,b in zip(prior, bounds)):
                    raise ValueError('writer offsets decrease within one connection')
                last[socket] = bounds
                key = (*socket, v['entity'], v['kind'], v['digest'], int(v['before_us']), int(v['after_us']))
                if key in result:
                    raise ValueError('ambiguous matching enqueue on this session')
                result[key] = bounds
    return result, last


def summarize(rows):
    counts = Counter(observations=len(rows), writes_in_flight=sum(r['accepted_end'] < r['offered_end'] for r in rows))
    for r in rows:
        if not r['gap_ms']:
            continue
        counts['delayed'] += 1
        counts.update(r['bytes'])
        if r['bytes']['accepted'] and not (r['bytes']['uncertain'] or r['bytes']['unoffered']):
            counts['all_accepted'] += 1
    return dict(counts)


def audit(cell, unconfirmed=False):
    suffix = '-unconfirmed' if unconfirmed else ''
    gaps_file = cell/f'score-gaps{suffix}.json'
    gaps = GAPS['audit'](cell, unconfirmed)
    if gaps != json.loads(gaps_file.read_bytes()):
        raise ValueError('receiver gaps differ from the original NetLog and SDK evidence')
    stream = json.loads((cell/f'score-stream{suffix}.json').read_bytes())
    for name, wanted in stream['inputs_sha256'].items():
        if digest(cell/name) != wanted:
            raise ValueError(f'changed stream input: {name}')
    trial = json.loads((cell/'probe.log').read_bytes().splitlines()[-1])
    observed, sockets = stamps(cell)
    admissions = {(a['region'], int(a['sessionId'])):a['name'] for a in trial['admissions']}
    if set(sockets) != set(admissions) or len(admissions) != 8 or Counter(admissions.values()) != Counter(
            ['a','b','o','load-0','load-1','load-2','load-3','a']):
        raise ValueError('expected seven original readers and a separate rejoining shooter')
    def key(r):
        return (r['reader'],r['field'],r['revision'],r['recovered'])
    missing = {key(r):r for r in gaps['rows']}
    rows = []
    for r in stream['rows']:
        g = missing.pop(key(r))
        c, p, w = (r[k] for k in ('connection','publication','writer'))
        socket = (c['region'],c['session'])
        if ((g['source'],g['session']) != (c['source'],c['session']) or admissions[socket] != r['reader']
                or socket != (p['region'],int(p['session'])) or w['session'] != c['session']
                or w['stream'] != c['stream'] or w['peer'] != c['udp'][0]):
            raise ValueError('receiver, publication and writer disagree about socket identity')
        accepted, offered = observed[(*socket,p['entity'],p['kind'],p['digest'],p['before_us'],p['after_us'])]
        totals = coverage(g['missing_before_contiguity'], accepted, offered, w['start'])
        if bool(sum(totals.values())) != (g['gap_ms'] > 0):
            raise ValueError('missing byte count disagrees with receipt')
        rows.append(dict(reader=r['reader'], field=r['field'], revision=r['revision'], recovered=r['recovered'],
                         connection=c, score_start=w['start'], accepted_end=accepted, offered_end=offered,
                         gap_ms=g['gap_ms'], bytes=totals))
    if missing:
        raise ValueError('unmatched receiver gaps')
    targets = [r for r in rows if r['field'] == 'target' and not r['recovered']]
    if len(targets) != 144 or len({r['revision'] for r in targets}) != 48:
        raise ValueError('expected 48 ordinary hit revisions delivered to three measured readers')
    return dict(audit_sha256=digest(Path(__file__)), gaps_sha256=digest(gaps_file),
                historical_control=gaps['historical_control'], observations_by_socket=[
                    dict(region=r,session=s,reader=admissions[r,s],score_enqueues=sum(k[:2] == (r,s) for k in observed))
                    for r,s in sorted(admissions)], ordinary_targets=summarize(targets),
                target_by_reader={p:summarize([r for r in targets if r['reader'] == p]) for p in ('a','b','o')},
                recovered_targets=summarize([r for r in rows if r['field'] == 'target' and r['recovered']]),rows=rows)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cell',type=Path)
    parser.add_argument('--unconfirmed',action='store_true')
    args = parser.parse_args()
    print(json.dumps(audit(args.cell,args.unconfirmed),indent=2,allow_nan=False))
