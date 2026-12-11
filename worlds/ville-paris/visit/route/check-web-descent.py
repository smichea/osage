#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare the three hosted descent routes to the mapped native Rapier replay in real Chromium."""
import argparse
from contextlib import ExitStack
import json
from pathlib import Path
import re
import runpy
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
NET = runpy.run_path(str(HERE/'check-s5.py'))
digest = NET['file_digest']


def read(path):
    return json.loads(path.read_bytes())


def fixture(args):
    manifest = read(args.manifest)
    native, local = read(args.dynamics)['run'], read(args.s1)['mapped']
    assert args.manifest.stem == digest(args.manifest)
    assert local['rapier']['trace_sha256'] == native['trace_sha256']
    root = args.manifest.parent.parent
    objects = {'manifest':dict(path='manifests/'+args.manifest.name,sha256=args.manifest.stem,bytes=args.manifest.stat().st_size)}
    for role,ext in [('visual','glb'),('descent','json'),('contact','json')]:
        entry = manifest['files'][role]
        assert entry['path'] == f"objects/{entry['sha256']}.{ext}"
        assert re.fullmatch('[0-9a-f]{64}',entry['sha256'])
        path = root/entry['path']
        assert digest(path) == entry['sha256'] and path.stat().st_size == entry['bytes']
        objects[role] = entry
    assert objects['visual']['sha256'] == local['geometry']['sha256'] == native['inputs']['scene_sha256']
    assert objects['descent']['sha256'] == native['inputs']['replay_sha256']
    assert read(root/objects['contact']['path'])['scene_sha256'] == objects['visual']['sha256']
    replay = read(root/objects['descent']['path'])
    routes = {}
    for route in replay['routes']:
        name = route['id']
        ref = local['rapier']['contacts'][name]
        outcome, = [r for r in native['outcomes'] if r['id']==name]
        hit = outcome['first_contacts'][0]
        assert ref['support']==hit['surface']==outcome['expected_support'] and ref['tick']==hit['tick']
        assert route['camera'][-1]['tick']==route['ticks']
        routes[name] = dict(support=ref['support'],point=ref['point'],tick=ref['tick'],ticks=route['ticks'],
                            eye=route['camera'][-1]['eye'],aim=route['camera'][-1]['aim'])
    assert set(routes)=={'rail','road','roof'}
    wasm=args.source/'target/wasm32-unknown-unknown/release/osage_grenelle_descent.wasm'
    return dict(manifest=args.manifest.stem,tick_hz=replay['tick_hz'],routes=routes,objects=objects,
                wasm=dict(bytes=wasm.stat().st_size,sha256=digest(wasm)),native_trace_sha256=native['trace_sha256'])


def run(args):
    NET['isolate_network']()
    subprocess.run(['ip','link','set','lo','up'],check=True)
    args.output.mkdir(parents=True,exist_ok=True)
    expected=fixture(args)
    evidence=args.output/'references.json'
    evidence.write_text(json.dumps(expected,indent=2)+'\n')
    site=NET['SITE']
    assets=f"http://127.0.0.1:{NET['ASSETS']}"
    report=dict(complete=False,page=site,content=assets,native_dynamics_sha256=digest(args.dynamics),
                s1_local_sha256=digest(args.s1),reference_sha256=digest(evidence),
                browser=subprocess.check_output([args.browser,'--version'],text=True).strip())
    try:
        with tempfile.TemporaryDirectory() as temp, ExitStack() as stack:
            tmp=Path(temp)
            script=args.source/'worlds/ville-paris/serve-visit.py'
            for role,port,flags in [('page',NET['WEB'],[]),('assets',NET['ASSETS'],[
                    '--content-dir',args.manifest.parent.parent,'--allow-content-origin',site])]:
                proc=NET['managed'](stack,args.output/(role+'.log'),sys.executable,script,'--port',
                                    str(port),'--state-file',tmp/(role+'.json'),*flags)
                NET['wait_http'](f'http://127.0.0.1:{port}/descent.html',proc)
            NET['start_browser'](stack,args,tmp,'descent')
            with (args.output/'probe.log').open('w') as log:
                rc=subprocess.run(['node',HERE/'check-web-descent.mjs',NET['DEBUGGER'],site,
                    assets+'/manifests/'+args.manifest.name,evidence,args.output],stdout=log,stderr=subprocess.STDOUT,
                    timeout=500)
            if rc.returncode:
                raise RuntimeError('Browser check failed, see '+str(args.output/'probe.log'))
            report['browser_result']=json.loads((args.output/'probe.log').read_text().splitlines()[-1])
            observed=re.findall(r'"GET (/(?:manifests|objects)/[^ ]+) HTTP/1\.[01]" (\d+)',(args.output/'assets.log').read_text())
            assert sorted(observed)==sorted(('/'+row['path'],'200') for row in expected['objects'].values())
            report['content_origin_gets']=observed
            report['complete']=True
    finally:
        (args.output/'receipt.json').write_text(json.dumps(report,indent=2)+'\n')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for k in ('manifest','dynamics','s1','output'):
        parser.add_argument(k,type=Path)
    parser.add_argument('--source',type=Path,default=HERE.parents[3],help='Checkout serving the compiled Wasm and Three.js')
    parser.add_argument('--browser',default=shutil.which('chromium'))
    parser.add_argument('--inside',action='store_true',help=argparse.SUPPRESS)
    args=parser.parse_args()
    if args.inside:
        for k in ('manifest','dynamics','s1','output','source'):
            setattr(args,k,getattr(args,k).resolve())
        run(args)
    else:
        subprocess.run(['unshare','--user','--map-root-user',sys.executable,__file__,*sys.argv[1:],'--inside'],check=True)
