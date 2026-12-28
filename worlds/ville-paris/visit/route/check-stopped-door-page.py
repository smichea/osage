#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Run the ordinary Grenelle route on two live regions, stopping the returning walker owner inside its real flock."""
import argparse
from contextlib import ExitStack
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
EXPERIMENTS = ROOT / 'worlds/paris/server/tests/experiments'
LOCK = runpy.run_path(str(EXPERIMENTS / 'check-stopped-walker-lock.py'))
REENTRY = runpy.run_path(str(HERE / 'reentry_clock.py'))
HOST = runpy.run_path(str(HERE / 'check-s5.py'))
SITE = HOST['SITE']
REGIONS = {'B': (7880, 7881), 'A': (7878, 7879)}
digest = LOCK['digest']


def write(path, value):
    staging = path.with_suffix('.next')
    staging.write_text(json.dumps(value, indent=2) + '\n')
    staging.replace(path)


def read(path):
    return json.loads(path.read_bytes())


def wait(predicate, description, seconds=12):
    deadline = time.monotonic() + seconds
    while not predicate():
        if time.monotonic() >= deadline:
            raise TimeoutError(description)
        time.sleep(.008)


class Clock:
    def __init__(self, directory):
        self.path = directory / 'tick'
        self.journal = directory / 'walker.json'
        self.releases = []
        self.tick = 100
        write(self.path, self.tick)

    def advance(self, deadline=None):
        if deadline is not None:
            # Only the atomic rename publishes a ticket. Stage the tiny JSON
            # payload on the same filesystem while the preceding tick runs.
            staging = self.path.with_suffix('.next')
            staging.write_text(f'{self.tick+1}\n')
            remaining = deadline - time.monotonic_ns()
            if remaining > 0:
                time.sleep(remaining / 1e9)
        before=time.monotonic_ns()
        self.tick += 1
        if deadline is None:
            write(self.path, self.tick)
        else:
            staging.replace(self.path)
        self.releases.append({'tick':self.tick,'before_ns':before,'after_ns':time.monotonic_ns()})

    def settled(self):
        record = read(self.journal)
        return all(record['regions'].get(name, {}).get('finished') == self.tick for name in REGIONS)

    def boundary(self):
        self.advance()
        wait(self.settled, f'both regions finishing {self.tick}')

    def drive(self, node, file, seconds):
        deadline = time.monotonic() + seconds
        while not file.exists():
            if node.poll() is not None or time.monotonic() > deadline:
                raise RuntimeError(f'page failed to reach {file.name}, see {file.parent}/page.log')
            self.advance()
            time.sleep(1 / 30)
        wait(self.settled, f'both regions catching up to {self.tick}')


def healthy_window(clock, node, out, phase):
    # Release 60 tickets at the usual 30 Hz; do not serialize a release on the worker finishing.
    stem='healthy-'+phase
    write(out/(stem+'-start'),dict(tick=clock.tick))
    clock.drive(node,out/(stem+'-armed'),60)
    first=clock.tick
    for _ in range(60):
        clock.advance()
        time.sleep(1/30)
    wait(clock.settled,'all released healthy ticks complete')
    write(out/(stem+'-finished'),dict(first=first,last=clock.tick))
    wait((out/(stem+'.json')).exists,'public projection observed',15)
    return read(out/(stem+'.json'))


def paced_after(clock, node, out, sampler, report, origin=None):
    # Keep the clock moving while the page verifies its inputs and the peer recovers.
    stem='healthy-after'
    write(out/(stem+'-start'),dict(tick=clock.tick))
    timeout=time.monotonic()+60
    armed_at=None
    report['diagnostic_pause']=None
    def issue():
        if origin is None:
            clock.advance()
            time.sleep(1/30)
            return
        # Absolute deadlines prevent file write latency from slowing the simulation.
        index=clock.tick+1-origin['tick']
        deadline=origin['after_ns']+index*1_000_000_000//30
        clock.advance(deadline)

    while not (armed_at and sampler.latest.get('present')):
        if node.poll() is not None or time.monotonic()>timeout:
            raise RuntimeError('page or actor failed to return during the paced recovery')
        if armed_at is None and (out/(stem+'-armed')).exists():
            armed_at=time.monotonic()
        if origin is None and armed_at and time.monotonic()-armed_at>8 and report['diagnostic_pause'] is None:
            paused={'tick':clock.tick,'before_ns':time.monotonic_ns()}
            wait(clock.settled,'explicit diagnostic clock hold for outstanding walker ticks',30)
            paused['after_ns']=time.monotonic_ns()
            report['diagnostic_pause']=paused
        issue()
    first=clock.tick
    for _ in range(60):
        issue()
    write(out/(stem+'-finished'),dict(first=first,last=clock.tick))
    # The observer records its window before the controller may freeze for the final durable comparison.
    while not (out/'page-after.json').exists():
        if node.poll() is not None or time.monotonic()>timeout:
            raise RuntimeError('page failed to finish the post-recovery window')
        issue()
    wait(clock.settled,'durable state at the last released tick',30)
    return read(out/(stem+'.json'))


def cli(server, name, journal, *args):
    return subprocess.check_output([server, name, journal, *map(str, args)], text=True, timeout=4).strip()


def handoff(server, clock, ready, origin, destination, epoch):
    capture = clock.tick + 1
    cli(server, 'transfer-walker', clock.journal, origin, destination, ready['actor'], ready['principal'], capture, epoch)
    clock.boundary()
    clock.boundary()
    assert int(cli(server, 'commit-walker', clock.journal, capture + 2, epoch)) == epoch + 1
    clock.boundary()
    result = json.loads(cli(server, 'walker-transfer-status', clock.journal))
    assert (result['epoch'], result['owner'], result['confirmed_tick']) == (epoch + 1, destination, clock.tick)
    return result


def confirmed(image, position=False):
    # WalkerCheckpoint protobuf fields 1, 2 and 9 are tick, stable actor and applied input.
    fields = subprocess.check_output(['protoc', '--decode_raw'], input=bytes(image['data'])).decode()
    values = dict(re.findall(r'^(1|2|9): (\d+)$', fields, re.M))
    assert int(values['1']) == image['tick']
    result=dict(tick=image['tick'], actor=values['2'], confirmedApplied=values.get('9', '0'),
                sha256=hashlib.sha256(bytes(image['data'])).hexdigest())
    if position:
        # checkpoint.transform (5), transform.translation (1), Vec3 xyz (1/2/3, IEEE 754 binary32).
        translation=re.search(r'^5 \{\n  1 \{\n(.*?)^  \}', fields, re.M|re.S)
        assert translation, 'missing checkpoint position'
        words=dict(re.findall(r'^    ([123]): 0x([0-9a-fA-F]{8})$', translation[1], re.M))
        result['pose']={axis:struct.unpack('>f',bytes.fromhex(words.get(str(i),'00000000')))[0]
                        for i,axis in enumerate('xyz',1)}
        result['pose']['applied']=result['confirmedApplied']
    return result


def cell(args, stack, tmp, out, transport, hook, credentials):
    clock = Clock(out)
    door, ledger = out/'door.json', out/'region.ids'
    subprocess.run([args.server, '--visit-manifest', args.manifest, '--content-url', SITE+'/',
                    '--create-entity-id-ledger', ledger, '1000', '256'], check=True)
    processes = {}
    # B opens the shared door first and keeps ownership throughout the walker handoff.
    for name, (ws, wt) in REGIONS.items():
        processes[name] = HOST['managed'](stack, out/f'region-{name}.log', args.server,
            '--visit-manifest', args.manifest, '--content-url', SITE+'/', '--trust-dev-issuer', '--visit-fixed-walk',
            '--entity-id-ledger', ledger, '--region-tick-file', clock.path,
            '--visit-walker-region', name, '--visit-walker-store', clock.journal, '--door-region', name,
            '--visit-door-store', door, '--visit-route-door-actions',
            *(['--visit-walker-independent-peer'] if name=='B' and args.unrelated_progress=='candidate' else []),
            *(['--visit-walker-fold-confirmations'] if args.confirmation=='folded' else []),
            '--listen', f'127.0.0.1:{ws}', '--webtransport', f'127.0.0.1:{wt}',
            env={**os.environ, 'LD_PRELOAD': str(hook), 'OSAGE_STOP_WALKER_LOCK_DIR': str(out)})
        HOST['wait_http'](f'http://127.0.0.1:{ws}/.well-known/osage/webtransport', processes[name])
    if args.unrelated_progress:
        HOST['managed'](stack, out/'region-reference.log', args.server, '--visit-manifest', args.manifest,
            '--content-url', SITE+'/', '--trust-dev-issuer', '--visit-fixed-walk', '--visit-door-store', out/'reference-door.json',
            '--region-tick-file', clock.path, '--listen','127.0.0.1:7882','--webtransport','127.0.0.1:7883')
    pids = {name: process.pid for name, process in processes.items()}
    pidfds = {key: os.pidfd_open(pid) for key, pid in pids.items()}
    def resume_and_close():
        for fd in pidfds.values():
            try:
                signal.pidfd_send_signal(fd, signal.SIGCONT)
            except ProcessLookupError:
                pass
            os.close(fd)
    stack.callback(resume_and_close)
    HOST['start_browser'](stack, SimpleNamespace(output=out, browser=args.browser), tmp, transport, [
        '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'])
    page_env = {**os.environ, 'OSAGE_TAG_CREDENTIALS': json.dumps(credentials)}
    if args.rejoin or args.lost_receipt: page_env['OSAGE_DOOR_REJOIN']='lost' if args.lost_receipt else '1'
    if args.checkpoint_tick: page_env['OSAGE_MATCH_CHECKPOINT']='1'
    if args.prepare_arrival: page_env['OSAGE_PREPARE_ARRIVAL']='1'
    if args.unrelated_progress: page_env['OSAGE_UNRELATED_PROGRESS']=args.unrelated_progress
    if args.pixels:
        entry=read(args.manifest)['files']
        root=args.manifest.parent.parent
        route=read(root/entry['route']['path'])['route']
        door_target=read(root/entry['door']['path'])['target']
        # The station near the end of the straight bridge leg looks at the front of the leaf.
        station=next(row['xz'] for row in route if row['xz'][1]>door_target[2]+15)
        page_env['OSAGE_DOOR_PIXELS']=json.dumps(dict(station=station,target=door_target))
    sampler=REENTRY['ObserverSampling'](out) if args.reentry_clock else None
    if sampler:
        page_env['OSAGE_REENTRY_FD']=str(sampler.child.fileno())
    node = HOST['managed'](stack, out/'page.log', 'node', HERE/'check-stopped-door-page.mjs',
            HOST['DEBUGGER'], SITE, 'ws://127.0.0.1:7878', 'ws://127.0.0.1:7880', transport, out,
            env=page_env,pass_fds=(sampler.child.fileno(),) if sampler else ())
    if sampler:
        sampler.start()
        stack.callback(sampler.finish)
    report = dict(complete=False, transport=transport, pids=pids)
    try:
        clock.drive(node, out/'ready.json', 220 if args.pixels else 100)
        ready = read(out/'ready.json')
        report['ready'] = ready
        assert ready['principal'] == 'browser-traveller'
        report['handoffs'] = [handoff(args.server, clock, ready, *leg) for leg in [('A','B',1), ('B','A',2)]]
        if args.unrelated_progress:
            report['healthy_before']=healthy_window(clock,node,out,'before')
        if args.checkpoint_tick:
            if clock.tick>args.checkpoint_tick:
                raise ValueError(f'preparation reached {clock.tick} past checkpoint {args.checkpoint_tick}')
            while clock.tick<args.checkpoint_tick:
                clock.advance()
                time.sleep(1/30)
            wait(clock.settled,'matched checkpoint',30)
        current = read(clock.journal)['operation']
        frozen = confirmed(current['confirmed'])
        assert frozen['actor'] == str(ready['actor'])
        if args.checkpoint_tick:
            assert frozen['tick']==args.checkpoint_tick and frozen['confirmedApplied']=='1', frozen
        baseline = dict(**frozen, epoch=3, homeSession=str(current['home_session']))
        write(out/'settled', baseline)
        # Acknowledge the stationary public pose before arming. The page can record
        # its own last rendered pose independently of the operator's checkpoint.
        if (out/'page-synchronized-required').exists():
            wait((out/'page-synchronized').exists, 'page acknowledging capture pose', 30)
        assert (read(door)['owner'], read(door)['door']['revision']) == ('B', 0)
        sidecar = Path(str(clock.journal) + '.transaction.lock')
        signal.pidfd_send_signal(pidfds['B'], signal.SIGSTOP)
        wait(lambda: LOCK['state'](pids['B']) == 'T', 'B paused before release')
        (out/f"arm-{pids['A']}").symlink_to(sidecar)
        clock.advance()
        wait(lambda: LOCK['state'](pids['A']) == 'T', 'A stopped holding transaction')
        held = time.monotonic()
        fd, key, _ = LOCK['holder_evidence'](pids['A'], sidecar, sidecar.stat().st_ino)
        signal.pidfd_send_signal(pidfds['B'], signal.SIGCONT)
        if args.unrelated_progress!='candidate':
            wait(lambda: any(l['waiter'] and l['pid'] == pids['B'] for l in LOCK['proc_locks'](key)),
             'live B waiting on the same walker flock')
        assert json.loads(cli(args.server, 'walker-transfer-status', clock.journal, '--try')) == {'transaction':'busy'}
        snap = LOCK['snapshot'](out/'stopped',clock.journal)
        assert confirmed(read(clock.journal)['operation']['confirmed']) == frozen
        (out/'door-before.json').write_bytes(door.read_bytes())
        report.update(fd=fd, kernel_inode=key, fdinfo=LOCK['read_proc'](pids['A'], 'fdinfo/'+fd),
                      initial_locks=LOCK['proc_locks'](key), frozen=baseline)
        write(out/'held',baseline)
        if args.lost_receipt:
            wait(lambda: (out/'page-lost.json').exists() or node.poll() is not None, 'first OK discarded', 45)
            loss=read(out/'page-lost.json')
            saved=door.read_bytes()
            stat=door.stat()
            saved_identity=(stat.st_dev,stat.st_ino,stat.st_size,stat.st_mtime_ns)
            report['door_file_before_disconnect']=saved_identity
            record=json.loads(saved)['door']
            assert record['revision']==1 and record['open']
            outcomes=record['writers']['browser-writer'][loss['request']['incarnation']]
            assert len(outcomes)==1 and outcomes[0]['sequence']==int(loss['request']['id']) and outcomes[0]['accepted']
            (out/'door-before-disconnect.json').write_bytes(saved)
            write(out/'loss-verified',dict(revision=1))
        if args.unrelated_progress:
            report['held_clock_start']=clock.tick
            deadline=time.monotonic()+40
            goal=clock.tick+args.held_ticks if args.held_ticks is not None else None
            while (not (out/'page-during.json').exists() or goal is not None and clock.tick<goal):
                if node.poll() is not None or time.monotonic()>=deadline:
                    raise RuntimeError('page did not complete independent motion at the requested held depth')
                if goal is None or clock.tick<goal:
                    clock.advance()
                time.sleep(1/30)
            report['held_clock_end']=clock.tick
        else:
            wait(lambda: (out/'page-during.json').exists() or node.poll() is not None, 'response and page while A held', 90)
        observation = read(out/'page-during.json')
        assert LOCK['state'](pids['A']) == 'T' and LOCK['state'](pids['B']) != 'T'
        end_fd,end_key,end_locks=LOCK['holder_evidence'](pids['A'],sidecar,sidecar.stat().st_ino)
        assert (fd,key)==(end_fd,end_key)
        if args.unrelated_progress!='candidate':
            assert any(l['waiter'] and l['pid']==pids['B'] for l in end_locks)
        assert json.loads(cli(args.server,'walker-transfer-status',clock.journal,'--try'))=={'transaction':'busy'}
        assert LOCK['snapshot'](out/'before-resume', clock.journal) == snap
        (out/'door-during.json').write_bytes(door.read_bytes())
        durable = read(out/'door-during.json')['door']
        if not args.unrelated_progress:
            assert durable['open'] and durable['revision']==1
            writer = durable['writers']['browser-writer']
            assert len(writer)==1
            rows = next(iter(writer.values()))
            assert len(rows)==1
            mutation=rows[0]
            assert (mutation['accepted'], mutation['expected'], mutation['desired'], mutation['revision'],
                    mutation['owner_region'], mutation['owner_epoch']) == (True,0,True,1,'B',1)
            report['door_mutation'] = mutation
        report.update(checkpoint_sha256=snap, during=observation, final_locks=end_locks,
                      hold_at_least_ms=round(1000*(time.monotonic()-held),3))
        release={'before_ns':time.monotonic_ns()}
        signal.pidfd_send_signal(pidfds['A'],signal.SIGCONT)
        release.update(after_ns=time.monotonic_ns(),pid=pids['A'],tick=clock.tick)
        write(out/'resumed',release)
        if args.reentry_clock in ('paced','continuous'):
            report['reentry_clock']=args.reentry_clock
            origin=release if args.reentry_clock=='continuous' else None
            report['healthy_after']=paced_after(clock,node,out,sampler,report,origin)
        else:
            if args.unrelated_progress:
                report['healthy_after']=healthy_window(clock,node,out,'after')
            clock.drive(node,out/'page-after.json',90)
        report['page_after']=read(out/'page-after.json')
        if args.unrelated_progress:
            page=report['page_after']
            visitor=page['newcomer']
            join=visitor['joined']
            report['progress_ms']={
                'arrival_phase':'held' if observation.get('newMotion') else 'after_resume',
                'join_to_welcome':visitor['welcome']-join,
                'join_to_first_entity':visitor['firstEnter']-join,
                'join_to_own_pose':visitor['firstOwn']-join,
                'join_to_first_numbered_displacement':page['newMotion']['pose']['at']-join,
                'new_input_to_displacement':page['newMotion']['confirmedAfterMs'],
                'resident_input_to_displacement':page['residentMotion']['confirmedAfterMs'],
            }
        if args.rejoin or args.lost_receipt:
            report['rejoin_held']=read(out/'rejoin-held.json')
            report['rejoin_after']=read(out/'rejoin-after.json')
            final_door=door.read_bytes()
            assert final_door==(out/'door-during.json').read_bytes(), 'rejoin changed the durable door journal'
            if args.lost_receipt:
                assert final_door==(out/'door-before-disconnect.json').read_bytes(), 'retry mutated the committed operation'
                stat=door.stat()
                report['door_file_after_replay']=(stat.st_dev,stat.st_ino,stat.st_size,stat.st_mtime_ns)
                assert report['door_file_after_replay']==saved_identity, 'door file rewritten even though contents match'
            (out/'door-after.json').write_bytes(final_door)
        if args.pixels: report['pixels']=read(out/'pixels.json')
        assert node.wait(timeout=10)==0
        if sampler:
            sampler.thread.join(3)
            assert not sampler.thread.is_alive() and not sampler.error
            rows=[json.loads(line) for line in sampler.path.read_text().splitlines()]
            report['reentry']=REENTRY['summarize'](rows,release,ready['actor'])
            write(out/'reentry.json',report['reentry'])
        LOCK['snapshot'](out/'recovered',clock.journal)
        after = read(clock.journal)['operation']
        restored = confirmed(after['confirmed'], position=bool(args.unrelated_progress))
        if args.unrelated_progress:
            assert restored['pose']==report['page_after']['settled'], 'public settled pose differs from durable checkpoint'
        assert (after['actor'], after['home_session'], after['home_generation'], after['source_epoch']) == (
            current['actor'], current['home_session'], current['home_generation'], 2)
        assert int(restored['confirmedApplied']) > int(frozen['confirmedApplied'])
        assert json.loads(cli(args.server, 'walker-owner-at',clock.journal, frozen['actor'], restored['tick']))['owner']=='A'
        if args.unrelated_progress:
            report['after']=restored
            report['course_finished']=True
            report['matches_settled_projection']=report['page_after']['projected']==restored['pose']
            assert report['matches_settled_projection'], 'B observer did not recover the durable traveller pose'
        report.update(after=restored, complete=True)
    finally:
        if sampler:
            write(out/'released-ticks.json',clock.releases)
        write(out/'receipt.json',report)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ['server','issuer','manifest','sdk-root','out']:
        parser.add_argument('--'+name,type=Path,required=True)
    parser.add_argument('--transport',choices=['websocket','webtransport'],required=True)
    variant=parser.add_mutually_exclusive_group()
    variant.add_argument('--unrelated-progress', choices=['control','candidate'], help='Compare public admission and numbered B movement while A holds the walker transaction')
    variant.add_argument('--lost-receipt', action='store_true', help='Drop the committed OK before SDK delivery and confirm exact explicit retry after rejoin')
    variant.add_argument('--rejoin', action='store_true', help='Cut and rejoin the writer and admit a fresh visitor under the same lock')
    variant.add_argument('--pixels', action='store_true', help='Walk the writer onto the bridge and prove visible pixels by paired door-leaf ablation')
    parser.add_argument('--reentry-clock',choices=['paced','continuous','settle'],help='Bound SIGCONT to SDK re-entry with continuous samples. continuous schedules 30 Hz without a pause. paced allows a diagnostic pause. settle uses barriers.')
    parser.add_argument('--prepare-arrival',action='store_true',help='Prepare a fresh visit form before SIGSTOP; submit it and open the actual session under the lock')
    parser.add_argument('--held-ticks',type=int,help='Exact additional clock tickets while A is stopped, for depth-matched re-entry comparisons')
    parser.add_argument('--confirmation',choices=['ordinary','folded'],default='ordinary')
    parser.add_argument('--checkpoint-tick',type=int,help='Wait on a single neutral command until this durable tick')
    parser.add_argument('--browser',default=shutil.which('chromium'))
    parser.add_argument('--inside', action='store_true', help=argparse.SUPPRESS)
    args=parser.parse_args()
    if args.checkpoint_tick is not None and (args.checkpoint_tick<100 or not args.held_ticks or args.reentry_clock not in ('paced','continuous')):
        parser.error('--checkpoint-tick needs paced or continuous re-entry, held ticks and a tick >= 100')
    if args.reentry_clock=='continuous' and not args.checkpoint_tick:
        parser.error('continuous re-entry needs --checkpoint-tick')
    if args.confirmation=='folded' and not args.checkpoint_tick:
        parser.error('folded comparison needs --checkpoint-tick')
    if args.prepare_arrival and not args.reentry_clock:
        parser.error('--prepare-arrival requires --reentry-clock')
    if args.held_ticks is not None and (not args.reentry_clock or args.held_ticks<=0):
        parser.error('--held-ticks needs --reentry-clock and a positive ticket count')
    if args.reentry_clock and args.unrelated_progress!='candidate':
        parser.error('--reentry-clock requires --unrelated-progress candidate')
    if not args.inside:
        subprocess.run(['unshare','--user','--map-root-user','--net',sys.executable,__file__,
                        *sys.argv[1:],'--inside'], check=True)
        return
    for key in ['server','issuer','manifest','sdk_root','out']:
        setattr(args,key,getattr(args,key).resolve())
    args.out.mkdir(parents=True,exist_ok=False)
    subprocess.run(['ip','link','set','lo','up'],check=True)
    with tempfile.TemporaryDirectory() as directory, ExitStack() as stack:
        tmp=Path(directory)
        hook=tmp/'stop-walker-flock.so'
        subprocess.run(['cc','-O2','-Wall','-Wextra','-Werror','-shared','-fPIC',EXPERIMENTS/'stop-walker-flock.c',
                        '-o',hook,'-ldl'],check=True)
        host=HOST['managed'](stack,args.out/'site.log',sys.executable, HERE.parents[1]/'serve-visit.py',
                '--port',str(HOST['WEB']), '--content-dir',args.manifest.parent.parent,'--state-file',tmp/'http.json',
                env={**os.environ,'OSAGE_VISIT_BUILT_ROOT':str(args.sdk_root)})
        HOST['wait_http'](SITE+'/osage-sdk/index.js',host)
        credentials=[subprocess.check_output([args.issuer,who,'A1','osage-paris','60'],text=True).strip()
                     for who in ['browser-traveller','browser-writer']+(['browser-new'] if args.rejoin or args.lost_receipt or args.unrelated_progress else [])]
        write(args.out/'inputs.json',dict(manifest=digest(args.manifest),server=digest(args.server),
            reentry_clock=args.reentry_clock,confirmation=args.confirmation,checkpoint_tick=args.checkpoint_tick,held_ticks=args.held_ticks,
            sdk=digest(args.sdk_root/'packages/sdk-ts/dist/session.js'),hook=digest(hook),
            source={name:digest(HERE/name) for name in ['shared.js','client.js','check-stopped-door-page.mjs','check-stopped-door-page.py','door-framebuffer.mjs','door-rejoin.mjs','door-receipt-fault.mjs','unrelated-progress.mjs','reentry-clock.mjs','reentry_clock.py']},
            network='isolated loopback',browser=subprocess.check_output([args.browser,'--version'],text=True).strip()))
        cell(args,stack,tmp,args.out,args.transport,hook,credentials)

if __name__=='__main__':
    main()
