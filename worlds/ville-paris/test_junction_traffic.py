# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Exercise the recent WFS reader offline with the unmodified deck response and labelled mutations."""

import copy
import json
import os
from pathlib import Path
import runpy
import tempfile
import unittest
from urllib.parse import parse_qs, urlparse

HERE = Path(__file__).resolve().parent
audit = runpy.run_path(str(HERE / "check-junction-traffic.py"))
DECK = HERE / "visit/reference/deck-road.geojson"
DIGEST = "12b2d3b71b236e6ec2ac7a2ddab7479c72eaf1eeccb97d0d5a4ead6c09f9fbaa"
KEY = audit["DECK"]
RAW = json.loads(DECK.read_bytes())
BLOCK = json.loads(audit["BLOCK"].read_bytes())
AXES = {f["id"]: [tuple(pt[:2]) for pt in f["geometry"]["coordinates"]]
        for f in BLOCK["features"] if f["properties"]["layer"] == "troncon_de_route"}


class RecentRoads(unittest.TestCase):
    def read(self, raw, ids=(KEY,)):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "simulated.geojson"
            path.write_text(json.dumps(raw))
            return audit["recent_records"](path, audit["sha"](path.read_bytes()), {k: AXES[k] for k in ids})

    def test_real_local_wfs_and_order(self):
        result = audit["recent_records"](DECK, DIGEST, {KEY: AXES[KEY]})
        road = result["features"][KEY]
        self.assertEqual(result["service_timestamp"], RAW["timeStamp"])
        self.assertEqual(road["modified"], "2023-08-27T10:03:02.614Z")
        self.assertEqual((road["geometry_relation"], road["current_direction_in_retained_xy_order"]),
                         ("same_xy_order", "reverse"))
        raw = copy.deepcopy(RAW)
        raw["features"][0]["geometry"]["coordinates"].reverse()
        road = self.read(raw)["features"][KEY]
        self.assertEqual((road["geometry_relation"], road["current_direction_in_retained_xy_order"]),
                         ("reversed_xy_order", "forward"))
        self.assertEqual(road["current_attributes"]["sens_de_circulation"], "Sens inverse")
        raw["features"][0]["geometry"]["coordinates"][0][0] += 1e-8
        road = self.read(raw)["features"][KEY]
        self.assertEqual(road["geometry_relation"], "changed_xy")
        self.assertIsNone(road["current_direction_in_retained_xy_order"])

    def test_partial_attributes_and_absent_features(self):
        raw = copy.deepcopy(RAW)
        p = raw["features"][0]["properties"]
        p.pop("nombre_de_voies")
        p["largeur_de_chaussee"] = None
        p["sens_de_circulation"] = "Non renseigné"
        other = audit["NODES"]["bridge_quai_de_grenelle"][0]
        roads = self.read(raw, (KEY, other))["features"]
        self.assertEqual(roads[other]["geometry_relation"], "id_not_returned")
        self.assertEqual(roads[KEY]["null_keys"], ["largeur_de_chaussee"])
        self.assertEqual(roads[KEY]["absent_keys"], ["nombre_de_voies"])
        self.assertIsNone(roads[KEY]["current_direction_in_retained_xy_order"])

    def test_bounded_query_and_invalid_receipts(self):
        nodes = [audit["JUNCTION"]["common_endpoint"](AXES, anchors) for anchors in audit["NODES"].values()]
        requested = sorted(k for k, pts in AXES.items() if any(n in (pts[0], pts[-1]) for n in nodes))
        self.assertEqual(len(requested), 9)
        self.assertNotIn(KEY, requested)
        query = parse_qs(urlparse(audit["recent_request"](requested)).query)
        self.assertIn(audit["recent_request"](requested), (HERE / "visit/junction-traffic.md").read_text())
        self.assertEqual(query["COUNT"], ["9"])
        self.assertEqual(query["CQL_FILTER"], ["cleabs IN (" + ",".join(f"'{k}'" for k in requested) + ")"])
        with self.assertRaisesRegex(ValueError, "duplicate source ID"):
            self.read(RAW, requested)
        raw = copy.deepcopy(RAW)
        raw["numberReturned"] = raw["numberMatched"] = raw["totalFeatures"] = 2
        raw["features"] *= 2
        with self.assertRaisesRegex(ValueError, "duplicate source ID"):
            self.read(raw, requested + [KEY])
        with self.assertRaisesRegex(ValueError, "truncated"):
            self.read({**RAW, "numberMatched": 2})
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            audit["recent_records"](DECK, "0" * 64, {KEY: AXES[KEY]})


class BridgeApproaches(unittest.TestCase):
    def test_metric_route_respects_interior_vertices_and_other_junctions(self):
        a, b, c, d = (0, 0), (1, 0), (1, 1), (2, 0)
        roads = {"short": [a, b], "through": [b, d], "bend": [a, (1, 4), d],
                 "first": [c, a], "second": [c, d], "crossing": [(-1, 0), a, d],
                 KEY: [a, d]}
        def route(blocked):
            return audit["approach_chain"](roads, a, d, blocked, lambda p: p)
        self.assertEqual(route(set()), (("short", "forward"), ("through", "forward")))
        self.assertEqual(route({b}), (("first", "reverse"), ("second", "forward")))
        self.assertEqual(route({b, c}), (("bend", "forward"),))
        del roads["bend"]
        self.assertIsNone(route({b, c}))
        roads["bend"] = [(1e-10, 0), d]
        self.assertIsNone(route({b, c}))

    def test_deck_projection_uses_arclength_and_preserves_a_short_gap(self):
        roads = {"a": [(0, 0), (0, 2), (1, 2)], "b": [(3, 2), (1, 2)]}
        def strip(left, right):
            return [[(left, 1), (left, 3), (right, 1)], [(left, 3), (right, 1), (right, 3)]]
        faces = strip(.5, 1.01) + strip(1.02, 2)
        row = audit["approach_coverage"]([("a", "forward"), ("b", "reverse")], roads, lambda p: p, faces)
        self.assertEqual(row["length_m"], 5)
        self.assertEqual(row["road_projection_m"], [[2.5, 3.01], [3.02, 4]])
        self.assertEqual(row["missing_projection_m"], [[0, 2.5], [3.01, 3.02], [4, 5]])
        self.assertEqual(row["links"][1]["lon_lat"], [(1, 2), (3, 2)])

    def test_source_direction_at_opposite_ends_and_missing_evidence(self):
        nodes = {end: dict(approaches={"axis": dict(node_is_stored_start=start)})
                 for end, start in [("a", True), ("b", False)]}
        for direction, expected in [
            ("forward", ["away_from_node", "toward_node"]),
            ("reverse", ["toward_node", "away_from_node"]),
            ("both", ["both", "both"]), (None, ["unknown", "unknown"])
        ]:
            records = {"axis": dict(current_direction_in_retained_xy_order=direction)}
            roles = audit["junction_roles"](nodes, records)
            self.assertEqual([node["axis"] for node in roles.values()], expected)

    @unittest.skipUnless(os.environ.get("OSAGE_TRAFFIC_MANIFEST") and os.environ.get("OSAGE_HEIGHT_RECEIPT"),
                         "needs the local visit manifest and altimetry receipt")
    def test_archived_deck_and_synthetic_direction_snapshot(self):
        manifest, heights = (Path(os.environ[k]) for k in ("OSAGE_TRAFFIC_MANIFEST", "OSAGE_HEIGHT_RECEIPT"))
        original = audit["audit"](manifest, heights)
        approaches = original["bridge_approaches"]
        if "deck_departure" in original:
            vehicle = original["bridge_deck"]["vehicle"]
            departure = original["deck_departure"]
            self.assertAlmostEqual(departure["distance_along_traffic_axis_m"] + vehicle["along_stored_axis_m"],
                                   106.019874, places=5)
            self.assertEqual(departure["forward_dot_traffic_axis"], -vehicle["forward_dot_stored_axis"])
        self.assertEqual(approaches["deck_entry_lon_lat"], AXES[KEY][-1])
        self.assertEqual(approaches["additional_ids"], [
            "TRONROUT0000000000193956", "TRONROUT0000000230101770", "TRONROUT0000002203983082"])
        ids = approaches["requested_ids"]
        self.assertEqual(len(ids), 12)
        self.assertNotIn(KEY, ids)
        self.assertEqual(approaches["request_url"], audit["recent_request"](ids))
        data = json.loads(manifest.read_bytes())
        contact = json.loads((manifest.parents[1] / data["files"]["contact"]["path"]).read_bytes())
        faces = audit["JUNCTION"]["triangles"](contact, {"collider/road"})
        for name, length, gap in [("bridge_quai_jacques_chirac", 41.787778, 20.592025),
                                  ("bridge_quai_de_grenelle", 58.484786, 37.289032)]:
            chain = approaches["chains"][name]
            self.assertAlmostEqual(chain["length_m"], length, places=6)
            self.assertAlmostEqual(chain["road_projection_m"][0][0], gap, places=6)
            previous = original["nodes"][name]["lon_lat"]
            for link in chain["links"]:
                self.assertEqual(link["lon_lat"][0], previous)
                previous = link["lon_lat"][-1]
                # All five distinct links in this extract have two endpoints.
                a, b = [audit["PROJECT"](p, data["frame"]) for p in link["lon_lat"]]
                for i in range(100):
                    t = (i + .5) / 100
                    point = audit["JUNCTION"]["lerp"](a, b, t)
                    station = link["start_m"] + t * (link["end_m"] - link["start_m"])
                    inside = any(lo <= station <= hi for lo, hi in chain["road_projection_m"])
                    self.assertEqual(inside, audit["JUNCTION"]["mesh_at"](point, faces))
            self.assertEqual(previous, AXES[KEY][-1])
        snapshot = dict(RAW, numberReturned=12, numberMatched=12, totalFeatures=12, features=[])
        for i, key in enumerate(ids):
            feature = copy.deepcopy(RAW["features"][0])
            feature["id"] = f"synthetic.{i}"
            feature["properties"] = dict(cleabs=key, sens_de_circulation="Sens inverse" if i % 2 else "Sens direct")
            feature["geometry"]["coordinates"] = AXES[key][::-1] if i % 2 else AXES[key]
            snapshot["features"].append(feature)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "fixture.json"
            path.write_text(json.dumps(snapshot))
            digest = audit["sha"](path.read_bytes())
            with self.assertRaisesRegex(ValueError, "counts disagree"):
                audit["audit"](manifest, heights, recent_roads=path, recent_sha256=digest)
            result = audit["audit"](manifest, heights, recent_roads=path, recent_sha256=digest, include_connectors=True)
        self.assertEqual(result["nodes"], original["nodes"])
        layer = audit["approach_map"](result)
        self.assertEqual(layer["sources"]["recent_wfs_sha256"], digest)
        self.assertNotIn("recent_wfs_sha256", result["sources"])
        self.assertEqual(len(layer["features"]), 7)
        self.assertEqual([f["properties"]["recent_direction"] for f in layer["features"]],
                         ["consistent", "consistent", "opposed", "opposed", "consistent", "consistent", "opposed"])
        self.assertEqual(result["lane_movements_and_signal_phases"], original["lane_movements_and_signal_phases"])
        recent = result["recent_wfs"]
        self.assertEqual(recent["request_url"], approaches["request_url"])
        shared, = original["shared_axes"]
        self.assertEqual([links[shared] for links in recent["junction_axis_roles"].values()],
                         ["toward_node", "away_from_node"])
        records = recent["features"]
        self.assertTrue(all(r["current_direction_in_retained_xy_order"] == "forward" for r in records.values()))
        for key in approaches["additional_ids"]:
            del records[key]
        audit["compare_directions"](approaches, records)
        for chain in approaches["chains"].values():
            for link in chain["links"]:
                self.assertEqual(link["recent_direction"] == "unknown", link["id"] in approaches["additional_ids"])


if __name__ == "__main__":
    unittest.main()
