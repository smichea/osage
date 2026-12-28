#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Verify the frozen Lambert-93 pilot boundary and inventory the historical WFS windows."""

import argparse
import hashlib
import json
import math
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

REFERENCE = Path(__file__).resolve().parent / "visit" / "reference"
CONTRACT = REFERENCE / "pilot-crop.json"

# IGN, Les représentations planes, Lambert-93 working constants (pp. 32–33).
N = 0.7256077650
C = 11754255.426
XS = 700000.0
YS = 12655612.050
ECC = 0.08181919112


def projected(lon, lat):
    sine = math.sin(math.radians(lat))
    iso = math.atanh(sine) - ECC * math.atanh(ECC * sine)
    radius = C * math.exp(-N * iso)
    angle = N * math.radians(lon - 3)
    return XS + radius * math.sin(angle), YS - radius * math.cos(angle)


def geographic(east, north):
    dx, dy = east - XS, YS - north
    iso = math.log(C / math.hypot(dx, dy)) / N
    phi = math.atan(math.sinh(iso))
    for _ in range(8):
        phi = math.atan(math.sinh(iso + ECC * math.atanh(ECC * math.sin(phi))))
    return 3 + math.degrees(math.atan2(dx, dy) / N), math.degrees(phi)


def verify_projection():
    # Independent forward and inverse numerical examples from IGN p. 33.
    if math.dist(projected(-2, 48), (327351.199, 6778425.923)) > 0.01:
        raise ValueError("IGN forward control failed")
    expected = tuple(map(math.degrees, (0.0872664863, 0.7853982026)))
    if math.dist(geographic(857582, 6435415), expected) > 1e-7:
        raise ValueError("IGN inverse control failed")


def perimeter(bounds):
    """Sample the four axis-aligned edges in their own CRS before transforming."""
    west, south, east, north = bounds
    corners = [(west, south), (east, south), (east, north), (west, north), (west, south)]
    ring = []
    for (x, y), (u, v) in zip(corners, corners[1:]):
        for i in range(16):
            ring.append((x + (u - x) * i / 16, y + (v - y) * i / 16))
    return ring + [ring[0]]


def area(ring):
    x0, y0 = ring[0]
    cross_products = ((x - x0) * (v - y0) - (u - x0) * (y - y0)
                      for (x, y), (u, v) in zip(ring, ring[1:]))
    return abs(math.fsum(cross_products)) / 2


def verified_crop():
    contract = json.loads(CONTRACT.read_bytes())
    bridge = (REFERENCE / "bridge.geojson").read_bytes()
    if hashlib.sha256(bridge).hexdigest() != contract["bridge_sha256"]:
        raise ValueError("bridge digest differs from the frozen pilot source")
    feature = json.loads(bridge)
    ring, = feature["geometry"]["coordinates"]
    if (feature["id"] != contract["bridge_feature"] or ring[0] != ring[-1]
            or len({tuple(p) for p in ring[:-1]}) != 4 or len(ring) != 5):
        raise ValueError("expected the closed four-corner bridge footprint")
    points = [projected(*p) for p in ring[:-1]]
    # Store centimetres for reproducibility across projection implementations.
    mid_x, mid_y = (round(sum(axis) / 4, 2) for axis in zip(*points))
    bounds = [mid_x - 1000, mid_y - 1000, mid_x + 1000, mid_y + 1000]
    if contract["projected_crs"] != "EPSG:2154" or bounds != contract["bounds_en_m"]:
        raise ValueError(f"expected EPSG:2154 bounds {bounds}")
    return bounds


def inventory(bounds):
    block = json.loads((REFERENCE / "block.geojson").read_bytes())
    pilot_area = (bounds[2] - bounds[0]) * (bounds[3] - bounds[1])
    layers = {}
    for source in block["sources"]:
        layer = source["layer"]
        window = parse_qs(urlsplit(source["url"]).query)["BBOX"][0].split(",")
        if window[-1] != "CRS:84" or len(window) != 5:
            raise ValueError(f"{layer}: expected longitude,latitude WFS rectangle")
        lon_lat_bounds = list(map(float, window[:4]))
        ring = perimeter(lon_lat_bounds)
        polygon = [projected(*p) for p in ring]
        if any(not (bounds[0] <= x <= bounds[2] and bounds[1] <= y <= bounds[3])
               for x, y in polygon):
            raise ValueError(f"{layer}: request window extends outside the pilot")
        window_area = area(polygon)
        layers[layer] = {
            "features": sum(f["properties"]["layer"] == layer for f in block["features"]),
            "window_m2": round(window_area),
            "percent_of_pilot": round(100 * window_area / pilot_area, 3),
            "bounds_crs84": lon_lat_bounds,
        }
    return layers


def polygon(name, ring, properties):
    return {"type": "Feature", "id": name, "properties": properties,
            "geometry": {"type": "Polygon", "coordinates": [ring]}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--geojson", type=Path, help="write crop and request windows in CRS84")
    args = parser.parse_args()
    verify_projection()
    bounds = verified_crop()
    ring = perimeter(bounds)
    boundary = [geographic(*p) for p in ring]
    if max(math.dist(projected(*ll), en) for ll, en in zip(boundary, ring)) > 0.001:
        raise ValueError("crop round trip exceeds 1 mm")
    layers = inventory(bounds)
    if args.geojson:
        features = [polygon("pilot", boundary, {"projected_crs": "EPSG:2154", "bounds_en_m": bounds})]
        for name, data in layers.items():
            features.append(polygon(name, perimeter(data["bounds_crs84"]), data))
        export = dict(type="FeatureCollection", features=features,
                      attribution="L'Institut Paris Region (2015), IGN BD TOPO; Licence Ouverte 2.0")
        args.geojson.write_text(json.dumps(export, indent=2, allow_nan=False) + "\n")
    print(json.dumps(dict(bounds_en_m=bounds, area_m2=4_000_000, request_windows=layers), indent=2))


if __name__ == "__main__":
    main()
