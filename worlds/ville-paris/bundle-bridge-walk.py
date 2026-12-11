#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Extend a published Grenelle visit's walk grid over the entire baked road and quay."""

import argparse
import json
from pathlib import Path

from visit_bundle import copy_visit_manifest, encoded, grid_files, immutable


def cook(source, output):
    manifest = copy_visit_manifest(source, output)
    files = manifest["files"]

    def read(role):
        return (output / files[role]["path"]).read_bytes()

    route = json.loads(read("route"))
    if route["scene_sha256"] != files["visual"]["sha256"]:
        raise ValueError("route and visual revisions differ")
    header = json.loads(read("walkHeader"))
    before = read("walkHeights")
    expanded, _ = grid_files(output, files, route, read("contact"), full_support=True)
    wide = json.loads((output / expanded["walkHeader"]["path"]).read_bytes())
    after = (output / expanded["walkHeights"]["path"]).read_bytes()

    # Every existing regional cell, including holes, must retain its exact stored value.
    cell = wide["cell"]
    offsets = [
        (a - b) / cell for a, b in zip(header["origin"], wide["origin"], strict=True)
    ]
    if (
        header["cell"] != cell
        or len(offsets) != 2
        or not all(v.is_integer() and v >= 0 for v in offsets)
    ):
        raise ValueError("source walk grid is not aligned to the expanded grid")
    x, z = map(int, offsets)
    cols, rows = header["columns"], header["rows"]
    if (
        x + cols > wide["columns"]
        or z + rows > wide["rows"]
        or len(before) != 4 * cols * rows
        or len(after) != 4 * wide["columns"] * wide["rows"]
    ):
        raise ValueError("source walk grid does not fit on the expanded supports")
    for row in range(rows):
        start = 4 * ((z + row) * wide["columns"] + x)
        if (
            before[4 * row * cols : 4 * (row + 1) * cols]
            != after[start : start + 4 * cols]
        ):
            raise ValueError(f"expansion changes source walk heights at row {row}")

    # Keep spawn, authored patrols and any other header metadata from this visit.
    header.update({key: wide[key] for key in ("origin", "columns", "rows")})
    files["walkHeader"] = immutable(output, "objects", ".json", encoded(header))
    files["walkHeights"] = expanded["walkHeights"]
    return output / immutable(output, "manifests", ".json", encoded(manifest))["path"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    print(cook(args.source, args.output))
