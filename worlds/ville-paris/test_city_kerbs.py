# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import math
import os
from pathlib import Path
import tempfile
import unittest

import city_streets
from city_kerbs import crossings, load_kerbs, rounded_profile, stepped_trace
from city_support import EPS, SENSITIVITY, Span, VisitSupport, trace
from city_walk import kerb_replay, nearest, pedestrian_gaps, witness_profile


class Kerbs(unittest.TestCase):
    strip = dict(start=[1,-1],end=[1,1],base=0.,top=.15,width=.23)
    line = [(0,0),(2,0)]
    left = Span(0,1,0,0,"collider/passy-avenue",1)
    right = Span(1,2,.15,.15,"collider/passy-avenue",2)

    def test_direction_and_finite_extent(self):
        for line,heights in [(self.line,(0,.15)),(self.line[::-1],(.15,0))]:
            hits = list(crossings(line,[self.strip],0))
            self.assertEqual(hits,[(1,*heights)])
            a,b = heights
            spans = [self.left._replace(low_station_y=a,high_station_y=a),
                     self.right._replace(low_station_y=b,high_station_y=b)]
            self.assertFalse(trace(spans,2,SENSITIVITY)["continuous"])
            self.assertEqual(stepped_trace(spans,2,hits,EPS)[1],[1])
        for line in ([(0,1),(2,1)],[(0,2),(2,2)],[(1,0),(1,1)],[(0,0),(1,0)]):
            self.assertFalse(list(crossings(line,[self.strip],0)))
        for strip in [dict(self.strip,top=.16),dict(self.strip,width=.3)]:
            self.assertFalse(list(crossings(self.line,[strip],0)))

    def test_reject_gap_wrong_level_reversed_and_unrelated_surface(self):
        hits = list(crossings(self.line,[self.strip],0))
        for right in [self.right._replace(start=1.000001),self.right._replace(low_station_y=.14),
                      self.right._replace(shape="collider/road"),self.right._replace(end=1.99)]:
            self.assertIsNone(stepped_trace([self.left,right],2,hits,SENSITIVITY))
        self.assertIsNone(stepped_trace([self.left,self.right],2,[(1,.15,0)],EPS))

    def test_finite_foot(self):
        path = [[0,.82,0,0],[.18,1,0,0],[.18,1,.15,0]]
        profile = rounded_profile(path,[self.strip],[])
        self.assertAlmostEqual(profile[0][2],.09)
        self.assertAlmostEqual(profile[-1][2],.15)
        self.assertTrue(all(b[0]-a[0]<=.020001 for a,b in zip(profile,profile[1:])))
        edge = dict(start=[0,0,0],end=[2,.2,0])
        self.assertAlmostEqual(rounded_profile([[0,1,0,0]],[],[edge])[0][2],.1+.3*(math.hypot(1,.1)-1))

    def test_pedestrian_evidence_is_directional(self):
        roads = {"a":[[2.30,48.86],[2.31,48.86]],"b":[[2.32,48.86],[2.31,48.86]],
                 "c":[[2.32,48.86],[2.33,48.86]],"d":[[2.33,48.86],[2.34,48.86]]}
        evidence = {"a":{"pedestrian":"forward"},"b":{"pedestrian":"forward"},
                    "c":{"pedestrian":"both"},"d":{"light_vehicle":"reverse"}}
        with tempfile.TemporaryDirectory() as tmp:
            graph = city_streets.Streets(city_streets.publish(roads,evidence,{},Path(tmp)))
            job = city_streets.Search(graph,0,4,"survey")
            while not job.advance(2):
                pass
            self.assertEqual(pedestrian_gaps(graph,job.result),
                             {"forward":["b","d"],"reverse":["d","a"]})
            self.assertFalse(job.result["surface_verified"])
            self.assertEqual(job.result["mode"],"survey")

    @unittest.skipUnless(os.getenv("OSAGE_TAPERED_VISIT"),"requires the tapered Passy export")
    def test_pilot(self):
        with tempfile.TemporaryDirectory() as tmp:
            graph = city_streets.Streets(city_streets.publish(*city_streets.archive(),Path(tmp)))
            report = kerb_replay(graph,Path(os.environ["OSAGE_TAPERED_VISIT"]))
            self.assertEqual(report["summary"],dict(continuous=22,excluded=50,candidates=1,passed=1))
            self.assertEqual(set(report["continuous"])|set(report["axes"])|set(report["excluded"]),
                             set(graph.header["edges"]))
            key = "TRONROUT0000000000193212"
            self.assertEqual([round(s,3) for s in report["axes"][key]["steps_m"]],[14.009,19.282])
            row = report["replay"]["results"][key]
            self.assertEqual(row["group"],"steppedSensitivity")
            self.assertTrue(row["baseline"]["cover"]["clear"])
            self.assertTrue(row["baseline"]["separation"]["clear"])
            for direction in ("forward","reverse"):
                self.assertIsNone(row[direction]["failure"])
            with self.assertRaisesRegex(ValueError,"stepped"):
                nearest(graph,report["replay"],{})

    @unittest.skipUnless(os.getenv("OSAGE_TAPERED_VISIT"),"requires the tapered Passy export")
    def test_chain(self):
        with tempfile.TemporaryDirectory() as tmp:
            graph = city_streets.Streets(city_streets.publish(*city_streets.archive(),Path(tmp)))
            job = city_streets.Search(graph,11,31,"survey")
            while not job.advance(16):
                pass
            report = kerb_replay(graph,Path(os.environ["OSAGE_TAPERED_VISIT"]),job.result)
            keys = [k for k,_ in report["chain"]["links"]]
            self.assertEqual(len(keys),4)
            self.assertEqual(report["missing_pedestrian"],dict(forward=keys,reverse=keys[::-1]))
            self.assertFalse(report["chain"]["surface_verified"])
            axis = report["axes"]["chain"]
            self.assertAlmostEqual(axis["length_m"],186.461649,places=5)
            self.assertEqual(axis["gap_m"],SENSITIVITY)
            self.assertTrue(axis["passed"])
            self.assertEqual([round(s,3) for s in axis["steps_m"]],[34.214,39.486])
            row = report["replay"]["results"]["chain"]
            self.assertEqual(row["witness"],"original")
            for direction in ("forward","reverse"):
                run = row[direction]
                accepted = run.get("precision",run.get("tracking",run))
                self.assertIsNone(accepted["failure"])
                self.assertLessEqual(accepted["lateral"],.025)
                self.assertLess(abs(accepted["station"]-(axis["length_m"] if direction=="forward" else 0)),.025)

    @unittest.skipUnless(os.getenv("OSAGE_TAPERED_VISIT"),"requires the tapered Passy export")
    def test_long_chain(self):
        manifest = Path(os.environ["OSAGE_TAPERED_VISIT"])
        with tempfile.TemporaryDirectory() as tmp:
            graph = city_streets.Streets(city_streets.publish(*city_streets.archive(),Path(tmp)))
            job = city_streets.Search(graph,4,35,"survey")
            while not job.advance(16):
                pass
            support = VisitSupport(manifest)
            line = support.scene_line(graph.geometry(job.result))
            strips,edges = load_kerbs(manifest)
            spans,length,_,_ = support.index.intersections(line)
            hits = crossings(line,strips,support.origin)
            witness,_ = stepped_trace(spans,length,hits,SENSITIVITY)
            path = witness_profile(support,line,witness,False)["path"]
            dense = rounded_profile(path,strips,edges,compact=False)
            compact = rounded_profile(path,strips,edges)
            self.assertEqual(len(dense),20126)
            self.assertLess(len(compact),len(dense)//10)
            # Retained points form an ordered subsequence. Compare all
            # omitted samples within each interval, including seam cases.
            i = 0
            self.assertEqual(dense[0],compact[0])
            for a,b in zip(compact,compact[1:]):
                i += 1
                while dense[i] != b:
                    self.assertLess(a[0],dense[i][0])
                    self.assertLess(dense[i][0],b[0])
                    t = (dense[i][0]-a[0])/(b[0]-a[0])
                    restored = [x+t*(y-x) for x,y in zip(a,b)]
                    self.assertLess(math.dist(restored,dense[i]),1e-9)
                    i += 1
            self.assertEqual(i,len(dense)-1)
            report = kerb_replay(graph,manifest,job.result)
            axis = report["axes"]["chain"]
            self.assertAlmostEqual(axis["length_m"],400.122242,places=5)
            self.assertTrue(axis["passed"])
            row = report["replay"]["results"]["chain"]
            self.assertTrue(row["baseline"]["cover"]["clear"])
            self.assertLess(row["baseline"]["cover"]["queries"],16384)
            self.assertTrue(row["baseline"]["separation"]["clear"])
            for direction in ("forward","reverse"):
                self.assertIsNone(row[direction]["failure"])

    @unittest.skipUnless(os.getenv("OSAGE_TAPERED_VISIT") and os.getenv("OSAGE_GRID_TRACE"),
                         "requires a tapered visit and Rust trace_walk_grid")
    def test_grid_trace(self):
        manifest = Path(os.environ["OSAGE_TAPERED_VISIT"])
        binary = Path(os.environ["OSAGE_GRID_TRACE"])
        with tempfile.TemporaryDirectory() as tmp:
            graph = city_streets.Streets(city_streets.publish(*city_streets.archive(),Path(tmp)))
            job = city_streets.Search(graph,20,14,"survey")
            while not job.advance(16):
                pass
            report = kerb_replay(graph,manifest,job.result,grid_trace=binary)
            self.assertTrue(report["full_grid_passed"])
            checks = report["replay"]["grid"]
            self.assertEqual({(r["forward"],r["run"],r["lag"]) for r in checks},
                             {(d,r,l) for d in (True,False) for r in (True,False) for l in (0,4)})
            for row in checks:
                self.assertEqual(row["unsupported"],0)
                self.assertLess(row["gridError"],.005)
                self.assertLess(row["shownY"],.03)
            from city_walk import grid_endpoints
            support = VisitSupport(manifest)
            origin = support.scene_line([graph.points[4]])[0]
            stops = grid_endpoints(manifest,binary,dict(bends=[[0,*origin],[1,*report["endpoints"][0]["xz"]]]))
            self.assertFalse(stops[0]["holds"])
            self.assertIsNone(stops[0]["ground"])
            self.assertTrue(stops[1]["holds"])

    @unittest.skipUnless(os.getenv("OSAGE_APRON_VISIT") and os.getenv("OSAGE_GRID_TRACE"),
                         "requires an apron visit and Rust trace_walk_grid")
    def test_apron_chain(self):
        self.check_chain(Path(os.environ["OSAGE_APRON_VISIT"]),SENSITIVITY)

    @unittest.skipUnless(os.getenv("OSAGE_STITCHED_VISIT") and os.getenv("OSAGE_GRID_TRACE"),
                         "requires a stitched visit and Rust trace_walk_grid")
    def test_stitched_chain(self):
        self.check_chain(Path(os.environ["OSAGE_STITCHED_VISIT"]),EPS)

    @unittest.skipUnless(os.getenv("OSAGE_TERMINAL_VISIT") and os.getenv("OSAGE_GRID_TRACE"),
                         "requires terminal aprons and Rust trace_walk_grid")
    def test_terminal_long_chain(self):
        self.check_chain(Path(os.environ["OSAGE_TERMINAL_VISIT"]),EPS,terminals=True)

    def check_chain(self,manifest,gap,*,terminals=False):
        binary = Path(os.environ["OSAGE_GRID_TRACE"])
        with tempfile.TemporaryDirectory() as tmp:
            graph = city_streets.Streets(city_streets.publish(*city_streets.archive(),Path(tmp)))
            job = city_streets.Search(graph,4,35,"survey")
            while not job.advance(16):
                pass
            report = kerb_replay(graph,manifest,job.result,grid_trace=binary)
            self.assertTrue(report["full_grid_passed"])
            support = VisitSupport(manifest)
            self.assertEqual(report["axes"]["chain"]["gap_m"],gap)
            if gap==EPS:
                line = support.scene_line(graph.geometry(job.result))
                for points in (line,line[::-1]):
                    spans,length,_,_ = support.index.intersections(points)
                    self.assertFalse(trace(spans,length)["gaps_m"])
                from city_support import inventory
                totals = inventory(graph,support)["summary"]
                island = any(face[4]=="collider/cygnes" for face in support.index.faces)
                expected = (25,25) if terminals and island else (22 if terminals else 20,22)
                self.assertEqual((totals["continuous"],totals["sensitivity_continuous"]),expected)
            for node,endpoint in zip((4,35),report["endpoints"],strict=True):
                self.assertTrue(endpoint["holds"])
                self.assertLess(math.dist(endpoint["xz"],support.scene_line([graph.points[node]])[0]),1e-6)
            checks = report["replay"]["grid"]
            self.assertCountEqual([(r["forward"],r["run"],r["lag"]) for r in checks],
                                  [(d,r,l) for d in (True,False) for r in (True,False) for l in (0,4)])
            for row in checks:
                self.assertTrue(row["pass"])
                self.assertEqual(row["unsupported"],0)
                self.assertLess(row["deviation"],.02 if terminals else .05)
                h = row["horizontalPeak"]
                self.assertAlmostEqual(row["deviation"],max(math.hypot(h["tx"]-h[k],h["tz"]-h[z])
                                                             for k,z in (("x","z"),("sx","sz"))))
                self.assertLess(row["vertical"],.03)
                self.assertLess(row["shownY"],.03)
                self.assertLess(row["peakChange"],.017)
                peak = row["displayPeak"]
                self.assertEqual(abs(peak["error"]),row["shownY"])
                self.assertAlmostEqual(peak["baseY"]+peak["offset"]-peak["sy"],peak["error"])
                self.assertLessEqual(peak["pending"],row["lag"]+1)

    @unittest.skipUnless(os.getenv("OSAGE_STITCHED_VISIT") and os.getenv("OSAGE_APRON_VISIT"),
                         "requires both the control and stitched deck")
    def test_stitched_inventory(self):
        from city_walk import fragment_passes, run
        from pilot_scene import read_manifest
        control,trial = [Path(os.environ[name]) for name in ("OSAGE_APRON_VISIT","OSAGE_STITCHED_VISIT")]
        a,b = [read_manifest(p)["files"] for p in (control,trial)]
        for key in ("walkHeader","walkHeights"):
            self.assertEqual(a[key],b[key])
        with tempfile.TemporaryDirectory() as tmp:
            graph = city_streets.Streets(city_streets.publish(*city_streets.archive(),Path(tmp)))
            before,after = [run(graph,p) for p in (control,trial)]
            self.assertEqual(set(before["excluded"]),set(after["excluded"]))
            self.assertEqual(set(before["results"]),set(after["results"]))
            def passed(report):
                return {k for k,row in report["results"].items() if fragment_passes(row)}
            self.assertEqual(len(passed(before)),19)
            self.assertEqual(passed(after)-passed(before),
                             {"TRONROUT0000000230101770","TRONROUT0000002005284711","TRONROUT0000000000193201"})
            self.assertFalse(passed(before)-passed(after))
            strict = after["summary"]["strict"]
            self.assertEqual((strict["tested"],strict["staticReplay"]),(20,20))

    @unittest.skipUnless(os.getenv("OSAGE_TERMINAL_VISIT") and os.getenv("OSAGE_GRID_TRACE"),
                         "requires terminal aprons and Rust trace_walk_grid")
    def test_terminal_chains(self):
        from city_walk import run
        manifest = Path(os.environ["OSAGE_TERMINAL_VISIT"])
        binary = Path(os.environ["OSAGE_GRID_TRACE"])
        with tempfile.TemporaryDirectory() as tmp:
            graph = city_streets.Streets(city_streets.publish(*city_streets.archive(),Path(tmp)))
            inventory = run(graph,manifest)
            island = any(face[4]=="collider/cygnes" for face in VisitSupport(manifest).index.faces)
            count = 25 if island else 22
            self.assertEqual(len(inventory["excluded"]),73-count)
            self.assertEqual(inventory["summary"]["strict"]["staticReplay"],count)
            for start,end in ((11,6),(17,24)):
                job = city_streets.Search(graph,start,end,"survey")
                while not job.advance(16):
                    pass
                report = run(graph,manifest,job.result,grid_trace=binary)
                self.assertTrue(report["full_grid_passed"])
                self.assertEqual(report["results"]["chain"]["group"],"strict")
                self.assertEqual(report["summary"]["grid_passed"],8)
                self.assertTrue(all(report["missing_pedestrian"].values()))
                with self.assertRaisesRegex(ValueError,"partial"):
                    nearest(graph,report,{})
                self.assertCountEqual([(r["forward"],r["run"],r["lag"]) for r in report["grid"]],
                                      [(d,r,l) for d in (True,False) for r in (True,False) for l in (0,4)])
                for row in report["grid"]:
                    self.assertLess(row["deviation"],.02)
                    self.assertEqual(row["unsupported"],0)
                    self.assertLess(row["shownY"],.03)
