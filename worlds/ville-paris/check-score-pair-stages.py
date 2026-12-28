#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Replay every target hit from transport write through Quinn range construction and Chromium receipt."""
import argparse
from collections import Counter
import json
import math
from pathlib import Path
import runpy

PACKETS = runpy.run_path(str(Path(__file__).with_name('check-score-pair-packets.py')))
digest = PACKETS['QUIC']['digest']
GUARD = PACKETS['QUIC']['GUARD_MS']
delta = PACKETS['CHANNEL']['STREAM']['delta']
CELLS = ('control-1', 'group-1', 'control-2', 'group-2')


def emissions(send, seen, lo, hi):
    """Constrain repetitions against the first *own-byte* receipt, including partial overlaps."""
    counts = [0] * (hi - lo)
    first = [None] * (hi - lo)
    result = []
    for when, _, start, end in send:
        a, b = max(start, lo), min(end, hi)
        if a >= b:
            continue
        # Counts are byte copies. A third emission is another copy of the same byte.
        bins = Counter()
        for byte in range(a, b):
            arrival = seen[byte][2]
            index = byte - lo
            if counts[index]:
                if when < arrival - GUARD:
                    bins['certain_before'] += 1
                elif when <= arrival + GUARD:
                    bins['order_unknown'] += 1
                else:
                    bins['certain_after'] += 1
            else:
                if when > arrival + GUARD:
                    raise ValueError('first Quinn construction after first receipt outside clock guard')
                first[index] = when
            counts[index] += 1
        result.append(dict(at_ms=when, stream=[start, end], overlap=[a, b], repeats=dict(bins)))
    if None in first:
        raise ValueError('uncovered bytes in first Quinn construction')
    return first, result


def completing_copy(first, events, seen, lo, mid, hi):
    """Bound elapsed time for the target bytes first received in its completing Chromium frame."""
    end_frame, _, arrival = max(seen[mid:hi], key=lambda obs: obs[0])
    bounds = []
    counts = []
    for byte in range(mid, hi):
        if seen[byte][0] != end_frame:
            continue
        candidates = [e['at_ms'] for e in events
                      if e['overlap'][0] <= byte < e['overlap'][1] and e['at_ms'] <= arrival+GUARD]
        if not candidates or min(candidates) != first[byte-lo]:
            raise ValueError('no possible source for a completing target byte')
        bounds.append((max(0, arrival-GUARD-max(candidates)), arrival+GUARD-min(candidates)))
        counts.append(len(candidates))
    return [round(min(v[0] for v in bounds),3), round(max(v[1] for v in bounds),3)], [min(counts), max(counts)]


def prefix(seen, lo, mid, hi):
    target = max(seen[mid:hi], key=lambda obs: obs[0])
    release = max(seen[:hi], key=lambda obs: obs[0])
    if target == release:
        return dict(last_range='target', wait_ms=0, bound_ms=[0, 0], packet_order='same')
    earlier = [i for i in range(mid) if seen[i][0] == release[0]]
    parts = sorted({'earlier' if i < lo else 'action' for i in earlier})
    if not parts:
        raise ValueError('contiguous prefix lacks an identified dependency')
    gap = release[2] - target[2]
    if gap < 0:
        raise ValueError('NetLog times decreased in file order')
    order = 'lower_later' if release[1] < target[1] else 'higher_later' if release[1] > target[1] else 'same'
    return dict(last_range='+'.join(parts), wait_ms=gap, bound_ms=[max(0, gap-1), gap+1], packet_order=order,
                target_packet=target[1], release_packet=release[1])


def rank_bounds(values):
    """Inclusive rank among possibly overlapping intervals; rank 1 means slowest."""
    return {k: [1 + sum(a > hi for j, (a, _) in values.items() if j != k),
                1 + sum(b >= lo for j, (_, b) in values.items() if j != k)]
            for k, (lo, hi) in values.items()}


def stats(rows, key):
    if not rows:
        return {}
    vals = [r['ms'][key] for r in rows]
    return {label: [sorted(v[i] for v in vals)[math.ceil(len(vals)*p)-1] for i in range(2)]
            for label, p in [('p50', .5), ('p95', .95), ('max', 1)]}


def audit(cell, grouped, saved):
    path = cell/'webtransport'
    if saved['channel_sha256'] != digest(path/'score-channel.json') or saved['receipt_sha256'] != digest(cell/'receipt.json'):
        raise ValueError('cell differs from the comparison')
    packets, stream = PACKETS['replay'](path)
    if any(a[0] > b[0] for a, b in zip(stream['send'], stream['send'][1:])):
        raise ValueError('Quinn timestamps decrease on the bound stream')
    packet_file = cell/'packets.json'
    if packets != json.loads(packet_file.read_bytes()):
        raise ValueError('first authenticated packet audit changed')
    seen = stream['seen']
    rows = []
    for pair in packets['pairs']:
        revision = pair['revision']
        lo, mid, hi = pair['stream_offsets']
        stamps = stream['states']
        action, target = [stamps[revision, field] for field in ('action', 'target')]
        writers = [stream['writer'][r['start'], r['end']] for r in (action, target)]
        aw, tw = [w['before_us']/1000 for w in writers]
        if (not all(w['accepted']=='true' for w in writers) or pair['shared_write'] != grouped or
                (grouped and (aw != tw or writers[0]['lookup'] != 'tick_group'))):
            raise ValueError('writer did not follow selected policy')
        first, events = emissions(stream['send'], seen, lo, hi)
        target_first, target_first_full = min(first[mid-lo:]), max(first[mid-lo:])
        if min(first[:mid-lo]) < aw-.002 or target_first < tw-.002:
            raise ValueError('first Quinn record precedes entry to its own write')
        copy_bounds, candidate_counts = completing_copy(first, events, seen, lo, mid, hi)
        complete = max(v[2] for v in seen[mid:hi])
        contiguous = max(v[2] for v in seen[:hi])
        dependency = prefix(seen, lo, mid, hi)
        if dependency['wait_ms'] != target['prefix_wait_ms'] or delta(tw, contiguous, GUARD) != target['write_to_contiguous_ms']:
            raise ValueError('stage bounds disagree with independent score-channel oracle')
        totals = Counter()
        for event in events:
            totals.update(event['repeats'])
        kind = ('certain_repeat' if totals['certain_before'] else
                'possible_repeat' if totals['order_unknown'] else 'no_repeat_before_receipt')
        ms = dict(commit_to_sdk=target['commit_to_sdk_ms'], commit_to_target_write=[target['commit_to_write_ms']]*2,
                  action_write_to_target_write=delta(aw, tw), pair_start_to_first=delta(aw, min(first)),
                  pair_start_to_first_full=delta(aw, max(first)),
                  target_write_call=delta(tw, writers[1]['after_us']/1000),
                  target_write_return_to_first=delta(writers[1]['after_us']/1000, target_first),
                  completing_copy_to_receipt=copy_bounds,
                  target_write_to_first=delta(tw, target_first), target_write_to_first_full=delta(tw, target_first_full),
                  target_first_full_to_complete=delta(target_first_full, complete, GUARD),
                  target_complete_to_contiguous=dependency['bound_ms'], target_write_to_contiguous=target['write_to_contiguous_ms'],
                  contiguous_to_sdk=target['contiguous_to_world_ms'])
        rows.append(dict(revision=revision, offsets=[lo, mid, hi], target_write_us=writers[1]['before_us'], ms=ms,
                         completing_byte_candidate_counts=candidate_counts, copy_class=kind, repeated_bytes=dict(totals), prefix=dependency, emissions=events,
                         first_receive_packets=pair['first_receive_packets']))
    if len(rows)!=48 or len({r['revision'] for r in rows})!=48:
        raise ValueError('expected 48 distinct scoring hits')
    for stage in ('commit_to_sdk','target_write_to_first','target_first_full_to_complete','target_write_to_contiguous'):
        ranks=rank_bounds({r['revision']:r['ms'][stage] for r in rows})
        for r in rows:
            r.setdefault('ranks',{})[stage]=ranks[r['revision']]
    summary={}
    for group in ('all','no_repeat_before_receipt','certain_repeat','possible_repeat'):
        subset = rows if group=='all' else [r for r in rows if r['copy_class']==group]
        summary[group] = dict(n=len(subset),stages={s:stats(subset,s) for s in rows[0]['ms']},
                              positive_prefix_waits=sum(r['prefix']['wait_ms']>0 for r in subset))
    return dict(session=packets['target_session'], source=packets['netlog_source'], stream=packets['stream'],
                handle=packets['quinn_handle'], source_sha256=packets['source_sha256'],
                packet_audit_sha256=digest(packet_file), summary=summary, rows=rows)


def compare(root):
    original=json.loads((root/'comparison.json').read_bytes())
    if list(original['cells'])!=list(CELLS):
        raise ValueError('expected four alternating tick-group cells')
    cells={name:audit(root/name, name.startswith('group'), original['cells'][name]) for name in CELLS}
    expected=[revision for revision, decision, _ in original['outcomes'] if decision==1]
    if any([r['revision'] for r in c['rows']] != expected for c in cells.values()):
        raise ValueError('different target hits between cells')
    return dict(comparison_sha256=digest(root/'comparison.json'), oracle_sha256=digest(Path(__file__)),
                clock_guard_ms=GUARD, cells=cells)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root',type=Path)
    print(json.dumps(compare(parser.parse_args().root),indent=2,allow_nan=False))
