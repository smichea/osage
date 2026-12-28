# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import itertools
import math
import os
from pathlib import Path
import tempfile
import unittest

from city_streets import archive, publish, Search, Streets, DECK
from city_support import contact, longest_fragment, FloorIndex, Span, VisitSupport, inventory, trace, EPS, SEAM
from quay_acquisition import deck_spans


def floor(x0,x1,y0,y1,name="collider/road"):
    return dict(name=name,positions=[x0,y0,-1,x0,y0,1,x1,y1,1,x1,y1,-1],
                indices=[0,1,2,0,2,3])


def exhaustive_fragment(spans):
    """Try every starting face, relaxing every ordered transfer to a fixed point."""
    best = None
    for i,first in enumerate(spans):
        arrival = [math.inf]*len(spans)
        arrival[i] = first.start
        for _ in spans:
            changed = False
            for j,a in enumerate(spans):
                if arrival[j] == math.inf:
                    continue
                for k,b in enumerate(spans):
                    hit = contact(a,b)
                    if hit and arrival[j] <= hit[1]:
                        at = max(arrival[j],hit[0])
                        if at < arrival[k]:
                            arrival[k] = at
                            changed = True
            if not changed:
                break
        end = max(s.end for s,t in zip(spans,arrival) if t != math.inf)
        candidate = end-first.start,-first.start,end
        if end > first.start and (best is None or candidate > best):
            best = candidate
    return None if best is None else (-best[1],best[2])


class SupportTests(unittest.TestCase):
    def check_fragment(self, spans):
        reference = exhaustive_fragment(spans)
        result = longest_fragment(spans)["fragment"]
        if reference is None:
            self.assertIsNone(result)
            return
        self.assertEqual((result["start_m"],result["end_m"]),reference)
        witness = result["witness"]
        self.assertEqual((witness[0][2],witness[-1][3]),reference)
        for u,v in itertools.pairwise(witness):
            self.assertLessEqual(u[2],u[3])
            self.assertEqual(u[3],v[2])
            self.assertLessEqual(abs(u[5]-v[4]),SEAM+1e-8)

    def test_fragment_seeds(self):
        self.check_fragment([])
        self.check_fragment([Span(2,2,1,1,"point",0)])
        # The first seed enters b too late to take its earlier exit onto c.
        spans = [Span(0,6,0,0,"a",0),Span(2,8,-2,4,"b",0),Span(3,14,-1,-1,"c",0)]
        for order in itertools.permutations(spans):
            self.check_fragment(order)
            self.assertEqual(longest_fragment(order)["fragment"]["start_m"],2)
        tied = [Span(2,5,0,0,"a",0),Span(5,8,2,2,"b",0)]
        self.check_fragment(tied)
        self.assertEqual(longest_fragment(tied)["fragment"]["start_m"],2)


    def test_grade_change_at_shared_endpoint(self):
        index = FloorIndex([floor(-4,0,0,0),floor(0,4,3,3),floor(-4,4,1,1,"collider/rail")],30)
        line = [(-4,0),(0,0),(4,0)]
        for a,b in itertools.pairwise(line):
            self.assertTrue(index.audit([a,b])["continuous"])
        for order in (line,line[::-1]):
            result = index.audit(order)
            self.assertEqual(result["projected_m"],8)
            self.assertEqual(result["prefix_m"],4)
            self.assertFalse(result["continuous"])
            self.assertFalse(result["sensitivity_continuous"])
            self.assertEqual(result["gaps_m"],[])

    def test_transfer_interior_and_no_backtracking(self):
        a = Span(0,6,0,0,"a",0)
        b = Span(2,8,-2,4,"b",0)
        c = Span(3,10,2,2,"c",0)
        good = trace([a,b,c],10)
        self.assertTrue(good["continuous"])
        self.assertEqual([w[0] for w in good["witness"]], ["a","b","c"])
        self.assertAlmostEqual(good["witness"][0][3],4-SEAM)
        for u,v in itertools.pairwise(good["witness"]):
            self.assertEqual(u[3],v[2])
            self.assertLessEqual(abs(u[5]-v[4]),SEAM+1e-10)
        # Reaching b at 4 m cannot use an earlier exit from b at 3 m.
        self.assertFalse(trace([a,b,Span(2,10,-1,-1,"c",0)],10)["continuous"])

    def test_subsample_gaps_and_slopes(self):
        for size,strict,relaxed in ((0.,True,True),(5e-6,False,True),(.002,False,False)):
            index = FloorIndex([floor(80,81,1,1.5),floor(81+size,82,1.5,2)],35)
            report = index.audit([(80,0),(82,0)])
            self.assertEqual(report["continuous"],strict)
            self.assertEqual(report["sensitivity_continuous"],relaxed)
            self.assertAlmostEqual(report["projected_m"],2-size)
            if size:
                left,right = report["gaps_m"][0]
                self.assertAlmostEqual(right-left,size)
        self.assertFalse(trace([],0)["continuous"])

    @unittest.skipUnless(os.getenv("OSAGE_SKYLINE_VISIT"), "requires the pinned local contact mesh")
    def test_passy(self):
        support = VisitSupport(Path(os.environ["OSAGE_SKYLINE_VISIT"]))
        with tempfile.TemporaryDirectory() as tmp:
            graph = Streets(publish(*archive(),Path(tmp)))
            report = inventory(graph,support)
            totals = report["summary"]
            print(totals)
            self.assertEqual(len(report["axes"]),73)
            self.assertEqual((totals["continuous"],totals["sensitivity_continuous"]),(15,25))
            self.assertLess(totals["tested_faces"],totals["full_scan_faces"]*.1)
            triangles = [face[0] for face in support.index.faces]
            roads,_,_ = archive()
            for key,points in roads.items():
                reference = [support.frame.geographic_to_scene(*p) for p in points]
                expected = math.fsum(hi-lo for a,b in itertools.pairwise(reference)
                                     for lo,hi in deck_spans(a,b,triangles))
                result = report["axes"][key]
                if not result["sensitivity_continuous"]:
                    page = graph.header["edges"][key][-1]
                    spans,_,_,_ = support.index.intersections(support.scene_line(graph.page(page)[key]))
                    self.check_fragment(spans)
                self.assertAlmostEqual(result["projected_m"],expected,delta=1e-5,msg=key)
                for u,v in itertools.pairwise(result["witness"]):
                    self.assertLessEqual(abs(u[3]-v[2]),EPS)
                    self.assertLessEqual(abs(u[5]-v[4]),SEAM+1e-8)
            deck = report["axes"][DECK]
            self.assertFalse(deck["continuous"])
            self.assertTrue(deck["sensitivity_continuous"])
            self.assertAlmostEqual(deck["prefix_m"],58.356635,places=5)
            edges = graph.header["edges"]
            a,b = edges["TRONROUT0000000000193966"][0],edges["TRONROUT0000000000195660"][1]
            job = Search(graph,a,b,"survey")
            while not job.advance(1):
                pass
            chain = support.audit(graph.geometry(job.result))
            self.assertEqual(len(chain["gaps_m"]),1)
            self.assertFalse(chain["continuous"])
            self.assertTrue(chain["sensitivity_continuous"])
            self.assertFalse(job.result["surface_verified"])


if __name__ == "__main__":
    unittest.main()
