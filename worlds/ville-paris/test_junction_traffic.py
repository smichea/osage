# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Exercise the recent WFS reader offline with the unmodified deck response and labelled mutations."""

import copy
import json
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


if __name__ == "__main__":
    unittest.main()
