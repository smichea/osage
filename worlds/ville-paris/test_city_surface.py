# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
from collections import defaultdict
import os
from pathlib import Path
import random
import unittest

import city_surface as surface
import official_footprint as official
from test_city_index import baseline, box


def faces(ring):
    a,b,c,d,_ = ring
    return [(a,b,c), (a,d,c)]


class SurfaceTests(unittest.TestCase):
    def test_priority_inside_each_material(self):
        # The overlap spans two rows and all four material classes.
        shapes = {7:[[box(0,79,10,4)]], 15:[[box(9.999,79,10,4)]]}
        with self.assertRaises(ValueError):
            surface.measure(shapes)
        expected, shared = official.adjusted(shapes)
        self.assertAlmostEqual(sum(shared.values()), .004)
        terrain = faces(box(0,80,20,2))
        water = faces(box(0,81,20,2))
        cells = surface._integrate(shapes, expected, terrain, water, secondary=15)
        for district, width in ((7,10), (15,9.999)):
            for actual, wanted in zip(cells[0,0,district]+cells[0,1,district],
                                      [width,width,0,0,0,0,width,width]):
                self.assertAlmostEqual(actual, wanted)

    @unittest.skipUnless(os.getenv("OSAGE_SKYLINE_VISIT") and
                         (official.ROOT/"assets/paris-data/arrondissements.geojson").exists(),
                         "requires registered Paris Data and the pilot")
    def test_municipal_water_by_cell(self):
        visit = Path(os.environ["OSAGE_SKYLINE_VISIT"])
        report, cells = surface.municipal_report(visit)
        self.assertEqual(len(report["districts"]), 20)
        self.assertEqual(report["tiles"], 16471)
        self.assertEqual(report["empty_tiles"], 16471-281)
        self.assertLess(report["outside_city_water_m2"], 1e-6)
        self.assertEqual(report["terrain_triangles"], 0)
        clipped = defaultdict(float)
        for tri in surface.pilot_water(visit)[0]:
            for tile, area in baseline([[list(tri)+[tri[0]]]]).items():
                clipped[tile] += area
        for (x,z,_), (_,terrain,water,both) in cells.items():
            self.assertEqual(terrain+both, 0)
            clipped[x,z] -= water
        self.assertLess(max(map(abs, clipped.values())), 1e-6)

    def test_duplicates_cannot_hide_hole(self):
        target = {1:[[box(0,0,81,81)]]}
        half = [(0,0),(81,0),(0,81)]
        result = surface.measure(target, terrain=[half, half[::-1]])
        self.assertEqual(result[0,0,1], [3280.5,3280.5,0,0])
        self.assertEqual(surface.summary(result)["missing_parts"], 1)
        # Diagonals cross inside the strip. Each combination covers a quarter.
        other = [(0,0),(81,0),(81,81)]
        self.assertEqual(surface.measure(target, [half], [other])[0,0,1], [1640.25]*4)
        self.assertEqual(surface.measure(target, faces(box(0,0,81,81)), [other])[0,0,1],
                         [0,3280.5,0,3280.5])

    def test_holes_districts_and_tiles(self):
        targets = {1:[[box(-81,-81,81,162),box(-40,-20,20,40)]], 2:[[box(0,-81,81,162)]]}
        soil = faces(box(-81,-81,162,100))
        river = faces(box(-60,-81,100,162))
        cells = surface.measure(targets, soil, river)
        self.assertEqual(cells[-1,-1,1], [0,21*81,0,60*81-400])
        self.assertEqual(cells[0,0,2], [41*62,41*19,40*62,40*19])
        self.assertEqual(cells, surface.measure(targets, soil*2, river[::-1]))
        self.assertEqual(surface.summary(surface.measure(targets))["empty_parts"], 4)
        with self.assertRaises(ValueError):
            surface.measure(targets, [[(0,0),(1,1),(2,float("nan"))]])

    def test_triangle_clipping(self):
        rng = random.Random(500)
        targets = {1:[[box(-162,-162,324,324)]]}
        for _ in range(60):
            triangle = [(rng.uniform(-162,162),rng.uniform(-162,162)) for _ in range(3)]
            result = surface.measure(targets, water=[triangle])
            oracle = baseline([[triangle+triangle[:1]]])
            for (x,z,_), values in result.items():
                self.assertAlmostEqual(values[2], oracle.get((x,z),0), delta=1e-6)

    @unittest.skipUnless(os.getenv("OSAGE_SKYLINE_VISIT"), "requires a pinned local pilot")
    def test_pilot(self):
        path = Path(os.environ["OSAGE_SKYLINE_VISIT"])
        report, square, river = surface.pilot_report(path)
        print(report)
        self.assertEqual(report["water_triangles"], 674)
        self.assertEqual(report["terrain_triangles"], 0)
        self.assertEqual(report["pilot"]["empty_parts"], 542)
        self.assertEqual(report["pilot"]["missing_parts"], 623)
        self.assertAlmostEqual(sum(sum(row) for row in square.values()), 4e6, delta=1e-6)
        self.assertAlmostEqual(report["river"]["area_m2"]["missing"], .263165, delta=.0001)
        self.assertAlmostEqual(report["outside_river_m2"], .240636, delta=.0001)
        archived = baseline(surface.river_source())
        self.assertEqual({(x,z) for x,z,_ in river}, set(archived))
        for (x,z,_), values in river.items():
            self.assertAlmostEqual(sum(values), archived[x,z], delta=1e-6)
        triangles, _ = surface.pilot_water(path)
        clipped = defaultdict(float)
        for tri in triangles:
            for tile, area in baseline([[list(tri)+[tri[0]]]]).items():
                clipped[tile] += area
        union = surface.water_union(triangles)
        for (x,z,_), values in union.items():
            self.assertAlmostEqual(values[2], clipped.pop((x,z),0), delta=1e-6)
        self.assertFalse(clipped)


if __name__ == "__main__":
    unittest.main()
