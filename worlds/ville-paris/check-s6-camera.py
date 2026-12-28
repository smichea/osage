#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check the camera path against indexed visual surfaces and contact meshes without a GPU."""

import argparse
import hashlib
import json
import math
import runpy
import shutil
import struct
import subprocess
import tempfile
from pathlib import Path

import paging_affine

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--trace", action="store_true", help="save little-endian binary64 eye positions to OUTPUT.xyz")
    ap.add_argument("manifest", type=Path)
    ap.add_argument("output", type=Path)
    ap.add_argument("--node-modules", type=Path, default=ROOT / "node_modules")
    ap.add_argument(
        "--wasm",
        type=Path,
        default=ROOT
        / "target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm",
    )
    ap.add_argument(
        "--reference",
        type=Path,
        help="require the identical physical eye trajectory from a previous scene",
    )
    ap.add_argument(
        "--path-mode",
        choices=["physical", "registered-grid"],
        default="physical",
        help="replay the visit capsule or project the published itinerary onto the regional walk grid",
    )
    ap.add_argument("--camera", choices=["eyes", "follow"], default="eyes")
    ap.add_argument("--native-camera", type=Path, help="trace_walk_camera executable for paired native and browser measurements")
    args = ap.parse_args()
    raw = args.manifest.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    if digest != args.manifest.stem:
        raise ValueError("manifest digest mismatch")
    files = json.loads(raw)["files"]

    def path(role):
        rec = files[role]
        rel = Path(rec["path"])
        if rel.parent != Path("objects") or rel.stem != rec["sha256"]:
            raise ValueError(f"bad object reference for {role}")
        p = args.manifest.resolve().parents[1] / rel
        data = p.read_bytes()
        if (
            len(data) != rec["bytes"]
            or hashlib.sha256(data).hexdigest() != rec["sha256"]
        ):
            raise ValueError(f"bad {role} digest")
        return p

    source = runpy.run_path(str(HERE / "cook-pages.py"))["source"]

    def shapes(role):
        doc, meshes, _ = source(path(role))
        result = []
        for node, (_, matrix) in paging_affine.world_placements(doc).items():
            n = doc["nodes"][node]
            for i, part in enumerate(meshes[n["mesh"]] if "mesh" in n else []):
                result.append(
                    {
                        "name": n.get("name", f"node-{node}"),
                        "primitive": i,
                        "positions": [
                            v
                            for p in part.positions
                            for v in paging_affine.apply(matrix, p)
                        ],
                        "indices": part.indices,
                    }
                )
        return result

    data = {
        r: json.loads(path(r).read_bytes())
        for r in ("route", "contact", "courtyard", "walkHeader", "bollard", "door")
    }
    if (
        not data["contact"]["scene_sha256"]
        == data["route"]["scene_sha256"]
        == files["visual"]["sha256"]
    ):
        raise ValueError("unbound visual and contact scene")
    data.update(visual=shapes("visual"), post=shapes("bollardModel"), manifest=digest)
    data["walkHeader"]["heights"] = [
        None if math.isnan(h) else h
        for (h,) in struct.iter_unpack("<f", path("walkHeights").read_bytes())
    ]
    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp)
        (d / "node_modules").symlink_to(
            args.node_modules.resolve(strict=True), target_is_directory=True
        )
        (d / "package.json").write_text('{"type":"module"}')
        for name in (
            "check-s6-camera.mjs",
            "walker.js",
            "door-motion.js",
            "prediction.js",
            "bollard-motion.js",
            "bollard-pose.js",
        ):
            shutil.copyfile(HERE / "visit/route" / name, d / name)
        shutil.copyfile(HERE / "visit/door-mesh.js", d / "door-mesh.js")
        (d / "geometry.json").write_text(
            json.dumps(data, allow_nan=False, separators=(",", ":"))
        )
        cmd = [
            "node",
            str(d / "check-s6-camera.mjs"),
            str(d / "geometry.json"),
            str(args.wasm.resolve()),
            str(args.output.resolve()),
            args.path_mode,
            args.camera,
            str(args.native_camera.resolve(strict=True)) if args.native_camera else "",
        ]
        cmd.append(str(args.reference.resolve()) if args.reference else "")
        if args.trace:
            cmd.append("--trace")
        args.output.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(cmd, check=True)


if __name__ == "__main__":
    main()
