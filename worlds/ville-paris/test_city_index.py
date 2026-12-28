# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

import hashlib
import json
import math
from pathlib import Path
import runpy
import tempfile
import time
import unittest

import city_index as city
import official_footprint as official
import pilot_crop


clip = runpy.run_path(str(Path(__file__).with_name("cook-pages.py")))["clip"]


def box(x, z, w, h):
    return [(x, z), (x+w, z), (x+w, z+h), (x, z+h), (x, z)]


def fixture():
    # Twenty fictitious neighbours and two disconnected patches. Offset the
    # exterior from tile lines to isolate projection roundoff in this test.
    features = []
    east, north = city.ORIGIN
    for i in range(20):
        x, z = (i % 5 - 1)*2300 + 13, (i // 5 - 2)*2300 + 17
        rings = [box(x, z, 2300, 2300)]
        if i in (0, 4):
            rings.append(box(x+10, z-250, 220, 100))
        polys = [[[pilot_crop.geographic(east+a, north-b) for a, b in ring]] for ring in rings]
        shape = dict(type="MultiPolygon", coordinates=polys) if len(polys)>1 else dict(type="Polygon", coordinates=polys[0])
        features.append(dict(type="Feature", properties=dict(c_ar=i+1, c_arinsee=75101+i), geometry=shape))
    return dict(type="FeatureCollection", features=features)


def baseline(polys):
    cells = {}
    points = [q for poly in polys for ring in poly for q in ring]
    def extent(axis):
        return range(math.floor(min(p[axis] for p in points) / 81),
                     math.ceil(max(p[axis] for p in points) / 81))
    for x in extent(0):
        for z in extent(1):
            area = 0
            for poly in polys:
                for k, ring in enumerate(poly):
                    part = ring[:-1]
                    for axis, tile in enumerate((x, z)):
                        part = clip(clip(part, axis, tile*81, True), axis, tile*81+81, False)
                    if len(part) >= 3:
                        area += (-1 if k else 1)*pilot_crop.area(part + part[:1])
            if area > 1e-8:
                cells[x, z] = area
    return cells


class Footprint(unittest.TestCase):
    def compare(self, name, polys):
        start = time.monotonic()
        result = city.coverage({1: polys})
        split = time.monotonic()
        expected = baseline(polys)
        end = time.monotonic()
        self.assertEqual(set(result), set(expected))
        error = max(abs(result[k][1] - v) for k, v in expected.items())
        self.assertLess(error, 1e-6)
        print(name, len(result), "cells", sum(expected.values()), "m2", error,
              "max error, seconds sweep/clip", split-start, end-split)

    def test_registered_geometry(self):
        bridge = json.loads((pilot_crop.REFERENCE / "bridge.geojson").read_bytes())
        block = json.loads((pilot_crop.REFERENCE / "block.geojson").read_bytes())
        water = next(f for f in block["features"] if f["id"] == "SURF_EAU0000000000144775")
        for feature in (bridge, water):
            geometry = feature["geometry"]
            polys = geometry["coordinates"]
            if geometry["type"] == "Polygon":
                polys = [polys]
            self.compare(feature["id"], [[[city.local(p) for p in ring] for ring in poly] for poly in polys])

    def test_concavity_holes_shared_edges_and_sparse_islands(self):
        outline = [(-162,-81),(162,-81),(162,162),(81,162),(81,81),(-162,81),(-162,-81)]
        hole = box(-145,-66,41,33)
        polys = [[outline, hole], [box(-141,-64,21,12)], [box(405,0,81,81)]]
        self.compare("concave", polys)
        cells = city.coverage({1: polys, 2: [[box(-162,81,243,81)]]})
        self.assertEqual(cells[-1,1], {2:6561})
        self.assertNotIn((6,0), cells)
        self.assertNotIn((2,0), cells)
        diagonal = {1: [[[(0,0),(81,81),(0,81),(0,0)]]], 2: [[[(0,0),(81,0),(81,81),(0,0)]]]}
        self.assertEqual(city.coverage(diagonal)[0,0], {1:3280.5, 2:3280.5})

    def test_invalid_inputs(self):
        for polys in ([[box(0,0,10,10)[:-1]]], [[box(0,0,10,10),box(8,8,4,4)]],
                      [[box(0,0,10,10)],[box(5,5,10,10)]], [[[(0,0),(20,10),(0,10),(5,0),(0,0)]]]):
            with self.assertRaises(ValueError):
                city.coverage({1: polys})
        for alter in (lambda f: f.pop(), lambda f: f.append(f[0]),
                      lambda f: f[0]["properties"].update(c_arinsee=75102),
                      lambda f: f[0]["geometry"].update(type="LineString")):
            data = fixture()
            alter(data["features"])
            with self.assertRaises(ValueError):
                city.districts(data)
        with self.assertRaises(ValueError):
            city.local([48.85, 2.3])

    def test_city_directory(self):
        data = fixture()
        source = dict(fixture=True, sha256=hashlib.sha256(city.encode(data)).hexdigest())
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            path = city.publish(city.districts(data), source, out/"one")
            data["features"].reverse()
            other = city.publish(city.districts(data), source, out/"two")
            self.assertEqual(path.name, other.name)
            index = city.Directory(path)
            total = sum(v[1] for v in index.pages.values())
            self.assertLess(path.stat().st_size, total / 5)
            self.assertEqual(len(index.header["districts"]), 20)
            self.assertAlmostEqual(sum(row[2] for row in index.header["districts"])/1e6,
                                   20*2300**2+2*220*100, delta=.1)
            self.assertEqual(index.lookup(-81,-81), [[6,6561000000]])
            self.assertEqual([r[0] for r in index.lookup(0,0)], [6,7,11,12])
            self.assertEqual(index.lookup(-50000,50000), [])
            report = index.audit()
            self.assertEqual(len(report), 20)
            self.assertTrue(all(0 < d["reachable_page_bytes"] < total for d in report))
            self.assertGreater(sum(d["reachable_page_bytes"] for d in report), total)
            index.header["districts"][0][1] += 1
            with self.assertRaisesRegex(ValueError, "summary"):
                index.audit()
            replica = city.Directory(other)
            for key in index.pages:
                self.assertEqual(index.page(*key), replica.page(*key))
            print("synthetic", index.header["tiles"], "tiles", len(index.pages), "pages",
                  path.stat().st_size, "directory bytes", total, "fine bytes")
            page = path.parent / (index.pages[0,0][2] + ".json")
            page.write_bytes(b"[]")
            self.assertTrue(index.lookup(-81,-81))
            with self.assertRaisesRegex(ValueError, "page digest"):
                index.lookup(0,0)
            page.unlink()
            with self.assertRaises(FileNotFoundError):
                index.lookup(0,0)
            path.write_bytes(b"{}")
            with self.assertRaisesRegex(ValueError, "directory digest"):
                city.Directory(path)


class OfficialFootprint(unittest.TestCase):
    def test_crossing_bands_against_clipped_triangle(self):
        # Intersection of the two triangular half-rectangles, crossing both tile axes.
        a, b, c, d = (-120, -30), (90, -30), (90, 180), (-120, 180)
        first, second = [[[a, b, c, a]]], [[[a, b, d, a]]]
        expected = baseline([[[a, b, (-15, 75), a]]])
        for x, y in ((first, second), (second, first)):
            actual = official.overlap(x, y)
            self.assertEqual(set(actual), set(expected))
            for key, area in expected.items():
                self.assertAlmostEqual(actual[key], area, delta=1e-6)
        with self.assertRaisesRegex(ValueError, "unexpected 7/15 overlap"):
            official.adjusted({7: first, 15: second})

    def test_partial_cell_overlap_and_unrelated_pair(self):
        pair = {7: [[box(0, 0, 1, 1)]], 15: [[box(.995, 0, 1, 1)]]}
        with self.assertRaises(ValueError):
            city.coverage(pair)
        cells, overlap = official.adjusted(pair)
        self.assertAlmostEqual(overlap[0, 0], .005)
        self.assertAlmostEqual(cells[0, 0][7], 1)
        self.assertAlmostEqual(cells[0, 0][15], .995)
        with self.assertRaises(ValueError):
            official.adjusted({**pair, 2: [[box(.5, 0, .1, 1)]]})

    @unittest.skipUnless((official.ROOT / "assets/paris-data/arrondissements.geojson").exists(),
                         "requires registered Paris Data input")
    def test_registered_edition(self):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            report = official.build(out)
            self.assertEqual((report["tiles"], report["pages"]), (16471, 246))
            self.assertEqual(len(report["districts"]), 20)
            self.assertEqual(len(report["source"]["overlap"]["tiles_mm2"]), 6)
            self.assertAlmostEqual(report["overlap_m2"], .006263814, delta=1e-7)
            self.assertAlmostEqual(report["area_m2"], 105372771.616, delta=.01)
            self.assertEqual([r["c_ar"] for r in report["districts"] if abs(r["delta_m2"]) > .01], [7, 12, 13])
            # Use independent cell clipping on both sides of the actual seam.
            document, _ = official.read_sources(official.ROOT)
            shapes = city.districts(document)
            directory = city.Directory(Path(report["manifest"]))
            for x, z, deduction in report["source"]["overlap"]["tiles_mm2"]:
                parts = dict(directory.lookup(x*city.EDGE, z*city.EDGE))
                for number in (7, 15):
                    ring = shapes[number][0][0][:-1]
                    for axis, tile in enumerate((x, z)):
                        ring = clip(clip(ring, axis, tile*city.EDGE, True), axis, (tile+1)*city.EDGE, False)
                    area = pilot_crop.area(ring + ring[:1])
                    self.assertAlmostEqual(parts[number] + (deduction if number == 15 else 0), area*1e6, delta=1.1)


if __name__ == "__main__":
    unittest.main()
