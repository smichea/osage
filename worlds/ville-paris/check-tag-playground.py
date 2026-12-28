#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Run the three-client sporting session on a generated, unmapped multiplayer test floor."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import runpy
import shutil
import struct
import subprocess
import sys

from visit_bundle import encoded, immutable, walk_grid

HERE = Path(__file__).resolve().parent
WIRE = runpy.run_path(str(HERE / 'check-tag-wire.py'))


def fixture(out):
    # The wire test has no renderer. Publish a valid empty glTF scene and the two
    # floor triangles actually used to cook the server's walking grid.
    head = encoded({'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{}]})
    head += b' ' * (-len(head) % 4)
    visual = struct.pack('<4sIII4s', b'glTF', 2, 20 + len(head), len(head), b'JSON') + head
    sha = hashlib.sha256(visual).hexdigest()
    nodes = [dict(xz=[0, z], y=0) for z in (0, 50, 100)]
    route = dict(scene_sha256=sha, route=nodes, width_m=12, support_ids=['floor'])
    contact = dict(scene_sha256=sha, shapes=[dict(
        name='collider/floor', positions=[-6, 0, -4, -6, 0, 106, 6, 0, 106, 6, 0, -4],
        indices=[0, 1, 2, 0, 2, 3])])
    header, heights, hinge = walk_grid(route, contact, full_support=True)
    files = {}
    for name, suffix, data in [('route', '.json', encoded(route)), ('contact', '.json', encoded(contact)),
                               ('visual', '.glb', visual), ('door', '.json', encoded(dict(id='grenelle-door', hinge=hinge))),
                               ('walkHeader', '.json', header), ('walkHeights', '.bin', heights)]:
        files[name] = immutable(out, 'objects', suffix, data)
    # The production visit loader accepts this schema identifier. The fixture has no Earth frame.
    manifest = encoded(dict(version=1, scene='grenelle-ground', fixture='synthetic-tag-playground', files=files))
    return out / immutable(out, 'manifests', '.json', manifest)['path']


def summarize(root):
    record = json.loads((root / 'receipt.json').read_bytes())
    if not record['complete']:
        raise ValueError('Incomplete session')
    cells = {}
    for cell in record['cells']:
        trial = cell['trial']
        rounds = trial['rounds']
        displacements = []
        for r in rounds:
            at_view = r['viewReplicas']['a']
            at_commit = r['commitReplicas']['a']
            if at_commit is not None:
                displacements.append(math.dist(at_view, at_commit))
        cells[trial['transport']] = {
            'committed': len(rounds), 'expired_during_play': len(trial['expiredDuringPlay']),
            'view_common_to_three': sum(all(r['viewReplicas'].values()) for r in rounds),
            'commit_common_to_three': sum(all(r['commitReplicas'].values()) for r in rounds),
            'view_and_commit_observed_by_actor': len(displacements),
            'range_m': [min(r['rangeM'] for r in rounds), max(r['rangeM'] for r in rounds)],
            'span_x_m': max(r['otherFeet'][0] for r in rounds) - min(r['otherFeet'][0] for r in rounds),
            'view_to_commit_p50_m': WIRE['percentile'](displacements, .5),
            'view_to_commit_max_m': max(displacements),
            'view_to_commit_above_20cm': sum(d > .2 for d in displacements),
            'motion': trial['motion'], 'final_score': trial['final']['o']['timesTagged'],
            'final_revision': trial['journalRevision'], 'timings': cell['summary']
        }
    return {'receipt_sha256': WIRE['digest'](root / 'receipt.json'), 'fixture': record['inputs']['manifest'], 'cells': cells}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for k in ['server', 'issuer', 'out']:
        parser.add_argument(k, type=Path)
    parser.add_argument('--sdk-root', type=Path, default=HERE.parents[1])
    parser.add_argument('--browser', default=shutil.which('chromium'))
    parser.add_argument('--stationary', action='store_true', help='Keep the second avatar stationary during selections')
    parser.add_argument('--transports', nargs='+', choices=['websocket', 'webtransport'], default=['websocket', 'webtransport'])
    parser.add_argument('--inside', action='store_true', help=argparse.SUPPRESS)
    args = parser.parse_args()
    if not args.inside:
        subprocess.run(['unshare', '--user', '--map-root-user', sys.executable, __file__, *sys.argv[1:], '--inside'], check=True)
        return
    for key in ('server', 'issuer', 'out', 'sdk_root'):
        setattr(args, key, getattr(args, key).resolve())
    args.manifest = fixture(args.out / 'fixture')
    args.bridge_100m, args.local, args.quic_trace = False, False, True

    def setup(manifest, output, _bridge):
        data = WIRE['inputs'](manifest, output)
        waypoint = dict(goal=[0, 100], relativeOffset=[0, 100], wtPort=WIRE['NETWORK']['WT'],
                        playground='stationary' if args.stationary else 'moving')
        WIRE['write'](output / 'waypoint.json', waypoint)
        data['fixture'] = 'flat synthetic 12 m by 110 m, local axes, no Earth frame'
        data['waypoint'] = waypoint
        return data

    WIRE['run'](args, setup)
    WIRE['write'](args.out / 'replicas.json', summarize(args.out))


if __name__ == '__main__':
    main()
