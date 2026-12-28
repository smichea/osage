# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Export the route's active collision nodes for the independent browser physics request."""
import argparse
import json
from pathlib import Path
import runpy
import sys

WORLD = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(WORLD))
import paging_affine


# These are authored bindings on the Grenelle supports. The source primitive must
# still carry its declared finish before the acoustic property can be published.
FOOTSTEP_FINISHES = {
    "collider/road": ("tarmac", "asphalt"),
    "collider/courtyard-floor": ("Authored limestone paving", "paving"),
}


def collision_shapes(glb, *, footstep_materials=False):
    cooker = runpy.run_path(str(WORLD / "cook-pages.py"))
    doc, meshes, digest = cooker["source"](glb)
    shapes = []
    for index, (_, matrix) in paging_affine.world_placements(doc).items():
        node = doc["nodes"][index]
        if "passyWalk" in node.get("extras", {}):
            if __package__:
                from .passy_contact import street_contacts
            else:
                from passy_contact import street_contacts
            part, = meshes[node["mesh"]]
            shapes.extend(street_contacts(node["name"], node["extras"], part,
                                          lambda p: tuple(paging_affine.apply(matrix, p))))
            continue
        if not node.get("name", "").startswith("collider/"):
            continue
        positions, indices = [], []
        for part in meshes[node["mesh"]]:
            indices.extend(len(positions) + i for i in part.indices)
            positions.extend(paging_affine.apply(matrix, p) for p in part.positions)
        shape = dict(name=node["name"], positions=[v for p in positions for v in p], indices=indices)
        binding = FOOTSTEP_FINISHES.get(node["name"])
        if footstep_materials and binding:
            finish, sound = binding
            names = {doc["materials"][part.material].get("name") for part in meshes[node["mesh"]]}
            if names != {finish}:
                raise ValueError(f"{node['name']} requires {finish!r} on every collision primitive, got {names}")
            shape["footstepMaterial"] = sound
        shapes.append(shape)
    required = {"collider/road", "collider/rail", "collider/quay"}
    if not required.issubset(x["name"] for x in shapes):
        raise ValueError("Missing route supports")
    return shapes, digest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    out = parser.parse_args().out
    glb = out / "route.glb"
    shapes, digest = collision_shapes(glb)
    if json.loads((out / "route-path.json").read_text())["scene_sha256"] != digest:
        raise ValueError("Route and scene revisions differ")
    data = dict(scene_sha256=digest, shapes=shapes)
    (out / "contact.json").write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    print(len(shapes), "colliders;", sum(len(s["indices"])//3 for s in shapes), "triangles")


if __name__ == "__main__":
    main()
