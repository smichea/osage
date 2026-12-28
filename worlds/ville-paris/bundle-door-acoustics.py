#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Author a hinged door and a stationary acoustic comparison inside the mapped Grenelle passage."""

import argparse
import json
import math
import struct
from pathlib import Path

from visit_bundle import copy_visit_manifest, encoded, immutable

PASSAGE = "collider/courtyard-passage"
STREET = "grenelle-passage-street"
COURT = "grenelle-passage-court"
PANEL = "grenelle-door-panel"
PORTAL = "grenelle-passage-portal"
MATERIAL = "courtyard-timber-door"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def threshold(contact, courtyard, connected=False):
    # The archived street -> court path disambiguates which way is inward. The
    # actual support width, height and longitudinal extent come from collider faces.
    outer, inner = courtyard["route_xz"][-2:]
    distance = math.dist(outer, inner)
    require(distance > 0, "last segment of the courtyard route must have a direction")
    forward = [(b - a) / distance for a, b in zip(outer, inner, strict=True)]
    lateral = [forward[1], -forward[0]]

    def project(p, axis):
        return sum((p[i] - outer[i]) * axis[i] for i in range(2))

    support_names = [PASSAGE, "collider/" + courtyard["support_id"], "collider/" + courtyard["building"]]
    shape_names = [shape["name"] for shape in contact["shapes"]]
    require(
        all(shape_names.count(name) == 1 for name in support_names),
        "expected distinct passage, courtyard floor and building colliders",
    )
    shell = contact["shapes"][shape_names.index(PASSAGE)]
    vertices = list(zip(*[iter(shell["positions"])] * 3, strict=True))
    low = min(v[1] for v in vertices)
    high = max(v[1] for v in vertices)
    edges = []
    for ia, ib, ic in zip(*[iter(shell["indices"])] * 3, strict=True):
        face = [vertices[i] for i in (ia, ib, ic)]
        bottom = [(x, z) for x, y, z in face if abs(y - low) < 1e-5]
        if len(bottom) == 2 and any(abs(v[1] - high) < 1e-5 for v in face):
            across = [project(p, lateral) for p in bottom]
            require(abs(across[0] - across[1]) < 0.001, "wall is oblique to the passage axis")
            start, end = sorted(project(p, forward) for p in bottom)
            edges.append((sum(across) / 2, start, end))
    require(len(edges) == 2, "expected two continuous bottom edges with full-height sidewalls")
    left, right = sorted(edges)
    width = right[0] - left[0]
    height = high - low
    require(
        abs(width - courtyard["authored_clear_width_m"]) < 0.002
        and abs(height - courtyard["authored_headroom_m"]) < 0.002,
        "collider and passage dimensions disagree",
    )
    start, end = max(left[1], right[1]), min(left[2], right[2])
    depth = 1.5  # Two microphone cells, each within the common extent of both walls.
    require(end - start > 2 * depth + 0.2, "too little wall for two supported acoustic cells")
    station = start + depth + 0.1
    centre = [outer[i] + station * forward[i] + (left[0] + right[0]) / 2 * lateral[i] for i in range(2)]
    origin = [centre[0], low, centre[1]]
    yaw = math.degrees(math.atan2(forward[0], forward[1]))

    def world(x, y, z):
        return [
            centre[0] + lateral[0] * x + forward[0] * z,
            low + y,
            centre[1] + lateral[1] * x + forward[1] * z,
        ]

    def rectangle(x, y, w, h):
        return [[x, y, 0], [x + w, y, 0], [x + w, y + h, 0], [x, y + h, 0]]

    jamb, sill, header, thickness = 0.045, 0.012, 0.045, 0.045
    w, h = width - 2 * jamb, height - sill - header
    pivot = [-width / 2 + jamb, sill, 0]
    leaf = rectangle(0, 0, w, h)
    hinge = world(*pivot)
    closed = [world(pivot[0] + x, pivot[1] + y, 0) for x, y, _ in leaf]
    opened = [world(pivot[0], pivot[1] + y, x) for x, y, _ in leaf]
    portal_local = rectangle(pivot[0], pivot[1], w, h)
    rooms = [
        {
            "id": name,
            "origin_m": origin,
            "yaw_deg": yaw,
            "bounds_m": [[-width / 2, 0, z0], [width / 2, height, z1]],
        }
        for name, z0, z1 in ((STREET, -depth, 0), (COURT, 0, depth))
    ]

    def part(leaf, center, size, colour):
        return {"leaf": leaf, "center": center, "size": size, "rgb": colour}

    timber = [105, 72, 47]
    parts = [part(False, [x, h / 2, 0], [jamb, h, 0.08], timber) for x in (-jamb / 2, w + jamb / 2)]
    parts += [
        part(False, [w / 2, h + header / 2, 0], [width, header, 0.08], timber),
        part(True, [w / 2, h / 2, 0], [w, h, thickness], [129, 90, 59]),
        part(True, [w - 0.15, 1.02, -0.041], [0.18, 0.036, 0.04], [170, 145, 95]),
    ]
    door = {
        "id": "grenelle-door",
        "hinge": hinge,
        "frame_yaw_deg": yaw,
        "angle_deg": -90,
        "size": [w, h, thickness],
        "parts": parts,
        "eye": world(0, 1.65, -2.45),
        "target": world(0, 1.44, 0),
        "placement": "Authored timber door within the common overlap of the two mapped passage sidewalls.",
    }
    recipe = {
        "version": 1,
        "door_id": door["id"],
        "building_id": courtyard["building"],
        "support_shapes": support_names,
        "hinge_m": hinge,
        "closed_yaw_deg": yaw,
        "open_angle_deg": -90,
        "panel_corners_m": {"closed": closed, "open": opened},
        "material": {"id": MATERIAL, "bands_hz": [250, 1000, 4000], "transmission": [0.25, 0.04, 0.0025]},
        "source_m": world(0, 1.5, -1.05),
        "listener_m": world(0, 1.5, 1.05),
        "rooms": rooms,
        "portal": {"id": PORTAL, "rooms": [STREET, COURT], "corners_m": [world(*p) for p in portal_local]},
        "profiles": {"closed": "doorAcousticsClosed", "open": "doorAcousticsOpen"},
    }
    if connected:
        # Keep a conservative, passage-width strip up to the mapped arrival.
        mouth = end - station
        arrival = project(courtyard["arrival_xz"], forward) - station
        offset = project(courtyard["arrival_xz"], lateral) - (left[0] + right[0]) / 2
        require(arrival > mouth and abs(offset) < width / 2, "arrival outside the passage extension")
        rooms[1]["bounds_m"][1][2] = mouth
        room = {
            "id": "grenelle-court-arrival", "origin_m": origin, "yaw_deg": yaw,
            "bounds_m": [[-width / 2, 0, mouth], [width / 2, height, arrival + 0.25]],
        }
        corners = [[x, y, mouth] for x, y, _ in rectangle(-width / 2, 0, width, height)]
        recipe["exit"] = {
            "room": room, "listener_m": world(offset, 1.5, arrival),
            "portal": {"id": "grenelle-court-mouth", "rooms": [COURT, room["id"]],
                       "corners_m": [world(*p) for p in corners]},
        }
    return door, recipe, pivot, leaf, portal_local


def profile(recipe, pivot, leaf, aperture, opened):
    # All nodes share the same local frame, so the portal is exactly on both cell faces.
    def node(name, **metadata):
        return {"name": name, "extras": {"osage": {"id": name, **metadata}}}

    def rotation(deg):
        half = math.radians(deg) / 2
        return [0, math.sin(half), 0, math.cos(half)]

    root = {
        **node("grenelle-passage"),
        "translation": recipe["rooms"][0]["origin_m"],
        "rotation": rotation(recipe["closed_yaw_deg"]),
        "children": [1, 2, 3, 4],
    }
    nodes = [root, *(node(r["id"], acousticRoom={"boundsM": r["bounds_m"]}) for r in recipe["rooms"])]
    nodes.append(
        node(PORTAL, acousticPortal={"rooms": [STREET, COURT], "cornersM": aperture, "closureFraction": 0})
    )
    nodes.append(
        {
            **node(PANEL, acoustic=[{"id": PANEL, "mesh": 0, "source": "authored", "material": MATERIAL}]),
            "mesh": 0,
            "translation": pivot,
            "rotation": rotation(recipe["open_angle_deg"] if opened else 0),
        }
    )
    if "exit" in recipe:
        room, portal = recipe["exit"]["room"], recipe["exit"]["portal"]
        (x, y, z), (u, v, _) = room["bounds_m"]
        corners = [[x, y, z], [u, y, z], [u, v, z], [x, v, z]]
        root["children"].extend([len(nodes), len(nodes) + 1])
        nodes.append(node(room["id"], acousticRoom={"boundsM": room["bounds_m"]}))
        nodes.append(node(portal["id"], acousticPortal={
            "rooms": portal["rooms"], "cornersM": corners, "closureFraction": 0,
        }))
    positions = b"".join(struct.pack("<3f", *pt) for pt in leaf)
    normals = struct.pack("<3f", 0, 0, 1) * 4
    binary = positions + normals + struct.pack("<6H", 0, 1, 2, 0, 2, 3)
    doc = {
        "asset": {
            "version": "2.0",
            "extras": {
                "osageObject": {
                    "version": 1,
                    "id": "grenelle-passage",
                    "collisionMaterials": {},
                    "acousticMaterials": {
                        MATERIAL: {
                            "absorption": [0, 0, 0],
                            "transmission": recipe["material"]["transmission"],
                            "scattering": 0,
                        }
                    },
                }
            },
        },
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": nodes,
        "buffers": [{"byteLength": len(binary)}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": o, "byteLength": n, "target": t}
            for o, n, t in ((0, 48, 34962), (48, 48, 34962), (96, 12, 34963))
        ],
        "accessors": [
            {
                "bufferView": 0,
                "type": "VEC3",
                "componentType": 5126,
                "count": 4,
                "min": leaf[0],
                "max": leaf[2],
            },
            {"bufferView": 1, "type": "VEC3", "componentType": 5126, "count": 4},
            {"bufferView": 2, "type": "SCALAR", "componentType": 5123, "count": 6},
        ],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1}, "indices": 2}]}],
    }
    header = encoded(doc)
    header += b" " * (-len(header) % 4)
    return (
        struct.pack("<4sIIII", b"glTF", 2, 28 + len(header) + len(binary), len(header), 0x4E4F534A)
        + header
        + struct.pack("<II", len(binary), 0x004E4942)
        + binary
    )


def build(source, output, connected=False):
    manifest = copy_visit_manifest(source, output)
    files = manifest["files"]

    def read(role):
        return json.loads((output / files[role]["path"]).read_bytes())

    require(
        "courtyardPatrol" in files and not any(k.startswith("doorAcoustics") for k in files),
        "expected the populated Grenelle courtyard before acoustic authoring",
    )
    contact = read("contact")
    require(
        contact["scene_sha256"] == read("route")["scene_sha256"] == files["visual"]["sha256"]
        and read("bollard")["contact_sha256"] == files["contact"]["sha256"]
        and read("courtyardPatrol")["courtyard_sha256"] == files["courtyard"]["sha256"],
        "the visit refers to inconsistent contact, visual or courtyard revisions",
    )
    require(read("door")["id"] == "grenelle-door", "unknown persistent door")
    door, recipe, pivot, leaf, aperture = threshold(contact, read("courtyard"), connected)
    recipe["source_manifest_sha256"] = source.stem
    recipe["source_visual_sha256"] = files["visual"]["sha256"]
    recipe["source_contact_sha256"] = files["contact"]["sha256"]
    recipe["source_courtyard_sha256"] = files["courtyard"]["sha256"]
    recipe["source_door_sha256"] = files["door"]["sha256"]
    # Both visits can be opened from this output directory. Ordinary physical
    # content, appearance seeds and all object revisions in the input stay intact.
    immutable(output, "manifests", ".json", source.read_bytes())
    for pose, role in recipe["profiles"].items():
        files[role] = immutable(
            output, "objects", ".glb", profile(recipe, pivot, leaf, aperture, pose == "open")
        )
    files["door"] = immutable(output, "objects", ".json", encoded(door))
    recipe["door_sha256"] = files["door"]["sha256"]
    files["doorAcoustics"] = immutable(output, "objects", ".json", encoded(recipe))
    return output / immutable(output, "manifests", ".json", encoded(manifest))["path"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source_manifest", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--connected-court", action="store_true", help="Extend contact acoustics to the courtyard arrival")
    args = parser.parse_args()
    print(build(args.source_manifest, args.output, args.connected_court))
