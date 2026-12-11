#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Open and close the mapped courtyard threshold using authenticated ordinary visit clients."""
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
from threading import Lock, Thread
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
S5 = runpy.run_path(str(HERE / "visit/route/check-s5.py"))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("built_root", "server", "manifest", "output"):
        parser.add_argument(key, type=lambda value: Path(value).resolve())
    trial = parser.add_mutually_exclusive_group()
    trial.add_argument("--collision", choices=("page", "worker"), help="measure physical door contacts and region acknowledgements")
    trial.add_argument("--live-audio", action="store_true", help="capture the remote and local worklet outputs at the passage")
    parser.add_argument("--browser", default="chromium")
    parser.add_argument("--inside", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if not args.inside:
        subprocess.run(["unshare", "--user", "--map-root-user", sys.executable, __file__, *sys.argv[1:], "--inside"], check=True)
        return
    S5["isolate_network"]()
    subprocess.run(["ip", "link", "set", "lo", "up"], check=True)
    args.output.mkdir(parents=True, exist_ok=True)
    assert args.manifest.stem == sha(args.manifest)
    files = json.loads(args.manifest.read_bytes())["files"]
    store = args.manifest.parents[1]
    acoustic = json.loads((store / files["doorAcoustics"]["path"]).read_bytes())
    door_role = json.loads((store / files["door"]["path"]).read_bytes())
    assert acoustic["door_sha256"] == files["door"]["sha256"] and acoustic["door_id"] == door_role["id"]
    region_name = "courtyard"
    with TemporaryDirectory() as stage, ExitStack() as stack:
        tmp = Path(stage)
        if args.live_audio or args.collision:
            # AudioWorklet's module fetches can live outside the page CDP target.
            # Record the exact HTTP bodies at the ordinary authenticated visit's asset host.
            os.environ["OSAGE_VISIT_BUILT_ROOT"] = str(args.built_root)
            ordinary = runpy.run_path(str(HERE / "serve-visit.py"))
            delivered = stack.enter_context((args.output / "live-served.ndjson").open("w"))
            log_lock = Lock()

            class Observed(ordinary["Handler"]):
                def send_bytes(self, data, mime, *rest, **kwargs):
                    path = urlsplit(self.path).path
                    if path.endswith((".js", ".wasm")):
                        row = dict(path=path, bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
                        with log_lock:
                            delivered.write(json.dumps(row) + "\n")
                            delivered.flush()
                    return super().send_bytes(data, mime, *rest, **kwargs)

                def log_message(self, *args):
                    pass

            http = stack.enter_context(ThreadingHTTPServer(("127.0.0.1", S5["WEB"]), Observed))
            http.content_dir = store
            http.door = ordinary["Door"](tmp / "http-door.json")
            Thread(target=http.serve_forever, daemon=True).start()
            stack.callback(http.shutdown)
        else:
            host = S5["managed"](stack, args.output / "host.log", sys.executable, HERE / "serve-visit.py",
                                  "--port", str(S5["WEB"]), "--content-dir", args.manifest.parents[1],
                                  env=dict(os.environ, OSAGE_VISIT_BUILT_ROOT=str(args.built_root)))
            S5["wait_http"](S5["SITE"]+"/route.html", host)
        ledger, journal = tmp / "ids", tmp / "door.json"
        flags = [args.server, "--visit-manifest", args.manifest, "--content-url", S5["SITE"]+"/"]
        subprocess.run([*flags,"--create-entity-id-ledger",ledger,"1000","32"], check=True, capture_output=True)
        region = S5["managed"](stack, args.output/"region.log", *flags, "--visit-fixed-walk", "--trust-dev-issuer",
                               "--entity-id-ledger", ledger, "--visit-door-store", journal, "--door-region", region_name,
                               "--visit-bollard-store", tmp/"bollard.json", "--webtransport","off",
                               "--listen", f"127.0.0.1:{S5['WS']}")
        principals = ["courtyard-writer","courtyard-reader"]
        creds = [subprocess.check_output([args.built_root/"target/debug/osage-dev-credential",p,"A1","osage-paris","60"],
                                          text=True).strip() for p in principals]
        browser = S5["start_browser"](stack, args, tmp, "door",
                                      ["--mute-audio", "--disable-audio-output"] if args.live_audio else [])
        probe = HERE / "visit/route/check-courtyard-door.mjs"
        probe_sha = sha(probe)
        subprocess.run(["node", probe, S5["DEBUGGER"], S5["SITE"], S5["GATEWAY"],args.manifest,args.output,region_name],
                       timeout=360, check=True, env=dict(os.environ,OSAGE_SCOPE_CREDS=json.dumps(creds),OSAGE_DOOR_COLLISION=args.collision or "",OSAGE_LIVE_DOOR_AUDIO=str(args.built_root) if args.live_audio else ""))
        assert region.poll() is None
        S5["stop_browser"](browser)
        record = json.loads((args.output/"page-states.json").read_bytes())
        persisted = json.loads(journal.read_bytes())
        assert bytes(persisted["manifest_sha256"]).hex()==args.manifest.stem and persisted["owner"]==region_name
        door = persisted["door"]
        final_revision = 6 if args.live_audio else (4 if args.collision else 2)
        assert str(door["identity"]["entity"])==record["entity"] and door["revision"]==final_revision and not door["open"]
        assert list(door["writers"])==principals[:1]
        incarnations = list(door["writers"][principals[0]].values())
        assert len(incarnations)==1
        assert [(r["sequence"],r["revision"],r["desired"],r["accepted"]) for r in incarnations[0]]==[
            (r,r,r%2==1,True) for r in range(1,final_revision+1)]
        (args.output/"journal.json").write_bytes(journal.read_bytes())
        record.update(server_sha256=sha(args.server),journal_sha256=sha(journal),probe_sha256=probe_sha,
                      browser=subprocess.check_output([args.browser,"--version"],text=True).strip())
        if args.collision:
            proof = json.loads((args.output / "door-contact.json").read_bytes())
            served = map(json.loads, (args.output / "live-served.ndjson").read_text().splitlines())
            assets = {row["path"]: row["sha256"] for row in served}
            script, key = ("prediction.js", "predictor_sha256") if args.collision == "page" else ("walk-worker.bundle.js", "worker_sha256")
            assert proof["observer"][key] == assets["/route/" + script]
            record.update(contact_sha256=sha(args.output / "door-contact.json"),
                          movement_wasm_sha256=assets["/route/bollard-motion.wasm"],
                          prediction_script_sha256=proof["observer"][key])
        if args.live_audio:
            subprocess.run(["node", probe.with_name("live-door-audio.mjs"), args.output], check=True)
            audio = json.loads((args.output / "live-audio.json").read_bytes())
            assert audio["manifest_sha256"] == args.manifest.stem
            required_flags = ["--use-angle=swiftshader", "--mute-audio", "--disable-audio-output"]
            assert set(required_flags) <= set(browser.args)
            record.update(audio_backend_flags=required_flags, live_audio_sha256=sha(args.output / "live-audio.json"),
                          live_bands_sha256=sha(args.output / "live-bands.json"))
        (args.output/"door-states.json").write_text(json.dumps(record,indent=2)+"\n")
        print(f"Two clients confirmed door {record['entity']} through closed revision {final_revision}.")


if __name__=="__main__":
    main()
