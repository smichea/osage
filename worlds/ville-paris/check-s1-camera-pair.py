#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare two simultaneously rendered, independently culled Grenelle cameras with matched single-camera runs."""

import argparse
import hashlib
import math
from pathlib import Path

from paging_checks import require
from s1_camera_checks import (
    BASE_REPLAY,
    MANIFEST,
    PAGE_INDEX,
    changed,
    digest,
    image,
    read,
    run,
    save,
    verify_sources,
)

TICK = 90


def make_replay(source, out):
    replay = read(source)
    routes = {r["id"]: r for r in replay["routes"]}
    rail = routes["rail"]
    # Both geographic targets come from the mapped descent. The original rail capsule
    # falls in every control; only the visual perspective changes.
    poses = {
        "bridge": ([4, 18, 30], rail["camera"][0]["aim"]),
        "roof": ([215, 41, 143], routes["roof"]["camera"][0]["aim"]),
    }
    replay["routes"] = [
        {**rail, "id": name, "camera": [{"tick": t, "eye": eye, "aim": aim} for t in (0, rail["ticks"])]}
        for name, (eye, aim) in poses.items()
    ]
    split_keys = [
        {"tick": t, "eye": poses[name][0], "aim": poses[name][1]}
        for t, name in ((0, "bridge"), (15, "bridge"), (45, "roof"), (rail["ticks"], "roof"))
    ]
    replay["routes"].append({**rail, "id": "depart", "camera": split_keys})
    save(out, replay)
    return poses, replay["viewport"]


def verify_pose(frame, pose, size):
    eye, aim = pose
    forward = [b - a for a, b in zip(eye, aim)]
    forward = [c / math.hypot(*forward) for c in forward]
    actual = frame["extracted_pose"]
    require(
        math.dist(actual["eye"], eye) < 1e-4
        and math.dist(actual["forward"], forward) < 1e-4
        and actual["viewport"] == [0, 0, *size],
        "extracted render camera or target size differs",
    )
    require(
        frame["render_world_camera_meshes"] == frame["group_visibility"]["camera_candidates"] > 0,
        "render world lacks the culled camera meshes",
    )


def split_pose(tick, poses):
    t = min(1, max(0, (tick - 15) / 30))
    return [
        [(1 - t) * a + t * b for a, b in zip(before, after)]
        for before, after in zip(poses["bridge"], poses["roof"])
    ]


def ready_pages(receipt):
    events = receipt["visual_events"]
    ready = [tuple(e["tile"]) for e in events if e["state"] == "ready"]
    require(
        len(ready) == len(set(ready)) == receipt["visual"]["reads"] == receipt["published"]["fine_tiles"]
        and receipt["visual"]["evictions"] == 0,
        "expected one retained read per visual tile",
    )
    return set(ready)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    for key in ("binary", "manifest", "replay", "pages", "out"):
        cli.add_argument("--" + key, type=Path, required=True)
    args = cli.parse_args()
    scene, sha = verify_sources(args)
    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    replay = out / "pair-replay.json"
    poses, size = make_replay(args.replay, replay)
    reads = {}
    pictures = {}
    renderers = set()
    runs = {}
    snapshots = {}
    for name, route, second in (
        ("bridge", "bridge", None),
        ("roof", "roof", None),
        ("pair", "bridge", "roof"),
        ("duplicate", "bridge", "bridge"),
        ("depart", "bridge", "depart"),
    ):
        reader = out / f"{name}-reader.json"
        gpu = out / f"{name}-gpu.json"
        primary_png = out / f"{name}.png"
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
            str(TICK),
            "--visual-radius",
            "90",
            "--delay-ms",
            "200",
            "--mbps-per-kind",
            "20",
            "--gpu-trace",
            gpu,
            "--gpu-stride",
            "15",
            "--out",
            reader,
            "--shot",
            primary_png,
        ]
        if second:
            cmd.extend(["--second-camera", second, "--second-shot", out / f"{name}-second.png"])
        run(cmd, out / f"{name}.log")
        receipt, trace = read(reader), read(gpu)
        require(
            receipt["source_sha256"] == trace["source_sha256"] == sha
            and trace["replay_sha256"] == receipt["replay_sha256"] == digest(replay),
            "input identities differ",
        )
        require(
            trace["viewport"] == size
            and trace["route"] == route
            and trace.get("second_camera_route") == second,
            "wrong view in render receipt",
        )
        frames = trace["frames"]
        require([f["tick"] for f in frames] == list(range(0, TICK + 1, 15)), "missing sampled ticks")
        renderers.add(tuple(trace[k] for k in ("adapter", "driver", "backend")))
        for f in frames:
            if second:
                require(f["distinct_colour_targets"], "two cameras have the same output image")
                verify_pose(f, poses[route], size)
                verify_pose(
                    f["second_view"],
                    split_pose(f["tick"], poses) if second == "depart" else poses[second],
                    size,
                )
            else:
                require("second_view" not in f, "unexpected second view")
            require(math.dist(f["camera_eye"], poses[route][0]) < 1e-4, "wrong primary camera")
        reads[name] = ready_pages(receipt)
        pictures[name] = image(primary_png, size)
        if second:
            pictures[name + "-second"] = image(out / f"{name}-second.png", size)
        snapshots[name] = (receipt["physics_events"], receipt["final_foot_m"], receipt["physics"])
        runs[name] = {
            "ready_tiles": [list(t) for t in sorted(reads[name])],
            "visual_bytes": receipt["visual"]["read_bytes"],
            "fine_triangles": receipt["published"]["fine_triangles"],
            "meshes": [f["render_world_camera_meshes"] for f in frames],
            "second_meshes": [f["second_view"]["render_world_camera_meshes"] for f in frames]
            if second
            else [],
            "resident_fine_pages": [f["fine_cells"] for f in frames],
            "ticks": [f["tick"] for f in frames],
            "extracted_poses": [[f["extracted_pose"], f["second_view"]["extracted_pose"]] for f in frames]
            if second
            else [],
        }
    require(
        len(renderers) == 1 and all(v == snapshots["bridge"] for v in snapshots.values()),
        "driver or body changed",
    )
    bridge, roof, pair = reads["bridge"], reads["roof"], reads["pair"]
    require(
        bridge - roof
        and roof - bridge
        and bridge & roof
        and pair == bridge | roof
        and reads["duplicate"] == bridge
        and pair <= reads["depart"],
        "pair must publish the exact nontrivial union without duplicating reads",
    )
    require(
        runs["duplicate"]["visual_bytes"] == runs["bridge"]["visual_bytes"],
        "duplicated camera read extra bytes",
    )
    index = read(args.pages / "index.json")
    lengths = {(t["x"], t["z"]): t["visual"]["bytes"] for t in index["tiles"]}
    saved = sum(lengths[t] for t in bridge & roof)
    require(
        runs["pair"]["visual_bytes"] == runs["bridge"]["visual_bytes"] + runs["roof"]["visual_bytes"] - saved,
        "pair read unexpected visual bytes",
    )
    source_deltas = {}
    for name in poses:
        png = out / f"source-{name}.png"
        run(
            [
                args.binary,
                "--scene",
                scene,
                "--replay",
                replay,
                "--physics",
                "rapier",
                "--actor",
                "capsule",
                "--route",
                name,
                "--tick",
                str(TICK),
                "--shot",
                png,
            ],
            out / f"source-{name}.log",
        )
        source = image(png, size)
        pictures["source-" + name] = source
        dual = pictures["pair" if name == "bridge" else "pair-second"]
        source_deltas[name] = {
            "single_vs_source_gt12": changed(pictures[name], source),
            "pair_vs_source_gt12": changed(dual, source),
            "pair_vs_single_gt12": changed(dual, pictures[name]),
        }
        require(
            max(source_deltas[name].values()) < 0.025 * math.prod(size)
            and len({source[i : i + 3] for i in range(0, len(source), 93)}) > 32,
            "camera looks unlike its source view",
        )
    between = changed(pictures["pair"], pictures["pair-second"])
    repeated = changed(pictures["duplicate"], pictures["duplicate-second"])
    require(
        between > 0.1 * math.prod(size) and repeated < 0.001 * math.prod(size),
        "two target images do not match their camera poses",
    )
    split_pixels = [
        changed(pictures["pair"], pictures["depart"]),
        changed(pictures["pair-second"], pictures["depart-second"]),
    ]
    require(max(split_pixels) < 0.025 * math.prod(size), "moving pair did not reach both final views")
    result = {
        "format": "ville-paris/mapped-camera-pair/1",
        "tick": TICK,
        "clock_hz": 60,
        "renderer": list(renderers.pop()),
        "binary_sha256": digest(args.binary),
        "manifest_sha256": MANIFEST,
        "source_sha256": sha,
        "index_sha256": PAGE_INDEX,
        "base_replay_sha256": BASE_REPLAY,
        "replay_sha256": digest(replay),
        "viewport_per_camera": size,
        "poses": poses,
        "runs": runs,
        "common_tiles": [list(t) for t in sorted(bridge & roof)],
        "visual_payload_bytes_saved": saved,
        "same_physics": True,
        "between_views_gt12": between,
        "moving_vs_stationary_pair_gt12": split_pixels,
        "duplicate_views_gt12": repeated,
        "pixels_over_12": source_deltas,
        "rgb_sha256": {k: hashlib.sha256(v).hexdigest() for k, v in pictures.items()},
    }
    save(out / "summary.json", result)
    print(
        f"tick {TICK}: {len(bridge)} + {len(roof)} cells, {len(pair)} distinct, {saved} shared bytes; pixels {source_deltas}"
    )


if __name__ == "__main__":
    main()
