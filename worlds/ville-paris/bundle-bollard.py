#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Place the authored cast-iron bollard on the verified road beside the start of the Grenelle walk."""

import argparse
import hashlib
import json
import math
import runpy
import tomllib
from pathlib import Path

from visit_bundle import copy_visit_manifest, encoded, immutable

HERE = Path(__file__).resolve().parent
MODEL = Path("worlds/ville-paris/fixtures/furniture/bollard.glb")


def road_height(road, x, z):
    vertices = road["positions"]
    hits = []
    for index, (ia, ib, ic) in enumerate(
        zip(*[iter(road["indices"])] * 3, strict=True)
    ):
        a, b, c = (vertices[i * 3 : i * 3 + 3] for i in (ia, ib, ic))
        bx, bz, cx, cz = b[0] - a[0], b[2] - a[2], c[0] - a[0], c[2] - a[2]
        det = bx * cz - bz * cx
        if abs(det) < 1e-10:
            continue
        u = ((x - a[0]) * cz - (z - a[2]) * cx) / det
        v = (bx * (z - a[2]) - bz * (x - a[0])) / det
        if min(u, v, 1 - u - v) >= -1e-8:
            hits.append((a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]), index))
    if not hits:
        raise ValueError("the bollard footprint leaves the verified road")
    return max(hits)


def cook(source, output):
    manifest = copy_visit_manifest(source, output)
    files = manifest["files"]

    def obj(role):
        return json.loads((output / files[role]["path"]).read_bytes())

    route, contact = obj("route"), obj("contact")
    if (
        route["scene_sha256"] != contact["scene_sha256"]
        or route["scene_sha256"] != files["visual"]["sha256"]
    ):
        raise ValueError("the walking route, contact and visual scene differ")
    (road,) = [shape for shape in contact["shapes"] if shape["name"] == "collider/road"]
    start, end = [p["xz"] for p in route["route"][:2]]
    dx, dz = (b - a for a, b in zip(start, end, strict=True))
    length = math.hypot(dx, dz)
    if not math.isfinite(length) or length < 3:
        raise ValueError("missing straight approach")
    x = start[0] + (1.8 * dx + 0.75 * dz) / length
    z = start[1] + (1.8 * dz - 0.75 * dx) / length

    repo = HERE.parents[1]
    entries = tomllib.loads((repo / "assets/manifest.toml").read_text())["asset"]
    (entry,) = [r for r in entries if r["path"] == MODEL.as_posix()]
    raw = (repo / MODEL).read_bytes()
    if hashlib.sha256(raw).hexdigest() != entry["sha256"]:
        raise ValueError("bollard differs from its asset record")
    doc, meshes, model_hash = runpy.run_path(str(HERE / "cook-pages.py"))["source"](
        repo / MODEL
    )
    (node,) = doc["nodes"]
    (part,) = meshes[node["mesh"]]
    if (
        node.get("mesh") != 0
        or not doc["asset"]["extras"].get("sculta_yup")
        or model_hash != entry["sha256"]
    ):
        raise ValueError("unexpected bollard axis or mesh")
    # For a quarter-turn about -Z, local (X,Y,Z) becomes (Y,-X,Z).
    # Find the lowest non-penetrating pivot from every actual mesh vertex in both poses.
    anchored = max(
        road_height(road, x + px, z + pz)[0] - py for px, py, pz in part.positions
    )
    detached = max(
        road_height(road, x + py, z + pz)[0] + px for px, py, pz in part.positions
    )
    spec = {
        "version": 1,
        "id": "grenelle-bollard",
        "anchor_m": [x, anchored, z],
        "model_sha256": model_hash,
        "detached_pivot_m": [x, detached, z],
        "detached_rotation_xyzw": [0, 0, -math.sqrt(0.5), math.sqrt(0.5)],
        "collider": "collider/road",
        "support_triangle": road_height(road, x, z)[1],
        "contact_sha256": files["contact"]["sha256"],
    }
    files["bollardModel"] = immutable(output, "objects", ".glb", raw)
    files["bollard"] = immutable(output, "objects", ".json", encoded(spec))
    return output / immutable(output, "manifests", ".json", encoded(manifest))["path"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    print(cook(args.source, args.output))
