#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Add a single bridge departure to a verified Grenelle visit, retaining all original roles."""

import argparse
import hashlib
import json
import math
from pathlib import Path

from pilot_scene import VisitFrame
from visit_bundle import copy_visit_manifest, encoded, immutable


def traffic_axis(frame):
    source = Path(__file__).parent / "visit/reference/deck-road.geojson"
    raw = source.read_bytes()
    if hashlib.sha256(raw).hexdigest() != "12b2d3b71b236e6ec2ac7a2ddab7479c72eaf1eeccb97d0d5a4ead6c09f9fbaa":
        raise ValueError("unexpected bridge traffic source")
    feature, = json.loads(raw)["features"]
    attrs = feature["properties"]
    if (attrs["cleabs"], attrs["acces_vehicule_leger"], attrs["sens_de_circulation"]) != (
        "TRONROUT0000002005284711", "Libre", "Sens inverse"
    ):
        raise ValueError("expected the documented one-way bridge deck")
    coordinates = VisitFrame(frame)
    a, b = [coordinates.geographic_to_scene(*p[:2]) for p in feature["geometry"]["coordinates"]]
    length = math.dist(a, b)
    forward = [(x - y) / length for x, y in zip(a, b, strict=True)]
    return b, forward, length


def traffic_forward(frame, spawn):
    b, forward, length = traffic_axis(frame)
    along = sum((v - origin) * d for v, origin, d in zip(spawn, b, forward, strict=True))
    nearest = [v + min(length, max(0, along)) * d for v, d in zip(b, forward, strict=True)]
    error = math.dist(spawn, nearest)
    if not math.isfinite(error) or error > 0.01:
        raise ValueError("vehicle departure does not match the documented deck centreline")
    return forward


def cook(source, output, surface, walking_replay=False, deck_station=None, deck_crossing=False):
    manifest = copy_visit_manifest(source, output)
    files = manifest["files"]
    route, contact = (json.loads((output / files[key]["path"]).read_bytes()) for key in ("route", "contact"))
    if route["scene_sha256"] != contact["scene_sha256"] or not any(s["name"] == "collider/road" for s in contact["shapes"]):
        raise ValueError("missing matching road support")
    if deck_crossing:
        if deck_station not in (None, 2.75):
            raise ValueError("100 m crossing requires departure station 2.75")
        deck_station = 2.75
    if deck_station is not None:
        if walking_replay:
            raise ValueError("a traffic station cannot select the historical walking heading")
        origin, forward, deck_length = traffic_axis(manifest["frame"])
        if not 0 <= deck_station <= deck_length:
            raise ValueError("departure station outside the documented deck")
        spawn = [x + deck_station * d for x, d in zip(origin, forward, strict=True)]
    else:
        start, end = (point["xz"] for point in route["route"][:2])
        delta = [b - a for a, b in zip(start, end, strict=True)]
        length = math.hypot(*delta)
        if not math.isfinite(length) or length < 5:
            raise ValueError("bridge departure is shorter than the spawn offset")
        forward = [v / length for v in delta]
        spawn = [p + 5 * d for p, d in zip(start, forward, strict=True)]
        if not walking_replay:
            forward = traffic_forward(manifest["frame"], spawn)
    course = dict(version=1, id="grenelle-bridge-car", collider="collider/road", surface=surface,
                  spawn_xz=spawn, forward_xz=forward)
    if deck_crossing:
        course["drive"] = "grenelle-deck-100m/1"
    files["roadVehicle"] = immutable(output, "objects", ".json", encoded(course))
    return output / immutable(output, "manifests", ".json", encoded(manifest))["path"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--surface", choices=["dry-asphalt", "wet-asphalt"], default="dry-asphalt")
    parser.add_argument("--walking-replay", action="store_true", help="reproduce the historical walking-route heading")
    parser.add_argument("--deck-station", type=float, help="departure metres from the first point in documented traffic direction")
    parser.add_argument("--deck-crossing", action="store_true", help="drive the measured 100 m course from station 2.75 and park")
    args = parser.parse_args()
    print(cook(args.source, args.output, args.surface, args.walking_replay, args.deck_station, args.deck_crossing))
