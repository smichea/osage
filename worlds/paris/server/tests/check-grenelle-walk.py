#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare the client controller and authority on the mapped bridge/quay at the same host timestamp."""

import argparse
import bisect
from concurrent.futures import ThreadPoolExecutor
import contextlib
import hashlib
import itertools
import json
import math
import runpy
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]


def checked_bundle(manifest, street):
    digest = hashlib.sha256(manifest.read_bytes()).hexdigest()
    assert digest == manifest.stem
    entries = json.loads(manifest.read_bytes())["files"]
    street.mkdir(parents=True, exist_ok=True)
    for key, name in (
        ("walkHeader", "walk.json"),
        ("walkHeights", "walk.bin"),
        ("visual", "route.glb"),
        ("route", "route.json"),
    ):
        entry = entries[key]
        data = (manifest.parent.parent / entry["path"]).read_bytes()
        assert hashlib.sha256(data).hexdigest() == entry["sha256"]
        (street / name).write_bytes(data)
    return digest, json.loads((street / "route.json").read_bytes())


@contextlib.contextmanager
def child(argv, log, output=None):
    with log.open("w") as stderr, output.open("w") if output else contextlib.nullcontext(stderr) as stdout:
        proc = subprocess.Popen(argv, stdout=stdout, stderr=stderr)
        try:
            yield proc
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(4)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


def phase_errors(frames, stamp, states, phases, along):
    times = [f[stamp] for f in frames]
    stats = {}
    for name, after in (("up", "stop"), ("stop", "down"), ("down", "finish"), ("finish", None)):
        samples = []
        with_transition = []
        leads = []
        feet = []
        a, b = phases[name], phases[after] if after else times[-1]
        # Keep every paired sample for the phase gate and report settled values separately.
        for state in states:
            t = state["server"]
            if not a <= t < b:
                continue
            i = bisect.bisect_right(times, t) - 1
            if i < 0:
                continue
            gap = math.dist(frames[i]["feet"], state["feet"])
            with_transition.append(gap)
            leads.append(frames[i]["input"] - state["input"])
            if t >= a + 200000:
                feet.append(along(state["feet"]))
                samples.append(gap)
        assert len(samples) >= 8, (name, len(samples))
        phase_frames = times[bisect.bisect_left(times, a) : bisect.bisect_left(times, b)]
        intervals = [(after - before) / 1000 for before, after in itertools.pairwise(phase_frames)]
        stats[name] = {
            "sample_hz": (len(phase_frames) - 1) * 1e6 / (phase_frames[-1] - phase_frames[0]) if intervals else None,
            "sample_interval_p95_ms": sorted(intervals)[math.ceil(0.95 * len(intervals)) - 1] if intervals else None,
            "input_lead_p95": sorted(leads)[math.ceil(0.95 * len(leads)) - 1],
            "count": len(samples),
            "all_count": len(with_transition),
            "p95_m": sorted(samples)[math.ceil(0.95 * len(samples)) - 1],
            "max_m": max(samples),
            "with_transition_max_m": max(with_transition),
            "start_m": feet[0],
            "end_m": feet[-1],
            "with_transition_p95_m": sorted(with_transition)[math.ceil(0.95 * len(with_transition)) - 1],
        }
    return stats


def measure_recovery(frames, positions, states, phases, cut):
    """Audit the bounded sequence history and pair the presented/controller poses with authority."""
    start, end = cut["start_us"], cut["end_us"]
    ticks = [p["controller"] for p in positions]
    painted = [f["frame"] for f in frames]
    initial = positions[bisect.bisect_right(ticks, start) - 1]["input"]
    cutoff = positions[bisect.bisect_left(ticks, phases["finish"] + 200_000)]["input"]
    sent = set()
    predicted = {}
    for p in positions:
        sent.update(range(p["packet_first"], p["packet_last"] + 1))
        predicted[p["input"]] = p["feet"]
    # The authority advances its cumulative acknowledgement only across a contiguous prefix.
    confirmed = min(positions[-1]["acked"], max(s["input"] for s in states))
    missing = [i for i in range(initial + 1, cutoff + 1) if i not in sent or i > confirmed]
    def pending(p):
        return p["input"] - p["acked"]

    during = [p for p in positions if start <= p["controller"] < phases["stop"]]
    saturated = next((p for p in during if pending(p) == 48), None)
    sequence = saturated["input"] if saturated else None
    resumed = next((p for p in during if sequence is not None and p["input"] > sequence), None)
    previous = next(s for s in reversed(states) if s["server"] <= start)
    recovered = None
    if resumed:
        for state in states:
            t = state["server"]
            if resumed["controller"] <= t < phases["stop"]:
                latest = positions[bisect.bisect_right(ticks, t) - 1]
                if pending(latest) <= 12 and math.dist(previous["feet"], state["feet"]) >= 2:
                    recovered = t
                    break

    # Bound the longest continuous hold against its initial camera pose, while the key is still down.
    held_since = None
    freeze_us = freeze_frames = 0
    for i, frame in enumerate(frames):
        if not start <= frame["frame"] < phases["stop"] or frame["forward"] != 1 or not frame["eyes"]:
            held_since = None
            continue
        if held_since is None or math.dist(frames[held_since]["eyes"], frame["eyes"]) > 0.0001:
            held_since = i
        duration = frame["frame"] - frames[held_since]["frame"]
        if duration > freeze_us:
            freeze_us, freeze_frames = duration, i - held_since + 1

    post = {}
    if recovered:
        sample_end = min(recovered + 2_000_000, phases["stop"])
        samples = [s for s in states if recovered <= s["server"] < sample_end]
        # The Paris camera is 1.65 m above the capsule (walk::EYES) plus any visual correction.
        for label, field, rows, times in (
            ("presented_feet", "feet", frames, painted),
            ("camera", "eyes", frames, painted),
            ("controller", "feet", positions, ticks),
        ):
            distances = []
            for s in samples:
                pose = rows[bisect.bisect_right(times, s["server"]) - 1][field]
                expected = list(s["feet"])
                if field == "eyes":
                    expected[1] += 1.65
                distances.append(math.dist(pose, expected))
            post[label] = {
                "samples": len(distances),
                "p95_m": sorted(distances)[math.ceil(0.95 * len(distances)) - 1],
                "max_m": max(distances),
            }
        post["window_us"] = sample_end - recovered

    matched = [
        math.dist(predicted[s["input"]], s["feet"])
        for s in states if initial < s["input"] <= cutoff and s["input"] in predicted
    ]
    prefix_drained = bool(resumed and resumed["acked"] >= sequence)
    largest_pending = max(map(pending, during))
    gate = (
        cut["packets_dropped"] > 0
        and prefix_drained
        and largest_pending == 48
        and not missing
        and cutoff > initial
        and freeze_us > 0
        and bool(matched)
        and max(matched) < 0.001
        and recovered is not None
        and post["window_us"] == 2_000_000
        and post["controller"]["samples"] >= 15
    )
    return {
        **cut,
        "recovery_gate": gate,
        "saturated_input": sequence,
        "max_pending": largest_pending,
        "resumed_only_after_prefix_ack": prefix_drained,
        "resumed_ms": (resumed["controller"] - start) / 1000 if resumed else None,
        "visible_hold_ms": freeze_us / 1000,
        "visible_hold_frames": freeze_frames,
        "recovered_ms": (recovered - start) / 1000 if recovered else None,
        "recovered_after_restore_ms": (recovered - end) / 1000 if recovered else None,
        "post": post,
        "final_gap_m": math.dist(positions[-1]["feet"], states[-1]["feet"]),
        "audit_first": initial + 1,
        "audit_last": cutoff,
        "confirmed": confirmed,
        "missing_numbered_inputs": missing,
        "matched_samples": len(matched),
        "matched_max_m": max(matched, default=None),
    }


def sample(args):
    s5 = runpy.run_path(str(ROOT / "worlds/ville-paris/visit/route/check-s5.py"))
    s5["isolate_network"]()
    s5["netem"]()
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    street = out / "street"
    digest, route = checked_bundle(args.manifest.resolve(), street)
    x, z = route["route"][0]["xz"]
    handoff = route["handoff_m"]
    end = next(p["xz"] for p in route["route"] if p["distance_m"] == handoff)
    dx, dz = end[0] - x, end[1] - z
    dx, dz = dx / math.hypot(dx, dz), dz / math.hypot(dx, dz)
    heading = math.degrees(math.atan2(-dx, -dz))

    def along(feet):
        return (feet[0] - x) * dx + (feet[2] - z) * dz

    server = [
        args.server,
        "--visit-manifest",
        args.manifest,
        "--content-url",
        "http://127.0.0.1:8765/",
        "--listen",
        "127.0.0.1:7878",
        "--webtransport",
        "off" if args.transport == "ws" else "127.0.0.1:7879",
    ]
    if args.fixed_walk:
        server.append("--visit-fixed-walk")
    trace = out / "trace.jsonl"
    input_file = out / "input"
    input_file.write_text("stop")
    native = args.mode == "window"
    client = (
        [
            args.client,
            "--tier",
            "T1",
            "--whole",
            "--plain",
            "--cube-probes",
            "0",
            "--street",
            street,
            "--heading",
            str(heading),
            "--walk-trace",
            trace,
        ]
        if native
        else [args.client, street, str(heading), input_file]
    )
    if native and args.render_hz:
        client += ["--walk-render-hz", str(args.render_hz)]
    with child(server, out / "server.log") as gateway:
        for i in range(150):
            if "127.0.0.1:7878" in (out / "server.log").read_text():
                break
            if gateway.poll() is not None:
                raise RuntimeError("gateway exited")
            time.sleep(0.02)
        with child(client, out / "client.log", None if native else trace) as proc:

            def key(name, action):
                return subprocess.check_output([args.key, str(proc.pid), name, action], text=True).strip()

            def command(value):
                if native:
                    if value == "run":
                        key("Shift_L", "press")
                        key("Up", "press")
                    elif value == "up":
                        key("Shift_L", "release")
                    elif value == "down":
                        key("Down", "press")
                    else:
                        key("Up", "release")
                        key("Down", "release")
                else:
                    tmp = input_file.with_suffix(".tmp")
                    tmp.write_text(value)
                    tmp.replace(input_file)

            cut = None
            phases = {}
            phase = "load"
            window = None
            frames = []
            states = []
            positions = []
            transport = None
            scene = None
            cursor = 0
            deadline = time.monotonic() + 145
            while time.monotonic() < deadline:
                if proc.poll() is not None:
                    raise RuntimeError(f"client exited {proc.returncode}")
                if native and window is None:
                    result = subprocess.run(
                        [args.key, str(proc.pid), "prepare", "0"], capture_output=True, text=True, check=False
                    )
                    if result.returncode == 0:
                        window = result.stdout.strip()
                if trace.is_file():
                    with trace.open() as lines:
                        lines.seek(cursor)
                        for line in lines:
                            if not line.endswith("\n"):
                                break
                            cursor += len(line.encode())
                            row = json.loads(line)
                            if "frame" in row:
                                frames.append(row)
                            if "controller" in row:
                                positions.append(row)
                            if "server" in row:
                                states.append(row)
                            if "manifest" in row:
                                scene = bytes(row["manifest"]).hex()
                            if "transport" in row:
                                transport = row["transport"]
                if frames:
                    frame = frames[-1]
                    s = along(frame["feet"])
                    now = time.time_ns() // 1000
                    new_phase = None
                    warm = (
                        not native
                        or window
                        and frame["placed"]
                        and len(frames) >= 12
                        and frame["frame"] - frames[-12]["frame"] < 1_500_000
                    )
                    if phase == "load" and states and scene and warm:
                        assert (
                            scene == digest and transport == {"ws": "WebSocket", "wt": "WebTransport"}[args.transport]
                        )
                        new_phase = "run"
                    elif phase == "run" and s >= handoff - 6:
                        new_phase = "up"
                    elif phase == "up" and args.blackout and cut is None and now - phases["up"] >= 750_000:
                        def capture_hold():
                            captures = []
                            for delay_ms in (1300, 1750):
                                remaining = (now + delay_ms * 1000 - time.time_ns() // 1000) / 1e6
                                time.sleep(max(0, remaining))
                                before = time.time_ns() // 1000
                                subprocess.run(
                                    ["import", "-window", window, str(out / f"hold-{delay_ms}.png")],
                                    check=True, timeout=5,
                                )
                                captures.append([before, time.time_ns() // 1000])
                            return captures

                        with ThreadPoolExecutor(max_workers=1) as pool:
                            images = pool.submit(capture_hold) if args.screenshot else None
                            cut = {"start_us": now, **s5["blackout"](), "end_us": time.time_ns() // 1000}
                            if images:
                                cut["capture_intervals_us"] = images.result()
                        (out / "cut.json").write_text(json.dumps(cut))
                        continue
                    elif phase == "up" and s >= handoff + 1.1:
                        new_phase = "stop"
                    elif phase == "stop" and now - phases["stop"] >= 1_500_000:
                        new_phase = "down"
                    elif phase == "down" and s <= handoff - 2.5:
                        new_phase = "finish"
                    elif phase == "finish" and now - phases["finish"] >= 1_000_000:
                        break
                    if new_phase:
                        phase = new_phase
                        phases[phase] = now
                        command("stop" if phase == "finish" else phase)
                        (out / "phases.json").write_text(json.dumps(phases))
                time.sleep(0.015)
            else:
                raise RuntimeError(
                    f"timed out in {phase}, last frame {frames[-1:]}, {len(states)} authority samples, {scene}, {transport}"
                )
            if native and window and args.screenshot:
                subprocess.run(["import", "-window", window, str(out / "native.png")], check=True, timeout=15)
    stats = phase_errors(frames, "frame", states, phases, along)
    fixed_stats = phase_errors(positions, "controller", states, phases, along) if positions else None
    assert stats["up"]["end_m"] >= handoff and stats["down"]["end_m"] <= handoff
    stopped = abs(stats["stop"]["start_m"] - stats["stop"]["end_m"]) < 0.001
    result = {
        "mode": args.mode,
        "transport": transport,
        "manifest": digest,
        "handoff_m": handoff,
        "files": json.loads(args.manifest.read_bytes())["files"],
        "phases": stats,
        "controller_phases": fixed_stats,
        "settled_stop": stopped,
        "render_limit_hz": args.render_hz,
        "qdisc": s5["qdiscs"](),
        "max_lateral_m": max(abs((f["feet"][0] - x) * dz - (f["feet"][2] - z) * dx) for f in frames),
        "route_gate": max(
            max(v["p95_m"], v["with_transition_p95_m"]) for group in (stats, fixed_stats or {}) for v in group.values()
        )
        < 0.1,
    }
    if cut:
        result["route_gate"] = None
        result["fixed_walk"] = args.fixed_walk
        result["recovery"] = measure_recovery(frames, positions, states, phases, cut)
    (out / "result.json").write_text(json.dumps(result, indent=2))
    print(json.dumps({k: result[k] for k in ("mode", "transport", "phases", "route_gate")}), flush=True)
    if not stopped:
        raise RuntimeError("authoritative feet continued moving 200 ms after the stop command")
    if cut:
        if not result["recovery"]["recovery_gate"]:
            raise RuntimeError("native blackout recovery failed, see result.json")
    elif not result["route_gate"]:
        raise RuntimeError("mapped walk exceeds 10 cm p95")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for flag in ("manifest", "out", "server", "client"):
        parser.add_argument("--" + flag, type=Path, required=True)
    parser.add_argument("--mode", choices=["headless", "window"], required=True)
    parser.add_argument(
        "--key", type=Path, help="window mode needs walk-key compiled with -lX11 -lXtst on a private display"
    )
    parser.add_argument("--blackout", action="store_true", help="cut S5 traffic for two seconds while Up is held")
    parser.add_argument("--fixed-walk", action="store_true", help="use the fixed authoritative walk scheduler")
    parser.add_argument("--screenshot", action="store_true")
    parser.add_argument("--render-hz", type=int, help="limit the native render loop to this frame rate")
    parser.add_argument("--transport", choices=["ws", "wt"], required=True)
    parser.add_argument("--inside", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.mode == "window" and not args.key:
        parser.error("window mode requires --key")
    if args.blackout and args.mode != "window":
        parser.error("--blackout requires the native window camera and controller traces")
    if args.inside:
        sample(args)
    else:
        subprocess.run(
            ["unshare", "--user", "--map-root-user", sys.executable, __file__, *sys.argv[1:], "--inside"], check=True
        )
