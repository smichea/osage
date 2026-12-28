#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Measure mapped GPU completions with only the colour-target size changed."""

import argparse
import hashlib
import os
import resource
import runpy
import statistics
import struct
import threading
import time
from pathlib import Path

from paging_checks import require
from s1_camera_checks import changed, digest, image, read, run, save, verify_sources
from s1_i915_busy import busy_percentages, sample_children

PACING = runpy.run_path(str(Path(__file__).with_name("check-s1-camera-pacing.py")))
PAIR = PACING["PAIR"]
SIZES = ((1280, 720), (960, 540), (640, 360))
ROUTES = ("bridge", "roof", "pair")
FROZEN_BINARY = "c23e73f335db06d3f32d801647adba19190a0219f14f8074ea40015883da3255"
NATIVE_REPLAY = "0a08234fdb7c954525fecc965a117e580cc14bf272eab7e83df3ac31f823290e"


def cpu_sample():
    cpu = [int(n) for n in Path("/proc/stat").read_text().splitlines()[0].split()[1:9]]
    child = resource.getrusage(resource.RUSAGE_CHILDREN)
    return time.monotonic(), sum(cpu), cpu[3] + cpu[4], child.ru_utime + child.ru_stime


def trial_cpu(start, end):
    seconds = end[0] - start[0]
    return {
        "wall_s": round(seconds, 4),
        "host_busy_pct": round(
            100 * (1 - (end[2] - start[2]) / (end[1] - start[1])), 3
        ),
        "renderer_logical_cpus": round((end[3] - start[3]) / seconds, 3),
    }


def run_series(args):
    scene, source_sha = verify_sources(args)
    require(digest(args.binary) == FROZEN_BINARY, "unexpected optimized binary")
    reference = args.out / "1280.json"
    poses, native = PAIR["make_replay"](args.replay, reference)
    require(
        tuple(native) == SIZES[0] and digest(reference) == NATIVE_REPLAY,
        "native replay changed",
    )
    replays = {}
    for width, height in SIZES:
        p = args.out / f"{width}.json"
        if p != reference:
            save(p, {**read(reference), "viewport": [width, height]})
        replays[width] = (p, digest(p))
    model = next(
        s.split(":", 1)[1].strip()
        for s in Path("/proc/cpuinfo").read_text().splitlines()
        if s.startswith("model name")
    )
    governor = Path("/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor")
    save(
        args.out / "host.json",
        {
            "cpu": model,
            "logical_cpus": sorted(os.sched_getaffinity(0)),
            "nice": os.getpriority(os.PRIO_PROCESS, 0),
            "governor": governor.read_text().strip() if governor.is_file() else None,
        },
    )
    # Each nine-run block crosses every route and resolution once. Rotate the
    # block and alternate direction so the paired native case changes position.
    cells = [(SIZES[(i // 3 + i % 3) % 3], ROUTES[i % 3]) for i in range(9)]
    for rnd in range(6):
        order = cells[rnd:] + cells[:rnd]
        if rnd % 2:
            order = list(reversed(order))
        for (width, height), mode in order:
            replay, replay_sha = replays[width]
            measure(
                args,
                str(rnd),
                width,
                height,
                mode,
                replay,
                replay_sha,
                source_sha,
                poses,
                shots=rnd == 0,
            )
    for width, _ in SIZES:
        for mode in ("bridge", "roof"):
            prefix = args.out / f"source-{width}-{mode}"
            run(
                [
                    args.binary,
                    "--scene",
                    scene,
                    "--replay",
                    replays[width][0],
                    "--physics",
                    "rapier",
                    "--actor",
                    "capsule",
                    "--route",
                    mode,
                    "--tick",
                    str(PACING["LAST"]),
                    "--shot",
                    prefix.with_suffix(".png"),
                ],
                prefix.with_suffix(".log"),
            )


def measure(
    args, label, width, height, mode, replay, replay_sha, source_sha, poses, shots=False
):
    start = cpu_sample()
    row = PACING["trial"](
        args,
        f"{label}-{width}",
        mode,
        replay,
        poses,
        [width, height],
        source_sha,
        replay_sha,
        shots,
    )
    row["cpu"] = trial_cpu(start, cpu_sample())
    save(args.out / f"{label}-{width}-{mode}.stats.json", row)
    print(label, width, mode, row["steady_interval"]["p95_ms"], flush=True)


def coincident(args):
    _, source = verify_sources(args)
    poses = {
        r["id"]: (r["camera"][0]["eye"], r["camera"][0]["aim"])
        for r in read(args.out / "1280.json")["routes"]
    }
    require(digest(args.binary) == FROZEN_BINARY, "unexpected optimized binary")
    cells = [
        (SIZES[0], "bridge"),
        (SIZES[-1], "duplicate"),
        (SIZES[-1], "bridge"),
        (SIZES[0], "duplicate"),
    ]
    for rnd in range(4):
        for (width, height), mode in cells:
            replay = args.out / f"{width}.json"
            measure(
                args,
                f"control-{rnd}",
                width,
                height,
                mode,
                replay,
                digest(replay),
                source,
                poses,
                shots=rnd == 0,
            )
        cells = cells[1:] + cells[:1]


def visible_work(frame):
    def view_shape(view):
        visibility = view["group_visibility"]
        return (
            view["camera_eye"],
            view["camera_aim"],
            view["render_world_camera_meshes"],
            visibility["camera_candidates"],
            visibility["frustum_candidates"],
            visibility["rejected_camera_primitives"],
        )

    return (
        frame["fine_cells"],
        frame["draw_owners"],
        frame["geometry_assets"],
        view_shape(frame),
        view_shape(frame["second_view"]) if "second_view" in frame else None,
    )


def validate_images(folder, width, height):
    names = {
        "bridge": f"0-{width}-bridge",
        "roof": f"0-{width}-roof",
        "first": f"0-{width}-pair",
        "second": f"0-{width}-pair.second",
        "bridge_source": f"source-{width}-bridge",
        "roof_source": f"source-{width}-roof",
    }
    pixels = {}
    for name, stem in names.items():
        path = folder / (stem + ".png")
        with path.open("rb") as stream:
            header = stream.read(24)
        require(
            header[:8] == b"\x89PNG\r\n\x1a\n"
            and struct.unpack(">II", header[16:24]) == (width, height),
            "wrong PNG size",
        )
        pixels[name] = image(path, [width, height])
    count = width * height
    diffs = {}
    for target, single in (("first", "bridge"), ("second", "roof")):
        source = pixels[single + "_source"]
        require(
            len({source[i : i + 3] for i in range(0, len(source), 93)}) > 32,
            "empty source image",
        )
        for a, b in (
            (single, single + "_source"),
            (target, single + "_source"),
            (target, single),
        ):
            delta = changed(pixels[a], pixels[b])
            require(
                delta < 0.025 * count, f"{a} and {b} differ at {delta}/{count} pixels"
            )
            diffs[a + "_vs_" + b] = delta
    between = changed(pixels["first"], pixels["second"])
    require(between > 0.1 * count, "pair rendered the same view twice")
    return {
        "pixels": count,
        "over_12": diffs,
        "between_views_over_12": between,
        "rgb_sha256": {
            name: hashlib.sha256(buf).hexdigest() for name, buf in pixels.items()
        },
    }


def median_stats(rows, key):
    values = [row[key] for row in rows]
    return {
        **{
            k: statistics.median(row[k] for row in values)
            for k in ("p50_ms", "p95_ms", "p99_ms")
        },
        "p95_range_ms": [
            min(row["p95_ms"] for row in values),
            max(row["p95_ms"] for row in values),
        ],
        "over_budget": sum(row["over_16_67_ms"] for row in values),
        "samples": sum(row["samples"] for row in values),
    }


def check_coincident(args, poses, source_sha):
    results = {}
    for width, height in (SIZES[0], SIZES[-1]):
        folder = args.out
        replay_sha = digest(folder / f"{width}.json")
        ref_png = image(folder / f"control-0-{width}-bridge.png", [width, height])
        deltas = [
            changed(
                ref_png,
                image(
                    folder / f"control-0-{width}-duplicate{suffix}.png", [width, height]
                ),
            )
            for suffix in ("", ".second")
        ]
        require(
            max(deltas) < width * height * 0.025,
            "coincident bridge views differ from single",
        )
        rows = {"bridge": [], "duplicate": []}
        for rnd in range(4):
            baseline = None
            for mode, mode_rows in rows.items():
                prefix = folder / f"control-{rnd}-{width}-{mode}"
                trace, reader = (
                    prefix.with_suffix(".gpu.json"),
                    prefix.with_suffix(".reader.json"),
                )
                value = PACING["verify_trial"](
                    trace, reader, mode, poses, [width, height], source_sha, replay_sha
                )
                saved = read(prefix.with_suffix(".stats.json"))
                require(
                    saved == {**value, "cpu": saved["cpu"]},
                    "coincident control hash or timings mismatch",
                )
                frames, world = read(trace)["frames"], read(reader)
                geometry = [f["render_world_camera_meshes"] for f in frames]
                control = (
                    world["visual_events"],
                    world["published"],
                    world["physics_events"],
                    world["final_foot_m"],
                    geometry,
                )
                if mode == "bridge":
                    baseline = control
                else:
                    require(
                        control == baseline
                        and geometry
                        == [
                            f["second_view"]["render_world_camera_meshes"]
                            for f in frames
                        ],
                        "adding a coincident view changed pages, physics or visible geometry",
                    )
                if rnd:
                    mode_rows.append(saved)
        results[width] = {
            "over_12_pixels_primary_secondary": deltas,
            "routes": {
                m: {
                    "completion": median_stats(r, "steady_interval"),
                    "render_to_fence": median_stats(r, "steady_render_to_fence"),
                    "cpu": [x["cpu"] for x in r],
                }
                for m, r in rows.items()
            },
            "added_fence_p50_ms_by_round": [
                round(
                    b["steady_render_to_fence"]["p50_ms"]
                    - a["steady_render_to_fence"]["p50_ms"],
                    3,
                )
                for a, b in zip(rows["bridge"], rows["duplicate"], strict=True)
            ],
        }
    return results


def summarise(args):
    _, source_sha = verify_sources(args)
    folder = args.out
    require(
        digest(args.binary) == FROZEN_BINARY
        and digest(folder / "1280.json") == NATIVE_REPLAY,
        "frozen inputs changed",
    )
    output = {
        "binary_sha256": FROZEN_BINARY,
        "manifest_sha256": digest(args.manifest),
        "source_sha256": source_sha,
        "base_replay_sha256": digest(args.replay),
        "page_index_sha256": digest(args.pages / "index.json"),
        "host": read(folder / "host.json"),
        "warmup_round": 0,
        "scored_rounds": 5,
        "routes": {},
        "images": {},
        "replays": {},
        "endpoint_model": {},
    }
    poses = {
        route["id"]: (route["camera"][0]["eye"], route["camera"][0]["aim"])
        for route in read(folder / "1280.json")["routes"]
    }
    controls = {}
    metrics = {}
    renderers = set()
    for width, height in SIZES:
        replay = folder / f"{width}.json"
        replay_sha = digest(replay)
        require(
            read(replay) == {**read(folder / "1280.json"), "viewport": [width, height]},
            "unexpected replay change",
        )
        output["replays"][width] = replay_sha
        output["images"][width] = validate_images(folder, width, height)
        output["routes"][width] = {}
        for mode in ROUTES:
            rows = []
            for rnd in range(6):
                prefix = folder / f"{rnd}-{width}-{mode}"
                trace, reader = (
                    prefix.with_suffix(".gpu.json"),
                    prefix.with_suffix(".reader.json"),
                )
                g, w = read(trace), read(reader)
                row = read(prefix.with_suffix(".stats.json"))
                checked = PACING["verify_trial"](
                    trace, reader, mode, poses, [width, height], source_sha, replay_sha
                )
                require(
                    {**checked, "cpu": row["cpu"]} == row,
                    f"saved timings or hashes changed at {prefix}",
                )
                frames = g["frames"]
                shape = (
                    [visible_work(f) for f in frames],
                    w["physics_events"],
                    w["physics"],
                    w["final_foot_m"],
                    w["visual_events"],
                    w["visual"],
                    w["published"],
                )
                if mode not in controls:
                    controls[mode] = shape
                require(
                    shape == controls[mode],
                    f"published pages, physics, camera or visibility changed at {prefix}",
                )
                renderers.add(tuple(row["renderer"]))
                if rnd:
                    rows.append(row)
            interval = median_stats(rows, "steady_interval")
            fence = median_stats(rows, "steady_render_to_fence")
            require(
                interval["samples"] == fence["samples"] == 900, "wrong scored count"
            )
            metrics[width, mode] = rows
            output["routes"][width][mode] = {
                "completion": interval,
                "render_to_fence": fence,
                "cpu": [r["cpu"] for r in rows],
                "tiles": sorted(PAIR["ready_pages"](w)),
                "fine_triangles": w["published"]["fine_triangles"],
                "steady_view_meshes": [frames[-1]["render_world_camera_meshes"]]
                + (
                    [frames[-1]["second_view"]["render_world_camera_meshes"]]
                    if mode == "pair"
                    else []
                ),
            }
    require(
        controls["bridge"][1:4] == controls["roof"][1:4] == controls["pair"][1:4],
        "physics changed between routes",
    )
    require(len(renderers) == 1, "adapter changed")
    output["renderer"] = list(renderers.pop())
    for mode in ROUTES:
        # One-quarter and full-resolution measurements fit the endpoints;
        # check the intermediate 9/16-pixel case independently.
        views = 2 if mode == "pair" else 1
        costs = {
            w: output["routes"][w][mode]["render_to_fence"]["p50_ms"] for w, _ in SIZES
        }
        slope_ms = (costs[1280] - costs[640]) / 0.75
        floor_ms = costs[1280] - slope_ms
        slopes = [
            (
                n["steady_render_to_fence"]["p50_ms"]
                - h["steady_render_to_fence"]["p50_ms"]
            )
            / 0.75
            for n, h in zip(metrics[1280, mode], metrics[640, mode], strict=True)
        ]
        output["endpoint_model"][mode] = {
            "fixed_intercept_ms": round(floor_ms, 3),
            "native_pixel_term_ms": round(slope_ms, 3),
            "ns_per_output_pixel": round(slope_ms * 1e6 / (views * 1280 * 720), 3),
            "middle_observed_minus_predicted_ms": round(
                costs[960] - (floor_ms + slope_ms * 9 / 16), 3
            ),
            "round_pixel_term_range_ms": [round(min(slopes), 3), round(max(slopes), 3)],
        }
    output["coincident"] = check_coincident(args, poses, source_sha)
    if (folder / "i915.jsonl").is_file():
        output["i915_render_engine"] = busy_percentages(
            folder, ROUTES, [w for w, _ in SIZES], range(1, 6)
        )
    save(folder / "summary.json", output)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    for name in ("binary", "manifest", "pages", "replay", "out"):
        cli.add_argument("--" + name, type=Path, required=True)
    cli.add_argument(
        "--summarise-only",
        action="store_true",
        help="check the finished traces and images again",
    )
    args = cli.parse_args()
    if not args.summarise_only:
        args.out.mkdir(parents=True, exist_ok=False)
        stop = threading.Event()
        sampler = threading.Thread(
            target=sample_children, args=(os.getpid(), args.out / "i915.jsonl", stop)
        )
        sampler.start()
        try:
            run_series(args)
            coincident(args)
        finally:
            stop.set()
            sampler.join()

    summarise(args)


if __name__ == "__main__":
    main()
