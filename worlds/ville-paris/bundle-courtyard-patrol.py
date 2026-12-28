#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Move the last district patrol to the authored entrance of the mapped Grenelle courtyard."""

import argparse
import json
import math
from pathlib import Path

from visit_bundle import copy_visit_manifest, encoded, immutable


def build(source, output):
    manifest = copy_visit_manifest(source, output)
    files = manifest["files"]

    def read(role):
        return json.loads((output / files[role]["path"]).read_bytes())

    if "districtWalkers" not in files or "courtyardPatrol" in files:
        raise ValueError("expected a populated visit before courtyard patrol placement")
    court = read("courtyard")
    header = read("walkHeader")
    patrols = header["patrols"]
    if len(patrols) != 32 or court["version"] != 1:
        raise ValueError(
            "expected the 32 district patrols and the mapped courtyard approach"
        )
    ends = court["route_xz"][-2:]
    if len(ends) != 2 or ends[1] != court["arrival_xz"] or not math.dist(*ends) > 0:
        raise ValueError("missing exterior-to-interior passage segment")
    index = len(patrols) - 1
    patrol = patrols[index]
    if not 0 < 2 * patrol["collision_radius_m"] < court["authored_clear_width_m"]:
        raise ValueError("the existing district walker needs a wider passage")
    patrol["ends"] = ends
    files["walkHeader"] = immutable(output, "objects", ".json", encoded(header))
    receipt = {
        "version": 1,
        "patrol_index": index,
        "source_manifest_sha256": source.stem,
        "courtyard_sha256": files["courtyard"]["sha256"],
    }
    files["courtyardPatrol"] = immutable(output, "objects", ".json", encoded(receipt))
    return output / immutable(output, "manifests", ".json", encoded(manifest))["path"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source_manifest", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    print(build(args.source_manifest, args.output))
