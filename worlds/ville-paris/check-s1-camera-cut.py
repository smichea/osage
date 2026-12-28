#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Replay a bridge-to-roof camera cut through the mapped native pager and compare its pixels to the original GLB."""

import argparse
import hashlib
import json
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

CUT = 36
END = 61
TICKS = (CUT - 1, CUT, END)


def make_cut(base_replay, path):
    replay = read(base_replay)
    routes = {r["id"]: r for r in replay["routes"]}
    rail = routes["rail"]
    rail_target = rail["camera"][0]["aim"]
    roof_target = routes["roof"]["camera"][0]["aim"]
    before = {"eye": [4, 18, 30], "aim": rail_target}
    after = {"eye": [215, 41, 143], "aim": roof_target}
    keys = [
        {**pose, "tick": t}
        for pose, t in (
            (before, 0),
            (before, CUT - 1),
            (after, CUT),
            (after, rail["ticks"]),
        )
    ]
    replay["routes"] = [{**rail, "camera": keys}]
    save(path, replay)
    return replay, before, after


def check_landing(page_args, base_replay, cut_replay, scene_sha, out):
    controls = {}
    for name, script in (("descent", base_replay), ("cut", cut_replay)):
        receipt = out / f"{name}-reader.json"
        run(
            [*page_args, "--replay", script, "--out", receipt],
            receipt.with_suffix(".log"),
        )
        controls[name] = read(receipt)
    cut = controls["cut"]
    original = controls["descent"]
    require(
        cut["source_sha256"] == original["source_sha256"] == scene_sha
        and cut["replay_sha256"] == digest(cut_replay)
        and original["replay_sha256"] == BASE_REPLAY,
        "unexpected reader input",
    )
    require(
        all(cut[k] == original[k] for k in ("physics_events", "first_contact", "final_foot_m"))
        and cut["first_contact"]["geometry"] == "full"
        and cut["first_contact"]["tick"] == 818,
        "camera path altered the physical descent",
    )
    return cut


def check_pages(cut):
    events = [e for e in cut["visual_events"] if e["tick"] <= END]
    new_tiles = {tuple(e["tile"]) for e in events if e["tick"] == CUT and e["state"] == "requested"}
    ready = {tuple(e["tile"]): e["tick"] for e in events if e["state"] == "ready"}
    discarded = {tuple(e["tile"]) for e in events if e["state"] == "discarded_before_read"}
    cancelled = {tuple(e["tile"]) for e in events if e["state"] == "cancelled"}
    require(
        len(new_tiles) == 4
        and new_tiles <= ready.keys()
        and max(ready[t] for t in new_tiles) == END
        and cancelled
        and discarded
        and not (cancelled | discarded) & ready.keys(),
        "stale visual work survived or destination pages failed to publish",
    )
    return events, [{"tile": list(t), "tick": ready[t]} for t in sorted(new_tiles)]


def check_frames(mode, tick, trace, received, before, after, frames):
    require(
        [f["tick"] for f in trace["frames"]] == list(range(tick + 1)),
        "missing render tick",
    )
    for f in trace["frames"]:
        pose = before if f["tick"] < CUT else after
        require(
            all(math.dist(f["camera_" + k], v) < 1e-4 for k, v in pose.items())
            and f["frustum_component"]
            and f["render_world_camera_meshes"] == f["group_visibility"]["camera_candidates"],
            "wrong pose or render-world visibility",
        )
        row = {
            k: f[k]
            for k in (
                "camera_eye",
                "camera_aim",
                "fine_cells",
                "render_world_camera_meshes",
            )
        }
        row["reused_visibility"] = f["group_visibility"]["reused_visibility"]
        row["automatic_occlusion"] = f["group_visibility"]["automatic"]
        if f["tick"] == CUT:
            require(
                not row["reused_visibility"],
                "camera cut reused previous visibility",
            )
        if f["tick"] in TICKS:
            key = (mode, f["tick"])
            require(
                frames.setdefault(key, row) == row,
                "rendered prefix differs on repeat",
            )
    last = frames[(mode, tick)]
    require(
        last["fine_cells"] == received["published"]["fine_tiles"],
        "GPU and reader residency differ",
    )


def capture_views(binary, page_args, scene, scene_sha, cut_replay, viewport, before, after, events, out):
    frames = {}
    photos = {}
    publications = {}
    tick_hash = digest(cut_replay)
    renderer = None
    for tick in TICKS:
        for mode in ("stream", "resident", "source"):
            stem = out / f"{mode}-{tick}"
            png = stem.with_suffix(".png")
            common = ["--replay", cut_replay, "--tick", str(tick), "--shot", png]
            if mode == "source":
                run(
                    [
                        binary,
                        "--scene",
                        scene,
                        "--physics",
                        "rapier",
                        "--actor",
                        "capsule",
                        "--route",
                        "rail",
                        *common,
                    ],
                    stem.with_suffix(".log"),
                )
            else:
                gpu = stem.with_name(stem.name + "-gpu.json")
                reader = stem.with_suffix(".json")
                run(
                    [
                        *page_args,
                        *common,
                        "--out",
                        reader,
                        "--gpu-stride",
                        "1",
                        "--gpu-trace",
                        gpu,
                        *(["--all-resident"] if mode == "resident" else []),
                    ],
                    stem.with_suffix(".log"),
                )
                trace = read(gpu)
                gpu_id = [trace[k] for k in ("adapter", "driver", "backend")]
                require(
                    renderer is None or gpu_id == renderer,
                    "renderer changed between controls",
                )
                renderer = gpu_id
                require(
                    trace["source_sha256"] == scene_sha
                    and trace["replay_sha256"] == tick_hash
                    and trace["viewport"] == viewport,
                    "GPU trace used another workload",
                )
                received = read(reader)
                if mode == "stream":
                    require(
                        received["visual_events"] == [e for e in events if e["tick"] <= tick],
                        "capture changed page scheduling",
                    )
                check_frames(mode, tick, trace, received, before, after, frames)
                publications[(mode, tick)] = {
                    key: received["published"][key] for key in ("fine_triangles", "coarse_instances")
                }
            photos[(mode, tick)] = image(png, viewport)
    require(
        [frames["stream", t]["fine_cells"] for t in TICKS] == [1, 0, 6],
        "unexpected streamed fine geometry",
    )
    return frames, photos, publications, renderer


def compare_captures(photos, frames, publications, viewport):
    size = math.prod(viewport)
    rows = []
    for tick in TICKS:
        source = photos["source", tick]
        stream = photos["stream", tick]
        resident = photos["resident", tick]
        delta = changed(stream, source)
        control_delta = changed(resident, source)
        require(
            control_delta < size * 0.001
            and delta < size * 0.02
            and len({source[i : i + 3] for i in range(0, len(source), 93)}) > 32,
            "unexpected source image or visible error",
        )
        rows.append(
            {
                "tick": tick,
                "stream": {**frames["stream", tick], **publications["stream", tick]},
                "resident": {**frames["resident", tick], **publications["resident", tick]},
                "stream_vs_source_gt12": delta,
                "resident_vs_source_gt12": control_delta,
                "rgb_sha256": {
                    m: hashlib.sha256(photos[m, tick]).hexdigest() for m in ("source", "stream", "resident")
                },
            }
        )
    stale = changed(photos["stream", CUT], photos["source", CUT - 1])
    require(
        stale > size * 0.1
        and stale > 10 * rows[1]["stream_vs_source_gt12"]
        and rows[-1]["stream_vs_source_gt12"] < rows[1]["stream_vs_source_gt12"],
        "new-view capture is stale or fails to improve after destination reads",
    )
    return rows, stale


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    for name in ("binary", "manifest", "pages", "replay", "out"):
        cli.add_argument("--" + name, required=True, type=Path)
    args = cli.parse_args()
    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    scene, scene_sha = verify_sources(args)
    cut_replay = out / "cut-replay.json"
    replay, before, after = make_cut(args.replay, cut_replay)
    page_args = [
        args.binary,
        "--paging",
        "--pages",
        args.pages,
        "--route",
        "rail",
        "--delay-ms",
        "200",
        "--mbps-per-kind",
        "20",
        "--visual-radius",
        "90",
    ]
    cut = check_landing(page_args, args.replay, cut_replay, scene_sha, out)
    events, destination_ticks = check_pages(cut)
    viewport = replay["viewport"]
    frames, photos, publications, renderer = capture_views(
        args.binary, page_args, scene, scene_sha, cut_replay, viewport, before, after, events, out
    )
    rows, stale = compare_captures(photos, frames, publications, viewport)
    a, b = ([x - y for x, y in zip(p["aim"], p["eye"])] for p in (before, after))
    angle = math.degrees(math.acos(sum(x * y for x, y in zip(a, b)) / (math.hypot(*a) * math.hypot(*b))))
    result = {
        "format": "ville-paris/mapped-camera-cut/1",
        "binary_sha256": digest(args.binary),
        "scene_sha256": scene_sha,
        "manifest_sha256": MANIFEST,
        "index_sha256": PAGE_INDEX,
        "base_replay_sha256": BASE_REPLAY,
        "replay_sha256": digest(cut_replay),
        "renderer": renderer,
        "viewport": replay["viewport"],
        "clock_hz": replay["tick_hz"],
        "settings": cut["settings"],
        "camera_cut_tick": CUT,
        "eye_displacement_m": math.dist(before["eye"], after["eye"]),
        "sight_direction_delta_deg": angle,
        "events": events,
        "destination_ready_ticks": destination_ticks,
        "last_destination_page_delay_ticks": END - CUT,
        "cut_image_vs_old_source_gt12": stale,
        "views": rows,
        "full_physics_events_equal": True,
        "first_contact": cut["first_contact"],
        "final_foot_m": cut["final_foot_m"],
    }
    save(out / "summary.json", result)
    print(
        json.dumps(
            {
                "camera_cut_tick": CUT,
                "destination_ready": END,
                "stream_vs_source_gt12": [r["stream_vs_source_gt12"] for r in rows],
                "old_view_gt12": stale,
                "contact_tick": cut["first_contact"]["tick"],
            }
        )
    )


if __name__ == "__main__":
    main()
