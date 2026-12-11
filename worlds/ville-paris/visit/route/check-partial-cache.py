#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Revisit the hosted game after removing one immutable response from a disposable Chromium disk cache."""
import argparse
from contextlib import ExitStack
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import struct
import subprocess
import sys
import tempfile
from urllib.request import urlopen

HERE = Path(__file__).resolve().parent
S5 = runpy.run_path(str(HERE/'check-s5.py'))
SITE = S5['SITE']
ASSETS = f"http://127.0.0.1:{S5['ASSETS']}"
SIMPLE_MAGIC = 0xfcfb6d1ba7725c30


def entry_key(path):
    # Chromium SimpleFileHeader: little-endian initial magic, version, key length,
    # key hash and padding. The key immediately follows the 24-byte header.
    with path.open('rb') as f:
        header = f.read(24)
        if len(header) != 24:
            return None
        magic, version, length = struct.unpack_from('<QII', header)
        if magic != SIMPLE_MAGIC or version != 5 or not 0 < length <= 16384:
            return None
        return version, f.read(length)


def evict(cache, quarantine, urls):
    matches = {}
    data = cache / 'Default' / 'Cache' / 'Cache_Data'
    for path in data.glob('*_0'):
        if not re.fullmatch(r'[a-f0-9]{16}_0', path.name):
            continue
        found = entry_key(path)
        if found is None:
            continue
        version, key = found
        for role, url in urls.items():
            if key.rsplit(b' ', 1)[-1] == url.encode():
                if role in matches:
                    raise ValueError('Ambiguous Chromium cache key for '+role)
                matches[role] = (path, version, key)
    if matches.keys() != urls.keys():
        raise ValueError(f'Unsupported cache format or missing entries: {set(urls)-set(matches)}')
    path, version, key = matches['visual']
    entry = path.name[:-2]
    # Move just the payload/metadata files for this entry. The index may retain
    # an old row; the next Chromium process must handle this partial local loss.
    siblings = sorted(path.parent.glob(entry+'_*'))
    for target in siblings:
        if not re.fullmatch(entry+r'_(?:[012]|s)', target.name) or not target.is_file():
            raise ValueError('Unknown sibling in the disposable profile')
    moved = [dict(file=target.name, bytes=target.stat().st_size, sha256=S5['file_digest'](target))
             for target in siblings]
    quarantine.mkdir()
    for target in siblings:
        target.rename(quarantine/target.name)
    return dict(version=version, key_sha256=hashlib.sha256(key).hexdigest(), files=moved,
                retained_keys=sorted(set(matches)-{'visual'}))


def stop_browser(proc):
    with urlopen(S5['DEBUGGER']+'/json/version') as response:
        ws = json.load(response)['webSocketDebuggerUrl']
    # A normal shutdown flushes the Simple Cache and its index.
    subprocess.run(['node', '-e',
        'const s=new WebSocket(process.argv[1]);s.onopen=()=>s.send(JSON.stringify({id:1,method:"Browser.close"}));',
        ws], check=True, timeout=10, capture_output=True)
    if proc.wait(timeout=10) != 0:
        raise RuntimeError('Chromium did not shut down normally')


def measure(args):
    args.output.mkdir(parents=True, exist_ok=True)
    S5['isolate_network']()
    S5['netem']()
    report = dict(manifest=args.manifest.stem, server_sha256=S5['file_digest'](args.server),
                  browser=subprocess.check_output([args.browser, '--version'], text=True).strip(),
                  profile='private S5 loopback', transport=args.transport, page=SITE, content=ASSETS,
                  complete=False, visits=[])
    route = args.source / "worlds/ville-paris/visit/route"
    report['source_hashes'] = {name:S5['file_digest'](route/name) for name in
                               ('route.html', 'client.js', 'content.js', 'shared.js')}
    report['source_hashes'].update(probe=S5['file_digest'](HERE/'check-partial-cache.mjs'),
                                   host=S5['file_digest'](args.source/'worlds/ville-paris/serve-visit.py'),
                                   sdk=S5['file_digest'](args.source/'packages/sdk-ts/dist/session.js'))
    assert S5['file_digest'](args.manifest)==report['manifest']
    def save():
        (args.output/'receipt.json').write_text(json.dumps(report, indent=2)+'\n')
    try:
        with tempfile.TemporaryDirectory() as directory, ExitStack() as stack:
            tmp = Path(directory)
            cache = tmp/'isolated-http-cache'
            server_script=args.source/'worlds/ville-paris/serve-visit.py'
            for key, port, extra in [('page', S5['WEB'], []), ('assets', S5['ASSETS'], [
                    '--content-dir', args.manifest.parent.parent, '--allow-content-origin', SITE])]:
                proc=S5['managed'](stack, args.output/(key+'.log'), sys.executable, server_script,
                    '--port', str(port), '--state-file', tmp/(key+'.json'), *extra)
                S5['wait_http'](f'http://127.0.0.1:{port}/route.html', proc)
            region=S5['managed'](stack, args.output/'region.log', args.server, '--visit-manifest', args.manifest,
                '--content-url', ASSETS+'/', '--visit-door-store', tmp/'door-state.json', '--trust-dev-issuer',
                '--listen', f"127.0.0.1:{S5['WS']}", '--webtransport', f"127.0.0.1:{S5['WT']}")
            S5['wait_http'](f"http://127.0.0.1:{S5['WS']}/.well-known/osage/webtransport", region)
            assets_log=args.output/'assets.log'
            for phase in ('cold', 'warm', 'writer', 'partial', 'warm-again'):
                if phase=='partial':
                    urls = {k:v['url'] for k, v in report['visits'][0]['objects'].items()}
                    report['eviction']=evict(cache, tmp/'missing-entry', urls)
                    save()
                with ExitStack() as browser:
                    chrome=S5['start_browser'](browser, args, tmp, 'reader', [
                        '--disk-cache-dir='+str(cache), '--disk-cache-size=67108864'])
                    principal = 'cache-writer' if phase=='writer' else 'cache-reader'
                    cred=subprocess.check_output([args.issuer, principal, 'A2', 'osage-paris', '60'], text=True).strip()
                    start=assets_log.stat().st_size
                    region_offset=(args.output/'region.log').stat().st_size
                    with (args.output/(phase+'.log')).open('w') as log:
                        cmd=['node', HERE/'check-partial-cache.mjs', S5['DEBUGGER'], SITE, S5['GATEWAY'],
                             ASSETS, args.transport, phase, args.manifest]
                        result=subprocess.run(cmd, stdout=log, stderr=subprocess.STDOUT, timeout=110,
                                              env={**os.environ, 'OSAGE_VISIT_CREDENTIAL':cred})
                    if result.returncode:
                        raise RuntimeError('Browser probe failed: '+str(args.output/(phase+'.log')))
                    row=json.loads((args.output/(phase+'.log')).read_text().splitlines()[-1])
                    stop_browser(chrome)
                with assets_log.open('rb') as log:
                    log.seek(start)
                    gets=re.findall(rb'"GET (/(?:objects|manifests)/[^ ]+) HTTP/1\.[01]" (\d+)', log.read())
                paths=sorted((ASSETS+path.decode(), int(status)) for path, status in gets)
                expected=set(row['objects']) if phase=='cold' else {'visual'} if phase=='partial' else set()
                with (args.output/'region.log').open('rb') as log:
                    log.seek(region_offset)
                    joins=re.findall(rb'session joined session=(\d+) who=(\S+)', log.read())
                assert len(joins)==1 and joins[0][1].decode()==principal, joins
                row['session']={'number':int(joins[0][0]), 'principal':principal}
                state_file=tmp/'door-state.json'
                if phase in ('writer', 'partial', 'warm-again') and not state_file.is_file():
                    raise ValueError('Missing committed door journal')
                if state_file.exists():
                    journal=json.loads(state_file.read_bytes())
                    row['durable']={'revision':journal['revision'], 'open':journal['open']}
                    assert row['durable']==dict(revision=int(row['latest']['revision']), open=row['latest']['open']=='true')
                row['content_requests']=paths
                report['visits'].append(row)
                save()
                assert paths==sorted((row['objects'][k]['url'], 200) for k in expected), (phase, paths)
                for role, r in row['objects'].items():
                    if role in expected:
                        assert r['cdpBytes']>=r['bytes'] and r['transfer']>=r['bytes'] and not r['disk'], (phase, role, r)
                    else:
                        assert r['cdpBytes']==r['transfer']==0 and r['disk'], (phase, role, r)
                if phase=='writer':
                    assert row['initial']==report['visits'][0]['initial']
                    assert row['latest']['open'] != row['initial']['open']
                    assert int(row['latest']['revision']) == int(row['initial']['revision'])+1
                elif phase in ('partial', 'warm-again'):
                    assert row['initial']==row['latest']==report['visits'][2]['latest']
                else:
                    assert row['initial']==row['latest']==report['visits'][0]['initial']
            assert len({visit['session']['number'] for visit in report['visits']}) == len(report['visits'])
            report['complete']=True
    finally:
        save()


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for key in ('manifest', 'server', 'issuer', 'output'):
        parser.add_argument(key, type=Path)
    parser.add_argument('--source', type=Path, default=HERE.parents[3], help='Built checkout serving the ordinary browser page')
    parser.add_argument('--browser', default=shutil.which('chromium'))
    parser.add_argument('--transport', choices=['websocket', 'webtransport'], default='websocket')
    parser.add_argument('--inside', action='store_true', help=argparse.SUPPRESS)
    args=parser.parse_args()
    if args.inside:
        for key in ('manifest', 'server', 'issuer', 'output', 'source'):
            setattr(args, key, getattr(args, key).resolve())
        measure(args)
    else:
        subprocess.run(['unshare', '--user', '--map-root-user', sys.executable, __file__, *sys.argv[1:], '--inside'], check=True)
