# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import base64
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
import zlib

import city_crossing as crossing
import city_index
import city_skyline
import city_surface
from test_city_index import box


def triangles(points):
    return [tuple((x,z) for x,_,z in points[i:i+3]) for i in range(0,len(points),3)]


class CrossingTests(unittest.TestCase):
    def test_grid_corner(self):
        points = [(-10,1,0),(10,1,-10),(10,1,10)]
        groups = crossing.split(points)
        self.assertEqual(len(groups), 4)
        self.assertEqual(sum(abs(crossing.area2(*part[i:i+3])) for part in groups.values()
                             for i in range(0,len(part),3)),400)
        edge = [(0,1,0),(729,1,0),(0,1,729)]
        self.assertEqual(crossing.split(edge), {(0,0):edge})
        with self.assertRaises(ValueError):
            crossing.split([edge[0]]*3)

    def test_bank_seam(self):
        points = [(1,2,3), (1,2,3), (1,2,3)]
        colours = [(1,0,0), (0,1,0), (1,0,0)]
        raw = crossing.packed([("bank", (colours, False), points)], bank=True)
        (_, palette, positions, order, codes), = json.loads(zlib.decompress(raw))
        self.assertEqual(order, [0,1,0])
        self.assertEqual(positions, [[1,2,3]]*2)
        self.assertEqual([tuple(palette[codes[i]]) for i in order], colours)

    def test_synthetic_visit(self):
        # The water crosses a page edge. Bridge faces include a vertical wall.
        source = {crossing.WATER:[([0,.5,1],[(900,30,-1100),(1800,30,-1100),(900,30,-800)])]}
        for i,name in enumerate(crossing.BRIDGE):
            source[name] = [([.2,.3,.4],[(990,35+i,-1010),(1010,35+i,-990),(990,36+i,-1010)])]
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            root = crossing.publish(source, "fixture", out)
            footprint = city_index.publish({1:[[box(0,-2000,2000,2000)]]}, {"fixture":True}, out)
            sky, _ = city_skyline.publish({"house":[(850,31,-800),(851,32,-801),(852,31,-800)]},
                                          "fixture", out)
            script = Path(__file__).parent / "visit/route/check-city-crossing.mjs"
            subprocess.run(["node", str(script), str(footprint), str(sky), str(root), "fixture"],check=True)
            for i, name in enumerate(crossing.BANKS):
                x = 1500 if name in ("visual/Eiffel-bank", "visual/Grenelle-bank") else 900
                colours = [(1,0,0), (0,1,0), (0,0,1)]
                points = [(x,30+i,-1200), (x,31+i,-1200), (x+1,30+i,-1200)]
                source[name] = [((colours, False), points)]
            root = crossing.publish(source, "fixture", out)
            subprocess.run(["node", str(script), str(footprint), str(sky), str(root), "fixture"],check=True)

    @unittest.skipUnless(os.getenv("OSAGE_SKYLINE_VISIT"), "requires a pinned local pilot")
    def test_pilot(self):
        path = Path(os.environ["OSAGE_SKYLINE_VISIT"])
        source, excluded = crossing.extract(path)
        self.assertEqual(excluded, 85)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            root = crossing.publish(source, path.stem, out)
            stats = crossing.stats(root,source)
            print(stats)
            self.assertGreater(stats["crossing_water_bytes"],0)
            self.assertLess(stats["crossing_water_bytes"]+stats["directory_bytes"],stats["whole_water_bytes"])
            decoded = []
            for page in json.loads(root.read_bytes())["pages"]:
                rows = json.loads(zlib.decompress((out/(page["sha256"]+".z")).read_bytes()))
                if page["kind"] == "water":
                    (name,colour,points,indices), = rows
                    self.assertEqual(name,crossing.WATER)
                    decoded.extend(triangles([points[i] for i in indices]))
                else:
                    expected = [(name,c,p) for name in crossing.BRIDGE for c,p in source[name]]
                    for row, (name,c,points) in zip(rows,expected,strict=True):
                        self.assertEqual(row[:2],[name,c])
                        self.assertEqual([row[2][i] for i in row[3]],[[round(v,8) for v in p] for p in points])
            original = triangles(source[crossing.WATER][0][1])
            before = city_surface.water_union(original)
            after = city_surface.water_union(decoded)
            self.assertEqual(set(before),set(after))
            error = max(abs(before[k][2]-after[k][2]) for k in before)
            print("maximum water error per cell in m2",error)
            self.assertLess(error, 1e-6)
            footprint = city_index.publish({1:[[box(0,-2000,2000,2000)]]}, {"fixture":True}, out)
            buildings, *_ = city_skyline.extract(path)
            sky, _ = city_skyline.publish(buildings,path.stem,out)
            script = Path(__file__).parent / "visit/route/check-city-crossing.mjs"
            subprocess.run(["node", str(script), str(footprint), str(sky), str(root)],check=True)


    @unittest.skipUnless(os.getenv("OSAGE_SKYLINE_VISIT"), "requires a pinned local pilot")
    def test_passy_shore(self):
        visit = Path(os.environ["OSAGE_SKYLINE_VISIT"])
        source, _ = crossing.extract(visit, eiffel=True)
        name = "visual/Passy-bank"
        extended, provenance = crossing.passy_shore(source)
        self.assertAlmostEqual(provenance["metres"], 75.7574, places=3)
        self.assertEqual(provenance["ring"], [61,65])
        self.assertEqual(provenance["role"], "illustrative")
        self.assertEqual(len(source[name]),1)
        original = source[name][0][1]
        extra = extended[name][1][1]
        self.assertEqual(len(extra),96)
        self.assertEqual(set(extra).intersection(original),{original[i] for i in (0,1,11,17,23)})
        water = source[crossing.WATER][0][1]
        shoreline = {(x,z) for x,_,z in water}
        for i in range(0,len(extra),24):
            for x,_,z in extra[i:i+3]:
                self.assertIn((x,z),shoreline)
            for k in range(i+6,i+24,3):
                self.assertLess(crossing.area2(*extra[k:k+3]),0)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            def pages(data):
                root = crossing.publish(data,visit.stem,out)
                return json.loads(root.read_bytes())["pages"]
            changed = [(a,b) for a,b in zip(pages(source),pages(extended),strict=True) if a != b]
            (old,new), = changed
            self.assertEqual(new["object"],name)
            self.assertEqual(new["triangles"]-old["triangles"],32)
            rows = json.loads(zlib.decompress((out/(new["sha256"]+".z")).read_bytes()))
            self.assertEqual([rows[1][2][i] for i in rows[1][3]],[[round(v,8) for v in p] for p in extra])
        with self.assertRaisesRegex(ValueError,"cross-section"):
            crossing.passy_shore({**source,name:[(source[name][0][0],original[:-3])]})
        with self.assertRaisesRegex(ValueError,"boundary edges"):
            crossing.passy_shore({**source,crossing.WATER:[(None,water+water)]})
        with self.assertRaisesRegex(ValueError,"water control"):
            crossing.passy_shore({**source,crossing.WATER:[(None,[])]})

    @unittest.skipUnless(os.getenv("OSAGE_SKYLINE_VISIT"), "requires a pinned local pilot")
    def test_banks(self):
        path = Path(os.environ["OSAGE_SKYLINE_VISIT"])
        source, excluded = crossing.extract(path, banks=True)
        self.assertEqual(excluded, 79)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            root = crossing.publish(source, path.stem, out)
            stats = crossing.stats(root, source)
            self.assertEqual(stats["bank_triangles"], 13081)
            self.assertEqual(stats["bank_pages"], 6)
            pages = [p for p in json.loads(root.read_bytes())["pages"] if p["kind"] == "bank"]
            self.assertEqual({p["object"] for p in pages}, set(crossing.BANKS))
            self.assertFalse(any(p["omitted_textures"] for p in pages))
            self.assertEqual([(p["object"],p["masonry_part"]) for p in pages if "masonry_part" in p],
                             [("visual/Grenelle-riverbank", 5)])
            _, _, doc, meshes, textures = city_skyline.visit_geometry(path, with_textures=True)
            node, = [n for n in doc["nodes"] if n.get("name") == "visual/Grenelle-riverbank"]
            primitive = meshes[node["mesh"]][5]
            uv = primitive.channels["TEXCOORD_0"].values
            png = textures.bitmap(3).data
            raw = zlib.decompress(png[41:-16])
            for page in pages:
                rows = json.loads(zlib.decompress((out/(page["sha256"]+".z")).read_bytes()))
                for row, ((colours, _), corners) in zip(rows, source[page["object"]], strict=True):
                    name, palette, points, indices, codes, *texture = row
                    if texture:
                        coords, encoded = texture
                        self.assertEqual([tuple(coords[i]) for i in indices], [uv[i] for i in primitive.indices])
                        gray = base64.b64decode(encoded, validate=True)
                        self.assertEqual(len(gray), 65536)
                        for y in range(256):
                            rgb = b"".join(bytes([v])*3 for v in gray[y*256:(y+1)*256])
                            self.assertEqual(raw[y*769:(y+1)*769], bytes([0])+rgb)
                    self.assertEqual(name, page["object"])
                    self.assertEqual([tuple(palette[codes[i]]) for i in indices], colours)
                    self.assertEqual([points[i] for i in indices], [[round(v,8) for v in p] for p in corners])
            footprint = city_index.publish({1:[[box(0,-2000,2000,2000)]]}, {"fixture":True}, out)
            buildings, *_ = city_skyline.extract(path)
            sky, _ = city_skyline.publish(buildings,path.stem,out)
            script = Path(__file__).parent / "visit/route/check-city-crossing.mjs"
            subprocess.run(["node", str(script), str(footprint), str(sky), str(root)],check=True)


if __name__ == "__main__":
    unittest.main()
