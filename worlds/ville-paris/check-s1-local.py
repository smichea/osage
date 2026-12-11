#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Replay the mapped S1 roof and stacked bridge controls using locally supplied, hash-pinned assets."""

import argparse
import csv
import hashlib
import json
import math
from pathlib import Path
import runpy
import subprocess
import sys
from urllib.parse import parse_qs, urlsplit

import paging_affine

HERE = Path(__file__).resolve().parent
COOK = runpy.run_path(str(HERE / "cook-pages.py"))
FIXTURE = HERE / "fixtures"
ROOF = "BATIMENT0000000241922974"


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def save(path, obj):
    path.write_text(json.dumps(obj, indent=2, allow_nan=False) + "\n")


def inventory(glb):
    doc, meshes, sha = COOK["source"](glb)
    _, placed = COOK["tree"](doc)
    poses = paging_affine.world_placements(doc)
    # Count repeated material bindings separately, then deduplicate identical
    # POSITION/index streams for a stricter unique-geometry count.
    source_meshes = {doc["nodes"][i]["mesh"] for i in placed}
    counts = [sum(len(p.indices) // 3 for p in m) for m in meshes]
    geometries = {}
    for m in source_meshes:
        for p in meshes[m]:
            geometry = (tuple(p.positions), tuple(p.indices))
            geometries[geometry] = len(p.indices) // 3
    all_bounds = []
    land_bounds = []
    for i in placed:
        node = doc["nodes"][i]
        points = [
            paging_affine.apply(poses[i][1], v)
            for p in meshes[node["mesh"]]
            for v in p.positions
        ]
        box = COOK["bounds"](points)
        all_bounds += box
        if not node.get("name", "").startswith("water/"):
            land_bounds += box
    return dict(
        sha256=sha,
        placed_nodes=len(placed),
        meshes=len(source_meshes),
        unique_position_index_triangles=sum(geometries.values()),
        triangles_per_used_mesh_once=sum(counts[i] for i in source_meshes),
        instanced_source_triangles=sum(counts[doc["nodes"][i]["mesh"]] for i in placed),
        full_bounds=COOK["bounds"](all_bounds),
        bounds_without_named_water=COOK["bounds"](land_bounds),
    )


def inside_ring(p, ring):
    x, y = p
    inside = False
    for (a, b, *_), (c, d, *_) in zip(ring, ring[1:]):
        if (b > y) != (d > y) and x < a + (y - b) * (c - a) / (d - b):
            inside = not inside
    return inside


def coverage(frame, contact):
    block = read(HERE / "visit/reference/block.geojson")
    bridge = read(HERE / "visit/reference/bridge.geojson")
    lat = math.radians(frame["latitude_deg"])
    e2 = 6.69437999014e-3
    scale = math.sqrt(1 - e2 * math.sin(lat) ** 2)
    east = math.radians(6378137 * math.cos(lat) / scale)
    north = math.radians(6378137 * (1 - e2) / scale**3)

    def xz(lon, lat):
        return (lon - frame["longitude_deg"]) * east, (
            frame["latitude_deg"] - lat
        ) * north

    corners = [xz(*p[:2]) for p in bridge["geometry"]["coordinates"][0][:-1]]
    centre = [sum(p[k] for p in corners) / len(corners) for k in (0, 1)]
    low = [v - 1000 for v in centre]
    # A 50 m sampling grid counts projected collision footprints. It is an
    # occupancy sample, not a continuous surface or a pedestrian grid.
    cells = set()
    for shape in contact["shapes"]:
        vertices = list(zip(*[iter(shape["positions"])] * 3))
        for ia, ib, ic in zip(*[iter(shape["indices"])] * 3):
            a, b, c = (vertices[k] for k in (ia, ib, ic))
            det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2])
            if abs(det) < 1e-9:
                continue

            def span(axis, offset):
                bounds = [(v[axis] - offset) / 50 - 0.5 for v in (a, b, c)]
                return range(
                    max(0, math.ceil(min(bounds))), min(39, math.floor(max(bounds))) + 1
                )

            for i in span(0, low[0]):
                for j in span(2, low[1]):
                    x, z = low[0] + (i + 0.5) * 50, low[1] + (j + 0.5) * 50
                    u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / det
                    v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / det
                    if min(u, v, 1 - u - v) >= -1e-7:
                        cells.add((i, j))
    layers = {}
    for r in block["sources"]:
        west, south, east_lon, north_lat = map(
            float, parse_qs(urlsplit(r["url"]).query)["BBOX"][0].split(",")[:4]
        )
        layers[r["layer"]] = dict(
            width_m=(east_lon - west) * east,
            height_m=(north_lat - south) * north,
            features=sum(
                f["properties"]["layer"] == r["layer"] for f in block["features"]
            ),
        )
    return dict(
        crop_midpoint_xz=centre,
        sample_spacing_m=50,
        sample_points=1600,
        covered_samples=len(cells),
        query_extents=layers,
        source_block_sha256=digest(HERE / "visit/reference/block.geojson"),
    )


def mapped_replay(heights, frame):
    patches = heights["patches"]
    rail, side, roof = (patches[k] for k in ("metro-55", "road-55", "roof-drop"))
    river = next(
        f
        for f in read(HERE / "visit/reference/block.geojson")["features"]
        if f["properties"]["layer"] == "surface_hydrographique"
    )
    if not any(
        inside_ring(rail["lon_lat"], polygon[0])
        and not any(inside_ring(rail["lon_lat"], hole) for hole in polygon[1:])
        for polygon in river["geometry"]["coordinates"]
    ):
        raise ValueError("Release point is outside the mapped hydrographic feature")
    datum = frame["origin_height_m"]
    assert (
        frame["vertical"] == "NGF-IGN69"
        and heights["collider_check"]["anchor_datum_IGN69_m"] == datum
    )
    x, z = rail["local_xz_m"]
    sx, sz = side["local_xz_m"]
    rx, rz = roof["local_xz_m"]
    altitude = rail["MNT"]["median_m"] + 600 - datum

    def route(name, start, velocity, target, aim, ticks):
        return dict(
            id=name,
            ticks=ticks,
            start_m=start,
            velocity_m_s=velocity,
            expected_support=target,
            camera=[
                dict(
                    tick=0, eye=[start[0] - 40, start[1] + 25, start[2] + 50], aim=aim
                ),
                dict(tick=ticks, eye=[aim[0] + 25, aim[1] + 25, aim[2] + 35], aim=aim),
            ],
        )

    replay = read(FIXTURE / "descent.json")
    # A calibrated 44-tick side approach meets the rail's X/Z beneath its overhang.
    # Reserve horizontal speed in the roof approach under the 55 m/s total target.
    replay.update(
        terminal_m_s=53.8,
        routes=[
            route("rail", [x, altitude, z], [0, 0, 0], "rail", [x, 5.88, z], 900),
            route(
                "road",
                [sx, 2.0, sz],
                [(x - sx) / (44 / 60), 0, (z - sz) / (44 / 60)],
                "road",
                [x, -0.8, z],
                140,
            ),
            route(
                "roof",
                [x, altitude, z],
                [(rx - x) / 13.3, 0, (rz - z) / 13.3],
                ROOF,
                [rx, roof["MNS"]["median_m"] - datum, rz],
                900,
            ),
        ],
    )
    return replay, dict(
        plane=rail["lon_lat"],
        bridge_xz=[x, z],
        roof_xz=[rx, rz],
        water=river["id"],
        sampled_ground_IGN69_m=rail["MNT"]["median_m"],
        release_IGN69_m=altitude + datum,
    )


def command(args, log):
    with log.open("w") as stream:
        subprocess.run(
            [str(s) for s in args], stdout=stream, stderr=subprocess.STDOUT, check=True
        )


def full(binary, scene, replay, out):
    out.mkdir(exist_ok=True)
    base = [
        binary,
        "--scene",
        scene,
        "--replay",
        replay,
        "--physics",
        "rapier",
        "--actor",
        "capsule",
    ]
    command([*base, "--bench", out], out / "bench.log")
    command([*base, "--verify", out], out / "verify.log")
    result = read(out / "dynamics.json")["run"]
    assert result["inputs"] == {
        "replay_sha256": digest(replay),
        "scene_sha256": digest(scene),
    }
    assert result["trace_sha256"] == digest(out / "dynamics.csv")
    with (out / "dynamics.csv").open() as f:
        rows = list(csv.DictReader(f))
    entries = {}
    for r in result["outcomes"]:
        hit = r["first_contacts"][0]
        trace = [s for s in rows if s["route"] == r["id"]]
        s = next(s for s in trace if int(s["tick"]) == hit["tick"])
        contact = next(
            c
            for c in json.loads(s["contacts_json"])
            if result["surfaces"][c["surface"]] == hit["surface"]
        )
        assert hit["surface"] == r["expected_support"]
        entries[r["id"]] = dict(
            tick=hit["tick"],
            support=hit["surface"],
            point=contact["point"],
            peak_speed_m_s=max(
                math.hypot(*(float(v[k]) for k in ("vx", "vy", "vz"))) for v in trace
            ),
        )
    return dict(trace_sha256=result["trace_sha256"], contacts=entries)


def paged(binary, pages, replay, stats, routes, out):
    index = read(pages / "index.json")
    scene_sha = stats["sha256"]
    assert index["source_sha256"] == scene_sha
    assert index["source_instances"] == stats["placed_nodes"]
    assert index["source_triangles"] == stats["instanced_source_triangles"]
    hits = {}
    for route in routes:
        name = route["id"]
        p = out / (name + ".json")
        command(
            [
                binary,
                "--paging",
                "--pages",
                pages,
                "--replay",
                replay,
                "--route",
                name,
                "--out",
                p,
                "--delay-ms",
                "200",
                "--physics-radius",
                "64",
                "--visual-radius",
                "48",
                "--mbps-per-kind",
                "20",
            ],
            p.with_suffix(".log"),
        )
        d = read(p)
        c = d["first_contact"]
        assert (
            d["source_sha256"],
            d["replay_sha256"],
            c["support"],
            c["geometry"],
        ) == (scene_sha, digest(replay), route["expected_support"], "full")
        assert (
            d["at_contact"]["visual_has_same_source"]
            and d["at_contact"]["landing_tile_has_physics"]
        )
        ready = max(
            e["tick"]
            for e in d["physics_events"]
            if e["tile"] == c["tile"]
            and e["state"] == "ready"
            and e["tick"] <= c["tick"]
        )
        hits[name] = dict(
            tick=c["tick"],
            point=c["point"],
            support=c["support"],
            tile=c["tile"],
            owner=c["source_node"],
            ready_tick=ready,
            lead_ticks=c["tick"] - ready,
            negative_tiles=sum(
                min(e["tile"]) < 0 for e in d["visual_events"] if e["state"] == "ready"
            ),
        )
    return dict(
        index_sha256=digest(pages / "index.json"),
        visual_triangles_after_cut=index["visual_triangles"],
        physics_triangles=index["physics_triangles"],
        tiles=len(index["tiles"]),
        contacts=hits,
    )


def pictures(binary, scene, pages, replay, out, contacts):
    out.mkdir(exist_ok=True)
    images = {}
    for name, route, tick in [
        ("river", "rail", 0),
        *((r, r, contacts[r]["tick"]) for r in ("rail", "road", "roof")),
    ]:
        pair = []
        for mode in ("full", "paged"):
            stem = out / (name + "-" + mode)
            args = (
                [binary, "--scene", scene, "--physics", "rapier", "--actor", "capsule"]
                if mode == "full"
                else [
                    binary,
                    "--paging",
                    "--pages",
                    pages,
                    "--out",
                    stem.with_suffix(".json"),
                    "--all-resident",
                ]
            )
            png = stem.with_suffix(".png")
            command(
                [
                    *args,
                    "--replay",
                    replay,
                    "--route",
                    route,
                    "--tick",
                    tick,
                    "--shot",
                    png,
                ],
                stem.with_suffix(".log"),
            )
            pair.append(
                subprocess.check_output(
                    [
                        "ffmpeg",
                        "-loglevel",
                        "error",
                        "-i",
                        str(png),
                        "-f",
                        "rawvideo",
                        "-pix_fmt",
                        "rgb24",
                        "-threads",
                        "1",
                        "-",
                    ]
                )
            )
        a, b = pair
        assert len(a) == len(b) == 1280 * 720 * 3
        changed = 0
        equal = 0
        for i in range(0, len(a), 3):
            delta = max(abs(a[i + j] - b[i + j]) for j in range(3))
            equal += delta == 0
            changed += delta > 12
        pixels = len(a) // 3
        assert len({a[i : i + 3] for i in range(0, len(a), 3 * 31)}) > 32
        assert equal > 0.99 * pixels and changed < 0.001 * pixels, (
            name,
            equal,
            changed,
        )
        images[name] = dict(
            pixels=pixels,
            equal=equal,
            differ_gt_12=changed,
            full_rgb_sha256=hashlib.sha256(a).hexdigest(),
            paged_rgb_sha256=hashlib.sha256(b).hexdigest(),
        )
    return images


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("binary", "manifest", "heights", "historical-pages", "out"):
        parser.add_argument("--" + key, type=Path, required=True)
    parser.add_argument(
        "--shots",
        action="store_true",
        help="Render matched native and all-resident paged 1280×720 views; requires a display and ffmpeg",
    )
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    manifest = read(args.manifest)
    assert digest(args.manifest) == args.manifest.stem
    base = args.manifest.parent.parent
    files = {k: base / v["path"] for k, v in manifest["files"].items()}
    for k, f in files.items():
        assert (
            digest(f) == manifest["files"][k]["sha256"]
            and f.stat().st_size == manifest["files"][k]["bytes"]
        )
    route = read(files["route"])
    assert route["scene_sha256"] == digest(files["visual"])
    replay, provenance = mapped_replay(read(args.heights), manifest["frame"])
    save(args.out / "mapped-replay.json", replay)
    # Reuse the native fixture's published pages, and cook the mapped revision without a geometry conversion.
    new_pages = args.out / "mapped-pages"
    command(
        [sys.executable, HERE / "cook-pages.py", files["visual"], new_pages],
        args.out / "cook.log",
    )
    report = dict(
        manifest_sha256=args.manifest.stem,
        binary_sha256=digest(args.binary),
        heights_sha256=digest(args.heights),
        frame=manifest["frame"],
        route_sources=route["sources"],
        provenance=provenance,
        coverage=coverage(manifest["frame"], read(files["contact"])),
    )
    for name, scene, script, pages in [
        (
            "historical",
            FIXTURE / "bir-hakeim.glb",
            FIXTURE / "descent.json",
            args.historical_pages,
        ),
        ("mapped", files["visual"], args.out / "mapped-replay.json", new_pages),
    ]:
        folder = args.out / name
        folder.mkdir(exist_ok=True)
        stats = inventory(scene)
        near = paged(
            args.binary, pages, script, stats, read(script)["routes"], folder
        )
        mono = full(args.binary, scene, script, folder)
        report[name] = dict(geometry=stats, paged=near, rapier=mono)
        if name == "mapped":
            for route_id, a in mono["contacts"].items():
                b = near["contacts"][route_id]
                assert (
                    a["tick"] == b["tick"]
                    and math.dist(a["point"], b["point"]) < 0.01
                    and a["peak_speed_m_s"] <= 55.0
                )

            def xz(p):
                return p[0], p[2]

            contacts = near["contacts"]
            gap = math.dist(
                xz(contacts["rail"]["point"]), xz(contacts["road"]["point"])
            )
            roof_offset = math.dist(
                xz(contacts["roof"]["point"]), provenance["roof_xz"]
            )
            assert gap < 0.01 and roof_offset < 0.1
            report[name].update(
                bridge_hit_separation_xz_m=gap, roof_target_offset_xz_m=roof_offset
            )
    if args.shots:
        report["views"] = pictures(
            args.binary,
            files["visual"],
            new_pages,
            args.out / "mapped-replay.json",
            args.out / "views",
            report["mapped"]["paged"]["contacts"],
        )
    save(args.out / "s1-local.json", report)
    print(
        "Rapier and physical paging reproduced both source scenes and their six named landings."
    )


if __name__ == "__main__":
    main()
