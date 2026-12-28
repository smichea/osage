# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import json
import os
import random
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zlib
from unittest.mock import patch

import city_index
import city_skyline
import city_surface
import city_terrain as terrain
import quay_mnt as mnt
from test_city_index import box
from test_quay_mnt import Image, fixture


def ramp(c,r):
    return 32 + c/64 - r/32


def receipt(folder, crops, conflict=None, hole=None):
    responses = []
    for i,crop in enumerate(crops):
        path = folder / f"ramp-{i}.tif"
        c,r = crop["tile_col_row_origin"]
        w,h = crop["size_px"]
        values = [ramp(c+x,r+y) if (c+x,r+y) != hole else -9999.
                  for y in range(h) for x in range(w)]
        if conflict is not None and i == 1:
            values[0] = conflict
        fixture(path, crop, point=bool(i%2), values=values)
        responses.append(dict(window=crop["window"], requested_url=crop["getmap"],
                              file=path.name, sha256=mnt.digest(path.read_bytes())))
    path = folder / "receipt.json"
    path.write_bytes(terrain.encode(dict(data_kind="georeferenced-fixture", responses=responses)))
    return path


def check_client(path, mode):
    folder = path.parent
    root = city_index.publish({1:[[box(-100,-2000,2100,2200)]]}, {"fixture":True}, folder)
    source = terrain.Terrain(path).header["source"]["visit"]
    sky, _ = city_skyline.publish({"house":[(1,30,82),(2,30,82),(1,40,83)]}, source, folder)
    script = Path(__file__).parent / "visit/route/check-city-terrain.mjs"
    subprocess.run(["node", str(script), str(root), str(sky), str(path), mode], check=True)


def catalogue_piece(folder, col, row, *, size=4, shift=0., hole=None, kind="georeferenced-fixture"):
    folder.mkdir()
    west = terrain.ORIGIN[0]-2.25 + col*.5 + shift
    north = terrain.ORIGIN[1]+2.25 - row*.5
    east, south = west+size*.5, north-size*.5
    url = ("https://data.geopf.fr/wms-r?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap"
           "&LAYERS=IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93"
           "&FORMAT=image/geotiff&CRS=EPSG:2154"
           f"&BBOX={west},{south},{east},{north}&WIDTH={size}&HEIGHT={size}")
    catalog = dict(feature_id=folder.name, catalogue_sha256=mnt.digest(url.encode()),
                   systeme_altimetrique="IGN69", url_mnt=url)
    window = dict(axis="test", role="grid", bbox_en_m=[west,south+.25,east-.25,north])
    plan = dict(manifest_sha256="synthetic", terrain_catalogue=catalog, windows=[window])
    crop, = mnt.requests(plan)["windows"]
    path = folder / "test.tif"
    values = [ramp(c,r) if (c,r) != hole else -9999.
              for r in range(row,row+size) for c in range(col,col+size)]
    fixture(path, crop, point=bool(col), values=values)
    entry = dict(window=crop["window"], requested_url=crop["getmap"],
                 file=path.name, sha256=mnt.digest(path.read_bytes()))
    receipt_path = folder / "receipt.json"
    receipt_path.write_bytes(terrain.encode(dict(data_kind=kind, responses=[entry])))
    return plan, receipt_path


class TerrainTests(unittest.TestCase):
    @unittest.skipIf(Image is None, "requires Pillow")
    def test_four_catalogues(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            for hole in (None, (4,4)):
                root = out / str(hole)
                root.mkdir()
                jobs = [catalogue_piece(root/str((c,r)), c,r, hole=hole)
                        for c in (0,4) for r in (0,4)]
                path = terrain.cook_many(jobs, root)
                self.assertEqual(path, terrain.cook_many(reversed(jobs), root))
                self.assertEqual(path, terrain.cook_many(jobs, root, in_memory=True))
                joined = terrain.Terrain(path)
                single = catalogue_piece(root/"whole", 0,0, size=8, hole=hole)
                reference = terrain.Terrain(terrain.cook(*single, root))
                self.assertEqual(joined.pages, reference.pages)
                self.assertEqual(len(joined.pages), 4)
                self.assertEqual(joined.header["samples"], 64)
                self.assertEqual(joined.header["nodata"], int(hole is not None))
                sources = joined.header["source"]["inputs"]
                self.assertEqual({tuple(s["offset_col_row"]) for s in sources},
                                 {(0,0),(0,4),(4,0),(4,4)})
                self.assertEqual({s["receipt_sha256"] for s in sources},
                                 {mnt.digest(p.read_bytes()) for _,p in jobs})
                separate = sum(len(list(terrain.Terrain(terrain.cook(*job, root)).projected()))
                               for job in jobs)//2
                self.assertEqual(separate, 36 if hole is None else 35)
                self.assertEqual(len(list(joined.projected()))//2, 49 if hole is None else 45)

    @unittest.skipIf(Image is None, "requires Pillow")
    def test_catalogue_overlap_and_rejections(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            first = catalogue_piece(out/"first", 0,0)
            adjacent = catalogue_piece(out/"overlap", 3,0)
            joined = terrain.Terrain(terrain.cook_many([first, adjacent], out))
            self.assertEqual(joined.header["source"]["duplicate_samples"], 4)
            self.assertEqual(joined.header["samples"], 28)
            self.assertEqual(len(list(joined.projected())), 36)
            for message, opts in (("misaligned", dict(shift=.25)),
                                  ("inconsistent", dict(hole=(3,2))),
                                  ("mixed", dict(kind="provider-response"))):
                with self.assertRaisesRegex(ValueError, message):
                    terrain.cook_many([first, catalogue_piece(out/message, 3,0, **opts)], out)
            adjacent[0]["manifest_sha256"] = "other"
            with self.assertRaisesRegex(ValueError, "different terrain visits"):
                terrain.cook_many([first, adjacent], out)

    @unittest.skipIf(Image is None, "requires Pillow")
    def test_disconnected_catalogue_cli(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            args = [sys.executable, str(Path(terrain.__file__))]
            for i, col in enumerate((0,5,10)):
                plan, path = catalogue_piece(out/str(i), col,0)
                file = path.parent / "plan.json"
                file.write_bytes(terrain.encode(plan))
                if i:
                    args.append("--add")
                args.extend([file, path])
                if not i:
                    args.append(out)
            summary = json.loads(subprocess.check_output(args))
            self.assertEqual(len(summary["source"]["inputs"]), 3)
            self.assertEqual(summary["quads"], 27)
            self.assertEqual(summary["projected_m2"], 6.75)
            with self.assertRaisesRegex(ValueError, "synthetic"):
                city_surface.terrain_input(out/"synthetic.json", Path(summary["manifest"]))

    @unittest.skipIf(Image is None, "requires Pillow")
    def test_scratch_halo(self):
        # Crossing both a raster block and staggered mesh borders exercises all
        # incident triangles including those owned by diagonal neighbours.
        origin = [-80.75, -82.0]
        source = dict(data_kind="georeferenced-fixture", visit="synthetic")
        samples = {}
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryFile() as scratch:
            out = Path(tmp)
            blocks = terrain.RasterBlocks(scratch, origin)
            for c,r in ((0,0), (150,150), (313,310), (8100,8100)):
                size = 25
                image = Image.new("I", (size,size))
                for i in range(size):
                    for j in range(size):
                        x,z = c+i,r+j
                        h = (x*x - z*z + 3*x*z) % 1031 - 512
                        if (x,z) in ((160,163),(161,166),(325,330)):
                            h = -9999
                        image.putpixel((i,j),h)
                        samples[x,z] = None if h == -9999 else h
                self.assertEqual(blocks.ingest(c,r,image,-9999), 0)
                self.assertEqual(blocks.ingest(c,r,image,-9999), size*size)
            self.assertEqual(blocks.count, len(samples))
            self.assertEqual(blocks.nodata, 3)
            self.assertEqual(scratch.seek(0,2), len(blocks.offsets)*blocks.BYTES)
            self.assertLess(len(blocks.offsets), 12)
            actual = terrain._publish(blocks.pages(), origin, source, out, blocks.count, blocks.nodata)
            self.assertEqual(actual, terrain.publish(samples, origin, source, out))
            self.assertTrue(any(p["seams"] for p in terrain.Terrain(actual).pages.values()))

    def test_footprint_union(self):
        shapes = {1:[[box(-6,75,6.35,12)]], 2:[[box(.35,75,6,12)]]}
        water = [((-8,77), (4,88), (7,79))]
        rng = random.Random(573)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            for mode in ("dense", "holes", "isolated"):
                samples = {}
                for c in range(25):
                    for r in range(25):
                        valid = (mode == "dense" or
                                 mode == "holes" and rng.random() > .12 or
                                 mode == "isolated" and c%3 != 2 and r%3 != 2)
                        samples[c,r] = ramp(c,r) if valid else None
                # Exercise the report adapter locally without a provider receipt.
                path = terrain.publish(samples, [-5.75,75.25],
                                       dict(data_kind="provider-response",visit="test"), out)
                grid = terrain.Terrain(path)
                for window in (None, (-2,79,-1,80)):
                    raw = list(grid.projected(window))
                    compact, audit = city_surface.terrain_input(out/"test.json", path, window)
                    expected = city_surface.measure(shapes, raw, water)
                    actual = city_surface.measure(shapes, compact, water)
                    self.assertEqual(audit["terrain_triangles"], len(raw))
                    if mode == "dense":
                        self.assertEqual(audit["terrain_rectangles"], 4 if not window else 1)
                    if mode == "isolated":
                        self.assertEqual(2*audit["terrain_rectangles"], len(raw))
                    self.assertEqual(actual.keys(), expected.keys())
                    for key in actual:
                        for a,b in zip(actual[key], expected[key]):
                            self.assertAlmostEqual(a, b, delta=1e-6)

    def test_streamed_terrain(self):
        samples = {(c,r):32+(c*c-2*r*c+3*r*r)/32 for c in range(9) for r in range(7)}
        samples[4,4] = None
        with tempfile.TemporaryDirectory() as tmp:
            source = dict(data_kind="georeferenced-fixture", visit="synthetic")
            path = terrain.publish(samples, [-1.25,79.25], source, Path(tmp))
            check_client(path, "small")


    def test_legacy_audit(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            samples = {(c,r):ramp(c,r) for c in range(3) for r in range(3)}
            path = terrain.publish(samples, [0,0], {"data_kind":"georeferenced-fixture"}, out)
            current = terrain.Terrain(path)
            header = json.loads(path.read_bytes())
            header["format"] = terrain.V1
            for page in header["pages"]:
                data = (out/(page["sha256"]+".z")).read_bytes()
                rows, starts, _ = json.loads(zlib.decompress(data))
                legacy = zlib.compress(terrain.encode([rows,starts]), 9)
                page.pop("seams")
                page.update(sha256=mnt.digest(legacy), bytes=len(legacy))
                (out/(page["sha256"]+".z")).write_bytes(legacy)
            raw = terrain.encode(header)
            old = out/(mnt.digest(raw)+".json")
            old.write_bytes(raw)
            self.assertEqual(list(terrain.Terrain(old).projected()), list(current.projected()))

    def test_quads_seams_and_nodata(self):
        samples = {(c,r):ramp(c,r) for c in range(7) for r in range(5)}
        samples[4,2] = None
        origin = [-1.25,80.25]
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            path = terrain.publish(samples, origin, {"data_kind":"georeferenced-fixture"}, out)
            self.assertEqual(path, terrain.publish(dict(reversed(list(samples.items()))), origin,
                                                  {"data_kind":"georeferenced-fixture"}, out))
            grid = terrain.Terrain(path)
            self.assertEqual(len(grid.pages), 4)
            seen = set()
            shared = 0
            for tile in grid.pages:
                vertices, faces = grid.page(tile)
                for x,y,z in vertices:
                    self.assertEqual(y, ramp((x-origin[0])*2,(z-origin[1])*2))
                    shared += (x,y,z) in seen
                    seen.add((x,y,z))
                for a,b,c in faces:
                    u,v,w = (vertices[i] for i in (a,b,c))
                    self.assertEqual((v[2]-u[2])*(w[0]-u[0])-(v[0]-u[0])*(w[2]-u[2]), .25)
            self.assertGreater(shared, 0)
            target = {1:[[box(*origin,3,2)]]}
            cells = city_surface.measure(target, terrain=grid.projected())
            self.assertEqual(city_surface.summary(cells)["area_m2"]["missing"], 1.)
            hole = box(.25,80.75,1,1)
            water = [(hole[0],hole[1],hole[2]),(hole[2],hole[3],hole[0])]
            filled = city_surface.measure(target, terrain=grid.projected(), water=water)
            self.assertEqual(city_surface.summary(filled)["missing_parts"], 0)
            distant = grid.pages[0,1]
            (out/(distant["sha256"]+".z")).write_bytes(b"bad")
            self.assertTrue(list(grid.projected((.1,80.3,.15,80.4))))
            with self.assertRaisesRegex(ValueError, "page digest"):
                list(grid.projected())
            path.write_bytes(b"{}")
            with self.assertRaisesRegex(ValueError, "directory digest"):
                terrain.Terrain(path)

    def test_pilot_source_gate(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(city_surface, "pilot_water", return_value=([],0)):
            out = Path(tmp)
            samples = {(c,r):30 for c in range(2) for r in range(2)}
            for kind, visit, message in (("georeferenced-fixture","same","synthetic"),
                                         ("provider-response","other","this visit")):
                path = terrain.publish(samples, [0,-1], dict(data_kind=kind,visit=visit), out)
                with self.assertRaisesRegex(ValueError, message):
                    city_surface.pilot_report(out/"same.json", path)

    def test_matched_input_water_overlap(self):
        # Exercise the provider branch in isolation. No receipt or persistent asset is created.
        river = box(0,-1,.25,.5)
        water = [(river[0],river[1],river[2]), (river[2],river[3],river[0])]
        with tempfile.TemporaryDirectory() as tmp, \
                patch.object(city_surface, "pilot_water", return_value=(water,0)), \
                patch.object(city_surface, "river_source", return_value=[[river]]):
            out = Path(tmp)
            samples = {(c,r):30 for c in range(2) for r in range(2)}
            path = terrain.publish(samples, [0,-1], dict(data_kind="provider-response",visit="same"), out)
            report, _, _ = city_surface.pilot_report(out/"same.json", path)
            self.assertEqual(report["terrain_triangles"], 2)
            self.assertEqual(report["pilot"]["area_m2"]["both"], .125)
            self.assertEqual(report["pilot"]["area_m2"]["terrain"], .125)
            self.assertEqual(report["pilot"]["area_m2"]["missing"], 4e6-.25)

    @unittest.skipIf(Image is None, "requires Pillow")
    def test_adjacent_windows_and_conflicts(self):
        def crop(c):
            return dict(size_px=[3,3], bbox_en_m=[100+c/2,198.5,101.5+c/2,200],
                        tile_col_row_origin=[c,0], window=str(c), getmap=f"fixture-{c}")
        expected = dict(catalogue_sha256="fixture", catalogue_id="test", visit_manifest_sha256="fixture",
                        windows=[crop(0),crop(2),crop(3)])
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            adjacent = receipt(folder, [crop(0),crop(3)])
            samples, source = terrain.mosaic(expected, adjacent)
            self.assertEqual(source["missing_windows"], ["2"])
            pages = terrain.Terrain(terrain.publish(samples,[0,0],source,folder))
            self.assertEqual(len(list(pages.projected())), 20)
            overlapping = receipt(folder, [crop(0),crop(2)])
            samples, source = terrain.mosaic(expected, overlapping)
            self.assertEqual(source["duplicate_samples"], 3)
            self.assertEqual(len(samples), 15)
            for value in (0., -9999.):
                with self.assertRaisesRegex(ValueError, "inconsistent elevations"):
                    terrain.mosaic(expected, receipt(folder, [crop(0),crop(2)], conflict=value))

    @unittest.skipUnless(Image and os.getenv("OSAGE_QUAY_PLAN"), "requires Pillow and Grenelle plan")
    def test_grenelle_windows(self):
        plan = json.loads(Path(os.environ["OSAGE_QUAY_PLAN"]).read_bytes())
        crops = mnt.requests(plan)["windows"]
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            path = terrain.cook(plan, receipt(folder,crops,hole=(1500,350)), folder)
            self.assertEqual(path, terrain.cook_many([(plan, folder/"receipt.json")], folder,
                                                     in_memory=True))
            check_client(path, "grenelle")
            grid = terrain.Terrain(path)
            self.assertEqual(grid.header["nodata"], 1)
            self.assertEqual(grid.header["source"]["data_kind"], "georeferenced-fixture")
            self.assertFalse(grid.header["source"]["missing_windows"])
            vertices = set()
            for crop in crops:
                c,r = crop["tile_col_row_origin"]
                w,h = crop["size_px"]
                vertices.update((c+i,r+j) for i in range(w) for j in range(h))
            vertices.remove((1500,350))
            count = sum((c+1,r) in vertices and (c,r+1) in vertices and (c+1,r+1) in vertices
                        for c,r in vertices)
            cells = city_surface.measure({1:[[box(0,-2000,2000,2000)]]}, terrain=grid.projected())
            total = city_surface.summary(cells)["area_m2"]["terrain"]
            self.assertAlmostEqual(total, count*.25, delta=1e-6)
            footprints = list(grid.footprints())
            self.assertEqual(sum(n for _,n in footprints), count)
            self.assertLess(len(footprints), count)
            compact = ((a,b,d) for (a,b,c,d),_ in footprints)
            other = ((b,c,d) for (a,b,c,d),_ in footprints)
            merged = city_surface.measure({1:[[box(0,-2000,2000,2000)]]},
                                          terrain=[*compact, *other])
            for key, areas in cells.items():
                self.assertAlmostEqual(areas[1], merged[key][1], delta=1e-6)
            print("Grenelle coverage rectangles", len(footprints))
            size = path.stat().st_size + sum(p["bytes"] for p in grid.pages.values())
            expanded = sum(12*p["vertices"]+24*p["quads"] for p in grid.pages.values())
            print("synthetic Grenelle", len(grid.pages), "pages", count, "quads", total,
                  "m2", size, "encoded bytes", expanded, "expanded bytes")


if __name__ == "__main__":
    unittest.main()
