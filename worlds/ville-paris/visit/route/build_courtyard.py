# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Author a pass-through entrance and courtyard floor in the mapped Grenelle building."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import sys
import tempfile

import numpy as np
from shapely import constrained_delaunay_triangles, get_parts
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

from build_route import add_mesh, local
from correct_surfaces import Glb, node_parts, read_array

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
from visit_bundle import copy_visit_manifest, encoded, grid_files, immutable

BUILDING = "BATIMENT0000000241922939"
STREET = "TRONROUT0000000330588197"
FLOOR = 0.12
HEADROOM = 2.75
HALF_WIDTH = 1.0


def layout(block, route):
    features = {f["id"]: f for f in block["features"]}

    def footprint(feature):
        geometry = feature["geometry"]
        (rings,) = (
            geometry["coordinates"]
            if geometry["type"] == "MultiPolygon"
            else [geometry["coordinates"]]
        )
        return Polygon(
            [local(p) for p in rings[0]], [[local(p) for p in r] for r in rings[1:]]
        )

    building = footprint(features[BUILDING])
    (ring,) = building.interiors
    court = Polygon(ring)
    centre = np.array(court.representative_point().coords[0])
    # The southwest street-facing wall in the archived footprint spans these two vertices.
    outer = np.asarray(building.exterior.coords)
    gate = (outer[7] + outer[8]) / 2
    direction = (centre - gate) / np.linalg.norm(centre - gate)
    lateral = np.array([-direction[1], direction[0]])
    street = LineString([local(p) for p in features[STREET]["geometry"]["coordinates"]])
    road_stop = street.interpolate(street.project(Point(gate)))
    coords = list(street.coords)
    approach = [
        route["route"][4]["xz"],
        coords[-1],
        coords[-2],
        list(road_stop.coords[0]),
    ]
    # A short modelled pavement joins the traffic axis to the authored entrance.
    start = gate - 1.5 * direction
    approach += [start.tolist(), centre.tolist()]
    line = LineString(approach)
    path = line.buffer(HALF_WIDTH, cap_style="flat", join_style="mitre")
    incoming = LineString([start, centre])
    passage = incoming.buffer(HALF_WIDTH, cap_style="flat")
    through = passage.intersection(building)
    if (
        through.geom_type != "Polygon"
        or not 4 < through.area < 40
        or not court.contains(Point(centre).buffer(0.32))
    ):
        raise ValueError(
            "the authored entrance does not cross this footprint into its courtyard"
        )
    for other in features.values():
        if other["properties"].get("layer") == "batiment" and other["id"] != BUILDING:
            if path.intersection(footprint(other)).area > 1e-5:
                raise ValueError(f"approach crosses another building: {other['id']}")
    return court, centre, start, direction, lateral, through, line, path


def split_polygon(polygon, normal, threshold):
    """Keep the winding and interpolate vertices where a triangle crosses a clipping plane."""
    inside, outside = [], []
    for a, b in zip(polygon, polygon[1:] + polygon[:1], strict=True):
        da, db = np.dot(a, normal) - threshold, np.dot(b, normal) - threshold
        (inside if da >= 0 else outside).append(a)
        if (da < 0) != (db < 0):
            intersect = a + (b - a) * (da / (da - db))
            inside.append(intersect)
            outside.append(intersect)
    return inside, outside


def make_part(triangles):
    vertices, normals = [], []
    for tri in triangles:
        a, b, c = tri
        n = np.cross(b - a, c - a)
        norm = np.linalg.norm(n)
        if norm < 1e-9:
            continue
        vertices.extend(tri)
        normals.extend([n / norm] * 3)
    return vertices, normals, list(range(len(vertices)))


def open_walls(scene, start, centre, direction, lateral):
    primitives = node_parts(scene, "collider/" + BUILDING)
    (part,) = primitives
    if set(part["attributes"]) != {"POSITION", "NORMAL"}:
        raise ValueError("expected a plain mapped building")
    xyz = read_array(scene, part["attributes"]["POSITION"])
    axis = np.array([direction[0], 0, direction[1]])
    side = np.array([lateral[0], 0, lateral[1]])
    base = np.array([start[0], 0, start[1]])
    planes = [
        (axis, axis @ base),
        (-axis, -(direction @ centre)),
        (side, side @ base - HALF_WIDTH),
        (-side, -side @ base - HALF_WIDTH),
        (np.array([0, 1, 0]), -0.3),
        (np.array([0, -1, 0]), -(FLOOR + HEADROOM)),
    ]
    kept = []
    for indices in read_array(scene, part["indices"]).reshape(-1, 3):
        triangle = list(xyz[indices].astype(float))
        if any(all(np.dot(v, n) < k for v in triangle) for n, k in planes):
            kept.append(triangle)
            continue
        remainder = triangle
        for normal, cut in planes:
            remainder, kept_poly = split_polygon(remainder, normal, cut)
            kept.extend(
                [kept_poly[0], kept_poly[j], kept_poly[j + 1]]
                for j in range(1, len(kept_poly) - 1)
            )
            if len(remainder) < 3:
                break
    points, normals, indices = make_part(kept)
    part.update(
        attributes={
            "POSITION": scene.accessor(points, "VEC3", 5126, True),
            "NORMAL": scene.accessor(normals, "VEC3", 5126),
        },
        indices=scene.accessor(indices, "SCALAR", 5123),
    )


def surface(polygon, elevation, up=True):
    triangles = []
    for tri in get_parts(constrained_delaunay_triangles(polygon)):
        points = np.array(
            [[x, elevation(x, z), z] for x, z in list(tri.exterior.coords)[:3]]
        )
        if (np.cross(points[1] - points[0], points[2] - points[0])[1] > 0) != up:
            points = points[::-1]
        triangles.append(points)
    return triangles


def add_court(scene, route, block, dressed=False):
    court, centre, start, direction, lateral, through, line, path = layout(block, route)
    open_walls(scene, start, centre, direction, lateral)

    def material(name, colour):
        materials = scene.doc["materials"]
        materials.append(
            dict(
                name=name,
                doubleSided=True,
                pbrMetallicRoughness=dict(
                    baseColorFactor=[*colour, 1], metallicFactor=0, roughnessFactor=0.94
                ),
            )
        )
        return len(materials) - 1

    paving = material("Authored limestone paving", [0.51, 0.45, 0.35])
    plaster = material("Authored passage limewash", [0.68, 0.61, 0.48])
    # Match the original quay at the turn, then rise gently to the authored floor datum.
    entrance_y = route["route"][4]["y"]

    def paving_y(x, z):
        return entrance_y + (FLOOR - entrance_y) * min(
            1, line.project(Point(x, z)) / 20
        )

    pavement = unary_union([path, court])
    name = "courtyard-floor"
    add_mesh(
        scene,
        "collider/" + name,
        {paving: make_part(surface(pavement, paving_y))},
        dict(sourceId=BUILDING, authored=True),
    )
    shell = surface(through, lambda x, z: FLOOR + HEADROOM, up=False)
    for a, b in zip(
        list(through.exterior.coords)[:-1],
        list(through.exterior.coords)[1:],
        strict=True,
    ):
        # Only the cut faces need lining. Leave both ends of the passage open.
        sides = [(np.array(p) - start) @ lateral for p in [a, b]]
        if not any(
            all(abs(s - side) < 1e-6 for s in sides)
            for side in (-HALF_WIDTH, HALF_WIDTH)
        ):
            continue
        low_a, low_b = np.array([a[0], FLOOR, a[1]]), np.array([b[0], FLOOR, b[1]])
        rise = np.array([0, HEADROOM, 0])
        shell.extend(
            [[low_a, low_b, low_b + rise], [low_a, low_b + rise, low_a + rise]]
        )
    add_mesh(
        scene,
        "collider/courtyard-passage",
        {plaster: make_part(shell)},
        dict(sourceId=BUILDING, authored=True),
    )
    recipe = dict(
        version=1,
        building=BUILDING,
        street=STREET,
        support_id=name,
        arrival_xz=centre.tolist(),
        route_xz=[list(p) for p in line.coords],
        courtyard_area_m2=court.area,
        passy_xz=(
            np.array(route["route"][0]["xz"])
            - 200 * np.array(route["bridge_direction_xz"])
        ).tolist(),
        authored_clear_width_m=2 * HALF_WIDTH,
        authored_headroom_m=HEADROOM,
    )
    if dressed:
        from courtyard_dressing import dress

        recipe["dressing"] = dress(scene, BUILDING, court, through, start, direction, line, FLOOR, HEADROOM)
    return recipe


def cook(source, output, dressed=False, footstep_materials=False):
    manifest = copy_visit_manifest(source, output)
    files = manifest["files"]

    def read(role):
        return (output / files[role]["path"]).read_bytes()

    route = json.loads(read("route"))
    old_contact = json.loads(read("contact"))
    old_contact_digest = files["contact"]["sha256"]
    if (
        route["scene_sha256"] != old_contact["scene_sha256"]
        or route["scene_sha256"] != files["visual"]["sha256"]
    ):
        raise ValueError("visit geometry revisions differ")
    if "courtyard" in files or "descent" in files:
        raise ValueError(
            "expected the single-level Grenelle visit before courtyard authoring"
        )
    map_bytes = (HERE.parent / "reference/block.geojson").read_bytes()
    scene = Glb(output / files["visual"]["path"])
    recipe = add_court(scene, route, json.loads(map_bytes), dressed)
    recipe.update(
        source_visual_sha256=files["visual"]["sha256"],
        map_sha256=hashlib.sha256(map_bytes).hexdigest(),
    )
    with tempfile.TemporaryDirectory() as temp:
        glb = Path(temp) / "courtyard.glb"
        scene.write(glb)
        files["visual"] = immutable(output, "objects", ".glb", glb.read_bytes())
        from pack_contact import collision_shapes

        shapes, digest = collision_shapes(glb, footstep_materials=footstep_materials)
        if digest != files["visual"]["sha256"]:
            raise ValueError("collision extraction differs from the published scene")
    contact = dict(scene_sha256=files["visual"]["sha256"], shapes=shapes)
    files["contact"] = immutable(output, "objects", ".json", encoded(contact))
    route["scene_sha256"] = files["visual"]["sha256"]
    route["support_ids"] = [*route["support_ids"], recipe["support_id"]]
    files["route"] = immutable(output, "objects", ".json", encoded(route))
    header = json.loads(read("walkHeader"))
    grid, _ = grid_files(output, files, route, read("contact"), full_support=True)
    wide = json.loads((output / grid["walkHeader"]["path"]).read_bytes())
    header.update({k: wide[k] for k in ["cell", "columns", "rows", "origin"]})
    files["walkHeader"] = immutable(output, "objects", ".json", encoded(header))
    files["walkHeights"] = grid["walkHeights"]
    if "bollard" in files:
        bollard = json.loads(read("bollard"))
        road = lambda data: next(
            s for s in data["shapes"] if s["name"] == "collider/road"
        )
        if bollard["contact_sha256"] != old_contact_digest:
            raise ValueError("bollard does not identify the input contact")
        previous = road(old_contact).copy()
        if footstep_materials:
            previous.setdefault("footstepMaterial", road(contact)["footstepMaterial"])
        if road(contact) != previous:
            raise ValueError("the bollard road mesh changed")
        bollard["contact_sha256"] = files["contact"]["sha256"]
        files["bollard"] = immutable(output, "objects", ".json", encoded(bollard))
    files["courtyard"] = immutable(output, "objects", ".json", encoded(recipe))
    return output / immutable(output, "manifests", ".json", encoded(manifest))["path"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ["source", "output"]:
        parser.add_argument(field, type=Path)
    parser.add_argument("--dressed", action="store_true", help="Add authored visual finishes to the courtyard")
    parser.add_argument("--footstep-materials", action="store_true", help="Publish the acoustic finish of the road and courtyard floor")
    args = parser.parse_args()
    print(cook(args.source, args.output, args.dressed, args.footstep_materials))
