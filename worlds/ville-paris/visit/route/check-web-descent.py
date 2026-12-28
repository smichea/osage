#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare the three hosted descent routes to the mapped native Rapier replay in real Chromium."""
import argparse
from collections import Counter
from contextlib import ExitStack
import json
import math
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


def visual_catalogue(index, scene_sha):
    catalog = read(index)
    assert index.name == digest(index)+'.json' and catalog['source_sha256']==scene_sha
    assert catalog['format']=='ville-paris/pages/4'
    assets,tiles = {}, {}
    def add(kind, entry):
        name = entry['file']
        assert name == entry['sha256'] + '.' + {'parent':'coarse','fine':'vpage','texture':'png'}[kind]
        assert re.fullmatch('[0-9a-f]{64}',entry['sha256'])
        asset = dict(kind=kind,sha256=entry['sha256'],bytes=entry['bytes'])
        assert assets.setdefault(name,asset)==asset
        return name
    parent = add('parent',catalog['parent'])
    for t in catalog['tiles']:
        if 'visual' not in t:
            continue
        coord = f"{t['x']}/{t['z']}"
        assert coord not in tiles
        tiles[coord] = dict(file=add('fine', t['visual']),first=t['parent_first'],count=t['parent_count'])
    for texture in catalog.get('texture_resources',[]):
        add('texture',texture)
    assets[index.name] = dict(kind='index',sha256=index.stem,bytes=index.stat().st_size)
    return dict(index=index.name,parent=parent,assets=assets,tiles=tiles)


# The same FFmpeg conversion on both compositor PNGs reports differences
# on 8-bit RGB, independent of the PNG compression and file metadata.
def rgb(root,row):
    shot = row['screenshot']
    path = root/shot['file']
    assert digest(path)==shot['sha256'] and [shot['width'],shot['height']]==row['result']['viewport']
    return subprocess.check_output(['ffmpeg','-v','error','-i',path,'-threads','1','-f','rawvideo','-pix_fmt','rgb24','-'])


def compare_images(directory, reference, report):
    control_file = reference/'receipt.json'
    control = read(control_file)
    assert control['complete'] and control['native_dynamics_sha256']==report['native_dynamics_sha256']
    assert control['s1_local_sha256']==report['s1_local_sha256']
    result = {}
    for name,observed in report['browser_result']['routes'].items():
        original = control['browser_result']['routes'][name]
        assert not original['result'].get('visualPages')
        for key in ('route','manifest','tick','eye','aim','viewport'):
            assert original['result'][key] == observed['result'][key], (name,key)
        a,b=rgb(reference,original),rgb(directory,observed)
        width,height=original['result']['viewport']
        n=width*height
        assert len(a)==len(b)==3*n
        sums=squares=0
        histogram=[0]*256
        for i in range(0,len(a),3):
            dr,dg,db=(abs(a[j]-b[j]) for j in range(i,i+3))
            sums+=dr+dg+db
            squares+=dr*dr+dg*dg+db*db
            histogram[max(dr,dg,db)]+=1
        cumulative=0
        for p95,count in enumerate(histogram):
            cumulative+=count
            if cumulative>=math.ceil(n*.95):
                break
        result[name]=dict(pixels=n,equal_pixels=histogram[0],changed_pixels=n-histogram[0],
                          changed_fraction=(n-histogram[0])/n,mean_absolute_rgb=sums/(3*n),
                          rms_rgb=math.sqrt(squares/(3*n)),p95_max_channel=p95,
                          max_channel=max(i for i,count in enumerate(histogram) if count),
                          resident_sha256=original['screenshot']['sha256'],paged_sha256=observed['screenshot']['sha256'])
    return dict(resident_receipt_sha256=digest(control_file),routes=result)


def compare_direct(directory, reference, report):
    control_file = reference/'receipt.json'
    control = read(control_file)
    assert control['complete'] and digest(reference/'references.json') == control['reference_sha256']
    assert read(reference/'references.json')['renderer'] == 'webgpu-direct'
    for key in ('browser', 'native_dynamics_sha256', 'page_source_sha256'):
        assert control.get(key) == report.get(key), key
    frames = {}
    for name, observed in report['browser_result']['routes'].items():
        original = control['browser_result']['routes'][name]
        for key in ('route', 'manifest', 'tick', 'firstContact', 'eye', 'aim', 'viewport', 'backend'):
            assert observed['result'][key] == original['result'][key], (name, key)
        assert original['result']['backend'] == 'webgpu'
        left, right = (row['result'].get('visualPages') for row in (original, observed))
        if left or right:
            assert left and right and left['index'] == right['index']
            assert sorted(left['residentTiles']) == sorted(right['residentTiles']), name
        assert original['gpuDraws']['adapter'] == observed['gpuDraws']['adapter']
        assert original['gpuDraws']['indirect'] == 0 < observed['gpuDraws']['indirect']
        for row in (original, observed):
            assert row['gpuDraws']['errors'] == []
        a, b = rgb(reference, original), rgb(directory, observed)
        assert a == b, name+' direct and indirect framebuffer pixels differ'
        frames[name] = dict(pixels=len(a)//3, direct=original['screenshot']['sha256'],
                            indirect=observed['screenshot']['sha256'])
    return dict(direct_receipt_sha256=digest(control_file), frames=frames)


def compare_native_pages(prefix, report):
    # Native cold replays restart per route. The browser changes route in the
    # same scene and uses actual HTTP/decode times, so report both set differences.
    checks = {}
    web = report['browser_result']
    for name, data in web['routes'].items():
        path = prefix.parent/(prefix.name+'-'+name+'.json')
        native = read(path)
        assert native['route']==name and native['tick']==data['result']['tick']
        assert native['source_sha256']==report['page_source_sha256']
        assert native['replay_sha256']==web['bodies']['descent']['sha256']
        final = set()
        for event in native['visual_events']:
            key = tuple(event['tile'])
            if event['state']=='ready':
                final.add(key)
            elif event['state']=='evicted':
                final.discard(key)
        browser=set(map(tuple,data['result']['visualPages']['residentTiles']))
        assert browser==final, (name, sorted(browser-final), sorted(final-browser))
        checks[name]=dict(reference_sha256=digest(path),native=sorted(final),browser=sorted(browser),
                          only_native=sorted(final-browser),only_browser=sorted(browser-final),
                          settings=native['settings'])
    return checks


def run(args):
    NET['isolate_network']()
    subprocess.run(['ip','link','set','lo','up'],check=True)
    args.output.mkdir(parents=True,exist_ok=True)
    expected=fixture(args)
    expected['renderer']=args.renderer
    expected['graphics']=args.graphics
    if args.pages is not None:
        expected['pages']=visual_catalogue(args.pages,expected['objects']['visual']['sha256'])
        del expected['objects']['visual']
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
                if role=='assets' and args.pages is not None:
                    flags += ['--visual-pages',args.pages.parent]
                proc=NET['managed'](stack,args.output/(role+'.log'),sys.executable,script,'--port',
                                    str(port),'--state-file',tmp/(role+'.json'),*flags)
                NET['wait_http'](f'http://127.0.0.1:{port}/descent.html',proc)
            software = args.graphics == 'swiftshader'
            flags = []
            if args.renderer in ('webgpu','webgpu-direct') and software:
                flags = ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader',
                         '--use-vulkan=swiftshader', '--enable-features=Vulkan']
            chrome=NET['start_browser'](stack,args,tmp,'descent',extra_args=flags,software=software)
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
            if args.pages is not None:
                page_gets=re.findall(r'"GET /pages/([^ ]+) HTTP/1\.[01]" (\d+)',(args.output/'assets.log').read_text())
                assert all(code=='200' and name in expected['pages']['assets'] for name,code in page_gets)
                report['page_origin_gets']=page_gets
                sys.path.insert(0,str(HERE.parents[1]))
                from paging_checks import visual_owners
                pc=expected['pages']
                owners=report['browser_result']['routes']['roof']['draws']['owners']
                assert owners['parent']==visual_owners((args.pages.parent/pc['parent']).read_bytes())
                for coord,ids in owners['tiles'].items():
                    tile=pc['tiles'][coord]
                    assert ids==visual_owners((args.pages.parent/tile['file']).read_bytes()),coord
                report['matched_visible_source_owners']=dict(parent=len(owners['parent']),tiles=len(owners['tiles']))
                received=report['browser_result']['pageNetwork']['completed']
                wire=Counter(name for name,_ in page_gets)
                fetched=Counter(x['file'] for x in received if not x['disk'])
                aborted=Counter(x['file'] for x in report['browser_result']['pageNetwork']['aborted'])
                # An aborted fetch may stop before its origin sees a GET.
                assert fetched <= wire <= fetched+aborted, (wire,fetched,aborted)
                report['image_comparison']=compare_images(args.output,args.resident,report)
                report['page_source_sha256']=read(args.pages)['source_sha256']
                if args.native_pages:
                    report['native_page_comparison']=compare_native_pages(args.native_pages,report)
                if args.renderer=='webgl2':
                    with (args.output/'navigation.log').open('w') as log:
                        result=subprocess.run(['node',HERE/'check-descent-navigation.mjs',NET['DEBUGGER'],site,
                            assets+'/manifests/'+args.manifest.name,evidence,args.output],stdout=log,stderr=subprocess.STDOUT,
                            timeout=250)
                    if result.returncode:
                        raise RuntimeError('Navigation check failed, see '+str(args.output/'navigation.log'))
                    report['navigation']=read(args.output/'navigation.log')
            if args.device_loss:
                with (args.output/'device-loss.log').open('w') as log:
                    subprocess.run(['node',HERE/'check-descent-device-loss.mjs',NET['DEBUGGER'],site,
                        assets+'/manifests/'+args.manifest.name,evidence,args.output],stdout=log,stderr=subprocess.STDOUT,
                        check=True,timeout=500)
                report['device_loss']=read(args.output/'device-loss.log')
            NET['stop_browser'](chrome)
            if args.direct_reference:
                report['direct_comparison']=compare_direct(args.output,args.direct_reference,report)
            report['complete']=True
    finally:
        (args.output/'receipt.json').write_text(json.dumps(report,indent=2)+'\n')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for k in ('manifest','dynamics','s1','output'):
        parser.add_argument(k,type=Path)
    parser.add_argument('--source',type=Path,default=HERE.parents[3],help='Checkout serving the compiled Wasm and Three.js')
    parser.add_argument('--renderer',choices=['webgl2','webgpu','webgpu-direct','webgpu-fallback'],default='webgl2')
    parser.add_argument('--pages',type=Path,help='Content-addressed visual page index')
    parser.add_argument('--resident',type=Path,help='Resident receipt and PNG directory (default: sibling browser/)')
    parser.add_argument('--native-pages',type=Path,help='Prefix of native -rail/-road/-roof.json headless page receipts')
    parser.add_argument('--graphics',choices=['swiftshader','hardware'],default='swiftshader',
                        help='Use the software control or require a hardware adapter from the local Chromium installation')
    parser.add_argument('--device-loss',action='store_true',help='Destroy the live WebGPU device on rail and roof and verify WebGL2 recovery')
    parser.add_argument('--direct-reference',type=Path,help='Require identical pixels to a complete webgpu-direct control')
    parser.add_argument('--browser',default=shutil.which('chromium'))
    parser.add_argument('--inside',action='store_true',help=argparse.SUPPRESS)
    args=parser.parse_args()
    if args.device_loss and args.renderer!='webgpu':
        parser.error('--device-loss requires --renderer webgpu')
    if args.inside:
        for k in ('manifest','dynamics','s1','output','source'):
            setattr(args,k,getattr(args,k).resolve())
        if args.pages:
            args.pages=args.pages.resolve()
            args.resident=(args.resident or args.output.parent/'browser').resolve()
            if args.resident==args.output:
                parser.error('Use separate directories for resident references and paged evidence')
        if args.direct_reference:
            if args.renderer != 'webgpu' or args.output == args.direct_reference.resolve():
                parser.error('Use --renderer webgpu and separate direct and indirect directories')
            args.direct_reference=args.direct_reference.resolve()
        run(args)
    else:
        subprocess.run(['unshare','--user','--map-root-user',sys.executable,__file__,*sys.argv[1:],'--inside'],check=True)
