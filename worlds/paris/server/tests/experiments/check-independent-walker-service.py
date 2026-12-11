#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Measure an admitted B visitor's service while the kernel proves incoming owner A holds a walker transaction."""
import argparse
import json
import os
from pathlib import Path
import runpy
import signal
import subprocess
import time

HERE = Path(__file__).resolve().parent
LOCK = runpy.run_path(str(HERE / 'check-stopped-walker-lock.py'))
TEST = 'walker_handoff::independent_service::resident_service_during_a_suspended_walker_transaction'


def await_condition(predicate, driver, description, seconds=12):
    deadline = time.monotonic() + seconds
    while not predicate():
        if driver.poll() is not None or time.monotonic() >= deadline:
            raise RuntimeError(f'SDK trial did not reach {description}; see sdk.log')
        time.sleep(.005)


def run(binary, out, control):
    out.mkdir(parents=True, exist_ok=False)
    tmp = out / 'tmp'
    tmp.mkdir()
    hook = out / 'stop-walker-flock.so'
    subprocess.run(['cc', '-Wall', '-Wextra', '-Werror', '-O2', '-fPIC', '-shared',
                    HERE / 'stop-walker-flock.c', '-o', hook, '-ldl'], check=True)
    env = {**os.environ, 'TMPDIR': str(tmp), 'LD_PRELOAD': str(hook),
           'OSAGE_STOP_WALKER_LOCK_DIR': str(out)}
    env.pop('OSAGE_ID_TEST_MANIFEST', None)
    receipt = dict(complete=False, test=TEST, expect_stalled=control,
                   sdk_sha256=LOCK['digest'](binary), hook_sha256=LOCK['digest'](hook))
    pidfd = None
    b_pidfd = None
    admin = None
    with (out / 'sdk.log').open('w') as log:
        driver = subprocess.Popen([binary, '--exact', TEST, '--ignored', '--nocapture', '--test-threads=1'],
                                  env=env, stdout=log, stderr=log, start_new_session=True)
        try:
            await_condition((out/'ready.json').exists, driver, 'the committed return to A')
            setup = LOCK['read_json'](out/'ready.json')
            a, b, journal = setup['A'], setup['B'], Path(setup['journal'])
            assert journal.is_relative_to(tmp)
            pidfd = os.pidfd_open(a)
            b_pidfd = os.pidfd_open(b)
            for pid, name in [(a, 'A'), (b, 'B')]:
                argv = LOCK['read_proc'](pid, 'cmdline').rstrip('\0').split('\0')
                assert LOCK['attr'](argv, '--visit-walker-region') == name
                assert LOCK['attr'](argv, '--visit-walker-store') == str(journal)
            server = Path(f'/proc/{a}/exe')
            assert server.resolve() == Path(f'/proc/{b}/exe').resolve()
            receipt.update(setup=setup, server_sha256=LOCK['digest'](server))
            door = journal.with_name('door.json')
            (out/'door-before.json').write_bytes(door.read_bytes())
            assert LOCK['read_json'](out/'door-before.json')['door']['revision'] == 1
            sidecar = Path(str(journal) + '.transaction.lock')
            # Order entry to tick 108: otherwise B can reach its unlocked confirmation
            # polling loop before A takes the flock. B is resumed before any measured request.
            signal.pidfd_send_signal(b_pidfd, signal.SIGSTOP)
            await_condition(lambda: LOCK['state'](b) == 'T', driver, 'tick-107 B paused before releasing the clock')
            (out/f'arm-{a}').symlink_to(sidecar)
            (out/'release').touch()
            await_condition(lambda: LOCK['state'](a) == 'T', driver, 'kernel-stopped A')
            held_since = time.monotonic()
            fd, key, locks = LOCK['holder_evidence'](a, sidecar, sidecar.stat().st_ino)
            receipt.update(kernel_device_inode=key, holder=a, holder_fd=fd,
                           holder_fdinfo=LOCK['read_proc'](a, f'fdinfo/{fd}'), locks=locks)
            signal.pidfd_send_signal(b_pidfd, signal.SIGCONT)
            await_condition(lambda: LOCK['state'](b) != 'T', driver, 'B resumed before service measurement')
            initial = LOCK['snapshot'](out/'stopped', journal)
            operation = LOCK['read_json'](out/'stopped'/journal.name)['operation']
            assert operation['actor'] == setup['actor']
            assert operation['confirmed']['tick'] == setup['region_status']['confirmed_tick'] == 107
            admin = subprocess.Popen([server, 'walker-transfer-status', journal], stdout=subprocess.PIPE)
            waiters = {admin.pid, b}
            await_condition(lambda: waiters <= {l['pid'] for l in LOCK['proc_locks'](key) if l['waiter']},
                            driver, 'both the live world B and blocking administration waiting on this inode')
            busy = subprocess.check_output([server, 'walker-transfer-status', journal, '--try'], timeout=1)
            assert json.loads(busy) == {'transaction': 'busy'}
            (out/'holder-proven').touch()
            await_condition((out/'during.json').exists, driver, 'durable local service probe')
            during = LOCK['read_json'](out/'during.json')
            assert LOCK['state'](a) == 'T'
            end_fd, end_key, end_locks = LOCK['holder_evidence'](a, sidecar, sidecar.stat().st_ino)
            assert (end_fd, end_key) == (fd, key)
            assert admin.poll() is None
            assert waiters <= {l['pid'] for l in end_locks if l['waiter']}
            frozen = LOCK['snapshot'](out/'before-resume', journal)
            assert frozen == initial
            (out/'door-during.json').write_bytes(door.read_bytes())
            saved = LOCK['read_json'](out/'door-during.json')['door']
            assert saved['revision'] == (3 if during['served'] else 1)
            assert saved['open']
            if during['served']:
                for principal, revision in [(setup['resident_principal'], 2), (setup['visitor_principal'], 3)]:
                    operations = [item for item in saved['writers'][principal]['recovery'] if item['sequence'] == 52]
                    assert len(operations) == 1
                    assert (operations[0]['accepted'], operations[0]['revision']) == (True, revision)
            assert during['frozen_world_tick'] == setup['region_status']['confirmed_tick']
            assert during['walker_applied'] == setup['walker_applied']
            receipt.update(during=during, checkpoint_sha256=frozen, locks_before_resume=end_locks,
                           busy=json.loads(busy), held_at_least_ms=round(1000*(time.monotonic()-held_since), 3))
            signal.pidfd_send_signal(pidfd, signal.SIGCONT)
            (out/'resumed').touch()
            response, _ = admin.communicate(timeout=3)
            assert admin.returncode == 0
            receipt['resumed_status'] = json.loads(response)
            await_condition((out/'after.json').exists, driver, 'witness convergence and final snapshot')
            receipt['after'] = LOCK['read_json'](out/'after.json')
            LOCK['snapshot'](out/'recovered', journal)
            (out/'door-after.json').write_bytes(door.read_bytes())
            final_door = LOCK['read_json'](out/'door-after.json')['door']
            assert (final_door['revision'], final_door['open']) == (4, False)
            (out/'finish').touch()
            assert driver.wait(timeout=8) == 0
            assert during['served'] == (not control), f'unexpected independent service outcome: {during}'
            receipt['complete'] = True
        finally:
            if pidfd is not None:
                try:
                    signal.pidfd_send_signal(pidfd, signal.SIGCONT)
                except ProcessLookupError:
                    pass
                os.close(pidfd)
            if b_pidfd is not None:
                try:
                    signal.pidfd_send_signal(b_pidfd, signal.SIGCONT)
                except ProcessLookupError:
                    pass
                os.close(b_pidfd)
            if admin is not None and admin.poll() is None:
                admin.kill()
                admin.wait()
            if driver.poll() is None:
                os.killpg(driver.pid, signal.SIGKILL)
                driver.wait()
            (out/'receipt.json').write_text(json.dumps(receipt, indent=2) + '\n')
    return receipt


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('sdk_test', type=Path)
    parser.add_argument('out', type=Path)
    parser.add_argument('--expect-stalled', action='store_true', help='Require the pinned older server to stall.')
    args = parser.parse_args()
    print(json.dumps(run(args.sdk_test.resolve(), args.out.resolve(), args.expect_stalled), indent=2))
