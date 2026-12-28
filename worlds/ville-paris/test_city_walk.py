# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest

import official_footprint
import city_streets
import city_walk


def check_clearance(graph, manifest, audit):
    support = city_walk.VisitSupport(manifest)
    routes = [city_walk.profile(support,line) for i in range(len(graph.members))
              for line in graph.page(i).values()]
    routes = [r for r in routes if r]
    assert len(routes) == 25
    bridge = audit["targets"]["Bir-Hakeim"]
    hit = bridge["nearest"]["staticReplay"]
    routes.append(city_walk.profile(support,[hit["xz"],bridge["target_xz"]]))
    for node,part in city_walk.split_approaches(graph,hit):
        key = f"Bir-Hakeim/{node}"
        x,_,z = audit["stop_routes"]["routes"][key]["stop_scene"]
        line = support.scene_line(part)+[(x,z)]
        route = city_walk.scene_profile(support,line,through=True)
        route["lift"] = audit["stop_routes"]["replay"]["results"][key]["through"]["planes"]["lift"]
        routes.append(route)
    script = city_walk.REPLAY.with_name("check-city-clearance.mjs")
    mesh = manifest.parents[1]/"objects"/(support.contact+".json")
    return json.loads(subprocess.check_output(["node",str(script),str(mesh)],input=city_walk.encode(routes)))


class WalkTests(unittest.TestCase):
    def test_guidance_membership(self):
        def check(data):
            city_walk.check_guidance(data,["chain"],True)
        choices = {"chain":dict(peak=.025,corrected=False)}
        data = dict(guided=city_walk.GUIDANCE,guidance=choices)
        check(data)
        with self.assertRaises(ValueError):
            city_walk.check_guidance(data,["chain"],False)
        for key in ("guided","guidance"):
            with self.assertRaises(ValueError):
                check({key:data[key]})
        for peak in (.026,float("nan"),-1,True):
            with self.assertRaises(ValueError):
                check(dict(data,guidance={"chain":dict(peak=peak,corrected=False)}))
        with self.assertRaises(ValueError):
            check(dict(data,guidance=dict(choices,extra=choices["chain"])))

    def test_grid_membership_and_independent_gates(self):
        graph = SimpleNamespace(digest="pilot",header={"edges":{"a":[0,1,1,{}]}})
        support = SimpleNamespace(visit="visit")
        paths = {"a":{"strict":True}}
        samples = [{"holds":True},{"holds":True}]
        rows = [{"id":"a","forward":d,"run":r,"lag":l,"pass":True,
                 "changes":5,"updates":3 if l==0 else 2,"replayed":0 if l==0 else 4,
                 "gridError":.01,"deviation":.05,"lateral":.05,"vertical":.03,"clearance":.09,"height":.02,"unsupported":0}
                for d in (True,False) for r in (True,False) for l in (0,4)]
        local = dict(witness=True,forward={"failure":None},reverse={"failure":None})
        def check(runs):
            return city_walk.summarize_grid(graph,support,paths,[],samples,
                                            {"results":{"a":local},"grid":runs})
        report = check(rows)
        self.assertTrue(report["axes"]["a"]["passed"])
        self.assertIsNone(report["axes"]["a"]["pedestrian"])
        with self.assertRaisesRegex(ValueError,"separate"):
            city_walk.nearest(graph,report,{})
        for invalid in [rows[:-1],rows[:-1]+rows[:1],[dict(rows[0],id="b")]+rows[1:]]:
            with self.assertRaises(ValueError):
                check(invalid)
        for change in ({"updates":2},{"replayed":1},{"changes":4},{"vertical":.031},
                       {"unsupported":1},{"height":float("nan")},{"gridError":.011},{"gridError":.06},{"forward":1},{"lag":False}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                check([dict(rows[0],**change)]+rows[1:])
        rows[3]["unsupported"] = 1
        rows[3]["pass"] = False
        self.assertFalse(check(rows)["axes"]["a"]["passed"])
        rows[3]["unsupported"] = 0
        rows[3]["pass"] = True
        local["witness"] = False
        self.assertFalse(check(rows)["axes"]["a"]["passed"])
        local["witness"] = True
        samples[0]["holds"] = False
        self.assertFalse(check(rows)["axes"]["a"]["passed"])
        samples.pop()
        with self.assertRaises(ValueError):
            check(rows)

    @unittest.skipUnless(os.getenv("OSAGE_GRID_INVENTORY") and os.getenv("OSAGE_TERMINAL_VISIT")
                         and os.getenv("OSAGE_GRID_TRACE"),"requires terminal grid inventory and grid tracer")
    def test_grid_inventory_receipt(self):
        manifest = Path(os.environ["OSAGE_TERMINAL_VISIT"])
        binary = Path(os.environ["OSAGE_GRID_TRACE"])
        report = json.loads(Path(os.environ["OSAGE_GRID_INVENTORY"]).read_bytes())
        support = city_walk.VisitSupport(manifest)
        with tempfile.TemporaryDirectory() as tmp:
            graph = city_streets.Streets(city_streets.publish(*city_streets.archive(),Path(tmp)))
            lines = {k:v for i in range(len(graph.members)) for k,v in graph.page(i).items()}
            paths,excluded = city_walk.line_profiles(support,lines)
            points = [path["bends"][i][1:] for path in paths.values() for i in (0,-1)]
            stops = city_walk.grid_samples(manifest,binary,points)
            replay = report["replay"]
            self.assertEqual(replay["contact"],support.contact)
            self.assertEqual(replay["visit"],support.visit)
            self.assertEqual(replay["directory"],graph.digest)
            self.assertEqual(set(replay["results"]),set(paths))
            self.assertEqual(replay["excluded"],excluded)
            self.assertEqual(report,city_walk.summarize_grid(graph,support,paths,excluded,stops,replay))
            city_walk.check_guidance(replay,paths,"guided" in replay)
            island = any(face[4]=="collider/cygnes" for face in support.index.faces)
            count = 25 if island else 22
            self.assertEqual(len(report["axes"]),count)
            self.assertEqual(len(report["excluded"]),73-count)
            self.assertEqual(set(report["axes"]).intersection(city_streets.ISLAND),
                             set(city_streets.ISLAND) if island else set())
            if island:
                self.assertTrue(all(stop["holds"] for stop in stops))
            self.assertTrue(all(axis["strict"] for axis in report["axes"].values()))
            self.assertTrue(all(axis["pedestrian"] is None for axis in report["axes"].values()))
            self.assertEqual(len(replay["grid"]),8*count)
            for row in replay["grid"]:
                expected = (row["deviation"]<=.05 and row["lateral"]<=.05 and row["vertical"]<=.03
                            and row["unsupported"]==0 and row["clearance"]<=.09 and row["height"]<=.02)
                self.assertEqual(row["pass"],expected)

    @unittest.skipUnless(all(os.getenv(k) for k in ("OSAGE_TERMINAL_VISIT","OSAGE_GRID_TRACE",
                                                    "OSAGE_GRID_INVENTORY","OSAGE_FILTERED_CHAIN")),
                         "requires a filtered chain and its grid inventory")
    def test_filtered_chain_receipt(self):
        manifest = Path(os.environ["OSAGE_TERMINAL_VISIT"])
        binary = Path(os.environ["OSAGE_GRID_TRACE"])
        raw = Path(os.environ["OSAGE_GRID_INVENTORY"]).read_bytes()
        report = json.loads(Path(os.environ["OSAGE_FILTERED_CHAIN"]).read_bytes())
        self.assertEqual(report["inventory_sha256"],hashlib.sha256(raw).hexdigest())
        with tempfile.TemporaryDirectory() as tmp:
            graph = city_streets.Streets(city_streets.publish(*city_streets.archive(),Path(tmp)))
            guided = "guided" in report
            if guided:
                self.assertEqual(report["guided"],city_walk.GUIDANCE)
            allowed = city_walk.grid_candidates(graph,manifest,binary,json.loads(raw),guided=guided)
            chain = report["chain"]
            stops = [chain["start"],*chain.get("via",[]),chain["end"]]
            links, distance = [], 0
            for start,end in zip(stops,stops[1:]):
                job = city_streets.Search(graph,start,end,"survey",allowed=allowed)
                while not job.advance(1):
                    pass
                self.assertTrue(job.result["links"])
                links.extend(map(list,job.result["links"]))
                distance += job.result["distance_um"]
            self.assertEqual(chain["links"],links)
            self.assertEqual(chain["distance_um"],distance)
            if stops == [4,1] and len(allowed)==25 and set(city_streets.ISLAND)<=allowed:
                self.assertEqual(len(links),16)
                self.assertEqual(distance,1250027758)
                self.assertEqual(links[-3:],city_streets.island_chain(graph)["links"])
                if guided:
                    self.assertTrue(report["guidance"]["chain"]["corrected"])
            if stops == [4,6,24,35,21,47,37,19]:
                self.assertEqual(len(links),30)
                mainland = set(allowed).difference(city_streets.ISLAND)
                self.assertEqual(len(mainland),22)
                self.assertEqual({key for key,_ in links},mainland)
            self.assertFalse(chain["surface_verified"])
            self.assertEqual(report["missing_pedestrian"],city_walk.pedestrian_gaps(graph,chain))
            support = city_walk.VisitSupport(manifest)
            self.assertEqual((support.visit,support.contact),(report["visit"],report["contact"]))
            self.assertEqual(report["directory"],graph.digest)
            route = city_walk.profile(support,graph.geometry(chain))
            self.assertTrue(route["strict"])
            self.assertEqual(report["endpoints"],city_walk.grid_endpoints(manifest,binary,route))
            self.assertTrue(all(s["holds"] for s in report["endpoints"]))
            self.assertTrue(city_walk.fragment_passes(report["results"]["chain"]))
            city_walk.check_guidance(report,["chain"],"guided" in report)
            self.assertTrue(city_walk.grid_schedules(report["grid"],"chain"))
            self.assertTrue(report["full_grid_passed"])

    @unittest.skipUnless(all(os.getenv(k) for k in ("OSAGE_TERMINAL_VISIT","OSAGE_GRID_TRACE",
                                                    "OSAGE_ISLAND_CHAIN")),
                         "requires a terminal island visit and its island replay")
    def test_terminal_island_chain(self):
        manifest = Path(os.environ["OSAGE_TERMINAL_VISIT"])
        binary = Path(os.environ["OSAGE_GRID_TRACE"])
        report = json.loads(Path(os.environ["OSAGE_ISLAND_CHAIN"]).read_bytes())
        support = city_walk.VisitSupport(manifest)
        with tempfile.TemporaryDirectory() as tmp:
            graph = city_streets.Streets(city_streets.publish(*city_streets.archive(),Path(tmp)))
            self.assertEqual((support.visit,support.contact,graph.digest),
                             (report["visit"],report["contact"],report["directory"]))
            chain = report["chain"]
            expected = city_streets.island_chain(graph)
            if "guided" in report:
                self.assertTrue(report["guidance"]["chain"]["corrected"])
                self.assertLess(max(r["gridError"] for r in report["grid"]),.005)
            self.assertEqual(chain["links"],[list(link) for link in expected["links"]])
            self.assertEqual(chain["distance_um"],expected["distance_um"])
            self.assertFalse(chain["surface_verified"])
            self.assertEqual(report["missing_pedestrian"],city_walk.pedestrian_gaps(graph,chain))
            route = city_walk.profile(support,graph.geometry(chain))
            self.assertTrue(route["strict"])
            self.assertEqual(report["endpoints"],city_walk.grid_endpoints(manifest,binary,route))
            self.assertTrue(all(row["holds"] for row in report["endpoints"]))
            self.assertTrue(city_walk.fragment_passes(report["results"]["chain"]))
            city_walk.check_guidance(report,["chain"],"guided" in report)
            self.assertTrue(city_walk.grid_schedules(report["grid"],"chain"))
            self.assertTrue(report["full_grid_passed"])

    @unittest.skipUnless(all(os.getenv(k) for k in ("OSAGE_TERMINAL_VISIT","OSAGE_GRID_TRACE",
                                                    "OSAGE_ISLAND_CHAIN")),
                         "requires the terminal island fixture and tracer")
    def test_island_exclusions(self):
        manifest = Path(os.environ["OSAGE_TERMINAL_VISIT"])
        binary = Path(os.environ["OSAGE_GRID_TRACE"])
        support = city_walk.VisitSupport(manifest)
        with tempfile.TemporaryDirectory() as tmp:
            graph = city_streets.Streets(city_streets.publish(*city_streets.archive(),Path(tmp)))
            lines = {k:v for i in range(len(graph.members)) for k,v in graph.page(i).items()}
            _,excluded = city_walk.line_profiles(support,lines)
            audits = {k:support.index.audit(support.scene_line(lines[k])) for k in excluded}
            self.assertEqual(len(audits),48)
            self.assertEqual(sum(r["projected_m"]==0 for r in audits.values()),26)
            self.assertEqual(sum(bool(r["gaps_m"]) and r["projected_m"]>0 for r in audits.values()),21)
            key, = [k for k,r in audits.items() if not r["gaps_m"]]
            self.assertEqual(key,"TRONROUT0000000000193212")
            start,end = graph.header["edges"][key][:2]
            chain = city_walk.survey_chain(graph,[start,end],{key})
            report = city_walk.kerb_replay(graph,manifest,chain,grid_trace=binary)
            self.assertTrue(report["full_grid_passed"])
            self.assertEqual(report["summary"]["grid_passed"],8)
            self.assertEqual(report["axes"]["chain"]["gap_m"],city_walk.EPS)
            up,down = report["axes"]["chain"]["steps_m"]
            self.assertAlmostEqual(up,14.009,places=3)
            self.assertAlmostEqual(down,19.282,places=3)

    def test_inset_profile(self):
        route = dict(strict=True,path=[[0,0,1,0],[2,2,3,0],[5,2,3,3]],
                     bends=[[0,0,0],[2,2,0],[5,2,3]])
        inside = city_walk.inset_profile(route,1,4)
        self.assertEqual(inside["path"],[[0,1,2,0],[1,2,3,0],[3,2,3,2]])
        self.assertEqual(inside["bends"],[[0,1,0],[1,2,0],[3,2,2]])
        self.assertEqual(city_walk.inset_profile(route,0,5),route)
        self.assertEqual(city_walk.inset_profile(route,2.5,4)["bends"],[[0,2,.5],[1.5,2,2]])
        with self.assertRaises(ValueError):
            city_walk.inset_profile(route,4,4)

    @unittest.skipUnless(os.getenv("OSAGE_SKYLINE_VISIT"), "requires a pinned local pilot")
    def test_fragments(self):
        manifest = Path(os.environ["OSAGE_SKYLINE_VISIT"])
        with tempfile.TemporaryDirectory() as tmp:
            graph = city_streets.Streets(city_streets.publish(*city_streets.archive(),Path(tmp)))
            report = city_walk.fragments(graph,manifest)
            totals = report["summary"]
            self.assertEqual(set(report["complete"]) | set(report["axes"]),set(graph.header["edges"]))
            self.assertEqual((totals["complete"],totals["excluded"],totals["fragments"]),(25,48,21))
            self.assertLess(totals["searches"],totals["seeds"])
            self.assertTrue(totals["prefix_m"] < totals["fragment_m"] <= totals["projected_m"])
            self.assertEqual((totals["replayed"],totals["inset_attempts"],totals["recovered"]),(7,9,9))
            self.assertAlmostEqual(totals["replayed_m"]+totals["recovered_m"],164.110745,places=5)
            for section in ("replay","inset"):
                with self.assertRaisesRegex(ValueError,"partial"):
                    city_walk.nearest(graph,report[section],{})
            for key,trial in report["inset"]["results"].items():
                row = report["axes"][key]
                self.assertFalse(row["passed"])
                self.assertTrue(row["inset"]["passed"])
                self.assertTrue(trial["witness"])
                self.assertAlmostEqual(row["fragment"]["length_m"]-row["inset"]["length_m"],.308)
                for direction in ("forward","reverse"):
                    self.assertTrue(city_walk.precision_passed(trial[direction]))

    def test_split_bends(self):
        with tempfile.TemporaryDirectory() as tmp:
            vertices = [[2.28,48.85],[2.281,48.851],[2.282,48.851],[2.283,48.852]]
            g = city_streets.Streets(city_streets.publish({"road":vertices},{},{},Path(tmp)))
            line = g.page(0)["road"]
            a,b = g.header["edges"]["road"][:2]
            for segment,t in ((0,0),(0,1),(1,.4),(2,1)):
                point = [v+t*(w-v) for v,w in zip(line[segment],line[segment+1])]
                hit = dict(axis="road", segment=segment, xz=point)
                parts = dict(city_walk.split_approaches(g,hit))
                self.assertEqual(len(parts),1 if point in [line[0],line[-1]] else 2)
                for node,part in parts.items():
                    self.assertEqual(part[0],line[0] if node == a else line[-1])
                    self.assertEqual(part[-1],point)
                    self.assertTrue(all(u != v for u,v in zip(part,part[1:])))
                joined = parts.get(a,[point]) + parts.get(b,[point])[-2::-1]
                self.assertEqual([p for p in joined if p in line],line)

    def test_gap_projection(self):
        self.assertEqual(city_walk.projection([3,5],[0,1],[6,1]),(4,.5,[3,1]))
        self.assertEqual(city_walk.projection([-3,5],[0,1],[6,1]),(5,0,[0,1]))
        self.assertEqual(city_walk.projection([9,5],[0,1],[6,1]),(5,1,[6,1]))
        self.assertEqual(city_walk.projection([3,5],[0,1],[0,1]),(5,0,[0,1]))

    def test_precision_requires_prior_pursuit_failures(self):
        success = dict(failure=None)
        attempt = dict(failure="lateral", tracking=dict(failure="stalled"), precision=success)
        self.assertTrue(city_walk.precision_passed(attempt))
        self.assertFalse(city_walk.precision_passed(dict(failure="lateral",precision=success)))
        for reason in ("support","grade"):
            self.assertFalse(city_walk.precision_passed(dict(attempt,failure=reason)))
            self.assertFalse(city_walk.precision_passed(dict(attempt,tracking=dict(failure=reason))))
            self.assertFalse(city_walk.precision_passed(dict(attempt,precision=dict(failure=reason))))

    def test_gap_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            line = [[2.28,48.85],[2.29,48.85]]
            g = city_streets.Streets(city_streets.publish(
                {"a":line,"b":line},{"a":{"pedestrian":"forward"},"b":{"pedestrian":"both"}},
                {},Path(tmp)))
            row = dict(witness="original", group="strict", forward=dict(failure=None),
                       reverse=dict(failure="stalled",tracking=dict(failure=None)))
            report = dict(directory=g.digest,results={"a":row,"b":row},excluded=[])
            target = {"test":g.points[0]}
            hits = city_walk.nearest(g,report,target)["targets"]["test"]["nearest"]
            self.assertEqual(hits["survey"]["axis"],"a")
            self.assertEqual(hits["strictPedestrianBoth"]["axis"],"b")
            retry = dict(failure="stalled",tracking=dict(failure="lateral"),precision=dict(failure=None))
            row["reverse"] = retry
            hits = city_walk.nearest(g,report,target)["targets"]["test"]["nearest"]
            self.assertEqual(hits["strictPrecisionReplay"]["axis"],"a")
            self.assertIsNone(hits["strictReplay"])
            self.assertIsNone(hits["strictPedestrianBoth"])
            row["witness"] = None
            hits = city_walk.nearest(g,report,target)["targets"]["test"]["nearest"]
            self.assertIsNone(hits["strictPrecisionReplay"])
            with self.assertRaisesRegex(ValueError,"complete"):
                city_walk.nearest(g,dict(report,results={"a":row}),target)
            g.header["pages"][0]["bounds"][0] += 1
            with self.assertRaisesRegex(ValueError,"bounds"):
                city_walk.nearest(g,report,target)

    def check_targets(self, graph, report, manifest):
        import city_inventory
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            audit = city_walk.checkpoint_audit(graph,report,manifest,trace_dir=out)
            trace = out/(audit["trace"]["sha256"]+".json")
            self.assertEqual(trace.stat().st_size,audit["trace"]["bytes"])
            directory = out/"pages"/(audit["trace"]["directory"]+".json")
            header = json.loads(directory.read_bytes())
            self.assertEqual(header["source"],trace.stem)
            self.assertEqual([r["districts"] for r in header["runs"]], [[[0,15]]]*4)
            data = json.loads(trace.read_bytes())
            self.assertEqual(data["contact"],report["contact"])
            self.assertEqual(len(data["runs"]),4)
            inventory = city_inventory.build(manifest,out/"atlas")
            script = city_walk.REPLAY.with_name("check-city-walk-stream.mjs")
            stats = json.loads(subprocess.check_output(["node",str(script),inventory["path"],str(trace)]))
            self.assertEqual(stats["steps"],sum(r["ticks"]+1 for r in data["runs"]))
            self.assertGreater(stats["steps"],60000)
            self.assertGreater(stats["changes"],10)
            print("walk stream",stats)
            # The optional report outside this temporary directory has no trace file.
            del audit["trace"]
        clearance = check_clearance(graph,manifest,audit)
        print("clearance",clearance)
        self.assertEqual(clearance["profiles"],28)
        self.assertLessEqual(4*clearance["indexed"]["boxes"],clearance["linear"]["boxes"])
        self.assertEqual(len(audit["targets"]),28)
        self.assertEqual(audit["axes"],dict(survey=73,staticReplay=21,strictReplay=14,
                                            strictPedestrianBoth=0,strictPrecisionReplay=15))
        self.assertLess(audit["projections"],audit["exhaustive_projections"])
        lines = {k:v for i in range(len(graph.members)) for k,v in graph.page(i).items()}
        for name,row in audit["targets"].items():
            point = row["target_xz"]
            self.assertFalse(row["connector_verified"])
            self.assertIsNone(row["nearest"]["strictPedestrianBoth"])
            for mode in ("survey","staticReplay","strictReplay","strictPrecisionReplay"):
                hit = row["nearest"][mode]
                candidates = []
                for key,line in lines.items():
                    result = report["results"].get(key)
                    if mode != "survey":
                        if not result or not result["witness"]:
                            continue
                        if mode in ("strictReplay","strictPrecisionReplay") and result["group"] != "strict":
                            continue
                        runs = [result[d] for d in ("forward","reverse")]
                        if mode == "strictPrecisionReplay":
                            runs = [r.get("precision",r) for r in runs]
                        if any(r.get("tracking",r)["failure"] for r in runs):
                            continue
                    for a,b in zip(line,line[1:]):
                        # Independent perpendicular distance from the triangle area.
                        x,z = point[0]-a[0],point[1]-a[1]
                        dx,dz = b[0]-a[0],b[1]-a[1]
                        if 0 < x*dx+z*dz < dx*dx+dz*dz:
                            gap = abs(dx*z-dz*x)/math.dist(a,b)
                        else:
                            gap = min(math.dist(point,a),math.dist(point,b))
                        candidates.append((gap,key))
                gap,axis = min(candidates)
                self.assertAlmostEqual(hit["gap_m"],gap,delta=1e-8)
                self.assertEqual(hit["axis"],axis)
                self.assertAlmostEqual(math.dist(point,hit["xz"]),gap,delta=1e-8)
            self.assertLessEqual(row["nearest"]["survey"]["gap_m"],
                                 min(math.dist(point,p) for p in graph.points))
        self.assertEqual(set(audit["direct_replay"]["results"]),{"Bir-Hakeim"})
        bridge = audit["targets"]["Bir-Hakeim"]
        self.assertAlmostEqual(bridge["nearest"]["strictReplay"]["gap_m"],1.97071,places=5)
        self.assertTrue(all(d["continuous"] for d in bridge["direct_support"].values()))
        chord = audit["direct_replay"]["results"]["Bir-Hakeim"]
        self.assertIsNone(chord["witness"])
        self.assertEqual(chord["forward"]["tracking"]["failure"],"stalled")
        self.assertIsNone(chord["reverse"]["failure"])
        approach = chord["approach"]
        self.assertEqual(approach["blocked"]["name"],"collider/cygnes-wall")
        self.assertAlmostEqual(approach["blocked"]["distance"],.0273324,places=6)
        self.assertGreater(approach["blocked"]["margin"],.247)
        self.assertEqual(approach["rapier"],dict(probes=15,overlaps=15))
        self.assertGreater(approach["lift"],chord["offset"]["lift"])
        self.assertEqual(approach["full"]["separation"]["hit"],"collider/cygnes-wall")
        self.assertEqual(approach["full"]["cover"]["failure"]["hit"],"collider/cygnes-wall")
        self.assertEqual(approach["attempts"],4)
        stop = approach["stop"]
        self.assertAlmostEqual(stop["remaining"],.3)
        self.assertAlmostEqual(stop["actualGap"],.3,delta=.025)
        for key in ("cover","separation"):
            self.assertTrue(stop[key]["clear"])
        for direction in ("forward","reverse"):
            self.assertIsNone(stop[direction]["failure"])
        self.assertEqual(audit["direct_replay"]["summary"]["strict"]["staticReplay"],0)
        through = audit["stop_routes"]
        self.assertEqual(through["excluded"],[])
        chain = city_streets.island_chain(graph)
        self.assertEqual({meta["node"] for meta in through["routes"].values()},
                         {chain["start"],chain["end"]})
        self.assertEqual(len(through["routes"]),2)
        for key,meta in through["routes"].items():
            self.assertEqual(meta["stop_scene"],stop["end"][1:])
            self.assertEqual(meta["junction"],bridge["nearest"]["staticReplay"]["xz"])
            self.assertFalse(meta["access_verified"])
            long = meta["node"] == chain["end"]
            self.assertAlmostEqual(meta["length_m"],692.723 if long else 12.216,delta=.001)
            result = through["replay"]["results"][key]
            self.assertEqual(result["group"],"strict" if long else "sensitivityOnly")
            self.assertIsNone(result["witness"])
            self.assertTrue(result["through"]["passed"])
            for check in ("separation","cover"):
                self.assertTrue(result["through"]["planes"][check]["clear"])
            for direction in ("forward","reverse"):
                run = result[direction].get("tracking",result[direction])
                self.assertIsNone(run["failure"])
                self.assertLessEqual(run["lateral"],.025)
                self.assertLessEqual(run["vertical"],.09)
                self.assertGreater(run["ticks"],29000 if long else 500)
                if direction == "forward":
                    self.assertLessEqual(math.dist(run["stop"][::2],meta["stop_scene"][::2]),.025)
        return audit

    def test_static_obstacles(self):
        subprocess.run(["node", str(city_walk.REPLAY.with_name("check-city-walk.mjs"))],check=True)

    @unittest.skipUnless(os.getenv("OSAGE_SKYLINE_VISIT"), "requires a pinned local pilot")
    def test_island_witness(self):
        manifest = Path(os.environ["OSAGE_SKYLINE_VISIT"])
        with tempfile.TemporaryDirectory() as tmp:
            graph = city_streets.Streets(city_streets.publish(*city_streets.archive(),Path(tmp)))
            report = city_walk.run(graph,manifest,city_streets.island_chain(graph))
            result = report["results"]["chain"]
            offset = result["offset"]
            print("island witness",offset)
            self.assertFalse(report["chain"]["surface_verified"])
            self.assertEqual(len(report["chain"]["links"]),3)
            self.assertEqual(result["collision"]["hit"],"collider/road")
            self.assertIsNone(result["forward"]["failure"])
            self.assertIsNone(result["reverse"]["tracking"]["failure"])
            self.assertFalse(offset["original"]["clear"])
            self.assertTrue(offset["adjusted"]["clear"])
            self.assertEqual(result["witness"],"gradeOffset")
            self.assertFalse(result["baseline"]["cover"]["clear"])
            self.assertTrue(offset["cover"]["clear"])
            self.assertLess(offset["cover"]["queries"],report["chain"]["distance_um"]/8000)
            self.assertEqual(report["summary"]["sensitivityOnly"]["staticReplay"],1)
            self.assertAlmostEqual(offset["lift"],.008655,delta=1e-6)
            self.assertEqual(offset["adjusted"]["segments"],296)
            self.assertGreater(offset["short"]["segments"],offset["segments"])
            self.assertGreater(offset["refined"]["after"],offset["refined"]["before"])
            self.assertEqual(report["summary"]["sensitivityOnly"]["combined"],0)
            if path := os.getenv("OSAGE_ISLAND_WALK_REPORT"):
                Path(path).write_bytes(city_walk.encode(report))

    @unittest.skipUnless(os.getenv("OSAGE_SKYLINE_VISIT"), "requires a pinned local pilot")
    def test_passy(self):
        manifest = Path(os.environ["OSAGE_SKYLINE_VISIT"])
        with tempfile.TemporaryDirectory() as tmp:
            graph = city_streets.Streets(city_streets.publish(*city_streets.archive(),Path(tmp)))
            report = city_walk.run(graph,manifest)
            print(report["summary"])
            self.assertEqual(len(report["excluded"]),48)
            self.assertEqual(len(report["results"]),25)
            self.assertEqual(report["summary"]["strict"]["tested"],15)
            self.assertEqual(report["summary"]["sensitivityOnly"]["tested"],10)
            strict = report["summary"]["strict"]
            sensitive = report["summary"]["sensitivityOnly"]
            self.assertGreaterEqual(strict["combined"],13)
            self.assertGreaterEqual(sensitive["combined"],6)
            self.assertGreater(strict["combined"],strict["both"])
            self.assertGreater(strict["recovered"],0)
            self.assertEqual((strict["staticReplay"],strict["precisionReplay"],strict["precisionAttempts"]),(14,15,1))
            road = report["results"]["TRONROUT0000000000193962"]["forward"]
            self.assertEqual(road["tracking"]["failure"],"lateral")
            self.assertIsNone(road["precision"]["failure"])
            self.assertLessEqual(road["precision"]["lateral"],.025)
            self.assertLessEqual(road["precision"]["vertical"],.09)
            self.assertEqual(strict["precisionTicks"],road["precision"]["ticks"])
            self.assertEqual(sensitive["precisionReplay"],sensitive["staticReplay"])
            self.assertEqual(report["results"]["TRONROUT0000000000193201"]["reverse"]["precision"]["failure"],"support")
            self.assertEqual(report["capsule"]["radius"],.30)
            self.assertAlmostEqual(report["capsule"]["foot"],.87)
            self.assertAlmostEqual(report["stride"],1.4/60)
            long_axis = report["results"]["TRONROUT0000000000195660"]
            self.assertIsNone(long_axis["collision"])
            for direction in ("forward","reverse"):
                result = long_axis[direction]
                self.assertIsNone(result["failure"])
                self.assertGreater(result["ticks"],28000)
                self.assertLessEqual(result["lateral"],.025)
                self.assertLessEqual(result["vertical"],.09)
            deck = report["results"][city_streets.DECK]
            self.assertEqual(deck["group"],"sensitivityOnly")
            self.assertIsNone(deck["forward"]["failure"])
            self.assertIsNone(deck["collision"])
            self.assertEqual(deck["reverse"]["failure"],"support")
            self.assertEqual(deck["reverse"]["ticks"],0)
            self.assertNotIn("precision",deck["reverse"])
            for group, totals in report["summary"].items():
                completed = sum(1 for row in report["results"].values()
                                if row["group"] == group and row["witness"] and
                                all(not row[d].get("tracking",row[d])["failure"] for d in ("forward","reverse")))
                self.assertEqual(totals["staticReplay"], completed)
            for row in report["results"].values():
                for direction in ("forward","reverse"):
                    state = row[direction]
                    if state["failure"] is None:
                        self.assertTrue(state["supports"])
                        self.assertLessEqual(state["lateral"],.025)
                        self.assertLessEqual(state["vertical"],.09)
            if (official_footprint.ROOT/"assets/paris-data/arrondissements.geojson").exists():
                report["checkpoints"] = self.check_targets(graph,report,manifest)
            if path := os.getenv("OSAGE_CITY_WALK_REPORT"):
                Path(path).write_bytes(city_walk.encode(report))


if __name__ == "__main__":
    unittest.main()
