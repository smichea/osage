#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Run eight counterbalanced S5 visits from one frozen application and regional binary."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import subprocess
import sys
import tempfile

WORLD = Path(__file__).resolve().parent
APPROACH_MS = 90000
PROBES = ("door-network-observer.mjs", "door-network-writes.mjs", "s6-browser-controls.mjs",
          "check-courtyard-door.mjs", "check-door-network.mjs")
ORDER = (
    ("page", "websocket", ("single", "double")),
    ("worker", "websocket", ("double", "single")),
    ("worker", "webtransport", ("single", "double")),
    ("page", "webtransport", ("double", "single")),
)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write(path, value):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(value, indent=2) + "\n")
    temp.replace(path)


def freeze(stage, built, binary):
    # The visit host serves authored modules from its source checkout and
    # assembled JS/Wasm from a separate build tree. Freeze the bytes of both.
    os.environ["OSAGE_VISIT_BUILT_ROOT"] = str(built)
    routes = runpy.run_path(str(WORLD / "serve-visit.py"))["FILES"]
    source = stage / "source"
    world = source / "worlds/ville-paris"
    shutil.copytree(WORLD, world, ignore=shutil.ignore_patterns("__pycache__"))
    sound = Path("crates/osage-sound-web/web")
    shutil.copytree(WORLD.parents[1] / sound, source / sound)
    assets = {}
    for url, path in routes.items():
        if not path.is_file():
            continue
        if path.is_relative_to(built):
            frozen = stage / "built" / path.relative_to(built)
            frozen.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, frozen)
        else:
            frozen = source / path.relative_to(WORLD.parents[1])
            if not frozen.is_file():
                continue
        assets[url] = digest(frozen)
    credential = Path("target/debug/osage-dev-credential")
    (stage / "built" / credential.parent).mkdir(parents=True, exist_ok=True)
    shutil.copy2(built / credential, stage / "built" / credential)
    server = stage / "paris-server"
    shutil.copy2(binary, server)
    return world, stage / "built", server, assets


def trial(world, built, server, manifest, output, mode, transport, arm, assets):
    args = [sys.executable, world / "check-courtyard-door.py", built, server, manifest, output,
            "--collision", mode, "--s5", transport]
    if arm == "double":
        args += ["--walk-send", "two-packets"]
    env = dict(os.environ, RUST_LOG="info,osage_input_timing=trace", OSAGE_S5_APPROACH_MS=str(APPROACH_MS))
    with output.with_suffix(".log").open("x") as log:
        subprocess.run(args, env=env, check=True, stdout=log, stderr=subprocess.STDOUT)
    net = json.loads((output / "network.json").read_bytes())
    client = json.loads((output / "network-client.json").read_bytes())
    raw = json.loads((output / "network-trace.json").read_bytes())
    if not (net["complete"] and net["server_sha256"] == digest(server)
            and net["manifest_sha256"] == manifest.stem):
        raise ValueError("incomplete trial or wrong server/manifest")
    if any(assets.get(path) != sha for path, sha in net["served_assets"].items()):
        raise ValueError("delivered application bytes differ from frozen inputs")
    expected = "two-packets" if arm == "double" else None
    if client["walkSend"] != {"walker": expected, "operator": None} or not raw.get("walkWrites"):
        raise ValueError("missing walker transport writes or unexpected sender selection")
    subprocess.run([sys.executable, world / "check-door-network-trace.py", manifest, output,
                    output / "positions-and-latency.json"], check=True)
    subprocess.run([sys.executable, world / "check-door-reconciliation.py", output], check=True)
    subprocess.run([sys.executable, world / "check-door-walk-bytes.py", output, output / "walk-bytes.json"], check=True)


def approach_evidence(output):
    """Count distinct executed walker inputs, including neutral ones, across the whole visit."""
    paths = [output / name for name in ("network.json", "region.log")]
    if not all(path.is_file() for path in paths):
        return {}
    network = json.loads(paths[0].read_bytes())
    started, ended = (network.get(key) for key in ("probe_start_ns", "probe_end_ns"))
    session = None
    actors = set()
    sequences = set()
    with paths[1].open() as region:
        for line in region:
            if "session joined" in line and "who=courtyard-walker " in line:
                session = re.search(r"session=(\d+)", line)[1]
            elif session and f'stage="gateway" session={session} ' in line:
                actors.add(re.search(r" actor=(\d+)", line)[1])
            elif 'osage_door_motion: stage="step"' in line:
                match = re.search(r" actor=(\d+) seq=(\d+)", line)
                if match and match[1] in actors:
                    sequences.add((match[1], int(match[2])))
    approach = output / "approach.json"
    return dict(probe_wall_ms=(ended-started)/1e6 if started is not None and ended is not None else None,
                completed_waypoints=len(json.loads(approach.read_bytes())) if approach.is_file() else 0,
                region_applied_distinct_walker_inputs=len(sequences), observed_walker_actors=sorted(actors))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("built_root", "server", "manifest", "output"):
        parser.add_argument(key, type=lambda v: Path(v).resolve())
    args = parser.parse_args()
    args.output.mkdir(exist_ok=True, parents=True)
    report_file = args.output / "paired-trials.json"
    if report_file.exists():
        raise FileExistsError(report_file)
    with tempfile.TemporaryDirectory(prefix="osage-door-resend-") as stage:
        world, built, server, assets = freeze(Path(stage), args.built_root, args.server)
        probes = {name: digest(world / "visit/route" / name) for name in PROBES}
        report = dict(probe_files_sha256=probes, server_sha256=digest(server), manifest_sha256=digest(args.manifest),
                      assets=assets, observer_sha256=digest(world / "visit/route/door-network-observer.mjs"),
                      scenario_sha256=digest(world / "visit/route/check-door-network.mjs"), trials=[])
        write(report_file, report)
        for mode, transport, arms in ORDER:
            for arm in arms:
                name = f"{mode}-{transport}-{arm}"
                output = args.output / name
                print(name, flush=True)
                row = dict(name=name, complete=False, approach_guard_ms=APPROACH_MS)
                report["trials"].append(row)
                write(report_file, report)
                try:
                    trial(world, built, server, args.manifest, output, mode, transport, arm, assets)
                    row.update(complete=True, network_sha256=digest(output / "network.json"),
                               trace_sha256=digest(output / "network-trace.json"))
                except (OSError, ValueError, subprocess.CalledProcessError) as exc:
                    row["error"] = str(exc)
                    print(f"{name} failed: {exc}", file=sys.stderr, flush=True)
                row.update(approach_evidence(output))
                write(report_file, report)
    return int(any(not cell["complete"] for cell in report["trials"]))


if __name__ == "__main__":
    sys.exit(main())
