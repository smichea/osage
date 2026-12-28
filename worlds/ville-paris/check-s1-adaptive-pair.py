#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check independent camera LOD demand, the shared published mesh, and both native colour targets."""

import argparse
import hashlib
import runpy
from pathlib import Path

from paging_checks import require
from s1_camera_checks import changed, digest, image, read, run, save

FIXTURE = runpy.run_path(str(Path(__file__).with_name("check-paged-lods.py")))
SIZE = [320, 180]
LAST = 140


def fixtures(out):
    scene = out / "slab.glb"
    FIXTURE["recipe"](scene, small_deviation=True)
    pages = out / "pages"
    cook = FIXTURE["COOK"]["cook"]
    cook(scene, pages, 32)
    index, group, models = FIXTURE["audit"](scene, pages)
    owner = group["owner"]
    for level in ("high", "medium"):
        forced = out / (level + ".glb")
        FIXTURE["forced_source"](scene, forced, level, owner)
        cook(forced, out / level, 32)
    target = [0, 1.25, 0]

    def key(t, eye, away=False):
        return {"tick": t, "eye": eye, "aim": [2 * x - y for x, y in zip(eye, target)] if away else target}

    near = [-0.35, 4.25, 4]
    far = [-4, 14, -24]
    band = [0, 7.25, 9]
    near_on = (near, False)
    far_on = (far, False)
    near_off = (near, True)
    band_on = (band, False)
    tracks = {
        "near": [(0, near_on)],
        "far": [(0, far_on)],
        "away": [(0, near_off)],
        "handoff": [(0, near_off), (40, near_off), (41, near_on), (80, near_on), (81, near_off)],
        "near-band": [(0, near_on), (40, near_on), (41, band_on)],
        "far-band": [(0, far_on), (40, far_on), (41, band_on)],
        "remote-body": [(0, near_off)],
    }
    replays = [
        {
            "id": name,
            "ticks": LAST,
            "start_m": [100, 50, 100] if name == "remote-body" else [1.25, 7, -1],
            "velocity_m_s": [0, 0, 0],
            "expected_support": "landing",
            "camera": [key(t, *v) for t, v in [*track, (LAST, track[-1][1])]],
        }
        for name, track in tracks.items()
    ]
    replay = out / "replay.json"
    save(
        replay,
        {
            "version": 1,
            "tick_hz": 60,
            "gravity_m_s2": 9.81,
            "terminal_m_s": 55,
            "viewport": SIZE,
            "vertical_fov_deg": 60,
            "routes": replays,
        },
    )
    return (
        pages,
        replay,
        {
            "source_sha256": digest(scene),
            "index_sha256": digest(pages / "index.json"),
            "owner": owner,
            "source_parents": index["source_parents"],
            "levels": models,
            "bounds": group["bounds"],
            "certified_medium_error_m": group["levels"][1]["error_m"],
        },
    )


def level(row):
    return row["level"] if row is not None else None


def measure(binary, out, pages, replay):
    cases = {}
    images = {}
    renderer = None

    def cell(name, first, second=None, directory=pages, shot=False, radius=64):
        nonlocal renderer
        prefix = out / name
        path = prefix.with_suffix(".json")
        cmd = [
            binary,
            "--paging",
            "--replay",
            replay,
            "--route",
            first,
            "--pages",
            directory,
            "--out",
            path,
            "--delay-ms",
            "200",
            "--visual-radius",
            str(radius),
            "--tick",
            str(LAST),
        ]
        if second:
            cmd += ["--second-camera", second]
        if shot:
            gpu = out / (name + "-gpu.json")
            cmd += ["--gpu-trace", gpu, "--gpu-stride", "5", "--shot", prefix.with_suffix(".png")]
            if second:
                cmd += ["--second-shot", out / (name + "-second.png")]
        run(cmd, prefix.with_suffix(".log"))
        result = read(path)
        store = result["storage"]
        require(
            result["source_sha256"] == read(directory / "index.json")["source_sha256"]
            and result["replay_sha256"] == digest(replay),
            "reader input identity changed",
        )
        owners = store["visual_lods"]["owners"]
        if directory == pages:
            require(len(owners) == 1 and owners[0]["owner"] == 1, "lost the slab source owner")
            obj = owners[0]
            wants = [level(x) for x in obj["wanted_by_view"]] if second else [level(obj["desired"])]
            require(level(obj["published"]) == level(obj["desired"]), "terminal demand not published")
            cases[name] = {
                "wanted": wants,
                "published": level(obj["published"]),
                "selection": store["visual_lods"]["requests"],
                "publications": store["visual_lods"]["events"],
                "model": {k: v for k, v in store["model_io"].items() if not k.endswith("_us")},
                "image": {k: v for k, v in store["image_io"].items() if not k.endswith("_us")},
                "visual": result["visual"],
                "physics": result["physics"],
                "first_contact": result["first_contact"],
            }
        if shot:
            trace = read(gpu)
            ident = [trace[k] for k in ("adapter", "driver", "backend")]
            require(
                renderer in (None, ident) and trace["replay_sha256"] == digest(replay), "wrong GPU control"
            )
            renderer = ident
            images[name] = image(prefix.with_suffix(".png"), SIZE)
            f = trace["frames"][-1]
            require(
                f["tick"] == LAST and f["fine_cells"] == result["published"]["fine_tiles"],
                "GPU/reader state differs",
            )
            if second:
                require(
                    f["distinct_colour_targets"]
                    and all(
                        v["viewport"] == [0, 0, *SIZE]
                        for v in [f["extracted_pose"], f["second_view"]["extracted_pose"]]
                    ),
                    "missing paired render target",
                )
                images[name + "-second"] = image(out / (name + "-second.png"), SIZE)
                if directory == pages:
                    cases[name]["final_poses"] = [f["extracted_pose"], f["second_view"]["extracted_pose"]]
            if directory == pages:
                cases[name]["gpu_samples"] = [
                    {
                        "tick": f["tick"],
                        "index_bytes": f["shared_index_slice_bytes"],
                        "texture_bytes": f["texture_payload_bytes"],
                    }
                    for f in trace["frames"]
                ]

    cell("near", "near", shot=True)
    cell("far", "far", shot=True)
    cell("near-far", "near", "far", shot=True)
    cell("far-near", "far", "near", shot=True)
    cell("cold-away", "away", "away")
    cell("handoff", "far", "handoff", shot=True)
    cell("near-band", "near-band")
    cell("far-band", "far-band")
    cell("band-pair", "near-band", "far-band")
    cell("radius", "remote-body", "far", radius=8)
    cell("forced-high", "near", "far", directory=out / "high", shot=True)
    cell("forced-medium", "near", "far", directory=out / "medium", shot=True)
    return cases, images, renderer


def check(cases, images):
    hit = cases["near"]["first_contact"]
    require(
        hit
        and (hit["support"], hit["source_node"], hit["geometry"], hit["tick"]) == ("landing", 1, "full", 65),
        "replay lost its full source-identified landing",
    )
    for name, wants, published in (
        ("near", ["high"], "high"),
        ("far", ["medium"], "medium"),
        ("near-far", ["high", "medium"], "high"),
        ("far-near", ["medium", "high"], "high"),
        ("handoff", ["medium", None], "medium"),
        ("cold-away", [None, None], None),
        ("radius", [None, None], None),
        ("near-band", ["high"], "high"),
        ("far-band", ["medium"], "medium"),
        ("band-pair", ["high", "medium"], "high"),
    ):
        r = cases[name]
        require(
            (r["wanted"], r["published"]) == (wants, published), f"{name}: wrong demand or publication {r}"
        )
        if published is None:
            require(
                all(r[k]["read_bytes"] == 0 for k in ("visual", "model", "image")),
                "unwanted visual resources",
            )
        else:
            require(
                r["model"]["resident_models"] == 1 and r["image"]["resident_bytes"] == 5460,
                f"{name}: stale resources at rest",
            )
        if name != "radius":
            require(
                r["first_contact"] == cases["near"]["first_contact"]
                and r["physics"] == cases["near"]["physics"],
                "visual levels changed physics",
            )
    for name in ("near-far", "far-near"):
        for k in ("model", "image"):
            require(
                cases[name][k]["reads"] == 1
                and cases[name][k]["read_bytes"] == cases["near"][k]["read_bytes"],
                "both levels were fetched for simultaneous High and Medium demand",
            )
    h = cases["handoff"]
    require(
        [r["level"] for r in h["publications"]] == ["medium", "high", "medium"]
        and [r["tick"] for r in h["selection"]] == [0, 41, 81]
        and all(p["tick"] > r["tick"] for p, r in zip(h["publications"], h["selection"], strict=True)),
        "transition did not wait for verified replacements",
    )
    require(
        h["model"]["evictions"] >= 2
        and h["image"]["evictions"] >= 2
        and h["model"]["peak_models"] <= 2
        and h["image"]["peak_images"] <= 2,
        "unbounded transition residency",
    )
    for f in h["gpu_samples"]:
        levels = [e["level"] for e in h["publications"] if e["tick"] <= f["tick"]]
        expected = {"high": 12, "medium": 6}[levels[-1]] if levels else 0
        require(
            f["index_bytes"] == expected and f["texture_bytes"] == (5460 if levels else 0),
            f"GPU lost the verified draw during a model/texture transfer: {f}",
        )
    comparisons = {}
    for name, expect, wrong in [
        ("near", "forced-high", "forced-medium"),
        ("far", "forced-medium-second", "forced-high-second"),
        ("near-far", "forced-high", "forced-medium"),
        ("near-far-second", "forced-high-second", "forced-medium-second"),
        ("far-near", "forced-high-second", "forced-medium-second"),
        ("far-near-second", "forced-high", "forced-medium"),
        ("handoff", "forced-medium-second", "forced-high-second"),
    ]:
        good, bad = changed(images[name], images[expect]), changed(images[name], images[wrong])
        require(images[name] == images[expect] and bad > 0, f"{name} RGB >12 expected vs wrong: {good}/{bad}")
        comparisons[name] = {
            "reference": expect,
            "rgb_identical": True,
            "different_gt12": good,
            "wrong_level_different_gt12": bad,
            "rgb_sha256": hashlib.sha256(images[name]).hexdigest(),
        }
    return comparisons


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    pages, replay, fixture = fixtures(args.out)
    cases, images, renderer = measure(args.binary, args.out, pages, replay)
    comparisons = check(cases, images)
    report = {
        "format": "ville-paris/adaptive-camera-pair/1",
        "binary_sha256": digest(args.binary),
        "fixture": fixture,
        "replay_sha256": digest(replay),
        "renderer": renderer,
        "viewport": SIZE,
        "final_tick": LAST,
        "cases": cases,
        "comparisons": comparisons,
    }
    save(args.out / "summary.json", report)
    print("LOD demands and publication:", {k: (r["wanted"], r["published"]) for k, r in cases.items()})


if __name__ == "__main__":
    main()
