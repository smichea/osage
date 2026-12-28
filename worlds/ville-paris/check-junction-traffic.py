#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Audit the evidence for vehicle movements at both mapped Grenelle junction nodes, offline."""

import argparse
from datetime import datetime
import hashlib
import heapq
import itertools
import json
import math
from pathlib import Path
import runpy
from urllib.parse import urlencode

from quay_acquisition import deck_spans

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
DIRECTIONS = {"Sens direct": "forward", "Sens inverse": "reverse", "Double sens": "both"}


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
        direction = DIRECTIONS.get(attrs["sens_de_circulation"])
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


def approach_chain(roads, start, entry, blocked, project):
    """Shortest geometric chain using exact source endpoints and full polyline lengths."""
    adjacent = {}
    for key, line in roads.items():
        if key == DECK or line[0] == line[-1]:
            continue
        length = sum(math.dist(a, b) for a, b in itertools.pairwise(map(project, line)))
        for u, v, direction in ((line[0], line[-1], "forward"), (line[-1], line[0], "reverse")):
            adjacent.setdefault(u, []).append((key, direction, length, v))
    queue = [(0., (), start)]
    visited = set()
    while queue:
        distance, path, node = heapq.heappop(queue)
        if node in visited or node in blocked:
            continue
        if node == entry:
            return path
        visited.add(node)
        for key, direction, length, other in adjacent.get(node, []):
            if other not in visited:
                heapq.heappush(queue, (distance + length, path + ((key, direction),), other))
    return None


def approach_coverage(chain, roads, project, triangles):
    """Measure road projection on every segment, retaining the distance from the junction."""
    links, spans = [], []
    cursor = 0.
    for key, direction in chain:
        line = roads[key] if direction == "forward" else roads[key][::-1]
        start = cursor
        for a, b in itertools.pairwise(map(project, line)):
            for lo, hi in deck_spans(a, b, triangles):
                if spans and cursor + lo <= spans[-1][1] + 1e-8:
                    spans[-1][1] = max(spans[-1][1], cursor + hi)
                else:
                    spans.append([cursor + lo, cursor + hi])
            cursor += math.dist(a, b)
        links.append(dict(id=key, required_direction=direction, start_m=start, end_m=cursor, lon_lat=line))
    gaps = []
    end = 0.
    for lo, hi in spans:
        if lo > end:
            gaps.append([end, lo])
        end = hi
    if end < cursor:
        gaps.append([end, cursor])
    return dict(links=links, length_m=cursor, road_projection_m=spans, missing_projection_m=gaps)


def bridge_approaches(roads, nodes, direction, frame, faces):
    if direction not in ("forward", "reverse"):
        raise ValueError("the bridge control needs a single source direction")
    entry = roads[DECK][0 if direction == "forward" else -1]
    endpoints = {node["lon_lat"] for node in nodes.values()}
    incident = {key for node in nodes.values() for key in node["approaches"]}
    triangles = [[(x, z), (x + bx, z + bz), (x + cx, z + cz)] for x, z, bx, bz, cx, cz, _ in faces]

    def project(p):
        return PROJECT(p, frame)

    chains, ids = {}, set(incident)
    for name, node in nodes.items():
        start = node["lon_lat"]
        chain = approach_chain(roads, start, entry, endpoints - {start}, project)
        if chain is None:
            chains[name] = dict(state="no-endpoint-chain", links=[])
            continue
        ids.update(key for key, _ in chain)
        chains[name] = dict(state="geometric-chain", **approach_coverage(chain, roads, project, triangles))
    return dict(deck_entry_lon_lat=entry, chains=chains, additional_ids=sorted(ids - incident),
                requested_ids=sorted(ids), request_url=recent_request(ids))


def compare_directions(approaches, records):
    """Compare axis directions only. These records establish no lane or turn permissions."""
    for chain in approaches["chains"].values():
        for link in chain["links"]:
            observed = records.get(link["id"], {}).get("current_direction_in_retained_xy_order")
            link["recent_direction"] = ("unknown" if observed is None else
                                        "consistent" if observed in ("both", link["required_direction"]) else "opposed")


def junction_roles(nodes, records):
    """Report the direction at each endpoint independently of lane and turn permissions."""
    roles = {}
    for name, node in nodes.items():
        roles[name] = {}
        for key, approach in node["approaches"].items():
            direction = records[key].get("current_direction_in_retained_xy_order")
            if direction in ("forward", "reverse"):
                starts_here = approach["node_is_stored_start"]
                role = "away_from_node" if starts_here == (direction == "forward") else "toward_node"
            else:
                role = "both" if direction == "both" else "unknown"
            roles[name][key] = role
    return roles


def approach_map(report):
    features = []
    for name, chain in report["bridge_approaches"]["chains"].items():
        for i, link in enumerate(chain["links"]):
            props = {k: v for k, v in link.items() if k != "lon_lat"}
            features.append(dict(type="Feature", id=f"{name}/{i}", properties=dict(junction=name, **props),
                                 geometry=dict(type="LineString", coordinates=link["lon_lat"])))
    sources = report["sources"].copy()
    if "recent_wfs" in report:
        sources["recent_wfs_sha256"] = report["recent_wfs"]["response_sha256"]
    return dict(type="FeatureCollection", features=features, sources=sources,
                scope="Geometric chains towards the deck entrance. Lane permissions unknown.",
                attribution="IGN BD TOPO, Licence Ouverte 2.0. Osage mapped visit.")


def audit(manifest_path, height_receipt, original_roads=None, recent_roads=None, recent_sha256=None,
          *, include_connectors=False):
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

    direction = DIRECTIONS.get(deck["attributes"]["sens_de_circulation"])
    approaches = bridge_approaches(roads, nodes, direction, frame, faces)
    shared = set.intersection(*(set(n["approaches"]) for n in nodes.values()))
    report = {"sources": receipts, "nodes": nodes, "bridge_deck": deck, "shared_axes": sorted(shared),
            "distinct_incident_axes": len(all_incident), "bridge_approaches": approaches,
            "incident_axes_with_attributes": {k: sum(properties[key].get(k) is not None for key in all_incident)
                                              for k in ATTRIBUTES},
            "lane_movements_and_signal_phases": "unestablished in these road-axis and collision sources"}

    if "vehicle" in deck:
        sign = 1 if direction == "forward" else -1
        report["deck_departure"] = {
            "distance_along_traffic_axis_m": along if sign == 1 else length - along,
            "forward_dot_traffic_axis": sign * deck["vehicle"]["forward_dot_stored_axis"],
            "road_vehicle_sha256": manifest["files"]["roadVehicle"]["sha256"],
        }

    if (recent_roads is None) != (recent_sha256 is None):
        raise ValueError("supply both --recent-roads and --recent-sha256 from the acquisition record")
    if recent_roads is not None:
        requested = approaches["requested_ids"] if include_connectors else all_incident
        report["recent_wfs"] = recent_records(recent_roads, recent_sha256, {k: roads[k] for k in requested})
        records = report["recent_wfs"]["features"]
        report["recent_wfs"]["junction_axis_roles"] = junction_roles(nodes, records)
        compare_directions(approaches, records)
    return report


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("manifest", type=Path)
    cli.add_argument("height_receipt", type=Path, help="grenelle-route/heights.json alongside altimetry/road-axis.json")
    cli.add_argument("--original-roads", type=Path, help="optional original WFS response matching the tracked block digest")
    cli.add_argument("--recent-roads", type=Path, help="separate GeoPF WFS response for the selected road IDs")
    cli.add_argument("--recent-sha256", help="SHA-256 of the recent raw response as recorded on acquisition")
    cli.add_argument("--include-connectors", action="store_true", help="check the expanded WFS request including deck links")
    cli.add_argument("--approach-map", type=Path, help="write the geometric approach chains as GeoJSON")
    args = cli.parse_args()
    result = audit(args.manifest, args.height_receipt, args.original_roads, args.recent_roads, args.recent_sha256,
                   include_connectors=args.include_connectors)
    if args.approach_map:
        args.approach_map.write_text(json.dumps(approach_map(result), indent=2, allow_nan=False) + "\n")
    print(json.dumps(result, indent=2, allow_nan=False))
