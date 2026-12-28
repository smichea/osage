# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import hashlib
import json
import math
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
            "manifest_sha256": "fixture", "road_deck_faces_en_m": [],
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

            for invalid in (-1, True, 1.5, "1"):
                obs["properties"]["access_order"] = invalid
                with self.assertRaisesRegex(ValueError, "access_order"):
                    evaluate(dataset("g.geojson", obs, "height"))
            del obs["properties"]["access_order"]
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

    def test_longitudinal_uses_observed_run_and_stays_inside_one_pavement(self):
        outer = [(-2, -1), (2, -1), (2, 3), (-2, 3), (-2, -1)]
        polygon = [outer]
        surfaces = {("area", "walk"): ("lower", [polygon])}
        stations = [
            dict(station_m=y, transect_en_m=[(-5, y), (5, y)], road_deck_overlap=False)
            for y in range(3)
        ]
        plan = dict(manifest_sha256="fixture", road_deck_faces_en_m=[], stations={"lower": stations, "upper": stations})
        samples = [
            dict(id=f"{x}/{y}", axis="lower", surface=("area", "walk"), dataset_sha256="survey",
                 method="surveyed-floor", level_reference="bank", xy=(x, y), height_m=30 - .03*y + .02*x)
            for y in (0, 1.1, 2) for x in (-2, 0, 2)
        ]

        def report():
            return delivery.assess(plan, surfaces, samples, .2)["stations"]

        rows = report()
        self.assertIsNone(rows[0]["longitudinal_from_previous"])
        self.assertIsNone(rows[3]["longitudinal_from_previous"])
        self.assertAlmostEqual(rows[1]["candidates"][0]["transect_width_m"], 4)
        self.assertAlmostEqual(rows[1]["candidates"][0]["crossfall_estimate_m_per_m"], .02)
        chord = rows[1]["longitudinal_from_previous"]
        self.assertEqual(chord["state"], "measured-chord")
        self.assertAlmostEqual(chord["horizontal_m"], 1.1)
        self.assertAlmostEqual(chord["grade_m_per_m"], -.03)
        self.assertEqual(chord["observations"][1], {"dataset_sha256": "survey", "id": "0/1.1"})
        polygon.append([(-.1, .4), (.1, .4), (.1, .6), (-.1, .6), (-.1, .4)])
        self.assertEqual(report()[1]["longitudinal_from_previous"]["state"], "boundary-contact")
        polygon.pop()
        midpoint = rows[1]["candidates"][0]["section_samples"]["midpoint"]["observation"]
        for xy in ((0, 0), (0, -.1)):
            midpoint["xy_en_m"] = xy
            self.assertEqual(delivery.longitudinal(rows[0], rows[1], surfaces)["state"], "no-forward-run")
        rows[1]["candidates"][0]["polygon_index"] = 1
        self.assertEqual(delivery.longitudinal(rows[0], rows[1], surfaces)["state"], "different-pavement")
        self.assertEqual(delivery.longitudinal(rows[0], rows[2], surfaces)["state"], "station-gap")
        samples.pop(4)
        self.assertEqual([row["longitudinal_from_previous"]["state"] for row in report()[1:3]],
                         ["incomplete-sections"] * 2)

    def test_access_observations_keep_level_order_and_both_endpoints(self):
        ring = [(-2, -4), (2, -4), (2, 1), (-2, 1), (-2, -4)]
        polygon = [ring]
        surface = ("area", "ramp")
        surfaces = {surface: ("port", [polygon])}
        tie = dict(en_m=(0, -3.1), sample=dict(support="collider/road", y=.21, clearance=.01))
        transition = dict(model_access=dict(origin_height_m=36), capsule=dict(steered=dict(tie=tie)))
        station = dict(station_m=0, transect_en_m=[(-5, 0), (5, 0)], road_deck_overlap=True)
        plan = dict(manifest_sha256="fixture", road_deck_faces_en_m=[], stations={"port": [station]}, transitions={"port": transition})
        points = [
            dict(id=str(i), dataset_sha256="survey", axis="port", surface=surface, method="surveyed-floor",
                 level_reference="ramp", xy=xy, height_m=height, access_order=i if i < 3 else None)
            for i, (xy, height) in enumerate([((0, -3), 36.3), ((0, -1), 36.1), ((0, 0), 36),
                                               ((-2, 0), 36), ((2, 0), 36)])
        ]

        def access(rows):
            return delivery.assess(plan, surfaces, rows, .25)["access_transitions"]["port"]

        result = access(points[::-1])
        self.assertEqual(result["state"], "profile-for-review")
        self.assertEqual(result["longest_chord_m"], 2)
        self.assertAlmostEqual(result["chords"][0]["grade_m_per_m"], -.1)
        comparison = result["tie_comparisons"]["steered"]
        self.assertAlmostEqual(comparison["horizontal_m"], .1)
        self.assertAlmostEqual(comparison["observed_minus_model_m"], .1)
        self.assertEqual(comparison["support"], "collider/road")
        for change, expected in [
            (dict(access_order=2), "incomplete-or-ambiguous-order"),
            (dict(access_order=None), "incomplete-or-ambiguous-order"),
            (dict(level_reference=""), "unidentified-floor"),
            (dict(method="raster-MNT"), "unidentified-floor"),
            (dict(surface=("area", "other")), "different-pavement"),
            (dict(xy=(0, -3)), "conflicting-heights"),
            (dict(xy=(0, -3), height_m=36.3), "no-horizontal-run"),
        ]:
            with self.subTest(change=change):
                self.assertEqual(access([points[0], dict(points[1], **change), *points[2:]])["state"], expected)
        self.assertEqual(access([dict(points[0], access_order=2), points[1], dict(points[2], access_order=0),
                                 *points[3:]])["state"], "different-midpoint")
        polygon.append([(-.1, -2.1), (.1, -2.1), (.1, -1.9), (-.1, -1.9), (-.1, -2.1)])
        self.assertEqual(access(points)["state"], "boundary-contact")
        polygon.pop()
        tie["en_m"] = (1, -3)
        self.assertEqual(access(points)["state"], "outside-tie-radius")
        transition["capsule"].clear()
        self.assertEqual(access(points)["state"], "missing-model-tie")

    def test_deck_spans_keep_both_windings_shared_edges_and_point_contacts(self):
        faces = [[(0, 0), (2, 0), (2, 2)], [(0, 0), (0, 2), (2, 2)]]
        faces += [faces[0], [(3, 1), (4, 2), (4, 3)], [(5, 0), (5, 1), (5, 2)]]
        self.assertEqual(acquire.deck_spans((-1, 1), (6, 1), faces), [[1, 3], [4, 4]])
        self.assertEqual(acquire.deck_spans((6, 1), (-1, 1), faces), [[3, 3], [4, 6]])
        self.assertEqual(acquire.deck_spans((1, 0), (2, 0), faces), [[0, 1]])
        self.assertEqual(acquire.deck_spans((1, 1), (1, 1), faces), [[0, 0]])
        self.assertFalse(acquire.deck_spans((-1, 1), (-1, 1), faces))

    def test_off_axis_deck_filters_sections_points_and_chords(self):
        # The road centre at x=0 misses every bridge triangle in this fixture.
        polygon = [[(1, -1), (5, -1), (5, 2), (1, 2), (1, -1)]]
        surfaces = {("area", "walk"): ("lower", [polygon])}
        stations = [dict(station_m=y, transect_en_m=[(-6, y), (6, y)], road_deck_overlap=False)
                    for y in (0, 1)]
        plan = dict(manifest_sha256="fixture", stations={"lower": stations})
        samples = [dict(id=f"{x}/{y}", axis="lower", surface=("area", "walk"), dataset_sha256="survey",
                        method="raster-MNT", level_reference=None, xy=(x, y), height_m=30 + .02*x + .04*y)
                   for y in (0, 1) for x in (1, 3, 5)]

        def report():
            return delivery.assess(plan, surfaces, samples, .25)["stations"]

        with self.assertRaisesRegex(ValueError, "regenerate"):
            report()
        plan["road_deck_faces_en_m"] = [[(2, -.5), (2, .5), (4, .5)]]
        first, second = report()
        self.assertEqual(first["state"], "missing-floor")
        (lo, hi), = first["candidates"][0]["road_deck_spans_m"]
        self.assertAlmostEqual(lo, 1, places=9)
        self.assertAlmostEqual(hi, 2, places=9)
        self.assertEqual(second["state"], "three-point-section")
        # A separate interval beyond the pavement needs no level identification.
        plan["road_deck_faces_en_m"] = [[(-2, -.5), (-2, .5), (-1, .5)]]
        self.assertEqual(report()[0]["state"], "three-point-section")
        # The measured midpoint can lie off the transect within the search radius.
        plan["road_deck_faces_en_m"] = [[(2, .1), (4, .1), (3, .3)]]
        samples[1]["xy"] = (3, .2)
        self.assertEqual(report()[0]["state"], "partial-floor")
        samples[1]["xy"] = (3, 0)
        self.assertEqual(report()[1]["longitudinal_from_previous"]["state"], "unidentified-floor")
        # The measurements straddle a deck even if none is on it.
        plan["road_deck_faces_en_m"] = [[(1.9, .1), (2.1, .1), (2, .3)]]
        samples[0]["xy"], samples[1]["xy"] = (1, .2), (3, .2)
        self.assertEqual(report()[0]["state"], "partial-floor")
        for sample in samples:
            sample.update(method="surveyed-floor", level_reference="port")
        self.assertEqual(report()[0]["state"], "three-point-section")
        plan["road_deck_faces_en_m"] = [[(2, .3), (4, .3), (3, .7)]]
        self.assertAlmostEqual(report()[1]["longitudinal_from_previous"]["grade_m_per_m"], .05)

    def test_support_height_filters_by_name_and_keeps_each_winding(self):
        shape = dict(name="collider/quay", positions=[0, 0, 0, 0, 1, 2, 2, 3, 0],
                     indices=[0, 1, 2, 2, 1, 0, 0, 0, 1])
        shapes = [dict(shape, name="collider/road"), shape]
        hits = acquire.support_heights(shapes, (.5, .5), 30, "collider/quay")
        self.assertEqual([(h["shape_index"], h["triangle_index"], h["winding_y"]) for h in hits],
                         [(1, 0, "up"), (1, 1, "down")])
        self.assertEqual([h["height_m"] for h in hits], [31, 31])
        self.assertFalse(acquire.support_heights(shapes, (2, 2), 30, "collider/quay"))

    @unittest.skipUnless(
        os.environ.get("OSAGE_QUAY_MANIFEST") and os.environ.get("OSAGE_QUAY_CACHE"),
        "needs the pinned Grenelle manifest and local observation cache",
    )
    def test_archived_tiles_stations_and_transition_gaps(self):
        with tempfile.TemporaryDirectory() as tmp:
            plan = acquire.package(
                Path(os.environ["OSAGE_QUAY_MANIFEST"]), Path(os.environ["OSAGE_QUAY_CACHE"]), Path(tmp), walk=True
            )
            self.assertEqual(plan["cached_mnt_sample_count"], 1198)
            layer = json.loads((Path(tmp) / "deck-overlaps.geojson").read_bytes())
            self.assertEqual(layer["contact_sha256"], plan["contact_sha256"])
            self.assertEqual(layer["transects_sha256"], plan["transects_sha256"])
            self.assertEqual(len(plan["road_deck_faces_en_m"]), 248)
            self.assertEqual(len(layer["features"]), 13)
            for f in layer["features"]:
                props = f["properties"]
                self.assertEqual(props["axis"], "lower_port_de_grenelle")
                row = plan["stations"][props["axis"]][props["station_m"]]
                self.assertIn([props["start_m"], props["end_m"]], row["road_deck_spans_m"])
                for point, k in zip(f["geometry"]["coordinates"], ("start_m", "end_m"), strict=True):
                    self.assertAlmostEqual(math.dist(pilot_crop.projected(*point), row["transect_en_m"][0]),
                                           props[k], places=5)
            self.assertFalse(any(s["road_deck_spans_m"] for s in plan["stations"]["upper_quai_de_grenelle"]))
            lower_rows = plan["stations"]["lower_port_de_grenelle"]
            self.assertEqual([s["station_m"] for s in lower_rows if s["road_deck_spans_m"]], list(range(9)))
            for i, length in [(7, 4.66917), (8, .35465)]:
                (lo, hi), = lower_rows[i]["road_deck_spans_m"]
                self.assertFalse(lower_rows[i]["road_deck_overlap"])
                self.assertAlmostEqual(hi - lo, length, places=5)
            # A synthetic side pavement crosses the short span at station 8.
            # Its endpoints are clear and its centre is under the published road.
            a, b = lower_rows[8]["transect_en_m"]
            lo, hi = lower_rows[8]["road_deck_spans_m"][0]
            mid = (lo + hi) / 2
            ux, uy = [(q - p) / math.dist(a, b) for p, q in zip(a, b)]

            def local(t, offset):
                return (a[0] + (mid + t) * ux - offset * uy, a[1] + (mid + t) * uy + offset * ux)

            ring = [local(t, off) for t, off in [(-1, -.4), (1, -.4), (1, .4), (-1, .4), (-1, -.4)]]
            axis = "lower_port_de_grenelle"
            key = ("fixture", "side")
            surfaces = {key: (axis, [[ring]])}
            observations = [dict(id=str(t), xy=local(t, 0), surface=key, axis=axis, method="raster-MNT",
                                 dataset_sha256="fixture", level_reference=None, height_m=30 + .02*t)
                            for t in (-1, 0, 1)]

            def side_section():
                result = delivery.assess(plan, surfaces, observations, .25)
                return next(r for r in result["stations"] if r["alignment"] == axis and r["station_m"] == 8)

            section = side_section()
            self.assertEqual(section["state"], "missing-floor")
            candidate, = section["candidates"]
            self.assertTrue(candidate["level_reference_required"])
            (start, end), = candidate["road_deck_spans_m"]
            self.assertAlmostEqual(end - start, hi - lo, places=7)
            for h in observations:
                h.update(method="classified-floor", level_reference="fixture lower port")
            self.assertAlmostEqual(side_section()["candidates"][0]["crossfall_estimate_m_per_m"], .02)
            # Independent point-in-mesh checks in the original visit frame.
            manifest = Path(os.environ["OSAGE_QUAY_MANIFEST"])
            metadata = acquire.read_manifest(manifest)
            frame = acquire.VisitFrame(metadata["frame"])
            contact, _ = acquire.source(manifest.parent.parent / metadata["files"]["contact"]["path"])
            road = acquire.JUNCTION["triangles"](contact, {"collider/road"})
            for row in lower_rows[:10]:
                a, b = row["transect_en_m"]
                for i in range(201):
                    point = acquire.GEOMETRY["point"](a, b, i / 200)
                    over = acquire.JUNCTION["mesh_at"](frame.en_to_scene(*point), road)
                    distance = math.dist(a, point)
                    self.assertEqual(over, any(lo <= distance <= hi for lo, hi in row["road_deck_spans_m"]))
            empty = delivery.assess(plan, {}, [], .5)["stations"]
            self.assertEqual(len(empty), 202)
            self.assertTrue(all(r["state"] == "missing-edges" for r in empty))
            self.assertEqual(sum(r["longitudinal_from_previous"] is None for r in empty), 2)
            self.assertEqual(sum(r["longitudinal_from_previous"] == {"state": "incomplete-sections"}
                                 for r in empty), 200)
            self.assertEqual(len(plan["windows"]), 4)
            self.assertEqual(
                (Path(tmp) / "search.geojson").read_bytes(),
                (pilot_crop.REFERENCE / "quay-search.geojson").read_bytes(),
            )
            upper = plan["transitions"]["upper_quai_de_grenelle"]["model_access"]
            lower = plan["transitions"]["lower_port_de_grenelle"]["model_access"]
            self.assertEqual(upper["vertical"], "NGF-IGN69")
            self.assertEqual([r["value"] for r in upper["grid_intervals"]],
                             ["clear_3x3", "finite_center", "no_ground"])
            self.assertAlmostEqual(upper["chord_m"] - upper["grid_intervals"][-1]["start_m"], .066319, places=5)
            self.assertIsNone(upper["nearest_support"]["grid_height_m"])
            self.assertEqual(len(upper["nearest_support"]["quay_faces"]), 3)
            self.assertEqual([r["value"] for r in upper["quay_intervals"]], [True])
            self.assertEqual([r["value"] for r in lower["grid_intervals"]], ["clear_3x3"])
            self.assertEqual([r["value"] for r in lower["road_intervals"]], [True])
            self.assertEqual([r["value"] for r in lower["quay_intervals"]], [False])
            for endpoint in ("published_walk", "nearest_support"):
                levels = {f["winding_y"]: f["height_m"] for f in lower[endpoint]["road_faces"]}
                self.assertAlmostEqual(levels["up"] - levels["down"], 1.6, places=5)
                self.assertLess(abs(lower[endpoint]["grid_height_m"] - levels["up"]), .003)
            self.assertAlmostEqual(lower["nearest_support"]["quay_faces"][0]["height_m"], 36.59338, places=5)
            upper_walk = plan["transitions"]["upper_quai_de_grenelle"]["capsule"]
            lower_walk = plan["transitions"]["lower_port_de_grenelle"]["capsule"]
            for trial in upper_walk.values():
                self.assertEqual(trial["first_failure"]["tick"], 118)
                self.assertEqual(trial["first_failure"]["grid"], "finite_center")
                self.assertTrue(trial["first_failure"]["sample"]["grounded"])
                self.assertEqual(trial["turn_tick"], 117)
                self.assertIsNone(trial["round_trip_failure"])
                self.assertEqual(trial["tie"]["sample"]["support"], "collider/quay")
                self.assertAlmostEqual(trial["distance_to_support_m"], .599, places=3)
            self.assertIsNone(lower_walk["fixed"]["tie"])
            self.assertGreater(lower_walk["fixed"]["return_error_m"], .12)
            controlled = lower_walk["steered"]
            self.assertIsNone(controlled["first_failure"])
            self.assertIsNone(controlled["round_trip_failure"])
            self.assertEqual(controlled["turn_tick"], 444)
            self.assertLess(controlled["distance_to_support_m"], .014)
            self.assertLess(controlled["return_error_m"], .016)
            self.assertEqual(controlled["tie"]["sample"]["support"], "collider/road")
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
