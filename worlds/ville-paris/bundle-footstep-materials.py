#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Publish the authored road and courtyard foot-contact materials in a Grenelle visit."""
import argparse
import json
from pathlib import Path

from visit.route.pack_contact import FOOTSTEP_FINISHES, collision_shapes
from visit_bundle import copy_visit_manifest, encoded, immutable


def build(source, output):
    manifest = copy_visit_manifest(source, output)
    files = manifest["files"]

    def read(role):
        return json.loads((output / files[role]["path"]).read_bytes())

    court = read("courtyard")
    if court["support_id"] != "courtyard-floor":
        raise ValueError("expected the authored Grenelle courtyard floor")
    contact = read("contact")
    shapes, visual_digest = collision_shapes(output / files["visual"]["path"], footstep_materials=True)
    if visual_digest != contact["scene_sha256"] or visual_digest != read("route")["scene_sha256"]:
        raise ValueError("route and contact must identify the source visual")
    tagged = [s["name"] for s in shapes if "footstepMaterial" in s]
    if sorted(tagged) != sorted(FOOTSTEP_FINISHES):
        raise ValueError("expected one road and one courtyard floor")
    # The input may already carry the same explicit bindings. Reject divergent
    # geometry or metadata before repointing a contact-dependent object.
    if len(shapes) != len(contact["shapes"]):
        raise ValueError("contact shape count differs from the visual")
    for old, shape in zip(contact["shapes"], shapes, strict=True):
        expected = shape.copy()
        if "footstepMaterial" not in old:
            expected.pop("footstepMaterial", None)
        if old != expected:
            raise ValueError(f"published contact differs from source collider {shape['name']}")
    old_digest = files["contact"]["sha256"]
    contact["shapes"] = shapes
    files["contact"] = immutable(output, "objects", ".json", encoded(contact))
    if "bollard" in files:
        bollard = read("bollard")
        if bollard["contact_sha256"] != old_digest:
            raise ValueError("bollard does not identify the input contact")
        bollard["contact_sha256"] = files["contact"]["sha256"]
        files["bollard"] = immutable(output, "objects", ".json", encoded(bollard))
    return output / immutable(output, "manifests", ".json", encoded(manifest))["path"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source_manifest", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    print(build(args.source_manifest, args.output))
