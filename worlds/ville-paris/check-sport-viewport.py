#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare four S5 sporting viewport receipts in absolute, compact, compact, absolute order."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import struct


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def percentile(values, fraction):
    return sorted(values)[math.ceil(len(values) * fraction) - 1]


def check_cell(directory, expected_format):
    receipt = directory / 'receipt.json'
    data = json.loads(receipt.read_bytes())
    assert data['complete'] and data['profile'] == 'S5 netem seed 42'
    assert len(data['cells']) == 1 and data['page_frame_window'] == expected_format
    trial = data['cells'][0]['trial']
    clear, blocked = trial['clear'], trial['blocked']
    for attempt, decision in ((clear, '1'), (blocked, '2')):
        assert attempt['shot']['trusted'] and attempt['shot']['sameSocket']
        assert attempt['ui']['decision'] == decision and attempt['shot']['answer']['status'] == 1
        assert 99.8 <= attempt['shot']['frame']['distance'] <= 100
    assert clear['shot']['session'] == blocked['shot']['session']
    win = trial['renderWindow']
    assert len(win['pages']) == 1 and win['format'] == expected_format
    page, = win['pages']
    rows = page['rows']
    assert all(r['visible'] and (r['width'], r['height']) == (1280, 720) and r['calls'] > 0 for r in rows)
    assert win['end'] - win['start'] >= 7900 and win['start'] <= rows[0]['at'] < rows[-1]['at'] <= win['end']
    assert len({r['tick'] for r in rows if r['meshes'] and r['tick'] > 0}) >= 5
    delta = [b['at'] - a['at'] for a, b in zip(rows, rows[1:])]
    assert len(delta) >= 9 and min(delta) > 0
    assert len({tuple(r['eye']) for r in rows}) == 1, 'camera moved during capture'
    interval = percentile(delta, .95)
    assert interval == page['summary']['intervalP95Ms']
    shot = directory / trial['transport'] / 'frame-window.png'
    assert digest(shot) == win['screenshotSha256'] and struct.unpack('>II', shot.read_bytes()[16:24]) == (1280, 720)

    before, after = win['wireBefore'][0], win['wireAfter'][0]
    compact = expected_format == 'single-compact'
    assert (after['display'] in after['selected']) == compact
    assert before['session'] == after['session'] == clear['shot']['session']
    field = 'componentSuffix' if compact else 'componentChanged'
    received = after['wireForActor'][field] - before['wireForActor'][field]
    assert received > 0
    if not compact:
        assert after['wireForActor']['componentSuffix'] == 0
    for kind in ('target', 'observer'):
        b, a = win[kind + 'Before'], win[kind + 'After']
        assert not a['closed'] and b['session'] == a['session'] and b['messages'] < a['messages']
        assert a['transport'] == after['transport'] == trial['transport'] and not a['selected']
    assert win['observerBefore']['tick'] < win['observerAfter']['tick']
    assert win['observerAfter']['session'] != win['targetAfter']['session']
    assert str(win['targetAfter']['score'][1]) == win['observerAfter']['revision'] == clear['ui']['revision']

    cpu = win['cpu']
    assert cpu['timeDomain'] == 'threadTicks'
    assert cpu['before']['latestMs'] <= win['start'] < win['end'] <= cpu['after']['earliestMs']
    cpu_ms = {k: (v - cpu['before']['seconds'][k]) * 1000 for k, v in cpu['after']['seconds'].items()}
    assert cpu_ms == win['mainThreadMs'] and all(v >= 0 for v in cpu_ms.values())
    gpu = win['gpu']
    samples = gpu['samples']
    assert gpu['issued'] == len(samples) + gpu['disjoint'] + gpu['unresolved']
    assert gpu['issued'] + gpu['conflicts'] == (len(rows) if gpu['supported'] else 0)
    assert len({s['index'] for s in samples}) == len(samples)
    assert all(0 <= s['index'] < len(rows) and math.isfinite(s['ms']) and s['ms'] >= 0 for s in samples)

    pins = {k: data[k] for k in ('server_sha256', 'sdk_session_sha256', 'chromium', 'inputs', 'profile',
                                 'probe_sha256', 'walk_probe_sha256', 'viewport_profile_sha256', 'frame_probe_sha256',
                                 'page_format_probe_sha256', 'page_sources_sha256', 'page_gpu')}
    pins.update(renderer=page['renderer'], resources=win['resources'], transport=trial['transport'],
                camera=rows[0]['eye'])
    result = dict(cell=directory.name, receipt_sha256=digest(receipt), screenshot_sha256=digest(shot),
                  format=expected_format, sightline=blocked['shot']['frame']['direction'], distance_m=clear['shot']['frame']['distance'], measured_ms=win['end']-win['start'],
                  frames=len(rows), interval_p50_ms=percentile(delta,.5), interval_p95_ms=interval,
                  above_33ms=sum(ms > 1000/30 for ms in delta), submit_p95_ms=percentile([r['cpuMs'] for r in rows],.95),
                  calls_p50=percentile([r['calls'] for r in rows],.5), triangles_p50=percentile([r['triangles'] for r in rows],.5),
                  received_updates=received, main_thread_ms=cpu_ms,
                  cpu_bracket_overhead_ms=cpu['after']['latestMs']-cpu['before']['earliestMs']-(win['end']-win['start']),
                  gpu_supported=gpu['supported'], gpu_samples=len(samples), gpu_disjoint=gpu['disjoint'],
                  gpu_conflicts=gpu['conflicts'], gpu_unresolved=gpu['unresolved'],
                  gpu_p95_ms=percentile([s['ms'] for s in samples],.95) if samples else None)
    return pins, result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cells', nargs=4, type=Path)
    args = parser.parse_args()
    formats = ['single-absolute', 'single-compact', 'single-compact', 'single-absolute']
    if len({p.resolve() for p in args.cells}) != 4:
        parser.error('provide four distinct trials')
    common = None
    rows = []
    for path, expected in zip(args.cells, formats, strict=True):
        pins, row = check_cell(path, expected)
        if common is not None and common != pins:
            raise ValueError(f'Mismatched campaign inputs in {path}')
        common = pins
        rows.append(row)
    for a, b in (rows[:2], rows[2:]):
        if a['sightline'] != b['sightline']:
            raise ValueError(f"Camera directions differ within paired comparison {a['cell']} / {b['cell']}")
    print(json.dumps(dict(pins=common, cells=rows), allow_nan=False, indent=2))
