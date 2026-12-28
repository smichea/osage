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
HARNESS = runpy.run_path(str(HERE / "check-district-walker-view.py"))
NET = HARNESS["TOOLS"]
SCENE_MODES = ("daylight", "sampling", "landmark", "island", "access", "grove",
               "transition", "crowns", "crown-start", "crown-ready", "crown-passes", "sun-order", "passy", "blocks", "weather", "s6-views", "s6-sun", "highlights", "beacon", "night-water", "river-motion")
PIXEL_MODES = ("pixels", *SCENE_MODES)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("manifest", "built_root", "output"):
        parser.add_argument(name, type=lambda value: Path(value).resolve())
    parser.add_argument("--source", type=Path, default=HERE.parents[1], help="Checkout serving the ordinary page")
    parser.add_argument("--mode", choices=["frames", *PIXEL_MODES, "draws", "building-batches"], default="frames")
    parser.add_argument("--building-poses", type=Path,
                        help="Use a preregistered building frustum selection for a single 48 m admission")
    parser.add_argument("--browser", default="chromium")
    parser.add_argument("--gpu", choices=["software","system"], default="software",
                        help="Run frame profiles on the requested backend and reject a fallback")
    parser.add_argument("--inside", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.mode in (*PIXEL_MODES, "building-batches") and args.gpu!="software":
        parser.error("the paired pixel oracle uses its reference SwiftShader backend")
    if args.building_poses and args.mode != "building-batches":
        parser.error("--building-poses requires --mode building-batches")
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
    env = dict(os.environ, OSAGE_VISIT_BUILT_ROOT=str(args.built_root))
    route = args.source.resolve() / 'worlds/ville-paris'
    with ExitStack() as stack:
        tmp = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        site, gateway, server = HARNESS["start_services"](
            stack, route, args.built_root/"target/debug/paris-server", manifest, env,
            tmp/"door.json", out/"site.log", out/"region.log")
        NET["start_browser"](stack,args,tmp,"district",software=args.gpu=="software")
        probe = "check-district-live.mjs" if args.mode not in PIXEL_MODES else "check-district-lod-pixels.mjs"
        if args.mode=="building-batches":
            probe="check-building-batch-view.mjs"
        selected = [args.building_poses.resolve()] if args.building_poses else []
        if args.mode in SCENE_MODES:
            selected=[args.mode]
        with (out/"page.json").open("w") as capture:
            subprocess.run(["node",HERE/"visit/route"/probe,NET["DEBUGGER"],site,gateway,manifest.stem,"32",out,*selected],
                           stdout=capture,env=dict(env,OSAGE_DISTRICT_FRAME_PROFILE="1",OSAGE_DISTRICT_GPU=args.gpu,
                                                   OSAGE_DISTRICT_DRAW_CENSUS="1" if args.mode=="draws" else "0"),check=True,timeout=220)
        if server.poll() is not None:
            raise RuntimeError("region exited during capture")
    inputs = [args.built_root/"target/debug/paris-server", args.built_root/"packages/sdk-ts/dist/session.js",
              HERE/"visit/route"/probe, HERE/"visit/route/sport-viewport-profile.mjs"]
    if args.mode in SCENE_MODES:
        inputs.extend(route/"visit/route"/name for name in ("conditions.js","sun-capsules.mjs","eiffel-night.mjs","passy-weather.js","passy-shops.js","cygnes-cards.js","cygnes-raster.js","cygnes-card-worker.js","detail-view.js","route.html"))
        inputs.append(args.built_root/"node_modules/three/examples/jsm/objects/Reflector.js")
        atlas = args.source.resolve() / "crates/osage-hologram/web/directional-atlas.mjs"
        if atlas.exists():
            inputs.append(atlas)
    else:
        inputs.extend(selected)
    inputs.extend(route/"visit/route"/name for name in ("client.js","shared.js","district-walkers.js","passer-scope.js"))
    if args.mode in ("draws","building-batches"):
        inputs.append(HERE/"visit/route/district-draw-census.mjs")
    if args.mode=="building-batches":
        inputs.append(route/"visit/route/building-batches.js")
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
