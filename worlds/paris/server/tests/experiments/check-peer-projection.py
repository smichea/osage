#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Match the peer's per-tick projection decisions to the healthy windows of one Chromium trial."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re


def audit(directory):
    receipt = (directory / 'receipt.json').read_bytes()
    report = json.loads(receipt)
    raw = (directory / 'region-B.log').read_bytes()
    actor = report['frozen']['actor']
    decisions = {}
    for line in raw.decode().splitlines():
        if 'osage_walker_peer: walker projection world_tick=' not in line:
            continue
        fields = dict(re.findall(r'(\w+)=(\w+)', line))
        if fields['actor'] != actor:
            continue
        tick = int(fields['world_tick'])
        if tick in decisions:
            raise ValueError(f'duplicate projection for actor {actor}, tick {tick}')
        present = fields['present']
        if present not in ('true', 'false') or (fields.get('image_tick') == str(tick)) != (present == 'true'):
            raise ValueError(f'inconsistent checkpoint at tick {tick}')
        decisions[tick] = fields

    windows = {}
    for phase in ('before', 'after'):
        window = report[f'healthy_{phase}']
        first = window['clock']['first']
        last = window['clock']['last']
        if last - first != 60:
            raise ValueError(f'unexpected timed window {first} to {last}')
        # A missing log line must fail the audit; it cannot count as a withdrawn entity.
        rows = [decisions[t] for t in range(first + 1, last + 1)]
        missing = [r for r in rows if r['present'] == 'false']
        waits = [int(r['wait_us']) for r in rows]
        windows[phase] = {
            'first_tick': first + 1, 'last_tick': last,
            'exact_checkpoints': len(rows) - len(missing),
            'omitted_ticks': [int(r['world_tick']) for r in missing],
            'finished_tick_lag_at_omission': dict(Counter(int(r['world_tick']) - int(r['worker_tick']) for r in missing)),
            'min_wait_us': min(waits), 'max_wait_us': max(waits),
            'observer': {'present_at_start': window['start']['present'], 'present_at_end': window['end']['present'],
                         'absent_ms': window['absentMs'], 'events': window['events']},
        }
    return {'actor': actor, 'receipt_sha256': hashlib.sha256(receipt).hexdigest(),
            'region_B_log_sha256': hashlib.sha256(raw).hexdigest(), 'windows': windows}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    print(json.dumps(audit(parser.parse_args().directory), indent=2))
