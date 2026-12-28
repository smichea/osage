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


def trial(world, built, server, manifest, output, mode, transport, sender, assets, reader=None, short_queue=False, repeats=None, resume=None, idle=None, turn_ms=None, clock=None, sample_clock=False, pressure=None, reserve_pairs=1, compare_packing=False, compare_retry=False, compare_pose=False, compare_quarter=False, trace_values=False, compare_coalesce=False, hold_bytes=None, compare_release=False, single_neutral=False):
    args = [sys.executable, world / "check-courtyard-door.py", built, server, manifest, output,
            "--collision", mode, "--s5", transport]
    if sender:
        args += ["--walk-send", sender]
    env = dict(os.environ, RUST_LOG="info,osage_input_timing=trace", OSAGE_S5_APPROACH_MS=str(APPROACH_MS))
    env.pop("OSAGE_DOOR_READ_AHEAD", None)
    env.pop("OSAGE_DOOR_DEFER_REPEATS", None)
    env.pop("OSAGE_DOOR_RESUME_AT", None)
    env.pop("OSAGE_DOOR_IDLE_MODE", None)
    env.pop("OSAGE_DOOR_SINGLE_NEUTRAL", None)
    if single_neutral:
        env["OSAGE_DOOR_SINGLE_NEUTRAL"] = "1"
    env.pop("OSAGE_DOOR_TURN_MS", None)
    env.pop("OSAGE_DOOR_CLOCK", None)
    if clock:
        env["OSAGE_DOOR_CLOCK"] = clock
        idle = "confirmed"
    if turn_ms is not None:
        env["OSAGE_DOOR_TURN_MS"] = str(turn_ms)
    if idle:
        env["OSAGE_DOOR_IDLE_MODE"] = idle
        resume = "empty"
    if resume:
        env["OSAGE_DOOR_RESUME_AT"] = "24" if resume == "half" else "0"
    if repeats:
        env["OSAGE_DOOR_DEFER_REPEATS"] = str(int(repeats == "defer"))
    env.pop("OSAGE_EXPERIMENT_SHORT_DATAGRAM_QUEUE", None)
    if short_queue:
        env["OSAGE_EXPERIMENT_SHORT_DATAGRAM_QUEUE"] = "1"
    if reader:
        args.append("--walk-admission-hint")
        env.update(OSAGE_TRACE_MIRROR_SOURCE="paris.door/1", OSAGE_DOOR_READ_AHEAD=str(int(reader == "ahead")))
        env["RUST_LOG"] += ",osage_mirror_queue=trace,osage_datagram_queue=trace,osage_input_cutoff=trace"
    env.pop("OSAGE_EXPERIMENT_PACK_REDUCED", None)
    env.pop("OSAGE_DOOR_RETRY_BLOCKED", None)
    env.pop("OSAGE_DOOR_SEND_ON_POSE", None)
    env.pop("OSAGE_EXPERIMENT_QUARTER_TRANSFORMS", None)
    env.pop("OSAGE_EXPERIMENT_COALESCE_TRANSFORMS", None)
    env.pop("OSAGE_EXPERIMENT_HOLD_BYTES", None)
    env.pop("OSAGE_EXPERIMENT_HOLD_RELEASE", None)
    if compare_release and pressure:
        env["OSAGE_EXPERIMENT_HOLD_RELEASE"] = "1"
    if hold_bytes and (pressure or compare_release):
        env["OSAGE_EXPERIMENT_HOLD_BYTES"] = str(hold_bytes)
    if compare_coalesce and (pressure or hold_bytes):
        env["OSAGE_EXPERIMENT_COALESCE_TRANSFORMS"] = "1"
        env["RUST_LOG"] += ",osage_datagram_hold=trace"
    if compare_quarter and pressure:
        env["OSAGE_EXPERIMENT_QUARTER_TRANSFORMS"] = "1"
    if compare_pose and pressure:
        env["OSAGE_DOOR_SEND_ON_POSE"] = "1"
    if compare_retry and pressure:
        env["OSAGE_DOOR_RETRY_BLOCKED"] = "1"
    if compare_coalesce or compare_quarter or compare_pose or compare_retry or (pressure and compare_packing):
        env["OSAGE_EXPERIMENT_PACK_REDUCED"] = "1"
    env.pop("OSAGE_EXPERIMENT_THIN_TRANSFORMS", None)
    env.pop("OSAGE_EXPERIMENT_RESERVE_PAIRS", None)
    if reserve_pairs == 3:
        env["RUST_LOG"] += ",osage_datagram_settle=trace"
        env["OSAGE_EXPERIMENT_RESERVE_PAIRS"] = "3"
    if pressure is not None:
        env["RUST_LOG"] += ",osage_datagram_budget=trace"
        env["OSAGE_EXPERIMENT_THIN_TRANSFORMS"] = str(int(pressure or compare_packing or compare_retry or compare_pose or compare_quarter or compare_coalesce))
    if trace_values:
        env["RUST_LOG"] += ",osage_datagram_values=trace"
    if sample_clock:
        env["RUST_LOG"] += ",osage_datagram_clock=trace"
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
    audit = runpy.run_path(str(WORLD / "summarize-door-admission.py"))
    pairs = audit["PAIR_ARMS"]
    for kind, arms in pairs.items():
        comparison.add_argument(f"--{kind}-pair", choices=arms,
                                help=f"compare {kind}-{arms[0]} and {kind}-{arms[1]}, naming the first arm")
    comparison.add_argument("--default-paced", action="store_true", help="compare the default sender with paced-suffix in both orders on both transports")
    comparison.add_argument("--paced-suffix", action="store_true", help="run two-packets and paced-suffix in AB then BA order on each WebTransport predictor")
    comparison.add_argument("--full-prefix", action="store_true", help="compare default and paced-full-prefix in opposite orders in worker WS and WT")
    parser.add_argument("--turn-ms", type=int, choices=(0, 1000),
                        help="issue the return key this long after the final 0.2 rad turn in an idle or clock pair")
    parser.add_argument("--worker-bundles", type=lambda p: Path(p).resolve(), help="directory containing the two compiled visit worker bundles to stage")
    parser.add_argument("--full-prefix-anchor", type=lambda p: Path(p).resolve(), help="verify and reuse the original four worker cells, then complete the missing orders and page pairs")
    parser.add_argument("--sample-clock", choices=pairs["frame"],
                        help="sample the QUIC counter every 2 ms on just this frame-pair arm")
    parser.add_argument("--compare-packing", action="store_true",
                        help="thin both arms and pack fitting reduced pairs on the selected pressure arm")
    parser.add_argument("--pressure-arm", choices=pairs["frame"],
                        help="sample both clocks and thin transforms on just this frame-pair arm")
    parser.add_argument("--reserve-pairs", type=int, choices=(1, 3), default=1,
                        help="trigger at three pairs of space and retain sparse transforms until the next message")
    parser.add_argument("--compare-retry", action="store_true",
                        help="pack both arms and allow one blocked retry on the pressure arm")
    parser.add_argument("--compare-pose", action="store_true",
                        help="pack both arms and send a changed prefix on the first full-window acknowledgement")
    parser.add_argument("--compare-quarter", action="store_true",
                        help="pack both arms and keep one of four transform groups on the pressure arm")
    parser.add_argument("--trace-values", action="store_true", help="trace transform IDs and field sizes per offer")
    parser.add_argument("--compare-coalesce", action="store_true", help="protect each replacement on the next offer")
    parser.add_argument("--hold-bytes", type=int, help="compare coalescing without and with a transform field byte limit")
    parser.add_argument("--compare-release", action="store_true", help="extend the cap once after pressure clears")
    parser.add_argument("--single-neutral", action="store_true", help="stop numbering duplicate grounded neutral steps before acknowledgement")
    args = parser.parse_args()
    if args.single_neutral and not args.frame_pair:
        parser.error("--single-neutral requires --frame-pair")
    if args.compare_release and not args.hold_bytes:
        parser.error("--compare-release requires --hold-bytes")
    if args.hold_bytes is not None and (not args.compare_coalesce or args.hold_bytes <= 0):
        parser.error("--hold-bytes requires a positive limit and --compare-coalesce")
    if args.compare_coalesce and (not args.trace_values or args.compare_quarter or args.compare_pose
                                  or args.compare_retry or args.compare_packing or args.reserve_pairs != 3):
        parser.error("--compare-coalesce requires --trace-values --reserve-pairs 3 without another comparison")
    if args.trace_values and not (args.compare_quarter or args.compare_coalesce):
        parser.error("--trace-values requires --compare-quarter or --compare-coalesce")
    if args.compare_quarter and (args.compare_pose or args.compare_retry or args.compare_packing or args.reserve_pairs != 3):
        parser.error("--compare-quarter requires --reserve-pairs 3 without another comparison")
    if args.compare_pose and (args.compare_packing or args.compare_retry or args.reserve_pairs != 3):
        parser.error("--compare-pose requires --reserve-pairs 3 without another comparison")
    if args.compare_retry and (args.compare_packing or args.reserve_pairs != 3):
        parser.error("--compare-retry requires --reserve-pairs 3 without --compare-packing")
    if args.compare_packing and args.reserve_pairs != 3:
        parser.error("--compare-packing requires --reserve-pairs 3")
    if args.reserve_pairs == 3 and not args.pressure_arm:
        parser.error("--reserve-pairs 3 requires --pressure-arm")
    if args.pressure_arm and (not args.frame_pair or args.sample_clock):
        parser.error("--pressure-arm requires --frame-pair and includes both samplers")
    if args.sample_clock and not args.frame_pair:
        parser.error("--sample-clock requires --frame-pair")
    instrumented = next((kind for kind in pairs if getattr(args, f"{kind}_pair")), None)
    timed_clock = instrumented in audit["CLOCK_PAIRS"]
    if args.turn_ms is not None and not (args.idle_pair or timed_clock):
        parser.error("--turn-ms requires --idle-pair, --clock-pair, --pace-pair, --wake-pair, --deadline-pair, --frame-pair or --partial-pair")
    if timed_clock and args.turn_ms is None:
        parser.error("clock, pace, wake, deadline, frame and partial pairs require --turn-ms")
    if args.full_prefix_anchor and not args.full_prefix:
        parser.error("--full-prefix-anchor requires --full-prefix")
    short_pair = instrumented in audit["SHORT_PAIRS"]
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
        if instrumented:
            audit_files.extend(["audit-mirror-s5.py", "check-door-fifo-wait.py", "summarize-door-admission.py"])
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
        cells = visits(args.paced_suffix, args.default_paced, args.full_prefix, bool(args.full_prefix_anchor))
        if instrumented:
            report["comparison"] = f"{instrumented}-pair"
            if args.single_neutral:
                report["single_neutral"] = True
            if args.pressure_arm:
                report["pressure_arm"] = args.pressure_arm
                if args.compare_coalesce:
                    report.update(compare_coalesce=True, trace_values=True)
                    if args.hold_bytes:
                        report["hold_bytes"] = args.hold_bytes
                        if args.compare_release:
                            report["compare_release"] = True
                if args.compare_quarter:
                    report["compare_quarter"] = True
                    report["trace_values"] = args.trace_values
                if args.compare_pose:
                    report["compare_pose"] = True
                if args.compare_retry:
                    report["compare_retry"] = True
                if args.compare_packing:
                    report["compare_packing"] = True
                report["reserve_pairs"] = args.reserve_pairs
            if args.sample_clock:
                report["sample_clock"] = args.sample_clock
            if args.turn_ms is not None:
                report["turn_ms"] = args.turn_ms
            first = getattr(args, f"{instrumented}_pair")
            arms = sorted(pairs[instrumented], key=lambda arm: arm != first)
            cells = [(f"{instrumented}-{arm}", "page", "webtransport", None, i) for i, arm in enumerate(arms, 1)]
        write(report_file, report)
        for name, mode, transport, sender, order in cells:
            output = args.output / name
            row = dict(name=name, mode=mode, transport=transport, sender=sender, order=order,
                       complete=False, approach_guard_ms=APPROACH_MS)
            report["trials"].append(row)
            # Preserve the first failure before one immediately adjacent retry on
            # the same frozen bytes. Both attempts remain in chronological order.
            attempts = 2 if paced or instrumented else 1
            for attempt in range(1, attempts + 1):
                print(name, "attempt", attempt, flush=True)
                write(report_file, report)
                result = dict(directory=name, attempt=attempt, approach_guard_ms=APPROACH_MS)
                try:
                    reader = ("ahead" if name == "reader-ahead" else "ordinary") if instrumented else None
                    repeats = ("ordinary" if name == "repeat-ordinary" else "defer") if short_pair else None
                    trial(world, built, server, args.manifest, output, mode, transport, sender, assets, reader,
                          short_queue=name == "queue-short" or short_pair, repeats=repeats,
                          resume=name.removeprefix("resume-") if args.resume_pair else None,
                          idle=name.removeprefix("idle-") if args.idle_pair else None, turn_ms=args.turn_ms,
                          reserve_pairs=args.reserve_pairs,
                          compare_packing=args.compare_packing, compare_retry=args.compare_retry,
                          compare_pose=args.compare_pose, compare_quarter=args.compare_quarter,
                          trace_values=args.trace_values, compare_coalesce=args.compare_coalesce,
                          hold_bytes=args.hold_bytes, compare_release=args.compare_release, single_neutral=args.single_neutral,
                          sample_clock=bool(args.pressure_arm or name == f"frame-{args.sample_clock}"),
                          pressure=(name == f"frame-{args.pressure_arm}") if args.pressure_arm else None,
                          clock=name.removeprefix(f"{instrumented}-") if timed_clock else None)
                    if reader:
                        subprocess.run([sys.executable, world / "summarize-door-admission.py", "--page-publication",
                                        output, server, args.manifest, output / "publication.json"], check=True)
                        publication = json.loads((output / "publication.json").read_bytes())
                        if publication.get("resumption", {}).get("single_neutral", False) is not args.single_neutral:
                            raise ValueError(f"{name} unexpected neutral input policy")
                        datagrams = [c for c in publication["callbacks"] if c["lane"] == "wt-datagram"]
                        if not datagrams or any("prior_datagrams" not in c for c in datagrams):
                            raise ValueError(f"{reader} missing datagram history")
                        if publication.get("quic_callbacks") != len(datagrams):
                            raise ValueError(f"{reader} missing DATAGRAM counter samples")
                        if args.queue_pair and publication["buffer"]["arm"] != name.removeprefix("queue-"):
                            raise ValueError(f"{name} unexpected observed QUIC buffer capacity")
                        if publication.get("turn", {}).get("target_ms") != args.turn_ms:
                            raise ValueError(f"{name} unexpected turn timing")
                        if timed_clock and publication["turn"].get("clock") != name.removeprefix(f"{instrumented}-"):
                            raise ValueError(f"{name} unexpected movement clock")
                        if args.idle_pair and publication["resumption"].get("confirmed_idle") != (name == "idle-confirmed"):
                            raise ValueError(f"{name} unexpected idle policy")
                        if args.resume_pair and publication["resumption"]["threshold"] != (24 if name == "resume-half" else 0):
                            raise ValueError(f"{name} unexpected resume threshold")
                        if short_pair and (publication["buffer"]["arm"] != "short"
                                           or ("repeat_pressure" in publication) != (name != "repeat-ordinary")):
                            raise ValueError(f"{name} unexpected buffer or repeat policy")
                        if (args.queue_pair or short_pair) and "input_gap" in publication and "write_pressure" not in publication["input_gap"]:
                            raise ValueError(f"{name} missing datagram write promises")
                        depth = publication["max_datagram_reads"]
                        if depth != (8 if reader == "ahead" else 1):
                            raise ValueError(f"{reader} measured {depth} pending reads")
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
        if instrumented and all(cell["complete"] for cell in report["trials"]):
            comparison = report["comparison"]
            subprocess.run([sys.executable, world / "summarize-door-admission.py", f"--{comparison}", args.output,
                            server, args.manifest, args.output / f"{comparison}.json"], check=True)
    return int(any(not cell["complete"] for cell in report["trials"]))


if __name__ == "__main__":
    sys.exit(main())
