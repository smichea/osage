#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check the passage acoustic cells against the original floor, sidewalls and ceiling."""

import argparse
import json
import math
from pathlib import Path

from impact_geometry import difference, dot
from paging_checks import require
from pilot_scene import read_manifest
from visit_bundle import verified_size


def object_json(root, record):
    path = root / record["path"]
    require(
        path == root / "objects" / (record["sha256"] + ".json"), "invalid object path"
    )
    require(
        verified_size(path, record["sha256"], record["bytes"]) is not None,
        "object hash differs",
    )
    return json.loads(path.read_bytes())


def triangles(contact, name):
    (shape,) = [s for s in contact["shapes"] if s["name"] == name]
    points = list(zip(*[iter(shape["positions"])] * 3, strict=True))
    return [
        [points[i] for i in ids]
        for ids in zip(*[iter(shape["indices"])] * 3, strict=True)
    ]


def cross(a, b):
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]


def intersections(origin, direction, faces):
    """Positive distances along a ray, including either triangle on a shared edge."""
    hits = []
    for a, b, c in faces:
        e1, e2 = difference(b, a), difference(c, a)
        p = cross(direction, e2)
        determinant = dot(e1, p)
        if abs(determinant) < 1e-10:
            continue
        offset = difference(origin, a)
        q = cross(offset, e1)
        u, v = dot(offset, p) / determinant, dot(direction, q) / determinant
        t = dot(e2, q) / determinant
        if min(u, v, 1 - u - v) >= -1e-8 and t > 0:
            hits.append(t)
    return hits


def measure(manifest, original):
    files = read_manifest(manifest)["files"]
    source_files = read_manifest(original)["files"]
    recipe = object_json(manifest.parents[1], files["doorAcoustics"])
    require(recipe["source_manifest_sha256"] == original.stem, "wrong source scene")
    require(files["contact"] == source_files["contact"], "contact mesh changed")
    contact = object_json(original.parents[1], source_files["contact"])
    walls = triangles(contact, "collider/courtyard-passage")
    floor = triangles(contact, "collider/courtyard-floor")
    source, listener = recipe["source_m"], recipe["listener_m"]
    middle = [(a + b) / 2 for a, b in zip(source, listener, strict=True)]
    distances = {}
    for room, point, label in [
        (recipe["rooms"][0], source, "source"),
        (recipe["rooms"][1], listener, "listener"),
        (recipe["rooms"][0], middle, "threshold"),
    ]:
        angle = math.radians(room["yaw_deg"])
        right = (math.cos(angle), 0.0, -math.sin(angle))
        forward = (math.sin(angle), 0.0, math.cos(angle))
        v = difference(point, room["origin_m"])
        x, y, z = dot(v, right), v[1], dot(v, forward)
        low, high = room["bounds_m"]
        require(
            low[0] < x < high[0] and low[1] < y < high[1], "endpoint outside its cell"
        )
        if label == "threshold":
            require(
                abs(z - high[2]) < 0.001, "threshold falls outside the shared cell face"
            )
        else:
            require(low[2] < z < high[2], "endpoint outside its cell depth")
        distances[label] = {}
        for side, mesh, direction, expected in [
            ("right", walls, right, high[0] - x),
            ("left", walls, [-e for e in right], x - low[0]),
            ("ceiling", walls, (0, 1, 0), high[1] - y),
            ("floor", floor, (0, -1, 0), y - low[1]),
        ]:
            hits = intersections(point, direction, mesh)
            require(
                hits and abs(min(hits) - expected) <= 0.002,
                f"{label}: {side} misses the mapped surface",
            )
            distances[label][side] = {
                "distance_m": min(hits),
                "error_m": min(hits) - expected,
            }

    direction = difference(listener, source)
    panels = dict(portal=recipe["portal"]["corners_m"], **recipe["panel_corners_m"])
    for state, corners in panels.items():
        a, b, c, d = corners
        hits = intersections(source, direction, [(a, b, c), (a, c, d)])
        fractions = [t for t in hits if t < 1]
        if state == "open":
            require(not fractions, "open leaf obstructs the direct path")
        else:
            require(
                fractions and all(abs(t - 0.5) < 0.001 for t in fractions),
                f"{state} misses the path midpoint",
            )
    return {
        "manifest": manifest.stem,
        "original": original.stem,
        "contact": files["contact"]["sha256"],
        "separation_m": math.dist(source, listener),
        "measured": distances,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("original", type=Path)
    args = parser.parse_args()
    print(json.dumps(measure(args.manifest, args.original), indent=2, allow_nan=False))
