#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Record mapped footsteps in an isolated ordinary Chromium visit with a software audio output."""
import argparse
from contextlib import ExitStack
import hashlib
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
TOOLS = runpy.run_path(str(HERE / "visit/route/check-s5.py"))


def digest(data):
    return hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("built_root", "server", "manifest", "output"):
        parser.add_argument(name, type=lambda s: Path(s).resolve())
    parser.add_argument("--mode", choices=("main", "worker"), required=True)
    variant = parser.add_mutually_exclusive_group()
    variant.add_argument("--materials", action="store_true", help="cross both sides of the mapped courtyard paving")
    variant.add_argument("--stall", action="store_true", help="block the page while the worker walks and produces audio")
    variant.add_argument("--reconnect", action="store_true", help="cut the live WebSocket without reloading the page")
    parser.add_argument("--browser", default="chromium")
    parser.add_argument("--inside", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.stall and args.mode != "worker":
        parser.error("--stall requires the worker predictor")
    if not args.inside:
        subprocess.run(["unshare", "--user", "--map-root-user", sys.executable, __file__, *sys.argv[1:], "--inside"], check=True)
        return
    TOOLS["isolate_network"]()
    subprocess.run(["ip", "link", "set", "lo", "up"], check=True)
    args.output.mkdir(parents=True, exist_ok=True)
    os.environ["OSAGE_VISIT_BUILT_ROOT"] = str(args.built_root)
    ordinary = runpy.run_path(str(HERE / "serve-visit.py"))
    with TemporaryDirectory() as stage, ExitStack() as stack:
        tmp = Path(stage)
        deliveries = []
        class Observed(ordinary["Handler"]):
            def send_bytes(self, data, mime, *args, **kwargs):
                path = urlsplit(self.path).path
                if path.endswith((".js", ".wasm")):
                    deliveries.append(dict(path=path, sha256=digest(data), bytes=len(data)))
                return super().send_bytes(data, mime, *args, **kwargs)

            def log_message(self, *args):
                pass
        host = stack.enter_context(ThreadingHTTPServer(("127.0.0.1", TOOLS["WEB"]), Observed))
        host.content_dir = args.manifest.parents[1]
        host.door = ordinary["Door"](tmp / "http-door")
        serving = Thread(target=host.serve_forever, daemon=True)
        serving.start()
        stack.callback(host.shutdown)
        site = TOOLS["SITE"]
        flags = [args.server, "--visit-manifest", args.manifest, "--content-url", site + "/"]
        ledger = tmp / "ledger"
        subprocess.run([*flags, "--create-entity-id-ledger", ledger, "1000", "32"], check=True, capture_output=True)
        region = TOOLS["managed"](stack, args.output / "region.log", *flags, "--visit-fixed-walk", "--trust-dev-issuer",
                                  "--visit-spatial-interest", "--entity-id-ledger", ledger, "--visit-bollard-store",
                                  tmp / "bollard.json", "--webtransport", "off", "--listen", f"127.0.0.1:{TOOLS['WS']}")
        browser = TOOLS["start_browser"](stack, args, tmp, "footstep", ["--mute-audio", "--disable-audio-output"])
        credential = subprocess.check_output([args.built_root / "target/debug/osage-dev-credential",
                                             "footstep-" + args.mode, "A1", "osage-paris", "60"], text=True).strip()
        probe = HERE / "visit/route/check-footstep-page.mjs"
        helpers = [probe, probe.with_name("s6-browser-controls.mjs"), probe.with_name("browser-tab.mjs"),
                   probe.with_name("footstep-timing.mjs")]
        if args.reconnect:
            helpers.append(probe.with_name("footstep-rejoin.mjs"))
        if args.stall:
            helpers.append(probe.with_name("footstep-stall.mjs"))
        if args.materials:
            helpers.append(probe.with_name("footstep-materials.mjs"))
        hashes = {file.name: digest(file.read_bytes()) for file in helpers}
        try:
            subprocess.run(["node", probe, TOOLS["DEBUGGER"], site, TOOLS["GATEWAY"], args.mode, args.output,
                            *(["--reconnect"] if args.reconnect else ["--stall"] if args.stall else ["--materials",args.manifest,args.built_root] if args.materials else [])],
                           check=True, timeout=250 if args.materials else 155, env=dict(os.environ, OSAGE_FOOTSTEP_CREDENTIAL=credential))
        finally:
            (args.output / "served-scripts.json").write_text(json.dumps(deliveries, indent=2) + "\n")
        assert region.poll() is None
        TOOLS["stop_browser"](browser)
        receipt = json.loads((args.output / "probe.json").read_bytes())
        paths = {row["path"] for row in deliveries}
        assert {"/sound/footsteps.js", "/sound/footsteps-worklet.js", "/sound/osage_sound_web.wasm", "/route/client.js"} <= paths
        if args.mode == "worker":
            assert "/route/walk-worker.bundle.js" in paths
        receipt.update(server_sha256=digest(args.server.read_bytes()), manifest_sha256=digest(args.manifest.read_bytes()),
                       browser=subprocess.check_output([args.browser,"--version"],text=True).strip(),
                       probe_sha256=hashes[probe.name], harness_sha256=hashes, reconnect=args.reconnect, stall=args.stall, sources=[r for r in deliveries if r["path"].startswith(("/sound/", "/route/"))])
        if args.materials:
            samples = (args.output / "material-steps.json").read_bytes()
            material = json.loads(samples)
            assert {r["sha256"] for r in deliveries if r["path"] == "/sound/osage_sound_web.wasm"} == {material["wasmSha256"]}
            receipt["material_steps_sha256"] = digest(samples)
        (args.output / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
        print(f"{args.mode}: independent PCM confirmed {sum(len(run['onsets']) for run in receipt['runs'])} strikes.")


if __name__ == "__main__":
    main()
