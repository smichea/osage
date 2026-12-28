#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Build once, repeat the slot tests and reconcile their optimized timings."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

FILTER = 'handoff::tests::slots::'
STAGES = ('writer', 'lock', 'load', 'validate', 'json', 'sync', 'release')


def once(pattern, log):
    matches = re.findall(pattern, log, re.MULTILINE)
    if len(matches) != 1:
        raise ValueError(f'expected one match for {pattern}, found {len(matches)}')
    return matches[0]


def checkpoint_cost(log):
    """Reconstruct the FIFO from the schedule independently of the replay."""
    names = ('atomic', 'both', 'checkpoint')
    skipped = {tick for first, length in ((9, 1), (25, 2), (49, 4), (73, 8))
               for tick in range(first, first+length)}
    rows = [json.loads(row) for row in re.findall(r'checkpoint_sample (.+)$', log, re.MULTILINE)]
    if len(rows) != 2 * 96 * len(names):
        raise ValueError('incomplete or duplicated checkpoint trial')
    samples = iter(rows)
    results = {}
    for schedule in ('steady', 'gaps'):
        pending = {mode:[] for mode in names}
        times = {mode:[] for mode in names}
        for tick in range(1, 97):
            poll = schedule == 'steady' or tick not in skipped
            for offset in range(3):
                mode = names[(tick-1+offset) % 3]
                queue = pending[mode]
                if mode == 'both':
                    queue.append(2*tick-1)
                if mode != 'atomic':
                    queue.append(2*tick)
                scanned = queue[:4] if poll else []
                del queue[:len(scanned)]
                fallback = poll and mode != 'atomic' and 2*tick not in scanned
                row = next(samples)
                if row[:6] != [schedule, mode, tick, poll, len(scanned), fallback]:
                    raise ValueError(f'checkpoint mismatch at {schedule} {mode} tick {tick}')
                write, read = row[6:]
                if type(write) is not int or type(read) is not int or write <= 0 or read < 0 or (read > 0) != poll:
                    raise ValueError('invalid checkpoint durations')
                times[mode].append((tick, write, read, fallback))
        if any(pending.values()):
            raise ValueError('undrained checkpoint queue')
        results[schedule] = {}
        for mode, ticks in times.items():
            total = sorted(w+r for _, w, r, _ in ticks)
            reads = [r for _, _, r, _ in ticks if r]
            results[schedule][mode] = dict(
                polls=len(reads), fallback_ticks=[t for t, _, _, f in ticks if f],
                mean_writer_us=sum(w for _, w, _, _ in ticks)/96000,
                mean_poll_us=sum(reads)/(len(reads)*1000), mean_tick_us=sum(total)/96000,
                p95_tick_us=total[(95*len(total)-1)//100]/1000)
    return results


def reduce_log(log, *, receipts=True, backlog=True, cadence=True, replacement=True, movement=True, retry=True, publication=True):
    controls = ['slot_recovery_after_interrupted_batch_and_checkpoint', 'slot_acknowledgement_survives_writer_exit']
    modes = ['atomic', 'slot']
    if receipts:
        controls.append('slot_receipt_requires_sync_and_exact_identity')
        modes.append('receipt')
    check_queue = receipts and backlog
    check_cadence = check_queue and cadence
    if check_cadence and replacement:
        controls.append('slot_receipt_cannot_cross_writer_replacement')
        if movement:
            controls.append('slot_interrupted_checkpoint_resumes_movement_once')
            if retry:
                controls.append('slot_retry_after_import_preserves_pending_inputs')
                if publication:
                    controls.append('slot_publish_after_confirmed_writer_exit')
    once(rf'^test result: ok\. {len(controls)+2+int(check_queue)+int(check_cadence)} passed; 0 failed; 0 ignored;', log)
    for name in controls:
        once(r'^test ' + FILTER + name + r' \.\.\. ok$', log)
    runs = {}
    if check_cadence:
        once(r'^test ' + FILTER + r'slot_checkpoint_cadence \.\.\. checkpoint_sample ', log)
        runs['cadence'] = checkpoint_cost(log)
    if check_queue:
        limit, queued, passes = map(int, once(
            r'^test ' + FILTER + r'slot_receipt_backlog_is_bounded \.\.\. receipt_backlog '
            r'limit=(\d+) queued=(\d+) passes=(\d+) resumed=14\nok$', log))
        if limit != 4 or queued <= limit or passes != (queued+limit-1)//limit:
            raise ValueError('inconsistent saturated receipt queue')
        runs['backlog'] = dict(limit=limit, queued=queued, passes=passes)
    for mode in modes:
        prefix = mode + '_ack'
        fields = once(prefix + r' stages_ns (.+)$', log).split()
        pairs = [field.split('=') for field in fields]
        if [k for k, _ in pairs] != list(STAGES):
            raise ValueError(f'{mode} stage list changed')
        parts = {k:int(v) for k, v in pairs}
        total = sum(parts.values())
        if min(parts.values()) < 0 or total // 1000 != int(once('^' + prefix + r' total_us=(\d+)$', log)):
            raise ValueError(f'{mode} inconsistent stage sum')
        if (parts['validate'] > 0) != (mode != 'atomic'):
            raise ValueError(f'{mode} unexpected frame validation time')
        p50, p95, p99 = map(int, once('^' + prefix + r' n=192 us p50=(\d+) p95=(\d+) p99=(\d+)$', log))
        if not 0 < p50 <= p95 <= p99:
            raise ValueError(f'{mode} inconsistent percentiles')
        runs[mode] = dict(mean_us=total/192000, reader_us=(total-parts['writer'])/192000,
                          stages_us={k:v/192000 for k, v in parts.items()}, p50_us=p50, p95_us=p95, p99_us=p99)
    runs['reduction_pct'] = 100*(1-runs['slot']['mean_us']/runs['atomic']['mean_us'])
    if receipts:
        runs['receipt_reduction_pct'] = 100*(1-runs['receipt']['mean_us']/runs['atomic']['mean_us'])
        runs['receipt_vs_slot_pct'] = 100*(1-runs['receipt']['mean_us']/runs['slot']['mean_us'])
    return runs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out', type=Path, help='new directory for three logs and the JSON summary')
    out = parser.parse_args().out
    out.mkdir()
    build = subprocess.run(['cargo', 'test', '--release', '-p', 'osage-world-paris', '--lib',
                            '--no-run', '--message-format=json'], stdout=subprocess.PIPE, check=True)
    binary, = [Path(row['executable']) for row in map(json.loads, build.stdout.splitlines())
               if row.get('executable') and row['target']['name'] == 'osage_world_paris' and row['profile']['test']]
    digest = hashlib.sha256(binary.read_bytes()).hexdigest()
    runs = []
    for i in range(1, 4):
        path = out / f'run{i}.log'
        with path.open('xb') as f:
            subprocess.run([binary, FILTER, '--include-ignored', '--test-threads=1', '--nocapture'],
                           stdout=f, stderr=subprocess.STDOUT, check=True)
        if hashlib.sha256(binary.read_bytes()).hexdigest() != digest:
            raise ValueError('test binary changed')
        data = path.read_bytes()
        runs.append(dict(log=path.name, sha256=hashlib.sha256(data).hexdigest(), **reduce_log(data.decode())))
    report = json.dumps(dict(binary_sha256=digest, runs=runs), indent=2)
    (out / 'summary.json').write_text(report+'\n')
    print(report)


if __name__ == '__main__':
    main()
