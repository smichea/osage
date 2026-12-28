#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Stage two patrols on the mapped Grenelle approach or score complete native shoe contacts."""

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from itertools import pairwise
import math
from pathlib import Path
import shutil
import runpy
import subprocess
import time


def stage(manifest, out):
    def digest(data):
        return sha256(data).hexdigest()

    assert digest(manifest.read_bytes()) == manifest.stem
    doc = json.loads(manifest.read_bytes())
    store = out / "objects"
    street = out / "street"
    for folder in (store, street, out / "manifests"):
        folder.mkdir(parents=True, exist_ok=True)
    for key, entry in doc["files"].items():
        source = manifest.parent.parent / entry["path"]
        data = source.read_bytes()
        assert digest(data) == entry["sha256"] and len(data) == entry["bytes"]
        shutil.copyfile(source, store / source.name)
        name = {"visual": "route.glb", "walkHeader": "walk.json", "walkHeights": "walk.bin", "route": "route.json"}.get(key)
        if name:
            (street / name).write_bytes(data)
    route = json.loads((street / "route.json").read_text())
    start, next_point = (p["xz"] for p in route["route"][:2])
    dx, dz = (b - a for a, b in zip(start, next_point))
    length = math.hypot(dx, dz)
    dx, dz = dx / length, dz / length

    def lane(distance, side):
        return [start[0] + distance * dx + side * dz, start[1] + distance * dz - side * dx]

    header = json.loads((street / "walk.json").read_text())
    header["patrols"] = [[lane(4, -0.8), lane(14, -0.8)], [lane(14, 0.8), lane(4, 0.8)]]
    data = json.dumps(header, separators=(",", ":"), sort_keys=True).encode()
    path = "objects/" + digest(data) + ".json"
    (out / path).write_bytes(data)
    (street / "walk.json").write_bytes(data)
    doc["files"]["walkHeader"] = {"bytes": len(data), "path": path, "sha256": digest(data)}
    data = json.dumps(doc, separators=(",", ":"), sort_keys=True).encode()
    manifest_out = out / "manifests" / (digest(data) + ".json")
    manifest_out.write_bytes(data)
    print(json.dumps({"manifest": str(manifest_out), "heading": math.degrees(math.atan2(-dx, -dz))}))


def record(args):
    """The caller provides a private X display. Resize only the window owned by the measured process."""
    child = runpy.run_path(str(Path(__file__).with_name("check-grenelle-walk.py")))["child"]
    out = args.out
    out.mkdir(parents=True, exist_ok=False)
    fixture = args.manifest.parent.parent
    route = json.loads((fixture / "street/route.json").read_text())
    start, end = (p["xz"] for p in route["route"][:2])
    heading = math.degrees(math.atan2(start[0] - end[0], start[1] - end[1]))
    address = f"127.0.0.1:{args.port}"
    trace = out / "feet.jsonl"
    server = [args.server, "--visit-manifest", args.manifest, "--content-url", "http://127.0.0.1:8765/",
              "--listen", address, "--webtransport", "off"]
    client = [args.client, "ws://" + address, "--tier", "T1", "--whole", "--cube-probes", "0",
              "--street", fixture / "street", "--heading", str(heading), "--passer-trace", trace]
    if args.plain:
        client.append("--plain")
    with child(server, out / "server.log") as gateway:
        for _ in range(300):
            if gateway.poll() is not None:
                raise RuntimeError("gateway exited; inspect server.log")
            if address in (out / "server.log").read_text():
                break
            time.sleep(.02)
        with child(client, out / "client.log") as process:
            deadline = time.monotonic() + 145
            cursor = 0
            window = None
            first = None
            while time.monotonic() < deadline:
                if process.poll() is not None:
                    raise RuntimeError("client exited; inspect client.log")
                if window is None:
                    key = subprocess.run([args.key, str(process.pid), "prepare", "0"], text=True, capture_output=True)
                    if key.returncode == 0:
                        window = key.stdout.strip()
                if trace.exists():
                    with trace.open() as stream:
                        stream.seek(cursor)
                        for line in stream:
                            if not line.endswith("\n"):
                                break
                            cursor += len(line.encode())
                            row = json.loads(line)
                            if row["visible"] and row["planted"] and row["shoe"] and window and first is None:
                                first = time.monotonic()
                if first is not None:
                    elapsed = time.monotonic() - first
                    if elapsed >= 5 and not (out / "window.png").exists():
                        subprocess.run(["import", "-window", window, str(out / "window.png")], check=True, timeout=10)
                    if elapsed >= args.seconds:
                        break
                time.sleep(.08)
            else:
                raise RuntimeError("no qualified rendered stance within 145 s")
    report = score(trace)
    (out / "result.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({k: v for k, v in report.items() if k != "phases"}, indent=2))


def distance(a, b):
    return math.hypot(a[0] - b[0], a[2] - b[2])


def phase_metric(rows):
    start = rows[0]
    # Greatest excursion from touchdown also detects a shoe that slips and then returns.
    result = {}
    for key in ("shoe", "ball", "root"):
        result[key] = max(distance(start[key], row[key]) for row in rows)
        result[key + "_path"] = sum(distance(a[key], b[key]) for a, b in pairwise(rows))
    return result


def check_metric():
    # A 5 cm excursion returning to touchdown must fail the 3 cm target.
    rows = [{"shoe": [x, 0, 0], "ball": [0, 0, 0], "root": [0, 0, z]}
            for x, z in ((0., 0.), (.05, .1), (0., .2))]
    actual = phase_metric(rows)
    assert actual["shoe"] == .05 and actual["shoe_path"] == .1
    assert actual["ball"] == 0. and actual["root_path"] == .2


def score(path):
    tracks = defaultdict(list)
    for line in path.read_text().splitlines():
        row = json.loads(line)
        tracks[row["actor"], row["side"]].append(row)
    counts = Counter()
    phases = []
    for (actor, side), track in tracks.items():
        prefix = False
        current = []
        before = None
        previous = None
        for row in track:
            continuous = previous is not None and row["frame"] == previous["frame"] + 1
            if not continuous:
                if current:
                    counts["incomplete"] += 1
                current = []
                prefix = False
            if row["planted"]:
                if not current:
                    prefix = continuous and not previous["planted"]
                    before = previous
                current.append(row)
            elif current:
                if not prefix or not continuous:
                    counts["incomplete"] += 1
                elif not (before["planned"] and row["planned"] and before["gait"] == row["gait"] == current[0]["gait"]):
                    counts["blend_or_detail_boundary"] += 1
                elif not all(r["visible"] for r in current):
                    counts["outside_view"] += 1
                elif not all(r["gait"] == "Walk_Loop" for r in current):
                    counts["other_gait"] += 1
                else:
                    assert all(r["shoe"] and r["vertex"] == current[0]["vertex"] for r in current)
                    phases.append({"actor": actor, "side": side, "frames": len(current),
                                   "first_frame": current[0]["frame"], "last_frame": current[-1]["frame"],
                                   **phase_metric(current)})
                current = []
            previous = row
        if current:
            counts["incomplete"] += 1

    def quantiles(key):
        values = sorted(p[key] for p in phases)
        return {name: values[math.ceil(q * len(values)) - 1] for name, q in (("p50", .5), ("p95", .95), ("max", 1))}

    assert phases, "no complete visible walk stance was recorded"
    return {"source": path.name, "complete_visible_stances": len(phases), "excluded": counts,
            "body_ids": sorted({p["actor"] for p in phases}), "per_stance_m": {k: quantiles(k) for k in ("shoe", "ball", "root", "shoe_path", "ball_path", "root_path")},
            "stance_frames": quantiles("frames"), "one_frame_stances": sum(p["frames"] == 1 for p in phases),
            "phases": phases}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    staging = commands.add_parser("stage")
    staging.add_argument("manifest", type=Path)
    staging.add_argument("out", type=Path)
    capture = commands.add_parser("record")
    for name in ("manifest", "out", "server", "client", "key"):
        capture.add_argument("--" + name, type=Path, required=True)
    capture.add_argument("--plain", action="store_true", help="display untonemapped radiance")
    capture.add_argument("--seconds", type=int, default=20)
    capture.add_argument("--port", type=int, default=27882)
    scoring = commands.add_parser("score")
    scoring.add_argument("trace", type=Path)
    scoring.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if args.command == "stage":
        stage(args.manifest, args.out)
    elif args.command == "record":
        record(args)
    else:
        check_metric()
        report = score(args.trace)
        print(json.dumps(report, indent=2))
        if args.check:
            assert report["complete_visible_stances"] >= 20 and len(report["body_ids"]) == 2
            assert report["per_stance_m"]["root"]["p95"] > 0.03, "rigid-to-body control failed to move"
            assert report["per_stance_m"]["shoe_path"]["p95"] < 0.03, "visible planted shoe path exceeds the Q11 target"
