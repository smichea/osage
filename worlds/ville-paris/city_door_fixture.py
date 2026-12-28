# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Publish a test visit with its arrival between the two door probes."""
import argparse
import json
from pathlib import Path

from visit_bundle import copy_visit_manifest, encoded, immutable


def build(source, output):
    visit = copy_visit_manifest(source, output)
    files = visit["files"]

    def read(role):
        return json.loads((output / files[role]["path"]).read_bytes())

    header = read("walkHeader")
    entrance = read("doorAcoustics")
    street, court = entrance["source_m"], entrance["listener_m"]
    # Leave room for the server's 0.8 m spiral on either side.
    x, _, z = [(a + b) / 2 for a, b in zip(street, court, strict=True)]
    header["start"] = [x, entrance["rooms"][0]["origin_m"][1], z]
    files["walkHeader"] = immutable(output, "objects", ".json", encoded(header))
    return output / immutable(output, "manifests", ".json", encoded(visit))["path"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    print(build(args.source, args.output))
