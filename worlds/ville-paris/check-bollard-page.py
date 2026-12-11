#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Detach the mapped bollard and rejoin its real region on the normal page, using loopback SwiftShader."""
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
TOOLS = runpy.run_path(str(HERE / "visit/route/check-s5.py"))


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("built_root", "server", "manifest", "output"):
        parser.add_argument(name, type=lambda s: Path(s).resolve())
    parser.add_argument("--browser", default="chromium")
    parser.add_argument("--walk-worker", action="store_true", help="Use the production worker for local walk prediction")
    parser.add_argument("--motion", action="store_true", help="Trace trusted keyboard steps inside the application Wasm")
    parser.add_argument("--inside", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if not args.inside:
        subprocess.run(["unshare", "--user", "--map-root-user", sys.executable, __file__, *sys.argv[1:], "--inside"], check=True)
        return
    TOOLS["isolate_network"]()
    subprocess.run(["ip", "link", "set", "lo", "up"], check=True)
    args.output.mkdir(parents=True, exist_ok=True)
    manifest = json.loads(args.manifest.read_bytes())
    assert hashlib.sha256(args.manifest.read_bytes()).hexdigest() == args.manifest.stem
    store = args.manifest.parents[1]
    recipe = store / manifest["files"]["bollard"]["path"]
    assert hashlib.sha256(recipe.read_bytes()).hexdigest() == manifest["files"]["bollard"]["sha256"]
    with ExitStack() as stack:
        tmp = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        env = dict(os.environ, OSAGE_VISIT_BUILT_ROOT=str(args.built_root))
        site = TOOLS["SITE"]
        host = TOOLS["managed"](stack, args.output / "site.log", sys.executable, HERE / "serve-visit.py",
                                "--content-dir", store, "--port", str(TOOLS["WEB"]), env=env)
        TOOLS["wait_http"](site + "/route.html", host)
        flags = [args.server, "--visit-manifest", args.manifest, "--content-url", site + "/"]
        ledger = tmp / "ledger"
        journal = tmp / "bollard.json"
        subprocess.run([*flags, "--create-entity-id-ledger", ledger, "1000", "32"], check=True, capture_output=True)
        region = TOOLS["managed"](stack, args.output / "region.log", *flags, "--visit-fixed-walk", "--trust-dev-issuer",
                                  "--entity-id-ledger", ledger, "--visit-bollard-store", journal,
                                  "--webtransport", "off", "--listen", f"127.0.0.1:{TOOLS['WS']}")
        principal = "bollard-page"
        token = subprocess.check_output([args.built_root / "target/debug/osage-dev-credential", principal,
                                         "A1", "osage-paris", "60"], text=True).strip()
        browser = TOOLS["start_browser"](stack, args, tmp, "bollard")
        probe = HERE / "visit/route/check-bollard-page.mjs"
        wasm = args.built_root / "target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm"
        if args.motion:
            env["OSAGE_BOLLARD_WASM_SHA256"] = digest(wasm)
        out = subprocess.check_output(["node", probe, TOOLS["DEBUGGER"], site, TOOLS["GATEWAY"], recipe, args.output,
                                       "worker" if args.walk_worker else "main"],
                                      text=True, env=dict(env, OSAGE_BOLLARD_CREDENTIAL=token), timeout=130)
        report = json.loads(out)
        record = json.loads(journal.read_bytes())
        request = report["action"]
        if (record["winner"] != dict(principal=principal, incarnation=request["incarnation"], request=int(request["request"]))
                or record["entity"] != int(request["target"]) or bytes(record["manifest"]).hex() != args.manifest.stem):
            raise ValueError("persisted operation does not match the authenticated page request")
        assert region.poll() is None
        TOOLS["stop_browser"](browser)
        if args.walk_worker:
            worker = args.built_root / "bench/out/walk-worker/walk-worker.bundle.js"
            report["worker_sha256"] = hashlib.sha256(worker.read_bytes()).hexdigest()
        if args.motion:
            report["motion"].update(wasm_path=str(wasm), server_path=str(args.server),
                                    observer_sha256=digest(probe.with_name("observe-bollard-kernel.mjs")))
        report["screenshots_sha256"] = {label: digest(args.output / f"{label}.png")
                                        for label in ("anchored", "detached", "rejoined")}
        report["probe_sha256"] = digest(probe)
        report["view_sha256"] = {name: digest(HERE / "visit/route" / f"{name}.js")
                                 for name in ("client", "bollard-view", "bollard-session", "bollard-pose", "walk-thread")}
        report.update(manifest_sha256=args.manifest.stem, model_sha256=manifest["files"]["bollardModel"]["sha256"],
                      effective_winner=record["winner"], browser=subprocess.check_output([args.browser, "--version"], text=True).strip(),
                      server_sha256=digest(args.server))
        (args.output / "receipt.json").write_text(json.dumps(report, indent=2) + "\n")
        print(f"Authenticated detach and rejoin, actor {request['target']}, revision 1, "
              f"{[report[stage]['pixels'] for stage in ('anchored', 'detached', 'rejoined')]} differing pixels.")


if __name__ == "__main__":
    main()
