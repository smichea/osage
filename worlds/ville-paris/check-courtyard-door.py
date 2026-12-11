#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Open and close the mapped courtyard threshold using authenticated ordinary visit clients."""
import argparse
from contextlib import ExitStack
import hashlib
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
S5 = runpy.run_path(str(HERE / "visit/route/check-s5.py"))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("built_root", "server", "manifest", "output"):
        parser.add_argument(key, type=lambda value: Path(value).resolve())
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
        browser = S5["start_browser"](stack, args, tmp, "door")
        probe = HERE / "visit/route/check-courtyard-door.mjs"
        probe_sha = sha(probe)
        subprocess.run(["node", probe, S5["DEBUGGER"], S5["SITE"], S5["GATEWAY"],args.manifest,args.output,region_name],
                       timeout=320, check=True, env=dict(os.environ,OSAGE_SCOPE_CREDS=json.dumps(creds)))
        assert region.poll() is None
        S5["stop_browser"](browser)
        record = json.loads((args.output/"page-states.json").read_bytes())
        persisted = json.loads(journal.read_bytes())
        assert bytes(persisted["manifest_sha256"]).hex()==args.manifest.stem and persisted["owner"]==region_name
        door = persisted["door"]
        assert str(door["identity"]["entity"])==record["entity"] and door["revision"]==2 and not door["open"]
        assert list(door["writers"])==principals[:1]
        incarnations = list(door["writers"][principals[0]].values())
        assert len(incarnations)==1
        assert [(r["sequence"],r["revision"],r["desired"],r["accepted"]) for r in incarnations[0]]==[(1,1,True,True),(2,2,False,True)]
        (args.output/"journal.json").write_bytes(journal.read_bytes())
        record.update(server_sha256=sha(args.server),journal_sha256=sha(journal),probe_sha256=probe_sha,
                      browser=subprocess.check_output([args.browser,"--version"],text=True).strip())
        (args.output/"door-states.json").write_text(json.dumps(record,indent=2)+"\n")
        print(f"Two clients confirmed door {record['entity']} at closed/open/closed revisions 0, 1, 2.")


if __name__=="__main__":
    main()
