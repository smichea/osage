#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Join a verified WebTransport score stream to its typed SDK read and next browser frame callback."""
import argparse
from collections import defaultdict
import hashlib
import json
import math
from pathlib import Path


def browser_stages(stamp):
    frame = stamp['reliableFrame']
    read, decoded = frame['readUnixMs'], frame['decodedUnixMs']
    callback, dom = stamp['startOfCallbackMs'], stamp['domAppliedUnixMs']
    raf = stamp.get('firstRafUnixMs')
    if (not all(math.isfinite(x) for x in (read, decoded, callback, dom))
            or not read <= decoded <= callback <= dom):
        raise ValueError('SDK and DOM stages out of order on the browser monotonic clock')
    if bool(stamp.get('supersededBeforeRaf')) == (raf is not None):
        raise ValueError('expected exactly one frame outcome')
    start, finish = stamp['beforeApplyMs'], stamp['afterReadMs']
    # Date.now comes from the wall clock, separately sampled at integer milliseconds.
    if not (start <= finish and callback - 3 <= start and finish <= dom + 3):
        raise ValueError('typed world read outside the callback clock bracket')
    stages = {'read_to_decoded': decoded-read, 'decoded_to_callback': callback-decoded,
              'world_apply_and_score_read_wall': finish-start, 'callback_to_dom': dom-callback}
    if raf is not None:
        if not math.isfinite(raf) or raf < dom:
            raise ValueError('animation callback precedes its DOM update')
        stages.update(dom_to_raf=raf-dom, read_to_raf=raf-read)
    return {k: round(v, 3) for k, v in stages.items()}


def audit(cell, unconfirmed=False):
    stream_path = cell / ('score-stream-unconfirmed.json' if unconfirmed else 'score-stream.json')
    stream_bytes = stream_path.read_bytes()
    stream = json.loads(stream_bytes)
    if unconfirmed != (stream.get('historical_control','qualified')=='unconfirmed'):
        raise ValueError('mismatched historical transport qualification')
    probe = (cell / 'probe.log').read_bytes()
    if hashlib.sha256(probe).hexdigest() != stream['inputs_sha256']['probe.log']:
        raise ValueError('stream and browser evidence come from different probes')
    trial = json.loads(probe.splitlines()[-1])
    observations = {r['revision']: r['scoreObservations'] for r in trial['rounds']}
    # The original shooter's entity leaves on reconnect. The target identity survives the cut.
    recovery_revision = trial['rounds'][-1]['revision'] + 1
    observations[recovery_revision] = {p: {'target': pair['target']}
                                      for p, pair in trial['cut']['cutScoreObservations'].items()}
    expected = {(rev, field, reader) for rev, obs in observations.items()
                for reader, pair in obs.items() for field in pair}
    rows = []
    samples = defaultdict(lambda: defaultdict(list))
    for row in stream['rows']:
        rev, field, reader = row['revision'], row['field'], row['reader']
        key = (rev, field, reader)
        if key not in expected:
            raise ValueError(f'unexpected or duplicate stream frame {key}')
        expected.remove(key)
        stamp = observations[rev][reader][field]
        writer = row['writer']
        bound = stamp['reliableFrame']
        if (int(stamp['session']) != row['connection']['session'] or int(stamp['entity']) != writer['entity']
                or (bound['start'], bound['end']) != (writer['start'], writer['end'])
                or hashlib.sha256(bytes(stamp['scoreBytes'])).hexdigest() != writer['digest']):
            raise ValueError(f'browser observed another reliable frame for {key}')
        stages = browser_stages(stamp)
        groups = ['recovery'] if row['recovered'] else ['regular']
        if not row['recovered'] and not unconfirmed:
            groups.append('all_quiet' if row['all_connections_quiet'] else 'some_connection_repeated')
        for group in groups:
            for stage, value in stages.items():
                samples[field, reader, group][stage].append(value)
        rows.append(dict(revision=rev, field=field, reader=reader, session=stamp['session'],
                         superseded=bool(stamp.get('supersededBeforeRaf')), stages_ms=stages))
    if expected:
        raise ValueError(f'missing stream observations: {sorted(expected)[:8]}')
    summary = []
    for (field, reader, group), stages in sorted(samples.items()):
        metrics = {}
        for stage, values in stages.items():
            ordered = sorted(values)
            metrics[stage] = dict(n=len(values), p95=ordered[math.ceil(.95*len(values))-1], max=ordered[-1])
        summary.append(dict(field=field, reader=reader, group=group, stages_ms=metrics))
    return dict(historical_control=stream.get('historical_control','qualified'),stream_sha256=hashlib.sha256(stream_bytes).hexdigest(),
                probe_sha256=stream['inputs_sha256']['probe.log'], summary=summary, rows=rows)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cell', type=Path)
    parser.add_argument('--unconfirmed-quic',action='store_true')
    args=parser.parse_args()
    print(json.dumps(audit(args.cell,args.unconfirmed_quic), indent=2, allow_nan=False))
