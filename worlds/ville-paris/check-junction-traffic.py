#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Audit the evidence for vehicle movements at both mapped Grenelle junction nodes, offline."""

import argparse
from datetime import datetime
import hashlib
import json
import math
from pathlib import Path
import runpy
from urllib.parse import urlencode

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


def recent_request(ids):
    predicate = "cleabs IN (" + ",".join(f"'{key}'" for key in sorted(ids)) + ")"
    return "https://data.geopf.fr/wfs/ows?" + urlencode({
        "SERVICE": "WFS", "VERSION": "2.0.0", "REQUEST": "GetFeature", "TYPENAMES": "BDTOPO_V3:troncon_de_route",
        "SRSNAME": "CRS:84", "CQL_FILTER": predicate, "COUNT": len(ids), "OUTPUTFORMAT": "application/json",
    })


def recent_records(path, digest, axes):
    """Describe an independent WFS snapshot. Never merge new attributes into historical features."""
    raw = verified(path, digest)
    if raw.get("type") != "FeatureCollection":
        raise ValueError("expected a GeoPF feature collection")
    crs = raw["crs"]["properties"]["name"]
    if crs not in {"urn:ogc:def:crs:EPSG::4326", "urn:ogc:def:crs:OGC:1.3:CRS84", "CRS:84"}:
        raise ValueError("expected a geographic coordinate reference system")
    features = raw["features"]
    n = len(features)
    if (raw["numberReturned"] != n or raw["numberMatched"] != n
            or raw.get("totalFeatures", n) != n or n > len(axes)):
        raise ValueError("WFS response is truncated or counts disagree")
    timestamp = raw["timeStamp"]
    if datetime.fromisoformat(timestamp).utcoffset() is None:
        raise ValueError("WFS response timestamp must specify an offset")
    records = {key: {"geometry_relation": "id_not_returned"} for key in sorted(axes)}
    seen = set()
    for feature in features:
        p, geom = feature["properties"], feature["geometry"]
        key = p["cleabs"]
        if key not in records or key in seen:
            raise ValueError(f"unexpected or duplicate source ID: {key}")
        seen.add(key)
        if feature.get("type") != "Feature" or geom["type"] != "LineString":
            raise ValueError(f"expected road LineString for {key}")
        points = geom["coordinates"]
        if len(points) < 2 or not all(
            isinstance(point, list) and len(point) in (2, 3)
            and all(type(v) in (int, float) and math.isfinite(v) for v in point)
            and abs(point[0]) <= 180 and abs(point[1]) <= 90 for point in points
        ):
            raise ValueError(f"invalid geographic line for {key}")
        xy = [tuple(pt[:2]) for pt in points]
        old = axes[key]
        if xy == old:
            relation = "same_xy_order"
        elif list(reversed(xy)) == old:
            relation = "reversed_xy_order"
        else:
            relation = "changed_xy"
        attrs = {k: p.get(k) for k in ATTRIBUTES}
        # Translate only published, understood directions on the same intact line.
        directions = {"Sens direct": "forward", "Sens inverse": "reverse", "Double sens": "both"}
        direction = directions.get(attrs["sens_de_circulation"])
        if relation == "changed_xy":
            direction = None
        elif relation == "reversed_xy_order":
            direction = {"forward": "reverse", "reverse": "forward"}.get(direction, direction)
        records[key] = {
            "wfs_feature_id": feature.get("id"), "created": p.get("date_creation"),
            "modified": p.get("date_modification"), "object_state": p.get("etat_de_l_objet"),
            "geometry_relation": relation, "new_vertices": len(xy), "new_endpoints": [xy[0], xy[-1]],
            "retained_vertices": len(old), "retained_endpoints": [old[0], old[-1]],
            "current_attributes": attrs, "absent_keys": [k for k in ATTRIBUTES if k not in p],
            "null_keys": [k for k in ATTRIBUTES if k in p and p[k] is None],
            "current_direction_in_retained_xy_order": direction,
        }
    return {"response_sha256": digest, "request_url": recent_request(axes), "service_timestamp": timestamp,
            "response_crs": crs, "number_returned": n, "requested_ids": sorted(axes), "features": records}


def audit(manifest_path, height_receipt, original_roads=None, recent_roads=None, recent_sha256=None):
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
    report = {"sources": receipts, "nodes": nodes, "bridge_deck": deck, "shared_axes": sorted(shared),
            "distinct_incident_axes": len(all_incident),
            "incident_axes_with_attributes": {k: sum(properties[key].get(k) is not None for key in all_incident)
                                              for k in ATTRIBUTES},
            "lane_movements_and_signal_phases": "unestablished in these road-axis and collision sources"}

    if (recent_roads is None) != (recent_sha256 is None):
        raise ValueError("supply both --recent-roads and --recent-sha256 from the acquisition record")
    if recent_roads is not None:
        report["recent_wfs"] = recent_records(recent_roads, recent_sha256, {k: roads[k] for k in all_incident})
    return report


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("manifest", type=Path)
    cli.add_argument("height_receipt", type=Path, help="grenelle-route/heights.json alongside altimetry/road-axis.json")
    cli.add_argument("--original-roads", type=Path, help="optional original WFS response matching the tracked block digest")
    cli.add_argument("--recent-roads", type=Path, help="separate GeoPF WFS response for the nine incident IDs")
    cli.add_argument("--recent-sha256", help="SHA-256 of the recent raw response as recorded on acquisition")
    args = cli.parse_args()
    print(json.dumps(audit(args.manifest, args.height_receipt, args.original_roads, args.recent_roads, args.recent_sha256), indent=2, allow_nan=False))
