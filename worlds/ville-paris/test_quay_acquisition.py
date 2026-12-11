# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path

import pilot_crop
import quay_acquisition as acquire
import quay_delivery as delivery


class QuayEvidenceTests(unittest.TestCase):
    def test_sections_have_two_edges_handle_holes_and_do_not_select_a_parallel_surface(self):
        a, b = (-10, 0), (10, 0)
        outer = [(-5, -5), (5, -5), (5, 5), (-5, 5), (-5, -5)]
        hole = [(-1, -1), (1, -1), (1, 1), (-1, 1), (-1, -1)]
        self.assertEqual(delivery.intervals(a, b, [outer]), [(0.25, 0.75)])
        self.assertEqual(delivery.intervals(a, b, [outer, hole]), [(0.25, 0.45), (0.55, 0.75)])
        self.assertEqual(delivery.intervals((0, 0), b, [outer]), [])
        self.assertEqual(delivery.intervals((-10, 5.1), (10, 5.1), [outer]), [])
        hull = acquire.hull([a, b, (-10, 10), (10, 10), (3, 5)])
        self.assertAlmostEqual(pilot_crop.area(hull), 200)

    def test_two_levels_same_xy_with_a_hashed_pavement_and_floor_delivery(self):
        # Construct local observations, then exercise the real geographic delivery reader.
        x, y = 647800, 6861850

        def geo(dx, dy):
            return list(pilot_crop.geographic(x + dx, y + dy))

        ring = [geo(-2, -2), geo(2, -2), geo(2, 2), geo(-2, 2), geo(-2, -2)]
        area = {
            "type": "Feature",
            "id": "walk-34",
            "properties": {"alignment": "lower", "pedestrian_access": True},
            "geometry": {"type": "Polygon", "coordinates": [ring]},
        }
        obs = {
            "type": "Feature",
            "id": "shot-27",
            "properties": {
                "alignment": "lower",
                "height_m": 30.0,
                "surface_id": "walk-34",
                "method": "raster-MNT",
            },
            "geometry": {"type": "Point", "coordinates": geo(0, 0)},
        }
        row = {"station_m": 0, "transect_en_m": [(x - 10, y), (x + 10, y)], "road_deck_overlap": True}
        plan = {
            "manifest_sha256": "fixture",
            "stations": {"lower": [row, dict(row, station_m=1, road_deck_overlap=False)], "upper": [row]},
        }
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)

            def dataset(name, f, role):
                raw = json.dumps({"type": "FeatureCollection", "features": [f]}).encode()
                (base / name).write_bytes(raw)
                return {
                    "role": role,
                    "source": "control fixture",
                    "licence": "test fixture",
                    "edition": "test",
                    "horizontal": "OGC:CRS84",
                    "vertical": "NGF-IGN69",
                    "file": name,
                    "sha256": hashlib.sha256(raw).hexdigest(),
                }

            p = dataset("a.geojson", area, "pavement")
            obs["properties"]["surface_sha256"] = p["sha256"]

            def evaluate(alt, extra=()):
                index = base / "index.json"
                acquire.write(index, {"visit_manifest_sha256": "fixture", "datasets": [p, *extra, alt]})
                surfaces, samples = delivery.parse_package(index, plan)
                return [r["state"] for r in delivery.assess(plan, surfaces, samples, 0.5)["stations"]]

            g = dataset("g.geojson", obs, "height")
            self.assertEqual(evaluate(g), ["missing-floor", "partial-floor", "missing-edges"])
            with self.assertRaisesRegex(ValueError, "vertical"):
                evaluate(dict(g, vertical="unknown"))
            with self.assertRaisesRegex(ValueError, "digest"):
                evaluate(dict(g, sha256="0" * 64))
            obs["properties"]["method"] = "classified-floor"
            self.assertEqual(evaluate(dataset("g.geojson", obs, "height"))[0], "missing-floor")
            obs["properties"]["level_reference"] = "fixture-identified lower walkway"
            self.assertEqual(evaluate(dataset("g.geojson", obs, "height"))[0], "partial-floor")
            second_area = dict(area, properties={"alignment": "upper", "pedestrian_access": True})
            second = dataset("b.geojson", second_area, "pavement")
            self.assertEqual(
                evaluate(dataset("g.geojson", obs, "height"), [second]),
                ["partial-floor", "partial-floor", "missing-floor"],
            )
            obs["properties"]["surface_sha256"] = second["sha256"]
            self.assertEqual(
                evaluate(dataset("g.geojson", obs, "height"), [second]),
                ["missing-floor", "missing-floor", "missing-floor"],
            )
            obs["properties"]["surface_sha256"] = p["sha256"]
            obs["properties"]["surface_id"] = "other-floor"
            self.assertEqual(evaluate(dataset("g.geojson", obs, "height"))[:2], ["missing-floor", "missing-floor"])

    def test_one_measurement_cannot_establish_crossfall_and_ids_are_dataset_qualified(self):
        ends = [(-2, 0), (2, 0)]

        def shot(x, z):
            return {"id": "27", "dataset_sha256": str(x), "height_m": z, "xy_en_m": (x, 0)}

        point = shot(0, 30.01)
        section, grade = delivery.section_samples(ends, [point], 3)
        self.assertIsNone(grade)
        self.assertEqual(section["midpoint"]["observation"]["id"], "27")
        section, grade = delivery.section_samples(ends, [shot(-1.99, 30), point, shot(1.99, 30.08)], 0.5)
        self.assertEqual(len({v["observation"]["dataset_sha256"] for v in section.values()}), 3)
        self.assertAlmostEqual(grade, 0.08 / 3.98)
        _, grade = delivery.section_samples(ends, [shot(-1.99, 30), point, shot(1.99, 30.08), shot(1.99, 36)], 0.5)
        self.assertIsNone(grade)
        _, grade = delivery.section_samples(ends, [point, dict(point, id="duplicate")], 3)
        self.assertIsNone(grade)

    @unittest.skipUnless(
        os.environ.get("OSAGE_QUAY_MANIFEST") and os.environ.get("OSAGE_QUAY_CACHE"),
        "needs the pinned Grenelle manifest and local observation cache",
    )
    def test_archived_tiles_stations_and_transition_gaps(self):
        with tempfile.TemporaryDirectory() as tmp:
            plan = acquire.package(
                Path(os.environ["OSAGE_QUAY_MANIFEST"]), Path(os.environ["OSAGE_QUAY_CACHE"]), Path(tmp)
            )
            self.assertEqual(plan["cached_mnt_sample_count"], 1198)
            self.assertEqual(len(plan["windows"]), 4)
            self.assertEqual(
                (Path(tmp) / "search.geojson").read_bytes(),
                (pilot_crop.REFERENCE / "quay-search.geojson").read_bytes(),
            )
            for axis, deck, gap, nearest in [
                ("upper_quai_de_grenelle", 0, 28.18, 23.62),
                ("lower_port_de_grenelle", 7, 16.47, 11.24),
            ]:
                rows = plan["stations"][axis]
                self.assertEqual([s["station_m"] for s in rows], list(range(101)))
                self.assertTrue(
                    all(r["catalogue_id"] == "metadata.11258" and r["transect_ends_in_catalogue"] for r in rows)
                )
                self.assertEqual(sum(r["road_deck_overlap"] for r in rows), deck)
                self.assertAlmostEqual(plan["transitions"][axis]["distance_to_support_m"], gap, places=2)
                self.assertAlmostEqual(
                    min(r["nearest_cached_mnt"]["distance_to_transect_m"] for r in rows), nearest, places=2
                )


if __name__ == "__main__":
    unittest.main()
