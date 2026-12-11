#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Pair a durable regional scoreboard replacement with the first OSAGE SDK score on each measured socket."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re

FIELDS = re.compile(r'(region|epoch|actor|sequence|tick|revision|save_begin_us|committed_us)=([^\s]+)')
PEERS = ('a', 'b', 'o')


def observed(timestamp, commit):
    # Date.now() and Rust SystemTime on this Linux host share CLOCK_REALTIME. Expand the integer-ms
    # browser bracket by a full millisecond on each side so timer precision cannot narrow the result.
    low = timestamp['beforeApplyMs']
    high = timestamp['afterReadMs']
    if high < low or any(type(t) is not int for t in (low, high)):
        raise ValueError('invalid wall-clock bracket around SDK application')
    if not low - 100 <= timestamp['startOfCallbackMs'] <= high + 2:
        raise ValueError('browser wall clock and monotonic callback timestamp disagree')
    after = commit['committed_us']/1000
    if high + 1 < after:
        raise ValueError('score appeared before its durable replacement')
    return [round(max(0, low - 1 - after), 3), round(high + 1 - after, 3)]


def distribution(values):
    if not values:
        raise ValueError('expected at least one paired observation')
    return {label:[sorted(v[edge] for v in values)[math.ceil(len(values)*q)-1] for edge in (0,1)]
            for label,q in [('p50',.5),('p95',.95),('max',1)]}


def audit(cell):
    probe = cell/'probe.log'
    trial = json.loads(probe.read_text().splitlines()[-1])
    traces = {}
    hashed = hashlib.sha256()
    for region, file in [('A','server.log'),('B','target-server.log')]:
        for line in (cell/file).read_text().splitlines():
            if 'osage_tag_commit:' not in line:
                continue
            fields = dict(FIELDS.findall(line))
            if fields.pop('region') != region:
                raise ValueError('commit trace emitted by the wrong region')
            record = {k:int(v) for k,v in fields.items()}
            rev = record['revision']
            if rev in traces or record['save_begin_us'] > record['committed_us']:
                raise ValueError('duplicate scoreboard commit or regressing host clock')
            traces[rev] = dict(**record,region=region)
            hashed.update((line+'\n').encode())
    rows = []
    cut = trial['cut']
    for cut_retry, row, stamps in [
        *((False,r,r['scoreObservations']) for r in trial['rounds']),
        (True,trial['retry']['answer'],cut['cutScoreObservations']),
    ]:
        commit = traces.get(row['revision'])
        if not commit or [commit[k] for k in ('region','epoch','actor','sequence','tick')] != [
                'A',row['epoch'],int(trial['subjects']['a']),row['sequence'],row['commitTick']]:
            raise ValueError(f"cannot bind SDK revision {row['revision']} to one original durable commit")
        fields = (['target'] if cut_retry else ['action','target']) if row['decision'] == 1 else ['action']
        timers = {field:{p:observed(stamps[p][field],commit) for p in PEERS} for field in fields}
        rows.append(dict(commit=commit, save_window_ms=round((commit['committed_us']-commit['save_begin_us'])/1000,3),
                         decision=row['decision'], recovered=cut_retry,
                         envelope_tcp_retransmits=row.get('scoreEnvelopeTcpRetransmits'), post_save_to_sdk_ms=timers))
    if len(rows) != len(traces) or len({r['commit']['revision'] for r in rows}) != len(rows):
        raise ValueError('unpaired fresh scoreboard revision')
    stats = {}
    for field in ('action','target'):
        regular = [r['post_save_to_sdk_ms'][field] for r in rows if not r['recovered'] and field in r['post_save_to_sdk_ms']]
        stats[field] = {'n':len(regular), **{p:distribution([r[p] for r in regular]) for p in PEERS}}
        if trial['transport'] == 'websocket':
            for clean,label in [(True,'tcp_envelope_clean'),(False,'tcp_envelope_retransmitted')]:
                selected = [r['post_save_to_sdk_ms'][field] for r in rows if not r['recovered'] and
                            field in r['post_save_to_sdk_ms'] and r['envelope_tcp_retransmits'] is not None and
                            (r['envelope_tcp_retransmits'] == 0) == clean]
                stats[field][label] = {'n':len(selected),**({p:distribution([r[p] for r in selected])
                                                             for p in PEERS} if selected else {})}
    return dict(transport=trial['transport'],source_commit_lines_sha256=hashed.hexdigest(),
                probe_sha256=hashlib.sha256(probe.read_bytes()).hexdigest(),
                timing='Same Linux wall clock. Post-directory-fsync timestamp under the score lock to SDK World.apply / TagPlayer read; conservative millisecond bounds. Add save_window_ms to the upper endpoint to bound the actual durability point during save.',
                summary=stats, rows=rows)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cell',type=Path)
    print(json.dumps(audit(parser.parse_args().cell),indent=2,allow_nan=False))
