# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
from collections import defaultdict
import heapq
import itertools
import math
import os
import json
from pathlib import Path
import tempfile
import time
import unittest

import city_streets as streets


def reference(roads):
    graph = defaultdict(list)
    for line in roads.values():
        points = list(map(streets.local,line))
        cost = math.ceil(1e6*math.fsum(math.dist(a,b) for a,b in itertools.pairwise(points)))
        a,b = tuple(line[0]),tuple(line[-1])
        graph[a].append((cost,b))
        graph[b].append((cost,a))
    return graph


def dijkstra(graph,start,end):
    queue = [(0,start)]
    seen = set()
    while queue:
        cost,node = heapq.heappop(queue)
        if node in seen:
            continue
        seen.add(node)
        if node == end:
            return cost,len(seen)
        for length,other in graph[node]:
            if other not in seen:
                heapq.heappush(queue,(cost+length,other))
    return None,len(seen)


def solve(graph,a,b,mode="survey",budget=16):
    job = streets.Search(graph,a,b,mode)
    while not job.advance(budget):
        pass
    return job.result


class StreetTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name)
        self.roads,self.access,self.source = streets.archive()
        self.path = streets.publish(self.roads,self.access,self.source,self.out)
        self.graph = streets.Streets(self.path)

    def test_ordered_survey(self):
        from city_walk import survey_chain
        graph = self.graph
        key,(a,b,cost,*_) = next(iter(graph.header["edges"].items()))
        chain = survey_chain(graph,[a,b,a],{key})
        self.assertEqual(chain["via"],[b])
        self.assertEqual(chain["links"],[(key,"forward"),(key,"reverse")])
        self.assertEqual(chain["distance_um"],2*cost)
        points = graph.geometry(chain)
        self.assertEqual(points,points[::-1])
        other = next(n for n in range(len(graph.points)) if n not in (a,b))
        for stops in ([],[a],[a,b,b,a],[a,b,other,a]):
            with self.subTest(stops=stops), self.assertRaises(ValueError):
                survey_chain(graph,stops,{key})

    def test_island_identity(self):
        route = streets.island_chain(self.graph)
        self.assertEqual((route["start"],route["end"],route["distance_um"]),(28,1,701536023))
        self.assertFalse(route["surface_verified"])
        self.assertIsNone(solve(self.graph,route["start"],route["end"],"pedestrian"))
        roads = dict(self.roads, extra=[[2.24,48.84],[2.241,48.84]])
        graph = streets.Streets(streets.publish(roads,self.access,self.source,self.out))
        moved = streets.island_chain(graph)
        self.assertNotEqual(moved["start"],route["start"])
        self.assertEqual(graph.geometry(moved),self.graph.geometry(route))
        roads[streets.ISLAND[-1]][1][0] += .00001
        graph = streets.Streets(streets.publish(roads,self.access,self.source,self.out))
        with self.assertRaisesRegex(ValueError,"differs from archive"):
            streets.island_chain(graph)

    def test_all_pairs(self):
        graph = self.graph
        ref = reference(self.roads)
        nodes = sorted(ref)
        self.assertEqual(len(nodes),66)
        self.assertEqual(len(self.roads),73)
        self.assertEqual(graph.header["nodes"],list(map(list,nodes)))
        pairs = list(itertools.product(range(len(nodes)),repeat=2))
        t0 = time.perf_counter()
        answers = [dijkstra(ref,nodes[a],nodes[b]) for a,b in pairs]
        t1 = time.perf_counter()
        jobs = []
        for a,b in pairs:
            job = streets.Search(graph,a,b,"survey")
            while not job.advance(16):
                pass
            jobs.append(job)
        t2 = time.perf_counter()
        for job,(cost,_) in zip(jobs,answers):
            self.assertEqual(job.result and job.result["distance_um"],cost)
        settled = sum(job.settled for job in jobs)
        baseline = sum(n for _,n in answers)
        print("ordered pairs",len(jobs),"connected",sum(j.result is not None for j in jobs),
              "settled A*/Dijkstra",settled,baseline,"seconds",t2-t1,t1-t0)
        self.assertLess(settled,baseline)

    def test_frozen_filter_and_direction(self):
        key = streets.DECK
        a,b = self.graph.header["edges"][key][:2]
        allowed = {key}
        job = streets.Search(self.graph,a,b,"survey",allowed=allowed)
        allowed.clear()
        while not job.advance(1):
            pass
        self.assertEqual(list(job.result["links"]),[(key,"forward")])
        self.assertFalse(job.result["surface_verified"])
        for mode,keys in (("survey",set()),("light_vehicle",{key})):
            job = streets.Search(self.graph,a,b,mode,allowed=keys)
            while not job.advance(1):
                pass
            self.assertIsNone(job.result)

    @unittest.skipUnless(all(os.getenv(k) for k in ("OSAGE_TERMINAL_VISIT","OSAGE_GRID_TRACE",
                                                    "OSAGE_GRID_INVENTORY")),"requires a grid inventory")
    def test_grid_filtered_pairs(self):
        from city_walk import grid_candidates
        args = (self.graph,Path(os.environ["OSAGE_TERMINAL_VISIT"]),Path(os.environ["OSAGE_GRID_TRACE"]))
        report = json.loads(Path(os.environ["OSAGE_GRID_INVENTORY"]).read_bytes())
        guided = "guided" in report["replay"]
        with self.assertRaisesRegex(ValueError,"guidance"):
            grid_candidates(*args,report,guided=not guided)
        allowed = grid_candidates(*args,report,guided=guided)
        self.assertGreater(len(allowed),0)
        ref = reference({key:self.roads[key] for key in allowed})
        nodes = [tuple(p) for p in self.graph.header["nodes"]]
        connected = 0
        for a,b in itertools.product(range(len(nodes)),repeat=2):
            expected,_ = dijkstra(ref,nodes[a],nodes[b])
            compact = streets.Search(self.graph,a,b,"survey",allowed=allowed)
            full = streets.Search(self.graph,a,b,"survey",allowed=allowed)
            while not compact.advance(1):
                pass
            self.assertTrue(full.advance(10000))
            self.assertEqual(compact.result,full.result)
            self.assertEqual(compact.result and compact.result["distance_um"],expected)
            if compact.result:
                connected += 1
                self.assertTrue(all(k in allowed for k,_ in compact.result["links"]))
        print("filtered pairs",len(nodes)**2,"reachable including self",connected)
        with self.assertRaisesRegex(ValueError,"revision"):
            grid_candidates(*args,dict(report,replay=dict(report["replay"],visit="stale")),guided=guided)
        row = report["replay"]["grid"][0]
        row["pass"] = not row["pass"]
        with self.assertRaisesRegex(ValueError,"measurements"):
            grid_candidates(*args,report,guided=guided)

    @unittest.skipUnless(all(os.getenv(k) for k in ("OSAGE_TERMINAL_VISIT","OSAGE_GRID_TRACE",
                                                    "OSAGE_GRID_INVENTORY","OSAGE_KERB_ROUTE")),
                         "requires terminal island and kerb search receipts")
    def test_kerb_pairs(self):
        import hashlib
        import city_walk as walk
        manifest = Path(os.environ["OSAGE_TERMINAL_VISIT"])
        binary = Path(os.environ["OSAGE_GRID_TRACE"])
        raw = Path(os.environ["OSAGE_GRID_INVENTORY"]).read_bytes()
        base = walk.grid_candidates(self.graph,manifest,binary,json.loads(raw),guided=True)
        extra = walk.kerb_replay(self.graph,manifest,grid_trace=binary,guided=True)
        with self.assertRaisesRegex(ValueError,"separate"):
            walk.nearest(self.graph,extra,{})
        with self.assertRaises(ValueError):
            walk.grid_candidates(self.graph,manifest,binary,extra,guided=True)
        stepped = walk.verified_kerbs(extra)
        self.assertEqual(stepped,{"TRONROUT0000000000193212"})
        self.assertTrue(base.isdisjoint(stepped))
        self.assertEqual(set(extra["continuous"]),base)
        allowed = base | stepped
        ref = reference({key:self.roads[key] for key in allowed})
        nodes = [tuple(p) for p in self.graph.header["nodes"]]
        shorter = reachable = 0
        for a,b in itertools.product(range(len(nodes)),repeat=2):
            expected,_ = dijkstra(ref,nodes[a],nodes[b])
            jobs = [streets.Search(self.graph,a,b,"survey",allowed=keys) for keys in (base,allowed)]
            for job in jobs:
                while not job.advance(16):
                    pass
            old,new = [job.result and job.result["distance_um"] for job in jobs]
            self.assertEqual(new,expected)
            self.assertEqual(old is None,new is None)
            if old is not None:
                reachable += 1
                self.assertIn(old-new,(0,14_041_604))
                shorter += new<old
        self.assertEqual((reachable,shorter),(716,190))
        receipt = json.loads(Path(os.environ["OSAGE_KERB_ROUTE"]).read_bytes())
        self.assertEqual(receipt["inventory_sha256"],hashlib.sha256(raw).hexdigest())
        self.assertEqual(receipt["kerb_inventory"],extra)
        chain = receipt["chain"]
        route = walk.survey_chain(self.graph,[chain["start"],chain["end"]],allowed)
        self.assertEqual(chain,json.loads(json.dumps(route)))
        used = any(k in stepped for k,d in chain["links"])
        self.assertEqual(receipt["uses_kerbs"],used)
        self.assertEqual(receipt["missing_pedestrian"],walk.pedestrian_gaps(self.graph,chain))
        if used:
            self.assertEqual(receipt["axes"]["chain"]["gap_m"],walk.EPS)
        replay = receipt["replay"] if used else receipt
        walk.check_guidance(replay,["chain"],True)
        self.assertTrue(walk.grid_schedules(replay["grid"],"chain"))
        self.assertTrue(walk.fragment_passes(replay["results"]["chain"]))
        self.assertTrue(all(s["holds"] for s in receipt["endpoints"]))
        self.assertTrue(receipt["full_grid_passed"])

    def test_kerb_selection(self):
        import city_walk as walk
        axis = dict(strict=True,gap_m=walk.EPS,passed=True,steps_m=[1.0])
        inventory = dict(format="osage.paris.grid-kerbs/1",replay=dict(stepped=True),axes={"a":axis})
        self.assertEqual(walk.verified_kerbs(inventory),{"a"})
        for change in (dict(strict=False),dict(gap_m=walk.SENSITIVITY),dict(passed=False),dict(steps_m=[])):
            self.assertFalse(walk.verified_kerbs(dict(inventory,axes={"a":axis | change})))
        for change in (dict(format="osage.paris.grid-streets/1"),dict(replay={})):
            with self.assertRaises(ValueError):
                walk.verified_kerbs(inventory | change)

    def test_directed_evidence(self):
        a,b,*_ = self.graph.header["edges"][streets.DECK]
        self.assertIsNone(solve(self.graph,a,b,"light_vehicle"))
        self.assertIsNone(solve(self.graph,b,a,"pedestrian"))
        result = solve(self.graph,b,a,"light_vehicle")
        self.assertEqual(list(result["links"]),[(streets.DECK,"reverse")])
        self.assertFalse(result["surface_verified"])
        self.assertEqual(self.graph.geometry(result), [list(streets.local(p)) for p in self.roads[streets.DECK][::-1]])
        with self.assertRaises(ValueError):
            solve(self.graph,b,a,"unknown")

    def test_cygnes_resume_and_page_isolation(self):
        keys = ["TRONROUT0000000000"+s for s in ("193966","193965","195660")]
        graph = self.graph
        edges = graph.header["edges"]
        a,b = edges[keys[0]][0],edges[keys[-1]][1]
        job = streets.Search(graph,a,b,"survey")
        with self.assertRaises(ValueError):
            job.advance(0)
        while not job.done:
            old = job.units
            job.advance(1)
            self.assertLessEqual(job.units-old,1)
        self.assertEqual(job.result,solve(graph,a,b,budget=1000))
        self.assertEqual(list(job.result["links"]),[(k,"forward") for k in keys])
        self.assertAlmostEqual(job.result["distance_um"]/1e6,701.536023)
        pages = {edges[k][-1] for k in keys}
        self.assertEqual(len(pages),2)
        for i,p in enumerate(graph.header["pages"]):
            if i not in pages:
                (self.out/(p["sha256"]+".z")).unlink()
        points = graph.geometry(job.result)
        self.assertEqual(len(points),1+sum(len(self.roads[k])-1 for k in keys))
        key = graph.header["pages"][edges[keys[-1]][-1]]["sha256"]
        (self.out/(key+".z")).write_bytes(b"bad")
        self.assertEqual(job.result,solve(graph,a,b))
        with self.assertRaisesRegex(ValueError,"digest"):
            graph.geometry(job.result)

    def test_crossing_and_parallel_features(self):
        a,b = (2.2,48.8),(2.3,48.8)
        c,d = (2.25,48.79),(2.25,48.81)
        mid = (2.25,48.8)
        roads = {"bridge":[a,mid,b],"lower":[c,mid,d],"other":[a,(2.25,48.77),b],
                 "near":[(2.30000000001,48.8),(2.4,48.8)]}
        def publish(data):
            return streets.publish(data,{},{"fixture":True},self.out)
        path = publish(roads)
        self.assertEqual(publish(dict(reversed(list(roads.items())))),path)
        graph = streets.Streets(path)
        edges = graph.header["edges"]
        start,end = edges["bridge"][:2]
        self.assertIsNone(solve(graph,start,edges["lower"][0]))
        self.assertIsNone(solve(graph,start,edges["near"][1]))
        self.assertEqual(list(solve(graph,start,end)["links"]),[("bridge","forward")])
        self.assertIsNone(solve(graph,start,end,"light_vehicle"))


if __name__ == "__main__":
    unittest.main()
