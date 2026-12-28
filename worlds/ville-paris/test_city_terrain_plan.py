# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import copy
import json
import math
import os
from pathlib import Path
import random
import tempfile
import unittest
from urllib.parse import parse_qs, urlsplit

import city_terrain_plan as planner
from city_terrain_plan import city, mnt, official


def mock_tile(x,y):
    # Synthetic coordinates and identifiers only. No requests are issued.
    name = f"{x//1000:04}-{y//1000:04}"
    points = [(x,y),(x,y-1000),(x+1000,y-1000),(x+1000,y),(x,y)]
    ring = [city.pilot_crop.geographic(*p) for p in points]
    url = ("https://data.geopf.fr/wms-r?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap"
           "&LAYERS=IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93"
           "&FORMAT=image/geotiff&CRS=EPSG:2154"
           f"&BBOX={x-.25},{y-999.75},{x+999.75},{y+.25}&WIDTH=2000&HEIGHT=2000")
    props = dict(coordonnees_nw=name, systeme_planimetrique="LAMB93",
                 systeme_altimetrique="IGN69", date_edition="fixture", code_mission="test", url_mnt=url)
    return dict(id="fixture."+name, properties=props,
                geometry=dict(type="MultiPolygon", coordinates=[[ring]]))


def write_inventory(path, features, count=None):
    raw = city.encode(dict(type="FeatureCollection", features=features,
                           crs=dict(properties=dict(name="urn:ogc:def:crs:EPSG::4326")),
                           numberReturned=len(features), numberMatched=count or len(features)))
    path.write_bytes(raw)
    return path, mnt.digest(raw)


class TerrainPlanTests(unittest.TestCase):
    def test_inventory_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/"test.json"
            a = mock_tile(648000,6862000)
            b = mock_tile(649000,6862000)
            for features, count, reason in (([a],2,"incomplete"), ([a,a],2,"ambiguous")):
                with self.assertRaisesRegex(ValueError,reason):
                    planner.inventory(*write_inventory(path,features,count), "pilot")
            for key, value, reason in (("coordonnees_nw","other","name"),
                                       ("systeme_altimetrique","other","IGN69"),
                                       ("systeme_planimetrique","other","lattice")):
                wrong = copy.deepcopy(a)
                wrong["properties"][key] = value
                with self.assertRaisesRegex(ValueError,reason):
                    planner.inventory(*write_inventory(path,[wrong]),"pilot")
            wrong = dict(a, geometry=b["geometry"])
            with self.assertRaisesRegex(ValueError,"footprint"):
                planner.inventory(*write_inventory(path,[wrong]),"pilot")
            with self.assertRaisesRegex(ValueError,"ambiguous"):
                planner.inventory(*write_inventory(path,[a,dict(b,id=a["id"])]),"pilot")

    def test_exact_strip_union(self):
        rand = random.Random(576)
        boxes = []
        for _ in range(60):
            x,y = rand.randrange(-80,80),rand.randrange(-80,80)
            boxes.append((x,y,x+rand.randrange(1,27),y+rand.randrange(1,25)))
        boxes += boxes[:10]
        expected = {(x,y) for l,t,r,b in boxes for x in range(l,r) for y in range(t,b)}
        slots = {}
        for box in boxes:
            for slot, crop in planner.split(box,17):
                slots.setdefault(slot,[]).append(crop)
        actual = []
        for (i,j), crops in slots.items():
            merged = list(planner.union(crops))
            self.assertEqual(merged, list(planner.union(crops[::-1])))
            for l,t,r,b in merged:
                self.assertTrue(0 <= l < r <= 17 and 0 <= t < b <= 17)
                actual.extend((i*17+x,j*17+y) for x in range(l,r) for y in range(t,b))
        self.assertEqual(len(actual),len(expected))
        self.assertEqual(set(actual),expected)

    def test_wrong_anchor(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)/"tile.json"
            p.write_bytes(b"{}")
            with self.assertRaisesRegex(ValueError, "catalogue digest"):
                planner.anchor(p,"fixture")

    @unittest.skipUnless(os.getenv("OSAGE_SKYLINE_VISIT") and os.getenv("OSAGE_MNT_CATALOGUE")
                         and (official.ROOT/"assets/paris-data/arrondissements.geojson").exists(),
                         "requires registered Paris, visit and IGN metadata")
    def test_municipal_sample_union(self):
        visit = Path(os.environ["OSAGE_SKYLINE_VISIT"])
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            report = planner.build(visit,Path(os.environ["OSAGE_MNT_CATALOGUE"]),out)
            summary = report["summary"]
            self.assertEqual(summary["cells"],16471)
            self.assertEqual(len(report["district_slots"]),20)
            self.assertEqual(set(report["controls"]),{str(i) for i in range(1,21)} | set(official.WOODS))
            self.assertEqual(report["source"]["licence"],"ODbL-1.0")
            self.assertEqual(summary["samples"],432528676)
            self.assertLess(summary["samples"],summary["separate_samples"])
            self.assertLess(summary["samples"],summary["full_slot_samples"])
            slots = {tuple(s["offset_xz"]):s for s in report["slots"]}
            self.assertEqual(len(slots),140)
            local, = [s for s in slots.values() if "plan" in s]
            self.assertEqual(local["offset_xz"],[0,0])
            raw = (out/local["plan"]).read_bytes()
            self.assertEqual(local["plan"],mnt.digest(raw)+".json")
            plan = json.loads(raw)
            self.assertEqual(plan["manifest_sha256"],visit.stem)
            self.assertEqual(plan["footprint"]["sha256"],report["footprint"])
            crop, = mnt.requests(plan)["windows"]
            self.assertEqual(crop["size_px"],[2000,2000])
            self.assertEqual(crop["tile_col_row_origin"],[0,0])

            # Independent integer masks, one bit per sample. Derive bounds
            # directly from both world-space endpoints and the IGN first centre.
            footprint = city.Directory(out/"footprint"/(report["footprint"]+".json"))
            expected = {}
            for page in footprint.pages:
                for x,z in footprint.page(*page):
                    left = math.floor((city.ORIGIN[0]+81*x-647000)*2)-1
                    right = math.ceil((city.ORIGIN[0]+81*(x+1)-647000)*2)+2
                    top = math.floor((6862000-city.ORIGIN[1]+81*z)*2)-1
                    bottom = math.ceil((6862000-city.ORIGIN[1]+81*(z+1))*2)+2
                    for i in range(left//2000,(right-1)//2000+1):
                        l,r = max(left-2000*i,0),min(right-2000*i,2000)
                        mask = (1 << r)-(1 << l)
                        for j in range(top//2000,(bottom-1)//2000+1):
                            if (i,j) not in expected:
                                expected[i,j] = [0]*2000
                            rows = expected[i,j]
                            for y in range(max(top-2000*j,0),min(bottom-2000*j,2000)):
                                rows[y] |= mask
            self.assertEqual(slots.keys(),expected.keys())
            for key,slot in slots.items():
                rows = [0]*2000
                for l,t,r,b in slot["boxes_px"]:
                    mask = (1 << r)-(1 << l)
                    for y in range(t,b):
                        self.assertFalse(rows[y] & mask)
                        rows[y] |= mask
                self.assertEqual(rows,expected[key])
                self.assertEqual(slot["samples"],sum(row.bit_count() for row in rows))

            # Exercise all 337 crops against a generated kilometre grid with
            # the real anchor left in place. Discard these plans with the fixture.
            params = parse_qs(urlsplit(report["metadata_query"]).query)
            self.assertEqual(params["TYPENAMES"],["IGNF_LIDAR-HD_METADONNEE:metadata"])
            west,south,east,north = map(float,params["BBOX"][0].split(",")[:4])
            catalogue = Path(os.environ["OSAGE_MNT_CATALOGUE"])
            features = json.loads(catalogue.read_bytes())["features"]
            for key, item in slots.items():
                x,y = item["northwest_en_m"]
                lon,lat = city.pilot_crop.geographic(x+500,y-500)
                self.assertTrue(west < lon < east and south < lat < north)
                if key != (0,0):
                    features.append(mock_tile(round(x),round(y)))
            extra = write_inventory(out/"fixture.json",features)
            complete = planner.build(visit,catalogue,out/"all",extra=extra)
            self.assertEqual(complete["summary"]["catalogued_slots"],140)
            self.assertEqual(complete["summary"]["catalogued_samples"],summary["samples"])
            seen = set()
            for item in complete["slots"]:
                raw = (out/"all"/item["plan"]).read_bytes()
                self.assertEqual(item["plan"],mnt.digest(raw)+".json")
                request = mnt.requests(json.loads(raw))
                self.assertEqual(request["catalogue_sha256"],
                                 planner.CATALOGUE if item["offset_xz"] == [0,0] else extra[1])
                for crop, (l,t,r,b) in zip(request["windows"],item["boxes_px"],strict=True):
                    self.assertEqual(crop["size_px"],[r-l,b-t])
                    self.assertEqual(crop["tile_col_row_origin"],[l,t])
                    seen.add(crop["getmap"])
            self.assertEqual(len(seen),337)
            changed = write_inventory(out/"bad.json",[mock_tile(647000,6862000)])
            with self.assertRaisesRegex(ValueError,"conflicts"):
                planner.build(visit,catalogue,out/"bad",extra=changed)
