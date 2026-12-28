#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Replay the optional Grenelle sporting course using three live TS SDK sessions in a private S5 network."""
import argparse
from contextlib import ExitStack
import hashlib
import json
import math
import os
from pathlib import Path
import runpy
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
NETWORK = runpy.run_path(str(HERE / 'visit/route/check-s5.py'))


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def write(path, value):
    path.write_text(json.dumps(value, indent=2, allow_nan=False) + '\n')


def percentile(values, fraction):
    return sorted(values)[math.ceil(len(values) * fraction) - 1]


def bridge_course(start, direction, grid, heights):
    """Locate a supported 100 m line extending from the visit entrance onto the bridge."""
    cell = grid['cell']
    columns, rows = grid['columns'], grid['rows']
    if len(heights) != 4 * rows * columns:
        raise ValueError('Invalid bridge support grid size')
    length = math.hypot(*direction)
    dx, dz = (-v / length for v in direction)
    origin_x, origin_z = grid['origin']
    samples = []
    for index in range(401):
        distance = index / 4
        x, z = start[0] + dx * distance, start[1] + dz * distance
        col = math.floor((x - origin_x) / cell)
        row = math.floor((z - origin_z) / cell)
        if not (0 <= col < columns and 0 <= row < rows):
            raise ValueError('100 m course needs the full declared support grid')
        height = struct.unpack_from('<f', heights, 4 * (row * columns + col))[0]
        if not math.isfinite(height):
            raise ValueError('Bridge course crosses an unsupported cell')
        samples.append((x, height, z))
    return samples[200], samples[-1], (dx, dz)


def inputs(manifest, output, bridge_100m=False):
    data = json.loads(manifest.read_bytes())
    if manifest.stem != digest(manifest):
        raise ValueError('Selected manifest differs from its digest')
    def role(key):
        row = data['files'][key]
        path = manifest.parent.parent / row['path']
        if digest(path) != row['sha256'] or path.stat().st_size != row['bytes']:
            raise ValueError(f'Corrupt {key} object')
        return json.loads(path.read_bytes())
    route, grid = role('route'), role('walkHeader')
    # The gate and goal use two distinct authored points on the original straight bridge walk.
    start, middle, goal = route['route'][:3]
    x, z = middle['xz']
    dx, dz = (b-a for a,b in zip(start['xz'],goal['xz'],strict=True))
    length = math.hypot(dx,dz)
    middle_y = middle['y']
    waypoint = dict(goal=goal['xz'], wtPort=NETWORK['WT'])
    if bridge_100m:
        # Move away from the quay along the published bridge centreline. The actual origin
        # will be the actor's assigned admission, so keep the navigation target relative to it.
        entry = data['files']['walkHeights']
        heights = (manifest.parent.parent / entry['path']).read_bytes()
        if hashlib.sha256(heights).hexdigest() != entry['sha256']:
            raise ValueError('Corrupt walkHeights object')
        midpoint, endpoint, (dx, dz) = bridge_course(start['xz'], route['bridge_direction_xz'], grid, heights)
        x, middle_y, z = midpoint
        length = 1.
        waypoint.update(bridgeOffset=[100 * dx, 100 * dz], goal=[endpoint[0], endpoint[2]])
    descriptions = dict(manifest_sha256=manifest.stem, gates=[dict(centre=[x,middle_y+1.65,z],
                        half_extents=[1.6,1.,1.6],travel=[6.*dz/length,0.,-6.*dx/length], period_ticks=48)])
    write(output/'course.json', descriptions)
    write(output/'waypoint.json', waypoint)
    result = dict(manifest=manifest.stem, route_sha256=data['files']['route']['sha256'],
                grid_header_sha256=data['files']['walkHeader']['sha256'], source_waypoints=([start] if bridge_100m else [start,middle,goal]),
                grid_size_m=[grid['cell']*grid['columns'],grid['cell']*grid['rows']], course=descriptions)
    if bridge_100m:
        result['waypoint'] = waypoint
    return result


PEER_WS, PEER_WT = 7880, 7881


def start_clock(stack, clock, hold_file=None, releases=None, schedule=None):
    """Release shared 30 Hz world boundaries without exposing a partially written number."""
    done = threading.Event()
    def advance():
        start = time.monotonic()
        last = 100
        while not done.is_set():
            tick = 100 + int((time.monotonic() - start) * 30)
            # Only the optional walker transfer trial holds a future exact boundary.
            if hold_file is not None:
                try:
                    limit = int(hold_file.read_text())
                except FileNotFoundError:
                    limit = None
                if limit is not None and tick >= limit:
                    tick = limit
                    start = time.monotonic() - (limit - 100) / 30
            if tick > last:
                staged = clock.with_suffix('.next')
                staged.write_text(str(tick))
                if schedule is not None:
                    deadline = start + (tick - 100) / 30
                    early = time.monotonic()
                if releases is not None:
                    before = time.time_ns()//1000
                staged.replace(clock)
                if releases is not None:
                    releases.append((tick, before, time.time_ns()//1000))
                if schedule is not None:
                    schedule.append((tick, round((early-deadline)*1e6),
                                     round((time.monotonic()-deadline)*1e6)))
                last = tick
            done.wait(max(.001, (tick - 99) / 30 + start - time.monotonic()))
    worker = threading.Thread(target=advance, name='Paris shared clock')
    worker.start()
    def stop():
        done.set()
        worker.join()
    stack.callback(stop)


def start_regions(stack, directory, server, manifest, site, course, score, regional, trace, target_handoff=False, score_trace=False, publication_trace=False, stages=None, both_readers=False, stream_trace=False, pair_writes=False, tick_group=False, quinn_sender=False, releases=None, shooter_clock=False, schedule=None, markers=False, view_stages=False, draw_trace=False):
    pids = {}
    sides = [('A', NETWORK['WS'], NETWORK['WT'])]
    if regional:
        sides.append(('B', PEER_WS, PEER_WT))
        ids = score.with_suffix('.ids')
        clock = score.with_suffix('.clock')
        clock.write_text('100')
        subprocess.run([server, '--visit-manifest', manifest, '--content-url', site+'/', '--create-entity-id-ledger', ids, '1000', '256'], check=True)
    for region, ws, wt in sides:
        config = []
        if regional:
            config = ['--visit-fixed-walk', '--region-tick-file', clock, '--entity-id-ledger', ids,
                      '--visit-tag-history', score.with_suffix('.frames'), '--visit-tag-region', region,
                      '--visit-tag-peer', 'B' if region == 'A' else 'A', '--visit-tag-gate-region', 'B']
        if pair_writes and region == 'B':
            config.append('--visit-tag-pair-writes')
        if tick_group and region == 'B':
            config.append('--visit-tag-tick-group')
        if target_handoff:
            config.extend(['--visit-walker-region', region, '--visit-walker-store', score.with_suffix('.walker')])
        env = dict(os.environ)
        if trace:
            env['RUST_LOG'] = 'info,quinn::connection=debug,quinn_proto::connection::streams::state=trace'
        if shooter_clock and region == 'A':
            env['RUST_LOG'] += ',osage_action_timing=trace,osage_tag_timing=trace,osage_input_cutoff=trace,osage_update_stages=trace'
        if (quinn_sender and region == 'B') or (markers and region == 'A'):
            # Quinn's packet-builder spans identify the connection, packet space and PN.
            env['RUST_LOG'] += ',quinn_proto::connection=trace'
        if stream_trace:
            env['RUST_LOG'] += ',osage_stream_write=trace'
            env['OSAGE_TRACE_PUBLIC_COMPONENT'] = 'paris.tag_player/1'
        env.pop('OSAGE_TRACE_PUBLIC_CHANGE',None)
        if draw_trace and region == 'A':
            env['RUST_LOG'] += ',osage_state_selection=trace'
        if view_stages and region == 'A':
            env['RUST_LOG'] += ',osage_publication=trace,osage_region_publication=trace,osage_publication_batch=trace'
            env['OSAGE_TRACE_PUBLIC_CHANGE'] = 'paris.tag_display/1'
            env.pop('OSAGE_SYNC_PUBLICATION_TRACE',None)
        if score_trace:
            env['RUST_LOG'] = env.get('RUST_LOG','info') + ',osage_tag_commit=trace'
        if publication_trace:
            env['RUST_LOG'] += ',osage_publication=trace'
            env['OSAGE_TRACE_PUBLIC_COMPONENT'] = 'paris.tag_player/1'
        if stages:
            env['RUST_LOG'] += ',osage_publication_batch=trace,osage_region_publication=trace'
            if region == 'B' or both_readers:
                env['RUST_LOG'] += ',osage_score_read=trace,osage_score_component=trace'
            if stages == 'sync':
                env['OSAGE_SYNC_PUBLICATION_TRACE'] = '1'
            else:
                env.pop('OSAGE_SYNC_PUBLICATION_TRACE', None)
        proc = NETWORK['managed'](stack, directory/('server.log' if region == 'A' else 'target-server.log'),
            server, '--visit-manifest', manifest, '--content-url', site+'/', '--visit-tag-course', course,
            '--visit-tag-store', score, '--trust-dev-issuer', '--listen', f'127.0.0.1:{ws}',
            '--webtransport', f'127.0.0.1:{wt}', *config, env=env)
        NETWORK['wait_http'](f'http://127.0.0.1:{ws}/.well-known/osage/webtransport', proc)
        pids[region] = proc.pid
    if regional:
        start_clock(stack, clock, score.with_suffix('.hold') if target_handoff else None, releases, schedule)
    return pids


def run(args, setup_inputs=inputs):
    args.out.mkdir(parents=True,exist_ok=True)
    regional = getattr(args, 'regional', False)
    route_view = getattr(args, 'route_view', False)
    boundary_handoff = getattr(args, 'boundary_handoff', False)
    target_boundary = getattr(args, 'target_boundary_handoff', False)
    target_handoff = getattr(args, 'target_handoff', False) or boundary_handoff or target_boundary
    source = getattr(args, 'source', HERE.parents[1])
    background = getattr(args, 'score_background_players', 0)
    rounds = getattr(args, 'score_rounds', 24)
    stages = getattr(args, 'score_stage_trace', None)
    both_readers = getattr(args, 'score_both_readers', False)
    stream_trace = getattr(args, 'score_stream_trace', False)
    reader_format = getattr(args, 'score_reader_format', None)
    score_channel = getattr(args, 'score_channel', None)
    publication_trace = bool(getattr(args, 'score_publication_trace', False) or stages)
    score_trace = bool(getattr(args, 'score_commit_trace', False) or background or publication_trace)
    probe = HERE/'visit/route'/('check-regional-tag-view.mjs' if route_view else 'check-tag-wire.mjs')
    seed = getattr(args,'seed',42)
    NETWORK['isolate_network']()
    if args.local:
        subprocess.run(['ip','link','set','lo','up'],check=True)
    else:
        services = NETWORK['SERVICES']
        if regional:
            services = [(protocol, (*ports, PEER_WS) if NETWORK['WS'] in ports else
                         (*ports, PEER_WT) if NETWORK['WT'] in ports else ports, band)
                        for protocol, ports, band in services]
        NETWORK['netem'](services,seed=seed)
    report = dict(inputs=setup_inputs(args.manifest,args.out,args.bridge_100m),server_sha256=digest(args.server),
                  probe_sha256=digest(probe), walk_probe_sha256=digest(HERE/'visit/route/tag-wire-walk.mjs'),
                  topology='regional' if regional else 'single', route_view=route_view,
                  score_commit_trace=score_trace, score_publication_trace=publication_trace, score_stage_trace=stages, score_both_readers=both_readers, score_stream_trace=stream_trace, score_background_players=background, score_rounds=rounds,
                  sdk_checkout=str(args.sdk_root), sdk_session_sha256=digest(args.sdk_root/'packages/sdk-ts/dist/session.js'),
                  chromium=subprocess.check_output([args.browser,'--version'],text=True).strip(),
                  profile='loopback' if args.local else f'S5 netem seed {seed}', cells=[], complete=False)
    suspend_incoming = getattr(args, 'suspend_incoming_target', False)
    page_suffix = getattr(args, 'page_suffix_reader', None)
    if score_channel:
        report['score_channel'] = score_channel
        report['sdk_protocol_sha256'] = digest(args.sdk_root/'packages/sdk-ts/dist/gen/osage/v0/protocol_pb.js')
    if reader_format:
        report['score_reader_format'] = reader_format
        report['sdk_suffix_sha256'] = digest(args.sdk_root/'packages/sdk-ts/dist/suffix.js')
    frame_window = getattr(args, 'page_frame_window', None)
    if frame_window:
        report['page_frame_window'] = frame_window
        report['frame_probe_sha256'] = digest(HERE/'visit/route/sport-frame-window.mjs')
        report['page_gpu'] = getattr(args,'page_gpu','software')
        report['viewport_profile_sha256'] = digest(HERE/'visit/route/sport-viewport-profile.mjs')
        report['target_page_sha256'] = digest(HERE/'visit/route/tag-target-page.mjs')
    if page_suffix:
        report['page_suffix_reader'] = page_suffix
    if page_suffix or frame_window:
        report['page_format_probe_sha256'] = digest(HERE/'visit/route/tag-page-format.mjs')
        report['page_sources_sha256'] = {name:digest(source/'worlds/ville-paris/visit/route'/name)
                                         for name in ('client.js','shared.js','tag.js','tag-view.js')}
    if suspend_incoming:
        report['suspend_incoming_target'] = True
        report['process_probe_sha256'] = digest(HERE/'visit/route/tag-incoming-suspension.mjs')
        report['stop_guard_sha256'] = digest(HERE/'visit/route/tag-stop-between-transactions.py')
    if getattr(args,'score_pair_writes',False):
        report['score_pair_writes_on']='B'
    if stream_trace:
        report['score_browser_audit_sha256'] = digest(HERE/'check-score-browser.py')
        report['stream_audit_sha256'] = digest(HERE/'check-score-stream.py')
        report['sdk_framing_sha256'] = digest(args.sdk_root/'packages/sdk-ts/dist/framing.js')
    if getattr(args,'score_quinn_sender_trace',False):
        report['quinn_sender_trace_on']='B'
    if score_channel:
        if getattr(args,'score_shooter_clock',False):
            report['score_shooter_clock_on'] = 'A'
            report['score_markers'] = getattr(args,'score_markers',False)
            report['score_views'] = getattr(args,'score_views',False)
            report['score_view_stages'] = getattr(args,'score_view_stages',False)
        report['score_project_target'] = getattr(args,'score_project_target',False)
        report['score_draw_trace'] = getattr(args,'score_draw_trace',False)
        report['score_project_shooter'] = getattr(args,'score_project_shooter',False)
        report['sdk_world_sha256'] = digest(args.sdk_root/'packages/sdk-ts/dist/world.js')
    if getattr(args,'score_tick_group',False):
        report['score_tick_group_on']='B'
    if target_boundary or boundary_handoff:
        report['target_boundary_handoff' if target_boundary else 'boundary_handoff'] = True
        if target_boundary:
            report['target_page_sha256'] = digest(HERE/'visit/route/tag-target-page.mjs')
        report['boundary_probe_sha256'] = digest(HERE/'visit/route/tag-view-boundary.mjs')
    elif target_handoff:
        report['target_handoff'] = True
        report['handoff_probe_sha256'] = digest(HERE/'visit/route/tag-view-handoff.mjs')
    if regional or args.local:
        wp = args.out/'waypoint.json'
        waypoint = json.loads(wp.read_text())
        if args.local:
            waypoint['loopback'] = True
        if regional:
            waypoint.update(manifest=args.manifest.stem, peerGateway=f'ws://127.0.0.1:{PEER_WS}', wtPortB=PEER_WT)
        write(wp, waypoint)
        report['inputs']['waypoint'] = waypoint
    report_path=args.out/'receipt.json'
    write(report_path,report)
    try:
        with tempfile.TemporaryDirectory() as name, ExitStack() as suite:
            tmp=Path(name)
            server=tmp/'paris-server'
            subprocess.run(['cp','--reflink=auto',args.server,server],check=True)
            if digest(server)!=report['server_sha256']:
                raise ValueError('Server executable replaced while staging')
            site=NETWORK['SITE']
            hosting=NETWORK['managed'](suite,args.out/'site.log',sys.executable,
                    source/'worlds/ville-paris/serve-visit.py','--port',str(NETWORK['WEB']),
                    '--content-dir',args.manifest.parent.parent,'--state-file',tmp/'http.json',
                    env={**os.environ, 'OSAGE_VISIT_BUILT_ROOT':str(args.sdk_root)})
            NETWORK['wait_http'](site+'/route.html',hosting)
            NETWORK['wait_http'](site+'/osage-sdk/index.js',hosting)
            for transport in args.transports:
                trace = bool(args.quic_trace or score_channel) and transport == 'webtransport'
                cell_dir=args.out/transport
                cell_dir.mkdir(exist_ok=True)
                with ExitStack() as cell:
                    state=tmp/(transport+'-journal.json')
                    timed = getattr(args,'score_shooter_clock',False)
                    markers = getattr(args,"score_markers",False)
                    releases, schedule = ([], []) if timed else (None, None)
                    pids = start_regions(cell,cell_dir,server,args.manifest,site,args.out/'course.json',state,regional,trace,target_handoff,score_trace,publication_trace,stages,both_readers,stream_trace or (score_channel and trace), getattr(args, 'score_pair_writes', False),getattr(args, 'score_tick_group', False), getattr(args, 'score_quinn_sender_trace', False),
                        releases=releases, shooter_clock=timed, schedule=schedule, markers=markers, view_stages=getattr(args,"score_view_stages",False), draw_trace=getattr(args,"score_draw_trace",False))
                    credentials=[subprocess.check_output([args.issuer,principal,'A2','osage-paris','60'],text=True).strip()
                                 for principal in ['tag-wire-a','tag-wire-b',*(f'tag-load-{i}' for i in range(background))]]
                    chrome = NETWORK['start_browser'](cell,SimpleNamespace(output=cell_dir,browser=args.browser),tmp,transport,
                        [f'--log-net-log={cell_dir}/netlog.json'] if trace else [],
                        software=getattr(args,'page_gpu','software')=='software')
                    queues=NETWORK['qdiscs']()
                    env={**os.environ,'OSAGE_TAG_CREDENTIALS':json.dumps(credentials),'OSAGE_TAG_ROUNDS':str(rounds)}
                    env['OSAGE_SCORE_VIEWS'] = '1' if getattr(args,'score_views',False) else '0'
                    env['OSAGE_SCORE_MARKERS'] = '1' if markers else '0'
                    env.pop('OSAGE_SCORE_CLOCK_DIR',None)
                    if timed:
                        env['OSAGE_SCORE_CLOCK_DIR'] = str(cell_dir)
                    if frame_window:
                        env['OSAGE_SPORT_FRAME_WINDOW'] = frame_window
                        env['OSAGE_SPORT_PAGE_GPU'] = getattr(args,'page_gpu','software')
                    if target_handoff:
                        env['OSAGE_TAG_HANDOFF'] = json.dumps(dict(server=str(server),journal=str(state.with_suffix('.walker')),
                            clock=str(state.with_suffix('.clock')),hold=str(state.with_suffix('.hold')),boundary=boundary_handoff or target_boundary,targetBoundary=target_boundary,
                            suspendIncoming=pids if suspend_incoming else None,pageSuffix=page_suffix))
                    if trace:
                        env['OSAGE_TAG_QUIC_TRACE']='1'
                    if score_channel:
                        env['OSAGE_SCORE_CHANNEL']=score_channel
                        env['OSAGE_SCORE_DRAW_TRACE']=str(cell_dir/'shooter-draws.json') if report['score_draw_trace'] else ''
                        env['OSAGE_SCORE_PROJECT_TARGET']='1' if report['score_project_target'] else '0'
                        env['OSAGE_SCORE_PROJECT_SHOOTER']='1' if report['score_project_shooter'] else '0'
                    if reader_format:
                        env['OSAGE_SCORE_READER_FORMAT']=reader_format
                    if stream_trace:
                        env['OSAGE_SCORE_STREAM_TRACE']='1'
                    command=['node',probe,NETWORK['DEBUGGER'],site,NETWORK['GATEWAY']]
                    if route_view:
                        command.extend([waypoint['peerGateway'],transport,args.out/'waypoint.json'])
                    else:
                        command.extend([transport,args.out/'waypoint.json',state])
                    with (cell_dir/'probe.log').open('w') as log:
                        result=subprocess.run(command,env=env,stdout=log,stderr=subprocess.STDOUT,timeout=210 + 3*(rounds-24) if regional else 150)
                    if result.returncode:
                        raise RuntimeError(f'Tag wire test failed; read {cell_dir}/probe.log')
                    if stages or score_channel:
                        if trace:
                            chrome.wait(timeout=10)
                        cell.close()  # Freeze region logs, including tick-by-tick journal reads, before hashing them.
                    if timed:
                        shutil.copyfile(state,cell_dir/'score-journal.json')
                        write(cell_dir/'tick-releases.json',dict(unix_us=releases,late_us=schedule))
                    trial=json.loads((cell_dir/'probe.log').read_text().splitlines()[-1])
                    if route_view:
                        report['cells'].append(dict(trial=trial,summary={'transport':transport},
                            queues_before=queues,queues_after=NETWORK['qdiscs']()))
                        write(report_path,report)
                        continue
                    rows=trial['rounds']
                    summary={name:[round(percentile([r[k] for r in rows],frac),2) for frac in (.5,.95,1)]
                             for name,k in [('action_ms','actionMs'),('echo_rtt_ms','rttMs')]}
                    tick_ms=1000/30
                    summary.update(rounds=len(rows), tag_count=sum(r['decision']==1 for r in rows),
                                   blocked_count=sum(r['decision']==2 for r in rows), miss_count=sum(r['decision']==3 for r in rows),
                                   paired_excess_p95_ms=round(percentile([r['actionMs']-r['rttMs'] for r in rows],.95),2),
                                   known_commit_geometry=sum('expectedAtCommit' in r for r in rows),
                                   historic_decision_differs_from_commit_geometry=sum(
                                       r['expected'] != r['expectedAtCommit'] for r in rows if 'expectedAtCommit' in r),
                                   samples_within_echo_plus_two_ticks=sum(r['actionMs']<=r['rttMs']+2*tick_ms for r in rows))
                    if score_trace:
                        score_latency = runpy.run_path(str(HERE/'check-tag-score.py'))['audit'](cell_dir)
                        write(cell_dir/'score-latency.json', score_latency)
                        summary['commit_to_sdk_ms'] = score_latency['summary']
                    if regional:
                        for field in ('targetConvergenceMs', 'scoreConvergenceMs', 'viewToCommitTicks'):
                            values = [r[field] for r in rows if field in r]
                            summary[field] = [round(percentile(values, f), 2) for f in (.5,.95,1)]
                        summary.update(pending=len([r for r in rows if r['pending']]),
                            common_display_ticks=sum(len(r['displayReplicas']) == 3 for r in rows),
                            blackout_ms=round(trial['cut']['heldMs'],1))
                    if transport == 'websocket':
                        clean = [r for r in rows if r['namespaceTcpRetransmits'] == 0]
                        summary['tcp_no_retransmit_samples'] = len(clean)
                        if clean:
                            summary['socket_srtt_ms_p50_p95_max'] = [
                                round(percentile([r['socketSrttMs'] for r in clean], f), 2) for f in (.5, .95, 1)]
                            summary['tcp_action_minus_srtt_p95_ms'] = round(
                                percentile([r['actionMs'] - r['socketSrttMs'] for r in clean], .95), 2)
                            summary['within_socket_srtt_plus_two_ticks'] = sum(
                                r['actionMs'] <= r['socketSrttMs'] + 2*tick_ms for r in clean)
                    unconfirmed = False
                    suffix = ''
                    if trace and not score_channel:
                        chrome.wait(timeout=10)  # Flush the NetLog footer after Browser.close.
                        if stream_trace:
                            outage = runpy.run_path(str(HERE/'check-score-outage.py'))['audit'](cell_dir)
                            write(cell_dir/'score-outage.json',outage)
                        quic = runpy.run_path(str(HERE/'check-tag-quic.py'))
                        try:
                            saved = quic['audit'](cell_dir)
                        except quic['UnconfirmedLossControl'] as error:
                            if not reader_format:
                                raise
                            # Keep exact raw byte coverage independently of the historical loss witness.
                            unconfirmed = True
                            suffix = '-unconfirmed'
                            summary['unconfirmed_quic_control'] = str(error)
                        else:
                            write(cell_dir/'transport.json', saved)
                            summary['quic'] = saved['summary']
                        if score_trace and not unconfirmed:
                            delivery = runpy.run_path(str(HERE/'check-score-delivery.py'))['audit'](cell_dir)
                            write(cell_dir/'score-delivery.json', delivery)
                            summary['quic_score_delivery_ms'] = delivery['summary']
                    if score_channel:
                        channel = runpy.run_path(str(HERE/'check-score-channel.py'))['audit'](
                            cell_dir,score_channel,shooter=timed)
                        if timed:
                            if getattr(args,'score_views',False) and any(
                                    'delivery' not in r for r in channel['summary']['shooter']['requests']):
                                raise ValueError('missing shooter views')
                            if markers and not channel['summary']['shooter']['markers']:
                                raise ValueError('missing shooter markers')
                            if getattr(args,'score_view_stages',False) and any(
                                    'publication' not in r['delivery'] for r in channel['summary']['shooter']['requests']):
                                raise ValueError('missing shooter publication trace')
                            write(cell_dir/'shooter-clock.json',channel)
                            channel['summary'].pop('shooter')
                        write(cell_dir/'score-channel.json', channel)
                        summary['score_channel'] = channel['summary']
                        if report['score_draw_trace']:
                            replay = HERE/'check-shooter-draws.mjs'
                            draws = json.loads(subprocess.check_output(['node',replay,cell_dir]))
                            if draws['world_sha256'] != report['sdk_world_sha256']:
                                raise ValueError('draw replay used another SDK World')
                            write(cell_dir/'draw-replay.json',draws)
                            summary['draw_replay'] = dict(stats=draws['stats'],repeats=draws['repeats']['stats'],
                                                          codec=draws['codec'],trace_sha256=draws['trace_sha256'],
                                                          replay_sha256=digest(replay))
                        if getattr(args, 'score_quinn_sender_trace', False):
                            sender = runpy.run_path(str(HERE/'check-score-quinn-sender.py'))['audit'](cell_dir, require_sender=True)
                            write(cell_dir/'score-quinn-sender.json', sender)
                            summary['quinn_sender'] = sender['summary']
                    if publication_trace:
                        publication = runpy.run_path(str(HERE/'check-tag-publication.py'))['audit'](cell_dir,unconfirmed)
                        write(cell_dir/('score-publication'+suffix+'.json'), publication)
                        summary['score_publication_ms'] = publication['summary']
                    if stages:
                        stages_report = runpy.run_path(str(HERE/'check-tag-stages.py'))['audit'](cell_dir, publication, stages, both_readers)
                        write(cell_dir/('score-stages'+suffix+'.json'), stages_report)
                        summary['score_stages_ms'] = stages_report['summary']
                    if stream_trace:
                        stream = runpy.run_path(str(HERE/'check-score-stream.py'))['audit'](cell_dir,unconfirmed)
                        write(cell_dir/('score-stream'+suffix+'.json'),stream)
                        summary['score_stream_ms'] = stream['summary']
                        browser = runpy.run_path(str(HERE/'check-score-browser.py'))['audit'](cell_dir,unconfirmed)
                        write(cell_dir/('score-browser'+suffix+'.json'), browser)
                        summary['score_browser_ms'] = browser['summary']
                        if reader_format:
                            gaps = runpy.run_path(str(HERE/'check-score-gaps.py'))['audit'](cell_dir, unconfirmed)
                            write(cell_dir/('score-gaps'+suffix+'.json'), gaps)
                            summary['score_gap_audit_sha256'] = gaps['audit_sha256']
                            summary['score_prefix_gaps'] = gaps['target_summary']
                            if getattr(args, 'score_writer_bounds', False):
                                bounds = runpy.run_path(str(HERE/'check-score-write-prefix.py'))['audit'](cell_dir, unconfirmed)
                                write(cell_dir/('score-write-prefix'+suffix+'.json'), bounds)
                                summary['score_writer_bounds'] = bounds['ordinary_targets']
                    if reader_format:
                        codec = runpy.run_path(str(HERE/'check-score-codec.py'))['audit'](cell_dir,report)
                        write(cell_dir/('score-codec'+suffix+'.json'),codec)
                        summary['score_reader_codec'] = codec['summary']
                    report['cells'].append(dict(summary=summary,trial=trial,queues_before=queues,queues_after=NETWORK['qdiscs']()))
                    write(report_path,report)
            report['complete']=True
    finally:
        write(report_path,report)
    print(json.dumps([cell['summary'] for cell in report['cells']],indent=2))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for key in ('manifest','server','issuer','out'):
        parser.add_argument(key,type=Path)
    parser.add_argument('--sdk-root',type=Path,default=HERE.parents[1],help='Built checkout used only to serve the browser SDK')
    parser.add_argument('--source',type=Path,default=HERE.parents[1],help='Checkout providing the real route page and its scripts')
    parser.add_argument('--seed',type=int,help='Positive S5 netem seed (default 42)')
    parser.add_argument('--regional',action='store_true',help='Place the shooter on A and the target, observer and gate on B')
    parser.add_argument('--score-commit-trace',action='store_true',
                        help='Measure the first SDK score observation from the durable regional journal commit')
    parser.add_argument('--score-reader-format',choices=['off','mixed'],help='Instrument every regional reliable reader; mixed requests compact sporting poses on b, load-0 and load-1')
    parser.add_argument('--score-writer-bounds',action='store_true',help='Join per-session write bounds at public enqueue to the receiver’s final missing bytes')
    parser.add_argument('--score-pair-writes',action='store_true',help='Pair consecutive matching sporting changes on region B’s negotiated independent stream')
    parser.add_argument('--score-channel',choices=['game','independent'],
                        help='Compare reliable score delivery on four of seven ordinary regional sessions')
    parser.add_argument('--score-stream-trace',action='store_true',help='Bind exact reliable score frames to the writer, Quinn and Chromium')
    parser.add_argument('--score-both-readers',action='store_true',help='Record both regions’ score reads to identify lock contention')
    parser.add_argument('--score-stage-trace',choices=['deferred','sync'],help='Trace regional journal, ECS, fanout and public FIFO edges; choose log emission outside or inside the router lock')
    parser.add_argument('--score-quinn-sender-trace',action='store_true',help='Record Quinn packet spans and transport decisions on region B for the independent score replay')
    parser.add_argument('--score-draw-trace',action='store_true',help='Capture shooter State selection and browser frame samples for projection replay')
    parser.add_argument('--score-view-stages',action='store_true',help='Measure shooter display publication, stream writes and Quinn scheduling')
    parser.add_argument('--score-views',action='store_true',help='Trace the four reliable display frames used by each shooter view')
    parser.add_argument('--score-markers',action='store_true',help='Measure inert datagrams one step after each timed submission')
    parser.add_argument('--score-shooter-clock',action='store_true',help='Capture gateway A and regional frame clocks with the durable score journal')
    parser.add_argument('--score-project-target',action='store_true',help='Project overlapping transforms from reliable sporting displays on b only')
    parser.add_argument('--score-project-shooter',action='store_true',help='Project overlapping transforms from reliable sporting displays on a only')
    parser.add_argument('--score-tick-group',action='store_true',help='Offer complete same-tick sporting pairs from region B')
    parser.add_argument('--score-publication-trace',action='store_true',help='Include durable commit and per-session public FIFO publication timing')
    parser.add_argument('--score-rounds',type=int,default=24,help='Regional wire attempts; each six yield three target points')
    parser.add_argument('--score-background-players',type=int,default=0,
                        help='Additional moving SDK players, equally split between the two sporting gateways')
    parser.add_argument('--target-handoff',action='store_true',help='Transfer the rendered target from B to A across a real click')
    parser.add_argument('--target-boundary-handoff',action='store_true',help='Drive the target page across a bridge boundary while the shooter remains on A')
    parser.add_argument('--page-suffix-reader',choices=['A','B'],help='Opt only this route page into reliable TagDisplay suffixes during the target suspension trial')
    parser.add_argument('--suspend-incoming-target',action='store_true',help='Suspend the incoming Paris process after the target-boundary decision, before its first confirmed step')
    parser.add_argument('--boundary-handoff',action='store_true',help='Walk the route player across a fixed bridge boundary and delay the ownership decision')
    parser.add_argument('--page-gpu',choices=['software','system'],default='software',
                        help='Chromium GPU backend for a single sporting viewport')
    parser.add_argument('--page-frame-window', choices=['absolute','compact-target','single-absolute','single-compact'],
                        help='Measure two 720p pages, or one 720p shooter with two headless SDK readers')
    parser.add_argument('--route-view',action='store_true',help='Exercise the visible regional route page')
    parser.add_argument('--browser',default=shutil.which('chromium'))
    parser.add_argument('--transports',nargs='+',choices=['websocket','webtransport'],default=['websocket','webtransport'])
    parser.add_argument('--bridge-100m', action='store_true', help='Walk 100 m along the existing bridge on a full-support grid')
    parser.add_argument('--quic-trace',action='store_true')
    parser.add_argument('--local',action='store_true')
    parser.add_argument('--inside',action='store_true',help=argparse.SUPPRESS)
    args=parser.parse_args()
    if args.seed is not None and (args.local or not 1 <= args.seed < 2**32):
        parser.error('--seed needs S5 and a positive 32-bit integer')
    if args.seed is None:
        args.seed = 42
    if args.score_rounds < 24 or args.score_rounds % 6 or (args.score_rounds != 24 and (not args.regional or args.route_view)):
        parser.error('--score-rounds requires a multiple of six, at least 24, on the regional wire probe')
    if args.score_view_stages and (not args.score_views or not args.score_markers or args.score_stage_trace):
        parser.error('--score-view-stages requires --score-views and --score-markers without --score-stage-trace')
    if args.score_views and not args.score_shooter_clock:
        parser.error('--score-views requires --score-shooter-clock')
    if args.score_markers and not args.score_shooter_clock:
        parser.error('--score-markers requires --score-shooter-clock')
    if args.score_shooter_clock and not (args.score_quinn_sender_trace and args.score_tick_group):
        parser.error('--score-shooter-clock requires --score-tick-group and --score-quinn-sender-trace')
    if args.score_draw_trace and not args.score_project_shooter:
        parser.error('--score-draw-trace requires --score-project-shooter')
    if args.score_project_shooter and (args.score_project_target or not args.score_view_stages):
        parser.error('--score-project-shooter requires --score-view-stages and an unprojected target')
    if args.score_project_target and not (args.score_quinn_sender_trace and args.score_tick_group):
        parser.error('--score-project-target requires --score-tick-group and --score-quinn-sender-trace')
    if args.score_quinn_sender_trace and (not args.regional or args.score_channel != 'independent' or args.transports != ['webtransport']):
        parser.error('--score-quinn-sender-trace needs a regional independent WebTransport score cell')
    if args.score_pair_writes and args.score_tick_group:
        parser.error('choose a single score grouping mode')
    if (args.score_pair_writes or args.score_tick_group) and (args.score_channel != 'independent' or args.transports != ['webtransport']):
        parser.error('score grouping requires --score-channel independent --transports webtransport')
    if args.score_channel and (not args.regional or args.route_view or args.score_background_players!=4
            or args.score_stream_trace or args.score_stage_trace or args.score_publication_trace or args.quic_trace):
        parser.error('--score-channel captures its own regional wire traces and requires four background players')
    if args.score_reader_format and (not args.score_stream_trace or args.score_background_players!=4):
        parser.error('--score-reader-format needs --score-stream-trace and --score-background-players 4')
    if args.score_stream_trace and (not args.score_stage_trace or not args.quic_trace or args.transports!=['webtransport']):
        parser.error('--score-stream-trace requires --score-stage-trace --quic-trace --transports webtransport')
    if args.score_both_readers and not args.score_stage_trace:
        parser.error('--score-both-readers requires --score-stage-trace')
    if args.score_background_players < 0 or args.score_background_players % 2:
        parser.error('--score-background-players must be a nonnegative even count')
    if (args.score_commit_trace or args.score_background_players or args.score_publication_trace or args.score_stage_trace) and (not args.regional or args.route_view):
        parser.error('score timing and extra sporting players require the regional score wire probe')
    if args.page_suffix_reader and not args.suspend_incoming_target:
        parser.error('--page-suffix-reader requires --suspend-incoming-target')
    if args.suspend_incoming_target and not args.target_boundary_handoff:
        parser.error('--suspend-incoming-target requires --target-boundary-handoff')
    if sum([args.boundary_handoff,args.target_handoff,args.target_boundary_handoff])>1:
        parser.error('select one walker handoff trial')
    if (args.target_handoff or args.boundary_handoff or args.target_boundary_handoff) and not (args.route_view and args.bridge_100m):
        parser.error('walker handoff trials require --route-view and --bridge-100m')
    if args.page_gpu=='system' and not (args.page_frame_window or '').startswith('single-'):
        parser.error('--page-gpu system requires a single sporting viewport')
    if args.page_frame_window and (not (args.route_view and args.bridge_100m and args.regional) or
                                   args.target_handoff or args.boundary_handoff or args.target_boundary_handoff):
        parser.error('--page-frame-window requires the regional bridge route view with continuous ownership')
    if args.score_writer_bounds and not args.score_reader_format:
        parser.error('--score-writer-bounds requires --score-reader-format')
    if args.route_view and not args.regional:
        parser.error('--route-view requires --regional')
    if args.route_view and args.quic_trace:
        parser.error('--quic-trace needs the timed SDK wire probe')
    if args.inside:
        for key in ('manifest','server','issuer','out','sdk_root','source'):
            setattr(args,key,getattr(args,key).resolve())
        run(args)
    else:
        subprocess.run(['unshare','--user','--map-root-user',sys.executable,__file__,*sys.argv[1:],'--inside'],check=True)
