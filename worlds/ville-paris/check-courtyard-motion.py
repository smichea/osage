#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Run the production browser capsule through the authored Grenelle entrance and back."""

import argparse
import os
import runpy
import subprocess
import sys
import tempfile
from contextlib import ExitStack
from pathlib import Path

HERE = Path(__file__).resolve().parent
TOOLS = runpy.run_path(str(HERE / "visit/route/check-s5.py"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("built_root", "manifest", "output"):
        parser.add_argument(name, type=lambda s: Path(s).resolve())
    parser.add_argument("--views", action="store_true", help="Also capture the loaded visit at four fixed viewpoints")
    parser.add_argument("--conditions", action="store_true", help="Compare visual conditions on the ordinary page")
    parser.add_argument("--audio-retry", action="store_true", help="Fail the audio fetch, walk and retry on the same page")
    parser.add_argument("--browser", default="chromium")
    parser.add_argument("--inside", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if not args.inside:
        subprocess.run(
            ["unshare", "--user", "--map-root-user", sys.executable, __file__, *sys.argv[1:], "--inside"],
            check=True,
        )
        return
    TOOLS["isolate_network"]()
    subprocess.run(["ip", "link", "set", "lo", "up"], check=True)
    args.output.mkdir(parents=True, exist_ok=True)
    with ExitStack() as stack:
        tmp = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        env = dict(os.environ, OSAGE_VISIT_BUILT_ROOT=str(args.built_root))
        proc = TOOLS["managed"](
            stack,
            args.output / "site.log",
            sys.executable,
            HERE / "serve-visit.py",
            "--content-dir",
            args.manifest.parents[1],
            "--port",
            str(TOOLS["WEB"]),
            env=env,
        )
        site = TOOLS["SITE"]
        TOOLS["wait_http"](site + "/route.html", proc)
        audio_flags = ("--alsa-output-device=null", "--mute-audio") if args.audio_retry else ()
        chrome = TOOLS["start_browser"](stack, args, tmp, "courtyard", audio_flags)
        subprocess.run(
            [
                "node",
                HERE / "visit/route/check-courtyard-motion.mjs",
                TOOLS["DEBUGGER"],
                site,
                args.manifest.stem,
                args.output / "motion.json",
            ],
            check=True,
            timeout=120,
        )
        if args.views:
            subprocess.run(
                ["node", HERE / "visit/route/check-courtyard-views.mjs", TOOLS["DEBUGGER"], site,
                 args.manifest.stem, args.output],
                check=True, timeout=90,
            )
        if args.conditions:
            subprocess.run(
                ["node", HERE / "visit/route/check-conditions.mjs", TOOLS["DEBUGGER"], site,
                 args.manifest.stem, args.output],
                check=True, timeout=120,
            )
        if args.audio_retry:
            subprocess.run(
                ["node", HERE / "visit/route/check-footstep-retry.mjs", TOOLS["DEBUGGER"], site,
                 args.manifest.stem, args.output / "audio-retry.json"],
                check=True, timeout=90,
            )
        TOOLS["stop_browser"](chrome)


if __name__ == "__main__":
    main()
