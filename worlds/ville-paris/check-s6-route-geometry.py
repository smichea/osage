#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Trace the active visit's ground grid, bridge deck and mapped inner footprints offline."""

import argparse
import hashlib
import itertools
import json
import math
import runpy
import struct
from pathlib import Path

from pilot_scene import read_manifest

HERE = Path(__file__).resolve().parent
JUNCTION = runpy.run_path(str(HERE / "check-junction.py"))
BLOCK = JUNCTION["REFERENCE"]
WATER = "SURF_EAU0000000000144775"


def cross(a, b):
    return a[0] * b[1] - a[1] * b[0]


def delta(a, b):
    return (a[0] - b[0], a[1] - b[1])


def point(a, b, t):
    return (a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]))


def intersects(a, b, c, d):
    """Interior and endpoint intersections. Collinear edges contribute their two projected ends."""
    v, w, offset = delta(b, a), delta(d, c), delta(c, a)
    det = cross(v, w)
    if abs(det) < 1e-12:
        if abs(cross(offset, v)) > 1e-10:
            return []
        axis = int(abs(v[1]) > abs(v[0]))
        return [t for p in (c, d) if 0 <= (t := (p[axis] - a[axis]) / v[axis]) <= 1]
    t, u = cross(offset, w) / det, cross(offset, v) / det
    return [t] if 0 <= t <= 1 and 0 <= u <= 1 else []


def edges(ring):
    return zip(ring, ring[1:] + ring[:1])


def inside(p, ring):
    return bool(
        sum(
            (a[1] > p[1]) != (b[1] > p[1]) and p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]
            for a, b in edges(ring)
        )
        % 2
    )


def closest(p, a, b):
    v, w = delta(b, a), delta(p, a)
    n = v[0] ** 2 + v[1] ** 2
    t = min(1, max(0, (w[0] * v[0] + w[1] * v[1]) / n)) if n else 0
    return point(a, b, t)


def separation(a, b):
    """Distance between two closed projected polygons, with a witness on each."""
    for p, q in edges(a):
        for r, s in edges(b):
            hits = intersects(p, q, r, s) if p != q and r != s else []
            if hits:
                h = point(p, q, hits[0])
                return 0, h, h
    for p in a:
        if inside(p, b):
            return 0, p, p
    for p in b:
        if inside(p, a):
            return 0, p, p
    pairs = [(p, closest(p, r, s)) for p in a for r, s in edges(b)]
    pairs.extend((closest(r, p, q), r) for r in b for p, q in edges(a))
    return min((math.dist(p, q), p, q) for p, q in pairs)


def pieces(a, b, cuts, classify):
    """Classify every open interval between polygon edges / grid lines, joining equal neighbours."""
    stations = sorted({0.0, 1.0, *(t for t in cuts if 0 < t < 1)})
    length = math.dist(a, b)
    rows = []
    for t, u in itertools.pairwise(stations):
        if (u - t) * length < 1e-8:
            continue
        value = classify(point(a, b, (t + u) / 2))
        if rows and rows[-1]["value"] == value:
            rows[-1]["end_m"] = u * length
        else:
            rows.append({"start_m": t * length, "end_m": u * length, "value": value})
    return rows


def shape_polygons(shape):
    vertices = list(zip(shape["positions"][::3], shape["positions"][2::3], strict=True))
    for ids in zip(*[iter(shape["indices"])] * 3, strict=True):
        points = [vertices[i] for i in ids]
        if abs(cross(delta(points[1], points[0]), delta(points[2], points[0]))) > 1e-10:
            yield points


class Grid:
    def __init__(self, header, heights):
        self.cell, self.origin = header["cell"], header["origin"]
        self.cols, self.rows = header["columns"], header["rows"]
        self.heights = [v for (v,) in struct.iter_unpack("<f", heights)]
        if len(self.heights) != self.cols * self.rows or self.cell < 0.2:
            raise ValueError("unexpected walk grid dimensions or cell too narrow for 3x3 clearance")

    def value(self, p):
        c, r = (math.floor((v - o) / self.cell) for v, o in zip(p, self.origin))
        if not (0 <= c < self.cols and 0 <= r < self.rows and math.isfinite(self.heights[r * self.cols + c])):
            return "no_ground"
        if 0 < c < self.cols - 1 and 0 < r < self.rows - 1:
            around = [self.heights[j * self.cols + i] for j in range(r - 1, r + 2) for i in range(c - 1, c + 2)]
            if all(map(math.isfinite, around)) and max(around) - min(around) <= 0.4:
                return "clear_3x3"
        return "finite_center"

    def trace(self, a, b):
        cuts = []
        for i, count in enumerate((self.cols, self.rows)):
            if a[i] != b[i]:
                cuts.extend((self.origin[i] + k * self.cell - a[i]) / (b[i] - a[i]) for k in range(count + 1))
        return pieces(a, b, cuts, self.value)


def audit(path):
    manifest = read_manifest(path)
    files, frame = manifest["files"], manifest["frame"]

    def read(k):
        role = files[k]
        suffix = Path(role["path"]).suffix
        if role["path"] != f"objects/{role['sha256']}{suffix}":
            raise ValueError(f"invalid immutable {k} path")
        raw = (path.parents[1] / role["path"]).read_bytes()
        if hashlib.sha256(raw).hexdigest() != role["sha256"] or len(raw) != role["bytes"]:
            raise ValueError(f"incorrect {k} content")
        return raw

    route, contact, bollard, door, header = (
        json.loads(read(k)) for k in ("route", "contact", "bollard", "door", "walkHeader")
    )
    if not (
        manifest["scene"] == "grenelle-ground"
        and frame["axes"] == ["east", "up", "south"]
        and frame["horizontal"] == "WGS84-local-tangent"
        and frame["units"] == "m"
        and route["scene_sha256"] == contact["scene_sha256"] == files["visual"]["sha256"]
        and bollard["contact_sha256"] == files["contact"]["sha256"]
    ):
        raise ValueError("unmatched frame, route, collision or bollard")
    geom = json.loads(BLOCK.read_bytes())
    src = {feat["id"]: feat for feat in geom["features"]}

    def project(ll):
        return JUNCTION["project"](ll, frame)

    water = [
        [list(map(project, ring[:-1])) for ring in polygon] for polygon in src[WATER]["geometry"]["coordinates"]
    ]
    rings = [ring for polygon in water for ring in polygon]
    names = {"collider/" + name for name in route["support_ids"]}
    supports = {s["name"]: list(shape_polygons(s)) for s in contact["shapes"] if s["name"] in names}
    if set(supports) != names:
        raise ValueError("missing ground shape")
    faces = [face for shape in supports.values() for face in shape]
    colliders = JUNCTION["triangles"](contact, names)
    grid = Grid(header, read("walkHeights"))

    def segment(a, b):
        cuts = [t for face in faces for p, q in edges(face) for t in intersects(a, b, p, q)]
        return {
            "start_xz": a,
            "end_xz": b,
            "length_m": math.dist(a, b),
            "surface": pieces(a, b, cuts, lambda at: JUNCTION["mesh_at"](at, colliders)),
            "grid": grid.trace(a, b),
        }

    route_points = [node["xz"] for node in route["route"]]
    start = route_points[0]
    x, _, z = bollard["anchor_m"]
    direction = route["bridge_direction_xz"]
    if abs(math.hypot(*direction) - 1) > 1e-7:
        raise ValueError("bridge direction must be unit length")
    end = [q - 200 * d for q, d in zip(start, direction)]
    crossing = segment(start, end)

    def water_spans(a, b):
        cuts = [t for ring in rings for p, q in edges(ring) for t in intersects(a, b, p, q)]
        return pieces(
            a,
            b,
            cuts,
            lambda at: any(
                inside(at, polygon[0]) and not any(inside(at, hole) for hole in polygon[1:]) for polygon in water
            ),
        )

    crossing["water_below"] = water_spans(start, end)
    local = []
    for a, b in itertools.pairwise(route_points):
        trace = segment(a, b)
        trace["water_below"] = water_spans(a, b)
        local.append(trace)
    court, exterior = [], []
    for feat in src.values():
        if feat["properties"]["layer"] != "batiment":
            continue
        for pi, polygon in enumerate(feat["geometry"]["coordinates"]):
            outline = list(map(project, polygon[0][:-1]))
            hinge = door["hinge"][::2]
            nearest = min((math.dist(hinge, q), q) for a, b in edges(outline) for q in [closest(hinge, a, b)])
            exterior.append((nearest[0], feat["id"], pi, nearest[1]))
            for ri, raw in enumerate(polygon[1:], 1):
                ring = list(map(project, raw[:-1]))
                gap, on_ground, on_ring = min(separation(face, ring) for face in faces)
                last = route_points[-1]
                from_last = min(math.dist(last, closest(last, p, q)) for p, q in edges(ring))
                court.append(
                    {
                        "building": feat["id"],
                        "polygon": pi,
                        "inner_ring": ri,
                        "from_last_station_m": from_last,
                        "gap_from_published_support_m": gap,
                        "nearest_support_xz": on_ground,
                        "nearest_court_xz": on_ring,
                        "grid_at_nearest_court": grid.value(on_ring),
                    }
                )
    distance, building, polygon, wall = min(exterior)
    bridge_path = HERE / "visit/reference/bridge.geojson"
    bridge = json.loads(bridge_path.read_bytes())
    if bridge["id"] not in route["sources"]:
        raise ValueError("bridge footprint does not match route source IDs")
    footprint = list(map(project, bridge["geometry"]["coordinates"][0][:-1]))
    crossing["end_inside_mapped_bridge"] = inside(end, footprint)
    crossing["projected_interval_above_water_m"] = sum(
        row["end_m"] - row["start_m"] for row in crossing["water_below"] if row["value"]
    )
    route_end = route_points[-1]
    last = min(court, key=lambda item: item["from_last_station_m"])
    ring = src[last["building"]]["geometry"]["coordinates"][last["polygon"]][last["inner_ring"]]
    projected = list(map(project, ring[:-1]))
    toward = min((math.dist(route_end, q), q) for a, b in edges(projected) for q in [closest(route_end, a, b)])[1]
    nearest_court_line = segment(route_end, toward)
    nearest_court_line["building"] = last["building"]
    report = {
        "manifest_sha256": path.stem,
        "hashes": {
            k: files[k]["sha256"]
            for k in ("route", "contact", "walkHeader", "walkHeights", "door", "bollard", "visual")
        },
        "frame": frame,
        "block_sha256": hashlib.sha256(BLOCK.read_bytes()).hexdigest(),
        "sources": geom["sources"],
        "bridge_footprint_sha256": hashlib.sha256(bridge_path.read_bytes()).hexdigest(),
        "mapped_route_sources": route["sources"],
        "water_id": WATER,
        "support_names": sorted(names),
        "bollard": {
            "anchor": bollard["anchor_m"],
            "source_triangle": bollard["support_triangle"],
            "to_spawn": segment([x, z], start),
        },
        "outbound": local,
        "outbound_length_m": sum(s["length_m"] for s in local),
        "authored_door": {
            "hinge": door["hinge"],
            "placement": door["placement"],
            "last_station_to_hinge_m": math.dist(route_points[-1], door["hinge"][::2]),
            "nearest_exterior": {
                "building": building,
                "polygon": polygon,
                "xz": wall,
                "distance_from_hinge_m": distance,
            },
        },
        "opposite_bank": crossing,
        "straight_line_toward_nearest_court": nearest_court_line,
        "mapped_courtyards": sorted(court, key=lambda item: item["gap_from_published_support_m"]),
    }
    if "courtyard" in files:
        recipe = json.loads(read("courtyard"))
        points = recipe["route_xz"]
        (selected,) = (q for q in court if q["building"] == recipe["building"])
        rings = src[selected["building"]]["geometry"]["coordinates"][selected["polygon"]]
        boundary = list(map(project, rings[selected["inner_ring"]][:-1]))
        if (
            recipe["map_sha256"] != report["block_sha256"]
            or points[0] != route_points[4]
            or points[-1] != recipe["arrival_xz"]
            or not inside(points[-1], boundary)
            or "collider/" + recipe["support_id"] not in supports
        ):
            raise ValueError("courtyard approach does not join the route to the verified inner footprint")
        links = [segment(a, b) for a, b in itertools.pairwise(points)]
        report["courtyard_approach"] = {
            "source": files["courtyard"]["sha256"],
            "building": recipe["building"],
            "segments": links,
            "length_m": sum(s["length_m"] for s in links),
            "arrival_xz": points[-1],
            "arrival_to_ring_edge_m": min(
                math.dist(points[-1], closest(points[-1], a, b)) for a, b in edges(boundary)
            ),
        }
    return report


def check(row, extent):
    """Qualification for the two retained cooks; the raw evidence survives independently."""

    def clear(segment):
        return all(r["value"] == "clear_3x3" for r in segment["grid"])

    local = row["outbound"]
    cross_seine = row["opposite_bank"]
    if not all(clear(s) for s in local) or not clear(row["bollard"]["to_spawn"]):
        raise ValueError("original walking stations lost grid clearance")
    if abs(row["outbound_length_m"] - 93.4584) > 0.01:
        raise ValueError("unexpected outbound length")
    if local[-1]["water_below"][-1]["value"]:
        raise ValueError("Grenelle endpoint still projects onto water")
    if [r["value"] for r in cross_seine["water_below"]] != [True, False, True, False]:
        raise ValueError("route does not cross the two mapped water spans")
    if not cross_seine["end_inside_mapped_bridge"]:
        raise ValueError("Passy endpoint leaves the mapped bridge footprint")
    # Float32 triangles meet within micrometres, even where raw projections leave hairline seams.
    for s in [*local, cross_seine, row["bollard"]["to_spawn"]]:
        gaps = [v["end_m"] - v["start_m"] for v in s["surface"] if not v["value"]]
        if sum(gaps) > 0.0001:
            raise ValueError(f"uncovered support along segment {s['start_xz']}: {gaps}")
    if extent in ("full", "courtyard"):
        if not clear(cross_seine):
            raise ValueError("expanded grid does not span the crossing")
    elif not any(s["value"] == "no_ground" and 3 < s["start_m"] < 4 for s in cross_seine["grid"]):
        raise ValueError("missing original grid truncation control")
    if sorted(q["building"] for q in row["mapped_courtyards"]) != [
        "BATIMENT0000000241922924",
        "BATIMENT0000000241922939",
    ]:
        raise ValueError("mapped inner footprint inventory changed")
    if extent == "courtyard":
        court = row["courtyard_approach"]
        if not all(clear(s) for s in court["segments"]) or court["arrival_to_ring_edge_m"] <= 0.30:
            raise ValueError("courtyard centreline lacks clearance")
        if any(
            sum(v["end_m"] - v["start_m"] for v in s["surface"] if not v["value"]) > 1e-4
            for s in court["segments"]
        ):
            raise ValueError("courtyard centreline has a surface gap")
    elif any(q["gap_from_published_support_m"] < 45 for q in row["mapped_courtyards"]):
        raise ValueError("mapped courtyard inventory or support coverage changed")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("manifest", type=Path)
    cli.add_argument(
        "--expect", choices=("cropped", "full", "courtyard"), help="check the retained Grenelle geometry"
    )
    args = cli.parse_args()
    result = audit(args.manifest)
    if args.expect:
        check(result, args.expect)
    print(json.dumps(result, indent=2, allow_nan=False))
