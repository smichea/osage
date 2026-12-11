#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare the complete standing surfaces and baked visual clearance of a plain/dressed visit pair."""

import argparse
import hashlib
import json
import math
import runpy
from pathlib import Path

from pilot_scene import read_manifest
from shapely.geometry import LineString, Polygon
from visit.route.pack_contact import collision_shapes

HERE = Path(__file__).resolve().parent


def audit(plain, dressed):
    roots = [path.parents[1] for path in (plain, dressed)]
    left, right = map(read_manifest, (plain, dressed))
    if any(left[key] != right[key] for key in left if key != "files") or set(left["files"]) != set(
        right["files"]
    ):
        raise ValueError("different visit frames, headers or roles")
    records = [left["files"], right["files"]]
    changed = {key for key in records[0] if records[0][key] != records[1][key]}
    if changed != {"visual", "contact", "courtyard", "route", "bollard"}:
        raise ValueError(f"unexpected changed roles: {sorted(changed)}")

    def verified(i, role):
        item = records[i][role]
        path = roots[i] / item["path"]
        if (
            item["path"] != f"objects/{item['sha256']}{path.suffix}"
            or path.stat().st_size != item["bytes"]
            or hashlib.sha256(path.read_bytes()).hexdigest() != item["sha256"]
        ):
            raise ValueError(f"invalid object for {role}")
        return path

    def pair(role):
        return [json.loads(verified(i, role).read_bytes()) for i in range(2)]

    for role in ("walkHeader", "walkHeights", "door", "bollardModel"):
        for i in range(2):
            verified(i, role)
    contacts = pair("contact")
    for i in range(2):
        tagged = any("footstepMaterial" in s for s in contacts[i]["shapes"])
        extracted, digest = collision_shapes(verified(i, "visual"), footstep_materials=tagged)
        if digest != contacts[i]["scene_sha256"] or extracted != contacts[i]["shapes"]:
            raise ValueError("the served colliders differ from the active visual scene")
    if contacts[0]["shapes"] != contacts[1]["shapes"]:
        raise ValueError("dressing changed a collider identifier, vertex, index or order")
    for role, key, parent in (("route", "scene_sha256", "visual"), ("bollard", "contact_sha256", "contact")):
        a, b = pair(role)
        if [a.pop(key), b.pop(key)] != [row[parent]["sha256"] for row in records] or a != b:
            raise ValueError(f"dressing changed the {role} recipe")
    bare, finished = pair("courtyard")
    provenance = finished.pop("dressing")
    if bare != finished or not provenance["authoring"] or provenance["building"] != bare["building"]:
        raise ValueError("courtyard provenance or control points differ")
    active = LineString(bare["route_xz"])
    vis = verified(1, "visual")
    doc, meshes, _, textures = runpy.run_path(str(HERE / "cook-pages.py"))["source"](vis, with_textures=True)
    texture_hashes = {}
    names = {}
    low_clearance = math.inf
    floor_height = None
    for n in doc["nodes"]:
        if n.get("name") == "collider/courtyard-passage":
            floor_height = min(p[1] for part in meshes[n["mesh"]] for p in part.positions)
    if floor_height is None:
        raise ValueError("expected authored passage")
    # Both assemblies are root nodes authored in scene metres. Reject any other placement.
    for index in doc["scenes"][doc.get("scene", 0)]["nodes"]:
        n = doc["nodes"][index]
        role = {"collider/courtyard-floor": "paving", "collider/courtyard-passage": "lining"}.get(
            n.get("name")
        )
        if role:
            (part,) = meshes[n["mesh"]]
            binding = textures.binding(part.material)
            if not binding or "TEXCOORD_0" not in part.channels:
                raise ValueError(f"{role} lacks its mapped texture")
            texture_hashes[role] = textures.bitmap(doc["textures"][binding["index"]]["source"]).sha256
        if not n.get("name", "").startswith("furnish/"):
            continue
        if any(key in n for key in ("translation", "rotation", "scale", "matrix")) or n["extras"] != {
            "sourceId": bare["building"],
            "authored": True,
        }:
            raise ValueError("unknown placement or provenance for dressing")
        tris = 0
        for part in meshes[n["mesh"]]:
            for inds in zip(*[iter(part.indices)] * 3, strict=True):
                vertices = [part.positions[j] for j in inds]
                if min(p[1] for p in vertices) < floor_height + 1.8:
                    projection = Polygon([(p[0], p[2]) for p in vertices])
                    low_clearance = min(low_clearance, active.distance(projection.convex_hull))
                tris += 1
        names[n["name"]] = tris
    if texture_hashes != provenance["texture_sha256"] or set(names) != {
        "furnish/porte-cochere",
        "furnish/courtyard-casements",
    }:
        raise ValueError("dressing assemblies or embedded finishes differ from the recipe")
    if not math.isfinite(low_clearance) or low_clearance < 0.34:
        raise ValueError("dressed meshes lack the required walker clearance")
    return {
        "plain": plain.stem,
        "dressed": dressed.stem,
        "changed_roles": sorted(changed),
        "glb_bytes": [row["visual"]["bytes"] for row in records],
        "physical_shapes": len(contacts[0]["shapes"]),
        "physical_triangles": sum(len(s["indices"]) // 3 for s in contacts[0]["shapes"]),
        "dressing_triangles": names,
        "visual_minimum_low_trim_to_walk_m": low_clearance,
        "building": bare["building"],
        "windows": provenance["windows"],
        "texture_sha256": texture_hashes,
    }


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("plain", type=Path)
    cli.add_argument("dressed", type=Path)
    options = cli.parse_args()
    print(json.dumps(audit(options.plain, options.dressed), indent=2, allow_nan=False))
