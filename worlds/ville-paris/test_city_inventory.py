# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import hashlib
import json
import math
import runpy
import shutil
import os
from pathlib import Path
import random
import struct
import subprocess
import tempfile
import tomllib
import unittest
from unittest.mock import patch
import zlib

import paging_affine

import city_crossing as crossing
import city_index
import city_daylight
import city_skyline
import city_streets
from test_city_index import box
from city_crossing import clip, area2
from city_inventory import EDGE, Layer, build, passy_pages, refresh_asphalt, refresh_daylight, sky_fraction, roof_opening, crossing_layers, segment, triangle
from official_footprint import ROOT


def intersects(a, b, i, j):
    if a == b:
        return False
    low, high = 0, 1
    for p, q, k in zip(a, b, (i, j)):
        if p == q:
            if not k*EDGE <= p < (k+1)*EDGE:
                return False
        else:
            t, u = sorted((e*EDGE-p)/(q-p) for e in (k, k+1))
            low, high = max(low, t), min(high, u)
    return low < high


def clipped(face, i, j):
    for axis, tile in ((0, i), (2, j)):
        face = clip(face, axis, tile*EDGE, True)
        face = clip(face, axis, (tile+1)*EDGE, False)
    return any(abs(area2(face[0], a, b)) > 1e-8 for a, b in zip(face[1:], face[2:]))


def itinerary(path):
    report = json.loads(path.read_bytes())
    graph = city_streets.Streets(path.parent/"streets"/(report["manifests"]["streets"]["sha256"]+".json"))
    bends = path.parent/"bends.json"
    bends.write_bytes(city_index.encode(graph.geometry(report["island_path"]["route"])))
    script = Path(__file__).parent/"visit/route/check-city-itinerary.mjs"
    subprocess.run(["node",str(script),str(path),str(bends)],check=True)
    directory = city_index.Directory(path.parent/"footprint"/(report["manifests"]["footprint"]["sha256"]+".json"))
    cells = [[x,z,parts] for key in directory.pages for (x,z),parts in directory.page(*key).items()]
    reference = path.parent/"cells.json"
    reference.write_bytes(city_index.encode(cells))
    subprocess.run(["node",str(script.with_name("check-city-atlas.mjs")),str(path),str(reference)],check=True)


class Inventory(unittest.TestCase):
    def test_sun_direction(self):
        height,width = 128,256
        radiance = [1.]*(width*height*3)
        with self.assertRaisesRegex(ValueError,"distinct"):
            city_daylight.sun_direction(radiance,width,height)
        with self.assertRaisesRegex(ValueError,"dimensions"):
            city_daylight.sun_direction([],width,height)
        row = 28
        # The two bright pixels are neighbours across the panorama seam.
        for col in [0,width-1]:
            i = (row*width+col)*3
            radiance[i:i+3] = [1000.]*3
        x,y,z = city_daylight.sun_direction(radiance,width,height)
        self.assertAlmostEqual(math.hypot(x,y,z),1)
        self.assertLess(x,0)
        self.assertAlmostEqual(z,0)
        self.assertAlmostEqual(math.degrees(math.asin(y)),90-(row+.5)*180/height,delta=.01)

    @unittest.skipUnless(os.getenv("OSAGE_DAYLIGHT_INVENTORY"),"requires a --daylight inventory")
    def test_daylight(self):
        path = Path(os.environ["OSAGE_DAYLIGHT_INVENTORY"])
        daylight = json.loads(path.read_bytes())["daylight"]
        image = daylight["image"]
        data = (path.parent/image["path"]).read_bytes()
        self.assertEqual(hashlib.sha256(data).hexdigest(),image["sha256"])
        self.assertEqual(len(data),image["bytes"])
        self.assertLess(len(data),512*1024)
        self.assertAlmostEqual(math.degrees(math.asin(daylight["sun"][1])),48,delta=.5)
        self.assertAlmostEqual(math.hypot(*daylight["sun"]),1)
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(city_daylight.cook(Path(tmp),overcast="overcast" in daylight),daylight)
        if "overcast" in daylight:
            cloud = daylight["overcast"]["image"]
            data = (path.parent/cloud["path"]).read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest(),cloud["sha256"])
            self.assertEqual(len(data),cloud["bytes"])
            self.assertLessEqual(len(data),128*1024)

    def test_material_provenance(self):
        finish = runpy.run_path(str(Path(__file__).with_name("bundle-asphalt.py")))["cook_finishes"]
        channels = [f"assets/polyhaven/{name}/{name}_{suffix}_2k.jpg"
                    for name in ("asphalt_02", "concrete_floor_02") for suffix in ("diff", "nor_gl", "arm")]
        skies = [city_daylight.SOURCE, city_daylight.OVERCAST]
        digest = hashlib.sha256(b"fixture").hexdigest()
        records = {path: dict(path=path, author="Fixture", licence="CC0-1.0", sha256=digest,
                              source=f"https://polyhaven.com/a/{Path(path).parent.name}")
                   for path in channels + skies}
        with tempfile.TemporaryDirectory() as tmp, patch.object(Path, "read_bytes", return_value=b"fixture"), \
                patch.object(subprocess, "run", side_effect=AssertionError("premature encoder")), \
                patch("visit_bundle.atomic_write", side_effect=AssertionError("premature write")):
            out = Path(tmp)/"store"
            for path, record in records.items():
                others = [r for p, r in records.items() if p != path]
                cases = {"duplicate": [record, record], "absent": [],
                         "blank": [dict(record, author="  ")], "type": [dict(record, author=12)],
                         "wrong page": [dict(record, source="https://polyhaven.com/a/other")],
                         "wrong licence": [dict(record, licence="CC-BY-4.0")],
                         "wrong digest": [dict(record, sha256="0"*64)]}
                for key in ("author", "source", "licence", "sha256"):
                    cases[key] = [{k: v for k, v in record.items() if k != key}]
                for case, rows in cases.items():
                    with self.subTest(path=path, case=case), patch("tomllib.loads", return_value={"asset": others+rows}):
                        with self.assertRaisesRegex(ValueError, "unverified Poly Haven"):
                            if path in skies:
                                city_daylight.cook(out, overcast=True, cache=True)
                            else:
                                finish(out, passy=True, cache=True)
            self.assertFalse(out.exists())

    @unittest.skipUnless((ROOT/"assets/polyhaven/asphalt_02").is_dir() and shutil.which("ffmpeg"),
                         "requires the local CC0 asphalt sources and FFmpeg")
    def test_finish_cache(self):
        finish = runpy.run_path(str(Path(__file__).with_name("bundle-asphalt.py")))
        cook = finish["cook_finishes"]
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)/"content"

            def check(conversions, q=3):
                with patch.object(subprocess, "run", wraps=subprocess.run) as run:
                    maps = cook(out, cache=True, albedo_q=q)
                    self.assertEqual(sum("-frames:v" in c.args[0] for c in run.call_args_list), conversions)
                for entry in maps.values():
                    raw = (out/entry["path"]).read_bytes()
                    self.assertEqual(len(raw), entry["bytes"])
                    self.assertEqual(hashlib.sha256(raw).hexdigest(), entry["sha256"])
                return maps

            initial = check(3)
            with patch("visit_bundle.atomic_write", side_effect=AssertionError("unexpected write")):
                self.assertEqual(check(0), initial)
            records = tomllib.loads((ROOT/"assets/manifest.toml").read_text())["asset"]
            arm = next(r for r in records if r["path"].endswith("/asphalt_02_arm_2k.jpg"))
            with patch("tomllib.loads", return_value={"asset": records+[arm]}):
                with self.assertRaisesRegex(ValueError, "record count"):
                    cook(out, cache=True)
            edited = check(1, 5)
            self.assertEqual([k for k in initial if initial[k] != edited[k]], ["roadAlbedo"])
            self.assertEqual(edited, cook(Path(tmp)/"cold", albedo_q=5))
            self.assertEqual(check(0), initial)
            normal = out/initial["roadNormal"]["path"]
            normal.write_bytes(bytes(normal.stat().st_size))
            self.assertEqual(check(1), initial)
            cache = Path(tmp)/".content-finish-cache"
            index, = [p for p in cache.glob("*.json")
                      if initial["roadArm"]["sha256"] in p.read_text()]
            index.write_bytes(b"damaged")
            self.assertEqual(check(1), initial)
            cache.rename(Path(tmp)/"offline")
            cache.touch()
            self.assertEqual(check(3), initial)
            with self.assertRaises(ValueError):
                cook(out, cache=True, albedo_q=0)

    @staticmethod
    def copy_directories(source, out):
        out.mkdir()
        base = out/source.name
        shutil.copyfile(source, base)
        report = json.loads(base.read_bytes())
        for layer, entry in report["manifests"].items():
            directory = source.parent/layer/(entry["sha256"]+".json")
            (out/layer).mkdir()
            shutil.copyfile(directory, out/layer/directory.name)
        return base

    @unittest.skipUnless(os.getenv("OSAGE_DAYLIGHT_INVENTORY") and os.getenv("OSAGE_SKYLINE_VISIT"),
                         "requires a matching daylight pilot")
    def test_daylight_refresh(self):
        source = Path(os.environ["OSAGE_DAYLIGHT_INVENTORY"])
        visit = Path(os.environ["OSAGE_SKYLINE_VISIT"])
        with tempfile.TemporaryDirectory() as tmp, patch.object(city_skyline, "extract", side_effect=AssertionError):
            out = Path(tmp)/"inventory"
            base = self.copy_directories(source, out)

            def refresh(path, clouds, conversions):
                with patch.object(subprocess, "check_output", wraps=subprocess.check_output) as run:
                    result = refresh_daylight(visit, out, path, overcast=clouds)
                self.assertEqual(sum("hdr:-" in call.args[0] for call in run.call_args_list), conversions)
                return Path(result["path"])

            clear = refresh(base, False, 2)
            both = refresh(clear, True, 1)
            report = json.loads(both.read_bytes())
            self.assertEqual(both if "overcast" in json.loads(base.read_bytes())["daylight"] else clear, base)
            cloud = report["daylight"].pop("overcast")
            self.assertEqual(report, json.loads(clear.read_bytes()))
            before = {p: p.stat().st_mtime_ns for p in out.rglob("*") if p.is_file()}
            self.assertEqual(refresh(both, True, 0), both)
            self.assertEqual(refresh(both, False, 0), clear)
            self.assertEqual({p: p.stat().st_mtime_ns for p in out.rglob("*") if p.is_file()}, before)

            records = tomllib.loads((ROOT/"assets/manifest.toml").read_text())["asset"]
            next(r for r in records if r["path"] == city_daylight.OVERCAST)["author"] = " "
            with patch("tomllib.loads", return_value={"asset": records}):
                with self.assertRaisesRegex(ValueError, "provenance"):
                    refresh(both, True, 0)
            image = out/cloud["image"]["path"]
            original = image.read_bytes()
            image.write_bytes(b"x"*len(original))
            self.assertEqual(refresh(both, True, 1), both)
            self.assertEqual(image.read_bytes(), original)
            for index in (Path(tmp)/".inventory-daylight-cache").glob("*.json"):
                if json.loads(index.read_bytes())["grid"]["sun"]:
                    index.write_bytes(b"damaged")
            self.assertEqual(refresh(both, True, 2), both)
            read = Path.read_bytes
            with patch.object(Path, "read_bytes", lambda p: b"bad" if p.suffix == ".hdr" else read(p)):
                with self.assertRaisesRegex(ValueError, "unverified Poly Haven digest"):
                    refresh(both, True, 0)

    @unittest.skipUnless(os.getenv("OSAGE_ASPHALT_INVENTORY") and os.getenv("OSAGE_SKYLINE_VISIT"),
                         "requires a matching --asphalt pilot")
    def test_material_only_refresh(self):
        source = Path(os.environ["OSAGE_ASPHALT_INVENTORY"])
        visit = Path(os.environ["OSAGE_SKYLINE_VISIT"])
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)/"inventory"
            base = self.copy_directories(source, out)
            with self.assertRaisesRegex(ValueError, "same inventory store"):
                refresh_asphalt(visit, out, source)
            with self.assertRaisesRegex(ValueError, "pinned city visit"):
                refresh_asphalt(out/"other.json", out, base)
            with patch.object(city_skyline, "extract", side_effect=AssertionError("unexpected geometry cook")):
                self.assertEqual(Path(refresh_asphalt(visit, out, base)["path"]), base)
                before = {p: p.stat().st_mtime_ns for p in out.rglob("*") if p.is_file()}
                edited = Path(refresh_asphalt(visit, out, base, albedo_q=5)["path"])
                old, new = json.loads(base.read_bytes()), json.loads(edited.read_bytes())
                albedo = new["asphalt"]["roadAlbedo"]
                self.assertNotEqual(albedo, old["asphalt"]["roadAlbedo"])
                old["asphalt"]["roadAlbedo"] = albedo
                self.assertEqual(old, new)
                self.assertEqual({p for p in out.rglob("*") if p.is_file()}-before.keys(),
                                 {edited, out/albedo["path"]})
                self.assertEqual({p: p.stat().st_mtime_ns for p in before}, before)
                self.assertEqual(Path(refresh_asphalt(visit, out, edited)["path"]), base)
                entry = new["manifests"]["buildings"]
                (out/"buildings"/(entry["sha256"]+".json")).write_bytes(b"damaged")
                with self.assertRaisesRegex(ValueError, "invalid buildings directory"):
                    refresh_asphalt(visit, out, base)
                base.write_bytes(b"damaged")
                with self.assertRaisesRegex(ValueError, "SHA-256"):
                    refresh_asphalt(visit, out, base)

    @unittest.skipUnless(os.getenv("OSAGE_ASPHALT_INVENTORY") and os.getenv("OSAGE_SKYLINE_VISIT"),
                         "requires a matching --asphalt pilot")
    def test_asphalt(self):
        path = Path(os.environ["OSAGE_ASPHALT_INVENTORY"])
        visit = Path(os.environ["OSAGE_SKYLINE_VISIT"])
        report = json.loads(path.read_bytes())
        self.assertEqual(report["visit"],visit.stem)
        maps = report["asphalt"]
        self.assertEqual(set(maps),{"roadAlbedo","roadNormal","roadArm"})
        with tempfile.TemporaryDirectory() as tmp:
            cook = runpy.run_path(str(Path(__file__).with_name("bundle-asphalt.py")))["cook"]
            detailed = json.loads(cook(visit,Path(tmp),passy=True).read_bytes())
            self.assertTrue({"walkAlbedo","walkNormal","walkArm"}<=detailed["files"].keys())
            for key,entry in maps.items():
                self.assertEqual(entry,detailed["files"][key])
                data = (path.parent/entry["path"]).read_bytes()
                self.assertEqual(hashlib.sha256(data).hexdigest(),entry["sha256"])
                self.assertEqual(len(data),entry["bytes"])
        subprocess.run(["node",Path(__file__).parent/"visit/route/check-city-finish.mjs",path],check=True)

    @unittest.skipUnless(os.getenv("OSAGE_SKYLINE_VISIT") and
                         (ROOT / "assets/paris-data/arrondissements.geojson").exists(),
                         "requires registered pilot and Paris Data")
    def test_canopy(self):
        visit = Path(os.environ["OSAGE_SKYLINE_VISIT"])
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(build(visit, Path(tmp), canopy=True)["path"])
            report = json.loads(path.read_bytes())
            stats = report["layers"]["canopy"]
            self.assertEqual((stats["features"], stats["present"], stats["box_excess"]), (8, 4, 0))
            page = report["canopy"]
            self.assertLessEqual(page["projection_error_m"], .001)
            raw = zlib.decompress((path.parent/"crossing"/(page["sha256"]+".z")).read_bytes())
            self.assertEqual(len(raw), 440735)
            coarse = page["coarse"]
            self.assertEqual(stats["pages"], 2)
            self.assertEqual(stats["page_bytes"], page["bytes"]+coarse["bytes"])
            encoded = (path.parent/"crossing"/(coarse["sha256"]+".z")).read_bytes()
            self.assertEqual(len(encoded), coarse["bytes"])
            self.assertLess(len(encoded), 2048)
            self.assertEqual(zlib.decompress(encoded), raw[:8*64+92*3*15])
            self.assertLess(page["bytes"]-285686, 32768)
            self.assertEqual(page["middle_triangles"], 6500)
            self.assertEqual(page["reduction"]["method"], "trunk-coverage")
            self.assertGreaterEqual(min(page["reduction"]["held"]), .80)
            _, _, doc, meshes = city_skyline.visit_geometry(visit)
            node = next(n for n in doc["nodes"] if n.get("name") == "visual/Cygnes-tree-0")
            part, = meshes[node["mesh"]]
            start = 8*64 + 92*3*15
            end = start + len(part.positions)*12
            self.assertEqual(list(struct.iter_unpack("<3f", raw[start:end])), list(map(tuple, part.positions)))
            self.assertEqual(struct.unpack_from(f"<{len(part.indices)}H", raw, end), tuple(part.indices))
            start = end+2*len(part.indices)
            faces = set(struct.iter_unpack("<3H", raw[end:start]))
            reduced = list(struct.iter_unpack("<3H", raw[start:start+39000]))
            self.assertEqual(raw[start:start+1795*6], raw[end:end+1795*6])
            self.assertTrue(all(face in faces for face in reduced))
            colors = raw[start+39000:]
            expected = [v for color in part.channels["COLOR_0"].values for v in color]
            self.assertEqual(len(colors), len(expected))
            self.assertLessEqual(max(abs(v/255-w) for v,w in zip(colors, expected)), .5/255)
            script = Path(__file__).parent/"visit/route/check-city-canopy.mjs"
            subprocess.run(["node", str(script), str(path)], check=True)

            packed = Path(build(visit, Path(tmp)/"packed", compact_canopy=True)["path"])
            compact = json.loads(packed.read_bytes())["canopy"]
            self.assertEqual(compact["format"], "osage.paris.canopy/4")
            self.assertEqual(compact["coarse"], coarse)
            self.assertLess(compact["bytes"], .85*page["bytes"])
            original = path.parent/"crossing"/(page["sha256"]+".z")
            subprocess.run(["node", str(script), str(packed), str(original)], check=True)

    def test_sky(self):
        angles = [math.tau*(i+.5)/128 for i in range(128)]
        directions = [(math.cos(t), math.sin(t)) for t in angles]

        def sample(ring, height):
            edges = [(x,z,u-x,v-z) for (x,z),(u,v) in zip(ring, ring[1:]+ring[:1])]
            return sky_fraction(0, 0, edges, height, directions)

        def integral(ring, height):
            total = 0
            for (x,z),(u,v) in zip(ring, ring[1:]+ring[:1]):
                cross = x*v-z*u
                length = math.hypot(height*(v-z), height*(x-u), cross)
                total += cross*math.atan2(length, x*u+z*v+height**2)/length
            return total/math.tau

        rect = [(-3,-2),(4,-2),(4,2),(-3,2)]
        for height in (10, 15, 24):
            self.assertAlmostEqual(sample(rect,height), integral(rect,height), delta=.001)
        hidden = [(-1,-1),(6,-1),(6,6),(5,6),(5,1),(-1,1)]
        self.assertLess(sample(hidden,15), integral(hidden,15)*.85)
        with self.assertRaises(ValueError):
            roof_opening([(0,3,0),(0,3,1),(1,3,1)], 3)

    @unittest.skipUnless(os.getenv("OSAGE_COURTYARD_VISIT"), "requires a dressed courtyard visit")
    def test_courtyard(self):
        visit = Path(os.environ["OSAGE_COURTYARD_VISIT"])
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(build(visit, Path(tmp), courtyard=True)["path"])
            report = json.loads(path.read_bytes())
            stats = report["layers"]["courtyard"]
            self.assertEqual((stats["features"], stats["present"], stats["pages"]), (4, 2, 1))
            self.assertEqual(report["courtyard"]["visit"], visit.stem)
            script = Path(__file__).parent/"visit/route/check-city-courtyard.mjs"
            subprocess.run(["node", script, path], check=True)

    @unittest.skipUnless(os.getenv("OSAGE_PASSY_INVENTORY") and os.getenv("OSAGE_SKYLINE_VISIT"),
                         "requires a matching --passy-walk city")
    def test_passy_walk(self):
        path = Path(os.environ["OSAGE_PASSY_INVENTORY"])
        visit = Path(os.environ["OSAGE_SKYLINE_VISIT"])
        report = city_skyline.read_manifest(path)
        walk = report["passy_walk"]
        self.assertEqual(report["visit"], visit.stem)
        self.assertEqual(walk["visit"], visit.stem)
        self.assertEqual(walk["route"], city_skyline.read_manifest(visit)["files"]["route"]["sha256"])
        frame, base, doc, meshes = city_skyline.visit_geometry(visit)
        placed = paging_affine.world_placements(doc)
        self.assertEqual([p["object"] for p in walk["pages"]], list(crossing.PASSY))
        for page in walk["pages"]:
            node, = [i for i in placed if doc["nodes"][i].get("name") == page["object"]]
            _, matrix = placed[node]
            data = (path.parent/"crossing"/(page["sha256"]+".z")).read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest(), page["sha256"])
            self.assertEqual(len(data), page["bytes"])
            rows = json.loads(zlib.decompress(data))
            for part, row in zip(meshes[doc["nodes"][node]["mesh"]], rows, strict=True):
                name, palette, points, indices, codes = row
                self.assertEqual(name, page["object"])
                for i, j in zip(part.indices, indices, strict=True):
                    x, y, z = paging_affine.apply(matrix, part.positions[i])
                    east, north = frame.scene_to_en(x, z)
                    expected = [east-city_index.ORIGIN[0], base+y, city_index.ORIGIN[1]-north]
                    self.assertLess(math.dist(points[j], expected), 1e-8)
                    self.assertEqual(palette[codes[j]], [v/255 for v in part.channels["COLOR_0"].values[i][:3]])
        subprocess.run(["node", Path(__file__).parent/"visit/route/check-city-passy.mjs", path], check=True)

    def test_invalid_passy_stops(self):
        visit = Path("manifests/visit.json")
        manifest = {"files": {key: {"sha256": "a"*64} for key in ("route", "visual", "courtyard")}}
        route = dict(scene_sha256="a"*64, support_ids=["passy-avenue", "passy-frontage"],
                     route=[{"xz": [0, 0]}], passy_walk_xz=[[1, 2], [3, 4]])
        for change, bank in [({}, None), ({}, [True, 1]), ({"route": []}, [1, 1]),
                             ({"passy_walk_xz": [[1, 2]]}, [1, 1]),
                             ({"passy_walk_xz": [[1, 2], [3, math.inf]]}, [1, 1])]:
            with self.subTest(change=change, bank=bank), patch("city_inventory.read_manifest",
                    side_effect=[manifest, route | change, {"passy_xz": bank}]):
                with self.assertRaisesRegex(ValueError, "Passy"):
                    passy_pages(visit, None, {}, None)
        del manifest["files"]["courtyard"]
        with patch("city_inventory.read_manifest", return_value=manifest):
            with self.assertRaisesRegex(ValueError, "bank anchor"):
                passy_pages(visit, None, {}, None)

    def test_survey_fixture(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            roads = city_streets.publish(*city_streets.archive(),out/"streets")
            graph = city_streets.Streets(roads)
            route = city_streets.island_chain(graph)
            pages = [graph.header["pages"][i] for i in sorted({
                graph.header["edges"][key][4] for key,_ in route["links"]})]
            triangle = [(990,31,-990),(995,31,-990),(990,31,-985)]
            source = {name:[([1,0,0],triangle)] for name in (crossing.WATER,*crossing.BRIDGE)}
            river = crossing.publish(source,"fixture",out/"crossing")
            roofs,_ = city_skyline.publish({"house":triangle},"fixture",out/"buildings")
            boundary = city_index.publish({1:[[box(0,-2000,2000,2000)]]},{"sha256":"fixture"},out/"footprint")
            report = dict(format="osage.paris.inventory/3", visit="fixture",cell_m=81,
                          tiles=city_index.Directory(boundary).header["tiles"],present_xz={},
                          boundary_source={"sha256":"fixture"},street_source=graph.header["source"],
                          manifests={p.parent.name:dict(sha256=p.stem,bytes=p.stat().st_size)
                                     for p in (roads,river,roofs,boundary)},
                          island_path=dict(route=route,name=city_streets.ISLAND_NAME,
                                           shared_pages=[p["sha256"] for p in pages],
                                           shared_page_bytes=sum(p["bytes"] for p in pages)))
            path = out/(city_streets.store(out,city_index.encode(report),".json")+".json")
            itinerary(path)

    def test_exhaustive_cells(self):
        rng = random.Random(550)
        grid = [(i, j) for i in range(-3, 4) for j in range(-3, 4)]
        for _ in range(160):
            face = [(rng.randint(-200, 200), 0, rng.randint(-200, 200)) for _ in range(3)]
            a, b = [v[::2] for v in face[:2]]
            self.assertEqual(set(segment(a, b)), {c for c in grid if intersects(a, b, *c)})
            self.assertEqual(set(triangle(face)), {c for c in grid if clipped(face, *c)})

    def test_boundaries(self):
        self.assertEqual(list(segment((-81, -81), (81, 81))), [(-1, -1), (0, 0)])
        self.assertEqual(list(segment((81, 81), (81, -81))), [(1, 0), (1, -1)])
        self.assertEqual(list(segment((2, 1), (2, 1))), [])
        self.assertEqual(set(triangle([(0, 0, 0), (162, 0, 0), (0, 0, 162)])),
                         {(0, 0), (0, 1), (1, 0)})
        self.assertEqual(list(triangle([(0, 0, 0), (0, 4, 0), (81, 0, 81)])), [])

    def test_shared_page(self):
        layer = Layer()
        page = dict(sha256="a"*64, bytes=42, bounds=[-1, 0, 90, 1])
        layer.add(page, "a", [(-1, 0), (0, 0)])
        layer.add(page, "b", [(0, 0)])
        for district in [{(-1, 0), (0, 0)}, {(0, 0), (1, 0)}]:
            result = layer.measure(district)
            self.assertEqual((result["features"], result["page_bytes"]), (2, 42))
            self.assertEqual(result["absent"], int((1, 0) in district))

    @unittest.skipUnless(os.getenv("OSAGE_SKYLINE_VISIT") and
                         (ROOT/"assets/paris-data/arrondissements.geojson").exists(),
                         "requires registered Paris Data and the pilot")
    def test_pilot(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            result = build(Path(os.environ["OSAGE_SKYLINE_VISIT"]), out)
            data = json.loads(Path(result["path"]).read_bytes())
            itinerary(Path(result["path"]))
            self.assertEqual(len(data["districts"]), 20)
            self.assertEqual({k: v["present"] for k, v in data["layers"].items()},
                             dict(water=281, streets=108, buildings=14, bridge=7, bank=382, landmark=7))
            island = data["island_path"]
            self.assertEqual(len(island["shared_pages"]),2)
            self.assertEqual(island["route"]["directory"],data["manifests"]["streets"]["sha256"])
            self.assertTrue(set(map(tuple,island["tiles_xz"])) <= set(map(tuple,data["present_xz"]["streets"])))
            self.assertFalse(island["route"]["surface_verified"])
            union = {tuple(c) for cells in data["present_xz"].values() for c in cells}
            self.assertEqual(data["without_pilot_layers"], 16471-len(union))
            for row in data["districts"]:
                for layer in row["layers"].values():
                    self.assertEqual(layer["present"]+layer["absent"], row["tiles"])
            path = out/"crossing"/(data["manifests"]["crossing"]["sha256"]+".json")
            pages = json.loads(path.read_bytes())["pages"]
            page, = [p for p in pages if p["kind"] == "landmark"]
            # Source variants have different numbers of unrelated placements.
            exported = {row[0] for entry in pages for row in json.loads(zlib.decompress(
                (path.parent/(entry["sha256"]+".z")).read_bytes()))}
            self.assertEqual(exported, {crossing.WATER, *crossing.BRIDGE, *crossing.BANKS, crossing.EIFFEL})
            self.assertEqual(page["triangles"],12296)
            self.assertAlmostEqual(page["bounds"][4]-page["bounds"][1],330,delta=.001)
            obj = path.parent/(page["sha256"]+".z")
            (name,palette,vertices,indices,codes), = json.loads(zlib.decompress(obj.read_bytes()))
            self.assertEqual((name,len(palette)),("visual/Eiffel",4))
            frame, base, doc, meshes = city_skyline.visit_geometry(Path(os.environ["OSAGE_SKYLINE_VISIT"]))
            node, = [i for i,n in enumerate(doc["nodes"]) if n.get("name") == name]
            placements = paging_affine.world_placements(doc)
            placed = [doc["nodes"][i].get("name") for i in placements]
            self.assertCountEqual([n for n in placed if n in exported], exported)
            self.assertEqual(data["crossing_excluded_nodes"], sum(n not in exported for n in placed))
            _, matrix = placements[node]
            part, = meshes[doc["nodes"][node]["mesh"]]
            self.assertEqual(len(indices),len(part.indices))
            for i,j in zip(part.indices,indices):
                x,y,z = paging_affine.apply(matrix,part.positions[i])
                east,north = frame.scene_to_en(x,z)
                position = [east-city_index.ORIGIN[0],base+y,city_index.ORIGIN[1]-north]
                self.assertEqual(vertices[j],[round(v,8) for v in position])
                self.assertEqual(palette[codes[j]],[v/255 for v in part.channels["COLOR_0"].values[i][:3]])
            script = Path(__file__).parent/"visit/route/check-city-crossing.mjs"
            roots = [out/k/(data["manifests"][k]["sha256"]+".json") for k in ("footprint","buildings")]
            bridge = {n["name"]: sum(len(part.indices)//3 for part in meshes[n["mesh"]])
                      for i in placements if (n := doc["nodes"][i]).get("name") in crossing.BRIDGE}
            subprocess.run(["node", str(script), *map(str, roots), str(path), "source", json.dumps(bridge)], check=True)
            obj.write_bytes(b"bad")
            with self.assertRaisesRegex(ValueError, "digest mismatch"):
                crossing_layers(path)
