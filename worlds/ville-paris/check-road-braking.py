#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Recompute the wheel contact and stopping measurements from a Grenelle physics replay."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import runpy


def require(test, message):
    if not test:
        raise ValueError(message)


def dot(a, b):
    return sum(x * y for x, y in zip(a, b, strict=True))


def minus(a, b):
    return [x - y for x, y in zip(a, b, strict=True)]


def triangle_error(p, vertices):
    a, b, c = vertices
    u, v, w = minus(b, a), minus(c, a), minus(p, a)
    uu, uv, vv = dot(u, u), dot(u, v), dot(v, v)
    det = uu * vv - uv * uv
    require(det > 0, "degenerate contact triangle")
    t = (dot(w, v) * uu - dot(w, u) * uv) / det
    s = (dot(w, u) - t * uv) / uu
    inside = [a[i] + s * u[i] + t * v[i] for i in range(3)]
    # For an outside point use the closest POINT ON AN EDGE, not just distance to the plane.
    if min(s, t, 1 - s - t) >= 0:
        return math.dist(inside, p)
    errors = []
    for start, end in [(a, b), (b, c), (c, a)]:
        edge = minus(end, start)
        ratio = min(1, max(0, dot(minus(p, start), edge) / dot(edge, edge)))
        errors.append(
            math.dist([x + ratio * y for x, y in zip(start, edge, strict=True)], p)
        )
    return min(errors)


def deck_travel(states, initial, stop, course, frame):
    here = Path(__file__).resolve().parent
    junction = runpy.run_path(str(here / "check-junction.py"))
    raw = (here / "visit/reference/deck-road.geojson").read_bytes()
    require(hashlib.sha256(raw).hexdigest() == "12b2d3b71b236e6ec2ac7a2ddab7479c72eaf1eeccb97d0d5a4ead6c09f9fbaa",
            "unknown source for vehicle direction")
    source, = json.loads(raw)["features"]
    attrs = source["properties"]
    feature_id = attrs["cleabs"]
    road, = (f for f in json.loads(junction["REFERENCE"].read_bytes())["features"] if f["id"] == feature_id)
    line = road["geometry"]["coordinates"]
    require(line == [p[:2] for p in source["geometry"]["coordinates"]], "retained road axis order differs")
    require(attrs["sens_de_circulation"] == "Sens inverse" and attrs["acces_vehicule_leger"] == "Libre",
            "no reverse direction for light vehicles")
    end, origin = [junction["project"](p, frame) for p in line]
    length = math.dist(end, origin)
    direction = [v / length for v in minus(end, origin)]
    right = [-direction[1], direction[0]]
    require(math.dist(course["forward_xz"], direction) < 1e-6, "authored heading opposes the source direction")
    require(math.dist(states[0]["center_m"][::2], course["spawn_xz"]) < 0.01, "trajectory starts away from spawn")
    require(dot(initial["velocity_m_s"][::2], direction) > 14.9, "braking starts against traffic")
    wheel_stations, wheel_offsets, stations = [], [], []
    for s in states:
        x, y, z, w = s["rotation_xyzw"]
        require(dot([2 * (x*z + w*y), 1 - 2 * (x*x + y*y)], direction) > 0.99,
                "chassis turned away from traffic")
        stations.append(dot(minus(s["center_m"][::2], origin), direction))
        for point in s["wheel_points_m"]:
            offset = minus(point[::2], origin)
            wheel_stations.append(dot(offset, direction))
            wheel_offsets.append(abs(dot(offset, right)))
    require(min(wheel_stations) >= 0 and max(wheel_stations) <= length, "wheel left the documented segment")
    for section in (stations[initial["tick"]:stop+1], stations[stop+120:]):
        require(section[-1] - section[0] > 1 and all(b >= a - 1e-5 for a, b in zip(section, section[1:])),
                "motion reversed in the braking or restart window")
    return {"feature": feature_id, "axis_length_m": length,
            "wheel_station_range_from_traffic_start_m": [min(wheel_stations), max(wheel_stations)],
            "max_wheel_offset_from_axis_m": max(wheel_offsets),
            "braking_along_traffic_m": stations[stop] - stations[initial["tick"]],
            "restart_along_traffic_m": stations[-1] - stations[stop+120]}


def verify(case, manifest, expected, deck_traffic=False):
    raw = manifest.read_bytes()
    require(
        hashlib.sha256(raw).hexdigest() == case["manifest_sha256"] == manifest.stem,
        "manifest mismatch",
    )
    published = json.loads(raw)
    files = published["files"]

    def object_data(role):
        f = files[role]
        p = Path(f["path"])
        require(
            p.parent == Path("objects") and p.stem == f["sha256"],
            "invalid object reference",
        )
        raw = (manifest.parent.parent / p).read_bytes()
        require(
            len(raw) == f["bytes"] and hashlib.sha256(raw).hexdigest() == f["sha256"],
            "divergent scene object",
        )
        return json.loads(raw)

    course = object_data("roadVehicle")
    require(
        case["material"] == course["surface"] == expected
        and course["collider"] == "collider/road",
        "unexpected material or surface",
    )
    (road,) = [
        s for s in object_data("contact")["shapes"] if s["name"] == course["collider"]
    ]
    points = list(zip(*[iter(road["positions"])] * 3, strict=True))
    faces = list(zip(*[iter(road["indices"])] * 3, strict=True))
    states = case["states"]
    require(
        [s["tick"] for s in states] == list(range(len(states))),
        "missing simulation steps",
    )
    require(len(states) > 180, "missing settlement")
    for s in states:
        for field, n in [
            ("center_m", 3),
            ("rotation_xyzw", 4),
            ("velocity_m_s", 3),
            ("angular_velocity_rad_s", 3),
            ("wheel_loads_n", 4),
            ("tyre_force_n", 4),
        ]:
            require(
                len(s[field]) == n and all(math.isfinite(x) for x in s[field]),
                f"invalid {field}",
            )
        require(
            all(
                len(s[field]) == 4
                for field in ("wheel_points_m", "wheel_contacts", "support_triangles")
            ),
            "expected four distinct wheel slots",
        )
    initial = case["test_start"]
    require(
        abs(math.hypot(*initial["velocity_m_s"]) - 15) < 1e-4, "wrong initial speed"
    )
    require(
        initial["center_m"] == states[initial["tick"]]["center_m"],
        "pose jumped at brake start",
    )
    stop = next(
        s["tick"]
        for s in states[initial["tick"] + 1 :]
        if math.hypot(*s["velocity_m_s"]) < 0.05
    )
    require(
        stop == case["stop_tick"] and len(states) == stop + 121 + 90,
        "missing full hold and restart windows",
    )
    require(
        all(math.hypot(*s["velocity_m_s"]) < 0.05 for s in states[stop : stop + 121]),
        "parked chassis resumed movement",
    )
    meters = sum(
        math.dist(a["center_m"][::2], b["center_m"][::2])
        for a, b in zip(
            states[initial["tick"] : stop],
            states[initial["tick"] + 1 : stop + 1],
            strict=True,
        )
    )
    require(abs(meters - case["braking_path_xz_m"]) < 1e-4, "distance differs")
    parked, final = states[stop + 120], states[-1]
    restarted_m = math.dist(parked["center_m"][::2], final["center_m"][::2])
    require(
        restarted_m > 1
        and math.hypot(*final["velocity_m_s"]) > 1
        and abs(restarted_m - case["restart_1_5s_xz_m"]) < 1e-4,
        "missing powered restart",
    )
    max_error = 0.0
    for s in states:
        for idx, point, has_contact in zip(
            s["support_triangles"],
            s["wheel_points_m"],
            s["wheel_contacts"],
            strict=True,
        ):
            require(
                len(point) == 3 and all(math.isfinite(x) for x in point),
                "nonfinite or partial wheel point",
            )
            require(
                has_contact is True and type(idx) is int and 0 <= idx < len(faces),
                "wheel outside road",
            )
            max_error = max(
                max_error, triangle_error(point, [points[i] for i in faces[idx]])
            )
    require(max_error < 0.001, "wheel point differs from reported road triangle")
    measurement = {
        "surface": expected,
        "path_xz_m": meters,
        "braking_ticks": stop - initial["tick"],
        "restart_xz_m": restarted_m,
        "wheel_points": 4 * len(states),
        "max_wheel_to_triangle_m": max_error,
        "contact_sha256": files["contact"]["sha256"],
    }
    if deck_traffic:
        measurement["traffic"] = deck_travel(states, initial, stop, course, published["frame"])
    return measurement


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("receipt", "dry_manifest", "wet_manifest"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--deck-traffic", action="store_true", help="also verify wheel travel against the IGN deck direction")
    a = parser.parse_args()
    d = json.loads(a.receipt.read_bytes())
    dry = verify(d["dry"], a.dry_manifest, "dry-asphalt", a.deck_traffic)
    wet = verify(d["wet"], a.wet_manifest, "wet-asphalt", a.deck_traffic)
    require(
        d["fresh_admissions_identical"]
        and dry["contact_sha256"] == wet["contact_sha256"]
        and wet["path_xz_m"] > dry["path_xz_m"],
        "invalid pair",
    )
    print(json.dumps({"dry": dry, "wet": wet}, indent=2))


if __name__ == "__main__":
    main()
