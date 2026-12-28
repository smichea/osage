#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Join the first regional/public-FIFO score publication, per-reader enqueue and actual SDK observation."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import re
import runpy

SCORE = runpy.run_path(str(Path(__file__).with_name('check-tag-score.py')))
PEERS = SCORE['PEERS']
DIST = SCORE['distribution']
FIELDS = re.compile(r'(session|entity|kind|digest|before_us|after_us|accepted)=("[^"]*"|\S+)')


def sources(cell):
    events = defaultdict(list)
    rejected = []
    hashed = hashlib.sha256()
    for region, filename in [('A', 'server.log'), ('B', 'target-server.log')]:
        for line in (cell / filename).read_text().splitlines():
            if 'osage_publication:' not in line:
                continue
            v = {k: s.strip('"') for k, s in FIELDS.findall(line)}
            before, after = int(v['before_us']), int(v['after_us'])
            if before > after or v['kind'] not in ('change', 'enter') or v['accepted'] not in ('true', 'false'):
                raise ValueError(f'invalid publication stamp: {line}')
            record = dict(region=region, session=v['session'], entity=v['entity'], digest=v['digest'],
                          kind=v['kind'], before_us=before, after_us=after)
            hashed.update((line+'\n').encode())
            if v['accepted'] == 'false':
                rejected.append(record)
            else:
                events[region, v['entity'], v['digest']].append(record)
    return events, rejected, hashed.hexdigest()


def elapsed(start, stop):
    if start[0] > stop[1]:
        raise ValueError(f'host events in impossible temporal order: {start} then {stop}')
    return [round(max(0, stop[0] - start[1]) / 1000, 3), round((stop[1] - start[0]) / 1000, 3)]


def span(event):
    return [event['before_us'], event['after_us']]


def verified(cell, receipt, recompute):
    recorded = json.loads((cell/receipt).read_bytes())
    actual = recompute(cell)
    # The live QUIC auditor uses tuples for address pairs; JSON encodes them as arrays.
    if json.dumps(actual, sort_keys=True, allow_nan=False) != json.dumps(recorded, sort_keys=True, allow_nan=False):
        raise ValueError(f'{receipt} differs from the original trace and SDK evidence')
    return actual


def audit(cell, unconfirmed_quic=False):
    scores = verified(cell, 'score-latency.json', SCORE['audit'])
    probe = (cell/'probe.log').read_bytes()
    trial = json.loads(probe.splitlines()[-1])
    probe_hash = hashlib.sha256(probe).hexdigest()
    if scores['probe_sha256'] != probe_hash or scores['transport'] != trial['transport']:
        raise ValueError('score timing belongs to a different transport probe')
    regions = {p: ('A' if p == 'a' else 'B') for p in PEERS}
    events, rejected, trace_hash = sources(cell)
    admitted = {(a['region'], a['sessionId']): a['name'] for a in trial['admissions'] if 'sessionId' in a}
    quic = {}
    loss_control = None
    if unconfirmed_quic:
        if trial['transport'] != 'webtransport' or not trial.get('regionalEndpoints'):
            raise ValueError('unconfirmed control replay requires a traced regional WebTransport cell')
        checker = runpy.run_path(str(Path(__file__).with_name('check-tag-quic.py')))
        try:
            checker['audit'](cell)
        except checker['UnconfirmedLossControl'] as error:
            loss_control = str(error)
        else:
            raise ValueError('QUIC positive control succeeded, use the qualified audit')
    elif trial['transport'] == 'webtransport' and ((cell/'netlog.json').exists() or (cell/'score-delivery.json').exists()):
        quic_audit = runpy.run_path(str(Path(__file__).with_name('check-score-delivery.py')))['audit']
        delivery = verified(cell, 'score-delivery.json', quic_audit)
        if delivery['input_sha256']['probe.log'] != probe_hash:
            raise ValueError('QUIC attribution belongs to a different transport probe')
        quic = {(r['revision'], r['field']): r['exclusions'] for r in delivery['rows']}
    inputs = [r['scoreObservations'] for r in trial['rounds']] + [trial['cut']['cutScoreObservations']]
    rows = []
    for stamps, score in zip(inputs, scores['rows'], strict=True):
        c = score['commit']
        rev = c['revision']
        for field, total in score['post_save_to_sdk_ms'].items():
            reads = {}
            region_first = {}
            fingerprints = set()
            for p in PEERS:
                region = regions[p]
                stamp = stamps[p][field]
                entity = trial['subjects']['a' if field == 'action' else 'b']
                if stamp['entity'] != entity or admitted.get((region, stamp['session'])) != p:
                    raise ValueError(f'wrong reader or score entity for {rev} {field} on {p}')
                digest = hashlib.sha256(bytes(stamp['scoreBytes'])).hexdigest()
                fingerprints.add(digest)
                candidates = events[region, entity, digest]
                matching = [r for r in candidates if r['session'] == stamp['session']]
                if not matching:
                    raise ValueError(f'missing matching FIFO publication for {region}/{p}, {field}/{rev}')
                first = min(candidates, key=lambda r: r['before_us'])
                publication = min(matching, key=lambda r: r['before_us'])
                region_first[region] = dict(first=first, commit_to_region_ms=elapsed([c['committed_us']]*2, span(first)))
                sdk = [(stamp['beforeApplyMs']-1)*1000, (stamp['afterReadMs']+1)*1000]
                reads[p] = dict(publication=publication, sdk_read_us=sdk, matching_enqueues=len(matching),
                                region_to_socket_ms=elapsed(span(first), span(publication)) if first != publication else [0., 0.],
                                commit_to_socket_ms=elapsed([c['committed_us']]*2, span(publication)),
                                socket_to_sdk_ms=elapsed(span(publication), sdk))
            if len(fingerprints) != 1:
                raise ValueError(f'PUBLIC component differs between readers for {field}/{rev}')
            causes = quic[rev, field] if quic and not score['recovered'] else None
            tcp = score['envelope_tcp_retransmits']
            quiet = not any(causes.values()) if causes is not None else (tcp == 0 if tcp is not None else None)
            last = [p for p in PEERS if total[p][1] >= max(v[0] for v in total.values())]
            a, b = (span(region_first[side]['first']) for side in ('A', 'B'))
            skew = [round((b[0] - a[1])/1000, 3), round((b[1] - a[0])/1000, 3)]
            rows.append(dict(revision=rev, commit=c, field=field, first_B_minus_A_ms=skew, recovered=score['recovered'], all_connections_quiet=quiet,
                             quic_exclusions=causes, namespace_tcp_retransmits=tcp, possible_last=last,
                             regions=region_first, readers=reads, commit_to_sdk_ms=total))
    summary = {}
    for field in ('action', 'target'):
        regular = [r for r in rows if r['field'] == field and not r['recovered']]
        parts = {}
        for group, sample in [('all', regular), ('all_connections_quiet', [r for r in regular if r['all_connections_quiet']])]:
            part = dict(n=len(sample))
            if sample:
                part.update(first_B_minus_A_ms=DIST([r['first_B_minus_A_ms'] for r in sample]),
                            commit_to_first_region_ms={s: DIST([r['regions'][s]['commit_to_region_ms'] for r in sample])
                                                        for s in ('A', 'B')},
                            enqueue_to_sdk_ms={p: DIST([r['readers'][p]['socket_to_sdk_ms'] for r in sample]) for p in PEERS},
                            commit_to_last_reader_ms=DIST([[max(v[i] for v in r['commit_to_sdk_ms'].values())
                                                            for i in (0, 1)] for r in sample]),
                            possible_last_counts=dict(Counter('/'.join(r['possible_last']) for r in sample)))
                # Browser millisecond brackets can tie. Bound the delay of whichever reader finished last.
                for stage in ('commit_to_socket_ms', 'socket_to_sdk_ms'):
                    bounds = [[min(r['readers'][p][stage][0] for p in r['possible_last']),
                               max(r['readers'][p][stage][1] for p in r['possible_last'])] for r in sample]
                    part['last_reader_' + stage] = DIST(bounds)
            parts[group] = part
        if loss_control:
            del parts['all_connections_quiet']
        summary[field] = parts
    result = dict(trace_sha256=trace_hash, probe_sha256=probe_hash, transport=trial['transport'], summary=summary, rows=rows,
                rejected_enqueues=rejected, scope='Public reliable FIFO acceptance, bracketed by the session router. '
                'Original regional publication and later socket snapshots are distinguished by region, session, entity and exact component digest.')

    if loss_control:
        result['unconfirmed_quic_control'] = loss_control
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cell', type=Path)
    parser.add_argument('--unconfirmed-quic', action='store_true', help='Retain raw score timing only when the original QUIC loss control fails')
    args = parser.parse_args()
    print(json.dumps(audit(args.cell, args.unconfirmed_quic), indent=2, allow_nan=False))
