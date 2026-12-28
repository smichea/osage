# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import itertools
from pathlib import Path
import tempfile
import unittest

from city_itinerary import itinerary
import city_streets as streets


def exhaustive(graph, groups, mode):
    """Solve every consecutive pair once and enumerate every stop assignment."""
    costs, settled = {}, 0
    for left, right in itertools.pairwise(groups):
        for a, b in itertools.product(left, right):
            if (a, b) in costs:
                continue
            job = streets.Search(graph, a, b, mode)
            while not job.advance(16):
                pass
            settled += job.settled
            costs[a, b] = job.result["distance_um"] if job.result else float("inf")
    optimum = min((sum(costs[pair] for pair in itertools.pairwise(route))
                   for route in itertools.product(*groups)), default=float("inf"))
    return None if optimum == float("inf") else optimum, settled


class ItineraryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name)
        self.graph = streets.Streets(streets.publish(*streets.archive(), self.out))

    def test_branching(self):
        groups = [[4, 8, 7], [15, 19, 28], [30, 42, 43], [44, 45, 46], [47, 58, 61]]
        result = itinerary(self.graph, groups, "survey")
        cost, count = exhaustive(self.graph, groups, "survey")
        self.assertIsNotNone(cost)
        self.assertEqual(result["chain"]["distance_um"], cost)
        self.assertLess(result["settled"], count)
        self.assertFalse(result["chain"]["surface_verified"])
        nodes = [result["chain"]["start"]]
        for key, direction in result["chain"]["links"]:
            nodes.append(self.graph.header["edges"][key][int(direction == "forward")])
        self.assertEqual(len(result["stops"]), len(groups))
        for (node, index), group in zip(result["stops"], groups):
            self.assertEqual(nodes[index], node)
            self.assertIn(node, group)
        offsets = [i for _, i in result["stops"]]
        self.assertEqual(offsets, sorted(offsets))

    def test_disconnected_neighbours(self):
        groups = [[4], [8, 5], [25]]
        for pair in itertools.pairwise(groups):
            self.assertIsNotNone(itinerary(self.graph, pair, "survey")["chain"])
        result = itinerary(self.graph, groups, "survey")
        self.assertIsNone(result["chain"])
        self.assertEqual(result["reached"], 2)

    def test_directions_and_repeated_stops(self):
        a, b = self.graph.header["edges"][streets.DECK][:2]
        for mode in ("survey", "light_vehicle", "pedestrian"):
            for groups in ([[b], [b], [a]], [[a], [b]], [[a], [], [b]], [[a], [a]]):
                result = itinerary(self.graph, groups, mode)
                cost, _ = exhaustive(self.graph, groups, mode)
                self.assertEqual(result["chain"] and result["chain"]["distance_um"], cost)
        self.assertIsNone(itinerary(self.graph, [[b], [a]], "light_vehicle", allowed=set())["chain"])
        with self.assertRaises(ValueError):
            itinerary(self.graph, [[a], [-1]], "survey")

    def test_page_recheck(self):
        graph = self.graph
        page = graph.header["pages"][graph.header["edges"][streets.DECK][-1]]
        (self.out/(page["sha256"]+".z")).write_bytes(b"damaged")
        a, b = graph.header["edges"][streets.DECK][:2]
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            itinerary(graph, [[b], [a]], "light_vehicle")

    def test_candidate_permutations(self):
        import random
        rng = random.Random(836)
        for _ in range(64):
            groups = [rng.sample(range(len(self.graph.points)), 3) for _ in range(4)]
            reference, _ = exhaustive(self.graph, groups, "survey")
            result = itinerary(self.graph, groups, "survey")
            self.assertEqual(reference, result["chain"] and result["chain"]["distance_um"])
            self.assertEqual(result, itinerary(self.graph, [group[::-1] for group in groups], "survey"))

    def test_area_plan_is_filtered_and_bound(self):
        from city_itinerary import area_chain
        graph = self.graph
        request = dict(directory=graph.digest, areas=[
            dict(xz=list(graph.points[n]), radius_m=.01) for n in (4, 8)])
        self.assertEqual(area_chain(graph, request, None)["stops"], [[4, 0], [8, 1]])
        with self.assertRaisesRegex(ValueError, "filtered itinerary"):
            area_chain(graph, request, set())
        with self.assertRaisesRegex(ValueError, "directory mismatch"):
            area_chain(graph, dict(request, directory="wrong"), None)
        for radius in (0, -1, True, float("nan"), float("inf")):
            request["areas"][0]["radius_m"] = radius
            with self.assertRaisesRegex(ValueError, "invalid itinerary area"):
                area_chain(graph, request, None)

    def test_observed_area_order(self):
        from city_itinerary import visits
        areas = [dict(xz=[n, 0], radius_m=.1) for n in (0, 1, 2)]
        samples = [[0, 0], [1, .1], [2, 0]]
        self.assertEqual(visits(areas, samples, False)["missed"], None)
        self.assertEqual(visits(areas, samples[::-1], True)["missed"], None)
        self.assertEqual(visits(areas, samples[::2], False)["missed"], 1)
        self.assertEqual(visits(areas, [samples[0], samples[2], samples[1]], False)["missed"], 2)
        overlapping = [areas[0], *areas]
        self.assertEqual([row["tick"] for row in visits(overlapping, samples, False)["hits"]], [0, 0, 1, 2])

    def test_retry_trace_selection(self):
        from city_walk import local_points
        def trial(x):
            return dict(ticks=1, stop=[x, 0, 0], trace=[[0, 0, 0], [x, 0, 0]])
        row = dict(trial(1), tracking=trial(2), precision=trial(3))
        self.assertEqual(local_points(row)[-1], [3, 0, 0])
        for attempt in (row, row["tracking"], row["precision"]):
            self.assertNotIn("trace", attempt)
        with self.assertRaisesRegex(ValueError, "incomplete local"):
            local_points(dict(trial(1), ticks=2))

    def test_long_transport(self):
        import json
        import os
        import subprocess
        from city_support import VisitSupport

        if not all(os.getenv(k) for k in ("OSAGE_AREA_REPLAY", "OSAGE_GRID_TRACE", "OSAGE_TERMINAL_VISIT")):
            self.skipTest("requires the Passy area replay and grid tracer")
        result = json.loads(Path(os.environ["OSAGE_AREA_REPLAY"]).read_bytes())
        manifest = Path(os.environ["OSAGE_TERMINAL_VISIT"]).resolve()
        support = VisitSupport(manifest)
        self.assertEqual(result["visit"], support.visit)
        self.assertTrue(result["full_grid_passed"] and result["itinerary"]["passed"])
        points = support.scene_line(self.graph.geometry(result["chain"]))
        self.assertEqual(list(points[0]), result["endpoints"][0]["xz"])
        fixture = self.out/"stress.json"
        fixture.write_text(json.dumps(dict(manifest=str(manifest), points=points,
                                           ground=result["endpoints"][0]["ground"])))
        probe = Path(__file__).parent/"visit/route/check-street-guidance.mjs"
        env = dict(os.environ, OSAGE_GRID_STRESS=str(fixture))
        env.pop("OSAGE_GRID_LAYOUT", None)
        subprocess.run(["node", "--test", probe], env=env, check=True)
        measurements = []
        for layout in ("arrays", "packed"):
            lines = subprocess.check_output(["node", probe], text=True,
                                            env=dict(env, OSAGE_GRID_LAYOUT=layout)).splitlines()
            row, = [json.loads(line) for line in lines if line.startswith('{"layout"')]
            self.assertEqual(row["layout"], layout)
            measurements.append(row)
        print(measurements)
        self.assertEqual(measurements[0]["digest"], measurements[1]["digest"])
