#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Convert the frozen Lambert-93 district to and from the published visit's horizontal scene frame."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import runpy

import pilot_crop


class VisitFrame:
    """The f64 horizontal linearization used by visit/export-block.mjs; local Z points south."""

    def __init__(self, frame):
        if (frame.get("horizontal") != "WGS84-local-tangent" or frame.get("units") != "m"
                or frame.get("axes") != ["east", "up", "south"]):
            raise ValueError("expected WGS84-local-tangent in metres with east, up, south axes")
        self.lon = frame["longitude_deg"]
        self.lat = frame["latitude_deg"]
        if not (-180 <= self.lon <= 180 and -90 < self.lat < 90):
            raise ValueError("invalid horizontal origin")
        phi = math.radians(self.lat)
        e2 = 6.6943799901413165e-3
        normal = math.sqrt(1 - e2 * math.sin(phi) ** 2)
        self.east_per_degree = math.radians(6378137 * math.cos(phi) / normal)
        self.north_per_degree = math.radians(6378137 * (1 - e2) / normal ** 3)

    def geographic_to_scene(self, lon, lat):
        return (lon - self.lon) * self.east_per_degree, (self.lat - lat) * self.north_per_degree

    def en_to_scene(self, east, north):
        return self.geographic_to_scene(*pilot_crop.geographic(east, north))

    def scene_to_en(self, x, z):
        lon, lat = self.lon + x / self.east_per_degree, self.lat - z / self.north_per_degree
        if not (-180 <= lon <= 180 and -90 < lat < 90):
            raise ValueError("scene point is outside the geographic coordinate domain")
        return pilot_crop.projected(lon, lat)


def inside(en, bounds):
    # Allow inverse round-off at an edge (less than one micrometre).
    return (bounds[0] - 1e-6 <= en[0] <= bounds[2] + 1e-6
            and bounds[1] - 1e-6 <= en[1] <= bounds[3] + 1e-6)


def read_manifest(path):
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != path.stem:
        raise ValueError("manifest SHA-256 differs from its filename")
    return json.loads(raw)


def shoreline_controls(manifest_path, manifest, frame):
    """Compare opposite-bank source positions with the world-placed mesh from this manifest."""
    import paging_affine

    raw = (pilot_crop.REFERENCE / "block.geojson").read_bytes()
    sha = hashlib.sha256(raw).hexdigest()
    if sha != "83b80bcfb9d244bc741814778b0c61377ca3afc318259709d087d82ba49e9d31":
        raise ValueError("unexpected archived BD TOPO extract for shoreline controls")
    features = {f["id"]: f for f in json.loads(raw)["features"]}
    water = features["SURF_EAU0000000000144775"]
    shoreline = water["geometry"]["coordinates"][0][0]
    visual = manifest["files"]["visual"]
    sha_text = visual["sha256"]
    if (len(sha_text) != 64 or any(c not in "0123456789abcdef" for c in sha_text)
            or visual["path"] != f"objects/{sha_text}.glb"):
        raise ValueError("expected a content-addressed visual GLB")
    glb = manifest_path.parent.parent / visual["path"]
    if glb.stat().st_size != visual["bytes"]:
        raise ValueError("visual GLB size differs from manifest")
    source = runpy.run_path(str(Path(__file__).with_name("cook-pages.py")))["source"]
    doc, meshes, actual_sha = source(glb)
    if actual_sha != visual["sha256"]:
        raise ValueError("visual GLB digest differs from manifest")
    placements = paging_affine.world_placements(doc)
    vertices = []
    for index, (_, matrix) in placements.items():
        node = doc["nodes"][index]
        if node.get("name") == "water/" + water["id"]:
            for part in meshes[node["mesh"]]:
                for v in part.positions:
                    x, _, z = paging_affine.apply(matrix, v)
                    vertices.append((x, z))
    if not vertices:
        raise ValueError("expected the placed IGN shoreline mesh")
    results = []
    # Vertices on the outer ring nearest the specified road endpoint on each bank.
    for bank, road_id, endpoint, vertex in (
            ("Passy", "TRONROUT0000002341415404", -1, 70),
            ("Grenelle", "TRONROUT0000000000194810", 0, 18)):
        road = features[road_id]
        ll = shoreline[vertex][:2]
        en = pilot_crop.projected(*ll)
        xz = frame.en_to_scene(*en)
        road_en = pilot_crop.projected(*road["geometry"]["coordinates"][endpoint][:2])
        nearest = min(range(len(shoreline) - 1),
                      key=lambda i: math.dist(pilot_crop.projected(*shoreline[i][:2]), road_en))
        if nearest != vertex:
            raise ValueError(f"{bank}: reference no longer identifies the same shoreline vertex")
        placed = min(vertices, key=lambda v: math.dist(v, xz))
        forward = math.dist(placed, xz)
        reverse = math.dist(frame.scene_to_en(*placed), en)
        if max(forward, reverse) > 0.0001:
            raise ValueError(f"{bank}: mapped shoreline disagrees by {forward:g}/{reverse:g} m")
        results.append(dict(bank=bank, water_id=water["id"], outer_ring_vertex=vertex,
                            adjacent_road_id=road_id, road_name=road["properties"]["nom_voie_ban_gauche"],
                            road_endpoint_index=endpoint, road_to_shore_m=math.dist(en, road_en),
                            lon_lat_deg=ll, lambert_en_m=en, scene_xz_m=xz, glb_xz_m=placed,
                            forward_error_m=forward, reverse_error_m=reverse))
    return dict(block_sha256=sha, visual_sha256=actual_sha, points=results)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="local content root's manifests/SHA256.json")
    options = parser.add_mutually_exclusive_group(required=True)
    options.add_argument("--to-scene", nargs=2, type=float, metavar=("E", "N"), help="Lambert-93 metres")
    options.add_argument("--to-lambert", nargs=2, type=float, metavar=("X", "Z"), help="scene metres")
    options.add_argument("--check", action="store_true", help="verify both mapped banks and the pilot perimeter")
    args = parser.parse_args()
    try:
        manifest = read_manifest(args.manifest)
        frame = VisitFrame(manifest["frame"])
        bounds = pilot_crop.verified_crop()
        origin_en = pilot_crop.projected(frame.lon, frame.lat)
        if not inside(origin_en, bounds):
            raise ValueError("manifest origin outside the frozen pilot")
        result = dict(manifest_sha256=args.manifest.stem, projected_crs="EPSG:2154", bounds_en_m=bounds,
                      origin_lon_lat_deg=[frame.lon, frame.lat], origin_en_m=origin_en, scene_axes=["east", "south"],
                      true_north_clockwise_from_grid_north_deg=-pilot_crop.N * (frame.lon - 3))
        if args.check:
            pilot_crop.verify_projection()
            ring = pilot_crop.perimeter(bounds)
            error = max(math.dist(en, frame.scene_to_en(*frame.en_to_scene(*en))) for en in ring)
            if error > 0.001:
                raise ValueError(f"pilot perimeter round-trip exceeds 1 mm: {error:g} m")
            result.update(perimeter_roundtrip_max_m=error, shoreline=shoreline_controls(args.manifest, manifest, frame))
        else:
            coords = args.to_scene or args.to_lambert
            if not all(map(math.isfinite, coords)):
                raise ValueError("coordinates must be finite")
            en = args.to_scene or frame.scene_to_en(*coords)
            if not inside(en, bounds):
                raise ValueError("point outside the frozen pilot")
            result.update(lambert_en_m=en, scene_xz_m=args.to_lambert or frame.en_to_scene(*en))
        print(json.dumps(result, indent=2, allow_nan=False))
    except (KeyError, OSError, ValueError, OverflowError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
