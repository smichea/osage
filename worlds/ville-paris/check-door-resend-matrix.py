#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Run paired S5 visits from one frozen application and regional binary."""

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


def freeze(stage, built, binary, worker_bundles=None):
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
            asset = worker_bundles / path.name if worker_bundles and url in ("/route/walk-worker.bundle.js", "/route/check-worker.bundle.js") else path
            shutil.copyfile(asset, frozen)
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


def trial(world, built, server, manifest, output, mode, transport, sender, assets):
    args = [sys.executable, world / "check-courtyard-door.py", built, server, manifest, output,
            "--collision", mode, "--s5", transport]
    if sender:
        args += ["--walk-send", sender]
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
    if client["walkSend"] != {"walker": sender, "operator": None} or not raw.get("walkWrites"):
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


def visits(paced, default_paced=False, full_prefix=False, anchored=False):
    if full_prefix:
        arms = ("single", "paced-full-prefix")
        pairs = [("worker", "websocket", "ab"), ("worker", "webtransport", "ba")]
        if anchored:
            pairs = [("worker", "websocket", "ba"), ("worker", "webtransport", "ab")]
            pairs.extend(("page", transport, order) for transport in ("websocket", "webtransport") for order in ("ab", "ba"))
        for mode, transport, order in pairs:
            for arm in arms if order == "ab" else arms[::-1]:
                yield f"{mode}-{transport}-{order}-{arm}", mode, transport, None if arm == "single" else arm, order
        return
    if not paced and not default_paced:
        for mode, transport, arms in ORDER:
            for arm in arms:
                yield f"{mode}-{transport}-{arm}", mode, transport, "two-packets" if arm == "double" else None, None
        return
    arms = ("single" if default_paced else "two-packets", "paced-suffix")
    transports = ("websocket", "webtransport") if default_paced else ("webtransport",)
    for mode in ("page", "worker"):
        for transport in transports:
            for order, pair in (("ab", arms), ("ba", arms[::-1])):
                for arm in pair:
                    sender = None if arm == "single" else arm
                    yield f"{mode}-{transport}-{order}-{arm}", mode, transport, sender, order


def attach_anchor(report, source, output):
    path = source / "paired-trials.json"
    previous = json.loads(path.read_bytes())
    if previous.get("comparison") != "full-prefix" or any(previous[k] != report[k] for k in
            ("probe_files_sha256", "audit_files_sha256", "server_sha256", "manifest_sha256", "assets")):
        raise ValueError("baseline application, server, manifest or observers differ")
    expected = [name for name, *_ in visits(False, full_prefix=True)]
    if [t["name"] for t in previous["trials"]] != expected or not all(t["complete"] for t in previous["trials"]):
        raise ValueError("incomplete initial worker pairs")
    for t in previous["trials"]:
        root = source / t["name"]
        if (t["approach_guard_ms"] != APPROACH_MS or t["trace_sha256"] != digest(root / "network-trace.json")
                or t["network_sha256"] != digest(root / "network.json")):
            raise ValueError("changed baseline guard or raw receipt")
    report["anchor"] = os.path.relpath(path, output)
    report["anchor_sha256"] = digest(path)
    report["trials"].extend(previous["trials"])
    report["attempts"] = list(previous["attempts"])
    for directory in {a["directory"] for a in previous["attempts"]}:
        (output / directory).symlink_to(os.path.relpath(source / directory, output), target_is_directory=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("built_root", "server", "manifest", "output"):
        parser.add_argument(key, type=lambda v: Path(v).resolve())
    comparison = parser.add_mutually_exclusive_group()
    comparison.add_argument("--default-paced", action="store_true", help="compare the default sender with paced-suffix in both orders on both transports")
    comparison.add_argument("--paced-suffix", action="store_true", help="run two-packets and paced-suffix in AB then BA order on each WebTransport predictor")
    comparison.add_argument("--full-prefix", action="store_true", help="compare default and paced-full-prefix in opposite orders in worker WS and WT")
    parser.add_argument("--worker-bundles", type=lambda p: Path(p).resolve(), help="directory containing the two compiled visit worker bundles to stage")
    parser.add_argument("--full-prefix-anchor", type=lambda p: Path(p).resolve(), help="verify and reuse the original four worker cells, then complete the missing orders and page pairs")
    args = parser.parse_args()
    if args.full_prefix_anchor and not args.full_prefix:
        parser.error("--full-prefix-anchor requires --full-prefix")
    paced = args.paced_suffix or args.default_paced or args.full_prefix
    args.output.mkdir(exist_ok=True, parents=True)
    report_file = args.output / "paired-trials.json"
    if report_file.exists():
        raise FileExistsError(report_file)
    with tempfile.TemporaryDirectory(prefix="osage-door-resend-") as stage:
        world, built, server, assets = freeze(Path(stage), args.built_root, args.server, args.worker_bundles)
        probes = {name: digest(world / "visit/route" / name) for name in PROBES}
        audit_files = ["check-door-network-trace.py", "check-door-reconciliation.py", "check-door-walk-bytes.py"]
        if paced:
            audit_files.append("check-door-suffix-admission.py")
        audits = {name: digest(world / name) for name in audit_files}
        report = dict(probe_files_sha256=probes, audit_files_sha256=audits, server_sha256=digest(server), manifest_sha256=digest(args.manifest),
                      assets=assets, observer_sha256=digest(world / "visit/route/door-network-observer.mjs"),
                      scenario_sha256=digest(world / "visit/route/check-door-network.mjs"), trials=[])
        if args.default_paced:
            report["comparison"] = "default-paced"
        if args.full_prefix:
            report["comparison"] = "full-prefix"
        if args.full_prefix_anchor:
            attach_anchor(report, args.full_prefix_anchor, args.output)
            report["comparison"] = "full-prefix-balanced"
        write(report_file, report)
        for name, mode, transport, sender, order in visits(args.paced_suffix, args.default_paced, args.full_prefix, bool(args.full_prefix_anchor)):
            output = args.output / name
            row = dict(name=name, mode=mode, transport=transport, sender=sender, order=order,
                       complete=False, approach_guard_ms=APPROACH_MS)
            report["trials"].append(row)
            # Preserve the first failure before one immediately adjacent retry on
            # the same frozen bytes. Both attempts remain in chronological order.
            attempts = 2 if paced else 1
            for attempt in range(1, attempts + 1):
                print(name, "attempt", attempt, flush=True)
                write(report_file, report)
                result = dict(directory=name, attempt=attempt, approach_guard_ms=APPROACH_MS)
                try:
                    trial(world, built, server, args.manifest, output, mode, transport, sender, assets)
                    if paced:
                        subprocess.run([sys.executable, world / "check-door-suffix-admission.py", output,
                                        output / "suffix-admission.json"], check=True)
                    result["complete"] = True
                except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as exc:
                    result.update(complete=False, error=str(exc))
                    print(f"{name} failed: {exc}", file=sys.stderr, flush=True)
                result.update(approach_evidence(output))
                for key, path in (("network_sha256", "network.json"), ("trace_sha256", "network-trace.json"),
                                  ("probe_log_sha256", "network-probe.log")):
                    if (output / path).is_file():
                        result[key] = digest(output / path)
                if not result["complete"] and attempt < attempts:
                    saved = output.with_name(f"{name}-attempt-{attempt}")
                    if output.exists():
                        output.rename(saved)
                    output.with_suffix(".log").rename(saved.with_suffix(".log"))
                    result["directory"] = saved.name
                report.setdefault("attempts", []).append(result)
                if result["complete"] or attempt == attempts:
                    row.update(result)
                    write(report_file, report)
                    break
                write(report_file, report)
    return int(any(not cell["complete"] for cell in report["trials"]))


if __name__ == "__main__":
    sys.exit(main())
