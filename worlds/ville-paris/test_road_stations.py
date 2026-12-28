# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Directed road and finite portal controls. No synthetic portal is a mapped claim."""

import copy
import hashlib
import json
import math
import os
from pathlib import Path
import tempfile
import unittest

from road_stations import HERE, TRAFFIC, axis, cook, crossing, passage_times

DECK = HERE / "visit/reference/deck-road.geojson"
DIGEST = "12b2d3b71b236e6ec2ac7a2ddab7479c72eaf1eeccb97d0d5a4ead6c09f9fbaa"
KEY = TRAFFIC["DECK"]


def pin(path, obj):
    data = json.dumps(obj).encode()
    path.write_bytes(data)
    return hashlib.sha256(data).hexdigest()


class Stations(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.roads = Path(temp.name) / "roads.json"
        self.portals = Path(temp.name) / "portals.json"
        self.raw = json.loads(DECK.read_bytes())
        self.first = self.raw["features"][0]
        self.second = copy.deepcopy(self.first)
        self.second["properties"].update(cleabs="second", sens_de_circulation="Sens direct")
        self.raw["features"].append(self.second)
        self.raw.update(totalFeatures=2, numberReturned=2, numberMatched=2)
        # One degree of longitude on the equator. Distances below are metres.
        self.x = math.degrees(1 / 6378137)
        self.y = self.x / (1 - 6.6943799901413165e-3)
        self.first["geometry"]["coordinates"] = [self.p(100, 0), self.p(0, 0)]
        self.second["geometry"]["coordinates"] = [self.p(100, 0), self.p(100, 50), self.p(100, 100)]
        self.evidence = dict(source="synthetic L", entry=self.gate(25),
                             exit=[self.p(90, 50), self.p(110, 50)])
        self.recipe = dict(roads_sha256=pin(self.roads, self.raw),
                           portals_sha256=pin(self.portals, self.evidence),
                           links=[dict(id=KEY, direction="reverse"), dict(id="second", direction="forward")])

    def p(self, x, y):
        return [x*self.x, y*self.y]

    def gate(self, x):
        return [self.p(x, -5), self.p(x, 5)]

    def route(self):
        return cook(self.roads, self.portals, self.recipe)

    def test_retained_ign_axis(self):
        route = axis(DECK, DIGEST, self.recipe["links"][:1])
        self.assertAlmostEqual(route["length_m"], 106.0204, places=4)
        self.assertEqual(route["vertices"][0], [2.28851673, 48.85488693, 36.1])
        self.assertEqual(route["sections"][0]["lanes"], 2)
        with self.assertRaisesRegex(ValueError, "direction"):
            axis(DECK, DIGEST, [dict(id=KEY, direction="forward")])

    def test_bend_and_shared_vertex(self):
        route = self.route()
        self.assertAlmostEqual(route["length_m"], 200)
        self.assertAlmostEqual(route["entry"]["station_m"], 25)
        self.assertAlmostEqual(route["exit"]["station_m"], 150)
        self.assertAlmostEqual(route["covered_m"], 125)
        self.assertEqual(route["sections"][1]["first"], 1)
        self.assertAlmostEqual(route["exit"]["xz_m"][1], -50)

    def test_source_and_listener_cross_on_different_ticks(self):
        def track(s):
            return [min(s, 100), -max(0, s-100)]
        frames = [dict(tick=120+i, source_xz_m=track(i), listener_xz_m=track(i-5.4)) for i in range(201)]
        result = passage_times(self.route(), frames, 60)
        for k, s in (("entry", 25), ("exit", 150)):
            self.assertAlmostEqual(result["source"][k]["seconds"], s/60)
            self.assertAlmostEqual(result["listener"][k]["seconds"], (s+5.4)/60)
        with self.assertRaisesRegex(ValueError, "clock"):
            passage_times(self.route(), frames[::2], 60)
        for frame in frames:
            frame["listener_xz_m"] = [0, 0]
        with self.assertRaisesRegex(ValueError, "crossing"):
            passage_times(self.route(), frames, 60)

    @unittest.skipUnless(os.getenv("OSAGE_TUNNEL_DRIVE"), "requires both fixed-step drive traces")
    def test_recorded_tunnel(self):
        path = Path(os.environ["OSAGE_TUNNEL_DRIVE"])
        for src in (path, path.with_suffix(".wet.json")):
            trace = json.loads(src.read_bytes())
            lo, hi = trace["solids"][2]
            route = {role: dict(section_xz_m=[[lo[0], z], [hi[0], z]])
                     for role, z in (("entry", lo[2]), ("exit", hi[2]))}
            frames = []
            for state in trace["frames"]:
                x, _, z = state["center_m"]
                frames.append(dict(tick=state["tick"], source_xz_m=[x, z], listener_xz_m=[x, z-5.4]))
            result = passage_times(route, frames, trace["hz"])
            for role, delay in (("listener", .36), ("source", 0)):
                for k, seconds in (("entry", 3), ("exit", 9)):
                    self.assertAlmostEqual(result[role][k]["seconds"], seconds+delay, delta=2e-6)

    def test_trace_identity(self):
        import subprocess
        import sys
        recipe = self.roads.parent / "recipe.json"
        trace = recipe.with_name("trace.json")
        digest = pin(recipe, self.recipe)
        route = self.route()
        data = dict(hz=60, frame=route["frame"], recipe_sha256=digest, frames=[
            dict(tick=i, source_xz_m=p, listener_xz_m=p) for i, p in enumerate(route["xz_m"])])
        command = [sys.executable, HERE / "road_stations.py", self.roads, self.portals, recipe, "--trace", trace]
        trace_hash = pin(trace, data)
        receipt = json.loads(subprocess.check_output(command))
        self.assertEqual(receipt["trace_sha256"], trace_hash)
        self.assertAlmostEqual(receipt["passages"]["listener"]["exit"]["seconds"], 2/60)
        pin(trace, dict(data, recipe_sha256="0"*64))
        bad = subprocess.run(command, capture_output=True)
        self.assertNotEqual(bad.returncode, 0)
        self.assertIn(b"route mismatch", bad.stderr)

    def test_pins(self):
        for path in (self.roads, self.portals):
            data = path.read_bytes()
            path.write_bytes(data + b' ')
            with self.assertRaisesRegex(ValueError, "digest"):
                self.route()
            path.write_bytes(data)

    def test_no_provenance_or_swapped_portals(self):
        entry, exit_ = self.evidence["entry"], self.evidence["exit"]
        for pair in (dict(source="", entry=entry, exit=exit_), dict(source="test", entry=exit_, exit=entry)):
            self.recipe["portals_sha256"] = pin(self.portals, pair)
            with self.assertRaises(ValueError):
                self.route()

    def test_divided_or_restricted_road(self):
        for k, v in (("sens_de_circulation", None), ("acces_vehicule_leger", None),
                     ("etat_de_l_objet", "Projet"), ("reserve_aux_bus", True), ("prive", True)):
            raw = copy.deepcopy(self.raw)
            raw["features"][1]["properties"][k] = v
            self.recipe["roads_sha256"] = pin(self.roads, raw)
            with self.assertRaises(ValueError):
                self.route()

    def test_different_decks_or_zero_length(self):
        for start in ([*self.p(100, 0), 8], self.p(101, 0), self.p(100, 0)):
            self.second["geometry"]["coordinates"] = [start, self.p(100, 0), self.p(100, 50)]
            self.recipe["roads_sha256"] = pin(self.roads, self.raw)
            with self.assertRaises(ValueError):
                self.route()

    def test_miss_overlap_touch_and_double_crossing(self):
        route = self.route()
        for a, b in (((20, 2), (20, 4)), ((0, 1), (0, -1)), ((100, -1), (100, 110)),
                     ((95, -5), (105, 5)), ((50, 0), (50, 30)), ((25, -25), (125, 75))):
            with self.subTest(a=a, b=b), self.assertRaises(ValueError):
                crossing(route, [self.p(*a), self.p(*b)])


if __name__ == "__main__":
    unittest.main()
