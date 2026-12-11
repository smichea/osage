#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Audit the evidence for vehicle movements at both mapped Grenelle junction nodes, offline."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import runpy

HERE = Path(__file__).resolve().parent
JUNCTION = runpy.run_path(str(HERE / "check-junction.py"))
BLOCK = JUNCTION["REFERENCE"]
PROJECT = JUNCTION["project"]
NODES = {
    "bridge_quai_jacques_chirac": (JUNCTION["BRIDGE"], JUNCTION["QUAY"], JUNCTION["BOULEVARD"]),
    "bridge_quai_de_grenelle": ("TRONROUT0000000000193944", "TRONROUT0000000000194806", "TRONROUT0000000000194810"),
}
ATTRIBUTES = ("nombre_de_voies", "largeur_de_chaussee", "sens_de_circulation", "acces_vehicule_leger")
DECK = "TRONROUT0000002005284711"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def verified(path, digest):
    data = path.read_bytes()
    if sha(data) != digest:
        raise ValueError(f"content digest mismatch: {path}")
    return json.loads(data)


def probe_approach(line, node, frame, road):
    ordered = line if line[0] == node else line[::-1]
    points = [PROJECT(p, frame) for p in ordered]
    stations = [points[0]]
    span = 0
    for a, b in zip(points, points[1:]):
        length = math.dist(a, b)
        if length == 0:
            continue
        distance = min(length, 20 - span)
        intervals = math.ceil(distance / .125)
        stations.extend(JUNCTION["lerp"](a, b, distance * i / intervals / length) for i in range(1, intervals + 1))
        span += distance
        if span >= 20:
            break
    return {"span_m": span, "stations": len(stations),
            "road_supported": sum(JUNCTION["mesh_at"](point, road) for point in stations)}


def audit(manifest_path, height_receipt, original_roads=None):
    manifest = verified(manifest_path, manifest_path.stem)
    frame = manifest["frame"]
    if (manifest["scene"], frame["horizontal"], frame["axes"], frame["units"]) != (
        "grenelle-ground", "WGS84-local-tangent", ["east", "up", "south"], "m"
    ):
        raise ValueError("unexpected Grenelle coordinate frame")

    def role(key):
        record = manifest["files"][key]
        if (len(record["sha256"]) != 64 or any(c not in "0123456789abcdef" for c in record["sha256"])
                or record["path"] != f"objects/{record['sha256']}.json"):
            raise ValueError(f"unexpected immutable path for {key}")
        path = manifest_path.parents[1] / record["path"]
        if path.stat().st_size != record["bytes"]:
            raise ValueError(f"divergent object size for {key}")
        return verified(path, record["sha256"])

    contact = role("contact")
    if contact["scene_sha256"] != manifest["files"]["visual"]["sha256"]:
        raise ValueError("contact and visual identify different scenes")
    faces = JUNCTION["triangles"](contact, {"collider/road"})
    if not faces:
        raise ValueError("no bridge road triangles")
    block_bytes = BLOCK.read_bytes()
    block = json.loads(block_bytes)
    source, = (s for s in block["sources"] if s["layer"] == "troncon_de_route")
    features = [f for f in block["features"] if f["properties"]["layer"] == "troncon_de_route"]
    roads = {f["id"]: [tuple(p[:2]) for p in f["geometry"]["coordinates"]] for f in features}
    if len(roads) != len(features) or any(f["geometry"]["type"] != "LineString" for f in features):
        raise ValueError("unexpected retained IGN road geometry")
    # The tracked extract preserves ordered XY and identifiers. Attach raw road
    # attributes only after matching both to their source feature.
    properties = {f["id"]: f["properties"].copy() for f in features}
    receipts = {"retained_extract_sha256": sha(block_bytes), "original_block_roads_sha256": source["sha256"]}
    raw_ids = set()

    def attach(raw):
        for feature in raw["features"]:
            p = feature["properties"]
            key = p["cleabs"]
            if key not in roads:
                continue
            xy = [tuple(point[:2]) for point in feature["geometry"]["coordinates"]]
            if roads[key] != xy:
                raise ValueError(f"raw line order differs from the reference for {key}")
            if any(k in properties[key] and properties[key][k] != p[k] for k in ATTRIBUTES if k in p):
                raise ValueError(f"conflicting source attributes for {key}")
            properties[key].update(p)
            raw_ids.add(key)

    if original_roads:
        attach(verified(original_roads, source["sha256"]))
    heights = json.loads(height_receipt.read_bytes())
    axis_record = heights["sources"]["road-axis"]
    axis_file = height_receipt.parent / "altimetry/road-axis.json"
    axis = verified(axis_file, axis_record["sha256"])
    if len(axis["features"]) != 1 or axis["features"][0]["properties"]["cleabs"] != DECK:
        raise ValueError("unexpected bridge-deck source feature")
    attach(axis)
    receipts.update(altimetry_receipt_sha256=sha(height_receipt.read_bytes()), deck_axis_sha256=axis_record["sha256"],
                    deck_axis_url=axis_record["url"], contact_sha256=manifest["files"]["contact"]["sha256"],
                    manifest_sha256=manifest_path.stem, original_block_roads_supplied=original_roads is not None)
    nodes, all_incident = {}, set()
    for name, anchors in NODES.items():
        node = JUNCTION["common_endpoint"](roads, anchors)
        incident = {key: line for key, line in roads.items() if node in (line[0], line[-1])}
        all_incident.update(incident)
        local = PROJECT(node, frame)
        approaches = {}
        for key, line in sorted(incident.items()):
            p = properties[key]
            approaches[key] = {
                "street": p.get("nom_voie_ban_gauche") or p.get("nom_voie_ban_droite"),
                "node_is_stored_start": node == line[0], "raw_attributes_supplied": key in raw_ids,
                "attributes": {k: p.get(k) for k in ATTRIBUTES},
                "road_axis_probe": probe_approach(line, node, frame, faces),
            }
        nodes[name] = {"lon_lat": node, "xz_m": local, "road_at_node": JUNCTION["mesh_at"](local, faces),
                       "approaches": approaches}

    deck = {"id": DECK, "incident_to_a_junction_node": DECK in all_incident,
            "attributes": {k: properties[DECK].get(k) for k in ATTRIBUTES}}
    a, b = (PROJECT(p, frame) for p in (roads[DECK][0], roads[DECK][-1]))
    deck_check = JUNCTION["lerp"](a, b, .75)
    deck["control"] = {"fraction_from_stored_start": .75, "xz_m": deck_check,
                       "on_road": JUNCTION["mesh_at"](deck_check, faces)}
    if not deck["control"]["on_road"]:
        raise ValueError("known supported bridge control is absent from the selected collision mesh")
    if "roadVehicle" in manifest["files"]:
        vehicle = role("roadVehicle")
        dx, dz = b[0] - a[0], b[1] - a[1]
        length = math.hypot(dx, dz)
        fx, fz = vehicle["forward_xz"]
        scale = math.hypot(fx, fz)
        x, z = vehicle["spawn_xz"]
        along = ((x - a[0]) * dx + (z - a[1]) * dz) / length
        deck["vehicle"] = {"authored_id": vehicle["id"], "along_stored_axis_m": along,
                           "distance_to_stored_segment_m": math.dist((x, z), JUNCTION["lerp"](a, b, min(1, max(0, along / length)))),
                           "forward_dot_stored_axis": (fx * dx + fz * dz) / (scale * length)}

    shared = set.intersection(*(set(n["approaches"]) for n in nodes.values()))
    return {"sources": receipts, "nodes": nodes, "bridge_deck": deck, "shared_axes": sorted(shared),
            "distinct_incident_axes": len(all_incident),
            "incident_axes_with_attributes": {k: sum(properties[key].get(k) is not None for key in all_incident)
                                              for k in ATTRIBUTES},
            "lane_movements_and_signal_phases": "unestablished in these road-axis and collision sources"}


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("manifest", type=Path)
    cli.add_argument("height_receipt", type=Path, help="grenelle-route/heights.json alongside altimetry/road-axis.json")
    cli.add_argument("--original-roads", type=Path, help="optional original WFS response matching the tracked block digest")
    args = cli.parse_args()
    print(json.dumps(audit(args.manifest, args.height_receipt, args.original_roads), indent=2, allow_nan=False))
