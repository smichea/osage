#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Add a single bridge departure to a verified Grenelle visit, retaining all original roles."""

import argparse
import hashlib
import json
import math
from pathlib import Path

from visit_bundle import encoded, immutable, valid_digest


def cook(source, output, surface):
    data = source.read_bytes()
    if hashlib.sha256(data).hexdigest() != source.stem:
        raise ValueError("source manifest digest differs")
    manifest = json.loads(data)
    if manifest["version"] != 1 or manifest["scene"] != "grenelle-ground":
        raise ValueError("expected Grenelle visit")
    files = manifest["files"]
    for role, record in files.items():
        path = Path(record["path"])
        if not valid_digest(record["sha256"]) or path.parent != Path("objects") or path.stem != record["sha256"]:
            raise ValueError(f"invalid immutable path for {role}")
        blob = (source.parent.parent / path).read_bytes()
        if immutable(output, "objects", path.suffix, blob) != record:
            raise ValueError(f"divergent source object for {role}")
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
