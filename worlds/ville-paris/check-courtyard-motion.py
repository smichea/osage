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
    bridge = parser.add_mutually_exclusive_group()
    bridge.add_argument("--bridge-profiles", type=Path, metavar="RECEIPT",
                        help="Measure the viaduct sections in the main, mirror and shadow views")
    bridge.add_argument("--bridge-grids", type=Path, metavar="RECEIPT",
                        help="Compare fixed and adaptive columns at 720p, 1080p and 1440p")
    bridge.add_argument("--bridge-motion", type=Path, metavar="RECEIPT",
                        help="Measure changes of column detail during a turn and approach")
    bridge.add_argument("--bridge-resize", type=Path, metavar="RECEIPT",
                        help="Measure column detail at alternating internal resolutions")
    bridge.add_argument("--bridge-travel", type=Path, metavar="RECEIPT",
                        help="Measure column replacements during a moving resolution change")
    bridge.add_argument("--bridge-film", type=Path, metavar="RECEIPT",
                        help="Save a continuous 1080p sequence of the graded bridge")
    bridge.add_argument("--bridge-bank", type=Path, metavar="RECEIPT",
                        help="Measure the river masonry under two surface budgets")
    bridge.add_argument("--bridge-window", type=Path, metavar="RECEIPT",
                        help="Check the reflected area and cached water against full mirror draws")
    bridge.add_argument("--bridge-receiver", type=Path, metavar="RECEIPT",
                        help="Check off-screen water rejection on the 58 recorded views")
    bridge.add_argument("--bridge-occluder", type=Path, metavar="RECEIPT",
                        help="Compare early depth and colour reordering on the bridge")
    bridge.add_argument("--bridge-samples", type=Path, metavar="RECEIPT",
                        help="Check small triangles and index traffic in the reflected view")
    bridge.add_argument("--bridge-sample-motion", type=Path, metavar="RECEIPT",
                        help="Check reflected triangle lists across camera motion and cuts")
    bridge.add_argument("--bridge-reconstruct", type=Path, metavar="RECEIPT",
                        help="Compare reconstruction of moving views at fixed canvas size")
    bridge.add_argument("--bridge-turn-resolution", type=Path, metavar="RECEIPT",
                        help="Measure the previous colour sample during a camera turn")
    bridge.add_argument("--bridge-turn-trees", type=Path, metavar="RECEIPT",
                        help="Repeat the turn with directional trees and sorted reflections")
    bridge.add_argument("--bridge-viewport", type=Path, metavar="RECEIPT",
                        help="Check detail selection on the first reduced and restored draws")
    bridge.add_argument("--bridge-grove", type=Path, metavar="RECEIPT",
                        help="Compare packed distant foliage with solid, cloned and detailed geometry")
    bridge.add_argument("--bridge-foliage", type=Path, metavar="RECEIPT",
                        help="Measure the silhouettes and motion of directional foliage views")
    bridge.add_argument("--bridge-foliage-budget", type=Path, metavar="RECEIPT",
                        help="Check shared tree atlas budgets against the full directional draw")
    bridge.add_argument("--bridge-stream", type=Path, metavar="RECEIPT",
                        help="Measure progressive surface preparation, transitions and return")
    bridge.add_argument("--bridge-lighting", type=Path, metavar="RECEIPT",
                        help="Check isolated and combined surface lighting in two daylight conditions")
    bridge.add_argument("--bridge-aggregate", type=Path, metavar="RECEIPT",
                        help="Check shared aggregate texture levels under moving and static shadows")
    bridge.add_argument("--bridge-sky", type=Path, metavar="RECEIPT",
                        help="Measure the shaded road against static sky rays and direct light controls")
    bridge.add_argument("--bridge-reflection", type=Path, metavar="RECEIPT",
                        help="Measure the reflected trees independently of the direct and shadow draws")
    bridge.add_argument("--bridge-depth", type=Path, metavar="RECEIPT",
                        help="Measure the same full-size views with meshes, cards and local depth holograms")
    bridge.add_argument("--bridge-turns", type=Path, metavar="RECEIPT",
                        help="Measure the bridge trees over four complete fixed-eye camera turns")
    bridge.add_argument("--bridge-cost", type=Path, metavar="RECEIPT",
                        help="Compare the two recorded bridge headings at four fixed S6 eyes")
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
        audio_flags = ("--alsa-output-device=null", "--mute-audio") if args.audio_retry else ("--mute-audio",)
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
        for mode, receipt in (("motion", args.bridge_motion), ("film", args.bridge_film),
                              ("resize", args.bridge_resize), ("travel", args.bridge_travel),
                              ("bank", args.bridge_bank), ("window", args.bridge_window),
                              ("receiver", args.bridge_receiver), ("occluder", args.bridge_occluder),
                              ("samples", args.bridge_samples), ("sample-motion", args.bridge_sample_motion),
                              ("reconstruct", args.bridge_reconstruct), ("viewport", args.bridge_viewport),
                              ("turn-resolution", args.bridge_turn_resolution),
                              ("turn-trees", args.bridge_turn_trees),
                              ("grove", args.bridge_grove),
                              ("foliage", args.bridge_foliage), ("foliage-budget", args.bridge_foliage_budget),
                              ("stream", args.bridge_stream), ("aggregate", args.bridge_aggregate),
                              ("lighting", args.bridge_lighting),
                              ("grids", args.bridge_grids), ("profiles", args.bridge_profiles)):
            if not receipt:
                continue
            subprocess.run(
                ["node", HERE / "visit/route/check-bridge-profiles.mjs", TOOLS["DEBUGGER"], site,
                 args.manifest.stem, args.output, receipt, mode],
                check=True, timeout=1800 if mode == "lighting" else 900,
            )
        if args.bridge_sky:
            subprocess.run(
                ["node", HERE / "visit/route/check-sky-visibility.mjs", TOOLS["DEBUGGER"], site,
                 args.manifest.stem, args.output, args.bridge_sky],
                check=True, timeout=600,
            )
        if args.bridge_reflection:
            subprocess.run(
                ["node", HERE / "visit/route/check-reflection-detail.mjs", TOOLS["DEBUGGER"], site,
                 args.manifest.stem, args.output, args.bridge_reflection],
                check=True, timeout=900,
            )
        if args.bridge_depth:
            subprocess.run(
                ["node", HERE / "visit/route/check-bridge-depth.mjs", TOOLS["DEBUGGER"], site,
                 args.manifest.stem, args.output, args.bridge_depth],
                check=True, timeout=900,
            )
        if args.bridge_cost or args.bridge_turns:
            subprocess.run(
                ["node", HERE / "visit/route/check-bridge-cost.mjs", TOOLS["DEBUGGER"], site,
                 args.manifest.stem, args.output, args.bridge_cost or args.bridge_turns,
                 "turns" if args.bridge_turns else "cost"], check=True, timeout=420,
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
