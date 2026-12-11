#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Run one prepared Grenelle district on a fresh browser and local Paris region."""
import argparse
from contextlib import ExitStack
import hashlib
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
NET = runpy.run_path(str(HERE / "visit/route/check-s5.py"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("manifest", "built_root", "output"):
        parser.add_argument(name, type=lambda value: Path(value).resolve())
    parser.add_argument("--source", type=Path, default=HERE.parents[1], help="Checkout serving the ordinary page")
    parser.add_argument("--mode", choices=["frames", "pixels"], default="frames")
    parser.add_argument("--browser", default="chromium")
    parser.add_argument("--gpu", choices=["software","system"], default="software",
                        help="Run frame profiles on the requested backend and reject a fallback")
    parser.add_argument("--inside", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.mode=="pixels" and args.gpu!="software":
        parser.error("the paired pixel oracle uses its reference SwiftShader backend")
    if not args.inside:
        subprocess.run(["unshare","--user","--map-root-user",sys.executable,__file__,*sys.argv[1:],"--inside"],check=True)
        return
    manifest = args.manifest
    if hashlib.sha256(manifest.read_bytes()).hexdigest() != manifest.stem:
        raise ValueError("manifest digest mismatch")
    NET["isolate_network"]()
    subprocess.run(["ip","link","set","lo","up"],check=True)
    out = args.output
    out.mkdir(parents=True, exist_ok=False)
    site, gateway = "http://127.0.0.1:18942", "ws://127.0.0.1:18943"
    env = dict(os.environ, OSAGE_VISIT_BUILT_ROOT=str(args.built_root))
    route = args.source.resolve() / 'worlds/ville-paris'
    with ExitStack() as stack:
        tmp = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        host = NET["managed"](stack, out/"site.log", "python3", route/"serve-visit.py", "--port", "18942",
                              "--content-dir",manifest.parent.parent,env=env)
        NET["wait_http"](site+"/route.html",host)
        server = NET["managed"](stack,out/"region.log",args.built_root/"target/debug/paris-server",
                                "--visit-manifest",manifest,"--visit-fixed-walk","--content-url",site+"/",
                                "--visit-door-store",tmp/"door.json","--listen","127.0.0.1:18943")
        NET["start_browser"](stack,args,tmp,"district",software=args.gpu=="software")
        probe = "check-district-live.mjs" if args.mode=="frames" else "check-district-lod-pixels.mjs"
        with (out/"page.json").open("w") as capture:
            subprocess.run(["node",HERE/"visit/route"/probe,NET["DEBUGGER"],site,gateway,manifest.stem,"32",out],
                           stdout=capture,env=dict(env,OSAGE_DISTRICT_FRAME_PROFILE="1",OSAGE_DISTRICT_GPU=args.gpu),check=True,timeout=220)
        if server.poll() is not None:
            raise RuntimeError("region exited during capture")
    inputs = [args.built_root/"target/debug/paris-server", args.built_root/"packages/sdk-ts/dist/session.js",
              HERE/"visit/route"/probe, HERE/"visit/route/sport-viewport-profile.mjs"]
    inputs.extend(route/"visit/route"/name for name in ("client.js","shared.js","district-walkers.js","passer-scope.js"))
    detail = route/"visit/route/passer-detail.js"
    if detail.exists():
        inputs.append(detail)
    fingerprints = {}
    for path in inputs:
        with path.open("rb") as stream:
            fingerprints[path.name] = hashlib.file_digest(stream,"sha256").hexdigest()
    (out/"inputs.json").write_text(json.dumps(dict(manifest=manifest.stem,files=fingerprints,
        chromium=subprocess.check_output([args.browser,"--version"],text=True).strip()),indent=2)+"\n")


if __name__ == "__main__":
    main()
