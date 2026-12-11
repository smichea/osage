#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Time consecutive completed GPU frames on the mapped bridge, roof and separating camera pair."""

import argparse
import math
import runpy
import statistics
from pathlib import Path

from paging_checks import require
from s1_camera_checks import digest, read, run, save, verify_sources

PAIR = runpy.run_path(str(Path(__file__).with_name("check-s1-camera-pair.py")))
WARM = 90
LAST = 269
NAMES = ("bridge", "pair", "roof")
SECOND_ROUTE = {"pair": "depart", "duplicate": "bridge"}


def times(values):
    ordered = sorted(values)
    return {
        "samples": len(ordered),
        **{
            key: round(ordered[math.ceil(q * len(ordered)) - 1] / 1e6, 3)
            for key, q in (
                ("p50_ms", 0.5),
                ("p95_ms", 0.95),
                ("p99_ms", 0.99),
                ("max_ms", 1.0),
            )
        },
        "over_16_67_ms": sum(ns > 1e9 / 60 for ns in ordered),
        "over_33_33_ms": sum(ns > 1e9 / 30 for ns in ordered),
    }


def trial(args, label, mode, replay, poses, size, source_sha, replay_sha, shots=False):
    prefix = args.out / f"{label}-{mode}"
    trace, reader = prefix.with_suffix(".gpu.json"), prefix.with_suffix(".reader.json")
    second = SECOND_ROUTE.get(mode)
    route = "bridge" if second else mode
    cmd = [
        args.binary,
        "--paging",
        "--pages",
        args.pages,
        "--replay",
        replay,
        "--route",
        route,
        "--tick",
        str(LAST),
        "--visual-radius",
        "90",
        "--delay-ms",
        "200",
        "--mbps-per-kind",
        "20",
        "--gpu-trace",
        trace,
        "--gpu-stride",
        "1",
        "--out",
        reader,
    ]
    if second:
        cmd.extend(["--second-camera", second])
    if shots:
        cmd.extend(["--shot", prefix.with_suffix(".png")])
        if second:
            cmd.extend(["--second-shot", prefix.with_suffix(".second.png")])
    run(cmd, prefix.with_suffix(".log"))
    return verify_trial(trace, reader, mode, poses, size, source_sha, replay_sha)


def verify_trial(trace, reader, mode, poses, size, source_sha, replay_sha):
    second = SECOND_ROUTE.get(mode)
    route = "bridge" if second else mode
    gpu, world = read(trace), read(reader)
    frames = gpu["frames"]
    require(
        [f["tick"] for f in frames] == list(range(LAST + 1)),
        "missing consecutive GPU frames",
    )
    require(
        gpu["source_sha256"] == world["source_sha256"] == source_sha
        and gpu["replay_sha256"] == world["replay_sha256"] == replay_sha,
        "input mismatch",
    )
    require(
        gpu["viewport"] == size
        and gpu["route"] == route
        and gpu["frame_stride_ticks"] == 1
        and gpu.get("second_camera_route") == second,
        "wrong render setup",
    )
    for f in frames:
        tick, interval, gpu_ns = (
            f["tick"],
            f["gpu_completion_interval_ns"],
            f["wall_to_finished_gpu_frame_ns"],
        )
        require(
            gpu_ns > 0 and (interval is None if tick == 0 else interval >= gpu_ns),
            "bad frame interval",
        )
        require(
            f["render_world_camera_meshes"]
            == f["group_visibility"]["camera_candidates"]
            > 0
            and math.dist(f["camera_eye"], poses[route][0]) < 1e-4
            and math.dist(f["camera_aim"], poses[route][1]) < 1e-4,
            "missing primary view",
        )
        if second:
            require(
                f["distinct_colour_targets"], "paired views share their colour target"
            )
            PAIR["verify_pose"](f, poses["bridge"], size)
            target_pose = (
                PAIR["split_pose"](tick, poses) if second == "depart" else poses[second]
            )
            PAIR["verify_pose"](f["second_view"], target_pose, size)
    steady = frames[WARM:]
    expected = 10 if mode == "pair" else 6
    require(
        all(f["fine_cells"] == expected for f in steady),
        "measured before fine geometry settled",
    )
    require(
        world["visual"]["reads"] == expected, "wrong number of completed page reads"
    )
    return {
        "trace_sha256": digest(trace),
        "reader_sha256": digest(reader),
        "scene_reads": expected,
        "renderer": [gpu[k] for k in ("adapter", "backend", "driver")],
        "first_render_ms": round(frames[0]["wall_to_finished_gpu_frame_ns"] / 1e6, 3),
        "early_interval": times(
            [f["gpu_completion_interval_ns"] for f in frames[1:WARM]]
        ),
        "steady_interval": times([f["gpu_completion_interval_ns"] for f in steady]),
        "steady_render_to_fence": times(
            [f["wall_to_finished_gpu_frame_ns"] for f in steady]
        ),
        "final_foot": world["final_foot_m"],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("binary", "manifest", "pages", "replay", "out"):
        parser.add_argument("--" + name, type=Path, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=False)
    _, source_sha = verify_sources(args)
    replay = args.out / "pair-replay.json"
    poses, size = PAIR["make_replay"](args.replay, replay)
    replay_sha = digest(replay)
    # One warm-up per mode. Rotate the starting mode and alternate bridge/pair order.
    orders = [
        NAMES,
        ("bridge", "pair", "roof"),
        ("roof", "pair", "bridge"),
        ("roof", "bridge", "pair"),
        ("pair", "roof", "bridge"),
        ("bridge", "roof", "pair"),
    ]
    results = []
    for i, order in enumerate(orders):
        rows = {
            mode: trial(args, i, mode, replay, poses, size, source_sha, replay_sha)
            for mode in order
        }
        results.append(rows)
    runs = [row for group in results for row in group.values()]
    require(
        all(
            r["renderer"] == runs[0]["renderer"]
            and r["final_foot"] == runs[0]["final_foot"]
            for r in runs
        ),
        "renderer or physics result changed across trials",
    )
    summary = {}
    for mode in NAMES:
        stats = [group[mode]["steady_interval"] for group in results[1:]]
        summary[mode] = {
            k: statistics.median(row[k] for row in stats)
            for k in ("p50_ms", "p95_ms", "p99_ms")
        }
        summary[mode].update(
            worst_ms=max(row["max_ms"] for row in stats),
            late_60hz=sum(row["over_16_67_ms"] for row in stats),
            samples=sum(row["samples"] for row in stats),
        )
    save(
        args.out / "summary.json",
        {
            "binary_sha256": digest(args.binary),
            "page_index_sha256": digest(args.pages / "index.json"),
            "source_sha256": source_sha,
            "replay_sha256": replay_sha,
            "viewport": size,
            "warmup_ticks": WARM,
            "final_tick": LAST,
            "excluded_round": 0,
            "summary": summary,
            "rounds": results,
        },
    )
    print(summary)


if __name__ == "__main__":
    main()
