#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Measure the authenticated mapped walking route in fresh and returning S5 browsers."""

import argparse
from contextlib import ExitStack
from datetime import datetime
import hashlib
import json
import math
import os
from pathlib import Path
import re
import runpy
import subprocess
import sys
import tempfile
from threading import Event, Thread
import time

HERE = Path(__file__).resolve().parent
S5 = runpy.run_path(str(HERE / "check-s5.py"))
BANDS = {"http": "20:", "websocket": "30:", "webtransport": "40:"}


def samples(stop, rows, errors):
    try:
        while not stop.is_set():
            left = time.time_ns() / 1e6
            queues = {q["handle"]:q for q in S5["qdiscs"]()}
            right = time.time_ns() / 1e6
            rows.append(dict(before=left, after=right, bytes={k:queues[h]["bytes"] for k,h in BANDS.items()}))
            stop.wait(0.025)
    except Exception as exc:
        errors.append(exc)


def bytes_between(rows, start, end):
    """Bound dequeued IP traffic on the real qdiscs, including partial responses and both directions."""
    left = max(i for i, row in enumerate(rows) if row["after"] <= start[0])
    right = min(i for i, row in enumerate(rows) if row["before"] >= start[1])
    before = max(i for i, row in enumerate(rows) if row["after"] <= end[0])
    after = min(i for i, row in enumerate(rows) if row["before"] >= end[1])
    return {key:[max(0, rows[before]["bytes"][key]-rows[right]["bytes"][key]),
                 rows[after]["bytes"][key]-rows[left]["bytes"][key]] for key in BANDS}


def adjudicate(row, log, principal, counters):
    s = row["sample"]
    joins = re.findall(r'session joined session=(\d+) who=(\S+).*transport="([^"]+)"', log)
    assert len(joins) == 1 and joins[0][1:] == (principal,row["transport"]), joins
    who = s["ready"]["actor"]
    assert re.search(r'osage_input_timing: stage="gateway" session='+joins[0][0]+r' actor='+who+r' ', log)
    poses = {}
    for line in log.splitlines():
        if 'osage_door_motion: stage="step"' not in line:
            continue
        vals = dict(re.findall(r'(\w+)=([^ ]+)',line))
        if vals["actor"] == who:
            seq = int(vals["seq"])
            assert seq not in poses
            poses[seq] = (datetime.fromisoformat(line.split()[0]).timestamp()*1000, [float(vals[axis]) for axis in "xyz"])
    seq, ack = s["movement"]["seq"], s["confirmed"]["seq"]
    applied, feet = poses[seq]
    assert math.dist(poses[ack][1], s["confirmed"]["feet"]) < .0001
    previous = poses[seq-1][1] if seq>1 else [s["movement"]["before"][axis] for axis in "xyz"]
    first_eye = s["ready"]["eye"]
    start_feet = [first_eye[0], first_eye[1]-1.65, first_eye[2]]
    assert s["ready"]["support"] == "collider/road" and math.dist(start_feet, previous) < .05
    assert math.dist(previous[::2], feet[::2]) > .001
    lo, hi = row["hostMinusBrowserMs"]
    assert row["wireOffer"]["atUnixMs"]+lo <= applied <= s["confirmed"]["at"]+hi
    start = [s["submit"]+lo,s["submit"]+hi]
    times = {"ready_frame":s["ready"]["renderReturned"], "ready_readback":s["ready"]["readback"],
             "trusted_key":s["key"], "first_moving_input":s["movement"]["at"],
             "first_offer":row["wireOffer"]["atUnixMs"], "accepted_pose_callback":s["confirmed"]["at"],
             "first_confirmed_frame":s["acceptedFrame"]["renderReturned"],
             "confirmed_frame_readback":s["acceptedFrame"]["readback"], "fine_frame":s["detail"]["renderReturned"], "fine_readback":s["detail"]["readback"]}
    row["server"] = dict(session=joins[0][0],principal=principal,sequence=seq,first_applied_unix_ms=applied,
                         first_applied_feet=feet,previous_feet=previous,ready_camera_to_region_feet_m=math.dist(start_feet,previous), ACK=ack)
    row["since_submit_ms"] = {k:round(v-s["submit"],3) for k,v in times.items()}
    row["since_submit_ms"]["regional_application_bounds"] = [round(applied-start[1],3),round(applied-start[0],3)]
    row["qdisc_bytes_since_submit"] = {key:bytes_between(counters,start,[end+lo,end+hi]) for key,end in times.items()}
    row["qdisc_bytes_since_submit"]["region_applied"] = bytes_between(counters,start,[applied,applied])
    assert row["qdisc_bytes_since_submit"]["region_applied"][row["transport"]][0] > 0


def verify_code(row, args):
    """Pin the decoded HTTP response bytes observed in the measured tab to the intended build."""
    digest = S5["file_digest"]
    routes = args.source/"worlds/ville-paris/visit/route"
    for record in [row["sessionEntry"], row["wasm"], *row["graph"]]:
        path = record["path"]
        if path == "/route/visit-dependencies.js":
            file = args.route_dependencies
        elif path == "/route/shared.js":
            file = routes/"shared.js"
        elif path == "/route/bollard-motion.wasm":
            file = args.built_root/"target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm"
        elif path.startswith("/osage-sdk/"):
            file = args.built_root/"packages/sdk-ts/dist"/path.removeprefix("/osage-sdk/")
        elif path.startswith("/protobuf/"):
            file = args.built_root/"node_modules/@bufbuild/protobuf/dist/esm"/path.removeprefix("/protobuf/")
        else:
            raise ValueError(path)
        assert file and file.stat().st_size == record["bodyBytes"] and digest(file) == record["sha256"], path
    if not args.route_dependencies:
        assert row["routeDocument"]["sha256"] == digest(routes/"route.html")


def run(args):
    args.output.mkdir(parents=True)
    S5["isolate_network"]()
    S5["netem"]()
    site, gateway = S5["SITE"], S5["GATEWAY"]
    assets = f'http://127.0.0.1:{S5["ASSETS"]}'
    digest = S5["file_digest"]
    assert args.manifest.stem==digest(args.manifest)
    report = dict(server_sha256=digest(args.server),manifest=args.manifest.stem,
                  browser=subprocess.check_output([args.browser,"--version"],text=True).strip(),
                  software=True,cut=False,visits=[],complete=False,
                  mode="bundle" if args.route_dependencies else "modules",
                  revalidate_wasm=args.cache_bollard_wasm,
                  bundle_sha256=digest(args.route_dependencies) if args.route_dependencies else None)
    def save():
        (args.output/"receipt.json").write_text(json.dumps(report,indent=2,allow_nan=False)+"\n")
    try:
        with tempfile.TemporaryDirectory() as tmpdir, ExitStack() as stack:
            tmp = Path(tmpdir)
            host = args.source/"worlds/ville-paris/serve-visit.py"
            report["source_sha256"] = {n:digest(host.parent/"visit/route"/n) for n in
                                       ("client.js","route.html","shared.js","prediction.js","content.js","walker.js")}
            report["source_sha256"].update(host=digest(host),sdk=digest(args.built_root/"packages/sdk-ts/dist/session.js"))
            report["probe_sha256"] = {n:digest(HERE/n) for n in (
                "check-join-readiness.py","check-join-readiness.mjs","door-network-writes.mjs","check-s5.py",
                "browser-tab.mjs","s6-browser-controls.mjs")}
            page_flags = ["--route-dependencies", args.route_dependencies] if args.route_dependencies else []
            if args.cache_bollard_wasm:
                page_flags.append("--cache-bollard-wasm")
            host_env = dict(os.environ, OSAGE_VISIT_BUILT_ROOT=str(args.built_root))
            for name, port, flags in (("page",S5["WEB"],page_flags),("assets",S5["ASSETS"],[
                    "--content-dir",args.manifest.parent.parent,"--allow-content-origin",site])):
                proc = S5["managed"](stack,args.output/(name+".log"),sys.executable,host,
                                     "--port",str(port),"--state-file",tmp/(name+".json"),*flags,env=host_env)
                S5["wait_http"](f"http://127.0.0.1:{port}/route.html",proc)
            region_log = args.output/"region.log"
            ledger = tmp/"entities.json"
            flags = [args.server,"--visit-manifest",args.manifest,"--content-url",assets+"/"]
            subprocess.run([*flags,"--create-entity-id-ledger",ledger,"1000","32"], check=True, capture_output=True)
            proc = S5["managed"](stack,region_log,*flags,
                    "--trust-dev-issuer","--visit-fixed-walk","--entity-id-ledger",ledger,
                    "--visit-door-store",tmp/"door.json","--visit-bollard-store",tmp/"bollard.json",
                    "--listen",f'127.0.0.1:{S5["WS"]}',"--webtransport",f'127.0.0.1:{S5["WT"]}',
                    env=dict(os.environ,RUST_LOG="info,osage_door_motion=trace,osage_input_timing=trace",NO_COLOR="1"))
            S5["wait_http"](f'http://127.0.0.1:{S5["WS"]}/.well-known/osage/webtransport',proc)
            report["qdiscs"] = S5["qdiscs"]()
            assets_log = args.output/"assets.log"
            for transport in ("websocket","webtransport"):
                for cache in ("cold","warm"):
                    label=transport+"-"+cache
                    offset=region_log.stat().st_size
                    content_offset=assets_log.stat().st_size
                    principal="join-"+transport
                    token=subprocess.check_output([args.issuer,principal,"A2","osage-paris","60"],text=True).strip()
                    with ExitStack() as browser:
                        chrome=S5["start_browser"](browser,args,tmp,label,["--disk-cache-dir="+str(tmp/("cache-"+transport))])
                        # start_browser uses a fresh user-data-dir for each launch. Only its HTTP disk cache is shared.
                        counters,errors=[],[]
                        stop=Event()
                        worker=Thread(target=samples,args=(stop,counters,errors))
                        worker.start()
                        try:
                            with (args.output/(label+".log")).open("x") as log:
                                subprocess.run(["node",HERE/"check-join-readiness.mjs",S5["DEBUGGER"],site,gateway,
                                      assets,transport,cache,args.manifest,args.output/(label+".json"),report["mode"],
                                      "revalidate" if args.cache_bollard_wasm else "ordinary"],
                                      env=dict(os.environ,OSAGE_VISIT_CREDENTIAL=token),check=True,
                                      timeout=180,stdout=log,stderr=subprocess.STDOUT)
                            S5["stop_browser"](chrome)
                        finally:
                            stop.set()
                            worker.join()
                        if errors:
                            raise errors[0]
                    row=json.loads((args.output/(label+".json")).read_bytes())
                    verify_code(row, args)
                    counter_file=args.output/(label+"-qdisc.json")
                    counter_file.write_text(json.dumps(counters)+"\n")
                    row["qdisc_samples_sha256"]=digest(counter_file)
                    with region_log.open("rb") as f:
                        f.seek(offset)
                        adjudicate(row,f.read().decode(),principal,counters)
                    with assets_log.open("rb") as f:
                        f.seek(content_offset)
                        gets = re.findall(rb'"GET (/(?:objects|manifests)/[^ ]+) HTTP/1\.[01]" (\d+)',f.read())
                    requested=[path.decode().lstrip("/") for path,status in gets if status==b"200"]
                    for obj in row["objects"].values():
                        assert requested.count(obj["path"]) == int(cache=="cold")
                    row["successful_immutable_origin_responses"]=len(requested)
                    report["visits"].append(row)
                    save()
        report["region_log_sha256"]=digest(region_log)
        report["page_log_sha256"]=digest(args.output/"page.log")
        report["complete"]=True
    finally:
        save()


if __name__=="__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    for key in ("source","manifest","server","issuer","output"):
        cli.add_argument(key,type=lambda p:Path(p).resolve())
    cli.add_argument("--built-root", type=lambda p:Path(p).resolve(),
                     help="checkout containing the compiled SDK, JavaScript dependencies and release Wasm")
    cli.add_argument("--route-dependencies", type=lambda p:Path(p).resolve(),
                     help="serve this ESM file for the authenticated SDK and Protobuf import map entries")
    cli.add_argument("--browser",default="chromium")
    cli.add_argument("--cache-bollard-wasm",action="store_true",help="negotiate and revalidate the collision module")
    cli.add_argument("--inside",action="store_true",help=argparse.SUPPRESS)
    args=cli.parse_args()
    if args.built_root is None:
        args.built_root = Path(os.environ.get("OSAGE_VISIT_BUILT_ROOT", args.source)).resolve()
    if args.inside:
        run(args)
    else:
        subprocess.run(["unshare","--user","--map-root-user",sys.executable,__file__,*sys.argv[1:],"--inside"],check=True)
