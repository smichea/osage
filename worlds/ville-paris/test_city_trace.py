# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import argparse
import hashlib
import os
import json
from pathlib import Path
import runpy
import tempfile
import struct
import subprocess
import unittest
import zlib


import city_trace
from test_visit_wasm_http import host, fetch


def fixture(ticks):
    run = dict(route="test", direction="forward", ticks=ticks,
               xz=[[i/7, -i/3] for i in range(ticks+1)],
               feet_ign69_m=[-0.0]+[31+i/5 for i in range(ticks)])
    return dict(visit="a"*64, footprint="b"*64, streets="c"*64, step_s=1/60, runs=[run])


class TracePages(unittest.TestCase):
    def test_stream_walk_bytes(self):
        from city_index import encode
        walk = fixture(4095)
        walk.update(format="osage.paris.walk-trace/2", contact="d"*64)
        walk["runs"].append(dict(fixture(8192)["runs"][0], route="Île \"A\"", direction="reverse"))
        raw = encode(walk)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            reference = city_trace.publish(raw, out/"reference")
            receipt = city_trace.stream_walk(dict(walk, runs=iter(walk["runs"])), out)
            self.assertEqual(receipt, dict(bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest(),
                                           directory=reference.stem))
            self.assertEqual((out/(receipt["sha256"]+".json")).read_bytes(), raw)
            def objects(folder):
                return {p.name:p.read_bytes() for p in folder.iterdir()}
            self.assertEqual(objects(out/"pages"), objects(out/"reference"))

    def test_incomplete_stream_has_no_directory(self):
        walk = fixture(600)
        walk["format"] = "osage.paris.walk-trace/2"
        def broken():
            yield walk["runs"][0]
            raise ValueError("missing grid session")
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            with self.assertRaisesRegex(ValueError, "missing grid session"):
                city_trace.stream_walk(dict(walk, runs=broken()), out)
            self.assertEqual(list(out.iterdir()), [out/"pages"])
            self.assertFalse(list((out/"pages").glob("*.json")))

    def test_failed_grid_writes_nothing(self):
        import city_walk
        with tempfile.TemporaryDirectory() as tmp:
            for replay in (None,{"sessions":[{}]}):
                report = dict(full_grid_passed=False,replay=replay)
                city_walk.export_grid(report,None,Path(tmp))
                self.assertFalse(list(Path(tmp).iterdir()))
                self.assertNotIn("trace",report)
                self.assertNotIn("sessions",replay or {})

    @unittest.skipUnless(os.getenv("OSAGE_GRID_EXPORT"),"requires grid survey with --trace-dir")
    def test_grid_export(self):
        import official_footprint
        path = Path(os.environ["OSAGE_GRID_EXPORT"])
        folder = Path(os.environ.get("OSAGE_TRACE_DIR",path.parent/"traces"))
        report = json.loads(path.read_bytes())
        self.assertTrue(report["full_grid_passed"])
        replay = report.get("replay",report)
        self.assertNotIn("sessions",replay)
        trace = report["trace"]

        def read(root,digest,suffix):
            data = (root/(digest+suffix)).read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest(),digest)
            return data

        raw = read(folder,trace["sha256"],".json")
        self.assertEqual(len(raw),trace["bytes"])
        walk = json.loads(raw)
        pages = folder/"pages"
        directory = json.loads(read(pages,trace["directory"],".json"))
        self.assertEqual(directory["source"],trace["sha256"])
        self.assertEqual(walk["step_s"],1/60)
        self.assertEqual(walk["streets"],report["directory"])
        self.assertEqual(walk["visit"],report["visit"])
        self.assertEqual(walk["contact"],replay["contact"])
        with tempfile.TemporaryDirectory() as tmp:
            footprint = Path(official_footprint.build(Path(tmp))["manifest"]).read_bytes()
        locate = city_trace.official_lookup(footprint,walk["footprint"])
        lengths = {("grid-run" if r["run"] else "grid-walk","forward" if r["forward"] else "reverse"):
                   r["changes"]+1 for r in replay["grid"] if r["lag"]==0}
        self.assertEqual(len(lengths),4)
        for run,entry in zip(walk["runs"],directory["runs"],strict=True):
            key = run["route"],run["direction"]
            self.assertEqual(key,(entry["route"],entry["direction"]))
            self.assertEqual(lengths.pop(key),run["ticks"])
            self.assertEqual(entry["ticks"],run["ticks"])
            self.assertEqual(len(run["xz"]),run["ticks"]+1)
            self.assertEqual(len(run["feet_ign69_m"]),run["ticks"]+1)
            self.assertEqual(len(entry["pages"]),1+run["ticks"]//600)
            changes = []
            for t,point in enumerate(run["xz"]):
                district = locate(point)
                if not changes or changes[-1][1]!=district:
                    changes.append([t,district])
            self.assertEqual(changes,entry["districts"])
            for index,(digest,size) in enumerate(entry["pages"]):
                data = read(pages,digest,".z")
                self.assertEqual(len(data),size)
                bounds = range(max(0,index*600-3),min(run["ticks"]+1,index*600+603))
                expected = b"".join(struct.pack("<3d",*run["xz"][t],run["feet_ign69_m"][t]) for t in bounds)
                self.assertEqual(zlib.decompress(data),b"".join(expected[j::24] for j in range(24)))
        self.assertFalse(lengths)

    @unittest.skipUnless(os.getenv("OSAGE_GRID_EXPORT") and os.getenv("OSAGE_CITY_INVENTORY"),
                         "requires a grid export and its city inventory")
    def test_grid_http(self):
        path = Path(os.environ["OSAGE_GRID_EXPORT"])
        folder = Path(os.environ.get("OSAGE_TRACE_DIR",path.parent/"traces"))
        trace = json.loads(path.read_bytes())["trace"]
        pages = folder/"pages"/(trace["directory"]+".json")
        source = folder/(trace["sha256"]+".json")
        with host(folder,"--city-replay",os.environ["OSAGE_CITY_INVENTORY"],pages) as port:
            self.assertEqual(fetch(port,path="/city/"+source.name)[0],404)
            script = """
import {checkAhead} from './visit/route/check-city-trace.mjs';
import {readFile} from 'node:fs/promises';
console.log(await checkAhead(process.argv[1],await readFile(process.argv[2])));
"""
            subprocess.run(["node","--input-type=module","-e",script,f"http://127.0.0.1:{port}",
                            str(source.resolve())],cwd=Path(__file__).parent,check=True)

    @unittest.skipUnless(os.getenv("OSAGE_GRID_EXPORT") and os.getenv("OSAGE_CITY_INVENTORY"),
                         "requires a grid export and its city inventory")
    def test_static_replay(self):
        export = runpy.run_path(str(Path(__file__).with_name("serve-visit.py")))["export_city"]
        inventory = Path(os.environ["OSAGE_CITY_INVENTORY"])
        path = Path(os.environ["OSAGE_GRID_EXPORT"])
        folder = Path(os.environ.get("OSAGE_TRACE_DIR", path.parent/"traces"))
        trace = json.loads(path.read_bytes())["trace"]
        pages = folder/"pages"/(trace["directory"]+".json")
        raw = folder/(trace["sha256"]+".json")
        with tempfile.TemporaryDirectory() as tmp:
            first, second, bad = (Path(tmp)/name for name in ("first", "second", "bad"))
            with self.assertRaisesRegex(ValueError, "prepared trace"):
                export(inventory, raw, bad)
            summary = export(inventory, pages, first)
            self.assertEqual(export(inventory, pages, second), summary)
            with self.assertRaises(FileExistsError):
                export(inventory, pages, first)
            for site in (first, second):
                receipt = (site/"city-files.json").read_bytes()
                self.assertEqual(hashlib.sha256(receipt).hexdigest(), summary["receipt"])
                entries = json.loads(receipt)
                self.assertEqual(len(entries), summary["files"])
                self.assertEqual({"/"+p.relative_to(site).as_posix() for p in site.rglob("*") if p.is_file()},
                                 set(entries) | {"/city-files.json"})
                self.assertNotIn("/city/"+raw.name, entries)
                self.assertFalse(any(k.startswith("/city/streets/") for k in entries))
                for key, item in entries.items():
                    data = (site/key[1:]).read_bytes()
                    self.assertEqual(len(data), item["bytes"])
                    self.assertEqual(hashlib.sha256(data).hexdigest(), item["sha256"])
            self.assertNotIn("city_origin", json.loads((first/"city.json").read_bytes()))
            for origin in ("*", "file:///tmp", "https://data.example.org/path", "http://example.org:90000"):
                with self.assertRaises(argparse.ArgumentTypeError):
                    export(inventory, pages, bad, city_origin=origin)
                self.assertFalse(bad.exists())
            split = Path(tmp)/"split"
            export(inventory, pages, split, city_origin="https://Data.Example.org:443")
            self.assertEqual(json.loads((split/"city.json").read_bytes())["city_origin"], "https://data.example.org")
            entries = json.loads((first/"city-files.json").read_bytes())
            remote = json.loads((split/"city-files.json").read_bytes())
            self.assertEqual(entries.keys(), remote.keys())
            self.assertEqual([k for k in entries if entries[k] != remote[k]], ["/city.json"])
            # Damage a late block in the private copy without changing its length.
            last = json.loads(pages.read_bytes())["runs"][-1]["pages"][-1][0]
            block = second/"city"/(last+".z")
            data = block.read_bytes()
            block.write_bytes(bytes([data[0]^1])+data[1:])
            with self.assertRaisesRegex(ValueError, "City digest mismatch"):
                export(inventory, second/"city"/pages.name, bad)
            self.assertFalse(bad.exists())

    def test_short_exact_and_partial_blocks(self):
        for ticks in [1, 598, 599, 600, 601, 602, 603, 1199, 1200]:
            with self.subTest(ticks=ticks):
                walk = fixture(ticks)
                files = {}
                key = city_trace.trace_pages(walk, "d"*64, lambda name,data: files.update({"/city/"+name:data}))
                header = files["/city/"+key+".json"]
                self.assertEqual(hashlib.sha256(header).hexdigest(), key)
                directory = json.loads(header)
                self.assertEqual(directory["source"], "d"*64)
                pages = directory["runs"][0]["pages"]
                self.assertEqual(len(pages), 1+ticks//600)
                run = walk["runs"][0]
                for index, (digest, size) in enumerate(pages):
                    payload = files["/city/"+digest+".z"]
                    self.assertEqual(len(payload), size)
                    self.assertEqual(hashlib.sha256(payload).hexdigest(), digest)
                    raw = zlib.decompress(payload)
                    bounds = range(max(0, index*600-3), min(ticks+1, index*600+603))
                    self.assertEqual(len(raw), len(bounds)*24)
                    for i,tick in enumerate(bounds):
                        self.assertEqual(raw[i::len(bounds)], struct.pack(
                            "<3d", *run["xz"][tick], run["feet_ign69_m"][tick]))

    def test_disk_registration_and_repair(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            def pinned(folder, document):
                folder.mkdir(exist_ok=True)
                data = json.dumps(document).encode()
                path = folder/(hashlib.sha256(data).hexdigest()+".json")
                path.write_bytes(data)
                return path

            walk = fixture(601)
            walk["format"] = "osage.paris.walk-trace/2"
            manifests = {k:dict(sha256=pinned(root/k, dict(pages=[])).stem)
                         for k in ("footprint", "crossing", "buildings")}
            manifests["streets"] = dict(sha256=walk["streets"])
            walk["footprint"] = manifests["footprint"]["sha256"]
            inventory = pinned(root, dict(format="osage.paris.inventory/3", visit=walk["visit"],
                                          manifests=manifests))
            raw = json.dumps(walk).encode()
            source = hashlib.sha256(raw).hexdigest()
            path = city_trace.publish(raw, root/"pages")
            files = {}
            directory = city_trace.trace_pages(walk, source, files.__setitem__)
            self.assertEqual(path.stem, directory)
            self.assertEqual(files, {p.name:p.read_bytes() for p in path.parent.iterdir()})
            header = json.loads(path.read_bytes())
            key, size = header["runs"][0]["pages"][0]
            block = path.parent/(key+".z")
            url = "/city/"+block.name
            with host(root, "--city-replay", inventory, path) as port:
                self.assertEqual(fetch(port, path="/city/"+source+".json")[0], 404)
                self.assertEqual(fetch(port, path=url)[2], files[block.name])
                block.write_bytes(bytes(size))
                self.assertEqual(fetch(port, path=url)[0], 500)
                self.assertEqual(city_trace.publish(raw, path.parent), path)
                self.assertEqual(fetch(port, path=url)[2], files[block.name])
            block.write_bytes(b"")
            with self.assertRaises(ValueError):
                city_trace.register(header, path.parent, {})
            block.unlink()
            with self.assertRaises(ValueError):
                city_trace.register(header, path.parent, {})
            header["runs"][0]["pages"][0][0] = "../other"
            with self.assertRaisesRegex(ValueError, "Invalid trace block"):
                city_trace.register(header, path.parent, {})

    def test_invalid_runs(self):
        for field,value in [("ticks", True), ("ticks", 2), ("xz", [[1,2], [3]]),
                            ("direction", "unknown"), ("feet_ign69_m", [0, float("nan")]),
                            ("feet_ign69_m", [True, 1])]:
            with self.subTest(field=field, value=value):
                walk = fixture(1)
                walk["runs"][0][field] = value
                with self.assertRaises(ValueError):
                    city_trace.trace_pages(walk, "d"*64, lambda *_: None)

    def test_district_changes(self):
        def box(x, z, width):
            return [(x,z),(x+width,z),(x+width,z+width),(x,z+width),(x,z)]

        locate = city_trace.district_lookup({
            16: [[box(10,-5,10)]],
            15: [[box(0,-5,10),box(1,-2,2)], [box(40,81,3)]],
        })
        walk = fixture(8)
        walk["runs"][0]["xz"] = [[-1,0],[2,-1],[3,-1],[10,1],[11,1],[20,5],
                                  [21,5],[42,81],[42,82]]
        files = {}
        key = city_trace.trace_pages(walk, "d"*64, files.__setitem__, locate)
        run = json.loads(files[key+".json"])["runs"][0]
        self.assertEqual(run["districts"], [[0,0],[2,15],[4,16],[6,0],[7,15]])
        with self.assertRaisesRegex(ValueError, "footprint mismatch"):
            city_trace.official_lookup(b"{}",walk["footprint"])


def audit_districts(trace, footprint):
    """Compare every pilot tick and four probes per mixed tile with full rings."""
    import math
    from itertools import pairwise
    import city_index
    import official_footprint as official
    walk = json.loads(trace.read_bytes())
    locate = city_trace.official_lookup(footprint.read_bytes(), walk["footprint"])
    shapes = city_index.districts(official.read_sources(official.ROOT)[0])
    rings = []
    for n, polygons in sorted(shapes.items()):
        for polygon in polygons:
            outer, = polygon  # This edition has no holes.
            xs, zs = zip(*outer)
            rings.append((n,min(xs),max(xs),min(zs),max(zs),outer))

    def check(p):
        x,z = p
        expected = 0
        for n,left,right,top,bottom,ring in rings:
            if left <= x <= right and top <= z <= bottom:
                crossings = sum((a > x) != (c > x) and z < b+(d-b)*(x-a)/(c-a)
                                for (a,b),(c,d) in pairwise(ring))
                if crossings % 2:
                    expected = n
                    break
        if locate(p) != expected:
            raise AssertionError((p,expected,locate(p)))
        return expected

    cells = {}
    for *_, key in json.loads(footprint.read_bytes())["pages"]:
        for x,z,parts in json.loads((footprint.parent/(key+".json")).read_bytes()):
            cells[x,z] = [n for n,_ in parts]
    pilot = [p for run in walk["runs"] for p in run["xz"]]
    errors = sum(check(p) != cells[tuple(math.floor(v/81) for v in p)][0] for p in pilot)
    probes = [((81*x+i,81*z+j),parts[0]) for (x,z),parts in cells.items() if len(parts)>1
              for i in (20,61) for j in (20,61)]
    print(len(pilot), errors, len(probes), sum(check(p) != first for p,first in probes))
