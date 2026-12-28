#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Walk out of and back into interest on two independent, loopback-only Grenelle pages."""
import argparse
from contextlib import ExitStack
import hashlib
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from urllib.request import urlopen

HERE = Path(__file__).resolve().parent
tools = runpy.run_path(str(HERE / "visit/route/check-s5.py"))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def close_browser(browser, debugger):
    with urlopen(debugger + "/json/version", timeout=5) as response:
        websocket = json.load(response)["webSocketDebuggerUrl"]
    subprocess.run(["node", "-e", "const ws=new WebSocket(process.argv[1]);"
                    "ws.onopen=()=>ws.send(JSON.stringify({id:1,method:'Browser.close'}));", websocket],
                   timeout=10, check=True, capture_output=True)
    if browser.wait(timeout=15) != 0:
        raise RuntimeError("Chromium did not finish writing its profile")



def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("built_root", "server", "manifest", "output"):
        parser.add_argument(key, type=lambda p: Path(p).resolve())
    destinations = parser.add_mutually_exclusive_group()
    destinations.add_argument("--courtyard-and-passy", action="store_true", help="Visit the baked courtyard route and the Passy bank")
    destinations.add_argument("--cross-passy", action="store_true", help="Follow the extended bridge deck to the mapped Passy bank")
    destinations.add_argument("--occupied", action="store_true", help="Bring both players into the populated passage under night and rain")
    parser.add_argument("--guide", choices=("writer-main", "writer-worker"),
                        help="Check all route labels; put the two pages on different real predictors")
    parser.add_argument("--frames", action="store_true", help="Trace both ordinary courtyard and Passy draw loops")
    parser.add_argument("--browser", default="chromium")
    parser.add_argument("--inside", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.frames and (not args.courtyard_and_passy or args.guide):
        parser.error("--frames requires --courtyard-and-passy without --guide")
    if args.occupied:
        args.guide = "writer-worker"
    if args.guide and not (args.courtyard_and_passy or args.occupied):
        parser.error("--guide requires --courtyard-and-passy")
    if not args.inside:
        subprocess.run(["unshare", "--user", "--map-root-user", sys.executable, __file__, *sys.argv[1:], "--inside"], check=True)
        return
    tools["isolate_network"]()
    subprocess.run(["ip", "link", "set", "lo", "up"], check=True)
    args.output.mkdir(parents=True, exist_ok=True)
    manifest = json.loads(args.manifest.read_bytes())
    assert sha(args.manifest) == args.manifest.stem
    store = args.manifest.parents[1]
    route = store / manifest["files"]["route"]["path"]
    assert sha(route) == manifest["files"]["route"]["sha256"]
    with TemporaryDirectory() as name, ExitStack() as stack:
        tmp = Path(name)
        built = args.built_root
        if args.guide:
            built = tmp / "built"
            built.mkdir()
            for dependency in ("node_modules", "packages", "target"):
                (built / dependency).symlink_to(args.built_root / dependency, target_is_directory=True)
            worker_path = Path("bench/out/walk-worker/walk-worker.bundle.js")
            frozen_worker = built / worker_path
            frozen_worker.parent.mkdir(parents=True)
            shutil.copyfile(args.built_root / worker_path, frozen_worker)
        env = dict(os.environ, OSAGE_VISIT_BUILT_ROOT=str(built))
        site = tools["SITE"]
        host = tools["managed"](stack, args.output / "site.log", sys.executable, HERE / "serve-visit.py",
                                "--content-dir", store, "--port", str(tools["WEB"]), env=env)
        tools["wait_http"](site + "/route.html", host)
        flags = [args.server, "--visit-manifest", args.manifest, "--content-url", site + "/"]
        ledger, journal = tmp / "ledger", tmp / "bollard.json"
        subprocess.run([*flags, "--create-entity-id-ledger", ledger, "1000", "32"], check=True, capture_output=True)
        region = tools["managed"](stack, args.output / "region.log", *flags, "--visit-fixed-walk", "--trust-dev-issuer",
                                  "--visit-spatial-interest", "--entity-id-ledger", ledger, "--visit-bollard-store",
                                  journal, "--webtransport", "off", "--listen", f"127.0.0.1:{tools['WS']}")
        principals = ("bollard-traveller", "bollard-witness")
        creds = [subprocess.check_output([args.built_root / "target/debug/osage-dev-credential", p,
                                         "A1", "osage-paris", "60"], text=True).strip() for p in principals]
        writer = tools["start_browser"](stack, args, tmp, "traveller", extra_args=("--mute-audio",))
        # A separate process, origin storage, user-data directory and CDP port.
        peer = tools["managed"](stack, args.output / "chrome-witness.log",
                                *(("--user-data-dir=" + str(tmp / "witness")) if x.startswith("--user-data-dir=")
                                  else "--remote-debugging-port=9223" if x.startswith("--remote-debugging-port=") else x
                                  for x in writer.args))
        second = "http://127.0.0.1:9223"
        tools["wait_http"](second + "/json/version", peer)
        probe = HERE / "visit/route" / ("check-occupied-passage.mjs" if args.occupied else "check-bollard-scope.mjs")
        probe_digest = sha(probe)
        controls_digest = sha(probe.with_name("s6-browser-controls.mjs"))
        courtyard = []
        if args.courtyard_and_passy or args.occupied:
            obj = manifest["files"]["courtyard"]
            courtyard = [store / obj["path"]]
            assert sha(courtyard[0]) == obj["sha256"]
        subprocess.run(["node", probe, tools["DEBUGGER"], second, site, tools["GATEWAY"], route, journal, args.output,
                        "courtyard-passy" if courtyard else "passy" if args.cross_passy else "quay", *courtyard],
                       check=True, timeout=720, env=dict(env, OSAGE_SCOPE_FRAMES=str(int(args.frames)), OSAGE_SCOPE_CREDS=json.dumps(creds), OSAGE_SCOPE_GUIDE=args.guide or ""))
        result = json.loads((args.output / "browser.json").read_bytes())
        saved = json.loads(journal.read_bytes())
        assert saved["winner"]["request"] == int(result["final"][0]["result"]["id"])
        assert saved["winner"]["principal"] == principals[0] and saved["entity"] == int(result["object"])
        assert result["journal_sha256"] == sha(journal) and bytes(saved["manifest"]).hex() == args.manifest.stem
        assert region.poll() is None and writer.pid != peer.pid and writer.poll() is None and peer.poll() is None
        close_browser(peer, second)
        close_browser(writer, tools["DEBUGGER"])
        result.update(manifest_sha256=args.manifest.stem, model_sha256=manifest["files"]["bollardModel"]["sha256"],
                      route_sha256=sha(route), server_sha256=sha(args.server), probe_sha256=probe_digest, controls_sha256=controls_digest,
                      browser_pids=[writer.pid, peer.pid], browser=subprocess.check_output([args.browser, "--version"], text=True).strip())
        if args.guide:
            result["worker_sha256"] = sha(frozen_worker)
        (args.output / "receipt.json").write_text(json.dumps(result, indent=2) + "\n")
        if args.occupied:
            print(f"Both players saw moving passer {result['passer']} and recovered bollard {result['object']}.")
        else:
            print(f"Bollard {result['object']} re-entered at revision 1 after {len(result['stations'])} walking legs.")


if __name__ == "__main__":
    main()
