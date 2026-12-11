#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Linux local oracle. Stop a real incoming Paris server only while its kernel walker flock is held."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import time

TEST = 'walker_handoff::round_trips::alternating_walker_crossings_preserve_one_home_session_and_match_every_tick'


def read_json(path):
    return json.loads(path.read_bytes())


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()


def read_proc(pid, name):
    return (Path('/proc')/str(pid)/name).read_text()


def state(pid):
    return next(line.split()[1] for line in read_proc(pid,'status').splitlines() if line.startswith('State:'))


def proc_locks(key):
    matched=[]
    for line in Path('/proc/locks').read_text().splitlines():
        parts=line.split()
        wait='->' in parts
        if wait:
            parts.remove('->')
        if len(parts)!=8 or parts[1:4]!=['FLOCK','ADVISORY','WRITE']:
            continue
        devmaj,devmin,ino=parts[5].split(':')
        if (int(devmaj,16),int(devmin,16),int(ino))==key:
            matched.append(dict(pid=int(parts[4]),waiter=wait,raw=line))
    return matched


def attr(args,k):
    return args[args.index(k)+1]


def regions(driver,tmp):
    deadline=time.monotonic()+8
    while driver.poll() is None and time.monotonic()<deadline:
        found={}
        tasks=Path('/proc')/str(driver.pid)/'task'
        for task in tasks.iterdir():
            try:
                children=(task/'children').read_text().split()
            except FileNotFoundError:
                continue
            for pid in children:
                try:
                    argv=read_proc(pid,'cmdline').rstrip('\0').split('\0')
                except (FileNotFoundError,ProcessLookupError):
                    continue
                if '--visit-walker-region' in argv:
                    path=Path(attr(argv,'--visit-walker-store'))
                    if path.is_relative_to(tmp):
                        found[attr(argv,'--visit-walker-region')]=(int(pid),argv,path)
        if set(found)=={'A','B'}: return found
        time.sleep(.003)
    raise RuntimeError('failed to identify both children of the SDK trial')


def holder_evidence(pid, sidecar, expected_inode):
    # Btrfs may report a different minor number for a subvolume in stat than in
    # /proc/locks. Identify the file both by matching stat on the open FD, and by
    # the kernel device + inode shown for that exact FD in fdinfo.
    held_fd=None
    for fd in (Path('/proc')/str(pid)/'fd').iterdir():
        try:
            fd_stat=fd.stat()
            if os.readlink(fd)!=str(sidecar) or (fd_stat.st_dev,fd_stat.st_ino)!=(sidecar.stat().st_dev,expected_inode):
                continue
            lines=read_proc(pid,'fdinfo/'+fd.name).splitlines()
        except FileNotFoundError: continue
        for line in lines:
            parts=line.split()
            if len(parts)==9 and parts[0]=='lock:' and parts[2:6]==['FLOCK','ADVISORY','WRITE',str(pid)]:
                major,minor,inode=parts[6].split(':')
                if int(inode)!=expected_inode: raise AssertionError('kernel and stat inodes differ')
                kernel_key=(int(major,16),int(minor,16),int(inode))
                held_fd=fd.name
    if held_fd is None: raise AssertionError('no matching A flock in the stopped process fdinfo')
    locks=proc_locks(kernel_key)
    if not any(l['pid']==pid and not l['waiter'] for l in locks):
        raise AssertionError(f'stopped A is not the kernel holder: {locks}')
    return held_fd,kernel_key,locks


def stopped_holder(driver,pid,pidfd,bpid,journal,sidecar,key,out,server):
    deadline=time.monotonic()+40
    arm=out/f'arm-{pid}'
    attempts=0
    baseline=None
    while driver.poll() is None and time.monotonic()<deadline:
        try:
            op=read_json(journal)['operation']
        except FileNotFoundError:
            continue
        if not op or op['target']!='A' or op['first_target_tick'] is None:
            time.sleep(.0003)
            continue
        if baseline is None:
            tick=op['capture_tick']+1
            anchor=[str(op['actor']),str(tick)]
            baseline={}
            for n,args in [('status',['walker-transfer-status',journal]),('owner',['walker-owner-at',journal,*anchor])]:
                started=time.monotonic()
                result=subprocess.check_output([server,*args],timeout=2)
                baseline[n]=dict(returned_by_ms=round(1000*(time.monotonic()-started),3),value=json.loads(result))
        attempts+=1
        arm.symlink_to(sidecar)
        keep=False
        try:
            while driver.poll() is None and time.monotonic()<deadline and state(pid)!='T':
                time.sleep(.0004)
            if driver.poll() is not None or state(pid)!='T': break
            checked=read_json(journal)
            op=checked['operation']
            if not op or op['target']!='A' or op['first_target_tick'] is None: continue
            held_fd,kernel_key,locks=holder_evidence(pid,sidecar,key[2])
            # The ordinary driver releases ticks, then waits for their public SDK images.
            # Only retain a stop for which B also tries to acquire the same transaction.
            end=time.monotonic()+.12
            while not any(l['pid']==bpid and l['waiter'] for l in locks) and time.monotonic()<end:
                time.sleep(.002)
                locks=proc_locks(kernel_key)
            if any(l['pid']==bpid and l['waiter'] for l in locks):
                keep=True
                return attempts,locks,checked,held_fd,baseline,kernel_key
        finally:
            arm.unlink(missing_ok=True)
            if not keep:
                try: signal.pidfd_send_signal(pidfd,signal.SIGCONT)
                except ProcessLookupError: pass
    raise RuntimeError(f'no verified stopped A owner with a waiting B after {attempts} arms')


def snapshot(directory,journal):
    directory.mkdir(exist_ok=False)
    for f in journal.parent.iterdir():
        if f.is_file() and (f==journal or f.name.startswith(journal.name+'.') or f.name=='tick'):
            try: (directory/f.name).write_bytes(f.read_bytes())
            except FileNotFoundError: pass  # temporary sibling of an atomic rename
    return hashlib.sha256((directory/journal.name).read_bytes()).hexdigest()


def handshake(address):
    host,port=address.rsplit(':',1)
    with socket.create_connection((host,int(port)),timeout=1) as s:
        s.settimeout(1)
        s.sendall((f'GET / HTTP/1.1\r\nHost: {address}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                   'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n').encode())
        response=s.recv(4096).split(b'\r\n',1)[0].decode()
        if not response.startswith('HTTP/1.1 101'): raise ValueError(response)
        return response


def try_diagnostics(server, commands, busy, baseline=None):
    answers={}
    for name,args in commands:
        started=time.monotonic()
        actual=subprocess.run([server,*args,'--try'],capture_output=True,timeout=1.5,check=True)
        value=json.loads(actual.stdout)
        answers[name]=dict(returned_by_ms=round(1000*(time.monotonic()-started),3),value=value)
        if busy:
            if value!={'transaction':'busy'}:
                raise AssertionError(f'{name} invented a state while A held the lock: {value}')
        else:
            normal=json.loads(subprocess.check_output([server,*args],timeout=1.5))
            if value!=normal or (name=='owner' and value!=baseline):
                raise AssertionError(f'{name} returned different views on the stationary tick')
    return answers


def run(binary,out,crossings,check_try):
    out.mkdir(parents=True,exist_ok=False)
    tmp=out/'tmp'
    tmp.mkdir()
    hook=out/'stop-walker-flock.so'
    subprocess.run(['cc','-Wall','-Wextra','-Werror','-O2','-fPIC','-shared',Path(__file__).with_name('stop-walker-flock.c'),
                    '-o',hook,'-ldl'],check=True)
    env={**os.environ,'TMPDIR':str(tmp),'OSAGE_WALKER_TRANSFERS':str(crossings),
         'LD_PRELOAD':str(hook),'OSAGE_STOP_WALKER_LOCK_DIR':str(out)}
    env.pop('OSAGE_ID_TEST_MANIFEST',None)  # run on the test’s real flat Bevy walk fixture
    report=dict(complete=False,test=TEST,sdk_sha256=digest(binary),hook_sha256=digest(hook),crossings=crossings)
    admin={}
    a_pidfd=None
    driver_stopped=False
    with (out/'sdk.log').open('w') as log:
        driver=subprocess.Popen([binary,'--exact',TEST,'--nocapture','--test-threads=1'],stdout=log,stderr=log,env=env,
                                start_new_session=True)
        try:
            found=regions(driver,tmp)
            a,a_args,journal=found['A']; b,b_args,bjournal=found['B']
            assert journal==bjournal
            a_pidfd=os.pidfd_open(a)
            server=Path('/proc')/str(a)/'exe'
            assert server.resolve()==(Path('/proc')/str(b)/'exe').resolve()
            clock=Path(attr(a_args,'--region-tick-file'))
            sidecar=Path(str(journal)+'.transaction.lock')
            st=sidecar.stat();key=(os.major(st.st_dev),os.minor(st.st_dev),st.st_ino)
            report.update(server=str(server.resolve()),server_sha256=digest(server),
                          journal=str(journal),clock=str(clock),sidecar=str(sidecar),stat_device_inode=key,pids=dict(A=a,B=b))
            attempts,locks,record,fd,baseline,kernel_key=stopped_holder(driver,a,a_pidfd,b,journal,sidecar,key,out,server)
            t0=time.monotonic()
            owner=baseline['owner']['value'];actor=owner['actor'];tick=owner['tick']
            assert record['operation']['actor']==actor
            operation=record['operation']
            identity={k:operation[k] for k in ('home','home_generation','home_session','actor','principal')}
            report.update(stop_attempts=attempts,kernel_device_inode=kernel_key,baseline=baseline,
                          active_checkpoint=dict(identity=identity,source=operation['source'],target=operation['target'],
                             source_epoch=operation['source_epoch'],first_incoming_tick=operation['first_target_tick'],
                             confirmed_tick=operation['confirmed']['tick'] if operation['confirmed'] else None),
                          stop_state=state(a),holder_fd=fd,
                          holder_fdinfo=read_proc(a,'fdinfo/'+fd),locks_at_stop=locks,queried_owner=owner,
                          clock_at_stop=int(clock.read_text()),marks_at_stop=record['regions'],
                          checkpoint_sha_before=snapshot(out/'stopped',journal))
            started={}
            commands=[('status',['walker-transfer-status',journal]),('owner',['walker-owner-at',journal,str(actor),str(tick)])]
            for name,args in commands:
                started[name]=time.monotonic()
                admin[name]=subprocess.Popen([server,*args],stdout=subprocess.PIPE,stderr=subprocess.PIPE)
            until=t0+1.2
            pids={p.pid for p in admin.values()}|{b}
            while time.monotonic()<until:
                locks=proc_locks(kernel_key)
                if pids.issubset({l['pid'] for l in locks if l['waiter']}): break
                time.sleep(.005)
            if not pids.issubset({l['pid'] for l in locks if l['waiter']}):
                raise AssertionError(f'B and both admin commands must wait on the identical inode: {locks}')
            report['waiters']={n:p.pid for n,p in admin.items()};report['blocked_locks']=locks
            if check_try:
                report['busy_try']=try_diagnostics(server,commands,True)
            now=time.monotonic()
            report['B_websocket_upgrade']=handshake(attr(b_args,'--listen'))
            report['B_upgrade_ms']=round(1000*(time.monotonic()-now),3)
            time.sleep(max(0,t0+5.15-time.monotonic()))
            locks=proc_locks(kernel_key)
            assert state(a)=='T' and all(p.poll() is None for p in admin.values())
            assert any(l['pid']==a and not l['waiter'] for l in locks)
            assert pids.issubset({l['pid'] for l in locks if l['waiter']})
            end_clock=int(clock.read_text());current=read_json(journal)
            since={n:round(1000*(time.monotonic()-t),3) for n,t in started.items()}
            assert min(since.values())>=5000
            report.update(admin_blocked_at_least_ms=since,held_ms=round(1000*(time.monotonic()-t0),3),locks_before_resume=locks,
                          clock_before_resume=end_clock,marks_before_resume=current['regions'],
                          checkpoint_sha_during=snapshot(out/'before-resume',journal))
            assert report['checkpoint_sha_before']==report['checkpoint_sha_during']
            assert report['clock_at_stop']==end_clock
            # Freeze only the SDK clock driver, after observing five seconds of real contention.
            # Servers will finish this released tick and then have identical quiescent state for both CLI modes.
            if check_try:
                driver_stopped=True
                os.kill(driver.pid,signal.SIGSTOP)
                deadline=time.monotonic()+.5
                while state(driver.pid)!='T' and time.monotonic()<deadline: time.sleep(.0005)
                assert state(driver.pid)=='T'
            resume=time.monotonic()
            signal.pidfd_send_signal(a_pidfd,signal.SIGCONT)
            completed={}
            while len(completed)!=2 and time.monotonic()-resume<3:
                for n,p in admin.items():
                    if n not in completed and p.poll() is not None:
                        stdout,stderr=p.communicate()
                        if p.returncode: raise AssertionError((n,stderr.decode()))
                        completed[n]=dict(returned_by_ms=round(1000*(time.monotonic()-resume),3),
                                          value=json.loads(stdout))
                if len(completed)!=2:time.sleep(.0005)
            if len(completed)!=2 or completed['owner']['value']!=owner:
                raise AssertionError(completed)
            report['after_resume']=completed
            snapshot(out/'resumed',journal)
            restored=read_json(out/'resumed'/journal.name)['operation']
            report['resumed_identity']={k:restored[k] for k in identity}
            assert report['resumed_identity']==identity
            status=completed['status']['value']
            assert (status['actor'],status['home'],status['principal'])==(actor,identity['home'],identity['principal'])
            if check_try:
                deadline=time.monotonic()+1.5
                while min(m['finished'] for m in read_json(journal)['regions'].values())<end_clock:
                    if time.monotonic()>deadline: raise RuntimeError('regions did not finish the released tick')
                    time.sleep(.001)
                assert int(clock.read_text())==end_clock
                report['quiescent_try']=try_diagnostics(server,commands,False,owner)
                missing=subprocess.run([server,'walker-owner-at',journal,'0',str(tick),'--try'],
                                       capture_output=True,timeout=1.5)
                if missing.returncode==0 or missing.stdout.strip():
                    raise AssertionError('an unknown actor produced a nonblocking ownership answer')
                report['unknown_actor']=dict(returncode=missing.returncode,stderr=missing.stderr.decode().strip())
                os.kill(driver.pid,signal.SIGCONT)
                driver_stopped=False
            assert driver.wait(timeout=60)==0,(out/'sdk.log').read_text()[-3000:]
            report['sdk_result']=(out/'sdk.log').read_text().strip().splitlines()[-4:]
            report['complete']=True
        finally:
            if a_pidfd is not None:
                try: signal.pidfd_send_signal(a_pidfd,signal.SIGCONT)
                except ProcessLookupError: pass
                os.close(a_pidfd)
            if driver_stopped and driver.poll() is None:
                os.kill(driver.pid,signal.SIGCONT)
            for p in admin.values():
                if p.poll() is None:p.kill()
                p.wait()
            if driver.poll() is None:
                os.killpg(driver.pid,signal.SIGTERM);driver.wait(timeout=5)
            (out/'receipt.json').write_text(json.dumps(report,indent=2,allow_nan=False)+'\n')
    return report


if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('sdk_test',type=Path);cli.add_argument('out',type=Path)
    cli.add_argument('--crossings',type=int,default=32)
    cli.add_argument('--check-try',action='store_true',help='Also require explicit nonblocking CLI results under contention')
    args=cli.parse_args()
    if args.crossings<4 or args.crossings%2: cli.error('use an even number of crossings, at least four')
    print(json.dumps(run(args.sdk_test.resolve(),args.out.resolve(),args.crossings,args.check_try),indent=2))
