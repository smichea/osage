#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Measure simultaneous legacy/projected SDK readers on the normal two-region S5 visit."""

import argparse
from contextlib import ExitStack
import json
import os
from pathlib import Path
import runpy
import signal
import time
import subprocess
import sys

HERE = Path(__file__).resolve().parent
wire = runpy.run_path(str(HERE / "check-tag-wire.py"))
net = wire["NETWORK"]
CELLS = [
    ("ws-ab", "websocket", "ab"),
    ("wt-ba", "webtransport", "ba"),
    ("wt-ab", "webtransport", "ab"),
    ("ws-ba", "websocket", "ba"),
]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ["out", "manifest", "server", "readers"]:
        parser.add_argument("--" + key, type=lambda s: Path(s).resolve(), required=True)
    parser.add_argument("--dispatch-delay", action="store_true",
                        help="send the four selected views after 0, 50, 80 and 110 ms, reversed in BA")
    parser.add_argument("--pause-b-ms", type=int, default=0,
                        help="suspend the managed B process during the measured display window")
    trial = parser.add_mutually_exclusive_group()
    parser.add_argument("--gateway-discovery", action="store_true", help="discover once per WebTransport gateway")
    trial.add_argument("--cadence-b", action="store_true", help="share B's walk clock between State and display")
    trial.add_argument("--refill-b", nargs="?", type=int, const=12, choices=(12, 18),
                        help="offer one extra B batch when at most this many sent steps remain unacknowledged")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--cell", choices=[k for k, _, _ in CELLS], action="append")
    parser.add_argument("--inside", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    lead = os.environ.get("OSAGE_MIRROR_VIEW_LEAD")
    if lead is not None and (lead not in "0 1 2 3 4 5".split() or not args.pause_b_ms):
        parser.error("OSAGE_MIRROR_VIEW_LEAD requires a pause trial and a limit from 0 to 5")
    delay = os.environ.get("OSAGE_MIRROR_WALK_DELAY", "0")
    if delay not in map(str, range(40)):
        parser.error("walk delay must be 0 to 39 ticks")
    if os.environ.get("OSAGE_MIRROR_WALK_READY") == "1" and os.environ.get("OSAGE_MIRROR_WALK_INPUT") != "1":
        parser.error("walk backlog requires timed walk input")
    if os.environ.get("OSAGE_MIRROR_WALK_SCAN") == "1" and (
            os.environ.get("OSAGE_MIRROR_WALK_READY") != "1" or os.environ.get("OSAGE_MIRROR_DEFER_TAIL") == "1"):
        parser.error("walk scan requires backlog timing and ordinary tail slots")
    if os.environ.get("OSAGE_MIRROR_WALK_REPEAT") == "1" and (
            os.environ.get("OSAGE_MIRROR_WALK_READY") != "1" or os.environ.get("OSAGE_MIRROR_DEFER_TAIL") == "1"
            or os.environ.get("OSAGE_MIRROR_WALK_SCAN") == "1"):
        parser.error("walk repeat requires timed backlog without scan or tail deferral")
    selector = os.environ.get("OSAGE_MIRROR_WALK_SELECTOR")
    extension = os.environ.get("OSAGE_MIRROR_WALK_EXTENSION")
    if extension is not None and (extension not in ("10", "12") or not args.cadence_b or selector is not None
            or os.environ.get("OSAGE_MIRROR_HOLD_VIEW") != "0" or os.environ.get("OSAGE_MIRROR_WALK_READY") != "1"
            or any(os.environ.get("OSAGE_MIRROR_"+name) == "1" for name in ("WALK_REPEAT", "WALK_SCAN", "DEFER_TAIL"))):
        parser.error("State extensions require 10 or 12, direct cadence and timed backlog without other walk trials")
    if selector is not None and (selector not in ("1", "2") or not args.cadence_b or any(
            os.environ.get("OSAGE_MIRROR_"+name) == "1" for name in ("WALK_REPEAT", "WALK_SCAN", "DEFER_TAIL"))):
        parser.error("walk selector requires one or two timers and cadence without repeat, scan or tail deferral")
    walk_trial = delay != "0" or any(os.environ.get("OSAGE_MIRROR_"+name) == "1"
                                     for name in ("DEFER_TAIL", "WALK_INPUT"))
    if walk_trial and os.environ.get("OSAGE_MIRROR_DATAGRAM_RECEIVE") != "1":
        parser.error("walk trials require datagram timing")
    if os.environ.get("OSAGE_MIRROR_DATAGRAM_RECEIVE") == "1" and os.environ.get("OSAGE_MIRROR_SCORE_RECEIVE") != "1":
        parser.error("datagram timing requires score receipt timing")
    hold = os.environ.get("OSAGE_MIRROR_HOLD_VIEW")
    timed_scores = os.environ.get("OSAGE_MIRROR_SCORE_RECEIVE") == "1"
    if timed_scores and (hold not in ("0", "1") or (hold == "0" and lead is None)):
        parser.error("score timing requires a held view or an explicit unheld trial with a view lead")
    if (hold == "1" or timed_scores) and not (
            args.gateway_discovery and args.cadence_b and all(os.environ.get("OSAGE_MIRROR_"+name) == "1"
            for name in ("SDK_RECEIVE", "DISPLAY_WRITES", "ACTION_STREAM"))):
        parser.error("timed views require paired gateway cadence and timed WebTransport reads")
    if args.gateway_discovery and args.refill_b:
        parser.error("gateway discovery cannot be combined with a refill trial")
    if not 0 <= args.pause_b_ms <= 1000 or (args.pause_b_ms and args.dispatch_delay):
        parser.error("use a 1–1000 ms B pause without delayed dispatch, or 0 for no pause")
    if (args.refill_b or args.cadence_b) and args.pause_b_ms != 1000:
        parser.error("B reader trial requires --pause-b-ms 1000")
    if args.gateway_discovery:
        if args.pause_b_ms != 1000 or any(not name.startswith("wt-") for name in args.cell or []):
            parser.error("--gateway-discovery requires WebTransport and --pause-b-ms 1000")
        args.cell = args.cell or [name for name, transport, _ in CELLS if transport == "webtransport"]
    if not args.inside:
        args.out.mkdir(exist_ok=True, parents=True)
        failures = []
        for name, _, _ in CELLS:
            if args.cell and name not in args.cell:
                continue
            result = subprocess.run(
                [
                    "unshare",
                    "--user",
                    "--map-root-user",
                    sys.executable,
                    __file__,
                    "--inside",
                    "--out",
                    args.out,
                    "--manifest",
                    args.manifest,
                    "--server",
                    args.server,
                    "--readers",
                    args.readers,
                    *(["--dispatch-delay"] if args.dispatch_delay else []),
                    *(["--gateway-discovery"] if args.gateway_discovery else []),
                    *(["--cadence-b"] if args.cadence_b else []),
                    *(["--refill-b", str(args.refill_b)] if args.refill_b else []),
                    "--pause-b-ms",
                    str(args.pause_b_ms),
                    "--seed",
                    str(args.seed),
                    "--cell",
                    name,
                ],
                check=False,
            )
            if result.returncode:
                failures.append((name, result.returncode))
        if failures:
            raise SystemExit(f"Failed cells retained: {failures}")
        if not args.cell:
            subprocess.run([sys.executable, HERE / "audit-mirror-s5.py", "--campaign", args.out], check=True)
        return
    if len(args.cell or []) != 1:
        parser.error("one isolated cell per namespace")
    name, transport, order = next(v for v in CELLS if v[0] == args.cell[0])
    directory = args.out / name
    if args.dispatch_delay or args.pause_b_ms:
        os.environ["OSAGE_MIRROR_ACTION_CLOCKS"] = "1"
    reader_args = ("delay",) if args.dispatch_delay else ()
    if args.gateway_discovery:
        reader_args = ("gateway", "cadence") if args.cadence_b else ("gateway",)
    elif args.cadence_b:
        reader_args = ("cadence",)
    elif args.refill_b:
        reader_args = ("refill18" if args.refill_b == 18 else "refill",)
    run_cell(args, directory, transport, order, reader_args, seed=args.seed)
    subprocess.run([sys.executable, HERE / "audit-mirror-s5.py", directory], check=True)
    if args.pause_b_ms:
        print(score_report(name, json.loads((directory / "audit.json").read_bytes())["shots"]))


def score_report(name, shots):
    """A successful pause audit can still contain an expired view."""
    failed = [s for s in shots if s["outcome"][0] != 1]
    result = f"{name} scored {len(shots)-len(failed)}/{len(shots)}"
    if failed:
        result += " — " + ", ".join(f"request {s['request']} {s['detail']}" for s in failed)
    return result


def pause_peer(directory, pid, reader, duration):
    """Stop only this cell's B process between transactions. Keep the shared clock moving."""
    guard = HERE / "visit/route/tag-stop-between-transactions.py"
    stop = runpy.run_path(str(guard))["stop_between_transactions"]
    player = directory / "A-player.jsonl"
    clock = directory / "score.clock"
    deadline = time.monotonic()+40
    first = None
    while reader.poll() is None and time.monotonic() < deadline:
        if first is None and player.exists():
            with player.open() as stream:
                line = stream.readline()
            if line.endswith("\n"):
                first = json.loads(line)["first"]
        if first is not None and int(clock.read_text()) >= first+40:
            break
        time.sleep(.003)
    else:
        raise TimeoutError("reader did not reach pause boundary")
    report = dict(pid=pid, target_tick=first+40, requested_ms=duration,
                  guard_sha256=wire["digest"](guard), before_us=time.time_ns()//1000)
    try:
        report["guard"] = stop(directory / "score.json", pid)
        started = time.monotonic_ns()
        report.update(stopped_us=time.time_ns()//1000, stopped_tick=int(clock.read_text()))
        time.sleep(duration/1000)
    finally:
        report["resume_us"] = time.time_ns()//1000
        os.kill(pid, signal.SIGCONT)
    report.update(resumed_us=time.time_ns()//1000, resumed_tick=int(clock.read_text()),
                  held_us=(time.monotonic_ns()-started)//1000)
    wire["write"](directory / "pause.json", report)


def run_cell(args, directory, transport, order, reader_args=(), seed=42):
    directory.mkdir()  # Keep every earlier pass or failure.
    clocks = ",osage_action_timing=trace,osage_tag_timing=trace,osage_input_cutoff=trace" if os.environ.get("OSAGE_MIRROR_ACTION_CLOCKS") == "1" else ""
    if getattr(args, "pause_b_ms", 0):
        clocks += ",osage_server::shared_tick=debug,osage_update_stages=trace"
    stream = (transport == "webtransport" and bool(getattr(args, "pause_b_ms", 0))
              and os.environ.get("OSAGE_MIRROR_ACTION_STREAM") == "1")
    if stream:
        clocks += ",osage_action_stream=trace"
    display_writes = stream and os.environ.get("OSAGE_MIRROR_DISPLAY_WRITES") == "1"
    sdk_receive = display_writes and os.environ.get("OSAGE_MIRROR_SDK_RECEIVE") == "1"
    datagram_receive = sdk_receive and os.environ.get("OSAGE_MIRROR_DATAGRAM_RECEIVE") == "1"
    walk_input = datagram_receive and os.environ.get("OSAGE_MIRROR_WALK_INPUT") == "1"
    if walk_input:
        clocks += ",osage_input_timing=trace"
    if datagram_receive:
        clocks += ",osage_datagram_queue=trace"
    if display_writes:
        clocks += ",osage_stream_write=trace"
        os.environ["OSAGE_TRACE_PUBLIC_COMPONENT"] = "paris.tag_display/1"
    os.environ.update(
        RUST_LOG="info,osage_mirror_queue=trace" + clocks,
        OSAGE_TRACE_MIRROR_SOURCE="paris.tag_display/1",
        NO_COLOR="1",
    )
    net["isolate_network"]()
    net["netem"]([("tcp", (net["WS"], wire["PEER_WS"]), 3), ("udp", (net["WT"], wire["PEER_WT"]), 4)], seed)
    provenance = wire["inputs"](args.manifest, directory, True)
    receipt = dict(
        transport=transport,
        order=order,
        manifest=provenance["manifest"],
        server=wire["digest"](args.server),
        readers=wire["digest"](args.readers),
        before=net["qdiscs"](),
        complete=False,
        reader_args=reader_args,
        hold_view=os.environ.get("OSAGE_MIRROR_HOLD_VIEW") == "1",
        view_lead=int(os.environ["OSAGE_MIRROR_VIEW_LEAD"]) if "OSAGE_MIRROR_VIEW_LEAD" in os.environ else None,
        netem_seed=seed,
        action_clocks=bool(clocks),
        action_cutoffs=bool(clocks),
        action_stream=stream,
        sdk_send=stream and os.environ.get("OSAGE_MIRROR_SDK_SEND") == "1",
        display_writes=display_writes,
        sdk_receive=sdk_receive,
        walk_input=walk_input,
        selector_timers=int(os.environ.get("OSAGE_MIRROR_WALK_SELECTOR", "0")),
        walk_extension=int(os.environ.get("OSAGE_MIRROR_WALK_EXTENSION", "0")),
        walk_repeat=walk_input and os.environ.get("OSAGE_MIRROR_WALK_REPEAT") == "1",
        walk_scan=walk_input and os.environ.get("OSAGE_MIRROR_WALK_SCAN") == "1",
        walk_ready=walk_input and os.environ.get("OSAGE_MIRROR_WALK_READY") == "1",
        walk_delay=int(os.environ.get("OSAGE_MIRROR_WALK_DELAY", "0")),
        defer_tail=os.environ.get("OSAGE_MIRROR_DEFER_TAIL") == "1",
        datagram_receive=datagram_receive,
        score_receive=sdk_receive and os.environ.get("OSAGE_MIRROR_SCORE_RECEIVE") == "1",
        walk_receive=sdk_receive and os.environ.get("OSAGE_MIRROR_WALK_RECEIVE") == "1",
        pause_b_ms=getattr(args, "pause_b_ms", 0),
    )
    releases = [] if receipt["pause_b_ms"] else None
    receipt["release_clock"] = releases is not None
    write = wire["write"]
    write(directory / "cell.json", receipt)
    try:
        with ExitStack() as resources:
            pids = wire["start_regions"](
                resources,
                directory,
                args.server,
                args.manifest,
                "http://127.0.0.1:8765",
                directory / "course.json",
                directory / "score.json",
                True,
                False,
                releases=releases,
            )
            with (directory / "sdk.log").open("w") as log:
                cmd = [args.readers, directory, transport, order, *reader_args]
                if receipt["pause_b_ms"]:
                    with subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT) as reader:
                        try:
                            pause_peer(directory, pids["B"], reader, args.pause_b_ms)
                            if reader.wait(timeout=60):
                                raise subprocess.CalledProcessError(reader.returncode, cmd)
                        finally:
                            if reader.poll() is None:
                                reader.kill()
                else:
                    subprocess.run(cmd, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=60)
        receipt["complete"] = True
    finally:
        if releases is not None:
            write(directory / "releases.json", releases)
        receipt["after"] = net["qdiscs"]()
        write(directory / "cell.json", receipt)


if __name__ == "__main__":
    main()
