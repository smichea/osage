#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Exercise the public replication of Grenelle patrols in the ordinary connected visit (local SwiftShader)."""
import argparse
from contextlib import ExitStack
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
from bundle_district_walkers import build

HERE = Path(__file__).resolve().parent
TOOLS = runpy.run_path(str(HERE / "visit/route/check-s5.py"))


def start_services(stack, source, binary, manifest, env, journal, site_log, region_log):
    site = "http://127.0.0.1:18942"
    gateway = "ws://127.0.0.1:18943"
    host = TOOLS["managed"](stack, site_log, sys.executable, source / "serve-visit.py",
                            "--port", "18942", "--content-dir", manifest.parent.parent, env=env)
    TOOLS["wait_http"](site + "/route.html", host)
    server = TOOLS["managed"](stack, region_log, binary, "--visit-manifest", manifest,
                              "--visit-fixed-walk", "--content-url", site + "/",
                              "--visit-door-store", journal, "--listen", "127.0.0.1:18943")
    return site, gateway, server


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("built_root", "quay", "empty", "output"):
        parser.add_argument(name, type=lambda p: Path(p).resolve())
    parser.add_argument("--normal-page", action="store_true",
                        help="Use the ordinary route UI and observe Three.js skinned draws at 720p")
    parser.add_argument("--browser", default="chromium")
    parser.add_argument("--server", type=lambda p: Path(p).resolve(),
                        help="Use a specific Paris server binary instead of built_root/target/debug/paris-server")
    parser.add_argument("--inside", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if not args.inside:
        subprocess.run(["unshare","--user","--map-root-user",sys.executable,__file__,*sys.argv[1:],"--inside"],check=True)
        return
    TOOLS["isolate_network"]()
    subprocess.run(["ip","link","set","lo","up"],check=True)
    args.output.mkdir(parents=True, exist_ok=True)
    store = args.output / "store"
    populated = build(args.quay, args.built_root / "assets", store)
    empty_catalog = build(args.empty, args.built_root / "assets", store)
    env = dict(os.environ, OSAGE_VISIT_BUILT_ROOT=str(args.built_root))
    probe = "check-district-live.mjs" if args.normal_page else "check-district-walkers.mjs"
    with ExitStack() as stack:
        tmp = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        browser = TOOLS["start_browser"](stack, args, tmp, "walkers")
        for name, manifest, count in [("quay", populated, 32), ("empty-catalog", empty_catalog, 0),
                                      ("legacy", args.empty, 0)]:
            with ExitStack() as services:
                site, gateway, server = start_services(
                    services, HERE, args.server or args.built_root / "target/debug/paris-server", manifest, env,
                    tmp / f"{name}-door.json", args.output / f"{name}-web.log", args.output / f"{name}-server.log")
                with (args.output / f"{name}.json").open("w") as log:
                    subprocess.run(["node", HERE / "visit/route" / probe, TOOLS["DEBUGGER"],
                                    site, gateway, manifest.stem, str(count), args.output], stdout=log, check=True, timeout=130)
                if server.poll() is not None:
                    raise RuntimeError("Paris region exited")
                result = json.loads((args.output / f"{name}.json").read_bytes())
                files = json.loads(manifest.read_bytes())["files"]
                models = {"/"+v["path"] for k,v in files.items() if k.startswith("district/") or k=="districtWalkers"}
                requests = [p for p in result["requests"] if p in models]
                if (count and (not requests or len(set(requests))!=len(requests))) or (not count and requests):
                    raise ValueError(f"unexpected model requests for {name}: {requests}")
                if args.normal_page:
                    print(name, result["count"], result["changed"], len(result["drawn"]), len(requests), flush=True)
                else:
                    print(name, result["count"], result["changed"], result["pixels"], len(requests), flush=True)
        TOOLS["stop_browser"](browser)


if __name__ == "__main__":
    main()
