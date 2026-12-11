#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Add a single bridge departure to a verified Grenelle visit, retaining all original roles."""

import argparse
import json
import math
from pathlib import Path

from visit_bundle import copy_visit_manifest, encoded, immutable


def cook(source, output, surface):
    manifest = copy_visit_manifest(source, output)
    files = manifest["files"]
    route, contact = (json.loads((output / files[key]["path"]).read_bytes()) for key in ("route", "contact"))
    if route["scene_sha256"] != contact["scene_sha256"] or not any(s["name"] == "collider/road" for s in contact["shapes"]):
        raise ValueError("missing matching road support")
    start, end = (point["xz"] for point in route["route"][:2])
    delta = [b - a for a, b in zip(start, end, strict=True)]
    length = math.hypot(*delta)
    if not math.isfinite(length) or length < 5:
        raise ValueError("bridge departure is shorter than the spawn offset")
    forward = [v / length for v in delta]
    course = dict(version=1, id="grenelle-bridge-car", collider="collider/road", surface=surface,
                  spawn_xz=[p + 5 * d for p, d in zip(start, forward, strict=True)], forward_xz=forward)
    files["roadVehicle"] = immutable(output, "objects", ".json", encoded(course))
    return output / immutable(output, "manifests", ".json", encoded(manifest))["path"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--surface", choices=["dry-asphalt", "wet-asphalt"], default="dry-asphalt")
    args = parser.parse_args()
    print(cook(args.source, args.output, args.surface))
