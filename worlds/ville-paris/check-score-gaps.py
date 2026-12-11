#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Identify the application bytes missing ahead of each complete regional score in Chromium."""
import argparse
from bisect import bisect_right
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import runpy

HERE = Path(__file__).parent
QUIC = runpy.run_path(str(HERE/'check-tag-quic.py'))
BROWSER = runpy.run_path(str(HERE/'check-score-browser.py'))
CLASSES = {'welcome', 'pose-absolute', 'pose-suffix', 'snapshot', 'other'}


def missing(ranges, end):
    """Complement of ordered merged ranges on [0, end)."""
    result = []
    cursor = 0
    for start, stop in ranges:
        if start >= end:
            break
        if cursor < start:
            result.append((cursor, start))
        cursor = max(cursor, stop)
    if cursor < end:
        result.append((cursor, end))
    return result


class FrameClasses:
    def __init__(self, runs, welcome_end):
        self.ends = []
        self.names = []
        for end, name in runs:
            if (type(end) is not int or end <= (self.ends[-1] if self.ends else 0) or name not in CLASSES
                    or self.names and name == self.names[-1]):
                raise ValueError('invalid application frame class or decreasing byte offset')
            self.ends.append(end)
            self.names.append(name)
        if not runs or list(runs[0]) != [welcome_end, 'welcome'] or 'welcome' in self.names[1:]:
            raise ValueError('application offset map does not begin with this session’s Welcome')

    def check_admission(self, admission):
        totals = Counter()
        start = 0
        for end, name in zip(self.ends, self.names):
            totals[name] += end-start
            start = end
        counted = {k:v['bytes'] for k,v in admission['wireCounts'].items()}
        if dict(totals) != counted or start != admission['wireEnd']:
            raise ValueError('browser class ranges and independent per-message counts disagree')
        if totals['pose-suffix'] and not admission['negotiatedSuffix']:
            raise ValueError('compact frame on an absolute-format session')

    def split(self, gaps):
        pieces = []
        for start, stop in gaps:
            if start < 0 or not start < stop <= self.ends[-1]:
                raise ValueError('missing bytes outside the browser frame map')
            index = bisect_right(self.ends, start)
            while start < stop:
                end = min(stop, self.ends[index])
                pieces.append([start, end, self.names[index]])
                start = end
                index += 1
        return pieces


def received_at(events, times):
    """Keep coverage just before and after each requested millisecond, including tied packets."""
    events = sorted((t, span) for t, ranges in events for span in ranges if span[0] < span[1])
    i = 0
    spans = []
    snapshots = {}
    for t in sorted(set(times)):
        for inclusive in (False, True):
            while i < len(events) and (events[i][0] < t or inclusive and events[i][0] == t):
                spans = QUIC['merged']([*spans, events[i][1]])
                i += 1
            snapshots[t, inclusive] = spans
    return snapshots


def classify(row, snapshots, classes):
    start, end = row['writer']['start'], row['writer']['end']
    complete, contiguous = (row['netlog'][k] for k in ('complete_ms', 'contiguous_ms'))
    # Recheck both boundaries on the raw receiver stream, including all earlier bytes.
    whole = lambda t, incl: QUIC['overlap'](snapshots[t, incl], [(start, end)]) == end-start
    if (not 0 <= start < end <= classes.ends[-1] or complete > contiguous
            or whole(complete, False) or not whole(complete, True)
            or missing(snapshots[contiguous, True], end) or not missing(snapshots[contiguous, False], end)):
        raise ValueError('recorded score or contiguous time disagrees with receiver bytes')
    initial = classes.split(missing(snapshots[complete, True], start))
    final = classes.split(missing(snapshots[contiguous, False], start)) if contiguous > complete else []
    if bool(initial) != (contiguous > complete) or bool(final) != bool(initial):
        raise ValueError('gap duration and missing prefix coverage disagree')
    return dict(revision=row['revision'], field=row['field'], reader=row['reader'],
                recovered=row['recovered'], session=row['connection']['session'], source=row['connection']['source'],
                complete_ms=complete, contiguous_ms=contiguous, gap_ms=contiguous-complete,
                missing_at_score_completion=initial, missing_before_contiguity=final)


def summarize(rows):
    initial_bytes, final_bytes = Counter(), Counter()
    delayed = [row for row in rows if row['gap_ms']]
    pose_only = mixed = 0
    for row in delayed:
        kinds = set()
        for a, b, kind in row['missing_at_score_completion']:
            initial_bytes[kind] += b-a
        for a, b, kind in row['missing_before_contiguity']:
            kinds.add(kind)
            final_bytes[kind] += b-a
        poses = {'pose-absolute', 'pose-suffix'}
        if kinds <= poses:
            pose_only += 1
        elif kinds & poses:
            mixed += 1
    return dict(observations=len(rows), delayed=len(delayed), final_gap_pose_only=pose_only,
                final_gap_mixed=mixed, final_gap_other_only=len(delayed)-pose_only-mixed,
                initial_missing_bytes=dict(initial_bytes), final_missing_bytes=dict(final_bytes))


def audit(cell, unconfirmed=False):
    name = 'score-stream-unconfirmed.json' if unconfirmed else 'score-stream.json'
    stream_bytes = (cell/name).read_bytes()
    stream = json.loads(stream_bytes)
    # Reuse the SDK auditor's one-to-one binding of revisions, entities, component bytes and offsets.
    browser = BROWSER['audit'](cell, unconfirmed)
    browser_path = cell / ('score-browser-unconfirmed.json' if unconfirmed else 'score-browser.json')
    if browser != json.loads(browser_path.read_bytes()):
        raise ValueError('stored SDK observations differ from the reconstructed receipt')
    if QUIC['digest'](cell/'netlog.json') != stream['inputs_sha256']['netlog.json']:
        raise ValueError('netlog.json belongs to another stream receipt')
    trial = json.loads((cell/'probe.log').read_bytes().splitlines()[-1])
    doc = json.loads((cell/'netlog.json').read_bytes())
    connections = defaultdict(list)
    for row in stream['rows']:
        c = row['connection']
        connections[c['region'], c['session'], row['reader'], c['source']].append(row)
    result = []
    for (region, session, reader, source), rows in connections.items():
        admissions = [a for a in trial['admissions'] if a.get('sessionId') == str(session)
                      and a['name'] == reader and a['region'] == region]
        if len(admissions) != 1:
            raise ValueError('ambiguous SDK admission for receiver')
        connection = rows[0]['connection']
        client = QUIC['decode_client_session'](doc, source, trial['regionalEndpoints'][region])
        if list(client['endpoint']) != connection['udp'] or connection['stream'] != QUIC['GAME_STREAM']:
            raise ValueError('wrong Chromium endpoint or stream')
        classes = FrameClasses(admissions[0]['reliableClasses'], connection['welcome_end'])
        classes.check_admission(admissions[0])
        snapshots = received_at(client['received'], (row['netlog'][k] for row in rows
                                                    for k in ('complete_ms', 'contiguous_ms')))
        result.extend(classify(row, snapshots, classes) for row in rows)
    targets = [r for r in result if r['field'] == 'target' and not r['recovered']]
    control = 'unconfirmed' if unconfirmed else 'qualified'
    if stream['historical_control'] != control:
        raise ValueError('transport control status disagrees with the selected receipt')
    return dict(stream_sha256=hashlib.sha256(stream_bytes).hexdigest(), historical_control=control,
                target_summary=summarize(targets),
                target_by_reader={p: summarize([r for r in targets if r['reader'] == p]) for p in ('a','b','o')},
                rows=result)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cell', type=Path)
    parser.add_argument('--unconfirmed', action='store_true')
    args = parser.parse_args()
    print(json.dumps(audit(args.cell, args.unconfirmed), indent=2, allow_nan=False))
