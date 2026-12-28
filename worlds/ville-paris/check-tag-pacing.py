#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare two immutable Paris WebSocket servers on the same S5 sporting course in ABBA order."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def quantiles(values):
    ordered = sorted(values)
    if not ordered:
        return None
    return {name: round(ordered[math.ceil(len(ordered) * q) - 1], 3)
            for name, q in [('p50', .5), ('p95', .95), ('max', 1)]}


def socket_cost(window):
    seconds = (window['end']['elapsedMs'] - window['start']['elapsedMs']) / 1000
    result = dict(seconds=round(seconds, 3))
    for side in ('client', 'server'):
        before = window['start'][side]['counters']
        after = window['end'][side]['counters']
        delta = {k: after[k] - v for k, v in before.items()}
        if min(delta.values()) < 0:
            raise ValueError('TCP socket counter regressed')
        result[side] = dict(**delta, sent_bytes_per_second=round(delta['bytes_sent']/seconds, 2),
                            data_segments_out_per_second=round(delta['data_segs_out']/seconds, 3),
                            sent_bytes_per_data_segment=round(delta['bytes_sent']/delta['data_segs_out'], 3))
    return result


def clean(row):
    return row['namespaceTcpRetransmits'] == 0


def summarize(rows):
    eligible = [r for r in rows if clean(r)]
    return dict(rounds=len(rows), clean=len(eligible),
                action_ms=quantiles(r['actionMs'] for r in rows),
                echo_ms=quantiles(r['rttMs'] for r in rows),
                clean_socket_srtt_ms=quantiles(r['socketSrttMs'] for r in eligible),
                clean_action_ms=quantiles(r['actionMs'] for r in eligible),
                clean_excess_ms=quantiles(r['actionMs']-r['socketSrttMs'] for r in eligible),
                clean_within_two_ticks=sum(r['actionMs'] <= r['socketSrttMs']+2000/30 for r in eligible),
                known_changes=sum(r.get('expectedAtCommit', r['expected']) != r['expected'] for r in rows))


def process(receipts, names):
    traces = {}
    result = {'cells': {}}
    for name, raw in zip(names, receipts, strict=True):
        doc = json.loads(raw.read_bytes())
        if not doc['complete'] or len(doc['cells']) != 1 or doc['profile'] != 'S5 netem seed 42':
            raise ValueError(f'Incomplete S5 cell {name}')
        cell, = doc['cells']
        trial = cell['trial']
        if (trial['transport'] != 'websocket' or trial['journalRevision'] != 25 or
                trial['final']['o']['timesTagged'] != 13 or trial['cut']['drops'] <= 0):
            raise ValueError(f'Missing sporting or reconnect control in {name}')
        traces[name] = trial['rounds']
        result['cells'][name] = dict(
            binary=doc['server_sha256'], receipt_sha256=digest(raw),
            stats=summarize(trial['rounds']), socket=socket_cost(trial['tcpWindow']),
            cut_drops=trial['cut']['drops'], range_m=trial['rounds'][0]['rangeM'],
            settled_revision=trial['journalRevision'], target_score=trial['final']['o']['timesTagged'])
    result['pooled'] = {arm: summarize(traces[arm+'1']+traces[arm+'2']) for arm in ('A','B')}
    result['socket_totals'] = {}
    for arm in ('A', 'B'):
        cells = [result['cells'][arm + i]['socket'] for i in ('1', '2')]
        seconds = sum(c['seconds'] for c in cells)
        totals = {'seconds': round(seconds, 3)}
        for side in ('client', 'server'):
            counts = {k: sum(c[side][k] for c in cells) for k in ('bytes_sent', 'bytes_received',
                      'bytes_retrans', 'segs_out', 'segs_in', 'data_segs_out', 'data_segs_in')}
            totals[side] = dict(**counts, sent_bytes_per_second=round(counts['bytes_sent']/seconds, 2),
                                segments_out_per_second=round(counts['segs_out']/seconds, 3),
                                data_segments_out_per_second=round(counts['data_segs_out']/seconds, 3),
                                sent_bytes_per_data_segment=round(counts['bytes_sent']/counts['data_segs_out'], 3))
        result['socket_totals'][arm] = totals
    pairs = []
    for rep in ('1', '2'):
        for a, b in zip(traces['A'+rep], traces['B'+rep], strict=True):
            if a['sequence'] != b['sequence'] or a['expected'] != b['expected']:
                raise ValueError('Compared trials have different actions')
            pairs.append(dict(repetition=rep, sequence=a['sequence'], clean=clean(a) and clean(b),
                              latency_delta_b_minus_a_ms=round(b['actionMs']-a['actionMs'], 3),
                              excess_delta_b_minus_a_ms=round(
                                  (b['actionMs']-b['socketSrttMs'])-(a['actionMs']-a['socketSrttMs']), 3)))
    result['pairs'] = pairs
    clean_pairs = [p for p in pairs if p['clean']]
    result['paired'] = dict(clean_pairs=len(clean_pairs), clean_latency_delta_ms=quantiles(
        p['latency_delta_b_minus_a_ms'] for p in clean_pairs), clean_excess_delta_ms=quantiles(
        p['excess_delta_b_minus_a_ms'] for p in clean_pairs),
        clean_faster=sum(p['latency_delta_b_minus_a_ms']<0 for p in clean_pairs))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('manifest','default_server','variant_server','issuer','output'):
        parser.add_argument(name, type=Path)
    parser.add_argument('--sdk-root', type=Path, default=HERE.parents[1])
    parser.add_argument('--summarize-only', action='store_true', help='Recheck the existing four receipts')
    args = parser.parse_args()
    names = ('A1','B1','B2','A2')
    args.output.mkdir(parents=True, exist_ok=True)
    baseline, variant = digest(args.default_server), digest(args.variant_server)
    if baseline == variant:
        raise ValueError('A and B must be distinct builds')
    receipts = []
    for name in names:
        path = args.output/name
        exe = args.default_server if name.startswith('A') else args.variant_server
        if not args.summarize_only:
            print(f'{name} {digest(exe)}', flush=True)
            subprocess.run([sys.executable, HERE/'check-tag-wire.py',args.manifest,exe,args.issuer,path,
                            '--sdk-root',args.sdk_root,'--transports','websocket'], check=True)
        receipt = path/'receipt.json'
        cell = json.loads(receipt.read_bytes())
        if (cell['server_sha256'] != (baseline if name.startswith('A') else variant)
                or cell['inputs']['manifest'] != args.manifest.stem):
            raise ValueError(f'Unexpected binary or manifest in {name}')
        receipts.append(receipt)
    inputs = [json.loads(p.read_bytes()) for p in receipts]
    for field in ('inputs','probe_sha256','sdk_session_sha256','chromium'):
        if any(c[field] != inputs[0][field] for c in inputs[1:]):
            raise ValueError(f'Changing {field} across the ABBA measurement')
    summary = dict(order=list(names), reference=baseline, variant=variant, manifest=args.manifest.stem,
                   **process(receipts,names))
    (args.output/'comparison.json').write_text(json.dumps(summary,indent=2,allow_nan=False)+'\n')
    print(json.dumps({'pooled':summary['pooled'],'paired':summary['paired']},indent=2))


if __name__ == '__main__':
    main()
