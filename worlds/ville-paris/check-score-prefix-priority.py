#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check whether the final missing prefix bytes already had STREAM offsets before a score was available."""
import argparse
from bisect import bisect_left
from collections import Counter
import json
from pathlib import Path
import runpy

STREAM = runpy.run_path(str(Path(__file__).with_name('check-score-stream.py')))
QUIC = STREAM['QUIC']
GUARD = STREAM['GUARD']


def framed_before(sent, start, end, at_ms):
    # Repeated copies can cover the same byte. Count each byte once even across partial or coalesced frames.
    frames = sent.cover(start, end)['frames']
    early = QUIC['merged'](f['matching'] for f in frames if f['at_ms'] < at_ms - GUARD)
    return sum(b-a for a,b in early)


class AssignedPrefix:
    """A higher observed offset on this append-only stream fixes the positions of all lower bytes."""
    def __init__(self, sent, writes):
        observations = [(at, end) for _, end, at in sent.frames]
        observations.extend((w['after_us']/1000, w['end']) for w in writes if w['accepted'] == 'true')
        self.times = []
        self.ends = []
        for at, end in sorted(observations):
            if not self.ends or end > self.ends[-1]:
                self.times.append(at)
                self.ends.append(end)

    def before(self, time_ms):
        i = bisect_left(self.times, time_ms-GUARD)
        return self.ends[i-1] if i else 0


def audit(cell, unconfirmed=False):
    suffix = '-unconfirmed' if unconfirmed else ''
    gaps = json.loads((cell/f'score-gaps{suffix}.json').read_bytes())
    path = cell/f'score-stream{suffix}.json'
    if gaps['stream_sha256'] != QUIC['digest'](path):
        raise ValueError('missing byte ranges refer to another stream receipt')
    stream = json.loads(path.read_bytes())
    for name, digest in stream['inputs_sha256'].items():
        if QUIC['digest'](cell/name) != digest:
            raise ValueError(f'changed transport input {name}')
    trial = json.loads((cell/'probe.log').read_bytes().splitlines()[-1])
    doc = json.loads((cell/'netlog.json').read_bytes())
    scores = STREAM['PUBLIC']['SCORE']['audit'](cell)
    commits = {row['commit']['revision']: row['commit']['committed_us'] for row in scores['rows']}
    original = {r['reader']:r['connection'] for r in stream['rows'] if not r['recovered']}
    sessions = STREAM['sessions'](cell, trial, doc, {'connections':original})
    prefixes = {key: AssignedPrefix(sent, writes) for key, (writes, sent, _, _) in sessions.items()}
    index = {(r['reader'],r['revision'],r['field']):r for r in stream['rows']}
    rows = []
    summary = Counter()
    for gap in gaps['rows']:
        if gap['recovered'] or gap['field'] != 'target':
            continue
        summary['observations'] += 1
        pieces = gap['missing_before_contiguity']
        if not pieces:
            continue
        summary['delayed'] += 1
        reader, rev = gap['reader'], gap['revision']
        r = index[reader,rev,'target']
        c = r['connection']
        _, sent, _, identity = sessions[c['region'],c['session']]
        if identity['source'] != gap['source'] or identity['stream'] != c['stream'] or c['session'] != gap['session']:
            raise ValueError('earlier STREAM bytes belong to a different socket')
        commit = commits[rev]/1000
        enqueue = r['publication']['before_us']/1000
        if commit > enqueue:
            raise ValueError('publication before durable commit')
        prefix = prefixes[c['region'],c['session']]
        counts = Counter()
        for a,b,_ in pieces:
            counts['final_gap_bytes'] += b-a
            counts['framed_before_commit'] += framed_before(sent, a, b, commit)
            counts['framed_before_enqueue'] += framed_before(sent, a, b, enqueue)
            counts['assigned_before_commit'] += max(0, min(b, prefix.before(commit))-a)
            counts['assigned_before_enqueue'] += max(0, min(b, prefix.before(enqueue))-a)
        for stage in ('framed_before_commit','framed_before_enqueue','assigned_before_commit','assigned_before_enqueue'):
            summary[stage+'_part_or_all'] += int(counts[stage] > 0)
            summary[stage+'_all'] += int(counts[stage] == counts['final_gap_bytes'])
        summary.update(counts)
        rows.append(dict(reader=reader, revision=rev, source=gap['source'], **counts))
    return dict(historical_control=gaps['historical_control'], guard_ms=GUARD,
                gaps_sha256=QUIC['digest'](cell/f'score-gaps{suffix}.json'),
                audit_sha256=QUIC['digest'](Path(__file__)), summary=summary, rows=rows)


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cell', type=Path)
    parser.add_argument('--unconfirmed', action='store_true')
    args = parser.parse_args()
    print(json.dumps(audit(args.cell, args.unconfirmed), indent=2, allow_nan=False))
