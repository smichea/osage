#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check a public SDK round-trip against the archived inner ring and the actual collision triangles."""

import argparse
import hashlib
import itertools
import json
import math
import runpy
from pathlib import Path

from pilot_scene import read_manifest
from shapely.geometry import LineString, MultiPoint, Point, Polygon
from shapely.ops import unary_union

JUNCTION = runpy.run_path(str(Path(__file__).with_name("check-junction.py")))
SPEED = 1.4  # Paris walk::WALK, metres per second
TICK_HZ = 30


def require(ok, message):
    if not ok:
        raise ValueError(message)


def clip_y(points, height, side):
    out = []
    for a, b in zip(points, points[1:] + points[:1]):
        da, db = side * (a[1] - height), side * (b[1] - height)
        if da >= 0:
            out.append(a)
        if da * db < 0:
            out.append(tuple(x + da / (da - db) * (y - x) for x, y in zip(a, b)))
    return out


def clearance(contact, support, track, feet, radius, guard):
    # Clip every nearby triangle to the occupied height slab before X/Z projection.
    # In particular the ceiling and the intact upper floors do not close the doorway.
    xmin, zmin, xmax, zmax = track.bounds
    floor = []
    walls = []
    for shape in contact["shapes"]:
        verts = list(zip(*[iter(shape["positions"])] * 3, strict=True))
        for ids in zip(*[iter(shape["indices"])] * 3, strict=True):
            tri = [verts[i] for i in ids]
            if (
                all(p[0] < xmin - 3 for p in tri)
                or all(p[0] > xmax + 3 for p in tri)
                or all(p[2] < zmin - 3 for p in tri)
                or all(p[2] > zmax + 3 for p in tri)
            ):
                continue
            if shape["name"] == support:
                # The support under this final leg is the flat part of the courtyard floor.
                if all(abs(p[1] - feet) <= 0.001 for p in tri):
                    floor.append(Polygon([(p[0], p[2]) for p in tri]))
            else:
                clipped = clip_y(clip_y(tri, feet, 1), feet + 1.75, -1)
                if clipped:
                    walls.append(
                        MultiPoint([(p[0], p[2]) for p in clipped]).convex_hull
                    )
    floor = unary_union(floor)
    require(
        floor.covers(track) and walls,
        "path left the flat courtyard support or no walls were measured",
    )
    support_gap = track.distance(floor.boundary) - radius - guard
    wall_gap = track.distance(unary_union(walls)) - radius - guard
    require(
        min(support_gap, wall_gap) > 0,
        f"insufficient swept clearance: floor {support_gap:.4f} m, walls {wall_gap:.4f} m",
    )
    return {
        "support_margin_m": support_gap,
        "wall_margin_m": wall_gap,
        "checked_body_height_m": 1.75,
    }


def audit(path, source, before, after):
    manifest = read_manifest(path)
    files = manifest["files"]
    original = read_manifest(source)

    def read(role, records=files, root=path.parents[1]):
        entry = records[role]
        require(
            entry["path"] == f"objects/{entry['sha256']}.json", f"invalid {role} path"
        )
        payload = (root / entry["path"]).read_bytes()
        require(
            len(payload) == entry["bytes"]
            and hashlib.sha256(payload).hexdigest() == entry["sha256"],
            f"corrupt {role}",
        )
        return json.loads(payload)

    placement, court, contact = map(read, ("courtyardPatrol", "courtyard", "contact"))
    base = original["files"]
    require(
        files.keys() - {"courtyardPatrol"} == base.keys()
        and all(files[k] == v for k, v in base.items() if k != "walkHeader")
        and {k: v for k, v in manifest.items() if k != "files"}
        == {k: v for k, v in original.items() if k != "files"},
        "unrelated visit roles or frame differ",
    )
    previous_header = read("walkHeader", base, source.parents[1])
    index = placement["patrol_index"]
    require(
        index == 31 and len(previous_header["patrols"]) == 32,
        "unexpected district patrol ordering",
    )
    previous_header["patrols"][index]["ends"] = court["route_xz"][-2:]
    require(
        previous_header == read("walkHeader"),
        "a second patrol or unrelated header field changed",
    )
    require(
        placement["source_manifest_sha256"] == before["manifest_sha256"] == source.stem
        and placement["courtyard_sha256"] == files["courtyard"]["sha256"]
        and after["manifest_sha256"] == path.stem
        and contact["scene_sha256"] == files["visual"]["sha256"],
        "reports describe different visits",
    )

    def identities(census):
        return sorted(
            (row["actor"], row["look"], row["radius_m"], row["content_uri"])
            for row in census["moving_pedestrians"]
        )

    ids = identities(before)
    require(
        len(ids) == len({r[0] for r in ids}) == 32 and ids == identities(after),
        "district roster changed",
    )
    trace = after["patrol_trace"]
    require(trace["patrol_index"] == placement["patrol_index"], "wrong patrol traced")
    actor = trace["actor"]
    radius = next(r[2] for r in ids if r[0] == actor)
    require(
        abs(radius - previous_header["patrols"][index]["collision_radius_m"]) < 1e-6,
        "wrong replicated radius",
    )
    samples = trace["samples"]
    ticks = [tick for tick, _ in samples]
    points = [(p[0], p[2]) for _, p in samples]
    feet = samples[0][1][1]
    require(
        all(abs(p[1] - feet) <= 0.001 for _, p in samples),
        "feet moved off the flat support",
    )
    gaps = [b - a for a, b in itertools.pairwise(ticks)]
    require(min(gaps) > 0 and max(gaps) <= 4, "missing or reordered SDK motion")
    for (a, b), gap in zip(itertools.pairwise(points), gaps, strict=True):
        require(
            math.dist(a, b) <= SPEED * gap / TICK_HZ + 0.001, "discontinuous motion"
        )
    guard = SPEED * max(gaps) / TICK_HZ + 0.001
    geom = JUNCTION["REFERENCE"].read_bytes()
    require(hashlib.sha256(geom).hexdigest() == court["map_sha256"], "archive differs")
    building = next(
        f for f in json.loads(geom)["features"] if f["id"] == court["building"]
    )
    (rings,) = building["geometry"]["coordinates"]
    outer, inner = [
        Polygon([JUNCTION["project"](p, manifest["frame"]) for p in ring])
        for ring in rings
    ]
    exterior, interior = map(Point, court["route_xz"][-2:])
    require(
        Point(points[0]).distance(exterior) < 0.5, "first pose too far from street end"
    )
    transitions = []
    for tick, xyz in samples:
        p = Point(xyz[0], xyz[2])
        zone = (
            "interior"
            if inner.contains(p)
            else "passage"
            if outer.contains(p)
            else "street"
        )
        if not transitions or transitions[-1]["zone"] != zone:
            transitions.append({"tick": tick, "zone": zone, "xyz": xyz})
    require(
        [t["zone"] for t in transitions[:5]]
        == ["street", "passage", "interior", "passage", "street"],
        "missing entry and exit across both mapped walls",
    )
    require(
        min(Point(p).distance(interior) for p in points) < 0.1
        and min(
            Point(p).distance(exterior)
            for tick, p in zip(ticks, points)
            if tick >= transitions[4]["tick"]
        )
        < 0.1,
        "walker did not reach both reversal points",
    )
    return dict(
        manifest_sha256=path.stem,
        reference_manifest_sha256=before["manifest_sha256"],
        population=len(ids),
        actor=actor,
        radius_m=radius,
        transitions=transitions,
        samples=len(samples),
        first_tick=ticks[0],
        last_tick=ticks[-1],
        max_tick_gap=max(gaps),
        unsampled_travel_guard_m=guard,
        **clearance(
            contact,
            "collider/" + court["support_id"],
            LineString(points),
            feet,
            radius,
            guard,
        ),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("manifest", "source_manifest", "reference_census", "sdk_trace"):
        parser.add_argument(arg, type=Path)
    args = parser.parse_args()
    print(
        json.dumps(
            audit(
                args.manifest,
                args.source_manifest,
                json.loads(args.reference_census.read_bytes()),
                json.loads(args.sdk_trace.read_bytes()),
            ),
            indent=2,
            allow_nan=False,
        )
    )
