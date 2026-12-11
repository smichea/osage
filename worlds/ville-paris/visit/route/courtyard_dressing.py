# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Original courtyard finishes fitted to the mapped ring and the authored portal."""

import hashlib
import itertools
import math
from collections import defaultdict

import cv2
import numpy as np
from build_route import add_mesh
from correct_surfaces import node_parts, read_array
from shapely.geometry import Point

PALETTE = {
    "limestone": (0.65, 0.53, 0.36),
    "keystone": (0.83, 0.71, 0.52),
    "ochre": (0.40, 0.25, 0.12),
    "shadow": (0.045, 0.038, 0.032),
    "glass": (0.17, 0.28, 0.32),
    "paint": (0.12, 0.24, 0.19),
    "sage": (0.26, 0.36, 0.27),
    "wood": (0.28, 0.15, 0.078),
    "iron": (0.056, 0.061, 0.058),
    "terracotta": (0.45, 0.17, 0.084),
    "foliage": (0.13, 0.26, 0.093),
    "flower": (0.59, 0.11, 0.093),
    "linen": (0.74, 0.65, 0.48),
    "brass": (0.37, 0.24, 0.10),
}


def texture(scene, name, brick):
    # One repeat contains four staggered courses, each with four pavers. UVs are metric.
    y, x = np.indices((256, 256))
    height, width = 64, 64
    row = y // height
    sx = (x + (row % 2) * 32) % 256
    col = sx // width
    edge = np.minimum.reduce([sx % width, width - 1 - sx % width, y % height, height - 1 - y % height])
    tint = ((row * 11 + col * 7 + row * col * 3) % 13) - 6
    grain = ((x * 17 + y * 43 + (x * y) % 19) % 11) - 5
    colour = np.array([185, 155, 128] if brick else [168, 155, 137])
    rgb = colour + tint[:, :, None] * 1.5 + grain[:, :, None] * 0.85
    seam = np.array([218, 200, 168] if brick else [99, 96, 87])
    rgb = np.where((edge < 2)[:, :, None], seam + grain[:, :, None], rgb)
    rgb = np.where((edge == 2)[:, :, None], rgb * (1.10 if brick else 1.12), rgb)
    ok, image = cv2.imencode(".png", np.clip(rgb, 0, 255).astype(np.uint8)[:, :, ::-1])
    if not ok:
        raise ValueError("could not encode courtyard material")
    data = image.tobytes()
    images = scene.doc.setdefault("images", [])
    images.append({"name": name, "bufferView": scene.view(data), "mimeType": "image/png"})
    textures = scene.doc.setdefault("textures", [])
    textures.append({"name": name, "source": len(images) - 1})
    return len(textures) - 1, hashlib.sha256(data).hexdigest()


def finish(scene, name, brick, direction):
    (part,) = node_parts(scene, name)
    tex, digest = texture(scene, "Lime joints" if brick else "Courtyard setts", brick)
    pos = read_array(scene, part["attributes"]["POSITION"])
    norm = read_array(scene, part["attributes"]["NORMAL"])
    side = np.array([-direction[1], direction[0]])
    floor_uv = np.column_stack((pos[:, [0, 2]] @ direction / 1.28, pos[:, [0, 2]] @ side / 0.64))
    if brick:
        wall_uv = np.column_stack((pos[:, [0, 2]] @ direction / 1.20, pos[:, 1] / 0.36))
        uv = np.where((abs(norm[:, 1]) < 0.5)[:, None], wall_uv, floor_uv)
    else:
        uv = floor_uv
    part["attributes"]["TEXCOORD_0"] = scene.accessor(uv, "VEC2", 5126)
    pbr = scene.doc["materials"][part["material"]]["pbrMetallicRoughness"]
    pbr.update(baseColorFactor=[1, 1, 1, 1], baseColorTexture={"index": tex})
    return digest


class Trim:
    """Collect bevel-free solids by finish in wall-space, then emit a single glTF mesh per assembly."""

    def __init__(self, scene, materials, line, floor):
        self.scene, self.materials, self.line, self.floor = scene, materials, line, floor
        self.parts = defaultdict(lambda: ([], [], []))
        self.count = 0
        self.clearance = math.inf

    def box(self, origin, axis, normal, x, y, width, height, depth, material, lift=0):
        uv = [(x, lift), (x + width, lift), (x + width, lift + depth), (x, lift + depth)]
        foot = [origin + axis * a + normal * b for a, b in uv]
        if y < self.floor + 1.8:
            from shapely.geometry import Polygon

            self.clearance = min(self.clearance, self.line.distance(Polygon(foot)))
        v = [np.array([p[0], level, p[1]]) for level in (y, y + height) for p in foot]
        pts, normals, indices = self.parts[material]
        for face in [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]:
            a, b, c, d = (v[i] for i in face)
            n = np.cross(b - a, c - a)
            if n @ (a - np.mean(v, axis=0)) < 0:
                b, d = d, b
                n = -n
            n /= np.linalg.norm(n)
            start = len(pts)
            pts.extend([a, b, c, d])
            normals.extend([n] * 4)
            indices.extend(start + i for i in (0, 1, 2, 0, 2, 3))
        self.count += 1

    def export(self, name, building):
        if self.clearance < 0.34:
            raise ValueError(f"{name} projects into the walked capsule: {self.clearance:.3f} m")
        add_mesh(
            self.scene,
            "furnish/" + name,
            {self.materials[m]: part for m, part in self.parts.items()},
            {"authored": True, "sourceId": building},
        )
        return {
            "solids": self.count,
            "triangles": 12 * self.count,
            "minimum_low_trim_to_route_m": None if math.isinf(self.clearance) else self.clearance,
        }


def window(trim, anchor, axis, normal, sill, width, flowers):
    def box(x, y, w, h, d, material, lift=0.015):
        trim.box(anchor, axis, normal, x, sill + y, w, h, d, material, lift)

    # Recess, stone jambs and drip sill, paired casements and painted louvred shutters.
    half = width / 2
    box(-half - 0.085, -0.07, width + 0.17, 1.42, 0.024, "limestone")
    box(-half, 0, width, 1.27, 0.018, "shadow", 0.043)
    box(-half + 0.047, 0.045, width - 0.094, 1.18, 0.013, "glass", 0.064)
    box(-0.023, 0.045, 0.046, 1.18, 0.016, "linen", 0.079)
    box(-half + 0.045, 0.49, width - 0.09, 0.039, 0.015, "linen", 0.079)
    box(-half + 0.045, 0.87, width - 0.09, 0.028, 0.015, "linen", 0.079)
    box(-half - 0.105, -0.105, width + 0.21, 0.085, 0.13, "keystone")
    box(-half - 0.08, 1.27, width + 0.16, 0.095, 0.069, "keystone")
    for hand in (-1, 1):
        left = -half - width * 0.30 - 0.10 if hand < 0 else half + 0.10
        wide = width * 0.30
        box(left, 0, wide, 1.27, 0.035, "paint", 0.025)
        for i in range(9):
            box(left + 0.023, 0.095 + i * 0.13, wide - 0.046, 0.065, 0.022, "sage", 0.063)
    if flowers:
        box(-half * 0.80, -0.005, width * 0.80, 0.15, 0.17, "terracotta", 0.105)
        for i in range(5):
            off = width * (i - 2) * 0.135
            box(off - 0.049, 0.137, 0.098, 0.09 + 0.023 * (i % 2), 0.084, "foliage", 0.122)
            box(off - 0.019, 0.207 + 0.023 * (i % 2), 0.038, 0.038, 0.03, "flower", 0.157)


def dress(scene, building, court, through, start, direction, line, floor, headroom):
    materials = scene.doc["materials"]
    indices = {}
    for name, colour in PALETTE.items():
        indices[name] = len(materials)
        materials.append(
            {
                "name": "Courtyard " + name,
                "doubleSided": True,
                "pbrMetallicRoughness": {
                    "baseColorFactor": [*colour, 1],
                    "roughnessFactor": 0.32 if name == "glass" else 0.83,
                    "metallicFactor": 0.48 if name in ("iron", "brass") else 0,
                },
            }
        )
    digests = {
        "paving": finish(scene, "collider/courtyard-floor", False, direction),
        "lining": finish(scene, "collider/courtyard-passage", True, direction),
    }
    trim = Trim(scene, indices, line, floor)
    edges = list(zip(through.exterior.coords, list(through.exterior.coords)[1:]))
    a, b = min(edges, key=lambda e: math.dist(start, (np.array(e[0]) + e[1]) / 2))
    centre = (np.array(a) + b) / 2
    axis = (np.array(b) - a) / math.dist(a, b)
    normal = np.array([-axis[1], axis[0]])
    if normal @ direction > 0:
        normal = -normal
    hw = math.dist(a, b) / 2

    def gate(x, y, w, h, d, mat, lift=0.01):
        trim.box(centre, axis, normal, x, floor + y, w, h, d, mat, lift)

    # Rusticated jambs, alternating stretcher blocks, drip moulding and carved keystone.
    for sign in (-1, 1):
        for i in range(9):
            w = 0.32 if i % 2 else 0.40
            gate(
                -hw - w if sign < 0 else hw,
                i * headroom / 9,
                w,
                headroom / 9 - 0.012,
                0.115,
                "limestone" if i % 2 else "keystone",
            )
        for i in (0, 1):
            x = sign * (hw + 0.66)
            gate(x - 0.085, 1.99 + i * 0.25, 0.17, 0.06, 0.19, "iron")
        x = sign * (hw + 0.66)
        gate(x - 0.066, 2.05, 0.132, 0.184, 0.11, "brass", 0.048)
        gate(x - 0.039, 2.066, 0.078, 0.149, 0.015, "linen", 0.162)
    gate(-hw - 0.39, headroom + 0.002, 2 * hw + 0.78, 0.26, 0.13, "limestone")
    gate(-hw - 0.48, headroom + 0.257, 2 * hw + 0.96, 0.083, 0.17, "keystone")
    gate(-0.15, headroom + 0.003, 0.30, 0.32, 0.052, "keystone", 0.145)
    records = {"entrance": trim.export("porte-cochere", building)}
    trim = Trim(scene, indices, line, floor)
    coords = list(court.exterior.coords)
    windows = 0
    for edge, (a, b) in enumerate(itertools.pairwise(coords)):
        a, b = np.array(a), np.array(b)
        length = np.linalg.norm(b - a)
        if length < 2:
            continue
        axis = (b - a) / length
        normal = np.array([-axis[1], axis[0]])
        middle = (a + b) / 2
        if not court.covers(Point(middle + 0.03 * normal)):
            normal = -normal
        bays = max(1, int(length / 2.25))
        for storey in range(7):
            y = floor + 0.94 + storey * 3.12
            for bay in range(bays):
                anchor = a + (bay + 0.5) * length / bays * axis
                if storey == 0 and through.distance(Point(anchor)) < 1.15:
                    continue
                window(trim, anchor, axis, normal, y, 0.90, (edge + bay + storey) % 4 == 0)
                windows += 1
        # Narrow drip ledges establish floor levels even in the upwards court view.
        for storey in (1, 3, 5, 7):
            trim.box(
                a, axis, normal, 0.015, floor + storey * 3.12 - 0.13, length - 0.03, 0.091, 0.076, "limestone"
            )
    records["facades"] = trim.export("courtyard-casements", building)
    return {
        "version": 1,
        "authoring": "Original procedural Osage courtyard finish; hypothetical architectural details",
        "licence": "MIT OR Apache-2.0",
        "building": building,
        "windows": windows,
        "texture_sha256": digests,
        "assemblies": records,
    }
