# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import json
import os
from pathlib import Path
import subprocess
import tempfile
from statistics import median
from time import perf_counter
import unittest
from unittest.mock import patch

import city_index
import official_footprint
import city_skyline as sky
from test_city_index import box


def triangle(x, z):
    return [(x, 30, z), (x+10, 30, z), (x, 40, z+5)]


class SkylineTests(unittest.TestCase):
    def test_edit_session(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            cook = sky.SkylineCook(out)
            buildings = {"a": triangle(10, 10), "b": triangle(30, 30),
                         "c": triangle(sky.WIDTH+30, 10), "d": triangle(-100, 10)}

            def compare(repacked, compressed, source="fixture"):
                with patch.object(sky, "pack", wraps=sky.pack) as pack, \
                     patch.object(sky.zlib, "compress", wraps=sky.zlib.compress) as compress:
                    path, error = cook.publish(buildings, source)
                    self.assertEqual([c.args[0] for c in pack.call_args_list], repacked)
                    self.assertEqual(compress.call_count, compressed)
                with tempfile.TemporaryDirectory() as ref:
                    cold, expected = sky.publish(buildings, source, Path(ref))
                    self.assertEqual((path.name, error), (cold.name, expected))
                    self.assertEqual(sky.Skyline(path).read(), sky.Skyline(cold).read())
                return path

            path = compare(list(buildings), 3)
            with patch.object(Path, "write_bytes", side_effect=AssertionError("unexpected write")):
                self.assertEqual(cook.publish(buildings, "fixture")[0], path)
            compare([], 0, "door-only")
            page = next(out.glob("*.z"))
            page.write_bytes(bytes(page.stat().st_size))
            compare([], 0)
            page.unlink()
            compare([], 0)
            buildings["a"][2] = (10, 50, 15)
            compare(["a"], 1)
            buildings["a"] = triangle(sky.WIDTH+10, 10)
            compare(["a"], 2)
            del buildings["c"]
            compare([], 1)
            del buildings["d"]
            compare([], 0)
            buildings["bad"] = []
            with self.assertRaises(ValueError):
                cook.publish(buildings, "bad")
            del buildings["bad"]
            compare([], 0)

    def test_resident_reload(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            root = city_index.publish({1:[[box(0,0,500,500)]]}, {"fixture":True}, out)
            shapes = {"a": triangle(10, 10), "b": triangle(100, 10)}
            cook = sky.SkylineCook(out, cells=True)
            initial, _ = cook.publish(shapes, "initial")
            shapes["a"][2] = (10, 50, 15)
            path, _ = cook.publish(shapes, "raised")
            script = Path(__file__).parent/"visit/route/check-skyline-reload.mjs"
            subprocess.run(["node", str(script), str(root), str(initial), str(path)], check=True, timeout=30)

    def test_cell_move_and_overhang(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            cook = sky.SkylineCook(out, cells=True)
            shapes = {"a": triangle(78, 10), "b": triangle(10, 10),
                      "c": triangle(100, 10), "d": triangle(180, 10)}
            path, _ = cook.publish(shapes, "initial")
            scene = sky.Skyline(path)
            self.assertEqual(len(scene.header["pages"]), 3)
            self.assertEqual({tuple(p["owner"]) for p in scene.header["pages"]}, {(0, 0)})
            self.assertEqual(set(scene.read([78, 10, 79, 11])), {"a", "c"})
            shapes["a"] = triangle(60, 10)
            with patch.object(sky.zlib, "compress", wraps=sky.zlib.compress) as compress:
                moved, _ = cook.publish(shapes, "moved")
                self.assertEqual(compress.call_count, 2)
            cold, _ = sky.publish(shapes, "moved", out/"cold", cells=True)
            self.assertEqual(moved.name, cold.name)
            self.assertEqual(sky.Skyline(moved).read(), sky.Skyline(cold).read())
            self.assertFalse(sky.Skyline(moved).read([78, 10, 79, 11]))

    def test_snapshot_matches_coordinate_representation(self):
        self.assertNotEqual(sky._snapshot([(0., 0., 0.)]), sky._snapshot([(-0., 0., 0.)]))
        self.assertNotEqual(sky._snapshot([(2**54, 0, 0)]), sky._snapshot([(2**54+1, 0, 0)]))

    def test_precision_and_topology(self):
        tiny = [(0, 0, 0), (0.001, 0, 0), (0, 0, 1)]
        row, _, error = sky.pack("tiny", tiny + tiny)
        self.assertEqual(row[1], 1000)
        self.assertEqual(row[3], [0,1,2,0,1,2])
        self.assertEqual(error, 0)
        with self.assertRaises(ValueError):
            sky.pack("lost", [(0, 0, 0), (1e-8, 0, 0), (0, 0, 1)])
        # Three distinct points become collinear at centimetre precision.
        self.assertEqual(sky.pack("thin", [(0,0,0),(1,.001,0),(2,0,0)])[0][1], 1000)

    @unittest.skipUnless(os.getenv("OSAGE_SKYLINE_EDIT"), "requires a pinned edit pilot")
    def test_pilot_edit(self):
        manifest = Path(os.environ["OSAGE_SKYLINE_EDIT"])
        buildings, *_ = sky.extract(manifest)
        name = "BATIMENT0000000241922939"
        original = buildings[name]
        roof = max(y for _, y, _ in original)
        raised = [(x, y+1 if y == roof else y, z) for x, y, z in original]
        source = sky.sha256(city_index.encode(raised)).hexdigest()
        coarse = self.measure_edit(manifest, buildings, name, original, raised, source, False)
        fine = self.measure_edit(manifest, buildings, name, original, raised, source, True)
        self.assertLess(fine, coarse)

    def measure_edit(self, manifest, buildings, name, original, raised, source, cells):
        timings = {k: [] for k in ("repeat", "edit", "cold", "reload")}
        for trial in range(7):
            with tempfile.TemporaryDirectory() as tmp:
                out = Path(tmp)/"warm"
                cook = sky.SkylineCook(out, cells=cells)
                buildings[name] = original
                initial, _ = cook.publish(buildings, manifest.stem)
                before = set(out.iterdir())
                size = sum(p.stat().st_size for p in before)
                start = perf_counter()
                cook.publish(buildings, manifest.stem)
                repeated = perf_counter()
                buildings[name] = raised
                path, error = cook.publish(buildings, source)
                edited = perf_counter()
                delta = sum(p.stat().st_size for p in set(out.iterdir())-before)
                self.assertNotEqual(path, initial)
                cold_start = perf_counter()
                cold, expected = sky.publish(buildings, source, Path(tmp)/"cold", cells=cells)
                cold_end = perf_counter()
                decoded = sky.Skyline(path).read()
                loaded = perf_counter()
                self.assertEqual((path.name, error), (cold.name, expected))
                self.assertEqual(decoded, sky.Skyline(cold).read())
                if trial == 0:
                    root = city_index.publish({1:[[box(0,-2000,2000,2000)]]}, {"fixture":True}, Path(tmp))
                    script = Path(__file__).parent/"visit/route/check-skyline-reload.mjs"
                    subprocess.run(["node", str(script), str(root), str(initial), str(path)], check=True, timeout=30)
                for key, elapsed in zip(timings, (repeated-start, edited-repeated,
                                                  cold_end-cold_start, loaded-cold_end), strict=True):
                    timings[key].append(elapsed*1000)
        print("skyline edit", initial.stem, "initial bytes", size, "new bytes", delta, "median ms",
              {key: round(median(values), 2) for key, values in timings.items()})
        return delta

    @unittest.skipUnless(os.getenv("OSAGE_SKYLINE_VISIT"), "requires a pinned local pilot")
    def test_pilot(self):
        manifest = Path(os.environ["OSAGE_SKYLINE_VISIT"])
        buildings, streams, geometry, _ = sky.extract(manifest)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            path, error = sky.publish(buildings, manifest.stem, out)
            directory = sky.Skyline(path)
            self.assertLessEqual(error, .005000001)
            self.assertEqual(len(buildings), 39)
            self.assertEqual(sum(len(t) for t in buildings.values()), 5299 * 3)
            size = path.stat().st_size + sum(p["bytes"] for p in directory.header["pages"])
            self.assertLess(size, len(streams))
            print("skyline bytes", size, "deflated positions and indices", len(sky.zlib.compress(geometry,9)))
            decoded = directory.read()
            self.assertEqual(set(buildings), set(decoded))
            for name, triangles in buildings.items():
                points, order = decoded[name]
                for vertex, index in zip(triangles, order, strict=True):
                    self.assertLessEqual(max(abs(a-b) for a,b in zip(vertex, points[index])), .005000001)
            from test_city_index import fixture
            root = city_index.publish(city_index.districts(fixture()), {"fixture":True}, out)
            verify_boot(root, path, [1000,-1000,1300,-700])
            split, _ = sky.publish(buildings, manifest.stem, out/"cells", cells=True)
            small = sky.Skyline(split)
            self.assertEqual(small.read(), decoded)
            self.assertGreater(len(small.header["pages"]), 1)
            verify_boot(root, split, [1000,-1000,1300,-700])
            if (official_footprint.ROOT / "assets/paris-data/arrondissements.geojson").exists():
                report = official_footprint.build(out/"official")
                verify_boot(Path(report["manifest"]), path, [1000,-1000,1300,-700])

    def test_moving_window(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            root = city_index.publish({1:[[box(-100,-100,3300,500)]]}, {"fixture":True}, out)
            shapes = {name: triangle(100 + i*sky.WIDTH, 10) for i, name in enumerate("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")}
            path, _ = sky.publish(shapes, "fixture", out)
            script = Path(__file__).parent / "visit/route/check-skyline-stream.mjs"
            subprocess.run(["node", str(script), str(root), str(path)], check=True)

    def test_boot(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            root = city_index.publish({1:[[box(-2000,-2000,4000,4000)]]}, {"fixture":True}, out)
            shapes = {"overhang":triangle(727,-1), "near":triangle(784,-2),
                      "far":triangle(-1400,-1200)}
            path, _ = sky.publish(shapes, "fixture", out)
            self.assertEqual(sky.publish(dict(reversed(list(shapes.items()))), "fixture", out)[0], path)
            directory = sky.Skyline(path)
            self.assertEqual(len(directory.header["pages"]), 2)
            self.assertEqual(set(directory.read()), set(shapes))
            window = [727,-1,728,0]
            self.assertEqual(directory.read([5000,5000,5555,5555]), {})
            far = next(p for p in directory.header["pages"] if p["owner"][0] < 0)
            page = out / (far["sha256"] + ".z")
            page.write_bytes(bytes(far["bytes"]))
            self.assertEqual(set(directory.read(window)), {"overhang","near"})
            with self.assertRaisesRegex(ValueError, "digest"):
                directory.read()
            verify_boot(root, path, window, True)


def verify_boot(root, path, window, corrupt=False):
    skyline = sky.Skyline(path)
    expected = skyline.read(window)
    pages = len({p["sha256"] for p, _, _ in skyline.meshes(window)})
    script = Path(__file__).parent / "visit/route/check-city-skyline.mjs"
    subprocess.run(["node", str(script), str(root), str(path)], check=True,
                   text=True, input=json.dumps(dict(window=window, expected=expected, corrupt=corrupt, pages=pages)))


if __name__ == "__main__":
    unittest.main()
