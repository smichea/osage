#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Extend a published Grenelle visit's walk grid over the entire baked road and quay."""

import argparse
import json
from pathlib import Path

from visit_bundle import copy_visit_manifest, encoded, expand_grid, immutable


def cook(source, output):
    manifest = copy_visit_manifest(source, output)
    files = manifest["files"]

    def read(role):
        return (output / files[role]["path"]).read_bytes()

    route = json.loads(read("route"))
    if route["scene_sha256"] != files["visual"]["sha256"]:
        raise ValueError("route and visual revisions differ")
    expand_grid(output, files, route)
    return output / immutable(output, "manifests", ".json", encoded(manifest))["path"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    print(cook(args.source, args.output))
