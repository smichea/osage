#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Exercise browser Back from a Grenelle visit in a private loopback namespace."""
import argparse
import os
import runpy
import subprocess
import sys
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
S5 = runpy.run_path(str(HERE / "visit/route/check-s5.py"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("built_root", "server", "manifest", "output"):
        parser.add_argument(name, type=lambda value: Path(value).resolve())
    parser.add_argument("--browser", default="chromium")
    parser.add_argument("--inside", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if not args.inside:
        subprocess.run(["unshare", "--user", "--map-root-user", sys.executable, __file__, *sys.argv[1:], "--inside"], check=True)
        return
    S5["isolate_network"]()
    subprocess.run(["ip", "link", "set", "lo", "up"], check=True)
    args.output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as stage, ExitStack() as stack:
        tmp = Path(stage)
        host = S5["managed"](stack, args.output / "host.log", sys.executable, HERE / "serve-visit.py",
                             "--port", str(S5["WEB"]), "--content-dir", args.manifest.parents[1],
                             env=dict(os.environ, OSAGE_VISIT_BUILT_ROOT=str(args.built_root)))
        S5["wait_http"](S5["SITE"] + "/route.html", host)
        flags = [args.server, "--visit-manifest", args.manifest, "--content-url", S5["SITE"] + "/"]
        ledger = tmp / "ids"
        subprocess.run([*flags, "--create-entity-id-ledger", ledger, "1000", "32"], check=True, capture_output=True)
        S5["managed"](stack, args.output / "region.log", *flags, "--visit-fixed-walk", "--trust-dev-issuer",
                      "--entity-id-ledger", ledger, "--visit-door-store", tmp / "door.json", "--door-region", "courtyard",
                      "--visit-bollard-store", tmp / "bollard.json", "--webtransport", "off", "--listen", f"127.0.0.1:{S5['WS']}")
        token = subprocess.check_output([args.built_root / "target/debug/osage-dev-credential", "history-walker",
                                         "A1", "osage-paris", "60"], text=True).strip()
        browser = S5["start_browser"](stack, args, tmp, "history", ["--mute-audio", "--disable-audio-output"])
        subprocess.run(["node", HERE / "visit/route/check-visit-history.mjs", S5["DEBUGGER"], S5["SITE"],
                        S5["GATEWAY"], args.output / "history.json"], timeout=180, check=True,
                       env=dict(os.environ, OSAGE_HISTORY_CREDENTIAL=token))
        S5["stop_browser"](browser)


if __name__ == "__main__":
    main()
