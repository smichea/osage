#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Boundary controls for auditing a pair of Chromium FIFO-hint visits."""

import hashlib
import json
import math
from datetime import datetime
from itertools import combinations, product
from pathlib import Path
import runpy
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

AUDIT = runpy.run_path(str(Path(__file__).with_name("summarize-door-admission.py")))


class AdmissionMatrix(unittest.TestCase):
    def test_restart_travel_bound_discards_two_outliers_and_preserves_a_shared_clock(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["restart_travel_bound"]
        start = 1_800_000_000_000
        def at(i):
            return start + i*1000/60
        def run(times, targets, bounds=(0, 0)):
            return measure([at(i) for i in times], bounds, start,
                           [(at(i), [x, i, 0]) for i, x in targets])
        fixed = [(0, 0), (24, .5)]
        self.assertAlmostEqual(run([-1, 24, 50], fixed)["minimum_peak_m"], .3)
        self.assertAlmostEqual(run([-1, 23.2, 23.9, 50], fixed)["minimum_peak_m"], .15)
        result = run([-1, 50], fixed)
        self.assertIsNone(result["minimum_peak_m"])
        self.assertTrue(result["impossible"])
        self.assertEqual(run([-1, 50], [(0, 0), (46, 1)])["minimum_peak_m"], 0)
        self.assertEqual(run([-1, 50], [(0, 0), (10, .2)])["minimum_peak_m"], 0)
        # Three transitions each need the same offset. Two need early draws,
        # one needs a late draw. A single shared offset may spend two misses.
        targets = [(0, 0), (12, .5), (24, 1), (36, 1.5)]
        # The endpoints need 1.30 m across three transitions, more than
        # the 0.30 m lower bound from each adjacent pair taken alone.
        result = run([-2, 13, 25, 34, 50], targets, (-17, 17))
        self.assertAlmostEqual(result["minimum_peak_m"], 1.30/3)
        self.assertTrue(run([-2, 13, 25, 33, 50], targets, (-17, 17))["impossible"])
        # A tie may select the old or the new position.
        self.assertAlmostEqual(run([-2, 11, 50], fixed[:1]+[(12, .5)])["minimum_peak_m"], .3)
        self.assertTrue(run([-2, 14.1, 50], fixed[:1]+[(12, .5)])["impossible"])
        self.assertAlmostEqual(run([-2, 14, 50], fixed[:1]+[(12, .5)])["minimum_peak_m"], .3)
        with self.assertRaisesRegex(ValueError, "travel bound window"):
            run([-1, 24], fixed)

    def test_restart_travel_anchor_is_mandatory_and_changes_only_after_a_tie(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["restart_travel_bound"]
        feet = [[0, 0, 0], [.5, 0, 0], [.5, 0, 0]]
        def run(draw, bounds=(0, 0)):
            return measure([-50, draw, 900], bounds, 0, [(0, [.5, 0, 0])], feet)
        self.assertEqual(run(0)["minimum_peak_m"], 0)
        self.assertAlmostEqual(run(0)["anchored"]["minimum_peak_m"], .4)
        self.assertEqual(run(0, (-1, 0))["anchored"]["minimum_peak_m"], 0)
        self.assertAlmostEqual(run(30)["anchored"]["minimum_peak_m"], .4)
        self.assertTrue(run(35)["anchored"]["impossible"])
        feet.pop()
        with self.assertRaisesRegex(ValueError, "travel anchors"):
            run(0)

    def test_restart_caps_hold_frozen_draws_and_preserve_the_observed_anchor(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["restart_caps"]
        feet = [[0, 0, 0], [0, 0, 0], [.5, 0, 0], [.5, 0, 0]]
        def run(times, spread=0):
            return measure([-100, -20, 30, 900], times, feet, (0, 0), spread, 0, [(0, [.5, 0, 0])])
        result = run([-80, 5, 75, 920])
        self.assertTrue(result["comparable"])
        self.assertEqual(len(result["rows"]), 7)
        limit, = result["frozen_deadlines"]
        self.assertEqual(limit["changed"], 2)
        self.assertAlmostEqual(limit["deadline_ms"], 1000/30)
        self.assertAlmostEqual(limit["completion_margin_ms"][0], 1000/30-30)
        self.assertAlmostEqual(limit["display_margin_ms"][1], 1000/30-75)
        now, one, two, three, *_ = result["rows"]
        self.assertEqual(now["misses"], [2, 2])
        self.assertAlmostEqual(now["anchored"]["minimum_peak_m"], .4)
        self.assertEqual(one["frozen_misses"], [3, 3])
        self.assertTrue(one["anchored"]["impossible"])
        self.assertEqual(two["misses"], [4, 4])
        self.assertEqual(three["misses"], result["recorded"]["misses"])
        self.assertEqual(three["frozen_misses"], [5, 5])
        tied = run([-80, 5, 50, 920], 1)
        self.assertEqual(tied["recorded"]["misses"], [3, 4])
        self.assertEqual(tied["rows"][0], now)
        with self.assertRaisesRegex(ValueError, "causal"):
            run([-80, 5, 28, 920], 1)
        feet[1] = [.1, 0, 0]
        self.assertFalse(run([-80, 5, 75, 920])["comparable"])

    def test_restart_caps_correlate_completion_deadlines_with_trace_alignment(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["restart_caps"]
        home, away = [0, 0, 0], [.5, 0, 0]
        def run(spread):
            result = measure([-100, 34, 90, 900], [-80, 80, 99, 920],
                             [home, away, home, home], (-2, 2), spread, 0,
                             [(0, home), (50, away), (110, home)])
            return result["rows"][1]["misses"]
        # The 50 ms sample needs a page offset <= -2/3 ms. The 100 ms
        # sample needs a display offset >= 1 ms to keep showing the away foot.
        self.assertEqual(run(.1), [1, 2])
        self.assertEqual(run(2), [0, 2])

    def test_first_conflicts_match_exhaustive_miss_choices(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["first_conflicts"]
        draws = [37, 38, 39]
        feet = [[0, 0, 0]]*3
        slow, fast = (0, 0, 0, 1, 1, 2), (0, 0, 1, 1, 2, 2)
        windows = {(slow, slow), (fast, fast)}
        for path in product((0, .35), repeat=6):
            targets = [[x, 0, 0] for x in path]
            for fixed in (True, False):
                # Independent 1D check. Propagate reachable intervals between
                # retained samples for every possible pair of discarded samples.
                expected = 0
                for schedule in (slow, fast):
                    for excluded in combinations(range(6), 2):
                        low, high = (0, 0) if fixed else (-1, 1)
                        previous = 0
                        for j, x in enumerate(path):
                            radius = (schedule[j]-previous)*(4*1.4/60+.0001)
                            low, high = low-radius, high+radius
                            previous = schedule[j]
                            if j not in excluded:
                                low, high = max(low, x-.1), min(high, x+.1)
                                if low > high:
                                    break
                        else:
                            j = len(path)
                        expected = max(expected, j)
                result = measure(targets, windows, feet if fixed else None, draws)
                self.assertEqual(result["failure"], None if expected == len(path) else expected)

    def test_first_conflicts_distinguish_anchor_shift_from_spacing(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["first_conflicts"]
        windows = {((0,)*6, (0,)*6)}
        feet = [[0, 0, 0]]
        targets = [[.2, 0, 0]]*6
        result = measure(targets, windows, feet, [37])
        self.assertEqual(result["failure"], 2)
        self.assertAlmostEqual(result["shift_lower_m"], .10)
        self.assertEqual(result["proofs"][0]["edge"]["draws"], [37, 37])
        self.assertEqual(result["proofs"][0]["edge"]["samples"], [-1, 0])
        self.assertIsNone(measure(targets, windows, None, [37])["failure"])
        targets[3:] = [[.5, 0, 0]]*3
        self.assertIsNone(measure(targets, windows, feet, [37])["shift_lower_m"])
        self.assertEqual(measure(targets, windows, None, [37])["failure"], 5)

    def test_extension_preserves_previous_display_and_next_callback(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["extension_window"]
        events = [dict(name="Display::FrameDisplayed", ph="I", ts=t*1000) for t in (30, 40, 60)]
        trace = dict(walkFrames=[[0, 1, 5, 6, 7], [25, 30, 45, 46, 47]], timeline=dict(events=events))
        links = [dict(index=i, display_us=t*1000, pipeline=dict(submit_us=s*1000))
                 for i, (t, s) in enumerate([(30, 15), (60, 50)])]
        timing = dict(presented=links, spread_us=1000, offset_us=0)
        def run(deadline, at=10):
            return measure(trace, timing, dict(extension=1, deadline_ms=deadline), at, 0, [-2, 2])
        result = run(25)
        self.assertEqual(result["previous_display_margin_ms"], [-8, -2])
        self.assertEqual(result["cases"][0]["submit_margin_ms"], [4, 8])
        self.assertEqual(result["cases"][0]["replace_margin_ms"], [-5, -3])
        links[0]["pipeline"]["submit_us"] = 31000
        with self.assertRaisesRegex(ValueError, "noncausal extension"):
            run(25)
        links[0]["pipeline"]["submit_us"] = 15000
        self.assertEqual(result["cases"][0]["display_margin_ms"], [-8, -2])
        self.assertEqual([c["slack_ms"] for c in result["cases"]], [6, -5])
        self.assertEqual([c["possible"] for c in run(45)["cases"]], [1, 0])
        self.assertIsNone(run(25, 6))
        events.pop()
        with self.assertRaisesRegex(ValueError, "extension presentation"):
            run(25)

    def test_preview_extension_scores_the_third_sample_outside_the_reachable_radius(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["preview_extension"]
        trace = dict(walkFrames=[[10, 15, 20], [48, 49, 60]],
                     walkDisplays=[dict(phase="projected", index=i) for i in (4, 6)])
        def run(distance):
            return measure(trace, [(0, [0, 0, 0]), (10, [0, 0, distance])],
                           0, (-1, 2), [0, 0, 0], .10, 45, 40)
        self.assertIsNone(run(.20))
        result = run(.21)
        self.assertEqual((result["sample"], result["source"], result["extension"]), (3, "pose", 1))
        self.assertEqual(result["evidence_margin_ms"], [8, 11])
        self.assertEqual(result["callback_margin_ms"], [0, 3])
        self.assertEqual(result["completion_margin_ms"], [-12, -9])

    def test_preview_window_requires_time_and_a_separate_presentation(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["preview_window"]
        events = [dict(name="Display::FrameDisplayed", ph="I", ts=t*1000) for t in (15, 30, 40, 60)]
        trace = dict(timeline=dict(events=events), walkFrames=[[1, 2, 7, 8, 9], [32, 42, 54, 55, 55]],
                     walkDisplays=[{}, dict(phase="projected")],
                     openingPaths=[dict(index=1, handler="draw", start=33, end=39)])
        timing = dict(spread_us=100, offset_us=0,
                      presented=[dict(index=0, display_us=15000), dict(index=1, display_us=60000)])
        result = measure(trace, timing, 12)
        self.assertEqual((result["available_ms"], result["path_ms"], result["between"]), (20, 6, 2))
        self.assertEqual([r["slack_ms"] for r in result["costs"]], [5, -2])
        self.assertEqual([r["possible"] for r in result["costs"]], [2, 0])
        self.assertIsNone(measure(trace, timing, 8))
        del events[1:3]
        self.assertEqual(measure(trace, timing, 12)["costs"][0]["possible"], 0)
        events.pop()
        with self.assertRaisesRegex(ValueError, "unverified preview displays"):
            measure(trace, timing, 12)

    def test_inline_preview_shares_the_first_linked_step_allowance(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["shared_preview_floor"]
        feet = [[0, 0, 0]]*3
        targets = [[x, 0, 0] for x in (.14, .14, .20, .20, .29)]
        early = (0, 0, 1, 2, 2)
        late = (0, 0, 1, 1, 2)
        result = measure(targets, {(early, early), (late, late)}, feet, range(5), 1)
        self.assertAlmostEqual(result.pop("extra_travel_lower_m"), .29-.10-2*(4*1.4/60+.0001))
        self.assertEqual(result, dict(minimum_misses=3, unavoidable=[0, 2, 4]))

    def test_swap_schedule_requires_ordered_causal_feedback_and_fixed_initial_position(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["restart_swap"]
        feet = [[0, 0, 0], [0, 0, 0], [.5, 0, 0], [.5, 0, 0]]
        links = [dict(index=i, pipeline=dict(swap_us=t)) for i, t in enumerate((10000, 15000, 25000, 10000))]
        def run():
            return measure([-100, -20, 30, 900], [-80, 5, 75, 920], feet, links, (0, 0), 1,
                           0, [(0, [.5, 0, 0])])
        result = run()
        self.assertEqual(result["misses"], [3, 4])
        self.assertEqual(result["frozen_misses"], [3, 4])
        self.assertTrue(result["anchored"]["impossible"])
        links[2]["pipeline"]["swap_us"] = 44000
        self.assertEqual(run()["misses"], [2, 2])
        self.assertAlmostEqual(run()["anchored"]["minimum_peak_m"], .4)
        links[2]["pipeline"]["swap_us"] = 47000
        self.assertEqual(run()["reason"], "swap precedes completion")
        links[2]["pipeline"]["swap_us"] = 85000
        self.assertEqual(run()["reason"], "unordered swap starts")
        links[2]["pipeline"]["swap_us"] = 25000
        feet[1] = [.1, 0, 0]
        self.assertEqual(run()["reason"], "changed pre-restart position")
        del links[1]["pipeline"]
        self.assertEqual(run()["reason"], "missing swap timing")

    def test_first_motion_keeps_pre_restart_work_separate_from_projection(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["first_motion_stages"]
        trace = dict(walkFrames=[[0, 0, 20], [30, 30, 60], [70, 90, 120]],
                     walkDisplays=[{}, {}, dict(phase="projected")],
                     openingPaths=[dict(index=2, handler="draw", start=74, end=89)])
        costs = [None]+[dict(index=i, render_ms=19, before_ms=5, resize_ms=4, after_ms=2) for i in (1, 2)]
        intervals = [dict(index=i, next_callback_ms=10, work_ms=work, lag_ms=25, stages_ms=None)
                     for i, work in [(1, 30), (2, 50)]]
        deadline = dict(changed=1, deadline_ms=50, display_margin_ms=[12, 18])
        caps = dict(comparable=True, frozen_deadlines=[deadline])
        def run():
            return measure(trace, caps, [0, 1, 2], intervals, costs, [-2, 2], 1, 50, 64)
        first, projected = run()
        self.assertEqual(first["callback_ms"], [-22, -18])
        self.assertEqual(first["observed_to_callback_ms"], -34)
        self.assertEqual(first["displayed_ms"], [32, 38])
        self.assertEqual(first["other_draw_ms"], 11)
        self.assertTrue(first["changed"])
        self.assertFalse(first["projected"])
        self.assertEqual(projected["path_ms"], 15)
        self.assertFalse(projected["changed"])
        self.assertTrue(projected["projected"])
        self.assertIsNone(first["request_to_fire_ms"])
        self.assertNotIn("swap_limit", first)
        intervals[0].update(stages_ms=dict(draw=5, swap=20), gap_ms=16)
        self.assertEqual(run()[0]["swap_limit"], dict(advance_ms=16, order_limited=True,
                                                     earliest_ms=[16, 22], margin_ms=[28, 34]))
        intervals[0]["gap_ms"] = 30
        self.assertEqual(run()[0]["swap_limit"]["margin_ms"], [32, 38])
        deadline["display_margin_ms"][0] += 1
        with self.assertRaisesRegex(ValueError, "movement deadline"):
            run()
        caps["comparable"] = False
        self.assertIsNone(run())

    def test_restart_at_completion_keeps_linked_feet_and_host_clock_bounds(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["restart_at_completion"]
        frames = [[0, 0, t] for t in (1, 25, 50, 900)]
        samples = [dict(foot=[x, 0, 0]) for x in (0, 3, 1, 1)]
        def run(ids):
            return measure(frames, samples, ids, [-1, 1], 50, [(0, [1, 0, 0])], [1, 0])
        result = run([0, 2, 3])
        self.assertEqual(result["samples"], 48)
        self.assertEqual(result["directional_misses"], dict(ahead=[0, 0], behind=[0, 1]))
        self.assertEqual(result["misses"], [0, 1])
        self.assertEqual(result["p95_m"], [0, 0])
        with self.assertRaisesRegex(ValueError, "completion window"):
            run([0, 2])

    def test_first_draw_budget_checks_both_clock_bounds_and_unreachable_targets(self):
        budget = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["first_draw_budget"]
        times = [-50, 100, 150, 900]
        feet = [[x, 0, 0] for x in (0, .09, .18, .18)]
        for observed in [20, 34, 40]:
            result = budget(times, feet, [-1, 1], 0, [(0, feet[-1])], 1, observed)
            self.assertEqual(result["optimistic_ms"], 34-observed if observed <= 34 else None)
            self.assertEqual(result["guaranteed_ms"], 12 if observed == 20 else None)
        self.assertEqual(times, [-50, 100, 150, 900])
        with self.assertRaisesRegex(ValueError, "invalid first completion"):
            budget(times, feet, [0, 0], 0, [(0, feet[-1])], 1, 101)

    def test_earlier_projection_preserves_the_second_draw_and_join(self):
        project = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["projection_start"]
        times = [-50, 100, 150, 500, 900]
        feet = [[x, 0, 0] for x in (0, .09, .18, .18, .18)]
        def replay(observed=20, path=20):
            return project(times, feet, [0, 0], 0, [(0, feet[-1])], [1, 0], 1, 3, observed, 60, path)
        report = replay()
        self.assertEqual(report["fixed_samples"], 38)
        self.assertEqual(report["fixed_misses"], [0, 0])
        rows = report["rows"]
        self.assertEqual([r["advance_ms"] for r in rows.values()], [0, 40, 60, 80])
        self.assertEqual([r["error"]["misses"] for r in rows.values()], [[6, 7], [4, 4], [3, 3], [2, 2]])
        self.assertEqual(rows["free_draw"]["transitions"]["recovered"], 4)
        self.assertEqual(rows["free_draw"]["error"]["join_phases"]["after"]["samples"], 17)
        self.assertEqual(times, [-50, 100, 150, 500, 900])
        feet[2][0] = .07
        windows = replay()["fixed_windows"]
        self.assertEqual(windows[0], dict(sample=10, linked=[2, 2], definite=True))
        self.assertEqual(windows[-1], dict(sample=30, linked=[2, 3], definite=False))
        for observed, path in [(-50, 20), (61, 20), (20, 41)]:
            with self.assertRaisesRegex(ValueError, "projection window"):
                replay(observed, path)
        feet[1][0] = .10
        with self.assertRaisesRegex(ValueError, "four steps"):
            replay()

    def test_restart_transitions_keep_regressions_and_clock_ties(self):
        code = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))
        compare = code["restart_transitions"]
        hit, miss, tie = (0, .10), (.101, .12), (.10, .11)
        displayed = [hit, miss, hit, miss, tie, miss] * 8
        earlier = [hit, miss, miss, hit, miss, tie] * 8
        self.assertEqual(compare(displayed, earlier),
                         dict(both_hit=8, both_miss=8, recovered=8, regressed=8, uncertain=16))
        with self.assertRaisesRegex(ValueError, "incomplete paired"):
            compare(displayed, earlier[:-1])
        with self.assertRaisesRegex(ValueError, "invalid restart error"):
            compare(displayed, [(.12, .09)] + earlier[1:])

    def test_restart_samples_preserve_clock_uncertainty_at_completion(self):
        code = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))
        displayed, completed = [], []
        feet = [[0, 0, 0], [1, 0, 0], [1, 0, 0]]
        regional = [(0, feet[1])]
        code["score"]([0, 75, 920], feet, [-1, 1], 50, 850, regional, sample_errors=displayed)
        code["restart_at_completion"]([[0, 0, t] for t in (0, 50, 900)],
                                      [dict(foot=p) for p in feet], [0, 1, 2], [-1, 1],
                                      50, regional, [1, 0], sample_errors=completed)
        self.assertEqual(code["restart_transitions"](displayed, completed),
                         dict(both_hit=46, both_miss=0, recovered=1, regressed=0, uncertain=1))

    def test_visible_restart_keeps_boundary_frames_and_correlated_clock_ties(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["visible_intervals"]
        times = [-20, 0, 134, 500, 800, 815]
        rows = measure(times, list(range(10, 16)), [-1, 1], 0)
        self.assertEqual([(r["first"], r["last"]) for r in rows], [(10, 13), (11, 13), (11, 14)])
        self.assertEqual([r["over_33_3"] for r in rows], [3, 3, 3])
        self.assertEqual(measure([-5, 129, 810], [2, 3, 4], [0, 0], 0)[0]["intervals"], 2)
        with self.assertRaisesRegex(ValueError, "incomplete restart"):
            measure(times, [1, 2, 3, 5, 6, 7], [0, 0], 0)
        with self.assertRaisesRegex(ValueError, "incomplete restart"):
            measure(times, list(range(6)), [-16, 1], 0)

    def test_preview_callbacks_use_page_clock_but_images_use_display_clock(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["preview_restart"]
        held = [dict(open=True, at=t, index=1) for t in (98, 100, 103)]
        trace = dict(heldFrames=[dict(open=False), *held], walkDisplays=[dict(foot=[0, 0, 0])])
        timing = dict(spread_us=1000, offset_us=1000, presented=[dict(index=0, display_us=99000),
                      dict(index=1, display_us=149000)])
        def run():
            return measure(trace, timing, [-1, 1], 100, 110, [(98, [0, 0, 0]), (130, [.2, 0, 0])], 900)
        row = run()
        self.assertEqual(row["after_restart"], [1, 2])
        self.assertEqual(row["last_hold_to_evidence_ms"], 7)
        self.assertEqual(row["evidence_from_restart_ms"], [9, 11])
        self.assertEqual(len(row["images"]), 1)
        self.assertEqual(row["images"][0]["samples"], [2, 4])
        self.assertEqual(row["images"][0]["misses"], [1, 2])
        self.assertEqual(row["images"][0]["first_outside_ms"], 30)
        self.assertEqual(row["images"][0]["evidence_budget_ms"], [19, 21])
        self.assertEqual(row["images"][0]["replacement_late_ms"], [18, 22])
        trace["walkDisplays"][0]["foot"] = [.1, 0, 0]
        self.assertIsNone(run()["images"][0]["evidence_budget_ms"])
        held[-1]["at"] = 111
        with self.assertRaisesRegex(ValueError, "unordered preview callbacks"):
            run()
        held[-1]["at"] = 103
        del timing["presented"][1]["display_us"]
        with self.assertRaisesRegex(ValueError, "missing linked preview"):
            run()
        trace["heldFrames"] = []
        self.assertEqual(run()["images"], [])

    def test_preview_budget_can_expire_before_receipt_with_two_refreshes(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["preview_restart"]
        trace = dict(heldFrames=[dict(open=True, at=10, index=1), dict(open=True, at=60, index=2)],
                     walkDisplays=[dict(foot=[0, 0, 0]), dict(foot=[0, 0, 0])])
        timing = dict(spread_us=0, offset_us=0, presented=[dict(index=i, display_us=t)
                      for i, t in enumerate((30000, 80000, 125000))])
        steps = [(0, [0, 0, 0]), (71, [.11, 0, 0])]
        def run():
            return measure(trace, timing, [0, 1], 40, 100, steps, 900)
        result = run()
        self.assertEqual(result["after_restart"], [1, 1])
        self.assertEqual([x["index"] for x in result["images"]], [0, 1])
        self.assertEqual(result["images"][0]["first_outside_ms"], 31)
        self.assertEqual(result["images"][1]["evidence_budget_ms"], [-30, -29])
        self.assertEqual(result["images"][1]["replacement_late_ms"], [54, 55])
        steps.append((60, [.09, 0, 0]))
        with self.assertRaisesRegex(ValueError, "restart grid"):
            run()

    def test_frozen_intervals_require_one_control_and_fixed_reuse(self):
        compare = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["compare_reuse"]
        with TemporaryDirectory() as tmp:
            folders = [Path(tmp)/str(i) for i in range(2)]
            reports = {}
            for i, folder in enumerate(folders):
                folder.mkdir()
                (folder/"network.json").write_text(json.dumps(dict(start_ns=10*i, probe_end_ns=10*i+5,
                    served_assets={"/route/walk-restart-view.js": "reserve"}, probe_sha256="probe")))
                reports[folder] = dict(live_approach=True, live_restart=True, corrected={}, pre_cut={},
                    backlog=dict(evidence={}, held=5, preview_held=2, frozen_ms=(33, 120)[i]),
                    deadlines=dict(panel={}), buffers=dict(full=[427, 252], quality="motion", preview_restart={},
                        restart_800ms=dict(over_33_3_ms=[], visible_over_33_3_ms=[])))
            replay = dict(enabled=True, rows=[dict(revision="3", eligible=12, steps=13, hits=12, elapsed_ms=1)])
            with patch.dict(compare.__globals__, camera_inputs=lambda f: ({}, {}), visit=lambda f, **kw: reports[f],
                            replay_camera=lambda f, *args: replay):
                self.assertEqual([v["frozen_ms"] for v in compare(folders, (), frozen=True)["visits"]], [33, 120])
                with self.assertRaisesRegex(ValueError, "changed frozen"):
                    compare(folders, ())
                reports[folders[1]]["backlog"]["frozen_ms"] = 60
                with self.assertRaisesRegex(ValueError, "120 ms control"):
                    compare(folders, (), frozen=True)
                reports[folders[0]]["backlog"]["held"] = 2
                with self.assertRaisesRegex(ValueError, "inactive frozen"):
                    compare(folders, (), frozen=True)

    def test_closed_reuse_pair_matches_the_experiment_and_requires_linked_requests(self):
        compare = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["compare_reuse"]
        with TemporaryDirectory() as tmp:
            folders = [Path(tmp)/str(i) for i in range(2)]
            replays = {}
            for i, folder in enumerate(folders):
                folder.mkdir()
                (folder/"network.json").write_text(json.dumps(dict(start_ns=10*i, probe_end_ns=10*i+5,
                    served_assets={"/route/walk-restart-view.js": "reserve"}, probe_sha256="probe")))
                replays[folder] = dict(enabled=bool(i), rows=[dict(revision="3", eligible=12,
                                        steps=13, hits=12*i, elapsed_ms=8-i)])
            dispatch = dict(request_to_fire_ms=45)
            report = dict(live_approach=True, live_restart=True, corrected={}, pre_cut={},
                          backlog=dict(evidence={}), deadlines=dict(panel={}),
                          buffers=dict(full=[427, 252], quality="motion", preview_restart={},
                                       restart_800ms=dict(over_33_3_ms=[], visible_over_33_3_ms=[dict(dispatch=dispatch)])))
            with patch.dict(compare.__globals__, camera_inputs=lambda f: ({}, {}), visit=lambda f, **kw: report,
                            replay_camera=lambda f, *args: replays[f]):
                self.assertEqual([r["reused"] for r in compare(folders, ())["visits"]], [0, 12])
                extra = [Path(tmp)/str(i) for i in (2, 3)]
                for i, folder in enumerate(extra, 2):
                    folder.mkdir()
                    net = json.loads((folders[0]/"network.json").read_text())
                    net.update(start_ns=10*i, probe_end_ns=10*i+5)
                    (folder/"network.json").write_text(json.dumps(net))
                    replays[folder] = replays[folders[3-i]]
                self.assertEqual(len(compare(folders+extra, ())["visits"]), 4)
                replays[extra[1]] = replays[folders[1]]
                with self.assertRaisesRegex(ValueError, "reverse the closed"):
                    compare(folders+extra, ())
                with self.assertRaisesRegex(ValueError, "overlapping"):
                    compare(folders[::-1], ())
                replays[folders[1]]["rows"][0]["hits"] = 0
                with self.assertRaisesRegex(ValueError, "unverified closed sweep"):
                    compare(folders, ())
                replays[folders[1]]["enabled"] = False
                with self.assertRaisesRegex(ValueError, "repeated closed"):
                    compare(folders, ())
                dispatch["request_to_fire_ms"] = None
                with self.assertRaisesRegex(ValueError, "unlinked restart"):
                    compare(folders, ())

    def test_draw_thread_bounds_use_only_certain_callback_overlap(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["draw_thread_bounds"]
        timing = dict(offset_us=100000, spread_us=1000)
        callback = dict(ts=5000, dur=20000, tdur=6000)
        self.assertEqual(measure([105, 105, 125], callback, timing),
                         dict(elapsed_ms=20, overlap_ms=19, lower_ms=13, upper_ms=15))
        self.assertEqual(measure([105, 110, 115], callback, timing),
                         dict(elapsed_ms=5, overlap_ms=5, lower_ms=0, upper_ms=5))
        self.assertEqual(measure([105, 120, 132], callback, timing),
                         dict(elapsed_ms=12, overlap_ms=4, lower_ms=0, upper_ms=12))
        timing["spread_us"] = 0
        self.assertEqual(measure([105, 105, 125], callback, timing),
                         dict(elapsed_ms=20, overlap_ms=20, lower_ms=14, upper_ms=14))
        with self.assertRaisesRegex(ValueError, "invalid draw clock"):
            measure([105, 123, 122], callback, timing)

    def test_pending_path_window_starts_after_request_admission_and_previous_draw(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["pending_path_window"]
        event = dict(status="requested", ordinal=7, index=2, at=10)
        span = dict(index=3, start=25, end=28, to=10, **{"from": 7})
        def replay(events, ready=14000, previous=9000):
            return measure(events, span, previous, 24000, ready, [(16000, 19000)], [(20000, 21000)], 0)
        self.assertIsNone(replay([]))
        self.assertIsNone(replay([event, dict(status="short", at=24)]))
        self.assertNotIn("slots", replay([event], None))
        row = replay([event])
        self.assertEqual((row["extension_ms"], row["callback_ms"], row["available_ms"]), (15, 14, 10))
        self.assertEqual(row["slots"]["conservative"]["start_ranges_ms"], [[7, 7]])
        self.assertEqual(replay([event], 8000)["available_ms"], 14)
        self.assertEqual(replay([event], 8000, 22000)["available_ms"], 2)
        self.assertFalse(replay([event], 8000, 22000)["slots"]["aligned"]["fits"])

    def test_ordered_path_display_preserves_old_queue_and_shorter_display_gaps(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["ordered_path_display"]
        shown = [-50, 25, 45, 50, 95]
        self.assertEqual(measure([-60, -10, 5, 15, 65], shown, [-1, 1], 1, 0, 10),
                         [-50, 25, 35, 40, 66])
        queued = measure([-60, -10, 5, 15, 65], shown, [-1, 1], 1, 0, 10, queued=True)
        self.assertEqual(queued[0], -50)
        self.assertGreater(queued[1], 2)
        self.assertAlmostEqual(queued[2]-queued[1], 10)
        self.assertAlmostEqual(queued[3]-queued[2], 5)
        self.assertEqual(queued[-1], 66)
        stages = measure([-60, -10, 5, 15, 65], shown, [-1, 1], 1, 0, 10, queued=True,
                         floors=[-55, 17, 26, 29, 82])
        self.assertEqual(stages, [-50, 17, 27, 32, 82])
        with self.assertRaisesRegex(ValueError, "presentation floor"):
            measure([-60, -10, 5, 15, 65], shown, [-1, 1], 1, 0, 10, floors=[-51])
        with self.assertRaisesRegex(ValueError, "before completion"):
            measure([-60, -10, 5, 15, 97], shown, [-1, 1], 1, 0, 10)

    def test_first_notice_window_respects_partial_path_and_page_tasks(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["first_notice_window"]
        panel = dict(actor="1", session="2", ownerEpoch="3", revision="3", open=True, available=True, atUnixMs=90)
        notice = dict(actor="1", session="2", epoch="3", revision="3", applied="10", restart="11",
                      tail="24", admittedUs="50000", at=100)
        initial = dict(handler="notice", to=4, end=102)
        ack = dict(handler="ack", to=5, end=107)
        draw = dict(handler="draw", index=1, to=10, start=120, end=124, **{"from": 5})
        trace = dict(openingPaths=[initial, ack, draw], walkFrames=[[0, 0, 0, 0, 98], [120]],
                     walkDisplays=[{}, dict(receipt=100, index=10)], privateOpenings=[notice])
        tasks = [(111100, 117000)]
        def run():
            return measure(trace, dict(base="10", head="26"), panel, tasks, [(118000, 120000)], 100)
        row = run()
        self.assertEqual((row["receipt_index"], row["receipt_steps"], row["lead_ms"], row["window_ms"]),
                         (9, 4, 20, 13))
        self.assertTrue(row["slots"]["conservative"]["fits"])
        tasks[0] = (111099, 117000)
        self.assertFalse(run()["slots"]["conservative"]["fits"])
        notice["tail"] = "19"
        self.assertIsNone(run()["slots"])
        notice["tail"] = "27"
        with self.assertRaisesRegex(ValueError, "first extension notice"):
            run()
        notice["tail"] = "24"
        notice["session"] = "4"
        with self.assertRaisesRegex(ValueError, "first extension notice"):
            run()
        trace["walkDisplays"][1].pop("receipt")
        self.assertFalse(run()["consumed"])

    def test_path_slots_keep_one_clock_offset_and_do_not_spend_fragmented_time_twice(self):
        slots = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["path_task_slots"]
        tasks = [(0, 1000), (500, 700), (4000, 5000), (8000, 10000)]
        result = slots(0, 10000, tasks, [], 100, 5000)
        self.assertEqual(result["aligned"]["total_ms"], 6)
        self.assertEqual(result["best_contiguous"]["longest_ms"], 3)
        self.assertFalse(result["best_contiguous"]["fits"])
        self.assertEqual(result["conservative"]["two_largest_ms"], 5.6)
        self.assertEqual(result["conservative"]["first_chunk_ranges_ms"], [[2.2, 2.8]])
        clipped = slots(2000, 8900, tasks, [(5500, 7200)], 100, 2100)
        self.assertFalse(clipped["aligned"]["fits"])
        self.assertTrue(clipped["best_contiguous"]["fits"])
        self.assertEqual(clipped["conservative"]["first_chunk_ranges_ms"], [[1.7, 1.9], [1.4, 1.9]])
        self.assertEqual(slots(0, 0, [], [], 0, 1)["aligned"]["fragments"], 0)
        with self.assertRaisesRegex(ValueError, "negative path task"):
            slots(0, 1000, [(1, 0)], [], 0, 500)

    def test_callback_window_keeps_complete_input_order_and_contiguous_slots(self):
        module = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))
        tasks = [dict(ts=5000, dur=2000), dict(ts=6000, dur=200),
                 dict(ts=9000, dur=2000), dict(ts=14000, dur=8000)]
        events = {1: dict(doneUnixMs=100), 2: dict(atUnixMs=101, doneUnixMs=102),
                  3: dict(atUnixMs=102, doneUnixMs=103, accepted=True),
                  4: dict(atUnixMs=104, doneUnixMs=105, accepted=False)}
        timing = dict(offset_us=100000, spread_us=100)
        def run():
            return module["callback_input_window"](events, 1, 4, 121, timing, tasks, 4000, 20000, 3100)
        row = run()
        self.assertEqual(row["inputs"], dict(step=1, accepted=1, ignored=1))
        self.assertEqual(row["lead_ms"], [14.9, 15.1])
        self.assertEqual((row["after_prefix_ms"], row["uncovered_ms"], row["longest_ms"]), (14.9, 5, 3))
        self.assertFalse(row["fits"])
        events[4]["doneUnixMs"] = 120
        self.assertEqual(run()["uncovered_ms"], 0)
        events[4]["doneUnixMs"] = 122
        with self.assertRaisesRegex(ValueError, "completed after draw"):
            run()
        del events[3]
        with self.assertRaisesRegex(ValueError, "incomplete callback input order"):
            run()

    def test_post_input_path_replay_needs_one_slot_and_no_held_callbacks(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["successor_path_advances"]
        dispatch = dict(holds=0, input_window=dict(longest_ms=3, uncovered_ms=8))
        rows = [dict(index=i, path_ms=cost, dispatch=dispatch) for i, cost in enumerate((0, 3, 3.001))]
        self.assertEqual(measure(rows), {1: 3000})
        dispatch["holds"] = 1
        self.assertIsNone(measure(rows))
        rows[0]["dispatch"] = None
        self.assertIsNone(measure(rows))

    def test_successor_windows_require_the_whole_chain_and_count_draws_once(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["successor_windows"]
        dispatch = dict(holds=0, request_to_fire_ms=11, between_callbacks_ms=10, task_union_ms=3,
                        input_window=dict(after_prefix_ms=6, uncovered_ms=5, fits=True))
        row = dict(index=2, deadlines=[3, 4], dispatch=dispatch)
        report = measure([row])
        self.assertEqual(report["fits"], [2])
        self.assertEqual(report["totals_ms"]["gap_ms"], 10)
        with self.assertRaisesRegex(ValueError, "duplicate successor"):
            measure([row, row])
        self.assertIn("excluded", measure([row, dict(index=3, dispatch=None)]))

    def test_restart_dispatch_requires_the_requested_callback_and_nonoverlapping_replays(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["restart_dispatch"]
        def event(name, ts, **data):
            return dict(pid=4, tid=2, name=name, ts=ts, ph="X" if "dur" in data else "I", **data)
        events = [event("FireAnimationFrame", 0, dur=5000, callback=7),
                  event("RequestAnimationFrame", 3600, callback=8), event("osage.walk.1", 4000),
                  event("RunTask", 3000, dur=4000, tdur=3000), event("RunTask", 8000, dur=7000, tdur=5000),
                  event("RunTask", 9000, dur=1000, tdur=800), event("RunTask", 18000, dur=8000, tdur=6000),
                  event("FireAnimationFrame", 20000, dur=4000, callback=8), event("osage.walk.2", 23000)]
        ack = dict(replayCount=4, headSeq="9", seq="5", atUnixMs=8, doneUnixMs=12, accepted=True)
        trace = dict(timeline=dict(events=events), walkFrames=[[1, 2, 3], [21, 22, 23]], acks=[ack])
        timing = dict(main="4:2", presented=[dict(mark_us=4000), dict(mark_us=23000)])
        def run():
            row = dict(index=1)
            measure(trace, timing, [row])
            return row
        report = run()
        detailed = dict(index=1)
        measure(trace, timing, [detailed], task_details=True)
        costs = detailed["dispatch"]
        self.assertEqual((costs["uncovered_ms"], costs["timed_wall_ms"],
                          costs["timed_off_cpu_ms"], costs["other_task_ms"]), (4, 7, 2, 4))
        self.assertEqual(report["reconciliation"], dict(steps=[4], elapsed_ms=4))
        self.assertEqual(report["dispatch"], dict(callback=8, between_callbacks_ms=15, task_union_ms=11,
                         timed_tasks=1, timed_task_cpu_ms=5, request_to_fire_ms=16.4, request_to_return_ms=1.4,
                         holds=0, requests=[dict(callback=8, request_to_fire_ms=16.4, request_to_return_ms=1.4)]))
        events[7]["tdur"] = 1200
        timed = run()["dispatch"]
        self.assertEqual((timed["callback_wall_ms"], timed["callback_thread_ms"]), (4, 1.2))
        trace["walkDisplays"] = [{}, dict(renderer=dict(start=22.75, end=23))]
        timing.update(offset_us=0, spread_us=100)
        events[7]["tdur"] = 250
        timed = run()["dispatch"]
        self.assertEqual(timed["draw_setup_off_cpu"], dict(elapsed_ms=.75, overlap_ms=.75,
                                                           lower_ms=.5, upper_ms=.75))
        self.assertEqual(timed["render_off_cpu"]["lower_ms"], 0)
        del trace["walkDisplays"]
        events[7]["tdur"] = 4200
        with self.assertRaisesRegex(ValueError, "callback thread time"):
            run()
        del events[7]["tdur"]
        events += [event("FireAnimationFrame", 8000, dur=1000, callback=9), event("RequestAnimationFrame", 8500, callback=8)]
        events[1]["callback"] = 9
        timing.update(offset_us=0, spread_us=100)
        self.assertIsNone(run()["dispatch"]["request_to_fire_ms"])
        trace["heldFrames"] = [dict(index=1, at=8.2)]
        self.assertEqual([r["callback"] for r in run()["dispatch"]["requests"]], [9, 8])
        trace["heldFrames"][0]["at"] = 11
        self.assertIsNone(run()["dispatch"]["request_to_fire_ms"])
        del trace["heldFrames"]
        del events[-2:]
        events[1]["callback"] = 8
        events.append(event("CancelAnimationFrame", 12000, callback=8))
        events[-1]["tid"] = 3
        self.assertEqual(run(), report)
        events[-1]["tid"] = 2
        with self.assertRaisesRegex(ValueError, "interrupted"):
            run()
        events.pop()
        events[1]["callback"] = 9
        self.assertIsNone(run()["dispatch"]["request_to_fire_ms"])
        trace["acks"].append(ack)
        with self.assertRaisesRegex(ValueError, "invalid replay"):
            run()

    def test_page_wait_uses_overlap_without_summing_nested_activity(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["page_wait"]
        self.assertIsNone(measure(None, 3, 10))
        rows = [dict(type="longtask", start=6, end=12), dict(type="longtask", start=4, end=8),
                dict(type="long-animation-frame", start=1, render=9, end=12),
                dict(type="long-animation-frame", start=1, render=None, end=12)]
        self.assertEqual(measure(dict(rows=rows), 3, 10), dict(long_task_ms=6, before_render_ms=6))
        with self.assertRaisesRegex(ValueError, "backwards"):
            measure(dict(rows=rows), 4, 3)

    def test_restart_gaps_keep_signed_stage_changes_and_missing_details(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["restart_intervals"]
        frames = [[0, 1, 10], [20, 21, 33], [50, 51, 60], [90, 91, 100]]
        links = [dict(index=i, display_us=shown, mark_us=mark, pipeline=dict(to_submit_us=2000,
                 receive_us=1000, wait_draw_us=wait, draw_us=1000, swap_us=swap))
                 for i, (shown, mark, wait, swap) in enumerate([(30000, 11000, 5000, 10000),
                     (63300, 34000, 300, 25000), (100000, 61000, 20000, 15000)])]
        links.append(dict(index=3, display_us=140000))
        timing = dict(presented=links, offset_us=0)
        rows = measure(frames, timing, list(range(4)))
        self.assertEqual([r["index"] for r in rows], [2, 3])
        self.assertEqual(rows[0]["next_callback_ms"], 17)
        self.assertEqual(rows[0]["work_ms"], 10)
        self.assertAlmostEqual(rows[0]["lag_change_ms"], 9.7)
        self.assertEqual(rows[0]["stage_changes_ms"]["swap"], -10)
        self.assertIsNone(rows[1]["stage_changes_ms"])
        visible = measure.__globals__["longest_visible"]
        windows = [dict(first=i, last=i+1, intervals=2, max=gap) for i, gap in enumerate((36.7, 40))]
        left, right = visible(windows, measure(frames, timing, list(range(4)), minimum_us=0))
        self.assertEqual(left["mean_pipeline_ms"]["swap"], 20)
        self.assertAlmostEqual(sum(left["mean_pipeline_ms"].values()), 35.15)
        self.assertIsNone(right["mean_pipeline_ms"])
        links[2]["pipeline"]["swap_us"] = 10000
        with self.assertRaisesRegex(ValueError, "incomplete restart"):
            measure(frames, timing, [1, 2])

    def test_visible_maxima_preserve_fast_ties_and_window_edges(self):
        module = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))
        frames = [[0, 1, 4], [12, 14, 21], [40, 41, 54], [55, 60, 65]]
        links = [dict(index=i, display_us=at) for i, at in enumerate((15000, 45000, 75000, 120000))]
        rows = module["restart_intervals"](frames, dict(presented=links, offset_us=0), range(4), minimum_us=0)
        windows = [dict(first=i, last=i+1, intervals=2, max=gap) for i, gap in enumerate((30, 45))]
        rows[0]["dispatch"] = dict(callback_wall_ms=20, callback_thread_ms=3,
                                   draw_off_cpu=dict(elapsed_ms=7, lower_ms=4, upper_ms=7))
        rows[1]["dispatch"] = dict(callback_wall_ms=14, callback_thread_ms=12,
                                   draw_off_cpu=dict(elapsed_ms=13, lower_ms=1, upper_ms=2))
        rows[0]["dispatch"].update(between_callbacks_ms=7, task_union_ms=3)
        rows[1]["dispatch"].update(between_callbacks_ms=18, task_union_ms=4)
        left, right = module["longest_visible"](windows, rows)
        self.assertEqual(left["totals"], dict(gap_ms=60, next_callback_ms=27, before_draw_ms=3,
                         draw_ms=20, lag_change_ms=10, between_callbacks_ms=25, task_union_ms=7))
        self.assertNotIn("task_union_ms", right["totals"])
        self.assertEqual(right["totals"]["gap_ms"], 75)
        self.assertEqual(left["callbacks"]["difference_ms"]["max"], 17)
        self.assertEqual(left["callbacks"]["draw_off_cpu"], dict(elapsed_ms=20, lower_ms=5, upper_ms=9,
                         above_33_ms=0, longest=rows[0]["dispatch"]["draw_off_cpu"]))
        self.assertEqual(right["callbacks"], dict(measured=1, total=2))
        self.assertEqual([r["index"] for r in left["peaks"]], [1, 2])
        self.assertEqual([r["index"] for r in right["peaks"]], [3])
        self.assertEqual(rows[1]["lag_change_ms"], -3)
        for r in rows:
            self.assertEqual(r["next_callback_ms"]+r["before_draw_ms"]+r["draw_ms"]+
                             r["lag_ms"]-r["previous_lag_ms"], r["gap_ms"])
        with self.assertRaisesRegex(ValueError, "missing visible"):
            module["longest_visible"](windows, rows[1:])
        windows[0]["max"] = 45
        with self.assertRaisesRegex(ValueError, "inconsistent visible"):
            module["longest_visible"](windows, rows)

    def test_restart_window_separates_camera_time_and_pending_neutral(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["restart_window"]
        def event(i, at, applied, pending, **extra):
            return dict(realm="r", generation=1, session="2", actor="7", ownerEpoch="1",
                        window=dict(ordinal=i, applied=str(applied), pending=pending, draining=False),
                        doneUnixMs=at, atUnixMs=at-1, **extra)
        acks = [event(1, 0, 10, 0, accepted=True, seq="10"), event(5, 135, 12, 1, accepted=True, seq="12")]
        steps = [event(i+2, at, 10, i+1, seq=str(i+11), forward=int(i < 2), right=0, run=False, heading=0,
                       before=[0, 0, 0], after=[.02, 0, 0]) for i, at in enumerate((5, 8, 41))]
        frames = [[t, t+1] for t in (10, 100, 120, 140, 180)]
        samples = [dict(ordinal=n, foot=[0, 0, 0]) for n in (3, 4, 4, 5, 5)]
        samples[0].update(phase="returning", ordinary=[.3, 0, 0])
        samples[1].update(phase="joined")
        samples[2].update(restart=dict(firstUs=5000, count=3, moving=2, base="10", caught=True))
        trace = dict(walkFrames=frames, walkDisplays=samples, steps=steps, acks=acks)
        def run():
            return measure(trace, "10", 30, 4)["draws"]
        rows = run()
        self.assertEqual([r["gate"] for r in rows], ["camera", "camera", "ready", "caught", "closed"])
        steps[1]["atUnixMs"] = 6.999999999999999
        samples[2]["restart"]["firstUs"] = 7000
        self.assertTrue(run()[2]["marked"])
        samples[2]["restart"]["firstUs"] = 7001
        with self.assertRaisesRegex(ValueError, "invalid restart gate"):
            run()
        samples[2]["restart"]["firstUs"] = 5000
        steps[1]["atUnixMs"] = 7
        self.assertEqual([r["moving_pending"] for r in rows], [2, 2, 2, 0, 0])
        self.assertEqual(rows[3]["pending"], 1)
        self.assertEqual(rows[0]["extra_draws_lower"], 3)
        self.assertEqual([r["shift_upper_m"] for r in rows], [.02, 0, 0, 0, 0])
        steps.append(dict(steps[-1], seq="14", atUnixMs=145, doneUnixMs=146,
                          window=dict(ordinal=6, applied="12", pending=2, draining=False)))
        samples[-1]["ordinal"] = 6
        extra = measure(trace, "10", 30, 4)
        self.assertEqual((extra["neutral_count"], extra["neutral_ms"]), (2, 11))
        self.assertEqual(extra["draws"][-1]["moving_pending"], 0)
        steps[-1]["forward"] = 1
        with self.assertRaisesRegex(ValueError, "unexpected restart inputs"):
            run()
        steps[-1]["forward"] = 0
        samples[2]["ordinary"] = [.01, 0, 0]
        with self.assertRaisesRegex(ValueError, "excess restart shift"):
            run()
        samples[1].pop("phase")
        with self.assertRaisesRegex(ValueError, "invalid restart gate"):
            run()
        samples[2].pop("restart")
        self.assertEqual(run()[3]["gate"], "camera")
        acks[-1]["session"] = "99"
        with self.assertRaisesRegex(ValueError, "invalid restart cursor"):
            run()

    def test_closing_requires_linked_bounded_return_to_ordinary(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["closing_transition"]
        samples = [dict(foot=[x, 0, 0], ordinary=[.16, 0, 0], closing=i > 0,
                        phase="joined" if i == 2 else "returning", cap_m=.09)
                   for i, x in enumerate((0, .08, .16))]
        trace = dict(walkFrames=[[t]*5 for t in (0, 10, 20)], walkDisplays=samples,
                     states=[dict(source="observe", revision="4", open=False, ownerEpoch="1", atUnixMs=5,
                                  previous=dict(open=True, revision="3", ownerEpoch="1"))])
        timing = dict(presented=[dict(index=i, display_us=i*10000) for i in range(3)])
        self.assertEqual(measure(trace, timing)["travel_m"], [.08, .08])
        for change in (dict(foot=[.17, 0, 0]), dict(phase="returning"), dict(index=1), dict(cap_m=.2)):
            with self.assertRaisesRegex(ValueError, "invalid closing return"):
                measure(dict(trace, walkDisplays=samples[:2]+[dict(samples[2], **change)]), timing)
        timing["presented"][2].pop("display_us")
        with self.assertRaisesRegex(ValueError, "invalid closing return"):
            measure(trace, timing)

    def test_operator_peak_uses_presentations_and_half_open_render_window(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["operator_peak_context"]
        trace = dict(walkFrames=[[0, 1, 2], [20, 25, 30]])
        peak = dict(index=1, previous_lag_ms=10, lag_ms=20, gap_ms=38)
        full = [427, 252]
        frames = [dict(at=t, size=full if t == 12 else [277, 163]) for t in (5, 12, 50)]
        operator = dict(keys=[{}, {}, dict(atUnixMs=10)], buffer=dict(frames=frames, full=full))
        measure(trace, operator, [dict(peaks=[peak])], .25)
        self.assertEqual(peak["operator"], dict(start_ms=2, end_ms=40, draws=1, reduced=0,
            first_reduced_ms=40, first_reduced_after_end_ms=[-.25, .25]))
        frames[-1]["size"] = full
        measure(trace, operator, [dict(peaks=[peak])], .25)
        self.assertIsNone(peak["operator"]["first_reduced_ms"])

    def test_operator_buffer_requires_reduced_moving_render_and_restored_size(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["operator_buffer"]
        keys = [dict(atUnixMs=t) for t in (1, 4, 5, 9)]
        full, small = [427, 252], [277, 163]
        frames = [dict(at=t, eye=[t*.02, 0, 0], enabled=True, size=small if 2 <= t < 9 else full)
                  for t in range(11)]
        op = dict(keys=keys, buffer=dict(quality="motion", full=full, frames=frames))
        self.assertEqual(measure(op, "motion")["retreat"]["reduced"], 3)
        self.assertEqual(measure(op, "motion", [7, 10])["projected"], dict(draws=3, reduced=2, duration_ms=3))
        with self.assertRaisesRegex(ValueError, "wrong operator quality"):
            measure(op, "default")
        frames[-1]["size"] = small
        with self.assertRaisesRegex(ValueError, "incomplete operator"):
            measure(op, "motion")
        for frame in frames:
            frame["size"] = full
        with self.assertRaisesRegex(ValueError, "missing moving"):
            measure(op, "motion")
        op["buffer"]["quality"] = "default"
        for frame in frames:
            frame["enabled"] = False
        self.assertEqual(measure(op, "default")["retreat"]["reduced"], 0)
        frames[6]["size"] = small
        with self.assertRaisesRegex(ValueError, "invalid operator render"):
            measure(op, "default")

    def test_fixed_operator_buffer_covers_approach_restart_and_stop_at_constant_css_size(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["operator_buffer"]
        keys = [dict(atUnixMs=t) for t in (2, 4, 6, 9)]
        full, small, viewport = [427, 252], [277, 163], [480, 360]
        setup = dict(at=0, ratio=.65, css=full, full=full, viewport=viewport)
        frames = [dict(at=t, eye=[t*.02, 0, 0], enabled=False, size=small, ratio=.65, css=full,
                       viewport=viewport) for t in range(1, 12)]
        op = dict(keys=keys, buffer=dict(quality="fixed", full=full, frames=frames, setup=setup))
        def run():
            return measure(op, "fixed", restart=(6, 10))
        self.assertEqual(run()["restart"], dict(draws=4, reduced=4, before_key=small, after_restart=small,
                         render_spacing_ms=dict(median=1, p95=1, max=1)))
        self.assertIsNone(measure(op, "fixed", restart=(6, 7))["restart"]["render_spacing_ms"])
        for index, change in [(0, dict(css=small)), (3, dict(ratio=1, size=full)),
                              (6, dict(viewport=[470, 360])), (7, dict(enabled=True)), (-1, dict(size=full))]:
            old = frames[index]
            frames[index] = dict(old, **change)
            with self.assertRaises(ValueError):
                run()
            frames[index] = old
        with self.assertRaisesRegex(ValueError, "coverage"):
            measure(op, "fixed", restart=(6, 12))
        with self.assertRaisesRegex(ValueError, "no operator render"):
            measure(op, "fixed", restart=(6.1, 6.9))
        setup["ratio"] = 1
        for f in frames:
            f.update(ratio=1, size=full)
        op["buffer"]["quality"] = "default"
        self.assertEqual(measure(op, "default", restart=(6, 10))["restart"]["reduced"], 0)

    def test_path_restart_delta_requires_matched_displays_and_preserves_bounds(self):
        delta = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["path_restart_delta"]
        prefix = dict(opening=dict(mode="prefix", computed=32, total_ms=15), reserve_draws=4,
                      live_restart=dict(displays=4, displays_before_key_up=[2, 3], first_display_from_step_ms=85, spread_ms=.5),
                      restart_error=dict(samples=48, misses=[22, 24], p95_m=[.25, .375]),
                      cpu_idle_near_restart=[30, 42])
        direct = dict(opening=dict(mode="direct", computed=34, commits=34, total_ms=13), reserve_draws=6,
                      live_restart=dict(displays=6, displays_before_key_up=[4, 4], first_display_from_step_ms=80, spread_ms=.25),
                      restart_error=dict(samples=48, misses=[20, 23], p95_m=[.125, .25]),
                      cpu_idle_near_restart=[40, 50])
        for pair in [[direct, prefix], [prefix, direct]]:
            report = delta(pair)
            self.assertEqual(report["order"], [r["opening"]["mode"] for r in pair])
            self.assertEqual(report["misses"], [-4, 1])
            self.assertEqual(report["p95_m"], [-.25, 0])
            self.assertEqual(report["first_display_ms"], [-5.75, -4.25])
            self.assertEqual(report["cpu_idle_points"], [-2, 20])
            self.assertEqual(report["displays_before_key_up"], [1, 2])
            self.assertEqual((report["steps"], report["path_ms"]), (2, -2))
        for obj, key, value in [(direct, "reserve_draws", 0), (prefix, "live_restart", None),
                                (prefix["restart_error"], "samples", 47), (direct["opening"], "commits", 33),
                                (direct, "cpu_idle_near_restart", []), (prefix["opening"], "mode", "ack")]:
            old, obj[key] = obj[key], value
            with self.assertRaises(ValueError):
                delta([direct, prefix])
            obj[key] = old

    def test_path_restart_comparison_checks_sources_and_post_join_observation(self):
        compare = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["compare_path_restarts"]
        roots = [Path("prefix"), Path("direct")]
        score = dict(samples=48, misses=[30, 30], p95_m=[.2, .2])
        rows = [dict(opening=dict(mode="prefix", computed=12, total_ms=4), reserve_draws=2, restart_error=score),
                dict(opening=dict(mode="direct", computed=12, commits=12, total_ms=3), reserve_draws=2, restart_error=score)]
        files = {roots[0]: {"walker.js": "w"}, roots[1]: {"walker.js": "w", "walk-idle-sweep.js": "s"}}
        live = dict(displays=2, displays_before_key_up=[0, 0], first_display_from_step_ms=90, spread_ms=.25)
        def observed(folder):
            return dict(live_restart=live, buffers=dict(restart_800ms=dict(error=score)),
                        deadlines=dict(panel=dict(first_step_unix_ms=1000)))
        with patch.dict(compare.__globals__,
                        compare_operator=lambda folders, assets, path: dict(visits=rows),
                        control_sources=lambda folder, control: dict(network_sha256="n", files=files[folder.parent]),
                        visit=observed, host_idle_samples=lambda path: [60, 60, 60],
                        restart_host_activity=lambda path, stamp: [20, 25]):
            result = compare(roots, ())
            self.assertEqual(result["direct_module"], "s")
            self.assertEqual(result["direct_minus_prefix"][0]["path_ms"], -1)
            live["displays"] = 1
            with self.assertRaisesRegex(ValueError, "incomplete path restart"):
                compare(roots, ())
            live["displays"] = 2
            files[roots[1]]["walker.js"] = "other"
            with self.assertRaisesRegex(ValueError, "changed path control sources"):
                compare(roots, ())
            files[roots[1]].pop("walk-idle-sweep.js")
            with self.assertRaisesRegex(ValueError, "changed direct path module"):
                compare(roots, ())

    def test_operator_pair_holds_walker_settings_and_requires_opposing_controls(self):
        compare = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["compare_operator"]
        with TemporaryDirectory() as tmp:
            folders = [Path(tmp)/str(i) for i in range(4)]
            qualities = ["default", "motion", "motion", "default"]
            operator_contexts = {}
            for i, folder in enumerate(folders):
                folder.mkdir()
                (folder/"network.json").write_text(json.dumps(dict(start_ns=10*i, probe_end_ns=10*i+5,
                    probe_sha256="probe", served_assets={"/route/walk-restart-view.js": "reserve"})))
                (folder/"network-trace.json").write_text(json.dumps(dict(reuseClosed=True, idleSetting=None,
                                                                        frozenSetting="33")))
            def visit(folder, operator_only):
                self.assertTrue(operator_only)
                buffer = dict(quality=qualities[folders.index(folder)], full=[427, 252],
                              attributes=dict(antialias=True), context_lost=False,
                              viewport=[480, 360], restart=dict(draws=5))
                if folder in operator_contexts:
                    context = operator_contexts[folder]
                    buffer.update(webgl=context, attributes=context["initial"]["attributes"])
                settings = json.loads((folder/"network-trace.json").read_text())
                half = settings.get("motionScale") == "50"
                preview_ms = 150 if settings.get("previewSetting") == "150" else 33
                return dict(operator=dict(buffer=buffer, restart_800ms={}), walker_quality="motion",
                            walker_scale=.5 if half else .65, walker_small=[213, 126] if half else [277, 163],
                            walker_full=[427, 252], preview=dict(callbacks=0), joins=1, restart_marks=1,
                            backlog=dict(frozen_ms=33, preview_ms=preview_ms, preview_held=0),
                            restart_window=dict(draws=[dict(marked=True, residual_m=0)]),
                            gestures=dict(hold=json.loads((folder/"network-trace.json").read_text()).get("motionHold")),
                            renderer=dict(resized={}),
                            trace="abc", recovery={}, restart_800ms=dict(draws=5, reduced=5, visible_intervals_ms=[{}], longest_visible=[{}],
                                work_ms={}, presentation_ms={}))
            travel = dict(files={"network-trace.json": "abc"}, empty_gap_m=.4, slots={})
            with patch.dict(compare.__globals__, visit=visit, replay_camera=lambda *args: travel,
                            camera_inputs=lambda folder: (dict(moving_operator=True, operator_quality=qualities[folders.index(folder)]), {})):
                pair = compare(folders[:2], None)["visits"]
                self.assertEqual([r["max_reserve_shift_m"] for r in pair], [0, 0])
                self.assertEqual(len(compare(folders, None)["visits"]), 4)
                qualities[:] = ["fixed", "default", "default", "fixed"]
                self.assertEqual(len(compare(folders, None)["visits"]), 4)
                qualities[:] = ["default", "motion", "default", "motion"]
                with self.assertRaisesRegex(ValueError, "reversed repeat"):
                    compare(folders, None)
                with self.assertRaisesRegex(ValueError, "overlapping"):
                    compare(folders[::-1], None)
                qualities[1] = "default"
                with self.assertRaisesRegex(ValueError, "opposing operator"):
                    compare(folders, None)
                qualities[:] = ["default"]*4
                with self.assertRaisesRegex(ValueError, "opposing motion"):
                    compare(folders, None, hold=True)
                for folder in (folders[0], folders[-1]):
                    source = folder/"network-trace.json"
                    source.write_text(json.dumps(dict(json.loads(source.read_text()), motionHold="ready")))
                with self.assertRaisesRegex(ValueError, "opposing motion"):
                    compare(folders, None, hold=True)
                for folder in folders[1:3]:
                    source = folder/"network-trace.json"
                    source.write_text(json.dumps(dict(json.loads(source.read_text()), motionHold="key")))
                self.assertEqual(len(compare(folders, None, hold=True)["visits"]), 4)
                for folder in (folders[0], folders[-1]):
                    source = folder/"network-trace.json"
                    source.write_text(json.dumps(dict(json.loads(source.read_text()), motionHold=None)))
                self.assertEqual(len(compare(folders, None, hold=True)["visits"]), 4)
                with self.assertRaisesRegex(ValueError, "changed inputs"):
                    compare(folders, None)

                travel["opening"] = {}
                def opening_work(trace, opening):
                    return dict(mode=trace.get("pathMode") or "full")
                with patch.dict(compare.__globals__, opening_work=opening_work):
                    with self.assertRaisesRegex(ValueError, "changed inputs"):
                        compare(folders, None, path=True)
                    for folder in folders:
                        source = folder/"network-trace.json"
                        source.write_text(json.dumps(dict(json.loads(source.read_text()), motionHold="key")))
                    with self.assertRaisesRegex(ValueError, "opposing path"):
                        compare(folders, None, path=True)
                    for folder in folders[1:3]:
                        source = folder/"network-trace.json"
                        source.write_text(json.dumps(dict(json.loads(source.read_text()), pathMode="prefix")))
                    self.assertEqual(len(compare(folders, None, path=True)["visits"]), 4)
                    with self.assertRaisesRegex(ValueError, "changed inputs"):
                        compare(folders, None, hold=True)

                    def set_aa(folder, enabled, depth=True):
                        source = folder/"network-trace.json"
                        state = dict(attributes=dict(antialias=enabled, depth=depth),
                                     defaultBuffer=True, samples=4 if enabled else 0)
                        webgl = dict(setting=None if enabled else "off", initial=state, final=state, lost=False)
                        source.write_text(json.dumps(dict(json.loads(source.read_text()), pathMode=None, webgl=webgl)))
                    for folder in folders:
                        set_aa(folder, folder in folders[1:3])
                    rows = compare(folders, None, antialias=True)["visits"]
                    self.assertEqual([r["antialias"]["samples"] for r in rows], [0, 4, 4, 0])
                    with self.assertRaisesRegex(ValueError, "changed inputs"):
                        compare(folders, None, path=True)
                    set_aa(folders[-1], True)
                    with self.assertRaisesRegex(ValueError, "opposing antialias"):
                        compare(folders, None, antialias=True)
                    set_aa(folders[-1], False, depth=False)
                    with self.assertRaisesRegex(ValueError, "changed inputs"):
                        compare(folders, None, antialias=True)

                    for folder in folders:
                        set_aa(folder, folder in folders[1:3])
                        operator_contexts[folder] = json.loads((folder/"network-trace.json").read_text())["webgl"]
                        set_aa(folder, False)
                    result = compare(folders, None, antialias="operator")
                    self.assertEqual(result["varied"], "operator")
                    self.assertEqual([r["antialias"]["samples"] for r in result["visits"]], [0, 4, 4, 0])
                    with self.assertRaisesRegex(ValueError, "changed operator antialias"):
                        compare(folders, None, antialias="walker")
                    set_aa(folders[0], True)
                    with self.assertRaisesRegex(ValueError, "walker must keep"):
                        compare(folders, None, antialias="operator")
                    set_aa(folders[0], False)
                    operator_contexts[folders[0]]["final"]["samples"] = 4
                    with self.assertRaisesRegex(ValueError, "operator context"):
                        compare(folders, None, antialias="operator")

                    for folder in folders:
                        set_aa(folder, True)
                        operator_contexts[folder] = json.loads((folder/"network-trace.json").read_text())["webgl"]
                        set_aa(folder, False)
                    with self.assertRaisesRegex(ValueError, "opposing preview"):
                        compare(folders, None, preview=True)
                    for folder in folders[1:3]:
                        source = folder/"network-trace.json"
                        source.write_text(json.dumps(dict(json.loads(source.read_text()), previewSetting="150")))
                    rows = compare(folders, None, preview=True)["visits"]
                    self.assertEqual([r["preview_ms"] for r in rows], [33, 150, 150, 33])
                    with self.assertRaisesRegex(ValueError, "changed inputs"):
                        compare(folders, None, scale=True)
                    for folder in folders[1:3]:
                        source = folder/"network-trace.json"
                        source.write_text(json.dumps(dict(json.loads(source.read_text()), previewSetting=None)))
                    with self.assertRaisesRegex(ValueError, "opposing motion scales"):
                        compare(folders, None, scale=True)
                    for folder in folders[1:3]:
                        source = folder/"network-trace.json"
                        source.write_text(json.dumps(dict(json.loads(source.read_text()), motionScale="50")))
                    rows = compare(folders, None, scale=True)["visits"]
                    self.assertEqual([r["walker_scale"] for r in rows], [.65, .5, .5, .65])
                    with self.assertRaisesRegex(ValueError, "changed inputs"):
                        compare(folders, None, antialias=True)
                    for key in ("initial", "final"):
                        operator_contexts[folders[-1]][key]["samples"] = 2
                    with self.assertRaises(ValueError):
                        compare(folders, None, scale=True)

    def test_presentation_counts_keep_missing_and_duplicate_feedback_explicit(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["presentation_counts"]
        links = [dict(index=0, display_us=10, pipeline={}),
                 dict(index=1, missing="display", display_failure="no-display-event"),
                 dict(index=2, display_us=20, missing="submission")]
        summary = dict(marks=3, linked=2, complete=1)
        result = measure(links, summary, "trace")
        self.assertTrue(result["ordered"])
        self.assertEqual(result["missing"], {"no-display-event": 1, "submission": 1})
        for stamp in (10, 9):
            links[-1]["display_us"] = stamp
            self.assertFalse(measure(links, summary, "trace")["ordered"])
        with self.assertRaisesRegex(ValueError, "inconsistent presentation"):
            measure(links, dict(summary, complete=2), "trace")
        links[0]["missing"] = "submission"
        with self.assertRaisesRegex(ValueError, "inconsistent presentation"):
            measure(links, summary, "trace")

    def test_opaque_pair_holds_synchronous_presentation_and_checks_alpha(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["presentation_evidence"]
        for mode in ("sync", "opaque"):
            attrs = dict(antialias=False, desynchronized=False, alpha=mode == "sync", depth=True)
            state = dict(attributes=attrs, defaultBuffer=True, samples=0)
            context = dict(setting="off", initial=state, final=state, lost=False)
            trace = dict(webgl=context, presentationMode=mode)
            self.assertEqual(measure(trace, opaque=True),
                             dict(enabled=False, samples=0, attributes=dict(desynchronized=False, depth=True)))
            self.assertIn("alpha", attrs)
            for change in (dict(alpha=not attrs["alpha"]), dict(alpha=None), dict(desynchronized=True)):
                bad = dict(state, attributes=dict(attrs, **change))
                with self.assertRaisesRegex(ValueError, "opacity mismatch"):
                    measure(dict(trace, webgl=dict(context, initial=bad, final=bad)), opaque=True)
            with self.assertRaisesRegex(ValueError, "opacity mismatch"):
                measure(dict(trace, presentationMode="desync"), opaque=True)

    def test_opacity_requires_pre_recording_pixels_and_solid_background_on_all_draws(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["opacity_evidence"]
        pixels = dict(width=130, height=65, translucent=0, at=900)
        draw = dict(buffer=dict(full=[200, 100]), renderer=dict(solidBackground=True))
        trace = dict(walkFrames=[[1000], [1010]], walkDisplays=[draw, draw], opacity=pixels)
        self.assertEqual(measure(trace), dict(pixels, solid_draws=2))
        for bad in (None, dict(pixels, at=1000), dict(pixels, translucent=1), dict(pixels, width=0),
                    dict(pixels, width=200), dict(pixels, translucent=False)):
            with self.assertRaises(ValueError):
                measure(dict(trace, opacity=bad))
        with self.assertRaisesRegex(ValueError, "solid scene"):
            measure(dict(trace, walkDisplays=[draw, dict(draw, renderer={})]))

    def test_presentation_requires_actual_context_and_preserves_other_attributes(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["presentation_evidence"]
        for mode in ("sync", "desync"):
            attrs = dict(antialias=False, desynchronized=mode == "desync", depth=True)
            state = dict(attributes=attrs, defaultBuffer=True, samples=0)
            context = dict(setting="off", initial=state, final=state, lost=False)
            trace = dict(webgl=context, presentationMode=mode)
            self.assertEqual(measure(trace), dict(enabled=False, samples=0, attributes=dict(depth=True)))
            self.assertIn("desynchronized", attrs)
            for wrong in (None, "unknown", "sync" if mode == "desync" else "desync"):
                with self.assertRaises(ValueError):
                    measure(dict(trace, presentationMode=wrong))
            for bad in (dict(state, samples=4), dict(state, attributes=dict(antialias=False))):
                with self.assertRaises(ValueError):
                    measure(dict(trace, webgl=dict(context, initial=bad, final=bad)))
            with self.assertRaises(ValueError):
                measure(dict(trace, webgl=dict(context, lost=True)))

    def test_antialias_requires_matching_live_context_and_default_framebuffer(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["antialias_evidence"]
        operator = dict(attributes=dict(antialias=True), context_lost=False)
        state = dict(attributes=dict(antialias=True, depth=True), defaultBuffer=True, samples=4)
        context = dict(setting=None, initial=state, final=state, lost=False)
        self.assertEqual(measure(dict(webgl=context), operator),
                         dict(enabled=True, samples=4, attributes=dict(depth=True)))
        for change in (dict(lost=True), dict(final=dict(state, samples=0)), dict(setting="off")):
            with self.assertRaises(ValueError):
                measure(dict(webgl=dict(context, **change)), operator)
        for change in (dict(defaultBuffer=False), dict(samples=0), dict(attributes=dict(antialias=False))):
            bad = dict(state, **change)
            with self.assertRaises(ValueError):
                measure(dict(webgl=dict(context, initial=bad, final=bad)), operator)
        with self.assertRaisesRegex(ValueError, "operator antialias"):
            measure(dict(webgl=context), dict(operator, context_lost=True))

        off = dict(attributes=dict(antialias=False, depth=True), defaultBuffer=True, samples=0)
        trace = dict(webgl=dict(setting="off", initial=off, final=off, lost=False))
        with self.assertRaisesRegex(ValueError, "missing operator context"):
            measure(trace, operator, True)
        with self.assertRaisesRegex(ValueError, "changed operator context"):
            measure(trace, dict(operator, webgl=context), True)
        with self.assertRaisesRegex(ValueError, "operator antialias mismatch"):
            measure(trace, dict(operator, webgl=dict(context, setting="off")), True)

    def test_operator_swaps_use_one_clock_bound_and_exclude_whole_incomplete_window(self):
        swaps = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["operator_swaps"]
        frames = [[0, 1, 2], [10, 11, 12], [20, 21, 22]]
        links = [dict(index=i, display_us=t, pipeline=dict(swap_us=5000))
                 for i, t in enumerate((3000, 15500, 30000))]
        timing = dict(presented=links, offset_us=1000, spread_us=1000)
        def run():
            return swaps(frames, timing, 10, 30)
        self.assertEqual(run(), ({1: (12, 12.5), 2: (26.5, 27)}, None))
        links[2]["pipeline"]["swap_us"] = 19500
        self.assertEqual(run(), ({}, "unordered swap starts"))
        links[2]["pipeline"]["swap_us"] = 11000
        self.assertEqual(run(), ({}, "swap precedes completion"))
        links[2]["pipeline"]["swap_us"] = -1
        with self.assertRaisesRegex(ValueError, "invalid operator swap"):
            run()
        del links[2]["pipeline"]
        self.assertEqual(run(), ({}, "missing swap timing"))

    def test_operator_substitution_uses_latest_definite_tick_and_keeps_repeated_images(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["score_operator_replacements"]
        candidates = [dict(tick=6, definite=True), dict(tick=8, definite=False), dict(tick=7, definite=True)]
        age = dict(sources=[dict(tick=5, replacement=dict(newer=candidates))],
                   images=[dict(index=i, tick=5) for i in range(2)])
        operator = dict(actor="2", restart_800ms=dict(images=[dict(index=0, tick="5", display_m=[.5, .5]),
                                                           dict(index=1, tick="5", display_m=[0, 0])]))
        timing = dict(presented=[dict(index=i, display_us=t) for i, t in enumerate((35000, 45000))],
                      offset_us=0, spread_us=100)
        steps = {("2", i): (10*i, 4+i, "Open", [x, 0, 0]) for i, x in enumerate((0, .25, .5, 0), 1)}
        def run():
            return measure(age, operator, timing, steps, [-1, 1])
        first, second = run()["images"]
        self.assertEqual(first["substitution"]["tick"], 7)
        self.assertEqual(first["substitution"]["projected_m"], [0, 0])
        self.assertEqual(second["substitution"]["projected_m"], [.5, .5])
        operator["restart_800ms"]["images"][0]["display_m"] = [0, 0]
        with self.assertRaisesRegex(ValueError, "changed replacement baseline"):
            run()

    def test_operator_replacements_distinguish_mixed_and_unobserved_offers(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["operator_replacements"]
        samples = [dict(offered=i, send_us=t, after_us=t+1, tick=tick)
                   for i, (t, tick) in enumerate(((1, 5), (3, 5), (5, 6), (7, 7), (9, 8), (13, 9)), 1)]
        offers = {(s["tick"], 1, s["offered"]): [s] for s in samples if s["offered"] != 3}
        history = [dict(index=0, tick="5", preparedUs="1", bytes=1, transforms=["1", "2", "3"])]
        fields = {i: ({2: 50}, 0) for i in range(1, 7)}
        fields[1] = ({1: 50, 2: 50, 3: 50}, 1)
        fields[2] = fields[3] = fields[5] = ({1: 50, 2: 50, 3: 50}, 0)
        packet = dict(session="7", tick="5", preparedUs="1", read=dict(index=0, lane="wt-datagram"))
        history[0]["lane"] = "wt-datagram"
        trace = dict(acks=[dict(actor="1", packet=packet, seq="31", accepted=True)])
        steps = {("2", 1): (0, 5, "Open", [0, 0, 0]), ("2", 2): (4, 8, "Open", [.1, 0, 0])}
        bounds = dict(candidate_offers=[1], constructed_unix_us=[10, 12])
        def run(roster):
            age = dict(sources=[dict(read=0, tick=5, packet=bounds)], intermediate=[])
            return measure(trace, age, (samples, offers), history, roster, "2", "1", "7", steps)["sources"][0]["replacement"]
        report = run(fields)
        self.assertEqual(report["uncovered"], ["1", "3"])
        self.assertEqual(report["acknowledgements"], [dict(seq="31", accepted=True)])
        self.assertEqual(report["newer"], [dict(offer=4, tick=7, definite=True, change_m=0),
                                           dict(offer=5, tick=8, definite=False, change_m=.1)])
        self.assertEqual(run({})["unknown_offers"], [4, 5])
        self.assertIsNone(run({})["other_values"])
        fields[1] = ({2: 50}, 1)
        with self.assertRaisesRegex(ValueError, "roster mismatch"):
            run(fields)
        packet["tick"] = "4"
        with self.assertRaisesRegex(ValueError, "wrong operator packet"):
            run({})
        bounds["candidate_offers"] = [1, 2]
        self.assertIn("excluded", run({}))

    def test_operator_construction_counts_overlapping_and_outstanding_reads_once(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["pending_at_construction"]
        history = [dict(requestedUnixMs=a, readUnixMs=b) for a, b in ((1, 10), (8, 13), (20, 25), (22, 30))]
        result = measure(history, 3, [6000, 17000], [-1, 1])
        self.assertEqual(result["before_request_ms"], [4, 17])
        self.assertEqual(result["awaiting_target_ms"], [8, 8])
        self.assertEqual(result["no_pending_ms"], [2, 7])
        self.assertEqual(result["pending_at_construction"], "uncertain")
        self.assertEqual(measure(history, 3, [5000, 12000], [0, 0])["pending_at_construction"], "yes")
        self.assertEqual(measure(history, 3, [14000, 19000], [0, 0])["pending_at_construction"], "no")
        result = measure(history, 3, [26000, 31000], [-1, 1])
        self.assertEqual(result["before_request_ms"], [0, 0])
        self.assertEqual(result["awaiting_target_ms"], [0, 5])
        self.assertEqual(result["no_pending_ms"], [0, 0])
        with self.assertRaisesRegex(ValueError, "incomplete packet"):
            measure(history, 3, [1000, 4000], [-1, 1])

    def test_operator_datagram_history_retains_validation_without_gateway_stamps(self):
        row = dict(index=0, connection=1, lane="wt-datagram", tick="1", preparedUs="9000",
                   bytes=42, requestedUnixMs=15, readUnixMs=25)
        def run(events):
            return AUDIT["datagram_history"]([row], 1, "2", events, [-1, 1], [1, 2])
        self.assertNotIn("pop_ms", run(None)[0])
        with self.assertRaisesRegex(ValueError, "unmatched datagram pop"):
            run({})
        packet = AUDIT["packetization"](self.queue([0, 1]), row, [-1, 1])
        self.assertIsNone(packet["pop_to_send_ms"])
        self.assertEqual(packet["candidate_offers"], [1])
        row["requestedUnixMs"] = 26
        with self.assertRaisesRegex(ValueError, "invalid datagram sequence"):
            run(None)

    def test_operator_age_matches_final_substep_and_separates_repeated_images(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["operator_age"]
        foot = [.2, 0, 0]
        row = dict(name="district-player/2", player=True, tick="5", received=132, foot=foot)
        read = dict(index=0, tick="5", preparedUs="100000", transforms=["1", "2"], connection=1,
                    lane="wt-datagram", requestedUnixMs=90, readUnixMs=130)
        trace = dict(walkFrames=[[140], [190]], walkDisplays=[dict(district=[row]), dict(district=[row])],
                     datagramReads=[read])
        steps = {("2", 1): (91, 5, "Open", [.1, 0, 0]), ("2", 2): (99, 5, "Open", foot),
                 ("2", 3): (122, 6, "Open", [.3, 0, 0])}
        operator = dict(actor="2", restart_800ms=dict(images=[dict(index=i, tick="5") for i in range(2)]))
        key = (7, 5, "state", 0)
        events = {(key, "offer"): (101000, 104000, 100000), (key, "pop"): (103000, 103000, 100000)}
        def run():
            return measure(trace, operator, steps, [-1, 2], "7", 1, events)
        result = run()
        source, = result["sources"]
        self.assertEqual(source["prepare_to_read_ms"], [29, 32])
        self.assertEqual(source["read_to_slot_ms"], 2)
        self.assertEqual(source["offer_to_pop_ms"], 2)
        self.assertEqual(source["pop_to_read_ms"], [26, 29])
        self.assertEqual([r["repeated"] for r in result["images"]], [False, True])
        self.assertEqual(result["images"][1]["prepare_to_draw_ms"], [89, 92])
        events[key, "pop"] = (103000, 103000, 99000)
        with self.assertRaisesRegex(ValueError, "gateway timing"):
            run()
        events.clear()
        self.assertNotIn("pop_to_read_ms", run()["sources"][0])
        row["foot"] = [.1, 0, 0]
        with self.assertRaisesRegex(ValueError, "regional tick"):
            run()
        row["foot"] = foot
        trace["datagramReads"].extend([dict(read, index=1, tick="10", preparedUs="150000", readUnixMs=160),
                                       dict(read, index=2, tick="15", preparedUs="190000", readUnixMs=200)])
        trace["walkFrames"].append([215])
        trace["walkDisplays"].append(dict(district=[dict(row, tick="15", received=201, foot=[.3, 0, 0])]))
        operator["restart_800ms"]["images"].append(dict(index=2, tick="15"))
        trace["heldFrames"] = [dict(at=165)]
        self.assertEqual(run()["intermediate"], [dict(tick=10, read=1, next_tick=15, read_gap_ms=40, draws=[1], holds=1)])
        trace["datagramReads"][1]["readUnixMs"] = 200
        self.assertEqual(run()["intermediate"][0]["draws"], [])
        trace["datagramReads"].append(dict(read, index=3))

        with self.assertRaisesRegex(ValueError, "ambiguous operator"):
            run()

    def test_operator_motion_caps_age_and_resets_at_turn_stop_gap_and_absence(self):
        replay = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["operator_motion"]
        def sample(tick, at, x):
            return dict(district=[dict(player=True, name="district-player/2", tick=str(tick),
                                       foot=[x, 1, 0], received=at)])
        rows = [sample(1, 0, 0), sample(6, 160, .2), sample(6, 160, .2), sample(11, 330, .3),
                sample(16, 490, .2), sample(21, 660, .1), sample(26, 830, .1), sample(37, 1200, .3),
                {}, sample(42, 1360, .4), sample(43, 1400, 2)]
        trace = dict(walkFrames=[[t] for t in (0, 185, 310, 340, 500, 670, 840, 1220, 1240, 1370, 1410)],
                     walkDisplays=rows)
        result = replay(trace, "2")
        self.assertNotIn(8, result)
        self.assertEqual([r["reason"] for r in result.values()],
                         ["baseline", "moving", "moving", "braking", "turn", "moving", "stop", "gap", "baseline", "gap"])
        self.assertAlmostEqual(result[1]["age"][0], .23)
        self.assertAlmostEqual(result[2]["age"][0], .32)
        self.assertAlmostEqual(result[1]["guarded"][0], .2999)
        self.assertEqual(result[3]["guarded"], [.3, 1, 0])
        self.assertAlmostEqual(result[5]["lead"][0], .04)
        for i in (0, 4, 6, 7, 9, 10):
            for mode in ("age", "lead", "guarded"):
                self.assertEqual(result[i][mode], rows[i]["district"][0]["foot"])
        rows[2] = sample(6, 161, .2)
        with self.assertRaisesRegex(ValueError, "changed repeated"):
            replay(trace, "2")
        rows[2] = sample(7, 311, .2)
        with self.assertRaisesRegex(ValueError, "invalid operator motion"):
            replay(trace, "2")
        rows[2] = sample(5, 200, .2)
        with self.assertRaisesRegex(ValueError, "unordered operator"):
            replay(trace, "2")

    def test_moving_operator_checks_keys_session_and_submitted_positions(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["moving_operator"]
        keys = [dict(code=code, name=name, trusted=True, target="walk", atUnixMs=at)
                for code, name, at in (("KeyW", "keydown", 5), ("KeyW", "keyup", 15),
                                        ("KeyS", "keydown", 100), ("KeyS", "keyup", 900))]
        client = dict(movingOperator=dict(actor="2", keys=keys), actor="1", sessions=dict(operator="8"),
                      markers=[dict(operator=dict(actor="2", session="8"))], presses=[dict(downAtUnixMs=50)])
        frames = [[t, t+1, t+2] for t in (10, 30, 120, 150)]
        samples = []
        steps = {}
        for i, f in enumerate(frames):
            foot = [i*.25, 0, 0]
            samples.append(dict(foot=list(foot), district=[dict(player=True, name="district-player/2", foot=foot,
                                               tick=str(i), received=f[0]-1)]))
            steps["2", i] = (f[0]-2, i, "Open", list(foot))
        trace = dict(walkFrames=frames, walkDisplays=samples, states=[dict(source="observe", revision="2", atUnixMs=0),
            dict(source="observe", revision="4", previous=dict(revision="3"), open=False, atUnixMs=140)])
        timing = dict(presented=[dict(index=i, display_us=1000*(f[0]+10)) for i, f in enumerate(frames)],
                      offset_us=0, spread_us=100)
        def run():
            return measure(trace, timing, client, steps, [-1, 1], 100)
        for f in frames:
            f.extend([f[-1]+1, f[-1]+2])
        result = run()
        self.assertEqual(result["closing"]["jump_m"], .25)
        self.assertEqual(result["closing"]["interval_ms"], 30)
        trace["states"][1]["open"] = True
        with self.assertRaisesRegex(ValueError, "unlinked closing"):
            run()
        trace["states"][1]["open"] = False
        self.assertEqual(result["restart_800ms"]["changes"], 1)
        self.assertEqual(result["restart_800ms"]["display_error_m"][1]["max"], 0)
        timing["presented"][2]["display_us"] = 148000
        self.assertEqual([r["max"] for r in run()["restart_800ms"]["display_error_m"]], [0, .25])
        restart = run()["restart_800ms"]
        self.assertEqual([r["index"] for r in restart["images"]], [2, 3])
        self.assertEqual(restart["images"][0]["display_m"], [0, .25])
        self.assertEqual(restart["images"][0]["completion_m"], [0, 0])
        self.assertEqual([r["max"] for r in restart["receipt_error_m"]], [0, .25])
        # Reusing a tick keeps its original receipt and scores both images.
        original = samples[-1]["district"]
        samples[-1]["district"] = samples[2]["district"]
        repeated = run()["restart_800ms"]
        self.assertEqual(repeated["changes"], 0)
        self.assertEqual(repeated["images"][1]["receipt_to_draw_ms"], 31)
        self.assertEqual(repeated["images"][1]["draw_m"], [.25, .25])
        self.assertEqual(repeated["images"][1]["receipt_m"], [0, .25])
        self.assertEqual(repeated["draw_error_m"][0]["p95"], .25)
        self.assertEqual(repeated["images"][0]["fresh_draw_m"], [0, .25])
        self.assertEqual(repeated["images"][1]["fresh_draw_m"], [0, 0])
        self.assertEqual(repeated["images"][1]["fresh_completion_m"], [0, 0])
        # A reversal makes an older foot more accurate at presentation.
        steps["2", 4] = (155, 4, "Open", [.5, 0, 0])
        steps["2", 5] = (170, 5, "Open", [1, 0, 0])
        reversal = run()["restart_800ms"]["images"][1]
        self.assertEqual(reversal["display_m"], [0, 0])
        self.assertEqual(reversal["fresh_completion_m"], [.25, .25])
        del steps["2", 4], steps["2", 5]
        samples[-1]["district"] = original
        link = timing["presented"][2]
        link.update(mark_us=123000, pipeline=dict(to_submit_us=1000, submit_us=124000, receive_us=2000,
                                                wait_draw_us=3000, draw_us=4000, swap_us=15000))
        image = run()["restart_800ms"]["images"][0]
        self.assertEqual(sum(image["pipeline_ms"].values()), image["completion_to_display_ms"])
        self.assertEqual(image["pipeline_ms"]["swap"], 15)
        partial = run()["restart_800ms"]
        self.assertEqual(partial["swap_excluded"], "missing swap timing")
        self.assertNotIn("swap", partial["motion"][0])
        last = timing["presented"][3]
        last.update(mark_us=153000, pipeline=dict(to_submit_us=1000, submit_us=154000, receive_us=1000,
                                                 wait_draw_us=1000, draw_us=1000, swap_us=3000))
        motion = run()["restart_800ms"]["motion"]
        self.assertEqual(motion[0]["held_m"], [0, .25])
        ages = motion[0]["source_ages"]
        self.assertEqual([r["ticks"] for r in ages], [0, 1, 2, 3])
        self.assertEqual(ages[0]["display_m"], [0, .25])
        self.assertEqual(ages[0]["completion_m"], [0, 0])
        self.assertEqual(ages[1]["swap_m"], [.25, .25])
        self.assertEqual(ages[3]["completion_m"], [.5, .5])
        self.assertNotIn("swap_m", partial["motion"][0]["source_ages"][0])
        for stage in ("completion", "swap"):
            self.assertEqual(motion[0][stage], dict(held_m=[0, 0], age_m=[0, 0], lead_m=[0, 0], guarded_m=[0, 0]))
        # The same advance can help at presentation and overshoot at completion.
        samples[2]["district"][0].update(tick="6", foot=[.35, 0, 0])
        samples[3]["district"][0]["tick"] = "7"
        steps["2", 2][3][0] = .35
        previous = steps["2", 3]
        steps["2", 3] = (140, 3, "Open", [.75, 0, 0])
        projected = run()["restart_800ms"]["motion"][0]
        self.assertAlmostEqual(projected["lead_m"][0], .34)
        self.assertAlmostEqual(projected["swap"]["lead_m"][0], .06)
        self.assertAlmostEqual(projected["completion"]["age_m"][0], .0006)
        self.assertEqual(projected["swap"]["held_m"], [0, 0])
        steps["2", 3] = previous
        steps["2", 2][3][0] = .5
        samples[2]["district"][0].update(tick="2", foot=[.5, 0, 0])
        samples[3]["district"][0]["tick"] = "3"
        del last["pipeline"]
        link["pipeline"]["swap_us"] -= 1
        with self.assertRaisesRegex(ValueError, "incomplete operator pipeline"):
            run()
        del link["pipeline"]
        timing["presented"][2]["display_us"] = 130000
        self.assertEqual(result["returning"]["regional_displacement_m"], .25)
        self.assertEqual(result["stopped"]["receipt_to_display_ms"]["median"], 11)
        keys[-1]["trusted"] = False
        with self.assertRaisesRegex(ValueError, "operator movement"):
            run()
        keys[-1]["trusted"] = True
        samples[-1]["district"][0]["foot"][0] = 4
        with self.assertRaisesRegex(ValueError, "operator translation"):
            run()
        client["sessions"]["operator"] = "9"
        with self.assertRaisesRegex(ValueError, "wrong moving operator"):
            run()

    def test_district_motion_uses_consecutive_draws_and_actual_display(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["district_freshness"]
        frames = [[t, t+1, t+2] for t in (10, 30, 60, 90, 110)]
        links = [dict(index=i, display_us=1000*(f[0]+15)) for i, f in enumerate(frames)]
        timing = dict(presented=links, offset_us=1000, spread_us=100)
        actor = dict(name="district-passer/12", player=False, received=9, tick="5", foot=[1, 2, 3])
        moved = dict(actor, foot=[1.05, 2, 3], tick="6", received=55)
        samples = [dict(district=[actor]), dict(district=[actor]), dict(district=[moved]), {}, dict(district=[actor])]
        trace = dict(walkFrames=frames, walkDisplays=samples, states=[dict(source="observe", revision="2",
                     open=False, atUnixMs=5)])
        result = measure(trace, timing, 120)
        self.assertEqual(result["players"]["changes"], 0)
        self.assertEqual(result["passers"]["changes"], 1)
        self.assertEqual(result["passers"]["receipt_to_display_ms"]["max"], 21)
        self.assertEqual(result["passers"]["receipt_to_callback_ms"]["max"], 5)
        self.assertEqual(result["passers"]["work_ms"]["max"], 2)
        self.assertEqual(result["passers"]["completion_to_display_ms"]["max"], 14)
        self.assertEqual(result["passers"]["display_interval_ms"]["max"], 30)
        moved["tick"] = "5"
        with self.assertRaisesRegex(ValueError, "unordered district"):
            measure(trace, timing, 120)
        samples[0]["district"].append(actor)
        with self.assertRaisesRegex(ValueError, "unmatched district"):
            measure(trace, timing, 120)

    def test_idle_pairs_match_assets_and_identify_earlier_page_versions(self):
        compare = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["compare_idle"]
        with TemporaryDirectory() as tmp:
            folders = [Path(tmp)/str(i) for i in range(4)]
            configs = {}
            for i, folder in enumerate(folders):
                folder.mkdir()
                (folder/"network.json").write_text(json.dumps(dict(start_ns=10*i, probe_end_ns=10*i+5,
                    served_assets={"/route/walk-restart-view.js": "reserve", "/route/district-walkers.js": "models"}, probe_sha256="probe")))
                configs[folder] = dict(district={}, live_approach={"draws": 3}, live_restart={"displays": 5},
                    pre_cut={}, corrected={}, buffers=dict(full=[427, 252], quality="motion", restart_800ms={}))
                if i in (1, 2):
                    configs[folder]["idle_approach"] = dict(skipped=5)

            def setup(folder):
                return {}, {"client": "old" if folder == folders[0] else "new"}

            with patch.dict(compare.__globals__, camera_inputs=setup, visit=lambda folder, **kw: configs[folder]):
                self.assertFalse(compare(folders, ())["same_first_scripts"])
                self.assertTrue(compare(folders[2:], ())["same_first_scripts"])
                with self.assertRaisesRegex(ValueError, "page scripts"):
                    compare(folders[:2], ())
                with self.assertRaisesRegex(ValueError, "opposing"):
                    compare(folders[1:3], ())
                with self.assertRaisesRegex(ValueError, "overlapping"):
                    compare(folders[2:]+folders[:2], ())
                with self.assertRaisesRegex(ValueError, "all three"):
                    compare(folders[1:], ())
                configs[folders[2]]["idle_approach"]["interval_ms"] = 50
                self.assertEqual(len(compare(folders[1:], ())["visits"]), 3)
                with self.assertRaisesRegex(ValueError, "opposing"):
                    compare(folders, ())
                configs[folders[2]]["idle_approach"]["skipped"] = 0
                with self.assertRaisesRegex(ValueError, "no verified"):
                    compare(folders, ())

    def test_idle_approach_charges_held_image_and_rejects_late_or_rotated_skip(self):
        check = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["idle_approach"]
        common = dict(actor="1", session="2", generation=3, realm="page")
        zero = [0, 0, 0]
        state = dict(common, open=False, revision="2", ownerEpoch="1", source="observe", atUnixMs=5)
        ack = dict(common, after=zero, window=dict(ordinal=1, applied="8", pending=0, draining=False))
        base = dict(applied="8", open=False, revision="2", ownerEpoch="1", available=True,
                    stable=True, grounded=True, pending=0, ordinal=1, foot=zero, offset=zero, yaw=1, pitch=0)
        rows = [dict(base, at=10, index=0, skipped=False),
                dict(base, at=30, index=1, skipped=True), dict(base, at=80, index=1, skipped=True)]
        trace = dict(states=[state], steps=[], acks=[ack], walkDisplays=[dict(ordinal=1), dict(ordinal=2)],
                     walkFrames=[[10, 11, 12, 13, 14], [120, 121, 122, 123, 124]], idleFrames=rows)
        timing = dict(presented=[dict(display_us=50000), dict(display_us=175000)])
        report = check(trace, timing, 115, 200)
        self.assertEqual((report["skipped"], report["skip_intervals"]), (2, 1))
        self.assertEqual(report["first_callback_ms"], 5)
        self.assertEqual(report["display_intervals_ms"]["max"], 125)
        trace["idleSetting"] = "50"
        for row in rows:
            row["interval"] = 50
        with self.assertRaisesRegex(ValueError, "invalid idle skip"):
            check(trace, timing, 115, 200)
        rows[-1]["at"] = 55
        self.assertEqual(check(trace, timing, 115, 200)["interval_ms"], 50)
        rows[-1]["interval"] = 100
        with self.assertRaisesRegex(ValueError, "changed idle interval"):
            check(trace, timing, 115, 200)
        del trace["idleSetting"]
        for row in rows:
            del row["interval"]
        for bad in [dict(at=111), dict(pitch=.1), dict(pending=1), dict(grounded=False), dict(at=117)]:
            rows[-1] = dict(base, at=80, index=1, skipped=True) | bad
            with self.assertRaises(ValueError):
                check(trace, timing, 115, 200)

    def test_closed_reserve_requires_a_linked_stationary_return_before_the_cut(self):
        check = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["live_approach"]
        common = dict(revision="2", open=False, actor="1", session="2", generation=3, realm="page", ownerEpoch="1")
        ack = dict(common, seq="4", accepted=True, doneUnixMs=2, window=dict(pending=0, draining=False))
        steps = [dict(common, seq=str(5+i), before=[0, 0, 0], after=[0, 0, 0], forward=1, right=0, run=False,
                      window=dict(ordinal=i+1), atUnixMs=6+i, doneUnixMs=6+i) for i in range(5)]
        steps[0]["before"] = [-.02, 0, 0]
        samples = [dict(foot=[0, 0, 0], ordinary=[0, 0, 0], buffer=dict(enabled=True), ordinal=i,
                        approach=dict(caught=i == 5, stopped=False, base="4")) for i in (1, 5)]
        trace = dict(walkDisplays=samples, walkFrames=[[6, 7, 7.5], [10, 11, 12]], acks=[ack], steps=steps)
        timing = dict(presented=[dict(index=0, display_us=9000), dict(index=1, display_us=14000)],
                      spread_us=500, offset_us=0)
        report = check(trace, timing, 5, 20, [-1, 1], 40)
        self.assertEqual(report["caught_before_cut_ms"], [4.5, 7.5])
        first = timing["presented"][0]
        first.update(mark_us=8000, pipeline=dict(to_submit_us=100, receive_us=200,
                                                 wait_draw_us=300, draw_us=100, swap_us=300))
        report = check(trace, timing, 5, 20, [-1, 1], 40)
        self.assertAlmostEqual(sum(report["first_pipeline_ms"].values()), 4)
        first["pipeline"]["swap_us"] = 200
        with self.assertRaisesRegex(ValueError, "incomplete first approach"):
            check(trace, timing, 5, 20, [-1, 1], 40)
        first["pipeline"]["swap_us"] = 300
        with self.assertRaisesRegex(ValueError, "before cut"):
            check(trace, timing, 5, 15, [-1, 1], 40)
        steps[-1]["after"] = [.01, 0, 0]
        with self.assertRaisesRegex(ValueError, "still moving"):
            check(trace, timing, 5, 20, [-1, 1], 40)

    def test_projection_slots_keep_spacing_tasks_and_strict_feedback_order(self):
        pack = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["projection_slots"]
        gap = dict(start=0, stamp=0, done=10000, next=100000, release=90000,
                   draw=20000, latest_shift=60000, display=50000)
        self.assertEqual(pack(gap, 10000, []), [20000, 40000, 60000])
        self.assertEqual(pack(gap, 10000, [], feedback=True), [20000])
        self.assertEqual(pack(gap, 10000, [(19000, 22000), (20000, 25000), (35000, 42000)]), [25000, 45000])
        self.assertEqual(pack(dict(gap, release=30000), 10000, []), [])
        self.assertEqual(pack(dict(gap, latest_shift=19999), 10000, []), [])
        self.assertEqual(pack(gap, 10000, [], pipeline=False), [16667, 33334, 50001, 66668])

    def test_projection_events_match_gap_oracle_across_timer_boundaries(self):
        module = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))
        cases, expected, wakes = [], [], []
        delays = [0, 1, 1411, 1412, 4000, 16000, 64000]
        # A first ticket can expire exactly at the next draw. The
        # replacement sees the same send history but a new draw cost.
        for cost, pending, after, delay, release in product(
                (8700, 11111, 11112), (3, 4), (17999, 18000, 18001, 30000),
                (0, 1, 2000, 18000), (100000, 116000, 116001, 130000)):
            starts = [60000, 60000+after, 135000]
            sends = [1000, 25000, 44000, 77000, 96000, 115000]
            calls = [dict(atUnixMs=t/1000, doneUnixMs=t/1000, pending=pending, applied=str(7-pending)) for t in sends]
            samples = [dict(index=0, phase="projected", nowUs=t, foot=[0, 0, 0]) for t in starts[:2]]
            busy = [(78000, 78000+delay)]
            gaps = [dict(after=i, start=t, stamp=t, done=t+cost, next=starts[i+1], release=release,
                         draw=500, display=t+cost+5000, latest_shift=35000, tasks=busy, page=[])
                    for i, t in enumerate(starts[:2])]
            records = []
            row = module["projection_dispatch"](gaps, samples, [[1, 0, 0]], sends, 0, 11111, True, events=records)
            choice = module["projection_cadence"](row, calls)
            if "slot" in row:
                slot = row["slot"]
                records.append(dict(after=slot["after"], at=slot["at"], work_us=cost, due_us=row["due_us"],
                                    cadence=choice["cadence"],
                                    outcome="veto" if choice["outcome"] == "veto" else "dispatch"))
            expected.append(records)
            _, delayed = module["projection_wakes"](gaps, samples, [[1, 0, 0]], calls, 0, delays)
            wakes.append(delayed)
            cases.append(dict(walkDisplays=samples, sendCalls=calls, steps=[], pageWork=dict(rows=[]),
                              walkFrames=[[t/1000, None, None, None, (t+cost)/1000] for t in starts],
                              timeline=dict(events=[dict(ts=78000, dur=delay, pid=1, tid=2, name="RunTask", ph="X")]),
                              acks=[dict(seq=str(7-pending), accepted=True, ownerEpoch="1",
                                         window=dict(ordinal=1, pending=pending), atUnixMs=0, doneUnixMs=0),
                                    dict(seq="7", accepted=True, window=dict(ordinal=2, pending=0),
                                         atUnixMs=release/1000, doneUnixMs=release/1000)]))
        script = """
            import {projectionEvents,projectionWakes} from './walk-frame-gaps.mjs';
            import {WalkProjectionTimer,WalkProjectionScheduler} from './walk-projection-timer.js';
            let data='';
            for await(const chunk of process.stdin)data+=chunk;
            const {cases,delays}=JSON.parse(data),clock={main:'1:2',offset_us:0,delays};
            console.log(JSON.stringify(cases.map(t=>{
              const opening={head:'7',base:t.acks[0].seq,ordinal:1,path:[[1,0,0]]};
              return [projectionEvents(t,opening,clock,WalkProjectionTimer),
                      projectionWakes(t,opening,clock,WalkProjectionScheduler)];
            })));
        """
        results = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", script], cwd=Path(__file__).parent/"visit/route",
            input=json.dumps(dict(cases=cases, delays=delays)).encode()))
        actual, scheduled = zip(*results)
        for i, (a, b) in enumerate(zip(wakes, scheduled, strict=True)):
            self.assertEqual(a, b, f"projection wake case {i}")
        self.assertEqual({e["outcome"] for rows in actual for e in rows}, {"dispatch", "cancel", "veto"})
        self.assertTrue(any(len(rows) == 2 for rows in actual))
        for i, (a, b) in enumerate(zip(expected, actual, strict=True)):
            self.assertEqual(a, b, f"projection event case {i}")

    def test_scheduler_counts_conflicts_after_deciding_and_keeps_strict_display_deadline(self):
        replay = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["projection_wakes"]
        gap = dict(after=0, start=60000, stamp=60000, done=68700, release=110000, next=120000,
                   draw=500, display=87000, latest_shift=35000, tasks=[], page=[])
        samples = [dict(index=0, foot=[0, 0, 0])]
        calls = [dict(doneUnixMs=t, pending=5) for t in (20, 40, 60, 80)]
        def run(**patch):
            return replay([dict(gap, **patch)], samples, [[1, 0, 0]], calls, 0,
                          [0, 1, 1411, 1412, 1999, 2000, 29000])

        report, records = run()
        self.assertEqual(report["counts"], dict(dispatch=3, veto=3, cancelled=1, idle=0))
        self.assertEqual(report["minimum_display_lead_us"], 589)
        self.assertEqual(report["rejected_fit"], 2)
        self.assertEqual(report["cadence_unsafe"], 1)
        self.assertEqual(report["unsafe"], 0)
        self.assertEqual(report["cancellations"], 1)
        self.assertEqual(report["runs"][0], dict(first_us=0, last_us=1, outcome="dispatch"))
        # Later work changes the score, never the wake or the decision.
        occupied, same = run(page=[(89700, 90000)])
        self.assertEqual(same, records)
        self.assertEqual(occupied["conflicts"]["page"], 2)
        self.assertEqual(occupied["unsafe"], 2)
        late, same = run(display=89000)
        self.assertEqual(same, records)
        self.assertEqual(late["conflicts"]["late"], 3)
        self.assertEqual(late["unsafe"], 3)
        # Delay is applied before the busy period, not after delivery.
        _, shifted = run(tasks=[(80500, 82500)])
        self.assertEqual([x[0]["at"] for x in shifted[:4]], [82500]*4)

    def test_dispatch_cadence_uses_only_completed_calls_and_charges_delivery(self):
        cadence = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["projection_cadence"]
        row = dict(outcome="pending", due_us=61000, cancelled=0, slot=dict(after=3, at=61000, work_us=11000))
        calls = [dict(doneUnixMs=t, pending=4) for t in (0, 20, 42, 60)]
        accepted = cadence(row, calls)
        self.assertEqual(accepted["outcome"], "pending")
        self.assertEqual(accepted["cadence"]["available_us"], 11000)
        self.assertEqual(cadence(row, calls+[dict(doneUnixMs=61.001, pending=0)]), accepted)
        self.assertEqual(cadence(row, calls[1:])["outcome"], "veto")
        self.assertEqual(cadence(row, calls+[dict(doneUnixMs=61, pending=4)])["outcome"], "veto")
        self.assertEqual(cadence(dict(row, slot=dict(row["slot"], at=61001)), calls)["outcome"], "veto")
        calls[-1]["pending"] = 3
        self.assertEqual(cadence(row, calls)["outcome"], "veto")
        calls[-1]["pending"] = 4
        calls[0]["doneUnixMs"] = 3
        self.assertEqual(cadence(row, calls)["outcome"], "veto")
        self.assertEqual(cadence(dict(outcome="idle", cancelled=1), [])["outcome"], "idle")

    def test_projection_wake_host_delay_and_probe_interference(self):
        code = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))
        gap = dict(after=0, start=60000, stamp=60000, done=68700, release=110000, next=120000,
                   draw=500, display=87000, latest_shift=35000, tasks=[(81200, 81600)], page=[(81000, 81300)])
        samples = [dict(index=0, foot=[0, 0, 0])]
        calls = [dict(doneUnixMs=t, pending=5) for t in (20, 40, 60, 80)]
        event = dict(after=0, work_us=8700, due_us=81000, at=81300, last_cycle=4,
                     cadence=dict(pending=5, intervals_us=[20000]*3, available_us=12033),
                     refresh_us=9811, outcome="dispatch")
        mark = dict(pid=1, tid=2, ts=80310, name="osage.projection.0", ph="I")
        timer = dict(pid=1, tid=2, ts=80250, dur=300, name="TimerFire", ph="X")
        task = dict(timer, name="RunTask", ts=80200, dur=400)
        timing = dict(main="1:2", offset_us=1000, spread_us=0)
        def compare(rows, timeline, **patch):
            trace = dict(projectionTimers=dict(events=rows), timeline=dict(events=timeline),
                         walkDisplays=samples, sendCalls=calls)
            return code["compare_projection_wake"](trace, timing, [dict(gap, **patch)], [[1, 0, 0]],
                                                   [0, 1, 2, 300, 301, 29000, 32000])
        events = [mark, timer, task]
        report = compare([event], events)
        self.assertEqual(report["matching_host_delays_us"], [[0, 2], [300, 300]])
        self.assertEqual(report["with_task"]["conflicts"], ["page"])
        self.assertEqual(report["without_task"]["outcome"], "pending")
        self.assertEqual(report["without_task"]["slot"]["display_lead_us"], 1700)
        self.assertEqual(gap["tasks"], [(81200, 81600)])
        future = compare([event], events, tasks=gap["tasks"]+[(81700, 82000)])
        self.assertEqual(future["without_task"]["conflicts"], ["page"])
        self.assertEqual(future["matching_host_delays_us"], report["matching_host_delays_us"])
        self.assertEqual(compare([event], events, page=[(81000, 81400)])["matching_host_delays_us"], [])
        for bad in [[], [mark, task], [mark, timer, task, task], events+[mark],
                    [dict(mark, tid=3), timer, task], [dict(mark, ts=80290), timer, task],
                    [dict(mark, name="osage.projection.1"), timer, task]]:
            with self.assertRaises(ValueError):
                compare([event], bad)
        cancellation = dict(after=0, work_us=8700, due_us=81000, at=110100, last_cycle=4, outcome="cancel")
        self.assertEqual(compare([cancellation], [], tasks=[])["matching_host_delays_us"],
                         [[29000, 29000], [32000, 32000]])
        self.assertIsNone(compare([], []))
        with self.assertRaises(ValueError):
            compare([], events)

    def test_observed_projection_timer(self):
        check = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["check_projection_timer"]
        gaps = [dict(after=0, start=60000, stamp=60000, done=68700, next=90000, release=100000)]
        calls = [dict(cycle=i+1, doneUnixMs=t, pending=8) for i, t in enumerate([0, 20, 40, 80])]
        ticket = dict(after=0, work_us=8700, due_us=81000)
        event = dict(ticket, last_cycle=4, at=81000, outcome="dispatch", refresh_us=10111,
                     cadence=dict(pending=8, intervals_us=[20000, 20000, 40000], available_us=12333))
        def replay(row, cycle=4):
            receipt = dict(version=1, frames=[0], arms=[dict(ticket, cycle=cycle)], events=[row])
            return check(receipt, gaps, [dict(foot=[0, 0, 0], index=0)], [[.3, 0, 0]], calls, [91000])
        self.assertEqual(replay(event)["delay_us"], 0)
        cancel = dict(ticket, last_cycle=4, at=90500, outcome="cancel")
        self.assertEqual(replay(cancel)["cancelled"], 1)
        for bad in [dict(event, at=80999), dict(event, outcome="veto"), dict(event, last_cycle=3),
                    dict(event, work_us=8000), dict(cancel, at=89999), dict(cancel, at=91001)]:
            with self.assertRaises(ValueError):
                replay(bad)
        with self.assertRaises(ValueError):
            replay(event, 3)
        calls[-1]["pending"] = 3
        with self.assertRaises(ValueError):
            replay(event)

    def test_dispatch_decision_is_independent_of_future_work(self):
        module = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))
        timer = module["projection_timer"]
        self.assertEqual(timer(0, 10000, 0, .1, 11111), 16667)
        self.assertIsNone(timer(0, 12000, 0, .1, 11111))
        self.assertIsNone(timer(0, 10000, 0, .00009, 11111))
        self.assertIsNone(timer(0, 10000, 0, .1, 11111, 16666))
        gap = dict(after=0, start=0, stamp=0, done=10000, release=65000, next=50000,
                   draw=2000, display=20000, latest_shift=30000, tasks=[], page=[])
        samples = [dict(foot=[0, 0, 0], index=0)]*2
        def run(*gaps, send=False):
            return module["projection_dispatch"](gaps, samples, [[.1, 0, 0]], [12000, 20000], 100, 11111, send)
        base = run(gap)
        self.assertEqual(base["outcome"], "pending")
        self.assertEqual(base["windows_us"], [[0, 13333]])
        obstacle = run(dict(gap, tasks=[(27000, 28000)]))
        self.assertEqual(obstacle["windows_us"], [[0, 233], [11433, 13333]])
        self.assertEqual(run(dict(gap, display=48232))["windows_us"], [[0, 0]])
        self.assertEqual(run(dict(gap, display=48233))["windows_us"], [])
        self.assertEqual(base["slot"]["at"], 16667)
        self.assertEqual(run(gap, send=True)["slot"]["at"], 21000)
        # Later tasks, next frame and display deadlines must never move
        # a dispatch to another gap, even if it would score better there.
        future = dict(gap, tasks=[(20000, 24000)], next=30000, latest_shift=15000, release=26000)
        failed = run(future, dict(gap, after=1))
        self.assertEqual(failed["slot"]["at"], base["slot"]["at"])
        self.assertEqual(failed["conflicts"], ["page", "next", "release", "pipeline"])
        self.assertEqual(run(dict(gap, display=48233))["outcome"], "late")
        busy = run(dict(gap, tasks=[(16000, 19000), (18500, 22000)]))
        self.assertEqual(busy["slot"]["at"], 22000)
        self.assertEqual(busy["conflicts"], ["page"])
        stale = run(dict(gap, next=16667), dict(gap, after=1))
        self.assertEqual(stale["cancelled"], 1)
        records = []
        module["projection_dispatch"]([dict(gap, next=21000)], samples, [[.1, 0, 0]], [20000],
                                      100, 11111, True, events=records)
        self.assertEqual(records, [dict(after=0, work_us=10000, due_us=21000, at=21000, outcome="cancel")])
        self.assertEqual(stale["slot"]["after"], 1)
        self.assertEqual(run(dict(gap, release=16667))["outcome"], "idle")

    def test_projection_prefixes_split_at_strict_display_deadlines(self):
        prefixes = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["projection_prefixes"]
        leads = [5, 1, -1]
        self.assertEqual(prefixes(leads, range(-2, 3), 2), {2: [-2], 1: [-1, 0], 0: [1, 2]})
        self.assertEqual(prefixes(leads, [None], 2), {0: [None]})
        self.assertEqual(prefixes([0], [None], 0), {})

    def test_same_capacity_keeps_both_visible_prefixes(self):
        pack = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["pack_projection_gaps"]
        gaps = [dict(after=i, start=t, stamp=t, next=t+50000, done=t+10000, release=70000,
                     draw=1000, latest_shift=16667, display=t+20000, page=[], tasks=[])
                for i, t in enumerate((0, 50000))]
        profiles = {}
        pack(gaps, 1, 1, profiles=profiles, leads=[50000, 0])
        self.assertEqual(len(profiles["best"]["presented"]), 1)
        for mode, expected in (("guarded", {(0, None)}), ("best", {(0, 0), (1, -1)})):
            plans = profiles[mode]["visible"]
            for count in (0, 1):
                self.assertEqual({(p["last"], p["shift_us"]) for p in plans if len(p["slots"]) == count},
                                 expected)

    def test_projection_visibility_excludes_original_at_release(self):
        visible = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["projection_visible"]
        def foot(x):
            return [x, 0, 0]
        trace = dict(walkDisplays=[dict(foot=foot(0)), {}, dict(index=1, ordinary=foot(5))],
                     walkFrames=[[0], [1], [4]], acks=[dict(accepted=True, seq="7", window=dict(pending=0), atUnixMs=6)])
        timing = dict(spread_us=10, offset_us=90, presented=[dict(display_us=x) for x in (100, 2000, 5900)])
        def run(mode, lead=None):
            slots = [] if lead is None else [dict(after=1, at=3000, display_lead_us=lead)]
            copies = [] if not slots else [dict(after=1, at=3000, foot=foot(3))]
            choice = dict(shift_us=None, slots=slots, replay=dict(inserted=copies, originals=[foot(1), foot(4)]))
            return visible(trace, timing, dict(head="7", path=[foot(0), foot(4)]), dict(first=1, last=2), mode, choice)
        self.assertEqual(run("guarded")["index"], 1)
        self.assertEqual(run("best")["index"], 2)
        row = run("guarded", 1900)
        self.assertEqual(row["inserted_at_us"], 3000)
        self.assertEqual((row["target_gap_m"], row["ordinary_gap_m"]), (1, 2))
        with self.assertRaisesRegex(ValueError, "inconsistent projection display"):
            run("guarded", 1920)
        timing["presented"][1]["display_us"] = 5900
        self.assertEqual(run("guarded")["index"], 0)

    def test_projection_profiles_match_exhaustive_common_shifts(self):
        profiles = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["projection_profiles"]

        def pack(delta, fraction, *, feedback):
            limits = (900, 350) if delta < 0 else (400, 800)
            return [dict(after=i+3) for i, limit in enumerate(limits)
                    if fraction <= limit and not (feedback and delta < 0 and i == 1)]

        for feedback in (True, False):
            plans = profiles(pack, [-1, 1], 3, 2, feedback)
            for plan in plans:
                self.assertEqual(plan["slots"], pack(plan["shift_us"], plan["permille"], feedback=feedback))
            for required in ({3}, {4}, {3, 4}):
                expected = max(f for f in range(1, 1001) for d in (-1, 1)
                               if required <= {s["after"] for s in pack(d, f, feedback=feedback)})
                actual = max(p["permille"] for p in plans if required <= {s["after"] for s in p["slots"]})
                self.assertEqual(actual, expected)

    def test_projection_capacity_uses_one_alignment_for_all_gaps(self):
        pack = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["pack_projection_gaps"]
        def gap(i, task):
            start = i*50000
            return dict(after=i, start=start, stamp=start, next=start+50000, done=start+10000,
                        release=120000, draw=1000, latest_shift=16667, display=start+20000, renderer_us=5000,
                        known_target_us=9900, page=[], tasks=[(start+task[0], start+task[1])])
        # Only the start at +16667 is legal. The first gap needs a positive
        # clock shift, the second a negative one. They cannot both fit.
        gaps = [gap(0, (26567, 31000)), gap(1, (11000, 16767))]
        profiles = {}
        result = pack(gaps, 100, 2, profiles=profiles)
        self.assertFalse(any(len(p["slots"]) >= 2 for p in profiles["guarded"]["completed"]))
        self.assertEqual(max(p["permille"] for p in profiles["best"]["completed"]
                             if len(p["slots"]) == 2), 980)
        self.assertEqual(len(result["compositor_only"]), 2)
        self.assertEqual(len(result["best"]["joint"]), 1)
        self.assertEqual(result["best"]["max_work_permille"], 980)
        self.assertEqual(result["best"]["threshold_shift_us"], -100)
        self.assertEqual(result["guarded"]["joint"], [])
        self.assertIsNone(result["guarded"]["max_work_permille"])
        renderer = result["guarded"]["renderer_only"]["slots"]
        self.assertEqual(len(renderer), 1)
        self.assertEqual((renderer[0]["work_us"], renderer[0]["display_lead_us"]), (5000, 83233))
        self.assertEqual(len(result["best"]["renderer_only"]["slots"]), 2)
        self.assertEqual(len(result["best"]["known_target"]["slots"]), 1)
        self.assertEqual(result["guarded"]["known_target"]["slots"], [])

    def test_projection_pose_cost_retains_players_switches_and_rendering(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["projection_pose_cost"]
        rigs = dict(passers=dict(actors=1, eligible=1, deferred=0, evaluations=1),
                    players=dict(actors=1, eligible=0, deferred=0, evaluations=1))
        samples = dict(passers=[["Walk_Loop", .2, 0, 2]], players=[["Idle_Loop", .1, 1, .5]])
        r = dict(start=10, rigs=rigs, poseSamples=samples, poseMs=dict(passers=2, players=.5),
                 clipSwitch=dict(count=1, ms=.25), setup=dict(entry=4, camera=4, audio=5, conditions=5,
                                                             tag=6, district=9))
        trace = dict(animationMode="far-20hz-offscreen", walkDisplays=[dict(renderer=r)], walkFrames=[[0, 4]])
        gap = dict(start=0, done=20000, known_target_us=17000, renderer_us=9000)
        costs = measure(trace, 0, gap)
        self.assertEqual((costs["copy_us"], costs["player_us"], costs["path_us"]), (15000, 500, 3000))
        self.assertTrue(costs["fresh_eligible"])
        self.assertEqual((costs["clock_span_us"], costs["latest_clock_us"]), (250, 6250))
        rigs["passers"]["eligible"] = 0
        self.assertFalse(measure(trace, 0, gap)["fresh_eligible"])
        with self.assertRaisesRegex(ValueError, "invalid projected passer cost"):
            measure(trace, 0, dict(gap, renderer_us=16000))
        samples["passers"][0][-1] = 3
        with self.assertRaisesRegex(ValueError, "pose sample time mismatch"):
            measure(trace, 0, gap)

    def test_projection_pose_deadline_depends_on_actual_start_and_prior_district_span(self):
        pack = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["pack_projection_gaps"]
        poses = dict(active_us=2000, clock_span_us=1000, latest_clock_us=6000, path_us=3000, fresh_eligible=True)
        def run(at):
            gap = dict(after=1, start=0, stamp=0, done=20000, next=80000, release=90000,
                       draw=1000, latest_shift=60000, display=23000, known_target_us=17000, reuse_us=15000, renderer_us=9000, poses=poses,
                       tasks=[], page=[(20000, at)])
            return pack([gap], 0, 1)["guarded"]
        early = run(51000)
        self.assertEqual(early["short"]["slots"][0]["district_age_us"], [47000, 49000])
        tied = run(52000)
        self.assertEqual(tied["short"]["slots"], [])
        self.assertEqual(len(tied["possibly_short"]["slots"]), 1)
        late = run(57000)
        self.assertEqual(len(late["free_passers"]["slots"]), 1)
        self.assertEqual(late["possibly_short"]["slots"], [])
        self.assertEqual(late["free_passers"]["slots"][0]["at_entry"]["max_work_us"], 0)
        poses["fresh_eligible"] = False
        self.assertEqual(run(51000)["short"]["slots"], [])

    def test_projection_deadline_limits_entry_and_preserves_task_alignment(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["projection_deadline"]
        gap = dict(start=0, stamp=0, done=18000, next=100000, release=100000,
                   draw=1000, latest_shift=70000, renderer_us=9000, poses=dict(latest_clock_us=5000),
                   page=[(18000, 49000)], tasks=[(57000, 58000)])
        guarded = measure(gap, [None], 100)
        self.assertEqual((guarded["at"], guarded["max_work_us"]), (49000, 7900))
        best = measure(gap, range(-100, 101), 100)
        self.assertEqual((best["at"], best["max_work_us"], best["shift_us"]), (49000, 8100, 100))
        self.assertLess(best["max_work_us"], best["renderer_us"])
        fresh = measure(gap, [None], 100, reuse=False)
        self.assertEqual((fresh["at"], fresh["max_work_us"]), (58100, 41899))

    def test_projection_preparation_separates_pose_notice_and_callback_room(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["projection_preparation"]
        actor = dict(actor="1", session="2", ownerEpoch="3", generation=4, realm="r")
        ack = dict(**actor, accepted=True, seq="11", headSeq="18", admittedThrough="16", doneUnixMs=9,
                   window=dict(ordinal=4, pending=7, draining=True, resumeAt=0))
        future = dict(ack, admittedThrough="18", window=dict(ack["window"], ordinal=6), doneUnixMs=11)
        notice = dict(actor="1", session="2", epoch="3", revision="3", applied="10", restart="11", tail="18", at=8)
        opening = dict(base="10", head="18", path=[[i*.02, 0, 0] for i in range(9)])
        sample = dict(index=2, ordinal=5, nowUs=10000, foot=[0, 0, 0], receipt=8)
        following = dict(index=6, cap_m=4*1.4/60)
        trace = dict(states=[dict(**actor, source="observe", revision="3", open=True, available=True)],
                     walkDisplays=[sample, following], privateOpenings=[notice], acks=[ack, future],
                     openingPaths=[dict(index=0, to=2), dict(index=1, handler="draw", start=20, end=22, to=6)])
        gap = dict(after=0, done=11000, next=20000, tasks=[(19100, 20200)], page=[])
        def row():
            return measure(trace, opening, [gap, {}], 100)["rows"][0]
        self.assertTrue(row()["fits"])
        gap["tasks"][0] = (19099, 20200)
        self.assertTrue(row()["hit"])
        self.assertFalse(row()["fits"])
        following["index"] = 7
        self.assertTrue(row()["admitted"])
        self.assertFalse(row()["hit"])
        del sample["receipt"]
        self.assertFalse(row()["admitted"])
        self.assertEqual(row()["pose"], 6)
        ack["doneUnixMs"] = 10.1
        with self.assertRaisesRegex(ValueError, "preparation admission"):
            row()

    def test_projection_deficit_uses_last_target_and_each_recorded_allowance(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["projection_deficit"]
        def foot(x):
            return [x, 0, 0]
        opening = dict(base="7", head="10", path=[foot(x) for x in (0, .02, .04, .06)])
        draws = [dict(foot=foot(-.2)),
                 dict(phase="projected", foot=foot(-.12), cap_m=.08, index=1),
                 dict(phase="projected", foot=foot(-.06), cap_m=.06, index=2, ordinary=foot(.05)),
                 dict(phase="joined", foot=foot(.05))]
        report = measure(draws, opening)
        self.assertAlmostEqual(report["minimum_gap_m"], .1098)
        self.assertAlmostEqual(report["ordinary_gap_m"], .11)
        self.assertAlmostEqual(report["target_gap_m"], .1)
        self.assertAlmostEqual(report["target_to_ordinary_m"], .01)
        self.assertEqual(report["extra_draws_lower_bound"], 2)
        for bad in (dict(index=4), dict(cap_m=.05), dict(cap_m=.12)):
            with self.assertRaisesRegex(ValueError, "invalid projected travel"):
                measure(draws[:2]+[dict(draws[2], **bad)], opening)
        with self.assertRaisesRegex(ValueError, "incomplete projection"):
            measure(draws[1:], opening)

    def test_return_batch_slots_use_send_completion_and_one_shared_clock(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["return_batch_slots"]
        def event(name, start, duration, thread=2):
            return dict(pid=1, tid=thread, ph="X", name=name, ts=start, dur=duration)
        events = [event("FireAnimationFrame", 19000, 3000), event("RunTask", 3000, 4000),
                  event("RunTask", 9000, 2000), event("RunTask", 6000, 6000, 3)]
        trace = dict(timeline=dict(events=events), walkFrames=[[0, 1, 2], [20, 21, 22]],
                     walkDisplays=[{}, dict(renderer=dict(start=21, end=21.5))])
        timing = dict(main="1:2", offset_us=1000, spread_us=100, presented=[{}, dict(mark_us=20000)])
        batches = [dict(seq=["1", "2"], at_ms=1, done_ms=3), dict(seq=["3"], at_ms=11, done_ms=13)]
        report = measure(trace, timing, 1, batches)
        slot, = report["slots"]
        self.assertEqual((report["callback_ms"], report["renderer_ms"]), (3, .5))
        self.assertEqual((slot["after"], slot["before"], slot["elapsed_ms"]), ("2", "3", 8))
        self.assertEqual((slot["longest_ms"], slot["best_ms"], slot["fits"]), (1.8, 2, False))
        events[0]["dur"] = 2000
        self.assertTrue(measure(trace, timing, 1, batches)["slots"][0]["fits"])
        with self.assertRaisesRegex(ValueError, "overlapping target"):
            measure(trace, timing, 1, batches[::-1])
        events.pop(0)
        self.assertIn("excluded", measure(trace, timing, 1, batches))

    def test_ordinary_sources_separate_new_steps_replayed_steps_and_prior_offset(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["ordinary_sources"]
        identity = dict(actor="7", generation=1, session="2", realm="page")
        def event(n, x, y, seq, applied, pending, **kw):
            return dict(identity, ownerEpoch="8", seq=str(seq), atUnixMs=2*n, doneUnixMs=2*n+1,
                        window=dict(ordinal=n, applied=str(applied), pending=pending),
                        before=[x, 0, 0], after=[y, 0, 0], **kw)
        events = {1: event(1, 0, 0, 9, 8, 1),
                  2: event(2, 0, .02, 10, 8, 2),
                  3: event(3, .02, .014, 9, 9, 1, accepted=True, previousApplied="8", headSeq="10", replayCount=1),
                  4: event(4, .014, .014, 9, 9, 1, accepted=False, previousApplied="9", headSeq="10", replayCount=0),
                  5: event(5, .014, .034, 11, 9, 2)}
        def call(at, applied):
            return dict(identity, applied=str(applied), pending=2, atUnixMs=at+1, doneUnixMs=at+1.5,
                        timer=dict(source="interval", atUnixMs=at))
        trace = dict(walkDisplays=[dict(ordinal=1, ordinary=[-.01, 0, 0]),
                                   dict(ordinal=5, ordinary=[.032, 0, 0], seconds=math.log(2)/12)],
                     walkFrames=[[3, 3, 4], [11, 12, 13]], sendCalls=[call(4, 8), call(10, 9)])
        result = measure(trace, 1, events)
        self.assertEqual([x["seq"] for x in result["batches"]], [["10"], ["11"]])
        self.assertEqual((result["acknowledgements"], result["ignored"], result["replayed"]), (["9"], ["9"], 1))
        self.assertAlmostEqual(result["along_m"]["steps"], .04)
        self.assertAlmostEqual(result["along_m"]["reconciliation"], -.003)
        self.assertAlmostEqual(result["along_m"]["prior_offset"], .005)
        self.assertAlmostEqual(sum(result["along_m"].values()), .042)
        trace["walkDisplays"][1]["seconds"] = 0
        self.assertEqual(measure(trace, 1, events)["excluded"], "ordinary display mismatch")
        with self.assertRaisesRegex(ValueError, "ambiguous target timer"):
            measure(dict(trace, sendCalls=trace["sendCalls"][:1]), 1, events)
        for i, change in [(2, dict(seq="12")), (3, dict(replayCount=0)), (4, dict(after=[0, 0, 0])),
                          (5, dict(actor="5")), (5, dict(atUnixMs=5)), (5, dict(before=[0, 1, 0]))]:
            with self.assertRaises(ValueError):
                measure(trace, 1, {**events, i: dict(events[i], **change)})

    def test_first_resumed_input_can_precede_the_reserve(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["resumed_pipeline"]
        step = dict(seq="42", window=dict(ordinal=7), doneUnixMs=10)
        frames = [[0, 1, 2], [10, 11, 12], [15, 16, 17]]
        trace = dict(walkFrames=frames, walkDisplays=[dict(ordinal=6), dict(ordinal=7, phase="joined"),
                                                      dict(ordinal=9)])
        def link(i, mark, wait, swap):
            pipe = dict(submit_us=mark+1000, to_submit_us=1000, receive_us=500,
                        wait_draw_us=wait, draw_us=1000, swap_us=swap)
            return dict(index=i, mark_us=mark, pipeline=pipe, display_us=mark+2500+wait+swap)
        # Displays at 16, 21 and 25 ms. The previous image is still pending
        # at both submissions and occupies only part of the compositor wait.
        links = [link(0, 2000, 0, 11500), link(1, 12000, 3500, 3000), link(2, 17000, 2500, 3000)]
        timing = dict(presented=links, offset_us=0, spread_us=100)
        report = measure(trace, timing, step, 2)
        self.assertEqual((report["first_input_draw"], report["first_reserve_draw"]), (1, 2))
        joined, reserve = report["draws"]
        self.assertEqual(joined["phase"], "joined")
        self.assertEqual(joined["draw_ms"], 1)
        self.assertEqual(joined["wait_before_previous_display_ms"], 2.5)
        self.assertEqual(joined["wait_after_previous_display_ms"], 1)
        self.assertEqual(joined["sensitivity"]["immediate_submit_gain_ms"], 0)
        self.assertEqual(reserve["pending"][0]["index"], 1)
        self.assertEqual(report["chain"]["count"], 3)
        for i, sample in enumerate(trace["walkDisplays"]):
            sample["foot"] = [.08*i, i, 0]
        trace["walkDisplays"][0]["ordinary"] = [0, 1, .05]
        trace["walkDisplays"][1].update(ordinary=[.08, 0, 0], cap_m=.09)
        report = measure(trace, timing, step, 2)
        joined, reserve = report["transition"]
        self.assertAlmostEqual(joined["ordinary_gap_m"], 0)
        gap = joined["return_gap"]
        self.assertAlmostEqual(gap["target_effect_m"], .03)
        self.assertAlmostEqual(gap["target_travel_m"], math.hypot(.08, .05))
        self.assertAlmostEqual(gap["closed_m"], .08)
        self.assertNotIn("return_gap", reserve)
        trace["walkDisplays"][1]["cap_m"] = .01
        with self.assertRaisesRegex(ValueError, "travel cap"):
            measure(trace, timing, step, 2)
        trace["walkDisplays"][1]["cap_m"] = .09
        self.assertEqual(joined["movement_m"], .08)
        self.assertEqual((joined["reserve"], reserve["reserve"], reserve["interval_ms"]), (False, True, 4))
        queued, = report["draws"][1]["pending"]
        self.assertEqual((queued["phase"], queued["movement_m"], queued["skipped_m"]), ("joined", .08, .16))
        trace["walkDisplays"][1]["ordinal"] = 6
        self.assertEqual(len(measure(trace, timing, step, 2)["draws"]), 1)
        step["doneUnixMs"] = 17
        with self.assertRaisesRegex(ValueError, "unmatched resumed input"):
            measure(trace, timing, step, 2)

    def test_resumed_pipeline_submission_after_previous_feedback(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["resumed_pipeline"]
        step = dict(seq="9", window=dict(ordinal=2), doneUnixMs=2)
        trace = dict(walkFrames=[[0, 0, 1], [2, 3, 4]], walkDisplays=[dict(ordinal=1), dict(ordinal=2)],
                     timeline=dict(events=[dict(pid=1, tid=2, name="FireAnimationFrame", ph="X", ts=2000, dur=2300)]))
        pipe = dict(submit_us=6000, to_submit_us=2000, receive_us=500, wait_draw_us=1000,
                    draw_us=500, swap_us=1000)
        links = [dict(index=0, display_us=1800), dict(index=1, mark_us=4000, pipeline=pipe, display_us=9000)]
        timing = dict(main="1:2", presented=links, offset_us=0, spread_us=0)
        row, = measure(trace, timing, step, 1)["draws"]
        self.assertEqual(row["pending"], [])
        self.assertEqual(row["sensitivity"]["immediate_submit_gain_ms"], 2)
        self.assertEqual(row["sensitivity"]["callback_end_to_submit_ms"], 1.7)
        self.assertEqual(row["wait_after_previous_display_ms"], 1)
        del links[1]["pipeline"]
        self.assertIn("excluded", measure(trace, timing, step, 1))

    def test_restart_catch_up_needs_a_linked_return_after_key_release(self):
        check = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["live_restart"]
        rows = [dict(phase="joined", foot=[-.02, 0, 0])]
        for i in range(1, 4):
            rows.append(dict(buffer=dict(enabled=True), foot=[0, 0, 0], ordinary=[.03 if i == 2 else 0, 0, 0],
                             restart=dict(base="7", moving=min(i, 2), stopped=i == 3, caught=i == 3)))
        trace = dict(walkDisplays=rows, walkFrames=[[t, t+1, t+2] for t in (0, 10, 20, 30)],
                     acks=[dict(accepted=True, seq="7", doneUnixMs=2, window=dict(ordinal=1, pending=0))],
                     steps=[dict(seq="8", forward=1, doneUnixMs=6, window=dict(ordinal=2)),
                            dict(seq="9", forward=1, doneUnixMs=16, window=dict(ordinal=3)),
                            dict(seq="10", forward=0, right=0, atUnixMs=26, doneUnixMs=27, window=dict(ordinal=4))])
        links = [dict(index=i, display_us=(i*10+8)*1000) for i in range(4)]
        timing = dict(presented=links, offset_us=0, spread_us=100)
        report = check(trace, timing, "7", 25)
        self.assertEqual(report["first_step_from_empty_ms"], 4)
        self.assertEqual(report["first_display_from_step_ms"], 12)
        self.assertEqual(report["displays_before_key_up"], [1, 1])
        for stamp, expected in [(24899, [2, 2]), (24900, [1, 2]), (25100, [1, 1])]:
            links[2]["display_us"] = stamp
            self.assertEqual(check(trace, timing, "7", 25)["displays_before_key_up"], expected)
        links[2]["display_us"] = 25000
        trace["walkFrames"][2][2] = 25
        self.assertEqual(check(trace, timing, "7", 25)["displays_before_key_up"], [1, 1])
        trace["walkFrames"][2][2] = 26
        with self.assertRaisesRegex(ValueError, "before completion"):
            check(trace, timing, "7", 25)
        links[2]["display_us"] = 28000
        with patch.dict(check.__globals__, resumed_pipeline=lambda *args: dict(transition=[
                dict(index=0, phase="returning"), dict(index=1, phase="joined"), dict(index=2, phase=None)])):
            early = dict(phase="returning", foot=[-.04, 0, 0])
            copy = dict(trace, walkDisplays=[early, *rows], walkFrames=[[0, 1, 2], [6, 7, 8], *trace["walkFrames"][1:]])
            shown = [dict(index=i, display_us=stamp) for i, stamp in enumerate((7000, 9000, 18000, 28000, 38000))]
            phases = check(copy, dict(timing, presented=shown), "7", 25)["resumed_pipeline"]["before_key_up"]
            self.assertEqual(phases, dict(returning=[1, 1], joined=[1, 1]))
        self.assertEqual(report["max_gap_m"], .03)
        self.assertEqual(report["caught_display_from_key_up_ms"], 13)
        rows[-1]["foot"][0] = .01
        with self.assertRaisesRegex(ValueError, "catch-up"):
            check(trace, timing, "7", 25)
        del links[2]["display_us"]
        with self.assertRaisesRegex(ValueError, "unlinked"):
            check(trace, timing, "7", 25)

    def test_motion_repeat_requires_matching_inputs_and_reversed_order(self):
        compare = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["compare_motion"]
        with TemporaryDirectory() as tmp:
            folders = [Path(tmp)/str(i) for i in range(4)]
            configs = {}
            for i, folder in enumerate(folders):
                folder.mkdir()
                (folder/"network.json").write_text(json.dumps(dict(start_ns=10*i, probe_end_ns=10*i+5,
                                                                   probe_sha256="probe")))
                configs[folder] = dict(quality="motion" if i in (1, 2) else "default", full=[427, 252])

            def visit(folder):
                return dict(buffers=configs[folder], mode="frame", pre_cut={}, corrected={},
                            deadlines=dict(panel={}, allowed=3, frozen=36))

            with patch.dict(compare.__globals__, visit=visit, camera_inputs=lambda folder: ({}, {})):
                self.assertEqual(len(compare(folders)["pairs"]), 2)
                with self.assertRaisesRegex(ValueError, "reverse order"):
                    compare(folders[:2]+folders[:2])
                with self.assertRaisesRegex(ValueError, "overlap"):
                    compare(folders[2:]+folders[:2])
                configs[folders[-1]]["full"] = [640, 480]
                with self.assertRaisesRegex(ValueError, "different full resolution"):
                    compare(folders)

    def test_motion_direction_respects_clock_ties_and_return_heading(self):
        score = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["score"]
        args = [0, 10, 30], [[.2, 0, 0], [-.3, 0, 0], [0, 0, 0]], [0, 0], 10, 29, [(0, [0, 0, 0])]
        report = score(*args, direction=[-1, 0])
        self.assertEqual(report["misses"], [2, 2])
        self.assertEqual(report["directional_misses"], {"ahead": [1, 2], "behind": [0, 1]})
        phases = score(*args, direction=[-1, 0], joined=1)["join_phases"]
        self.assertEqual([phases[k]["samples"] for k in ("before", "uncertain", "after")], [0, 1, 1])
        self.assertEqual(phases["uncertain"]["misses"], [1, 1])
        self.assertEqual(phases["after"]["ahead"], [1, 1])
        with self.assertRaisesRegex(ValueError, "ordinary walking"):
            score(*args, direction=[-1, 0], joined=3)
        with self.assertRaisesRegex(ValueError, "approach direction"):
            score(*args, direction=[0, 0])

    def test_reserve_displacement_checks_intermediate_ticks_and_acknowledgements(self):
        module = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))
        def measure(*args):
            return module["reserve_displacement"](module["reserve_vectors"](*args))
        steps = [dict(before=[0, 0, 0], after=[x, 0, 0]) for x in (4, 1, -2, 1)]
        self.assertEqual(measure(steps, 4, 4, 0, 4), [0, 1])
        self.assertEqual(measure(steps, 4, 4, 1, 1), [.5, .5])
        self.assertEqual(measure(steps, 4, 1, 0, 4), [1, 1])
        self.assertEqual(measure(steps, 4, 4, 5, 1000), [0, 0])
        self.assertEqual(measure(steps, 0, 0, 0, 0), [0, 0])

    def test_opening_budget_charges_notice_and_draw_work_once(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["opening_budget"]
        sample = dict(renderer=dict(start=21, end=24, calls=1, triangles=2, ratio=1),
                      buffer=dict(full=[100, 100], width=100, height=100))
        trace = dict(walkFrames=[[10, 20, 25]], walkDisplays=[sample],
                     states=[dict(source="observe", revision="3", open=True, atUnixMs=3)],
                     openingPaths=[dict(start=5)])
        costs = [dict(index=0, handler="notice", steps=4, duration_ms=3),
                 dict(index=0, handler="draw", steps=2, duration_ms=2),
                 dict(index=1, handler="draw", steps=8, duration_ms=6)]
        budget = measure(trace, 0, costs)
        self.assertEqual(budget["first_four_ms"], 3)
        self.assertEqual((budget["deferred_steps"], budget["deferred_ms"]), (8, 6))
        self.assertEqual(budget["stages"]["wait_ms"], 4)
        self.assertEqual(budget["stages"]["other_preparation_ms"], 8)
        self.assertEqual(sum(budget["stages"].values()), 22)
        self.assertEqual(budget["without_path_ms"], 17)
        self.assertEqual(budget["without_wait_or_path_ms"], 13)
        self.assertEqual(budget["margin_ms"], -9)
        costs[0]["steps"] = 12
        self.assertIsNone(measure(trace, 0, costs)["first_four_ms"])
        trace["states"][0]["atUnixMs"] = 6
        with self.assertRaisesRegex(ValueError, "chronology"):
            measure(trace, 0, costs)

    def test_direct_path_counts_commits_and_checks_each_swept_foot(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["opening_work"]
        opening = dict(base="10", head="15", path=[[i*.02, 0, 0] for i in range(6)])
        def span(i, lo, hi):
            return dict(handler="draw", index=i, base="10", head="15", to=hi, commits=hi,
                        start=10*i, end=10*i+1, feet=[list(f) for f in opening["path"][lo+1:hi+1]], **{"from": lo})
        trace = dict(pathMode="direct", openingPaths=[span(0, 0, 4), span(1, 4, 5)],
                     walkFrames=[[0, 2], [10, 12]], privateOpenings=[dict(revision="3", at=5)],
                     walkDisplays=[dict(index=i, phase="projected") for i in (4, 5)])
        self.assertEqual(measure(trace, opening)["commits"], 5)
        trace["pathMode"] = "prefix"
        with self.assertRaisesRegex(ValueError, "unexpected direct"):
            measure(trace, opening)
        trace["pathMode"] = "direct"
        trace["openingPaths"][0]["commits"] = 3
        with self.assertRaisesRegex(ValueError, "missing direct"):
            measure(trace, opening)
        trace["openingPaths"][0]["commits"] = 4
        trace["openingPaths"][1]["feet"][0][0] += .01
        with self.assertRaisesRegex(ValueError, "replay mismatch"):
            measure(trace, opening)

    def test_posted_path_uses_one_notice_and_must_finish_before_draw(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["posted_path_receipt"]
        panel = dict(actor="1", session="2", ownerEpoch="3", revision="3", open=True, available=True,
                     atUnixMs=90, source="observe")
        notice = dict(actor="1", session="2", epoch="3", revision="3", applied="10", restart="11",
                      tail="21", admittedUs="90000", at=100)
        initial = dict(handler="notice", index=1, to=4, end=102)
        span = dict(handler="posted", index=1, to=6, start=106, end=108, **{"from": 4})
        request = dict(status="requested", receipt=100, nowUs=100000, at=103, index=1, to=6, **{"from": 4})
        run = dict(request, status="run", at=106)
        trace = dict(openingPaths=[initial, span], walkFrames=[[0, 0, 0, 0, 98], [120]],
                     walkDisplays=[{}, dict(receipt=100, index=10)], privateOpenings=[notice],
                     noticeTasks=[request, run], states=[panel])
        def check():
            return measure(trace, dict(base="10", head="26"))
        self.assertEqual(check(), dict(status="run", steps=2, target=6, index=1, lead_ms=17, wait_ms=3, elapsed_ms=2))
        for obj, key, value in [(notice, "session", "4"), (notice, "tail", "15"), (span, "end", 121),
                                (run, "index", 2), (run, "status", "stale"), (request, "to", 8)]:
            old, obj[key] = obj[key], value
            with self.assertRaises(ValueError):
                check()
            obj[key] = old
        trace["openingPaths"].pop()
        run.update(status="stale", at=123, index=2)
        self.assertEqual(check()["status"], "stale")
        trace["noticeTasks"].pop()
        self.assertEqual(check()["status"], "pending")
        request["status"] = "unsupported"
        self.assertEqual(check()["status"], "unsupported")

    def test_pose_path_requires_one_step_per_accepted_pose_inside_frame_gap(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["pose_path_receipt"]
        keys = dict(realm="r", actor="1", session="2", generation=1, ownerEpoch="1", open=True, revision="3")
        ack = dict(**keys, accepted=True, seq="11", admittedThrough="15", headSeq="22",
                   window=dict(ordinal=4, applied="11", draining=True, pending=11, resumeAt=0), doneUnixMs=12)
        span = dict(handler="ack", index=1, ordinal=4, start=15, end=18, applied="11",
                    admitted="15", to=5, **{"from": 4})
        trace = dict(openingPaths=[span], states=[dict(**keys, source="observe")], acks=[ack],
                     walkFrames=[[0, 0, 0, 0, 10], [20]], walkDisplays=[dict(ordinal=3), dict(ordinal=5)])
        def replay():
            return measure(trace, dict(base="10", head="22"))
        self.assertEqual(replay(), dict(steps=1, elapsed_ms=3, maximum_ms=3,
                                        frames=1, most_steps=1, maximum_frame_ms=3))
        for obj, key, value in [(ack, "accepted", False), (ack, "session", "3"), (ack, "doneUnixMs", 16),
                                (ack["window"], "pending", 10), (ack["window"], "resumeAt", 1),
                                (span, "ordinal", 5), (span, "end", 22), (span, "to", 6)]:
            old, obj[key] = obj[key], value
            with self.assertRaisesRegex(ValueError, "pose path"):
                replay()
            obj[key] = old
        trace["acks"].append(dict(ack, atUnixMs=17, window=dict(ack["window"], ordinal=5)))
        with self.assertRaisesRegex(ValueError, "intervening pose"):
            replay()
        trace["acks"].pop()
        trace["openingPaths"].append(span)
        with self.assertRaisesRegex(ValueError, "pose path"):
            replay()

    def test_idle_extension_needs_an_accepted_pose_and_a_matching_idle_callback(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["idle_path_receipt"]
        keys = dict(realm="r", actor="1", session="2", generation=1, ownerEpoch="1", open=True, revision="3")
        ack = dict(**keys, accepted=True, seq="11", admittedThrough="18", headSeq="22",
                   window=dict(ordinal=4, draining=True), doneUnixMs=12)
        span = dict(handler="idle", index=1, ordinal=4, start=15, end=18, applied="11",
                    admitted="18", to=8, **{"from": 4})
        run = dict(status="run", index=1, ordinal=4, at=15, remaining=6)
        trace = dict(pathIdle=[dict(status="requested", at=12), run],
                     openingPaths=[span], states=[dict(**keys, source="observe")], acks=[ack],
                     walkFrames=[[0, 0, 0, 0, 10], [20]])
        def replay():
            return measure(trace, dict(base="10", head="22"))
        self.assertEqual(replay(), dict(requested=1, run=1, short=0, stale=0, steps=4, elapsed_ms=3, pending=False))
        for obj, key, value in [(ack, "accepted", False), (ack, "admittedThrough", "17"),
                                (ack, "session", "3"), (ack, "doneUnixMs", 16), (span, "to", 9),
                                (span, "end", 22), (run, "remaining", 5), (run, "ordinal", 3)]:
            old, obj[key] = obj[key], value
            with self.assertRaises(ValueError):
                replay()
            obj[key] = old
        trace["openingPaths"] = []
        run.update(status="short", remaining=1)
        self.assertEqual(replay()["short"], 1)
        trace["pathIdle"].pop()
        self.assertTrue(replay()["pending"])

    def test_opening_work_matches_replayed_positions_and_handler_boundaries(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["opening_work"]
        path = [[0, 0, i*.02] for i in range(9)]
        opening = dict(base="12", head="20", path=path)
        def span(source, i, start, end, a, b):
            return dict(handler=source, index=i, start=start, end=end, base="12", head="20",
                        **{"from": a}, to=b, feet=[p.copy() for p in path[a+1:b+1]])
        trace = dict(pathMode="prefix", privateOpenings=[dict(revision="3", at=5)],
                     walkFrames=[[10, 20], [40, 50], [60, 70]],
                     walkDisplays=[dict(phase="projected", index=i) for i in (5, 5, 7)],
                     openingPaths=[span("notice", 0, 6, 9, 0, 4), span("draw", 0, 12, 14, 4, 5),
                                   span("draw", 2, 60, 64, 5, 7)])
        result = measure(trace, opening)
        self.assertEqual((result["notice_ms"], result["first_draw_ms"], result["total_ms"]), (3, 2, 9))
        self.assertEqual((result["first_steps"], result["computed"], result["frozen"]), (5, 7, 8))
        for index, key, value, reason in [(0, "end", 11, "outside notice"), (1, "end", 21, "outside preparation"),
                                         (2, "from", 6, "invalid opening"), (2, "to", 8, "unexpected opening"),
                                         (0, "head", "21", "invalid opening")]:
            with self.subTest(key=key):
                row = trace["openingPaths"][index]
                old, row[key] = row[key], value
                with self.assertRaisesRegex(ValueError, reason):
                    measure(trace, opening)
                row[key] = old
        trace["openingPaths"].pop()
        with self.assertRaisesRegex(ValueError, "unbuilt"):
            measure(trace, opening)
        trace["pathMode"] = None
        trace["openingPaths"] = [span("draw", 0, 10, 18, 0, 8)]
        self.assertEqual(measure(trace, opening)["first_steps"], 8)
        trace["openingPaths"][0]["feet"][7][1] = .001
        with self.assertRaisesRegex(ValueError, "replay mismatch"):
            measure(trace, opening)

    def test_pending_views_separate_animation_translation_and_acknowledgement(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["prior_views"]
        operator = "district-player/7"
        def actor(i):
            return dict(name=operator, player=True, tick=str(i), received=i, foot=[0, 0, 0],
                        rig=dict(rotation=[0, 0, 0, 1], clip="idle", time=.2, lod="full", boneDelta=0))
        def display(i):
            camera = dict(eye=[0, 1.65, 0], rotation=[0, 0, 0, 1], projection=[0]*16)
            return dict(ordinal=i, foot=[0, 0, 0], district=[actor(i)],
                        renderer=dict(camera=camera, panel=[[0, 0, 0]]*4, ratio=1, calls=1, triangles=50))
        samples = [display(i) for i in range(3)]
        samples[2]["district"][0]["rig"]["boneDelta"] = .001
        trace = dict(walkDisplays=samples, walkFrames=[[i*10, i*10+1] for i in range(3)],
                     states=[dict(source="observe", revision="3", previous=dict(revision="2"),
                                  ownerEpoch="8", atUnixMs=25)], steps=[],
                     acks=[dict(doneUnixMs=i, available=True, open=False, revision="2", ownerEpoch="8",
                           window=dict(ordinal=i, draining=True, resumeAt=0, applied=str(i//2), pending=8))
                           for i in range(3)])
        links = [dict(index=i, display_us=t) for i, t in enumerate([20, 40, 60, 80])]
        links[3].update(mark_us=40, pipeline=dict(submit_us=50))
        def run():
            return measure(trace, dict(presented=links), 3, 1, "7", {(0, 0, 0)})
        a, b = run()
        self.assertFalse(a["pending_at_mark"])
        self.assertEqual(a["changes"], [])
        self.assertTrue(b["pending_at_submit"] and b["frozen"] and b["applied_changed"])
        self.assertEqual(b["animated"], [operator])
        self.assertEqual(b["moved"], [])
        samples[2]["district"][0]["rig"]["boneDelta"] = None
        self.assertTrue(run()[1]["incomplete"])
        samples[2]["renderer"]["camera"]["rotation"] = [0, 1, 0, 0]
        self.assertIn("view", run()[1]["changes"])
        samples[2]["district"].append(dict(actor(2), name="district-passer/4", player=False))
        self.assertIn("membership", run()[1]["changes"])
        samples[2]["district"][0]["foot"][0] = 1
        with self.assertRaisesRegex(ValueError, "unverified prior operator"):
            run()
        samples[2]["district"].pop(0)
        trace["acks"][-1]["open"] = True
        with self.assertRaisesRegex(ValueError, "closed draw"):
            run()

    def test_early_misses_keep_ties_and_check_the_projection_pipeline(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["early_misses"]
        trace = dict(walkFrames=[[0, 0, 0], [25, 35, 55]],
                     walkDisplays=[dict(foot=[0, 0, 0]), dict(foot=[1, 0, 0], phase="projected",
                                   renderer=dict(start=45, end=54, resize=dict(start=36, end=44)))])
        pipe = dict(submit_us=61000, to_submit_us=5000, receive_us=1000,
                    wait_draw_us=4000, draw_us=4000, swap_us=30000)
        timing = dict(spread_us=0, offset_us=0, presented=[dict(index=0, display_us=1000),
                      dict(index=1, mark_us=56000, display_us=100000, pipeline=pipe)])
        def run():
            return measure(trace, timing, [0, 0], 10, 112, [(0, [1, 0, 0])], 10, 90)
        result = run()
        self.assertEqual(result["before"], [6, 6])
        self.assertEqual(result["stages"]["before_panel"], [0, 1])
        self.assertEqual(result["misses"][0]["stages"], ["before_panel", "callback_wait"])
        self.assertEqual(result["nested"]["resize"]["misses"], [1, 1])
        self.assertEqual(result["cumulative"]["draw"], [3, 3])
        self.assertEqual(result["cumulative"]["swap"], result["before"])
        self.assertFalse(result["notice_used"])
        self.assertEqual(result["backlog"]["misses_by_last_prior"], [0, 0])
        trace["walkFrames"].insert(1, [4, 5, 6])
        trace["walkDisplays"].insert(1, dict(foot=[0, 0, 0]))
        timing["presented"][1]["index"] = 2
        timing["presented"].insert(1, dict(index=1, display_us=78000))
        self.assertEqual(run()["backlog"], dict(prior_pending_at_mark=1, prior_pending_at_submit=1,
                         last_prior_from_mark_ms=22, last_prior_to_projection_ms=22, misses_by_last_prior=[5, 5]))
        timing["spread_us"] = 7000
        self.assertEqual(run()["before"], [5, 6])
        pipe["swap_us"] -= 1
        with self.assertRaisesRegex(ValueError, "incomplete projection"):
            run()
        pipe["swap_us"] += 1
        pipe["submit_us"] -= 1
        with self.assertRaisesRegex(ValueError, "changed projection"):
            run()

    def test_travel_scores_hold_until_presentation_and_restore_after_closure(self):
        module = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))
        measure = module["travel_scores"]
        def foot(x):
            return [x, 0, 0]
        timing = dict(spread_us=0, offset_us=0,
                      presented=[dict(index=i, display_us=i*50000) for i in range(6)])
        samples = [dict(foot=foot(0), ordinary=foot(.2)) for _ in range(6)]
        window = dict(join=4, last_open=3, draws=[dict(index=3, vectors=[[.2, 0], [0, 0]])])
        row = dict(join=2, draws=[dict(i=1, foot=foot(.05)), dict(i=2, foot=foot(.2))])
        regional = [(0, foot(.2))]
        baseline = module["score"]([0, 50, 100, 150], [foot(0)]*4, [0, 0], 5, 125, regional)
        def run():
            return measure(dict(limits=[row]), window, samples, timing, [0, 0], 5, 125, regional, baseline)
        result = run()
        self.assertEqual(result["before_projection"], [3, 3])
        self.assertEqual(row["camera"]["recovery"]["misses"], [6, 6])
        self.assertEqual(row["reserved"]["recovery"]["misses"], [6, 6])
        self.assertEqual(row["reserved"]["through_stop"]["misses"], [6, 9])
        self.assertEqual(row["reserved"]["peak_m"], [.2-.05, .2])
        self.assertEqual(result["observed"]["through_stop"]["samples"], 15)
        baseline["samples"] += 1
        with self.assertRaisesRegex(ValueError, "changed recovery grid"):
            run()
        del timing["presented"][4]["display_us"]
        with self.assertRaisesRegex(ValueError, "unlinked travel"):
            run()

    def test_host_idle_uses_interval_samples_and_locates_idle_by_name(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["host_idle_samples"]
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/"host-before.txt"
            data = "procs ---cpu---\n r us sy id wa\n2 1 1 98 0\n0 4 5 91 0\n1 9 2 88 1\n4 30 5 65 0\n"
            path.write_text(data)
            self.assertEqual(measure(path), [91, 88, 65])
            for bad in [data.replace("91", "101"), data.replace(" id ", " idle "),
                        data.replace("91 0", "91"), data.split("4 30")[0]]:
                path.write_text(bad)
                with self.assertRaises(ValueError):
                    measure(path)

    def test_restart_host_activity_includes_uncertain_seconds_and_repeated_headers(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["restart_host_activity"]
        start = datetime(2026, 12, 16, 2, 0).astimezone()
        restart = start.timestamp()*1000 + 2400
        header = f"procs ---cpu--- -----timestamp-----\n r id wa {start.tzname()}\n"
        rows = [f"0 {90-i} 0 2026-12-16 02:00:0{i}\n" for i in range(6)]
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/"host-during.txt"
            data = header + "".join(rows[:3]) + header + "".join(rows[3:])
            path.write_text(data)
            self.assertEqual(measure(path, restart), [88, 87, 86])
            for bad in [data.replace(header, header.replace(" id ", " sy ")),
                        data.replace(rows[2], "").replace(rows[3], ""),
                        header+"".join(rows[2:]), header+"".join(rows[:4]),
                        data.replace("0 87 0", "0 101 0")]:
                path.write_text(bad)
                with self.assertRaises(ValueError):
                    measure(path, restart)

    def test_control_archive_binds_local_sources_and_replay_tools_to_one_visit(self):
        code = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))
        archive = code["control_sources"]
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            saved = root/"archive"
            served = {}
            for name in code["CONTROL_MODULES"]+code["CONTROL_TOOLS"]+("walk-idle-sweep.js", "walk-projection-timer.js"):
                (root/name).write_text(name)
                served["/route/"+name] = hashlib.sha256(name.encode()).hexdigest()
            network = json.dumps(dict(complete=True, served_assets=served)).encode()
            (root/"network.json").write_bytes(network)
            (root/"positions-and-latency.json").write_text(json.dumps(
                dict(files={"network.json": hashlib.sha256(network).hexdigest()})))
            receipt = archive(root, root, saved)
            self.assertIn("walk-projection-timer.js", receipt["files"])
            self.assertIn("walk-idle-sweep.js", receipt["files"])
            with self.assertRaises(FileExistsError):
                archive(root, root, saved)
            (root/"walker.js").write_text("different walker")
            (root/"check-walk-starts.mjs").write_text("current measurement")
            stage = root/"staged"
            stage.mkdir()
            entry = code["projection_tools"](root, saved, root, stage)
            self.assertEqual(entry.read_text(), "current measurement")
            self.assertEqual((stage/"walker.js").read_text(), "walker.js")
            self.assertEqual((stage/"walk-idle-sweep.js").read_text(), "walk-idle-sweep.js")
            self.assertEqual((saved/"check-walk-starts.mjs").read_text(), "check-walk-starts.mjs")
            with TemporaryDirectory() as old:
                previous = Path(old)
                del served["/route/walk-projection-timer.js"]
                del served["/route/walk-idle-sweep.js"]
                payload = json.dumps(dict(complete=True, served_assets=served)).encode()
                (previous/"network.json").write_bytes(payload)
                (previous/"positions-and-latency.json").write_text(json.dumps(
                    dict(files={"network.json": hashlib.sha256(payload).hexdigest()})))
                archive(previous, saved, previous/"control")
                (root/"walk-idle-sweep.js").write_text("current idle probe")
                (previous/"tools").mkdir()
                code["projection_tools"](previous, previous/"control", root, previous/"tools")
                self.assertEqual((previous/"tools"/"walk-idle-sweep.js").read_text(), "current idle probe")
                self.assertFalse((previous/"control"/"walk-idle-sweep.js").exists())
            self.assertEqual(archive(root, saved), receipt)
            with self.assertRaisesRegex(ValueError, "different served module walker.js"):
                archive(root, root, root/"invalid")
            self.assertFalse((root/"invalid").exists())
            (saved/"check-walk-starts.mjs").write_text("different tool")
            with self.assertRaisesRegex(ValueError, "changed control archive"):
                archive(root, saved)
            (root/"network.json").write_bytes(network+b" ")
            with self.assertRaisesRegex(ValueError, "changed presentation network receipt"):
                archive(root, saved)

    def test_presentation_control_includes_prejoin_swaps_and_reports_missing_samples(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["presentation_control"]
        links = [dict(index=i, display_us=100000*(i+1), pipeline=dict(swap_us=duration))
                 for i, duration in enumerate((99000, 3000, 1000, 7000, 2000, 98000))]
        timing = dict(presented=links)
        windows = [dict(index=3, definite=True, visible_before_release=[False, True]),
                   dict(index=4, definite=False, visible_before_release=[False, False])]
        result = measure(1, 4, 2, windows, timing)
        self.assertEqual(result["swaps_ms"], dict(count=4, missing=[], p50=2, p95=7, maximum=7))
        self.assertEqual(result["visible_before_release"], [0, 1])
        self.assertEqual(result["first_definite"], windows[0])
        self.assertIsNone(measure(1, 4, 5, [], timing)["first_definite"])
        self.assertEqual(measure(1, 4, None, [], timing)["open_after_join"], 0)
        with self.assertRaisesRegex(ValueError, "incomplete four-step reserve"):
            measure(1, 4, 2, windows[1:], timing)
        links[1]["pipeline"]["swap_us"] = -1
        with self.assertRaisesRegex(ValueError, "invalid four-step swap"):
            measure(1, 4, 2, windows, timing)
        del links[1]["pipeline"]
        self.assertEqual(measure(1, 4, 2, windows, timing)["swaps_ms"],
                         dict(count=3, missing=[1], p50=None, p95=None, maximum=None))

    def test_serial_cap_ranges_match_every_cap_including_ties_and_recovery(self):
        oracle = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))
        origin = [0, 0, 0]
        feet = [origin, [.2, 0, 0], origin, origin]
        regional = [(-200, origin)]
        def schedule(cap):
            return [-100, -5+cap*.25, 12+cap*.5, 900]
        rows = oracle["serial_cap_ranges"](schedule, 100, feet, [-1, 1], 0, regional)
        self.assertGreater(len(rows), 3)
        for cap in range(101):
            row, = [r for r in rows if r["first_us"] <= cap <= r["last_us"]]
            expected = oracle["score"](schedule(cap), feet, [-1, 1], 0, 800, regional)
            self.assertEqual(row["error"], {k: expected[k] for k in ("misses", "p95_m")})

    def test_submission_delay_requires_unique_callback_on_page_thread(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["submission_delays"]
        event = dict(pid=1, tid=2, ph="X", name="FireAnimationFrame", ts=3, dur=9)
        events = [event, dict(event, tid=3), dict(event, name="RunTask")]
        trace = dict(timeline=dict(events=events))
        timing = dict(main="1:2", presented=[dict(mark_us=10, pipeline=dict(to_submit_us=4))])
        self.assertEqual(measure(trace, timing, [0]), dict(callback={0: 2}, recorded={0: 4}))
        events.append(event.copy())
        self.assertIn("excluded", measure(trace, timing, [0]))
        events.pop()
        event["dur"] = 12
        self.assertIn("excluded", measure(trace, timing, [0]))
        event["dur"] = 1
        self.assertIn("excluded", measure(trace, timing, [0]))

    def test_successor_arrivals_group_deadlines_and_retain_compositor_cost(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["successor_arrivals"]
        events = []
        for i, mark in enumerate([1000, 31000, 51000]):
            events.append(dict(pid=1, tid=2, ts=mark, ph="I", name=f"osage.walk.{i+1}"))
            events.append(dict(pid=1, tid=2, ts=mark-1000, dur=1100, ph="X", name="FireAnimationFrame"))
        trace = dict(timeline=dict(events=events), acks=[], walkFrames=[[0, 0, 1], [10, 12, 30], [40, 42, 50]],
                     walkDisplays=[{}, dict(renderer=dict(start=16, end=29)), dict(renderer=dict(start=44, end=50))],
                     openingPaths=[dict(index=1, handler="draw", start=10, end=11)])
        pipeline = dict(receive_us=3000, draw_us=5000)
        timing = dict(main="1:2", offset_us=0, spread_us=100,
                      presented=[dict(mark_us=m, pipeline=pipeline) for m in (1000, 31000, 51000)])
        misses = [dict(sample=0, draws=[0, 0]), dict(sample=1, draws=[0, 1])]
        first, second = measure(trace, timing, misses, [-1, 1], 15)
        self.assertEqual(first["deadlines"], [0, 1])
        self.assertEqual(second["deadlines"], [1])
        self.assertEqual(first["cost_ms"], dict(gap=9, preparation=2, setup=4, render=13, tail=1))
        self.assertEqual(first["path_ms"], 1)
        self.assertEqual(first["late_ms"][0]["instant_work_floor"], [2, 4])
        self.assertAlmostEqual(first["late_ms"][0]["mark"][0], 14.9)
        self.assertEqual(measure(trace, timing, [], [-1, 1], 15), [])
        renderer = trace["walkDisplays"][1]["renderer"]
        renderer["setup"] = dict(entry=12, camera=12, audio=13, conditions=14, tag=14, district=15)
        setup = measure(trace, timing, misses, [-1, 1], 15)[0]["setup_ms"]
        self.assertEqual(sum(setup.values()), first["cost_ms"]["setup"])
        self.assertEqual(setup["district"], 1)
        renderer["setup"]["tag"] = 13
        with self.assertRaisesRegex(ValueError, "unordered walking draw setup"):
            measure(trace, timing, misses, [-1, 1], 15)
        del renderer["setup"]["tag"]
        with self.assertRaisesRegex(ValueError, "incomplete walking draw setup"):
            measure(trace, timing, misses, [-1, 1], 15)
        trace["walkDisplays"][1]["renderer"]["start"] = 11
        with self.assertRaisesRegex(ValueError, "unordered successor work"):
            measure(trace, timing, misses, [-1, 1], 15)

    def test_restart_setup_includes_brackets_and_refuses_partial_capture(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["restart_setup"]
        frames = [[0, 0, 1], [1, 2, 9], [10, 11, 20]]
        displays = [{}, dict(renderer=dict(start=8)), dict(renderer=dict(start=19))]
        trace = dict(walkFrames=frames, walkDisplays=displays)
        ids = range(1, 3)
        self.assertIsNone(measure(trace, ids))
        displays[1]["renderer"]["setup"] = dict(entry=2, camera=3, audio=4, conditions=5, tag=6, district=7)
        with self.assertRaisesRegex(ValueError, "partial restart setup coverage"):
            measure(trace, ids)
        displays[2]["renderer"]["setup"] = dict(entry=11, camera=11, audio=11, conditions=11, tag=11, district=18)
        report = measure(trace, ids)
        self.assertEqual(report["draws"], 2)
        self.assertEqual(report["setup_ms"], dict(median=7, p95=8, max=8))
        self.assertEqual(report["stages_ms"]["district"], dict(median=4, p95=7, max=7, total=8, peak_draw=2))
        self.assertEqual(sum(r["total"] for r in report["stages_ms"].values()), report["total_ms"])

    def test_district_clock_bounds_include_ties_and_reject_overdue_skips(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["district_intervals"]
        def draw(start, end, skipped):
            return dict(renderer=dict(setup=dict(tag=start, district=end),
                                      rigs=dict(passers=dict(eligible=2, deferred=skipped))))
        rows = [draw(0, 1, 0), draw(51, 53, 1), draw(60, 65, 1), draw(116, 121, 0)]
        result = measure(dict(walkDisplays=rows), range(4))
        self.assertTrue(all(v["draws"] == 1 for v in result.values()))
        self.assertEqual(result["uncertain"]["deferred"], 1)
        self.assertEqual(result["short"]["eligible"], 2)
        rows[-1] = draw(116, 121, 1)
        with self.assertRaisesRegex(ValueError, "passer deferred beyond animation deadline"):
            measure(dict(walkDisplays=rows), range(1, 4))

    def test_pose_costs_separate_active_mixer_time_on_due_draws(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["district_intervals"]
        def draw(start, end, ms):
            rigs = dict(players=dict(actors=1, evaluations=1), passers=dict(actors=2, evaluations=2))
            return dict(renderer=dict(setup=dict(tag=start, district=end), rigs=rigs,
                                      poseMs=dict(players=.25, passers=ms)))
        rows = [draw(0, 3, 1), draw(60, 65, 3), draw(120, 130, 5), draw(137, 139, 1)]
        trace = dict(walkDisplays=rows)
        result = measure(trace, range(1, 4))
        cost = result["due"]["cost_ms"]
        self.assertEqual(cost["active"]["total"], 8.5)
        self.assertEqual(cost["other"]["total"], 6.5)
        self.assertEqual(cost["passers"]["median"], 4)
        self.assertEqual(result["short"]["cost_ms"]["district"]["total"], 2)
        r = rows[1]["renderer"]
        r["poseMs"]["passers"] = 4.7501
        self.assertEqual(measure(trace, range(1, 4))["due"]["cost_ms"]["other"]["total"], 4.75)
        r["poseMs"]["passers"] = 5
        with self.assertRaisesRegex(ValueError, "exceed district time"):
            measure(trace, range(1, 4))
        r["poseMs"]["passers"] = float("nan")
        with self.assertRaisesRegex(ValueError, "invalid district pose"):
            measure(trace, range(1, 4))
        r["poseMs"]["passers"] = 3
        r["rigs"]["passers"]["evaluations"] = 3
        with self.assertRaisesRegex(ValueError, "multiple pose evaluations"):
            measure(trace, range(1, 4))
        del r["poseMs"]
        with self.assertRaisesRegex(ValueError, "incomplete district pose"):
            measure(trace, range(1, 4))

    def test_clip_switches_are_inside_non_pose_work_and_can_take_zero_ticks(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["district_intervals"]
        rows = [dict(renderer=dict(setup=dict(tag=i, district=i+5), poseMs=dict(players=0, passers=2),
                                   rigs=dict(passers=dict(actors=2, evaluations=2)),
                                   clipSwitch=dict(count=1, ms=ms))) for i, ms in [(0, 0), (60, 2), (120, 0)]]
        trace = dict(walkDisplays=rows)
        result = measure(trace, range(3))["due"]
        self.assertEqual(result["switches"], 2)
        self.assertEqual(result["cost_ms"]["other"]["total"], 6)
        self.assertEqual(result["cost_ms"]["residual"]["total"], 4)
        switch = rows[1]["renderer"]["clipSwitch"]
        switch["count"] = 0
        with self.assertRaisesRegex(ValueError, "invalid clip switch timing"):
            measure(trace, range(3))
        switch.update(count=2, ms=4)
        with self.assertRaisesRegex(ValueError, "clip and pose updates exceed district time"):
            measure(trace, range(3))
        del rows[1]["renderer"]["clipSwitch"]
        with self.assertRaisesRegex(ValueError, "incomplete clip switch timing"):
            measure(trace, range(3))

    def test_pose_reuse_requires_exact_clip_phase_and_body_in_the_same_draw(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["pose_reuse"]
        rows = [["Walk_Loop", .1, 0, .5], ["Walk_Loop", .1, 0, .25],
                ["Walk_Loop", .1, 1, .5], ["Walk_Loop", .10000000000000002, 0, 0],
                ["Idle_Loop", .1, 0, .5]]
        draw = dict(poseSamples=dict(passers=rows, players=[["Walk_Loop", .1, 0, .125]]),
                    rigs=dict(passers=dict(evaluations=5), players=dict(evaluations=1)),
                    poseMs=dict(passers=1.75, players=.125))
        report = measure([draw, draw])
        self.assertEqual(report["passers"]["Walk_Loop"],
                         dict(evaluations=8, total_ms=2.5, same_body=2, any_body=4, repeated_ms=.5))
        self.assertEqual(report["passers"]["Idle_Loop"]["any_body"], 0)
        self.assertEqual(report["players"]["Walk_Loop"], dict(evaluations=2, total_ms=.25))
        with self.assertRaisesRegex(ValueError, "incomplete pose samples"):
            measure([draw, {}])
        rows[0][1] = float("nan")
        with self.assertRaisesRegex(ValueError, "invalid pose sample"):
            measure([draw])
        rows[0] = ["Walk_Loop", .1, 0, .75]
        with self.assertRaisesRegex(ValueError, "pose sample time mismatch"):
            measure([draw])
        rows.pop()
        with self.assertRaisesRegex(ValueError, "pose sample count mismatch"):
            measure([draw])

    def test_all_draw_pose_report_requires_every_frame_and_all_counters(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["all_draw_poses"]
        renderer = dict(setup=dict(entry=0, camera=0, audio=0, conditions=0, tag=1, district=2),
                        start=2, rigs=dict(passers=dict(actors=2, eligible=1, deferred=1, evaluations=1)),
                        poseSamples=dict(players=[], passers=[["Idle_Loop", .5, 0, .25]]),
                        poseMs=dict(players=0, passers=.25), clipSwitch=dict(count=1, ms=.125))
        trace = dict(animationMode="far-20hz-offscreen", walkFrames=[[0, 0, 3]],
                     walkDisplays=[dict(renderer=renderer)])
        result = measure(trace)
        self.assertEqual(result["rig_work"]["passers"]["deferred"], 1)
        self.assertEqual(result["clips"]["passers"]["Idle_Loop"]["evaluations"], 1)
        trace["walkFrames"].append([4, 4, 8])
        with self.assertRaisesRegex(ValueError, "missing pose draw"):
            measure(trace)
        trace["walkDisplays"].append({})
        with self.assertRaisesRegex(ValueError, "missing pose setup timing"):
            measure(trace)

    def test_passer_pose_advance_excludes_players_switches_and_anchor(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["passer_pose_advances"]
        trace = dict(walkDisplays=[dict(renderer=dict(poseMs=dict(passers=ms, players=8), clipSwitch=dict(ms=4)))
                                   for ms in (10, 1.25, 2, 0)])
        links = [dict(mark_us=t) for t in (0, 2000, 3100, 4000)]
        self.assertEqual(measure(trace, links, range(4)), {1: 1250, 2: 1099, 3: 0})
        links[2]["mark_us"] = 2000
        with self.assertRaisesRegex(ValueError, "invalid passer pose advance"):
            measure(trace, links, range(4))

    def test_kinematic_commits_exclude_fixed_points_and_singletons(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["replay_commits"]
        trace = dict(replayMode="kinematic", reuseClosed=True,
                     acks=[dict(accepted=True, seq="1", replayCount=2), dict(accepted=True, seq="2", replayCount=1)],
                     replays=[dict(ackSeq="1", kinematic=True), dict(ackSeq="1", reused=True), dict(ackSeq="2")])
        self.assertEqual(measure(trace), dict(mode="kinematic", steps=3, commits=1, reused=1, other=1))
        for index in (1, 2):
            trace["replays"][index]["kinematic"] = True
            with self.assertRaisesRegex(ValueError, "unexpected kinematic commit"):
                measure(trace)
            del trace["replays"][index]["kinematic"]
        trace["reuseClosed"] = False
        with self.assertRaisesRegex(ValueError, "invalid replay mode"):
            measure(trace)
        trace["replayMode"] = None
        with self.assertRaisesRegex(ValueError, "unexpected kinematic commit"):
            measure(trace)

    def test_multiple_input_replays_bind_every_commit(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["verify_replay_batches"]
        trace = dict(reuseClosed=True, acks=[dict(seq="5", replayCount=3), dict(seq="7", replayCount=1)])
        row = dict(trace="trace", replay_commits=dict(commits=2, reused=1))
        report = dict(files={"network-trace.json": "trace"}, enabled=True,
                      rows=[dict(seq="5", steps=3, commits=2, hits=1)])
        with patch.dict(measure.__globals__, replay_camera=lambda *args: report):
            self.assertEqual(measure(None, None, trace, row), dict(batches=1, steps=3))
            report["rows"][0]["commits"] = 1
            with self.assertRaisesRegex(ValueError, "changed replay commits"):
                measure(None, None, trace, row)
            report["rows"].clear()
            with self.assertRaisesRegex(ValueError, "missing multiple-input replay"):
                measure(None, None, trace, row)

    def test_collision_profile_binds_trace_batches_and_both_step_counts(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["collision_profile"]
        trace = dict(reuseClosed=True, acks=[dict(seq=str(i), replayCount=2, window=dict(ordinal=i))
                                             for i in range(1, 4)])
        row = dict(trace="trace", successor_windows=dict(draws={7: dict(previous=1, current=2)}),
                   replay_overlap=dict(steps=2, costs=dict(moving=dict(steps=2), reused=dict(steps=0))))
        profile = dict(enabled=True, files={"network-trace.json": "trace",
                                            "network.json": hashlib.sha256(b"network").hexdigest()},
                       rows=[dict(seq="2", steps=2)], stages=dict(moving=dict(steps=2)),
                       kinematic=dict(moving=dict(steps=2)))
        with TemporaryDirectory() as tmp, patch("subprocess.check_output") as run:
            folder = Path(tmp)
            (folder/"network.json").write_bytes(b"network")
            run.side_effect = lambda args: json.dumps(profile)
            def check():
                return measure(folder, ("manifest", "wasm"), trace, row)
            self.assertEqual(check(), profile)
            self.assertEqual(run.call_args.args[0][-3:], ["2", "--collision-stages", "--kinematic"])
            profile["kinematic"]["moving"]["steps"] = 1
            with self.assertRaisesRegex(ValueError, "changed collision step coverage"):
                check()
            profile["rows"][0]["seq"] = "1"
            with self.assertRaisesRegex(ValueError, "wrong collision batches"):
                check()
            profile["files"]["network-trace.json"] = "other"
            with self.assertRaisesRegex(ValueError, "changed collision replay inputs"):
                check()

    def test_replay_overlap_tracks_foot_convergence_and_intermediate_observations(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["replay_overlap"]
        scope = dict(realm="walk", generation=1, session="2", actor="7", ownerEpoch="1",
                     revision="2", open=False, available=True)
        feet = [[x, 0, 0] for x in range(5)]
        def step(i):
            return dict(scope, seq=str(i), window=dict(ordinal=i))
        def ack(i, first):
            return dict(scope, seq=str(i), previousApplied=str(i-1), window=dict(ordinal=i+4),
                        accepted=True, replayCount=4-i, headSeq="4", atUnixMs=10*i, doneUnixMs=10*i+5,
                        feet=feet[first], after=feet[4])
        def replay(i, seq, before):
            return dict(scope, seq=str(seq), ackSeq=str(i), atUnixMs=10*i+seq,
                        before=feet[before], after=feet[seq])
        trace = dict(steps=[step(i) for i in range(1, 5)], acks=[ack(1, 1), ack(2, 0)],
                     replays=[replay(1, 2, 1), replay(1, 3, 2), replay(1, 4, 3),
                              replay(2, 3, 0), replay(2, 4, 3)],
                     sendCalls=[dict(atUnixMs=16, doneUnixMs=17)])
        windows = dict(draws={7: dict(previous=4, current=6)})
        report = measure(trace, windows)
        self.assertEqual(report["totals"], dict(repeated=2, reused=0, exact=1, exact_suffix=1))
        self.assertEqual(report["pairs"][0]["intervening"], ["sendCalls"])
        self.assertEqual(report["costs"]["moving"], dict(steps=5, elapsed_ms=5))
        trace["acks"][1]["revision"] = "3"
        self.assertFalse(measure(trace, windows)["pairs"])
        trace["acks"][1]["revision"] = "2"
        windows["draws"] = {7: dict(previous=4, current=5), 8: dict(previous=5, current=6)}
        self.assertFalse(measure(trace, windows)["pairs"])
        trace["replays"][-1]["reused"] = True
        with self.assertRaisesRegex(ValueError, "invalid fixed point reuse"):
            measure(trace, windows)
        trace["replays"][-1]["revision"] = "1"
        with self.assertRaisesRegex(ValueError, "unmatched historical replay input"):
            measure(trace, windows)

    def test_pose_visit_requires_full_playback_and_strict_display_match(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["pose_visit_metrics"]
        work = dict(mode="far-20hz-offscreen", players=dict(evaluations=2), passers=dict(evaluations=4))
        setup = dict(draws=2, rig_work=work, clips=dict(passers=dict(Idle_Loop=dict(evaluations=4, total_ms=1))),
                     stages_ms=dict(district=dict(total=3)))
        error = dict(samples=48, misses=[44, 44], p95_m=[.4, .5])
        observed = dict(live_restart=dict(displays=2), buffers=dict(restart_800ms=dict(error=error)))
        slots = dict(trace="trace", all_draw_poses=dict(draws=2, rig_work=work.copy()),
                     savings=dict(restart_setup=setup, display=dict(recorded=error.copy())))
        result = measure(slots, observed, False)
        self.assertEqual((result["us_per_pose"], result["district_ms_per_draw"]), (250, 1.5))
        work.update(pose_mode="shared", shared_evaluations=4)
        with self.assertRaisesRegex(ValueError, "mixed passer playback"):
            measure(slots, observed, True)
        slots["all_draw_poses"]["rig_work"] = work.copy()
        self.assertEqual(measure(slots, observed, True)["evaluations"], 4)
        work["shared_evaluations"] = 3
        with self.assertRaisesRegex(ValueError, "mixed passer playback"):
            measure(slots, observed, True)
        work["shared_evaluations"] = 4
        error["misses"] = [42, 42]
        with self.assertRaisesRegex(ValueError, "unmatched restart displays"):
            measure(slots, observed, True)

    def test_rig_work_separates_eligible_and_deferred_passers(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["rig_work"]
        actors = dict(actors=3, eligible=2, deferred=1, evaluations=3)
        rigs = dict(passers=actors, players=dict(actors=1, eligible=0, deferred=0, evaluations=1))
        trace = dict(animationMode="far-20hz-offscreen", walkDisplays=[dict(renderer=dict(rigs=rigs))]*2)
        report = measure(trace, range(2))
        self.assertEqual(report["passers"], dict(actors=6, eligible=4, deferred=2, evaluations=6))
        self.assertEqual(report["players"]["evaluations"], 2)
        actors["shared"] = 2
        with self.assertRaisesRegex(ValueError, "unexpected shared pose work"):
            measure(trace, range(2))
        trace["poseMode"] = "shared"
        report = measure(trace, range(2))
        self.assertEqual((report["shared_evaluations"], report["mixer_passers"]), (4, 2))
        actors["shared"] = 4
        with self.assertRaisesRegex(ValueError, "unexpected shared pose work"):
            measure(trace, range(2))
        del actors["shared"]
        rigs["players"]["shared"] = 1
        with self.assertRaisesRegex(ValueError, "unexpected shared pose work"):
            measure(trace, range(2))
        del rigs["players"]["shared"]
        rigs["players"]["eligible"] = 1
        with self.assertRaisesRegex(ValueError, "unexpected animation reduction"):
            measure(trace, range(2))
        rigs["players"]["eligible"] = 0
        actors["evaluations"] = 1
        with self.assertRaisesRegex(ValueError, "inconsistent walking rig work"):
            measure(trace, range(2))
        actors["evaluations"] = 3
        trace["animationMode"] = None
        with self.assertRaisesRegex(ValueError, "unexpected animation reduction"):
            measure(trace, range(2))

    def test_compositor_constraints_keep_prior_draw_and_spacing_at_clock_ties(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["compositor_constraints"]
        link = dict(mark_us=1000, pipeline=dict(receive_us=2000, draw_us=4000, wait_draw_us=6000, swap_us=900))
        row = measure(link, 5000, 3000, 0, 1000, [-1, 1], 9, [0])
        self.assertEqual(row["blocked_us"], 2000)
        self.assertEqual(row["extra_spacing_us"], 0)
        late = row["late_ms"][0]
        self.assertEqual(late["display"], [0, 2])
        self.assertEqual(late["without_receive"], late["display"])
        self.assertEqual(late["without_draw"], [-1, 1])
        self.assertEqual(late["without_prior"], [-2, 0])
        row = measure(link, 2000, 6000, 0, 0, [0, 0], 8, [0])
        self.assertEqual(row["blocked_us"], 0)
        self.assertEqual(row["extra_spacing_us"], 1000)
        self.assertEqual(row["late_ms"][0]["without_both"], [0, 0])

    def test_serial_grid_advances_only_prepared_work_and_rejects_overlap(self):
        grid = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["serial_path_grid"]
        def link(mark):
            return dict(mark_us=mark, display_us=mark+8000,
                        pipeline=dict(submit_us=mark+1000, to_submit_us=1000, receive_us=1000,
                                      wait_draw_us=1000, draw_us=1000, swap_us=4000))
        links = [link(-60000), link(47800), link(850000)]
        origin, goal = [0, 0, 0], [.2, 0, 0]
        args = links, range(3), [origin, goal, goal], [0, 0], 0, [(0, origin), (100, goal)], 0
        self.assertEqual(grid(*args)["passing_us"]["guaranteed"], [[201, 4000]])
        self.assertEqual(grid(*args, {1: 500})["passing_us"]["optimistic"], [[700, 4000]])
        with self.assertRaisesRegex(ValueError, "invalid serial path advance"):
            grid(*args, {1: -1})
        self.assertEqual(grid(*args, delays={1: 150, 2: 0})["passing_us"]["guaranteed"], [[51, 4000]])
        with self.assertRaisesRegex(ValueError, "invalid serial submission delay"):
            grid(*args, delays={1: 1001, 2: 0})
        with self.assertRaisesRegex(ValueError, "incomplete serial display coverage"):
            grid(*args, {2: 80000})
        draws = [{}, {}, {}, dict(foot=origin)]
        with self.assertRaisesRegex(ValueError, "missing serial successor for coverage"):
            grid(*args, {2: 80000}, following=draws)
        links.append(link(910000))
        self.assertEqual(grid(*args, following=draws)["last"], 2)
        extended = grid(*args, {2: 80000}, following=draws)
        self.assertEqual(extended, grid(links, range(4), [origin, goal, goal, origin], *args[3:], {2: 80000}))
        self.assertEqual(extended["last"], 3)
        links[2] = link(49000)
        self.assertEqual(grid(*args)["excluded"], "overlapping compositor work")
        links[2]["display_us"] += 1
        with self.assertRaisesRegex(ValueError, "inconsistent serial pipeline"):
            grid(*args)

    def test_chain_swap_budget_charges_prior_draws_and_rejects_deadline_ties(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["chain_swap_budget"]
        links = [dict(display_us=0),
                 dict(mark_us=10, pipeline=dict(receive_us=1, draw_us=2, swap_us=20)),
                 dict(mark_us=11, pipeline=dict(receive_us=1, draw_us=3, swap_us=20))]
        self.assertEqual(measure(links, 1, 2, [25, 30]),
                         dict(guaranteed_ms=.004, optimistic_ms=.006, zero_swap_us=16, measured_swap_us=56))
        links[0]["display_us"] = 20
        self.assertIsNone(measure(links, 1, 2, [25, 30])["guaranteed_ms"])
        self.assertEqual(measure(links, 1, 2, [26, 30])["guaranteed_ms"], 0)

    def test_submission_evidence_distinguishes_earlier_submit_from_ordered_display(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["submission_evidence"]
        def link(i, mark, submit, wait, draw, display):
            return dict(index=i, mark_us=mark, display_us=display,
                        pipeline=dict(to_submit_us=submit-mark, submit_us=submit, receive_us=1000,
                                      wait_draw_us=wait, draw_us=draw, swap_us=5000))
        links = [dict(index=0, display_us=500), link(1, 1000, 9000, 1000, 2000, 18000),
                 link(2, 11000, 13000, 4000, 1000, 24000)]
        timing = dict(main="1:2", presented=links, spread_us=0, offset_us=0)
        events = [dict(pid=1, tid=2, ph="X", name=name, ts=start, dur=duration)
                  for name, start, duration in [("FireAnimationFrame", 10800, 500),
                                                ("RunTask", 11000, 1000), ("RunTask", 11700, 400)]]
        trace = dict(timeline=dict(events=events), walkFrames=[[], [0, 0, 0], [0, 0, 11]])
        def run():
            return measure(trace, timing, 2, 12, 0, [0, 0], 1)
        row = run()
        self.assertEqual(row["page_task_overlap_ms"], .8)
        self.assertTrue(row["after_callback_and_previous_submission"])
        self.assertEqual(row["previous_display_late_ms"], [6, 6])
        self.assertEqual(row["proposed_late_ms"], [0, 0])
        self.assertIsNone(row["chain"]["swap_cap"]["optimistic_ms"])
        events.append(events[0])
        with self.assertRaisesRegex(ValueError, "ambiguous submission callback"):
            run()

    def test_return_queue_preserves_elapsed_swap_time_and_following_draw_cost(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["returning_queue"]
        def link(i, mark, ready, wait, draw, swap):
            return dict(index=i, mark_us=mark, display_us=ready+wait+draw+swap,
                        pipeline=dict(submit_us=ready, to_submit_us=ready-mark, receive_us=0,
                                      wait_draw_us=wait, draw_us=draw, swap_us=swap))
        links = [dict(index=0, display_us=10000), link(1, 2000, 7000, 3000, 5000, 35000),
                 link(2, 20000, 25000, 26000, 4000, 45000),
                 link(3, 30000, 60000, 42000, 3000, 25000),
                 link(4, 80000, 110000, 20000, 4000, 26000),
                 link(5, 135000, 160000, 0, 5000, 20000)]
        samples = [dict(foot=[.09*i, 0, 0], ordinary=[.36, 0, 0], cap_m=4*1.4/60, phase=phase) for i, phase in
                   enumerate(["projected", "projected", "projected", "returning", "joined", None])]
        def run(up=110):
            return measure(dict(walkDisplays=samples, walkFrames=[[t] for t in (0, 1, 18, 28, 79, 133)]),
                           dict(presented=links, offset_us=0, spread_us=100),
                           3, 5, up)
        row = run()
        self.assertEqual(row["recorded"]["gain_us"], [0, 0, 0])
        self.assertEqual([x["extra_draws"] for x in row["reach"]], [1, 0])
        self.assertAlmostEqual(row["reach"][0]["minimum_gap_m"], .18-4*1.4/60-.0001)
        samples[4]["ordinary"][0] += .02
        with self.assertRaisesRegex(ValueError, "joined outside"):
            run()
        samples[4]["ordinary"][0] -= .02
        self.assertEqual(row["pending"][0]["elapsed_us"], 15000)
        self.assertEqual(row["pending"][0]["remaining_us"], 20000)
        self.assertAlmostEqual(row["pending"][1]["skipped_m"], .18)
        self.assertEqual(row["active_only"]["gain_us"], [20000, 20000, 0])
        self.assertEqual(row["waiting_only"]["gain_us"][0], 33333)
        self.assertEqual(row["remaining_zero"]["gain_us"], [40000, 20000, 0])
        self.assertEqual(row["remaining_zero"]["join_from_key_up_ms"], [29.9, 30.1])
        self.assertEqual(row["remaining_zero"]["before_key_up"], [1, 1])
        self.assertEqual(row["extra_image_cap_us"], [24899, 25099])
        self.assertEqual(run(90)["remaining_zero"]["before_key_up"], [0, 1])
        self.assertEqual(run(89)["extra_image_cap_us"], [None, None])
        samples[2]["foot"][0] += .01
        with self.assertRaisesRegex(ValueError, "queue travel"):
            run()
        samples[2]["foot"][0] -= .01
        links[2]["display_us"] -= 2000
        links[2]["pipeline"]["wait_draw_us"] -= 2000
        self.assertEqual(run()["excluded"], "overlapping queue service")

    def test_swap_caps_keep_receipts_wait_spacing_and_minimal_suffix(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["swap_sensitivity"]
        stages = [(0, 1000, 0, 1000, 30000, 32000),
                  (32000, 10000, 500, 1000, 30000, 63500),
                  (63500, 17000, 0, 1000, 30000, 94500)]
        zero, tick, two = measure(stages, 0, lambda us: us/1000)
        self.assertEqual((zero["final_only_ms"], zero["chain_ms"], zero["suffix_images"]), (80.167, 50.001, 3))
        self.assertEqual((tick["chain_ms"], tick["suffix_images"]), (54.501, 3))
        self.assertEqual((two["chain_ms"], two["suffix_images"]), (94.5, 0))
        stages[-1] = (63500, 90000, 500, 1000, 30000, 121500)
        late = measure(stages, 0, lambda us: us/1000)[0]
        self.assertEqual((late["chain_ms"], late["predecessor_gain_us"], late["suffix_images"]), (91.5, 0, 1))
        with self.assertRaisesRegex(ValueError, "changed swap control"):
            measure(stages, 1, lambda us: us)

    def test_reserve_chain_preserves_service_and_resets_at_idle(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["reserve_chain"]
        def link(i, mark, submit, wait, draw, display):
            return dict(index=i, mark_us=mark, display_us=display,
                        pipeline=dict(to_submit_us=submit-mark, submit_us=submit, receive_us=1000,
                                      wait_draw_us=wait, draw_us=draw, swap_us=5000))
        links = [dict(display_us=500), link(1, 1000, 9000, 1000, 2000, 18000),
                 link(2, 11000, 13000, 4000, 1000, 24000)]
        timing = dict(presented=links, spread_us=100, offset_us=0)
        def run():
            return measure({2}, timing, [[], [0, 0, 0], [0, 0, 11]], 22)
        result = run()
        self.assertEqual((result["first"], result["count"]), (1, 2))
        paired = measure({1, 2}, timing, [[], [0, 0, 0], [0, 0, 11]], 22, swaps=True)
        for i, row in enumerate(paired["candidates"], 1):
            self.assertEqual(row["recent_service"],
                             [dict(index=j, draw_us=(3-j)*1000, swap_us=5000) for j in range(1, i+1)])
        times = result["candidates"][0]["release_ms"]
        self.assertEqual([times[k][0] for k in ("recorded", "early", "immediate_draw")], [2, -4, -4])
        self.assertAlmostEqual(times["early"][1], -3.9)
        links[2]["display_us"] += 1000
        self.assertEqual(run()["excluded"], "chain display mismatch")
        links[2]["pipeline"]["wait_draw_us"] += 1000
        times = run()["candidates"][0]["release_ms"]
        self.assertEqual([times[k][0] for k in ("early", "immediate_draw")], [-3, -4])
        links[2]["pipeline"]["wait_draw_us"] -= 1001
        self.assertEqual(run()["excluded"], "overlapping compositor work")
        del links[1]["pipeline"]
        self.assertEqual(run()["excluded"], "missing chain pipeline")

    def test_reserve_pipeline_counts_uncertain_completion_and_unions_prior_swaps(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["reserve_pipeline"]
        links = [dict(index=i, display_us=end, pipeline=dict(swap_us=duration))
                 for i, (end, duration) in enumerate(((10100, 300), (12000, 800), (15000, 5000)))]
        pipe = dict(to_submit_us=2000, submit_us=12200, receive_us=300, wait_draw_us=3500,
                    draw_us=1000, swap_us=3000)
        links.append(dict(index=3, mark_us=10200, display_us=20000, pipeline=pipe))
        timing = dict(presented=links, spread_us=200, offset_us=1000)
        def run():
            return measure(3, timing, [[0, 0, 11]]*4, 17)
        result = run()
        self.assertEqual(result["pending_at_completion"], [2, 3])
        self.assertEqual(result["pending_at_mark"], 2)
        self.assertEqual(result["pending_at_submit"], 1)
        self.assertEqual(result["phases"]["to_submit"]["prior_swap_ms"], 2)
        self.assertEqual(result["phases"]["wait_draw"]["prior_swap_ms"], 2.5)
        self.assertEqual(result["completion_to_swap_ms"], [6.8, 7.2])
        for key, expected in (("ordered_floor_ms", [-1.2, -.8]), ("serial_swap_floor_ms", [1.8, 2.2])):
            for value, bound in zip(result[key], expected, strict=True):
                self.assertAlmostEqual(value, bound)
        links[2]["display_us"] = 18000
        self.assertIsNone(run()["serial_swap_floor_ms"])
        links[2]["display_us"] = 15000
        self.assertEqual(result["last_prior_to_swap_ms"], 2)
        pipe["swap_us"] += 1
        with self.assertRaisesRegex(ValueError, "incomplete reserve pipeline"):
            run()
        pipe["swap_us"] -= 1
        del links[1]["pipeline"]
        self.assertIn("excluded", run())
        del links[2]["display_us"]
        with self.assertRaisesRegex(ValueError, "incomplete reserve backlog"):
            run()

    def test_reserve_window_requires_motion_and_presentation_before_release(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["reserve_window"]
        frames = [[t, t+1, t+2] for t in (0, 10, 20, 30, 40, 50)]
        offsets = [[0, .1], [.02, .04], [0, .02], [.02, .02], [0, 0], [.1, .1]]
        window = dict(last_open=4, draws=[dict(index=i, from_up_ms=f[0]-40, offset_range_m=offsets[i])
                                         for i, f in enumerate(frames)])
        links = [dict(index=i, display_us=1000*t, pipeline=dict(swap_us=4000))
                 for i, t in enumerate((8, 24, 40, 49, 60, 70))]
        timing = dict(presented=links, spread_us=1000, offset_us=0)
        def run(join):
            return measure(window, join, timing, 40, frames)
        self.assertEqual(run(None), [])
        self.assertEqual(run(4), [])
        rows = run(0)
        self.assertEqual([r["index"] for r in rows], [1, 2, 3, 4])
        self.assertEqual([r["visible_before_release"] for r in rows],
                         [[True, True], [False, True], [False, False], [False, False]])
        self.assertEqual(rows[1]["swap_ms"], [-5, -3])
        self.assertTrue(rows[2]["definite"])
        self.assertFalse(rows[3]["possible"])
        links[1]["pipeline"]["swap_us"] = 14000
        with self.assertRaisesRegex(ValueError, "invalid reserve swap"):
            run(0)
        del links[1]["display_us"]
        with self.assertRaisesRegex(ValueError, "unlinked reserve presentation"):
            run(0)

    def test_travel_limits_exclude_join_and_closure_and_preserve_zero(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["limit_windows"]
        window = dict(join=6, last_open=4, draws=[dict(index=i, shift_upper_m=v, offset_range_m=[0, v])
                      for i, v in enumerate([.09, .06, .02, 0, .08, .05], 1)])
        limits = [dict(limit=i, join=j) for i, j in enumerate([6, None, 4, 3, 2]+[1]*8, 4)]
        rows = measure(window, limits)["limits"]
        for row in rows[:3]:
            self.assertIsNone(row["max_shift_upper_m"])
        self.assertEqual(rows[3]["max_shift_upper_m"], 0)
        self.assertEqual(rows[4]["first_open_after_join"], 3)
        self.assertEqual(rows[4]["first_shift_upper_m"], .02)
        self.assertEqual(rows[-1]["max_shift_upper_m"], .06)
        with self.assertRaisesRegex(ValueError, "control"):
            measure(window, limits[1:])
        del window["draws"][2]
        with self.assertRaisesRegex(ValueError, "missing travel"):
            measure(window, limits)

    def test_motion_hold_ready_checks_every_cycle_from_resize_completion(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["renderer_gestures"]
        frames = [[0, 1, 702], [1200, 1201, 1203], [1300, 1301, 1402], [1900, 1901, 1903]]
        samples = [dict(renderer=dict(ratio=r, resize=dict(start=f[1], end=f[2]-1)))
                   for r, f in zip((.65, 1, .65, 1), frames)]
        trace = dict(walkFrames=frames, walkDisplays=samples, motionHold="ready")
        client = dict(presses=[dict(side="street", downAtUnixMs=0, upAtUnixMs=800),
                               dict(side="courtyard", downAtUnixMs=1250, upAtUnixMs=1500)],
                      keys=[dict(atUnixMs=t, name="keydown" if i%2 == 0 else "keyup", target="walk", trusted=True)
                            for i, t in enumerate((0, 800, 1250, 1500))])
        self.assertEqual([c["after_resize_ms"] for c in measure(trace, client)["cycles"]], [500, 500])
        for i in (0, 2):
            samples[i]["renderer"]["resize"]["end"] += .25
            with self.assertRaisesRegex(ValueError, "post-resize dwell"):
                measure(trace, client)
            samples[i]["renderer"]["resize"]["end"] -= .25
        for sample in samples:
            del sample["renderer"]["resize"]
        with self.assertRaisesRegex(ValueError, "post-resize dwell"):
            measure(trace, client)

    def test_motion_hold_requires_uninterrupted_reduction_until_key_up_and_final_restore(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["renderer_gestures"]
        frames = [[t, t+1, t+2] for t in (10, 20, 40, 50, 60, 80)]
        samples = [dict(renderer=dict(ratio=r)) for r in (1, .65, .65, .65, .65, 1)]
        samples[1]["renderer"]["resize"] = dict(start=21, end=21.5)
        samples[-1]["renderer"]["resize"] = dict(start=81, end=82)
        trace = dict(walkFrames=frames, walkDisplays=samples, motionHold="key")
        client = dict(presses=[dict(side="street", downAtUnixMs=5, upAtUnixMs=30),
                               dict(side="courtyard", downAtUnixMs=35, upAtUnixMs=70)],
                      keys=[dict(atUnixMs=t, name="keydown" if i%2 == 0 else "keyup", target="walk", trusted=True)
                            for i, t in enumerate((5, 30, 35, 70))])
        result = measure(trace, client)
        self.assertEqual(result["presses"][0]["resize_ms"], .5)
        self.assertEqual(result["full_after_release_ms"], 12)
        self.assertEqual(result["cycles"], [dict(reduced=1, restored=5, resize_ms=.5, after_resize_ms=59.5)])
        trace["motionScale"] = "51"
        with self.assertRaisesRegex(ValueError, "unknown motion scale"):
            measure(trace, client)
        trace["motionScale"] = "50"
        for sample in samples[1:-1]:
            sample["renderer"]["ratio"] = .5
        self.assertEqual(measure(trace, client), result)
        del trace["motionScale"]
        for sample in samples[1:-1]:
            sample["renderer"]["ratio"] = .65
        samples[-1]["renderer"]["ratio"] = .65
        with self.assertRaisesRegex(ValueError, "missing final"):
            measure(trace, client)
        samples[-1]["renderer"]["ratio"] = 1
        samples[3]["renderer"]["ratio"] = 1
        with self.assertRaisesRegex(ValueError, "held motion"):
            measure(trace, client)
        trace["motionHold"] = None
        self.assertEqual(measure(trace, client)["presses"][1]["reduced"], 2)
        client["keys"][0]["trusted"] = False
        with self.assertRaisesRegex(ValueError, "motion hold keys"):
            measure(trace, client)

    def test_renderer_costs_split_resize_and_match_the_actual_buffer(self):
        module = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))
        costs = module["renderer_costs"]
        frames = [[0, 1, 21], [25, 30, 80], [90, 92, 130]]
        samples = [dict(buffer=dict(full=[427, 252], width=277 if i else 427, height=163 if i else 252),
                        renderer=dict(start=start, end=end, calls=90, triangles=501, ratio=.65 if i else 1))
                   for i, (start, end) in enumerate([(2, 19), (52, 79), (93, 128)])]
        samples[1]["renderer"]["resize"] = dict(start=31, end=51, **{"from": 1, "to": .65})
        rows = costs(frames, samples)
        self.assertEqual([rows[1][k] for k in ("before_ms", "resize_ms", "render_ms", "after_ms")], [2, 20, 27, 1])
        groups = module["renderer_groups"](rows)
        self.assertEqual(groups["resized"]["long"], 1)
        self.assertEqual(groups["resized"]["render_over_33_3"], 0)
        self.assertEqual(groups["stable"]["render_over_33_3"], 1)
        self.assertEqual(groups["stable"]["longest"]["index"], 2)
        self.assertIsNone(costs(frames, [{}, {}, {}]))
        for patch in (dict(start=50), dict(end=81), dict(ratio=1), dict(resize=None), dict(calls=-1)):
            with self.assertRaises(ValueError):
                costs(frames, [samples[0], dict(samples[1], renderer=dict(samples[1]["renderer"], **patch)), samples[2]])
        with self.assertRaisesRegex(ValueError, "invalid renderer interval"):
            costs(frames, samples[:2]+[dict(buffer=samples[2]["buffer"])])

        with self.assertRaisesRegex(ValueError, "wrong renderer dimensions"):
            costs(frames, samples, .5)
        for sample in samples[1:]:
            sample["renderer"]["ratio"] = .5
            sample["buffer"].update(width=213, height=126)
        with self.assertRaisesRegex(ValueError, "invalid resize"):
            costs(frames, samples, .5)
        samples[1]["renderer"]["resize"]["to"] = .5
        self.assertEqual(len(costs(frames, samples, .5)), 3)
        samples[-1]["buffer"]["width"] += 1
        with self.assertRaisesRegex(ValueError, "wrong renderer dimensions"):
            costs(frames, samples, .5)

    def test_motion_buffers_use_actual_webgl_dimensions_and_linked_draws(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["motion_buffers"]
        frames = [[t, t+1, t+4] for t in range(0, 100, 10)]
        links = [dict(index=i, display_us=1000*(frame[2]+2)) for i, frame in enumerate(frames)]
        timing = dict(presented=links, spread_us=0, offset_us=1000)
        full = [801, 601]
        samples = [dict(buffer=dict(enabled=True, full=full, width=w, height=h))
                   for w, h in [full, [520, 390], [520, 390], full, full, [520, 390],
                                [520, 390], [520, 390], full, full]]

        def run(quality="motion"):
            return measure(frames, samples, timing, quality, [1, 3], (2, 32), (42, 82), 50, 6)

        result = run()
        self.assertEqual([x["index"] for x in result["transitions"]], [0, 1, 3, 5, 8])
        self.assertEqual(result["approach"]["reduced"], 2)
        self.assertEqual(result["recovery"]["draws"], 4)
        self.assertEqual(result["recovery"]["display_interval_ms"]["median"], 10)
        self.assertEqual(result["preview"]["draws"], 1)
        self.assertIsNone(result["preview"]["display_interval_ms"])
        self.assertEqual(result["correction"]["reduced"], 2)
        self.assertEqual(result["recovery"]["work_ms"]["median"], 4)
        self.assertEqual(result["correction"]["presentation_ms"]["p95"], 3)
        with self.assertRaisesRegex(ValueError, "changed motion control"):
            run("default")
        del links[6]["display_us"]
        with self.assertRaisesRegex(ValueError, "unlinked motion draw"):
            run()
        links[6]["display_us"] = 66000
        samples[6]["buffer"]["width"] = 519
        with self.assertRaisesRegex(ValueError, "unexpected drawing buffer"):
            run()
        for sample in samples:
            sample["buffer"].update(width=801, height=601)
        with self.assertRaisesRegex(ValueError, "never reduced"):
            run()
        for sample in samples:
            sample["buffer"]["enabled"] = False
        self.assertEqual(run("default")["recovery"]["reduced"], 0)

    def test_opening_stream_matches_the_door_connection_and_observation(self):
        read = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["opening_read"]
        event = dict(door="42", epoch="1", revision="3")
        pose = dict(packet=dict(read=dict(connection=2)))
        stream = dict(connection=2, lane="wt-stream", requestedUnixMs=15, readUnixMs=20)
        change = dict(entity="42", epoch="1", open=True, revision="3", atUnixMs=21,
                      message="componentChanged", streamRead=stream)
        client = dict(states=dict(walker=[change]))
        self.assertEqual(read(client, event, pose, 22), stream)
        for bad in [dict(connection=1), dict(lane="wt-datagram"), dict(requestedUnixMs=25), dict(readUnixMs=23)]:
            change["streamRead"] = dict(stream, **bad)
            with self.assertRaisesRegex(ValueError, "wrong opening stream"):
                read(client, event, pose, 22)
        client["states"]["walker"].append(change)
        with self.assertRaisesRegex(ValueError, "ambiguous opening stream"):
            read(client, event, pose, 22)

    def test_panel_bound_spends_misses_on_tightest_deadlines_including_later_motion(self):
        budget = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["first_open_budget"]
        origin = [0, 0, 0]
        grid = [(98, [1, 0, 0]), (100, [.10, 0, 0]), (110, [.18, 0, 0]),
                (120, [.28, 0, 0]), (130, [.37, 0, 0])]
        # Three draws need 60 ms, two need 25 ms and one needs no additional time.
        self.assertEqual(budget(grid, 1, origin, [200, 225, 260], 100),
                         {"recorded": -5, "unlimited": 20})
        self.assertEqual(budget(grid, 0, origin, [200, 225], 100)["recorded"], -5)
        self.assertEqual(budget(grid, 3, origin, [200], 100), {})
        with self.assertRaisesRegex(ValueError, "opening schedule"):
            budget(grid, 1, origin, [200, 200], 100)

    def test_publication_is_separate_from_durable_decision(self):
        regional = runpy.run_path(str(Path(__file__).with_name("check-door-network-trace.py")))["regional"]
        with TemporaryDirectory() as tmp:
            log = Path(tmp)/"region.log"
            decision = '2026-01-01T00:00:00Z TRACE osage_door_motion: stage="decision" revision=3 open=true\n'
            published = '2026-01-01T00:00:01Z TRACE osage_door_motion: stage="published" revision=3 open=true door=42\n'
            log.write_text(decision)
            marks = {}
            _, decisions = regional(log, publications=marks)
            self.assertEqual(marks, {})
            log.write_text(decision+published)
            self.assertEqual(regional(log, publications=marks), ({}, decisions))
            self.assertEqual(marks["42", 3], (decisions[3][0]+1000, True))
            log.write_text(decision+published+published)
            with self.assertRaisesRegex(ValueError, "ambiguous door publication"):
                regional(log, publications={})

    def test_observed_camera_keeps_unlinked_trigger_out_of_presentation_score(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["observed_scores"]
        frames = [[t, t+1, t+2, t+3, t+4] for t in range(0, 130, 10)]
        samples = [dict(foot=[0, 0, 0]) for _ in frames]
        samples[5].update(trigger=True, foot=[.1, 0, 0], cap_m=.11)
        links = [dict(index=i, display_us=1000*(f[2]+2)) for i, f in enumerate(frames)]
        links[5] = dict(index=5, missing="render")
        timing = dict(presented=links, spread_us=0, offset_us=0)
        args = frames, samples, timing, 48, [0, 0], 40, 100, [(0, [0, 0, 0])]
        result = measure(*args)
        self.assertFalse(result["trigger_linked"])
        self.assertFalse(result["paired_budget_met"])
        self.assertEqual(result["paired_travel_m"], .2)
        self.assertEqual(result["corrected"]["max_jump_m"], 0)
        self.assertEqual(result["draw_end"]["max_jump_m"], .1)
        self.assertEqual(result["presentation_caps"][0]["p95_m"], [0, 0])
        samples[5]["cap_m"] = .01
        with self.assertRaisesRegex(ValueError, "exceeded draw budget"):
            measure(*args)
        samples[5]["cap_m"] = .11
        links[6] = dict(index=6, missing="render")
        with self.assertRaisesRegex(ValueError, "missing animation presentation"):
            measure(*args)


    def test_deferred_receipt_requires_the_next_animation_and_its_presentation(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["observed_scores"]
        frames = [[t, t+1, t+2, t+3, t+4] for t in range(0, 130, 10)]
        samples = [dict(foot=[0, 0, 0]) for _ in frames]
        samples[5].update(receipt=48, phase="projected", foot=[.09, 0, 0], cap_m=.093)
        samples[6].update(foot=[.18, 0, 0], cap_m=.093)
        links = [dict(index=i, display_us=1000*(f[2]+2)) for i, f in enumerate(frames)]
        timing = dict(presented=links, spread_us=0, offset_us=0)
        args = frames, samples, timing, 48, [0, 0], 40, 100, [(0, [0, 0, 0])]
        result = measure(*args)
        approach = measure(*args, approach=(6, 32))
        self.assertEqual(approach["pre_cut"]["samples"], 2)
        self.assertEqual(approach["pre_cut"]["p95_m"], [0, 0])
        options = [dict(index=i, feet=[[.01*n, 0, 0] for n in range(1, 5)]) for i in range(1, 4)]
        paced = measure(*args, approach=(6, 32), approach_rows=options)
        self.assertEqual([x["p95_m"][0] for x in paced["pre_cut"]["reserves"]], [.01, .02, .03, .04])
        with self.assertRaisesRegex(ValueError, "incomplete approach displays"):
            measure(*args, approach=(6, 32), approach_rows=options[1:])
        with self.assertRaisesRegex(ValueError, "missing preceding approach"):
            measure(*args, approach=(2, 32))
        self.assertEqual(result["mode"], "frame")
        self.assertTrue(result["trigger_linked"])
        self.assertTrue(result["paired_budget_met"])
        self.assertEqual(result["paired_travel_m"], .09)
        self.assertEqual(result["first_linked_ms"], 6)
        self.assertEqual([result[k] for k in ("wait_ms", "work_ms", "presentation_ms")], [2, 2, 2])
        self.assertEqual(result["corrected"]["after"]["samples"], 3)
        caps = result["presentation_caps"]
        self.assertEqual(len(caps), 7)
        self.assertEqual(caps[0]["misses"], result["draw_end"]["misses"])
        self.assertEqual(caps[-1]["p95_m"], result["corrected"]["p95_m"])
        rows = [dict(index=1, foot=[.09, 0, 0]), dict(index=2, foot=[.18, 0, 0]),
                dict(index=1, foot=[.09, 0, 0]), dict(foot=[0, 0, 0])]
        replay = dict(first=5, cases=dict(prepared7=rows, instantPrepared7=rows))
        grid = measure(*args, replay=replay)
        self.assertEqual(list(grid["capped_projections"]), ["prepared7"])
        capped = grid["capped_projections"]["prepared7"]
        self.assertEqual([x["cap_ms"] for x in capped], list(range(0, 151, 5)))
        self.assertEqual(capped[-1]["after"]["samples"], 3)
        self.assertEqual({k: capped[-1][k] for k in grid["projections"]["prepared7"]},
                         grid["projections"]["prepared7"])
        self.assertEqual(capped[0]["after"]["misses"], [0, 0])
        self.assertEqual(capped[-1]["after"]["misses"], [1, 1])
        pose = dict(doneUnixMs=47, window=dict(ordinal=8))
        with self.assertRaisesRegex(ValueError, "stale notice"):
            measure(*args, fallback=pose)
        del samples[5]["receipt"]
        samples[5]["ordinal"] = 8
        self.assertEqual(measure(*args, fallback=pose)["mode"], "pose")
        with self.assertRaisesRegex(ValueError, "wrong camera replay trigger"):
            measure(*args, fallback=pose, replay=replay)
        replay["fallback"] = True
        self.assertEqual(measure(*args, fallback=pose, replay=replay)["projections"], grid["projections"])
        samples[5]["receipt"] = 48
        samples[6]["receipt"] = 48
        with self.assertRaisesRegex(ValueError, "mismatched camera receipt"):
            measure(*args)
        del samples[6]["receipt"]
        samples[5]["receipt"] = 47
        with self.assertRaisesRegex(ValueError, "mismatched camera receipt"):
            measure(*args)
        samples[5]["receipt"] = 48
        links[5] = dict(index=5, missing="render")
        with self.assertRaisesRegex(ValueError, "missing animation presentation"):
            measure(*args)

    def test_reach_floor_gives_credit_for_a_tied_presentation_and_ignores_height(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["score"]
        reach = []
        # The first sample can use the first informed draw, the second the next draw.
        measure([0, 10, 25], [[0, 0, 0]]*3, [0, 0], 10, 44, [(0, [.35, 3, 0])],
                informed=10, reach=reach)
        self.assertEqual([round(x, 2) for x in reach], [.25, .15, .15])

    def test_camera_inputs_separate_view_scripts_and_reject_mixed_responses(self):
        camera = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["camera_inputs"]
        names = ("prediction", "shared", "walker", "client", "walk-drain-view")
        assets = {"/route/"+name+".js": hashlib.sha256(name.encode()).hexdigest() for name in names}
        lines = [json.dumps(dict(path=k, sha256=v)) for k, v in assets.items()]
        with TemporaryDirectory() as tmp:
            folder = Path(tmp)
            log = folder/"live-served.ndjson"
            net = dict(complete=True, private_opening=True, walk_admission_hint=True, transport="webtransport",
                       served_assets=assets, server_sha256="s", manifest_sha256="m", launcher_sha256="l",
                       s5_profile_sha256="p", network_helper_sha256="h", walker_send_query=None, profile={})
            def write():
                log.write_text("\n".join(lines))
                net["served_sha256"] = hashlib.sha256(log.read_bytes()).hexdigest()
                (folder/"network.json").write_text(json.dumps(net))
            write()
            common, variant = camera(folder)
            self.assertEqual(set(common["scripts"]), set(names[:3]))
            self.assertEqual(set(variant), set(names[3:]))
            assets["/route/district-walkers.js"] = "district"
            write()
            with self.assertRaisesRegex(ValueError, "mixed camera scripts"):
                camera(folder)
            lines.append(json.dumps(dict(path="/route/district-walkers.js", sha256="district")))
            write()
            self.assertEqual(camera(folder)[0]["scripts"]["district-walkers"], "district")
            assets["/route/passer-pose.js"] = "poses"
            write()
            with self.assertRaisesRegex(ValueError, "mixed camera scripts"):
                camera(folder)
            lines.append(json.dumps(dict(path="/route/passer-pose.js", sha256="poses")))
            write()
            self.assertEqual(camera(folder)[0]["scripts"]["passer-pose"], "poses")
            log.write_text("")
            with self.assertRaisesRegex(ValueError, "changed camera asset log"):
                camera(folder)
            lines.append(json.dumps(dict(path="/route/client.js", sha256="other")))
            write()
            with self.assertRaisesRegex(ValueError, "mixed camera scripts"):
                camera(folder)

    def test_admission_targets_respect_the_received_tail_and_keep_the_notice(self):
        audit = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["admission_targets"]
        control = [dict(index=17, tail=t) for t in (0, 24, 19)] + [{}]
        rows = [dict(index=i, tail=t) for i, t in [(17, 0), (20, 24), (19, 19)]] + [{}]
        self.assertEqual(audit(control, rows, 171, 3), [
            dict(draw=172, original=17, target=20, admitted=24),
            dict(draw=173, original=17, target=19, admitted=19)])
        self.assertEqual(audit(control, control, 171, 0), [])
        with self.assertRaisesRegex(ValueError, "changed admission return"):
            audit(control, rows[:-1], 171, 3)
        for invalid in [dict(index=20, tail=19), dict(index=20, tail=20), dict(index=17, tail=19)]:
            with self.assertRaisesRegex(ValueError, "changed admission target"):
                audit(control, rows[:2]+[invalid, {}], 171, 3)

    def test_camera_clock_replay_charges_return_and_keeps_unmodified_ordinary_positions(self):
        feet = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["replay_feet"]
        samples = [dict(foot=[x, 0, 0], ordinary=[0, 0, 0]) for x in (.1, .2, .3, .4)]
        rows = [dict(index=6, foot=[.18, 0, 0]), dict(foot=[.25, 0, 0])]
        self.assertEqual([p[0] for p in feet(samples, range(4), 1, rows)], [.1, .18, .25, 0])
        samples[-1]["restart"] = {"moving": 2}
        self.assertEqual(feet(samples, range(4), 1, rows)[-1], samples[-1]["foot"])
        with self.assertRaisesRegex(ValueError, "incomplete camera return"):
            feet(samples, range(4), 1, rows[:1])
        rows[-1]["foot"][0] = .28
        with self.assertRaisesRegex(ValueError, "exceeded four steps"):
            feet(samples, range(4), 1, rows)

    def test_preview_receipts_compare_with_last_draw_across_missing_and_held_callbacks(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["preview_receipts"]
        def actor(tick, at, x):
            return dict(name="district-player/2", player=True, tick=str(tick), received=at, foot=[x, 0, 0])
        def sample(index, row):
            return dict(phase="projected", index=index, district=[row])
        moved = actor(13, 69, .2)
        trace = dict(walkFrames=[[10], [50], [90]], walkDisplays=[sample(4, actor(10, 5, 0)),
                     sample(4, actor(12, 45, 0)), sample(8, moved)],
                     heldFrames=[dict(open=True, index=2, at=60), dict(open=True, index=2, at=70, players=[moved])])
        def run():
            return measure(trace, "2", [(0, [0, 0, 0]), (60, [.2, 0, 0])])
        report = run()
        self.assertEqual(report["first_changed_draw"], 2)
        repeat, unknown, held, drawn = report["callbacks"]
        self.assertTrue(repeat["new_tick"])
        self.assertEqual(repeat["change_m"], 0)
        self.assertNotIn("change_m", unknown)
        self.assertEqual(held["change_m"], .2)
        self.assertEqual(drawn["change_m"], .2)
        self.assertEqual(drawn["received_ms"], 59)
        moved["received"] = 71
        with self.assertRaisesRegex(ValueError, "invalid operator receipt"):
            run()
        moved["received"] = 69
        moved["tick"] = "12"
        with self.assertRaisesRegex(ValueError, "stale operator receipt"):
            run()

    def test_preview_pacing_joins_skips_and_checks_residual_and_time(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["pacing_metrics"]
        actor = dict(name="district-player/2", player=True, foot=[0, 0, 0])
        sample = dict(phase="projected", index=4, district=[actor])
        trace = dict(walkDisplays=[{}, sample, sample, dict(phase="projected", index=8)],
                     walkFrames=[[t, t+1, t+5] for t in (0, 10, 70, 180)], heldFrames=[])
        timing = dict(spread_us=0, offset_us=0,
                      presented=[dict(index=i, display_us=t) for i, t in enumerate((0, 20000, 80000, 190000))])
        path = [(0, [0, 0, 0]), (60, [.1, 0, 0]), (170, [.2, 0, 0])]
        arms = [dict(interval=t, near=n, kept=[dict(index=1, gap_mm=.4), dict(index=2, gap_mm=0)], skipped=[])
                for t in (33, 150) for n in (False, True)]
        row = arms[-1]
        row["kept"].pop()
        row["skipped"] = [2]
        def run():
            return measure(trace, timing, "2", path, [0, 0], dict(first=1, end=3, arms=arms))
        run()
        self.assertEqual(row["omitted_work_ms"], 5)
        self.assertEqual(row["operator"][0]["duration_ms"], 170)
        self.assertEqual(row["operator"][0]["displacement_m"], [.2, .2])
        row["kept"][0]["gap_mm"] = .501
        with self.assertRaisesRegex(ValueError, "ineligible"):
            run()
        row["kept"][0]["gap_mm"] = .5
        trace["walkFrames"][2][0] = 160
        with self.assertRaisesRegex(ValueError, "ineligible"):
            run()
        row["skipped"] = []
        with self.assertRaisesRegex(ValueError, "unaccounted"):
            run()

    def test_operator_preview_measures_the_whole_held_display_interval(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["operator_previews"]
        actor = dict(name="district-player/2", player=True, foot=[0, 0, 0])
        trace = dict(walkDisplays=[dict(phase="projected", index=4, district=[actor]),
                                   dict(phase="projected", index=7)], heldFrames=[dict(index=1, open=True)])
        timing = dict(spread_us=0, offset_us=0,
                      presented=[dict(index=i, display_us=t) for i, t in enumerate((10000, 70000))])
        path = [(0, [0, 0, 0]), (30, [.1, 0, 0]), (70, [.2, 0, 0])]
        def run():
            return measure(trace, timing, "2", path, [0, 0])
        self.assertEqual(run(), [dict(index=0, holds=1, duration_ms=60, displacement_m=[.1, .2],
                                      end_error_m=[.1, .2])])
        actor["foot"] = [.3, 0, 0]
        with self.assertRaisesRegex(ValueError, "unverified preview"):
            run()
        trace["walkDisplays"][0]["district"] = []
        self.assertNotIn("end_error_m", run()[0])
        del timing["presented"][1]["display_us"]
        with self.assertRaisesRegex(ValueError, "unlinked operator"):
            run()

    def test_closed_hold_checks_frame_order_and_reports_pending_displays(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["camera_backlog"]
        held = dict(index=2, at=25, ordinal=8, pending=48, applied="42", draining=True,
                    available=True, open=False, revision="2", ownerEpoch="1")
        trace = dict(walkFrames=[[t, t+1, t+2, t+3, t+4] for t in (0, 10, 40, 60)],
                     walkDisplays=[dict(ordinal=i) for i in (6, 7, 9, 10)], heldFrames=[held],
                     states=[dict(source="observe", atUnixMs=30, ownerEpoch="1", previous=dict(revision="2"))],
                     steps=[dict(window=dict(ordinal=8, applied="42", pending=48, draining=True))], acks=[])
        args = trace, 30, 50, [0, 1, 2, 3], [9, 30, 56, 75], .1
        report = measure(*args)
        self.assertEqual(report["held"], 1)
        trace["frozenSetting"] = "33"
        with self.assertRaisesRegex(ValueError, "changed frozen"):
            measure(*args)
        held["interval"] = 33
        self.assertEqual(measure(*args)["frozen_ms"], 33)
        held["interval"] = 120
        with self.assertRaisesRegex(ValueError, "changed frozen"):
            measure(*args)
        held["interval"] = 33
        self.assertEqual(report["opening"], dict(pending=[0, 1], wait_ms=10, work_ms=2, presentation_ms=14, total_ms=26))
        self.assertEqual(report["evidence"]["pending"], [1, 1])
        held["at"] = 31
        with self.assertRaisesRegex(ValueError, "invalid held callback"):
            measure(*args)
        held.update(at=25, pending=47)
        with self.assertRaisesRegex(ValueError, "outside frozen drain"):
            measure(*args)

        trace["states"][0]["revision"] = "3"
        trace["steps"][0]["window"]["ordinal"] = 9
        trace["walkDisplays"][2].update(phase="projected", index=4)
        held.update(index=3, at=48, ordinal=9, open=True, pending=48, revision="3")
        self.assertEqual(measure(*args)["preview_held"], 1)
        trace["previewSetting"] = "150"
        with self.assertRaisesRegex(ValueError, "changed frozen"):
            measure(*args)
        held["interval"] = 150
        trace["walkDisplays"][2]["foot"] = [0, .0004, 0]
        trace["openingPaths"] = [{"from": 0, "to": 4, "feet": [[0, 0, 0]]*4, "end": 41}]
        self.assertEqual(measure(*args)["held_gaps_m"], [.0004])
        trace["walkDisplays"][2]["foot"][0] = .0004
        with self.assertRaisesRegex(ValueError, "held moving preview"):
            measure(*args)
        trace["previewSetting"] = "125"
        with self.assertRaisesRegex(ValueError, "invalid preview refresh"):
            measure(*args)
        del trace["previewSetting"]
        held["interval"] = 33
        trace["walkDisplays"][2]["receipt"] = 46
        with self.assertRaisesRegex(ValueError, "invalid held preview"):
            measure(*args)
        held["at"] = 51
        with self.assertRaisesRegex(ValueError, "invalid held callback"):
            measure(*args)

    def test_inline_slot_requires_free_display_between_linked_frames(self):
        slot = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["extra_slot"]
        frames = [[0, 1, 4, 5, 6], [12, 13, 16, 17, 18]]
        # A receipt during the previous frame waits for the page to become free.
        blocked = slot(frames, [25, 30], {25, 30}, 1, 3, 10, .1)
        self.assertEqual((blocked["wait_ms"], blocked["delay_ms"]), (3, 4))
        self.assertEqual(blocked["overlap_ms"], 5)
        self.assertEqual(blocked["between"], 0)
        self.assertIsNone(blocked["new_slot"])
        self.assertGreater(blocked["queued_slot"], 25)
        # Exact completion and replacement ties are possible, never certain.
        open_slot = slot(frames, [7, 30], {7, 16, 18, 20, 30}, 1, 3, 10, 0)
        self.assertEqual((open_slot["possible"], open_slot["certain"]), (3, 1))
        self.assertEqual(open_slot["first_slot"], 16)
        self.assertEqual(open_slot["new_slot"], 16)
        with self.assertRaisesRegex(ValueError, "missing linked display"):
            slot(frames, [7, 30], {7, 18}, 1, 3, 10, 0)
        with self.assertRaisesRegex(ValueError, "invalid inline opportunity"):
            slot(frames, [7, 30], {7, 30}, 1, 13, 10, 0)

    def test_extra_presentation_spends_one_shared_allowance_even_across_release(self):
        floor = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["paired_floor"]
        anchor = [0, 0, 0]
        grid = [(8, [.18, 0, 0]), (13, [.20, 0, 0]), (23, [.28, 0, 0])]
        args = (grid, [1, 12, 22], [anchor]*3, [[0], [10], [20]], 1, anchor,
                [0, 0], [(9, 15)], [0, .02, .04, .06, .08, .10], 10)
        self.assertEqual(floor(*args, 15), 2)
        self.assertEqual(floor(*args, 15, slot=7), 1)
        # The inline draw cannot use the extension delivered at 9 ms.
        self.assertEqual(floor(*args, 11, slot=7), 2)
        with self.assertRaisesRegex(ValueError, "out-of-order extra display"):
            floor(*args, 15, slot=12)

    def test_camera_floor_holds_previous_foot_and_respects_clock_ties(self):
        floor = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["travel_floor"]
        anchor = [0, 0, 0]
        goal = [.19, 9, 0]
        times, distances = [0, 10, 20], [anchor, .1, .2]
        self.assertEqual(floor([(9, goal), (10, goal)], times, distances, 1, anchor, [0, 0]), 1)
        self.assertEqual(floor([(9, goal)], times, distances, 1, anchor, [-1, 0]), 0)
        self.assertEqual(floor([(10, goal)], times, distances, 1, anchor, [.01, 1]), 1)
        with self.assertRaisesRegex(ValueError, "invalid travel schedule"):
            floor([(10, goal)], [0, 10, 10], distances, 1, anchor, [0, 0])

    def test_closed_window_fill_retains_anchor_and_requires_all_steps(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["closed_window_fill"]
        keys = dict(actor="1", session="2", realm="page", generation=1, ownerEpoch="3", available=True)
        panel = dict(keys, revision="3", open=True, atUnixMs=65)
        def row(ordinal, count):
            return dict(keys, revision="2", open=False, atUnixMs=ordinal, doneUnixMs=ordinal+.5,
                        window=dict(ordinal=ordinal, applied="10", resumeAt=0, pending=count, draining=count == 48))
        anchor = dict(row(50, 46), seq="10", admittedThrough="10", headSeq="56", accepted=True)
        steps = [dict(row(i+1 if i < 46 else i+5, i+1), seq=str(11+i)) for i in range(48)]
        rejected = dict(row(53, 48), accepted=False, previousApplied="10", headSeq="58")
        trace = dict(steps=steps, acks=[anchor, rejected])
        def run():
            return measure(trace, panel, anchor, 58)
        self.assertEqual(run(), dict(ordinal=52, doneUnixMs=52.5, initial=46, added=2))
        verify = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["verify_fill_replay"]
        proof = run()
        verify(dict(fill=proof), dict(fill=dict(proof, max_error_m=0)))
        for bad in ({}, dict(fill=dict(proof, ordinal=51, max_error_m=0)),
                    dict(fill=dict(proof, max_error_m=.0001))):
            with self.assertRaisesRegex(ValueError, "changed closed fill"):
                verify(dict(fill=proof), bad)
        self.assertEqual(anchor["window"]["pending"], 46)
        for patch in (dict(seq="57"), dict(ownerEpoch="8"), dict(open=True), dict(session="3"),
                      dict(atUnixMs=51), dict(window=dict(steps[-1]["window"], draining=False))):
            saved = steps[-1]
            steps[-1] = dict(saved, **patch)
            with self.assertRaises(ValueError):
                run()
            steps[-1] = saved
        rejected["accepted"] = True
        with self.assertRaisesRegex(ValueError, "changed pose"):
            run()
        rejected["accepted"] = False
        del steps[-2]
        with self.assertRaisesRegex(ValueError, "changed closed window"):
            run()

    def test_camera_start_requires_panel_prefix_and_consistent_drain(self):
        run = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["camera_deadlines"]
        identity = dict(actor="1", session="2", realm="page", generation=1, ownerEpoch="1")
        opening = dict(identity, source="observe", atUnixMs=15, revision="3", open=True,
                       available=True, previous=dict(open=False))
        event = dict(identity, epoch="1", revision="3", restart="11", tail="11", admittedUs="20500", at=38)
        frozen = dict(identity, accepted=True, seq="10", headSeq="12", admittedThrough="10", revision="2",
                      open=False, doneUnixMs=13, window=dict(draining=True, pending=2))
        pose = dict(identity, accepted=True, seq="12", headSeq="12", admittedThrough="12",
                    doneUnixMs=80, window=dict(draining=False))
        trace = dict(states=[opening], acks=[frozen, pose])
        feet = [[0, 0, 0]]*6
        steps = {("1", 10+i): (0, i, "Open", [.02*i, 0, 0]) for i in range(3)}
        frames = [[t, t+1, t+2] for t in (0, 10, 20, 40, 60, 80)]
        args = (trace, event, pose, steps, [-1, 1], 0, 10, 75, [(0, [0, 0, 0]), (30, [.14, 0, 0])],
                frames, [f[2]+3 for f in frames], feet, 3)
        result = run(*args)
        early, actual = result["starts"]
        self.assertEqual(result["delivery_indices"]["40"], [None, None])
        self.assertFalse(early["certain"])
        self.assertTrue(actual["actual"])
        self.assertTrue(actual["certain"])
        self.assertEqual(early["delay_from_admission_ms"], [-1.5, .5])
        # Only the first 2 cm were admitted. Even at 60 Hz the second
        # step cannot be used until the acknowledgement at 80 ms.
        self.assertEqual(early["cadence"]["60"]["immediate"], 2)
        event["tail"] = "12"
        self.assertEqual(run(*args)["starts"][0]["cadence"]["60"]["immediate"], 0)
        later = run(*args[:-1], 4)
        self.assertEqual(later["delivery_indices"]["40"], [2, None])
        trace["timeline"] = dict(events=[dict(name="Display::FrameDisplayed", ph="I", ts=t*1000)
                                         for t in args[-3]])
        serial = [f+[f[2], f[2]] for f in frames]
        capture = (*args[:-4], serial, *args[-3:])
        cases = run(*capture, inline_cost=4, offset=0)["extra"]
        self.assertTrue(cases["40"]["ambiguous"])
        observed, = cases["observed"]["endpoints"]
        self.assertTrue(observed["schedule_fits"])
        self.assertEqual(observed["delay_ms"], 2)
        self.assertEqual(observed["between"], 0)
        self.assertIsNone(observed["first_slot_misses"])
        self.assertEqual(observed["new_slot_ms"], 4)
        delayed, = run(*capture, inline_cost=12, offset=0)["extra"]["observed"]["endpoints"]
        self.assertFalse(delayed["schedule_fits"])
        self.assertIsNone(delayed["replaced_misses"])
        opening["atUnixMs"] = 21
        self.assertEqual(len(run(*args)["starts"]), 1)
        frozen["window"]["pending"] = 1
        with self.assertRaisesRegex(ValueError, "unverified closed camera anchor"):
            run(*args)
        frozen["window"]["pending"] = 2
        pose["window"]["draining"] = True
        with self.assertRaisesRegex(ValueError, "changed frozen camera window"):
            run(*args)

    def test_restart_timeline_preserves_ambiguous_receipts_and_first_offers(self):
        run = AUDIT["restart_timeline"]
        samples = [dict(seq=str(n), doneUnixMs=n) for n in (11, 12)]
        writes = [dict(first="11", last="12", atUnixMs=at, predictor=dict(cycle=i))
                  for i, at in enumerate((13, 14))]
        args = (10, 12, samples, writes, {11: 15, 12: 15}, {12: 16}, {11: 17, 12: 18})
        rows = run(*args, {11: 20, 12: 21}, [-1, 1])
        self.assertEqual([r["gateway_ms"] for r in rows], [[15, 17], [15, 16]])
        self.assertEqual([r["cycle"] for r in rows], [0, 0])
        with self.assertRaisesRegex(ValueError, "unordered post-drain"):
            run(*args, {11: 16, 12: 21}, [-1, 1])
        with self.assertRaisesRegex(ValueError, "missing post-drain"):
            run(*args, {11: 20}, [-1, 1])

    def test_credit_fixture_records_queue_before_each_receipt_and_exact_deadlines(self):
        fixture = {}
        AUDIT["credit_schedule"](dict(head=0, admitted=0, second_ms=10),
                                 [(110, 1, 5), (110, 2, 6), (160, 7, 7)], 160, fixture=fixture)
        self.assertEqual(fixture["packets"], [[6000000, 1, 5, 0], [6000000, 2, 6, 3]])
        self.assertEqual(fixture["deadlines"], [6000000, 6000000, 7000000, 8000000])
        self.assertEqual(fixture["end"], 9000000)

    def test_credit_waits_for_both_receipt_and_elapsed_time_and_caps_idle_credit(self):
        run = AUDIT["credit_schedule"]
        anchor = dict(head=0, admitted=0, second_ms=0)
        moves, admissions, rejected = run(anchor, [(100, 1, 5)], 150)
        self.assertEqual(admissions, [(100, 5)])
        self.assertEqual(rejected, {})
        self.assertEqual(moves[:2], [(100, 1), (100, 2)])
        self.assertEqual([n for _, n in moves], [1, 2, 3, 4])
        self.assertAlmostEqual(moves[-1][0], 100 + 2000 / 60)
        # A step at the exact end of the observation cannot be counted.
        self.assertEqual(run(anchor, [(1, 1, 3)], 50)[0][-1][1], 2)

    def test_credit_drops_gaps_retries_and_overflow_without_spending_an_extra_step(self):
        run = AUDIT["credit_schedule"]
        anchor = dict(head=0, admitted=48, second_ms=0)
        packets = [(1, 50, 50), (2, 48, 51), (10, 48, 48), (50, 47, 53), (50, 51, 53)]
        moves, admissions, rejected = run(anchor, packets, 60)
        self.assertEqual([n for _, n in moves], [3, 4, 5])
        self.assertEqual(admissions, [(50, 53)])
        self.assertEqual(rejected, {"gap": 1, "capacity": 1})
        with self.assertRaisesRegex(ValueError, "packet"):
            run(anchor, [(5, 1, 25)], 60)
        with self.assertRaisesRegex(ValueError, "packet"):
            run(anchor, [(10, 1, 2), (9, 2, 3)], 60)

    def test_credit_uses_integer_time_through_long_saturated_intervals(self):
        epoch = 1_800_000_000_000
        packets = [(epoch + i * 400, 24 * i + 1, 24 * (i + 1)) for i in range(150)]
        moves, _, rejected = AUDIT["credit_schedule"](dict(head=0, admitted=0, second_ms=epoch), packets, epoch+60001)
        self.assertEqual(rejected, {})
        self.assertEqual(moves[-1], (epoch+60000, 3600))

    def test_credit_replay_checks_published_heads_and_stops_reusing_feet_at_a_revision(self):
        batches = [dict(head=1, admitted=1, second_ms=0, receipts=0)]
        ranges = [(320, 2, 2, 3), (520, 4, 4, 4)]
        fifo = {1: -5, 2: 356, 3: 356, 4: 560, 5: 710}
        regional = [(at, [0, 0, -n], n) for n, at in enumerate([-5, 360, 362, 580], 1)]
        intervals = {"half": (300, 360), "before_cut": (300, 400), "recovery": (510, 690)}
        event = dict(actor="1", session="2", realm="p", generation=1, seq=1, after=[0, 0, -1])
        ack = dict(event, doneUnixMs=380, accepted=True, seq=1, admittedThrough=1,
                   packet=dict(tick=7, preparedUs=350000))

        def replay():
            return AUDIT["credit_replay"](batches, ranges, fifo, regional, intervals, [0, 0],
                                          [dict(event, doneUnixMs=0)], [ack], {3: (540, True)},
                                          {7: 350}, 2, 3, 4, [0, 1], {7})

        report = replay()
        self.assertEqual(report["recorded_path"], regional)
        gateway = report["gateway_early"]
        self.assertEqual(gateway["revision_changes"], [(4, 520, 580)])
        self.assertNotIn("recovery", gateway)
        self.assertIsNone(gateway["crossing_ms"])
        self.assertEqual(report["regional"]["crossing_ms"], 50)
        self.assertEqual(gateway["first_changed_received"]["projected"], [3, 3])
        self.assertEqual(gateway["changed_split_states"], 1)
        self.assertEqual(report["delay_ms"]["4"]["late"]["first_ms"], 24)
        ack["admittedThrough"] = 2
        with self.assertRaisesRegex(ValueError, "published pose"):
            replay()

    def test_phase_shift_carries_the_queue_and_never_uses_a_slot_after_the_cut(self):
        batches = [dict(tick=1, head=1, admitted=1, receipts=0),
                   dict(tick=2, head=1, admitted=1, receipts=0, cutoff_ms=[10, 11], first_ms=12, second_ms=13),
                   dict(tick=3, head=1, admitted=5, receipts=1, cutoff_ms=[40, 41], first_ms=42, second_ms=43)]
        ranges = [(15, 2, 2, 5)]
        positions = {i: (at, [i, 0, 0]) for i, at in enumerate([0, 1, 42, 43, 73, 74])}

        def replay(delta, mode, end=60):
            path, changes = AUDIT["phase_path"](batches, ranges, positions, end, delta, mode)
            return [(at, n) for at, _, n in path], changes

        self.assertEqual(replay(0, "recorded"), ([(1, 1), (42, 2), (43, 3)], []))
        self.assertEqual(replay(4, "early")[0], [(1, 1), (16, 2), (17, 3), (46, 4), (47, 5)])
        self.assertEqual(replay(4, "late")[0], [(1, 1), (46, 2), (47, 3)])
        self.assertEqual(replay(6, "late", 49)[0], [(1, 1), (18, 2), (19, 3), (48, 4)])
        with self.assertRaisesRegex(ValueError, "recorded service"):
            replay(4, "recorded")

    def test_phase_service_discards_gaps_and_keeps_the_packet_capacity_limit(self):
        batches = [dict(tick=1, head=1, admitted=1, receipts=0),
                   dict(tick=2, head=1, admitted=2, receipts=2, cutoff_ms=[10, 11], first_ms=12, second_ms=13)]
        ranges = [(5, 3, 3, 4), (6, 2, 2, 2)]
        positions = {i: (i * 6, [i, 0, 0]) for i in range(1, 5)}
        path, changes = AUDIT["phase_path"](batches, ranges, positions, 20, 0, "early")
        self.assertEqual([n for _, _, n in path], [1, 2])
        self.assertEqual(changes, [])
        batches[0]["admitted"] = 28
        batches[1].update(head=3, admitted=28, receipts=1, first_ms=24, second_ms=30)
        positions[3] = (8, [3, 0, 0])
        positions[5] = (30, [5, 0, 0])
        _, changes = AUDIT["phase_path"](batches, [(6, 29, 29, 52)], positions, 40, 0, "early")
        self.assertEqual(changes, [])

    def test_inbox_sample_separates_closed_batch_from_later_gateway_progress(self):
        batches = [dict(tick=1, receipts=1, head=0, admitted=1, cutoff_ms=[10, 11], gateway_prefix=[2, 3])]
        ranges = [(5, 1, 1, 1), (9, 2, 2, 2), (10.5, 3, 3, 3), (13, 4, 4, 4)]
        sample = AUDIT["sample_inbox"]
        row = sample(15, [1, 2, 3, 4, 5, None], batches, ranges)
        self.assertEqual(row["sample_prefix"], [4, 4])
        self.assertEqual(row["stages"], ["in_batch", "by_cutoff", "uncertain", "after_cutoff",
                                         "missing", "no_matching_step"])
        overlap = sample(11, [2], batches, ranges)
        self.assertEqual(overlap["stages"], ["overlap"])
        self.assertEqual(AUDIT["inbox_counts"]([dict(overlap, definite=True)])["fits_pair"], [0, 1])
        with self.assertRaisesRegex(ValueError, "baseline"):
            sample(9, [1], batches, ranges)

    def test_inbox_pair_cannot_borrow_a_third_step_or_assume_a_missing_publication(self):
        batches = [dict(tick=1, receipts=0, head=0, admitted=0, cutoff_ms=[5, 6], gateway_prefix=[0, 0],
                        first_ms=7, second_ms=11, prepared_ms=9)]
        ranges = [(8, 1, 1, 1), (10, 2, 2, 3)]
        rows = [dict(AUDIT["sample_inbox"](12, needed, batches, ranges), definite=True)
                for needed in ([1], [1, 2], [3])]
        counts = AUDIT["inbox_counts"](rows)
        self.assertEqual(counts["after_cutoff"], [3, 3])
        self.assertEqual(counts["fits_pair"], [2, 2])
        self.assertEqual(counts["fits_slots"], [1, 2])
        self.assertEqual(rows[1]["slot_replay"], [1, 1])
        self.assertEqual(AUDIT["sample_inbox"](10, [1], batches, ranges)["slot_replay"], [0, 0])
        self.assertEqual(counts["fits_before_preparation"], [1, 2])
        rows[0].pop("prefix_by_preparation")
        self.assertEqual(AUDIT["inbox_counts"](rows)["fits_before_preparation"], [0, 2])

    def test_refill_counter_excludes_straddling_samples(self):
        rows = [dict(before_us=t * 1000, send_us=(t + 2) * 1000, packetized=n)
                for t, n in [(109, 0), (111, 1), (1099, 1), (1160, 3)]]
        report = AUDIT["refill_packet_progress"](rows, [100, 110], 10)
        self.assertEqual(report["initial_ms"], [1, 13])
        self.assertEqual(report["progress_ms"], [989, 1062])
        self.assertEqual(report["samples_before_progress"], 2)
        self.assertEqual(report["first_second_frames_lower"], 0)
        for incomplete in (rows[:-1], rows[-1:]):
            with self.assertRaises(ValueError):
                AUDIT["refill_packet_progress"](incomplete, [100, 110], 10)

    def writer_trace(self):
        trace = dict(sendCalls=[], walkWrites=[], datagramWrites=[],
                     steps=[dict(seq=5, doneUnixMs=50, window=dict(draining=True, ordinal=2))],
                     acks=[dict(seq=6, accepted=True, atUnixMs=150, doneUnixMs=152, window=dict(ordinal=3),
                                packet=dict(tick=12, receivedUnixMs=145, preparedUs=120000))])
        for i, (at, settled, last) in enumerate([(60, 75, 5), (80, 119, 5), (105, 121, 5), (155, 168, 6)]):
            key = dict(id=i, realm=1, connection=1)
            trace["sendCalls"].append(dict(cycle=i, atUnixMs=at, doneUnixMs=at+1, desiredSize=1, offeredEnd=5))
            trace["walkWrites"].append(dict(**key, lane="wt-datagram", predictor=dict(cycle=i),
                                            atUnixMs=at, doneUnixMs=at+1, last=last))
            trace["datagramWrites"].append(dict(**key, ok=True, settledUnixMs=settled, desiredSize=1))
        return trace

    def test_refill_keeps_earlier_settled_retries_and_later_changed_end(self):
        report = AUDIT["refill_writer"](self.writer_trace(), [100, 110], [-1, 1], 130, 5, 5)
        self.assertEqual(report["pending_at_restore"], [1, 2])
        self.assertEqual(report["first_positive_ms"], [0, 56])
        self.assertEqual(report["first_offer_ms"], [0, 56])
        self.assertEqual(report["endpoint_offers"], 3)
        self.assertEqual(report["endpoint_to_gateway_ms"], [24, 71])
        self.assertEqual(report["pose_to_new_end_ms"], 3)
        self.assertEqual(report["new_end_to_gateway_ms"], [-26, -24])

    def test_refill_rejects_bad_promises(self):
        for bad in [dict(connection=2), dict(settledUnixMs=78), dict(id=0), dict(desiredSize=0)]:
            trace = self.writer_trace()
            trace["datagramWrites"][1].update(bad)
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                AUDIT["refill_writer"](trace, [100, 110], [-1, 1], 130, 5, 5)

    def test_both_independent_clocks_enforce_the_declared_order(self):
        first = dict(visit="first", probe_monotonic_ns=[1, 10], server_unix_us=[40, 50])
        second = dict(visit="second", probe_monotonic_ns=[11, 15], server_unix_us=[51, 60])
        AUDIT["ordered"](first, second)
        for key in ("probe_monotonic_ns", "server_unix_us"):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, key):
                AUDIT["ordered"](first, {**second, key: first[key]})

    def test_missing_agreement_keeps_both_other_differences_and_the_null(self):
        a = dict(cut_bytes=100, restored_to_crossing_ms=500., restored_to_agreement_ms=750.)
        b = dict(cut_bytes=95, restored_to_crossing_ms=600., restored_to_agreement_ms=None)
        self.assertEqual(AUDIT["compare"](a, b), dict(cut_bytes=-5, restored_to_crossing_ms=100.,
                                                     restored_to_agreement_ms=None))
        self.assertIsNone(AUDIT["compare"](b, a)["restored_to_agreement_ms"])

    def recovery(self, target=12, refill=105, step=108):
        samples = [
            dict(seq=n, applied_ms=t, pred_ms=t - 10, revision="3", panel=panel, error_m=error,
                 ack_accepted=ack is not None, ack_ms=ack)
            for n, t, panel, error, ack in (
                (10, step, "Open", .02, 140), (11, 109, "Open", .04, None),
                (12, 142, "Open", .001, 180), (13, 144, "Closed", .12, None),
            )
        ]
        stable = {"first_seq": target} if target else None
        return AUDIT["recovery"](100, samples, stable, {10: refill, 11: 105, 12: 135},
                                 {9: 80, 10: 108.1, 11: 109.1, 12: 142.1}, [-1, 1])

    def test_recovery_keeps_unacknowledged_peak_and_excludes_closed_tail(self):
        r = self.recovery()
        self.assertEqual([r[k] for k in ("restore_to_refill_ms", "refill_to_first_step_ms",
                                         "first_step_to_agreeing_step_ms", "agreeing_step_to_ack_ms")],
                         [5, 3, 34, 38])
        self.assertEqual((r["peak_error_m"], r["peak_offset"], r["agreement_offset"]), (.04, 1, 2))
        self.assertAlmostEqual(r["empty_after_first_ms"], 25.9)
        self.assertEqual(r["longest_empty_before_offset"], 2)
        self.assertIsNone(r["longest_empty_timing"]["before_previous_ack_ms"])
        self.assertEqual(len(r["trace"]), 3)
        self.assertIsNone(r["trace"][1]["ack_after_first_ms"])

    def test_unobserved_agreement_preserves_observed_recovery(self):
        r = self.recovery(target=None)
        self.assertEqual(r["peak_error_m"], .04)
        for key in ("agreement_offset", "first_step_to_agreeing_step_ms", "agreeing_step_to_ack_ms"):
            self.assertIsNone(r[key])

    def test_recovery_rejects_nonempty_fifo_misordered_step_and_closed_target(self):
        for args in (dict(refill=99), dict(step=104), dict(step=109), dict(target=13)):
            with self.subTest(args=args), self.assertRaises(ValueError):
                self.recovery(**args)

    def test_gap_clips_clock_bounds_and_preserves_signed_browser_time(self):
        prior = dict(ack_ms=119, ack_accepted=True)
        timing = AUDIT["gap_timing"](prior, dict(pred_ms=100), 100, 120, [-2, 3])
        self.assertEqual(timing["before_previous_ack_ms"], [17, 20])
        self.assertEqual(timing["before_next_prediction_ms"], [0, 3])
        self.assertEqual(timing["previous_ack_to_next_prediction_ms"], -19)

    def publication(self, packet_session="2", received=119, pop_source=102000, pop=104000, read=None):
        ack = dict(session="2", actor="19", seq="7", accepted=True, atUnixMs=120,
                   packet=dict(session=packet_session, tick="35", preparedUs="102000", receivedUnixMs=received))
        if read is not None:
            ack["packet"]["read"] = read
        sample = dict(seq=7, tick=34, applied_ms=101, ack_ms=120)
        key = (2, 35, "state", 0)
        events = {(key, "offer"): (103000, 105000, 102000), (key, "pop"): (pop, pop, pop_source)}
        return AUDIT["publication"](ack, sample, "2", "19", events, [-2, 3], 5 if read is not None else None)

    def test_writer_can_pop_before_offer_returns(self):
        row = self.publication()
        self.assertEqual(row["step_to_prepare_ms"], 1)
        self.assertEqual(row["prepare_to_offer_ms"], 1)
        self.assertEqual(row["offer_start_to_pop_ms"], 1)
        self.assertEqual(row["pop_to_sdk_ms"], [13, 18])
        self.assertEqual(row["sdk_to_reconcile_ms"], 1)
        self.assertEqual(self.publication(received=103)["pop_to_sdk_ms"], [0, 2])

    def test_pose_join_rejects_wrong_session_stamp_and_impossible_order(self):
        for args in (dict(packet_session="9"), dict(pop_source=102001), dict(received=99),
                     dict(received=121), dict(pop=102999)):
            with self.subTest(args=args), self.assertRaises(ValueError):
                self.publication(**args)

    def test_reader_clock_splits_early_and_late_requests(self):
        read = dict(connection=5, lane="wt-datagram", requestedUnixMs=90, readUnixMs=117)
        row = self.publication(read=read)
        self.assertEqual(row["pop_to_read_request_ms"], [0, 0])
        self.assertEqual(row["pop_to_read_completion_ms"], [11, 16])
        self.assertEqual(row["read_duration_ms"], 27)
        self.assertEqual(row["read_to_sdk_ms"], 2)
        late = self.publication(read=dict(read, requestedUnixMs=112, lane="wt-stream"))
        self.assertEqual(late["pop_to_read_request_ms"], [6, 11])
        for bad in (dict(connection=3), dict(lane="other"), dict(requestedUnixMs=118),
                    dict(readUnixMs=120), dict(readUnixMs=99)):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.publication(read={**read, **bad})

    def test_reader_pair_uses_observed_depth_and_identical_assets_in_either_order(self):
        def receipt(depth, start):
            visit = dict(visit=str(depth), probe_monotonic_ns=[start, start+1], server_unix_us=[start, start+1],
                         cut_bytes=100, restored_to_crossing_ms=500, restored_to_agreement_ms=None)
            return dict(max_datagram_reads=depth, visit=visit, sender="single", profile="S5",
                        served_assets={"sdk": "abc"}, server_sha256="def", manifest_sha256="ghi")

        compare = AUDIT["compare_transports"]
        ordinary = dict(receipt(1, 0), buffer=dict(arm="default", capacity_bytes=1048576, empty_available_bytes=1048544))
        short = dict(receipt(1, 10), buffer=dict(arm="short", capacity_bytes=8192, empty_available_bytes=8160))
        ordinary["visit"]["visit"] = "default"
        short["visit"]["visit"] = "short"
        self.assertEqual(compare(ordinary, short, kind="queue")["order"], ["default", "short"])
        for bad in (dict(max_datagram_reads=8), dict(buffer=ordinary["buffer"]),
                    dict(buffer=dict(short["buffer"], empty_available_bytes=8159))):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                compare(ordinary, {**short, **bad}, kind="queue")
        control = dict(ordinary, buffer=short["buffer"])
        empty = dict(control, repeat_pressure={}, resumption=dict(threshold=0))
        half = dict(short, repeat_pressure={}, resumption=dict(threshold=24))
        self.assertIn("half_minus_empty", compare(empty, half, kind="resume"))
        for left, right in ((half, empty), (empty, empty), (control, half), (empty, short)):
            with self.assertRaises(ValueError):
                compare(left, right, kind="resume")
        continuous = dict(empty, resumption=dict(threshold=0, confirmed_idle=False))
        confirmed = dict(short, repeat_pressure={}, resumption=dict(threshold=0, confirmed_idle=True))
        self.assertIn("confirmed_minus_continuous", compare(continuous, confirmed, kind="idle"))
        timed = dict(target_ms=0, issued_ms=.5, event_ms=1, delivered_ms=15)
        pair = compare(dict(continuous, turn=timed), dict(confirmed, turn=dict(timed, delivered_ms=2)), kind="idle")
        self.assertEqual(pair["turn_skew_ms"], dict(issued_ms=0, event_ms=0, delivered_ms=-13))
        original = dict(confirmed, turn=dict(timed, clock="ordinary"), visit=control["visit"])
        bounded = dict(confirmed, turn=dict(timed, clock="bounded"))
        paced = dict(confirmed, turn=dict(timed, clock="paced"))
        self.assertIn("paced_minus_ordinary", compare(original, paced, kind="pace"))
        wake = dict(confirmed, turn=dict(timed, clock="wake"))
        self.assertIn("wake_minus_bounded", compare(dict(bounded, visit=control["visit"]), wake, kind="wake"))
        deadline = dict(confirmed, turn=dict(timed, clock="deadline"), deadline={})
        with self.assertRaisesRegex(ValueError, "missing timer evidence"):
            compare(dict(wake, visit=control["visit"]), deadline, kind="deadline")
        result = compare(dict(wake, visit=control["visit"], deadline={}), deadline, kind="deadline")
        self.assertIn("deadline_minus_wake", result)
        complete = dict(frames={}, immediate=True, credit=dict(first_source="key", key_to_first_sample_ms=1))
        fraction = dict(frames={}, immediate=False,
                        credit=dict(first_source="frame-entry", key_to_first_sample_ms=10))
        frame = dict(original, turn=dict(timed, clock="frame"), deadline=complete, outbound_deadline=complete)
        partial = dict(confirmed, turn=dict(timed, clock="partial"), deadline=fraction, outbound_deadline=complete)
        result = compare(frame, partial, kind="partial")["partial_starts"]
        self.assertEqual(result["return"], dict(partial_control=False, partial_treatment=True,
                                                frame_supplied_first_step=True, first_sample_delta_ms=9))
        self.assertFalse(result["street"]["partial_treatment"])
        with self.assertRaisesRegex(ValueError, "missing fractional credit"):
            compare(frame, dict(partial, outbound_deadline={}), kind="partial")
        with self.assertRaisesRegex(ValueError, "unexpected movement clocks"):
            compare(original, wake, kind="wake")
        with self.assertRaisesRegex(ValueError, "unexpected movement clocks"):
            compare(original, bounded, kind="pace")
        self.assertIn("bounded_minus_ordinary", compare(original, bounded, kind="clock"))
        for left, right in ((bounded, original), (continuous, bounded), (original, confirmed),
                            (dict(original, resumption=continuous["resumption"]), bounded)):
            with self.assertRaises(ValueError):
                compare(left, right, kind="clock")
        for right in (confirmed, dict(confirmed, turn=dict(timed, target_ms=1000))):
            with self.assertRaisesRegex(ValueError, "unmatched return"):
                compare(dict(continuous, turn=timed), right, kind="idle")
        for left, right in ((confirmed, continuous), (continuous, continuous), (empty, confirmed), (half, confirmed)):
            with self.assertRaises(ValueError):
                compare(left, right, kind="idle")
        candidate = dict(short, repeat_pressure=dict(deferred=2))
        self.assertIn("defer_minus_ordinary", compare(control, candidate, kind="repeat"))
        for left, right in ((ordinary, candidate), (control, short), (dict(control, repeat_pressure={}), candidate),
                            (control, dict(candidate, max_datagram_reads=8))):
            with self.assertRaises(ValueError):
                compare(left, right, kind="repeat")
        with self.assertRaisesRegex(ValueError, "changed buffer"):
            compare(ordinary, dict(short, max_datagram_reads=8))
        self.assertEqual(compare(receipt(1, 10), receipt(8, 0))["order"], ["8", "1"])
        self.assertEqual(compare(receipt(1, 0), receipt(8, 10))["order"], ["1", "8"])
        for bad in (dict(max_datagram_reads=1), dict(served_assets={}), dict(sender="admitted-prefix"), dict(quic_backlog={})):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                compare(receipt(1, 0), {**receipt(8, 10), **bad})

    def test_departure_batch_uses_the_predicted_head_including_prior_unacknowledged_steps(self):
        calls = [dict(applied="7", pending=3, doneUnixMs=90), dict(applied="8", pending=6, atUnixMs=140)]
        steps = [dict(seq=str(n), forward=1, right=0, heading=0, atUnixMs=120, doneUnixMs=121,
                      before=[0, 0, 0], after=[.09, 0, 0]) for n in range(11, 15)]
        measure = AUDIT["departure_batch"]
        result = measure(steps, calls, 100, 11)
        self.assertEqual(result["steps"], 4)
        self.assertAlmostEqual(result["pre_key_ms_lower"], 4000 / 60 - 20.2)
        self.assertAlmostEqual(result["displacement_m"], .09)
        with self.assertRaisesRegex(ValueError, "batch"):
            measure(steps[1:], calls, 100, 11)
        with self.assertRaisesRegex(ValueError, "unobserved"):
            measure(steps, calls[1:], 100, 11)
        with self.assertRaisesRegex(ValueError, "unbracketed"):
            measure(steps, calls, 130, 11)

    def test_cadence_keeps_partial_callbacks_ties_and_older_movement(self):
        calls = [dict(applied="5", pending=n, atUnixMs=t, doneUnixMs=t+1)
                 for n, t in [(5, 0), (10, 20), (10, 25), (12, 40), (13, 75)]]
        steps = [dict(seq=str(n), forward=1, right=0, atUnixMs=t-1, doneUnixMs=t)
                 for n, t in enumerate([8, 10, 12, 14, 16, 33, 35, 73], 11)]
        cadence = AUDIT["MovementCadence"](steps, calls, 11, 80)
        self.assertEqual([r["interval_ms"] for r in cadence.batches], [None, 19, 38])
        self.assertEqual(cadence.phases(10, 0, 0), ["waiting"])
        self.assertEqual(cadence.phases(15, 20, 20), ["departure"])
        self.assertEqual(cadence.phases(16, 33, 34), ["partial"])
        self.assertEqual(cadence.phases(18, 74, 74), ["single_early"])
        # A pose replay can tie the final step. Its age still starts at the step.
        cadence.observe([17, 17], [.11, .09], [50, 50], 0, 51, 52, 13, 10)
        self.assertEqual(cadence.groups["all"]["samples"], [1, 1])
        self.assertEqual(cadence.groups["all"]["over_10_cm"], [0, 1])
        for phase in ("multi_early", "multi_late"):
            self.assertEqual(cadence.groups[phase]["samples"], [0, 1])
        cadence.observe([17], [.12], [35], 0, 53, 53, 13, 10)
        for key in ("over_with_five_older", "over_with_older_queued", "over_with_older_outside"):
            self.assertEqual(cadence.groups["all"][key], [1, 2])
        # Five unapplied neutral inputs do not count as older movement.
        cadence.observe([15], [.12], [16], 0, 16, 16, 10, 5)
        self.assertEqual(cadence.groups["departure"]["over_with_five_older"], [0, 0])
        with self.assertRaisesRegex(ValueError, "missing or excessive"):
            AUDIT["MovementCadence"](steps[:-1], calls, 11, 80)
        with self.assertRaisesRegex(ValueError, "unobserved movement head"):
            cadence.phases(19, 80, 80)

    def test_partial_frame_deadline_uses_credit_once_and_matches_trusted_key(self):
        class Run:
            first = 5
            first_done = 112
            by_head = {5: dict(last=5, steps=1, timer=dict(source="frame-entry", atUnixMs=111)),
                       6: dict(last=6, timer=dict(source="interval", atUnixMs=131))}
            batches = list(by_head.values())

        record = dict(previousUnixMs=96, remainderMs=3, atUnixMs=100, creditMs=7,
                      dueUnixMs=100+1000/60-7)
        check = AUDIT["start_credit"]
        credit = check([record], Run, 99, 101, "partial")
        self.assertAlmostEqual(credit["remaining_ms"], 1000/60-7)
        self.assertTrue(credit["armed"])
        frames = [[80, 81, 82, 83, 84], [111, 113, 120, 121, 122]]
        result = AUDIT["frame_window"](frames, Run, 101, credit)
        self.assertEqual(result["step"], 1)
        self.assertAlmostEqual(result["overdue_ms"], 18-1000/60)
        with self.assertRaisesRegex(ValueError, "ambiguous"):
            check([record, record], Run, 99, 101, "partial")
        with self.assertRaisesRegex(ValueError, "invalid movement credit"):
            check([dict(record, creditMs=10)], Run, 99, 101, "partial")
        with self.assertRaisesRegex(ValueError, "partial frame deadline"):
            check([dict(record, dueUnixMs=116)], Run, 99, 101, "partial")
        with self.assertRaisesRegex(ValueError, "before credit accrued"):
            Run.by_head[6]["timer"]["atUnixMs"] = 121
            check([record], Run, 99, 101, "partial")
        Run.by_head[6]["timer"]["atUnixMs"] = 131
        Run.by_head[5]["timer"]["source"] = "interval"
        control = check([dict(record, dueUnixMs=None)], Run, 99, 101, "frame")
        self.assertFalse(control["armed"])
        Run.by_head[5]["timer"].update(source="key", atUnixMs=100)
        with self.assertRaisesRegex(ValueError, "incomplete credit"):
            check([record], Run, 99, 101, "partial")
        full = dict(record, previousUnixMs=70, creditMs=1000/60, dueUnixMs=100+1000/60)
        self.assertAlmostEqual(check([full], Run, 99, 101, "partial")["remaining_ms"], 1000/60)
        Run.batches.append(dict(last=7, timer=dict(source="interval", atUnixMs=132)))
        with self.assertRaisesRegex(ValueError, "before credit accrued"):
            check([full], Run, 99, 101, "partial")

    def test_frame_occupancy_clips_draw_time_and_keeps_boundary_ties(self):
        class Run:
            first = 5
            by_head = {5: dict(timer=dict(source="key", atUnixMs=100)),
                       6: dict(timer=dict(source="interval", atUnixMs=140))}

        frames = [[0, 2, 4, 5, 6], [110, 114, 124, 125, 126], [135, 136, 137, 138, 139],
                  [150, 151, 152, 153, 154]]
        def measure(rows, run):
            return AUDIT["frame_window"](rows, run, 72)
        result = measure(frames, Run)
        self.assertEqual(result["callback_ms"], 20)
        self.assertEqual(result["draw_ms"], 11)
        self.assertAlmostEqual(result["overdue_ms"], 40-1000/60)
        self.assertAlmostEqual(result["overdue_callback_ms"], 30-1000/60)
        self.assertAlmostEqual(result["overdue_draw_ms"], 25-1000/60)
        self.assertEqual([o["before_timer_ms"] for o in result["earlier_boundaries"]], [15, 5, 2])
        with self.assertRaisesRegex(ValueError, "incomplete frame"):
            measure(frames[:-1], Run)
        with self.assertRaisesRegex(ValueError, "unordered frame"):
            measure([frames[0], frames[2], frames[1], frames[3]], Run)
        Run.by_head[6]["timer"].update(source="frame-exit", atUnixMs=125)
        self.assertEqual(measure(frames, Run)["earlier_boundaries"], [])
        Run.by_head[6]["timer"].update(source="frame-entry")
        with self.assertRaisesRegex(ValueError, "unmatched frame"):
            measure(frames, Run)
        Run.by_head[6]["timer"].update(atUnixMs=135)
        self.assertEqual(measure(frames, Run)["callback_ms"], 16)
        Run.by_head[5]["timer"].update(source="interval")
        waiting = measure(frames, Run)
        self.assertFalse(waiting["synchronous"])
        self.assertEqual(waiting["step"], 1)
        self.assertEqual(waiting["wait_ms"], 28)
        self.assertAlmostEqual(waiting["overdue_ms"], 28-1000/60)
        self.assertEqual(waiting["earlier_boundaries"], [])

    def test_sustained_frame_slots_exclude_departure_and_count_only_one_boundary_per_batch(self):
        class Run:
            first = 5
            batches = [dict(first=a, last=b, timer=dict(atUnixMs=t), call_index=i)
                       for i, (a, b, t) in enumerate([(5, 5, 0), (6, 8, 50), (9, 10, 100),
                                                       (11, 11, 121), (12, 12, 180)])]
            by_head = {6: batches[1], 11: batches[3]}

        frames = [[18, 19, 20, 21, 22], [66.8, 67, 68, 70, 71], [80, 81, 82, 83, 84],
                  [120.9, 121, 122, 123, 124]]
        slots = AUDIT["sustained_frame_slots"](frames, Run, 11)
        self.assertEqual(slots, [dict(seq=9, interval_ms=50, source="exit", earlier_ms=30),
                                 dict(seq=11, interval_ms=21)])
        with self.assertRaisesRegex(ValueError, "missing half-metre"):
            AUDIT["sustained_frame_slots"](frames[:-1], Run, 11)

    def test_second_step_observes_one_clock_even_if_both_timers_are_ready(self):
        def measure(policy="deadline", source="deadline", timer=117, armed=True, start="key", third=None):
            steps = [dict(seq=str(n), forward=1, right=0, atUnixMs=t, doneUnixMs=t+1)
                     for n, t in [(5, 101), (6, 125)]]
            calls = [dict(applied="4", pending=0, doneUnixMs=90),
                     dict(applied="4", pending=1, atUnixMs=103, doneUnixMs=104,
                          timer=dict(source=start, atUnixMs=100, armed=armed)),
                     dict(applied="4", pending=2, atUnixMs=127, doneUnixMs=128,
                          timer=dict(source=source, atUnixMs=timer, armed=False))]
            if third:
                steps.append(dict(seq="7", forward=1, right=0, atUnixMs=145, doneUnixMs=146))
                calls.append(dict(applied="4", pending=3, atUnixMs=147,
                                  timer=dict(source=third, atUnixMs=144, armed=False)))
            return AUDIT["MovementCadence"](steps, calls, 5, 150).verify_deadline(policy, 99)

        self.assertEqual(measure(), dict(immediate=True, armed=True, second_source="deadline",
                                         key_to_second_timer_ms=18, between_timers_ms=17))
        self.assertEqual(measure(source="interval")["second_source"], "interval")
        for start in ("frame-entry", "frame-exit"):
            self.assertFalse(measure(policy="partial", start=start, source="interval", armed=False)["immediate"])
            with self.assertRaisesRegex(ValueError, "invalid deadline start"):
                measure(policy="frame", start=start, source="interval", armed=False)
        for source in ("frame-entry", "frame-exit"):
            self.assertEqual(measure(policy="frame", source=source, armed=False)["second_source"], source)
            with self.assertRaisesRegex(ValueError, "unexpected deadline"):
                measure(policy="wake", source=source, armed=False)
        self.assertFalse(measure(policy="wake", source="interval", armed=False)["armed"])
        self.assertFalse(measure(start="interval", armed=False, source="interval")["immediate"])
        with self.assertRaisesRegex(ValueError, "stale deadline"):
            measure(third="deadline")
        self.assertEqual(measure(third="interval")["second_source"], "deadline")
        with self.assertRaisesRegex(ValueError, "duplicate interval"):
            measure(timer=110)
        with self.assertRaisesRegex(ValueError, "unexpected deadline"):
            measure(policy="wake", armed=False)
        with self.assertRaisesRegex(ValueError, "invalid deadline"):
            measure(armed=False)
        with self.assertRaisesRegex(ValueError, "timer after movement"):
            measure(timer=126)

    def test_cadence_uses_only_feedback_available_before_the_step(self):
        calls = [dict(applied="1", pending=n, atUnixMs=t, doneUnixMs=t+1)
                 for n, t in [(2, 0), (3, 10), (4, 20), (5, 30)]]
        steps = [dict(seq=str(n), forward=1, right=0, atUnixMs=t, doneUnixMs=t+1,
                      window=dict(ordinal=o, applied=str(a)))
                 for n, t, o, a in [(4, 7, 2, 1), (5, 17, 4, 1), (6, 27, 6, 3)]]
        acks = [dict(seq=str(n), admittedThrough=str(cursor), headSeq=str(head), accepted=accepted,
                     window=dict(ordinal=o), doneUnixMs=at)
                for n, cursor, head, accepted, o, at in [(1, 3, 3, True, 1, 7), (0, 0, 4, False, 3, 15),
                                                       (3, 6, 5, True, 5, 27)]]
        cadence = AUDIT["MovementCadence"](steps, calls, 4, 30)
        cadence.measure_feedback(steps, acks, {1: 0, 2: 2, 3: 3, 4: 17}, {1: 1, 2: 17, 3: 20}, [-1, 1])
        first, second, third = cadence.batches
        self.assertEqual(first["queued"], [2, 2])
        self.assertEqual(second["queued"], [1, 3])
        self.assertEqual(second["hint"], 2)
        self.assertFalse(second["fresh"])
        self.assertTrue(third["fresh"])
        self.assertNotIn("hint", third)

    def test_pacing_consumes_a_fresh_report_once_and_times_physical_contact(self):
        calls = [dict(applied="1", pending=n, atUnixMs=t, doneUnixMs=t+1)
                 for n, t in [(5, 0), (6, 10), (7, 20), (9, 30)]]
        steps = [dict(seq=str(n), forward=1, right=0, atUnixMs=t, doneUnixMs=t+1)
                 for n, t in enumerate([8, 18, 24, 27], 7)]
        cadence = AUDIT["MovementCadence"](steps, calls, 7, 31)
        for i, batch in enumerate(cadence.batches):
            batch.update(hint=4, fresh=i!=2, pace=dict(depth=4, fresh=i!=2, due=1 if i==0 else 2,
                                                       continuing=i>0, trim=i==1))
        cadence.verify_pacing()
        client = dict(presses=[{}, dict(downAtUnixMs=5)], normalXZ=[1, 0], hinge=[1, 0, 0], clearance=.3)
        regional = [(1, [1.35, 0, 0], 6), (50, [1.33, 0, 0], 7), (70, [1.30, 0, 0], 8),
                    (90, [1.30, 0, 0], 9)]
        travel = AUDIT["return_travel"](regional, client, 7, [-1, 2], cadence.batches)
        self.assertEqual(travel["key_to_contact_ms"], [63, 66])
        self.assertAlmostEqual(travel["distance_m"], .05)
        self.assertEqual(travel["trimmed_through_contact"], 1)
        self.assertIsNone(travel["half_meter"])
        regional[0] = (1, [1.84, 0, 0], 6)
        travel = AUDIT["return_travel"](regional, client, 7, [-1, 2], cadence.batches)
        self.assertEqual(travel["half_meter"], dict(steps=1, key_to_half_ms=[43, 46],
                                                     first_step_to_half_ms=0, trimmed=0))
        cadence.batches[-1]["pace"]["trim"] = True
        with self.assertRaisesRegex(ValueError, "incorrect number"):
            cadence.verify_pacing()

    def test_departure_pairs_match_inputs_and_bound_the_difference(self):
        def pair(target, order, base):
            result = dict(order=order)
            for i, mode in enumerate(order):
                t = base + 2*i
                result[mode] = dict(visit=dict(visit=mode, probe_monotonic_ns=[t, t+1], server_unix_us=[t, t+1]),
                                    turn=dict(target_ms=target), sender="single", profile="S5", served_assets={},
                                    manifest_sha256="m", server_sha256="s", before_cut=dict(p95_m=[1, 2]),
                                    same_time=dict(p95_m=[3, 5]), return_start=dict(fifo_to_application_ms=2))
            return result
        compare = AUDIT["compare_departures"]
        modes = ["continuous", "confirmed"]
        a, b = pair(0, modes, 0), pair(1000, modes[::-1], 10)
        result = compare(a, b)["settled_minus_now"]["continuous"]
        self.assertEqual(result["before_cut_p95_m"], [-1, 1])
        self.assertEqual(result["recovery_p95_m"], [-2, 2])
        for bad in (pair(0, modes[::-1], 10), pair(1000, modes, 10), pair(1000, modes[::-1], 1),
                    dict(b, confirmed=dict(b["confirmed"], served_assets={"changed": True}))):
            with self.assertRaises(ValueError):
                compare(a, bad)

    def test_timing_separates_dispatch_event_and_delivery_and_checks_the_physical_heading(self):
        def measure(wait=1000, issued=1001, drag=None, heading=.8, extra=False, neutral=0,
                    policy=None, bubble=None):
            move = dict(trusted=True, target="walk", atUnixMs=100, stampMs=80, dx=50)
            move.update(drag or {})
            key = dict(name="keydown", trusted=True, target="walk", atUnixMs=1109, stampMs=1082,
                       turn=[move, move] if extra else [move])
            if bubble is not None:
                key["bubbleUnixMs"] = bubble
            client = dict(turn=dict(targetMs=wait, issuedMs=issued, clock=policy),
                          presses=[{}, dict(downAtUnixMs=1109)], keys=[key])
            steps = [dict(seq=1, atUnixMs=85, doneUnixMs=90, heading=1.),
                     dict(seq=2, atUnixMs=105, doneUnixMs=110, heading=heading, forward=neutral, right=0),
                     dict(seq=3, atUnixMs=1120, doneUnixMs=1121, heading=heading, forward=1, right=0)]
            return AUDIT["turn_timing"](client, steps, dict(seq=3))

        self.assertEqual(measure(), dict(target_ms=1000, issued_ms=1001, event_ms=1002, delivered_ms=1009,
                                         neutral_steps=1, turn_to_sample_ms=1021))
        self.assertTrue(measure(policy="wake", bubble=1123)["sampled_in_handler"])
        self.assertFalse(measure(policy="wake", bubble=1110)["sampled_in_handler"])
        self.assertIsNone(measure(policy="wake", bubble=1121)["sampled_in_handler"])
        for bad in (dict(policy="wake"), dict(bubble=1100), dict(policy="bounded", bubble=1123),
                    dict(issued=1050), dict(wait=500), dict(heading=1), dict(extra=True), dict(neutral=1),
                    dict(drag=dict(trusted=False)), dict(drag=dict(dx=-50)), dict(drag=dict(stampMs=1100))):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                measure(**bad)

    def test_return_start_separates_queued_and_in_flight_neutral_inputs(self):
        steps = [dict(seq=str(n), atUnixMs=at, doneUnixMs=at, forward=forward, right=0)
                 for n, at, forward in [(1, 0, 0), (2, 1, 1), (3, 5, 0), (4, 6, 0), (5, 7, 0), (6, 12, 1)]]
        fifo, applied = {3: 7, 4: 10, 5: 13, 6: 14}, {3: 10, 4: 12, 5: 15, 6: 20}
        audit = AUDIT["return_start"]
        calls = [dict(atUnixMs=at, pending=pending) for at, pending in [(-490, 0), (1, 2), (10, 0)]]
        result = audit(steps, 10, fifo, applied, [-1, 1], calls)
        self.assertEqual(result["last_500_ms"], dict(send_calls=2, calls_without_pending=1, numbered_neutral=4,
                                                     numbered_moving=1))
        with self.assertRaisesRegex(ValueError, "pre-key window"):
            audit(steps, 10, fifo, applied, [-1, 1], calls[1:])
        self.assertEqual(result["neutral_before_key"], 3)
        self.assertEqual(result["neutral_unapplied_at_key"], [2, 3])
        self.assertEqual(result["neutral_queued_at_key"], [0, 2])
        self.assertEqual(result["key_to_application_ms"], [9, 11])
        self.assertEqual(result["fifo_to_application_ms"], 6)
        with self.assertRaisesRegex(ValueError, "no return step"):
            audit(steps, 13, fifo, applied, [-1, 1], calls)

    def test_trailing_saturation_must_be_idle_and_after_release(self):
        def window(i, applied, pending, draining):
            return dict(ordinal=i, applied=str(applied), pending=pending, draining=draining, resumeAt=0)

        steps = [dict(seq="48", window=window(1, 0, 48, True))]
        acks = [dict(seq="48", previousApplied="0", headSeq="48", accepted=True, window=window(2, 48, 0, False))]
        steps.extend(dict(seq=str(i+48), window=window(i+2, 48, i, i == 48), atUnixMs=i, forward=0, right=0)
                     for i in range(1, 49))
        audit = AUDIT["resumption"]
        self.assertEqual(audit(steps, acks, 0)["idle_drain_at_end"], dict(head=96, remaining=48))
        with self.assertRaisesRegex(ValueError, "movement saturation"):
            audit(steps, acks, 49)
        steps[1]["right"] = 1
        with self.assertRaisesRegex(ValueError, "movement saturation"):
            audit(steps, acks, 0)

    def test_neutral_history_separates_initial_window_and_turns(self):
        def step(n, move=0, heading=0):
            return dict(seq=str(n), forward=move, right=0, heading=heading, run=False, before=[1], after=[1],
                        window=dict(applied=str(n-4), pending=4))
        steps = [step(10), step(11, 1), step(12), step(13), step(14, heading=1), step(15, 1)]
        profile = AUDIT["neutral_profile"](steps, 11, 15)
        self.assertEqual(profile["capture"], dict(seq=10, pending_before=3))
        self.assertEqual(profile["stop"]["seq"], 12)
        self.assertEqual((profile["neutral_steps"], profile["neutral_runs"]), (3, 2))
        with self.assertRaisesRegex(ValueError, "incomplete neutral"):
            AUDIT["neutral_profile"](steps[:2] + steps[3:], 11, 15)
        steps[0]["window"]["pending"] = 6
        with self.assertRaisesRegex(ValueError, "invalid pending"):
            AUDIT["neutral_profile"](steps, 11, 15)

    def test_departure_requires_unique_equal_queue_depths(self):
        match = AUDIT["departure_match"]
        for a, b in (([0, 0], [1, 1]), ([1, 2], [1, 2]), ([0, 1], [1, 1])):
            report = match(dict(queued=a), dict(queued=b))
            self.assertFalse(report["matched"])
            self.assertNotIn("recovery_delta_m", report)
        report = match(dict(queued=[0, 0], before_cut=[.1, .2], recovery=[.5, .5]),
                       dict(queued=[0, 0], before_cut=[.1, .1], recovery=[.25, .25]))
        self.assertTrue(report["matched"])
        self.assertEqual(report["before_cut_delta_m"], [-.1, 0])
        self.assertEqual(report["recovery_delta_m"], [-.25, -.25])

    def test_single_neutral_requires_consistent_confirmed_idle(self):
        def window(i, applied, pending):
            return dict(ordinal=i, applied=str(applied), pending=pending, draining=pending == 48,
                        resumeAt=0, confirmedIdle=True, singleNeutral=True)
        steps = [dict(seq="48", window=window(1, 0, 48)), dict(seq="49", window=window(3, 48, 1))]
        acks = [dict(seq="48", previousApplied="0", headSeq="48", accepted=True, window=window(2, 48, 0))]
        audit = AUDIT["resumption"]
        self.assertTrue(audit(steps, acks)["single_neutral"])
        del acks[0]["window"]["singleNeutral"]
        with self.assertRaisesRegex(ValueError, "neutral policy changed"):
            audit(steps, acks)
        steps[0]["window"]["confirmedIdle"] = False
        with self.assertRaisesRegex(ValueError, "invalid neutral policy"):
            audit(steps, acks)

    def test_restart_supply_can_precede_or_follow_exhaustion(self):
        def measure(admitted, restore=100):
            return AUDIT["restart_supply"]([dict(head=48, remaining=24)],
                [dict(seq="48", doneUnixMs=50), dict(seq="49", doneUnixMs=120)],
                [dict(first="25", last="48", atUnixMs=110), dict(first="26", last="49", atUnixMs=130)],
                {49: admitted}, {48: 180}, [-2, 1], restore)

        self.assertEqual(measure(150)["admission_from_tail_ms"], -30)
        self.assertEqual(measure(210)["admission_from_tail_ms"], 30)
        self.assertEqual(measure(150)["offer_from_tail_ms"], [-52, -49])
        with self.assertRaisesRegex(ValueError, "late"):
            measure(120)
        with self.assertRaisesRegex(ValueError, "saturated window"):
            measure(150, 119)

    def test_restart_replays_interleaved_steps_and_acks_in_ordinal_order(self):
        def event(i, applied, pending, draining, **fields):
            return dict(window=dict(ordinal=i, applied=str(applied), pending=pending, draining=draining,
                                    resumeAt=24), **fields)

        steps = [event(1, 0, 48, True, seq="48"), event(5, 24, 25, False, seq="49")]
        acks = [event(2, 23, 25, True, seq="23", previousApplied="0", headSeq="48", accepted=True),
                event(3, 23, 25, True, seq="51", previousApplied="23", headSeq="48", accepted=False),
                event(4, 24, 24, False, seq="24", previousApplied="23", headSeq="48", accepted=True)]
        audit = AUDIT["resumption"]
        self.assertEqual(audit(steps, acks)["restarts"], [dict(head=48, remaining=24)])
        for bad in (dict(ordinal=4), dict(draining=False), dict(pending=24), dict(resumeAt=0)):
            corrupt = dict(acks[0], window={**acks[0]["window"], **bad})
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                audit(steps, [corrupt, *acks[1:]])
        with self.assertRaisesRegex(ValueError, "during drain"):
            audit([steps[0], event(2, 0, 49, True, seq="49")], [])
        with self.assertRaisesRegex(ValueError, "restart"):
            audit(steps[:1], acks)

    def test_repeat_delivery_requires_every_movement_and_reports_trailing_idle(self):
        delivery = AUDIT["repeat_delivery"]
        steps = [dict(actor="1", session="2", seq=str(n), forward=0, right=int(n == 4)) for n in (3, 4, 5)]
        self.assertEqual(delivery(steps, {3: 0, 4: 1}, "1", "2")["trailing_idle_unapplied"], 1)
        with self.assertRaisesRegex(ValueError, "last movement"):
            delivery(steps, {3: 0}, "1", "2")
        with self.assertRaisesRegex(ValueError, "sequence gap"):
            delivery(steps[::2], {3: 0, 4: 1}, "1", "2")

    def test_same_time_uses_completed_heads_and_keeps_clock_and_tie_uncertainty(self):
        def event(at, x):
            return dict(doneUnixMs=at, after=[x, 7, 0], actor="19", session="2", realm="p", generation=1)

        steps = [event(80, 0), event(101, .5), event(115, 1)]
        acks = [event(115, .75)]
        regional = [(99, [0, 0, 0]), (114, [1, 0, 0])]
        r = AUDIT["same_time"](100, 133, [-1, 1], steps, acks, regional)
        self.assertEqual(r["horizontal_bounds_m"], [[0, .5], [0, .25]])
        self.assertEqual(r["p95_m"], [0, .5])
        self.assertEqual(r["samples_above_10_cm"], [0, 2])
        with self.assertRaisesRegex(ValueError, "predictor changed"):
            AUDIT["same_time"](100, 133, [-1, 1], steps, [dict(acks[0], generation=2)], regional)
        with self.assertRaisesRegex(ValueError, "missing foot"):
            AUDIT["same_time"](100, 133, [-1, 1], steps[1:], acks, regional)

    def test_door_stream_tracks_final_chunk_and_requires_same_connection(self):
        measure = AUDIT["opening_stream"]
        self.assertIsNone(measure(dict(atUnixMs=50), 1, 25, [-1, 1]))
        read = dict(connection=1, lane="wt-stream", requestedUnixMs=10, readUnixMs=45)
        def run(**fields):
            return measure(dict(atUnixMs=50, streamRead=dict(read, **fields)), 1, 25, [-1, 1])
        self.assertEqual(run(), dict(requested=10, completed=45, to_component_ms=5))
        self.assertEqual(run(readUnixMs=24)["completed"], 24)
        for override in (dict(connection=2), dict(lane="wt-datagram"), dict(readUnixMs=51),
                         dict(requestedUnixMs=46), dict(readUnixMs=23)):
            with self.assertRaisesRegex(ValueError, "invalid door stream"):
                run(**override)

    def test_sampled_construction_only_excludes_proven_flat_interiors(self):
        refine = AUDIT["sampled_construction"]
        timer = [(0, 3, 5), (9, 12, 5), (13, 16, 7), (20, 23, 7)]
        self.assertEqual(refine([5, 18], timer), [9, 16])
        self.assertEqual(refine([3, 20], timer), [3, 20])
        self.assertEqual(refine([10, 15], timer), [10, 15])
        with self.assertRaisesRegex(ValueError, "no possible packet"):
            refine([4, 8], timer)

    def test_opening_signal_requires_continuous_owner_and_observed_change(self):
        measure = AUDIT["opening_signals"]
        identity = dict(actor="1", session="2", realm="p", generation=1, ownerEpoch="8")
        ack = dict(identity, seq="4", accepted=True, doneUnixMs=120, revision="3")
        panel = dict(identity, open=True, available=True, atUnixMs=110, source="observe", revision="3",
                     previous=dict(revision="2", open=False, available=True, ownerEpoch="7"))
        change = dict(entity="3", owner="door", epoch="8", revision="3", open=True,
                      atUnixMs=109, message="componentChanged")
        client = dict(entity="3", owner="door", epoch="8", states=dict(walker=[change]))
        def run():
            measure(dict(states=[panel], acks=[ack]), client, ack, 4, (100, True), [-1, 1], [], (), None)
        with self.assertRaisesRegex(ValueError, "invalid opening transition"):
            run()
        panel["previous"]["ownerEpoch"] = "8"
        change["atUnixMs"] = 111
        with self.assertRaisesRegex(ValueError, "unordered opening signal"):
            run()
        change["entity"] = "4"
        with self.assertRaisesRegex(ValueError, "ambiguous door change"):
            run()

    def test_panel_bound_retains_clock_tie_and_distinguishes_read_request(self):
        measure = AUDIT["opening_deadline"]
        ack = dict(doneUnixMs=160, packet=dict(preparedUs="128000", read=dict(readUnixMs=149)))
        signals = dict(decision=60, component=99, panel=100, movement=130, pop=129,
                       constructed=[135, 136], requested=140)
        report = measure([[.2, .3]], 100, [0, 0], ack, signals)
        self.assertEqual(report["perfect_after_panel_m"], [0, .3])
        self.assertEqual(report["certain"]["constructed_ms"], [35, 36])
        self.assertEqual(report["possible"]["requested_ms"], [40, 40])
        self.assertEqual(report["possible"]["read_ms"], [49, 49])
        self.assertEqual(report["possible"]["component_ms"], [-1, -1])

    def test_movement_packet_keeps_host_timestamps_separate_from_browser_callbacks(self):
        measure = AUDIT["opening_deadline"]
        ack = dict(doneUnixMs=160, packet=dict(preparedUs="128000", read=dict(readUnixMs=149)))
        moving = dict(prepared=24, pop=26, constructed=[80, 83], requested=55, read=111)
        signals = dict(decision=5, component=105, panel=107, movement=125, pop=129,
                       constructed=[135, 136], requested=140, moving_packet=moving)
        report = measure([[.2, .3]], 100, [-2, 1], ack, signals)
        self.assertEqual(report["possible"]["moving_packet_ms"], dict(
            prepared=-76, pop=-74, constructed=[-20, -17], requested=[-47, -44],
            read=[9, 12], completed=[23, 26]))
        self.assertEqual(report["certain"]["constructed_ms"], [35, 36])

    def test_panel_advance_keeps_the_budget_for_unaffected_misses(self):
        advance = AUDIT["panel_advance"]
        rows = [[0, 0] for _ in range(20)]
        rows[0] = rows[3] = rows[6] = [.2, .2]
        # One miss is allowed. Only two misses precede panel observation.
        self.assertEqual(advance(rows, [1, 1], 100, [0, 2], 180), [0, 0])
        self.assertEqual(advance(rows, [2, 3], 100, [0, 2], 180), [30, 82])
        self.assertEqual(advance(rows, [3, 3], 100, [0, 2], 150), [None, 52])
        self.assertEqual(advance(rows, [4, 4], 100, [0, 2], 180), [None, None])

    def test_restart_pairs_tied_callbacks_and_keeps_earlier_errors(self):
        measure = AUDIT["score_restart"]
        near, edge, far = [0, 0, 0], [.1, 0, 0], [.2, 0, 0]
        restart = dict(release=0, first=10, up=40, rows=[
            dict(at=0, raw=near, feet=[near]*4),
            dict(at=10, raw=near, feet=[near]*4),
            dict(at=10, raw=far, feet=[edge, far, near, far]),
            dict(at=30, raw=edge, feet=[near, edge, far, far])])
        scores = measure(restart, [(0, near, 1)], 0, [0, 0], [[.3, .3], [0, .2], [.1, .1]])
        self.assertEqual(scores["1"]["samples_above_10_cm"], [1, 1])
        self.assertEqual(scores["1"]["cleared"], [0, 1])
        self.assertEqual(scores["2"]["samples_above_10_cm"], [1, 2])
        self.assertEqual(scores["2"]["introduced"], [0, 0])
        self.assertEqual(scores["3"]["introduced"], [1, 1])
        self.assertEqual(scores["4"]["p95_m"], [.3, .3])

    def test_restart_straddles_first_input_and_rejects_uncovered_times(self):
        measure = AUDIT["score_restart"]
        near, far = [0, 0, 0], [.2, 0, 0]
        restart = dict(release=0, first=10, up=20, rows=[
            dict(at=0, raw=far, feet=[far]*4), dict(at=10, raw=near, feet=[near]*4)])
        args = (restart, [(0, near, 1)])
        self.assertEqual(measure(*args, 10, [0, 1], [[.2, .2]])["1"]["p95_m"], [0, .2])
        with self.assertRaisesRegex(ValueError, "key release"):
            measure(*args, 21, [0, 1], [[0, 0]])
        restart["rows"].reverse()
        with self.assertRaisesRegex(ValueError, "restart history"):
            measure(*args, 10, [0, 1], [[0, 0]])

    def test_notice_margin_preserves_window_edges_and_nonmonotone_results(self):
        measure = AUDIT["opening_margin"]
        good, bad = [0, 0], [.2, .2]
        baseline = [bad, bad, bad, bad]
        # An immediate notice introduces a miss. Delivery at sample two
        # clears a later miss without changing the earlier good sample.
        m = measure(0, [0, 0], 0, 50, 0, baseline, [good, good, bad, good], [bad, good, good, good])
        self.assertAlmostEqual(m["certain"]["latest_ms"], 2000/60)
        self.assertFalse(m["certain"]["without_notice"])
        self.assertEqual(m["perfect_window_m"], [0, .2])
        self.assertEqual(m["before"], [0, 1])
        self.assertEqual(m["after"], [0, 1])
        m = measure(0, [-1, 1], 10, 40, 35, baseline, [good, good, [0, .2], good], [good]*4)
        self.assertTrue(m["possible"]["without_notice"])
        self.assertIsNone(m["certain"]["latest_ms"])
        self.assertEqual(m["perfect_window_m"], [.2, .2])
        with self.assertRaisesRegex(ValueError, "unequal opening"):
            measure(0, [0, 0], 10, 40, 0, baseline, [], baseline)

    def test_channel_deadline_bounds_ties_expiry_and_passing_fallback(self):
        module = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))
        deadline = module["opportunity_deadline"]
        slots = [5, 15, 25, 35]
        self.assertEqual(deadline(slots, [0, 0], [25, 25], 10, [40, 40]), [5, 15])
        self.assertEqual(deadline(slots, [-1, 1], [29, 34], 10, [21, 23]), [11, 13])
        self.assertEqual(deadline(slots, [-1, 1], [29, None], 10, [40, 42]), [14, None])
        self.assertEqual(deadline(slots, [0, 0], [None, None], 10, [40, 40]), [None, None])
        with self.assertRaisesRegex(ValueError, "missing pre-deadline"):
            deadline(slots, [0, 0], [5, 5], 0, [40, 40])
        excess = []
        module["score"]([0, 10], [[0, 0, 0], [1, 0, 0]], [0, 0], 10, 40, [(0, [0, 0, 0])],
                        deadlines=excess)
        self.assertEqual(excess, [10, 10+1000/60])

    def test_display_jump_counts_only_survivors_and_bounds_window_edges(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["display_score"]
        feet = [[x, 0, 0] for x in (0, 1, 2, 5)]
        def replay(inserted, clock):
            return measure([0, 5, 9, 20], feet, [1, 10, 21], 0, inserted, 4,
                           clock, 3, 21, [(0, feet[0])])
        result = replay(1, [0, 0])
        self.assertEqual(result["jump_m"], [2, 2])
        self.assertEqual(result["survives"], [False, False])
        self.assertEqual(result["first_ms"], [6, 6])
        loss = replay(None, [-1, 1])
        self.assertEqual(loss["jump_m"], [2, 3])
        self.assertNotIn("before", loss)
        self.assertNotIn("first_ms", loss)

    def test_earlier_reads_include_reordered_offers_and_uncertain_clocks(self):
        earlier = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["earlier_reads"]
        reads = [dict(index=i, readUnixMs=t, tick=str(i), preparedUs="11", bytes=9)
                 for i, t in enumerate([8, 9, 14, 17])]
        offers = {(i, 11, 9): [dict(offered=j) for j in ids]
                  for i, ids in enumerate([[], [2], [3, 7], [6]])}
        def replay():
            return earlier(reads, offers, 4, 5, 10, [-1, 1], 19, [5, 13, 16, 20], 1)
        result = replay()
        self.assertEqual([r["read"] for r in result], [1, 2, 3])
        self.assertEqual([r["possible"] for r in result], [False, True, True])
        self.assertEqual([r["display_upper"] for r in result], [3, 3, 2])
        self.assertEqual(result[0]["delay_ms"], [-2, 0])
        self.assertEqual(result[-1]["gain_ms"], 2)
        offers.clear()
        with self.assertRaisesRegex(ValueError, "missing earlier offer"):
            replay()
        reads[1].pop("tick")
        with self.assertRaisesRegex(ValueError, "unknown earlier datagram"):
            replay()

    def test_trigger_counts_nested_busy_intervals_once(self):
        plan = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["task_schedule"]
        frames = [[0, 1, 4, 5, 6], [10, 11, 15, 16, 17], [18, 19, 20, 21, 22], [30, 31, 32, 33, 34]]
        self.assertEqual(plan(frames, [], 8, 6), ([4, 14, 19, 23, 32], 1, [4, 3, 0]))
        busy = [(7, 10), (8, 9), (16, 19)]
        self.assertEqual(plan(frames, busy, 8, 6), ([4, 14, 21, 26, 32], 1, [6, 6, 0]))

    def test_display_replaces_earlier_draw_and_brackets_ties(self):
        slots = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["display_slots"]
        ends, displays = [1, 4, 5, 12], [2, 5, 10, 15]
        self.assertEqual(list(slots(ends, displays, 0)), [
            (0, 0, {2: 0, 5: 2, 15: 3}), (0, 0, {2: 0, 5: 1, 10: 2, 15: 3})])
        self.assertEqual({(lo, hi) for lo, hi, _ in slots(ends, displays, .5)},
                         {(-.5, 0), (0, .5), (-.5, -.5), (.5, .5)})
        with self.assertRaisesRegex(ValueError, "unbracketed"):
            list(slots(ends, displays[:-1], 0))

    def test_trigger_carries_render_delay_until_an_idle_gap(self):
        plan = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["trigger_schedule"]
        frames = [[0, 1, 4, 5, 6], [10, 11, 15, 16, 17], [18, 19, 20, 21, 22], [30, 31, 32, 33, 34]]
        times, index, delays = plan(frames, 8, 6)
        self.assertEqual(index, 1)
        self.assertEqual(times, [[1, 4], [8, 14], [15, 19], [22, 23], [31, 32]])
        self.assertEqual(delays, [4, 3, 0])
        self.assertEqual(plan(frames, 8, 2)[2], [0, 0, 0])
        for read in (5, 6, 10, 34):
            with self.assertRaisesRegex(ValueError, "overlaps"):
                plan(frames, read, 1)
        with self.assertRaisesRegex(ValueError, "trigger cost"):
            plan(frames, 8, -1)

    def test_trigger_budget_includes_ties_and_rejects_late_first_correction(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["trigger_budget"]
        frames = [[0, 1, 4, 5, 6], [100, 101, 105, 106, 107]]
        near, far = [0, 0, 0], [.2, 0, 0]
        scores = measure(frames, 1, 8, [near, far, far], [0, 1], 12, 14, [(0, far)])
        self.assertEqual(scores[0], dict(latest_ms=4, passing=17))
        self.assertEqual(scores[1], dict(latest_ms=2.75, passing=12))

    def test_draw_score_holds_until_completion_and_bounds_clock_ties(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-notice-draws.py")))["score"]
        near, far = [0, 0, 0], [.2, 0, 0]
        regional = [(1, near), (100, far)]
        feet = [near, far]
        drawn = measure([50, 95], feet, [-1, 1], 100, 120, regional)
        rendered = measure([55, 110], feet, [-1, 1], 100, 120, regional)
        self.assertEqual(drawn["misses"], [0, 0])
        self.assertEqual(rendered["misses"], [1, 1])
        self.assertEqual(rendered["max_jump_m"], .2)
        for t in (99, 100, 101):
            tied = measure([50, t], feet, [-1, 1], 100, 120, regional, informed=t)
            self.assertEqual(tied["before"], [0, 1])
            self.assertEqual(tied["misses"], [0, 1])
            self.assertEqual(tied["p95_m"], [0, .2])
        # A bad new frame at a tie cannot count against the earlier foot.
        reverse = measure([50, 100], [far, near], [-1, 1], 100, 120, regional, informed=100)
        self.assertEqual(reverse["before"], [0, 0])
        with self.assertRaisesRegex(ValueError, "preceding draw"):
            measure([100, 110], feet, [0, 0], 100, 120, regional)
        with self.assertRaisesRegex(ValueError, "draw series"):
            measure([50, 50], feet, [0, 0], 100, 120, regional)

    def test_notice_delivery_preserves_loss_ties_and_a_nonmonotone_delay_limit(self):
        measure = AUDIT["notice_delivery"]
        good, bad = [0, 0], [.2, .2]
        # With one allowed miss, receipt at the third sample is useful.
        # Receipt at the second introduces a second miss.
        lost = [bad, good, bad]+[good]*17
        delivered = [bad, bad, good]+[good]*17
        third = 100+2000/60
        result = measure(100, 90, lost, delivered, dict(early=[110, 110], tie=[third, third],
                                                       on_time=[120, 130], late=[140, 150]))
        self.assertEqual(result["latest_sample_ms"], [third-90]*2)
        scores = result["scores"]
        self.assertEqual(scores["lost"]["misses"], [2, 2])
        self.assertEqual(scores["early"]["misses"], [2, 2])
        self.assertEqual(scores["tie"]["misses"], [1, 2])
        self.assertEqual(scores["on_time"]["p95_m"], [0, 0])
        self.assertEqual(scores["late"], scores["lost"])

    def test_notice_delivery_rejects_reversed_times_and_retains_impossible_endpoint(self):
        measure = AUDIT["notice_delivery"]
        rows = [[0, .2]]
        result = measure(100, 90, rows, rows, {})
        self.assertEqual(result["latest_sample_ms"], [10, None])
        for pair in ([89, 92], [100, 99]):
            with self.assertRaisesRegex(ValueError, "receipt before admission"):
                measure(100, 90, rows, rows, dict(read=pair))
        with self.assertRaisesRegex(ValueError, "unequal notice"):
            measure(100, 90, [], rows, {})

    def test_joint_notice_opens_only_on_delivery_and_preserves_pose_fallback(self):
        measure = AUDIT["score_opening_path"]
        path = [[n*.25, 0, 0] for n in range(6)]
        regional = [(80, path[3], 13)]
        def score(delay, panel=140, release=160, events=((80, 10, 13),), joint=True):
            return measure(path, 10, regional, 100, [-1, 1], panel, release, events,
                           [[.75, .75]], delay, [(85, 80000, 10, 11)], joint=joint)
        # Admission alone cannot change the closed replica. A joint notice
        # can advance the projection at exactly the first receipt sample.
        self.assertEqual(score(20, joint=False)["p95_m"], [.75, .75])
        self.assertEqual(score(20)["p95_m"], [0, 0])
        self.assertEqual(score(21)["p95_m"], [.75, .75])
        self.assertEqual(score(21, panel=90)["p95_m"], [.5, .5])
        self.assertEqual(score(20, panel=100)["p95_m"], [0, 0])
        self.assertEqual(score(20, panel=90, release=100)["p95_m"], [0, .75])
        self.assertEqual(score(20, panel=90, release=98)["p95_m"], [.75, .75])
        for delay, events in ((0, []), (-1, [(80, 10, 13)]), (0, [(80, 10, 13), (90, 12, 14)])):
            with self.assertRaisesRegex(ValueError, "invalid joint notice"):
                score(delay, events=events)

    def test_opening_pose_prefix_waits_for_receipt_and_keeps_tied_tails(self):
        measure = AUDIT["score_opening_path"]
        path = [[n*.25, 0, 0] for n in range(6)]
        regional = [(80, path[3], 13)]
        def score(reports, notices=()):
            return measure(path, 10, regional, 100, [-1, 1], 70, 130, notices, [[.3, .3]], 20, reports)
        first = (80, 50000, 10, 11)
        fresh = (90, 50000, 10, 14)
        self.assertEqual(score([first])["p95_m"], [.5, .5])
        self.assertEqual(score([first, fresh])["p95_m"], [0, 0])
        self.assertEqual(score([first, (101, *fresh[1:])])["p95_m"], [0, .5])
        self.assertEqual(score([(102, *fresh[1:])])["p95_m"], [.3, .3])
        self.assertEqual(score([first], [(70, 10, 15)])["p95_m"], [0, 0])
        with self.assertRaisesRegex(ValueError, "outside opening path"):
            score([(80, 10000, 15, 20)])

    def test_opening_projection_gates_input_by_receipt_panel_and_release(self):
        measure = AUDIT["score_opening_path"]
        path = [[n*.25, 0, 0] for n in range(6)]
        regional = [(80, path[3], 13)]
        def score(panel=90, release=110, delay=20, baseline=None):
            return measure(path, 10, regional, 100, [-1, 1], panel, release,
                           [(70, 10, 12), (80, 11, 15)], baseline or [[.3, .3]], delay)
        # One elapsed interval beyond the initial two service slots.
        self.assertEqual(score()["p95_m"], [0, 0])
        self.assertEqual(score(delay=21)["p95_m"], [.25, .25])
        self.assertEqual(score(delay=31)["p95_m"], [.3, .3])
        self.assertEqual(score(panel=100)["samples_above_10_cm"], [0, 1])
        self.assertEqual(score(release=100)["samples_above_10_cm"], [0, 1])
        self.assertEqual(score(release=98)["p95_m"], [.3, .3])
        self.assertEqual(score(delay=21, baseline=[[0, 0]])["introduced"], [1, 1])
        self.assertEqual(score(delay=31, baseline=[[0, .3]])["introduced"], [0, 0])

    def test_opening_admission_deadline_keeps_tied_receipts_and_panel_gate(self):
        measure = AUDIT["opening_admissions"]
        poses = [dict(accepted=True, seq="4", headSeq="8", admittedThrough="4", doneUnixMs=50,
                      revision="2", open=False, window=dict(draining=True, pending=4)),
                 dict(accepted=False, doneUnixMs=70),
                 dict(accepted=True, seq="5", headSeq="8", admittedThrough="7", doneUnixMs=100)]
        regional = [(30, [0, 0, 0], 4), (70, [.1, 0, 0], 5), (95, [.2, 0, 0], 6)]
        def run(panel):
            deadline = dict(signals=dict(panel=panel), possible=dict(after_restore_ms=100), certain=None)
            return measure(deadline, poses, 5, 8, {5: 55, 6: 60, 7: 60, 8: 80}, regional, 0,
                           [-1, 1], dict(one_way_delay_ms=40, jitter_ms=10))
        early = run(60)
        self.assertEqual(early["confirmed_at_panel"], 0)
        self.assertEqual(early["admitted_at_panel"], [1, 3])
        self.assertEqual(early["first_admission_from_panel_ms"], [-6, -4])
        self.assertIsNone(early["certain"])
        edge = early["possible"]
        self.assertEqual(edge["needed"], 1)
        self.assertEqual(edge["confirmed"], [0, 3])
        self.assertEqual(edge["notice"], {"30": [3, 3], "40": [1, 3], "50": [0, 0]})
        self.assertEqual(run(100)["possible"]["notice"]["30"], [0, 3])
        poses[0].update(seq="5", admittedThrough="6", doneUnixMs=65, window=dict(draining=True, pending=3))
        poses[2].update(doneUnixMs=120)
        late = run(105)
        self.assertEqual(late["confirmed_at_panel"], 2)
        self.assertEqual(late["possible"]["confirmed"], [2, 2])
        self.assertEqual(late["possible"]["usable"], [0, 0])
        self.assertEqual(late["possible"]["notice"]["30"], [0, 0])
        poses[0]["admittedThrough"] = "9"
        with self.assertRaisesRegex(ValueError, "invalid admission evidence"):
            run(105)
        poses[0].update(admittedThrough="7", doneUnixMs=57)
        with self.assertRaisesRegex(ValueError, "confirmation before admission"):
            run(105)

    def test_opening_deadline_uses_first_excess_miss_and_exact_threshold(self):
        measure = AUDIT["opening_deadline"]
        ack = dict(doneUnixMs=160, packet=dict(preparedUs="128000", read=dict(readUnixMs=149)))
        rows = [[.1, .1]] * 20
        rows[0] = [.11, .11]
        rows[3] = [.1, .12]
        report = measure(rows, 100, [-1, 2], ack)
        self.assertEqual(report["allowed"], 1)
        self.assertIsNone(report["certain"])
        self.assertEqual(report["possible"], dict(after_restore_ms=50, prepared_ms=-22,
                                                  read_ms=[-2, 1], completed_ms=[9, 12]))
        rows[6] = [.11, .12]
        self.assertEqual(measure(rows, 100, [-1, 2], ack)["certain"]["after_restore_ms"], 100)

    def test_recovery_floor_keeps_pre_open_samples_and_bounds_ties(self):
        def event(at, x, n):
            return dict(doneUnixMs=at, after=[x, 0, 0], actor="1", session="2",
                        realm="p", generation=1, seq=str(n), window=dict(ordinal=n))
        regional = [(80, [0, 0, 0], 1), (200, [.4, 0, 0], 2), (240, [.5, 0, 0], 3)]
        events = [event(90, -.2, 1), event(110, .4, 2)]
        paths = {2: ([[0, 0, 0], [.4, 0, 0]], 0, 100000)}
        def measure(opening):
            return AUDIT["held_interval"](100, 130, [0, 0], events, [], regional, (-1, 0), opening,
                                          align=True, drain=(2, {2: 90, 3: 210}, ({}, {}), paths))["timed_drain"]
        report = measure(110)
        self.assertEqual(report["cleared"], [1, 1])
        self.assertEqual(report["introduced"], [0, 0])
        self.assertEqual(report["ahead_draining"], [0, 0])
        self.assertEqual(report["behind_before_open"], [1, 1])
        self.assertEqual(report["perfect_after_open"]["p95_m"], [.2, .2])
        tied = measure(100)
        self.assertEqual(tied["behind_before_open"], [0, 1])
        self.assertEqual(tied["perfect_after_open"]["samples_above_10_cm"], [0, 1])

    def test_timed_recovery_reuses_only_current_eligible_replay(self):
        identity = dict(actor="1", session="2", realm="p", generation=1)
        path = [[0, 0, 0], [.2, 0, 0], [.4, 0, 0]]
        ack = dict(identity, accepted=True, seq="1", headSeq="3", admittedThrough="2",
                   packet=dict(preparedUs="100000"), revision="3", open=True, replayCount=2,
                   window=dict(ordinal=1, draining=True), feet=path[0], after=path[2])
        ignored = dict(ack, accepted=False, replayCount=0, window=dict(ordinal=2, draining=True))
        released = dict(ignored, window=dict(ordinal=3, draining=False))
        trace = dict(steps=[], acks=[ack, ignored, released],
                     replays=[dict(identity, ackSeq="1", seq=str(i+2), before=path[i], after=path[i+1])
                              for i in range(2)])
        replay = AUDIT["recovery_replays"](trace, 3)
        foot = AUDIT["recovery_foot"]
        self.assertEqual(foot(ack, 116.666, replay), path[0])
        self.assertEqual(foot(ack, 116.667, replay), path[1])
        self.assertEqual(foot(ignored, 200, replay), path[1])
        self.assertEqual(foot(released, 200, replay), path[2])
        with self.assertRaisesRegex(ValueError, "precedes preparation"):
            foot(ack, 99, replay)
        self.assertFalse(AUDIT["recovery_replays"](trace, 4))
        ack["admittedThrough"] = "4"
        with self.assertRaisesRegex(ValueError, "invalid recovery replay"):
            AUDIT["recovery_replays"](trace, 3)
        ack["open"] = False
        self.assertFalse(AUDIT["recovery_replays"](trace, 3))

    def test_recovery_leads_keep_ties_and_physical_drain_boundaries(self):
        def event(n):
            return dict(doneUnixMs=90, after=[(n-1)*.25, 0, 0], actor="1", session="2",
                        realm="p", generation=1, seq="1", headSeq=str(n), window=dict(ordinal=n))
        regional = [(t, event(n)["after"], n) for n, t in enumerate((80, 110, 140, 180), 1)]
        fifo = {1: 60, 2: 90, 3: 132, 4: 170}
        arrivals = ({3: 115, 4: 155}, {3: 120, 4: 165})
        def measure(at, heads, opening=90):
            return AUDIT["held_interval"](at, at+1, [0, 0], [], [event(n) for n in heads],
                                          regional, (-1, 0), opening, align=True,
                                          drain=(2, fifo, arrivals, {}))["drain"]

        tied = measure(100, [2, 3])["phases"]["draining"]
        self.assertEqual(tied["total"], [1, 1])
        self.assertEqual(tied["held_head"], [0, 1])
        self.assertEqual(tied["admitted"], [0, 1])
        self.assertEqual(tied["before_gateway"], [0, 1])
        self.assertEqual(measure(100, [2], 100)["phases"]["draining"]["total"], [0, 1])
        self.assertFalse(measure(100, [2], 101)["samples"])
        self.assertEqual(measure(110, [2, 3])["phases"]["awaiting_first"]["before_gateway"], [0, 1])
        self.assertEqual(measure(118, [3])["phases"]["awaiting_first"]["uncertain_gateway"], [1, 1])
        self.assertEqual(measure(120, [3])["phases"]["awaiting_first"]["at_gateway"], [1, 1])
        self.assertEqual(measure(132, [3])["phases"]["awaiting_first"]["admitted"], [1, 1])
        self.assertEqual(measure(140, [4])["phases"]["refilled"]["before_gateway"], [1, 1])
        fifo[3] = 100
        with self.assertRaisesRegex(ValueError, "unordered full drain"):
            measure(100, [2])

    def test_alignment_uses_replayed_head_and_pairs_each_tied_distance(self):
        def event(x, n):
            return dict(doneUnixMs=90, after=[x, 0, 0], actor="1", session="2", realm="p",
                        generation=1, seq="1", headSeq=str(n))

        def measure(events):
            return AUDIT["held_interval"](100, 110, [0, 0], [], events,
                                          [(80, [0, 0, 0], 1), (130, [.3, 0, 0], 2)], align=True)

        matched = event(.3, 2)
        self.assertEqual(measure([matched])["over_10_cm_only_at_same_time"], [1, 1])
        tied = measure([matched, event(.6, 2)])
        self.assertEqual(tied["samples_above_10_cm"], [1, 1])
        self.assertEqual(tied["over_10_cm_at_both"], [0, 1])
        self.assertEqual(tied["over_10_cm_only_at_same_time"], [0, 1])
        with self.assertRaisesRegex(ValueError, "missing applied head"):
            measure([event(.3, 3)])

    def test_admission_alignment_counts_ties_and_caps_tail_at_each_head(self):
        def event(seq, x):
            return dict(doneUnixMs=90, after=[x, 0, 0], actor="1", session="2", realm="p",
                        generation=1, seq=str(seq))

        def measure(events, fifo):
            region = [(80, [0, 0, 0], 1), (130, [.2, 0, 0], 2), (150, [.4, 0, 0], 3)]
            return AUDIT["held_interval"](100, 110, [0, 0], events, [], region, align=True, fifo=fifo)

        events = [event(2, .2), event(3, .4)]
        tied = measure(events, {1: 50, 2: 100, 3: 101})
        self.assertEqual(tied["over_10_cm_cleared_by_fifo"], [0, 1])
        self.assertEqual(tied["over_10_cm_remaining_after_fifo"], [0, 1])
        queued = measure(events, {1: 50, 2: 100, 3: 100})
        self.assertEqual(queued["over_10_cm_cleared_by_fifo"], [1, 1])
        self.assertEqual(queued["over_10_cm_remaining_after_fifo"], [0, 0])
        self.assertEqual(tied["extra_service"]["2"]["samples_above_10_cm"], [0, 1])
        self.assertEqual(queued["extra_service"]["1"]["samples_above_10_cm"], [0, 1])
        self.assertEqual(queued["extra_service"]["2"]["p95_m"], [0, 0])
        lag = AUDIT["held_interval"](140, 150, [0, 0], [event(1, 0)], [],
                                    [(80, [0, 0, 0], 1), (130, [.2, 0, 0], 2)],
                                    align=True, fifo={1: 50, 2: 100})
        self.assertEqual(lag["extra_service"]["2"]["p95_m"], [.2, .2])
        with self.assertRaisesRegex(ValueError, "invalid admission history"):
            measure(events, {1: 50, 3: 100})
        with self.assertRaisesRegex(ValueError, "missing applied admission tail"):
            measure(events, {1: 101})

    def test_delivery_bounds_send_prefix_and_admission_hint(self):
        calls = [dict(applied="1", pending=24, atUnixMs=0, doneUnixMs=1),
                 dict(applied="1", pending=25, atUnixMs=90, doneUnixMs=91, admittedThrough="2"),
                 dict(applied="2", pending=25, atUnixMs=100, doneUnixMs=101)]
        steps = [dict(seq=str(n), forward=1, right=0, atUnixMs=t-1, doneUnixMs=t)
                 for n, t in [(26, 89), (27, 99)]]
        cadence = AUDIT["MovementCadence"](steps, calls, 26, 101)
        def measure(offer):
            return AUDIT["residual_delivery"](26, 27, 100, cadence, {26: offer}, [-1, 1],
                                              ({26: 120}, {}), {26: 130}, {26: 140})
        row = measure(110)
        self.assertFalse(row["same_batch"])
        self.assertEqual(row["gateway_ms"], [20, 30])
        self.assertEqual(row["certain"], dict(calls=1, applied=1, fits=False, hint_offer_ms=-9))
        self.assertTrue(row["possible"]["fits"])
        counts = AUDIT["delivery_counts"]([dict(definite=True, paths=[row, row])])
        self.assertEqual(counts["not_offered"], [1, 1])
        self.assertEqual(counts["outside_prefix"], [0, 0])
        calls.pop()
        counts = AUDIT["delivery_counts"]([dict(definite=False, paths=[measure(110)])])
        self.assertEqual(counts["hint_covers"], [0, 1])
        self.assertNotIn("certain", measure(100))
        with self.assertRaisesRegex(ValueError, "unordered residual delivery"):
            measure(122)

    def test_delivery_preserves_tied_partial_batch_and_first_write(self):
        calls = [dict(applied="1", pending=2, atUnixMs=0, doneUnixMs=1),
                 dict(applied="1", pending=6, atUnixMs=91, doneUnixMs=92)]
        steps = [dict(seq=str(n), forward=1, right=0, atUnixMs=t, doneUnixMs=t,
                      after=[n * .03, 0, 0], actor="1", session="2", realm="p", generation=1)
                 for n, t in [(4, 70), (5, 80), (6, 90), (7, 90)]]
        cadence = AUDIT["MovementCadence"](steps, calls, 4, 101)
        region = [(70 + 20*n, [n*.03, 0, 0], n) for n in range(1, 8)]
        report = AUDIT["held_interval"](100, 110, [0, 0], steps, [], region, align=True,
                                        fifo={n: 60 if n <= 3 else 105 for n in range(1, 8)},
                                        cadence=cadence, arrivals=({4: 99}, {4: 99}),
                                        writes=[dict(first="2", last="7", atUnixMs=t) for t in (92, 96)])
        sample, = report["residual_delivery"]
        self.assertFalse(sample["definite"])
        self.assertEqual((sample["applied"], sample["tail"]), (1, 3))
        path, = sample["paths"]
        self.assertEqual((path["needed"], path["head"]), (4, 7))
        self.assertTrue(path["same_batch"])
        self.assertEqual(path["offer_ms"], [-8, -8])

    def test_two_step_residual_preserves_tied_browser_heads(self):
        def event(n):
            return dict(doneUnixMs=90, after=[n * .03, 0, 0], actor="1", session="2",
                        realm="p", generation=1, seq=str(n))

        regional = [(70 + 20 * n, event(n)["after"], n) for n in range(1, 8)]
        fifo = {n: 60 if n <= 3 else 105 for n in range(1, 8)}
        arrivals = ({4: 80}, {4: 90})
        report = AUDIT["held_interval"](100, 110, [0, 0], [event(6), event(7)], [], regional,
                                        align=True, fifo=fifo, arrivals=arrivals)
        self.assertEqual(report["extra_service"]["2"]["samples_above_10_cm"], [0, 1])
        self.assertEqual(report["after_two_steps"]["at_gateway"], [0, 1])
        self.assertEqual(report["after_two_steps"]["admitted"], [0, 0])
        self.assertEqual(report["after_fifo"]["at_gateway"], [0, 1])

        # A fourth admitted command closes the gap for both candidate
        # heads but cannot be served in the two extra slots.
        fifo[4] = 90
        queued = AUDIT["held_interval"](100, 110, [0, 0], [event(6), event(7)], [], regional,
                                        align=True, fifo=fifo, arrivals=arrivals)
        self.assertEqual(queued["after_two_steps"]["admitted"], [0, 1])
        self.assertEqual(queued["over_10_cm_remaining_after_fifo"], [0, 0])
        self.assertTrue(all(count == [0, 0] for count in queued["after_fifo"].values()))

    def test_service_replay_requires_contiguous_gateway_coverage(self):
        slots = [(2, 1, 10, 20, 20, 4, 4, 4), (2, 2, 10, 20, 22, 4, 4, 4),
                 (3, 1, 22, 30, 31, 4, 5, 6), (3, 2, 22, 30, 32, 5, 6, 6)]
        def replay(early, late):
            return AUDIT["service_window"](slots, 5, 6, {5: 30, 6: 30}, early, late)

        missed = replay({5: 23, 6: 8}, {5: 24, 6: 8})
        self.assertEqual(missed["advanced"], {"cutoff": [], "substep": []})
        self.assertEqual(missed["slots"][1]["gateway_prefix"], [4, 4])
        late = replay({5: 21, 6: 8}, {5: 22, 6: 8})
        self.assertEqual(late["advanced"], {"cutoff": [], "substep": [5, 6]})
        tied = replay({5: 20, 6: 30}, {})
        self.assertEqual(tied["slots"][0]["gateway_prefix"], [4, 5])
        self.assertEqual(tied["advanced"], {"cutoff": [5, 6], "substep": [5, 6]})
        with self.assertRaisesRegex(ValueError, "missing gateway prefix"):
            replay({6: 20}, {})

    def test_slot_replay_preserves_the_sample_window_and_prior_feet(self):
        slots = [(2, 1, 10, 20, 20, 4, 4, 4), (2, 2, 10, 20, 22, 4, 4, 4),
                 (3, 1, 22, 30, 31, 4, 5, 6), (3, 2, 22, 30, 32, 5, 6, 6)]
        window = AUDIT["service_window"](slots, 5, 6, {5: 30, 6: 30}, {5: 21, 6: 21}, {})
        feet = [(8, [0, 0, 0], 4), (30.9, [.15, 0, 0], 5), (31.9, [.3, 0, 0], 6)]
        event = dict(doneUnixMs=9, after=[.15, 0, 0], actor="1", session="2", realm="p", generation=1)
        result = AUDIT["service_distances"](window, 10, 31.9, [0, 0], [event], [], feet)
        self.assertEqual(result["recorded"], result["cutoff"])
        self.assertEqual(result["recorded"]["samples_above_10_cm"], [2, 2])
        self.assertEqual(result["substep"]["samples_above_10_cm"], [1, 1])
        self.assertEqual(result["substep"]["half_ms"], 21)
        with self.assertRaisesRegex(ValueError, "missing replay foot"):
            AUDIT["service_distances"](window, 10, 31.9, [0, 0], [event], [], feet[:-1])

    def test_earlier_receipt_stops_at_offer_and_keeps_moving_after_crossing(self):
        slots = [(2, 1, 10, 20, 20, 4, 4, 4), (2, 2, 10, 20, 22, 4, 4, 4),
                 (3, 1, 22, 30, 31, 4, 5, 6), (3, 2, 22, 30, 32, 5, 6, 6)]
        def replay(offers):
            return AUDIT["service_window"](slots, 5, 6, {5: 30, 6: 30, 7: 40},
                                           {5: 26, 6: 27, 7: 38}, {}, offers=offers, transit_ms=8)

        window = replay({5: 11, 6: 16, 7: 26})
        self.assertEqual(window["advanced"]["earlier_5_ms"], [])
        self.assertEqual(window["advanced"]["earlier_10_ms"], [5, 6])
        self.assertEqual(window["slots"][2]["replay"]["instant"], 7)
        self.assertEqual(window["slots"][1]["replay"]["low_delay"], 5)
        self.assertEqual(window["slots"][2]["replay"]["low_delay"], 6)
        self.assertEqual(replay({5: 21, 6: 21})["advanced"]["instant"], [])
        with self.assertRaisesRegex(ValueError, "gateway precedes native offer"):
            replay({5: 29, 6: 29})

    def test_midpoint_preserves_slot_count_and_receipt_uncertainty(self):
        slots = [(2, 1, 10, 20, 20, 4, 4, 4), (2, 2, 10, 20, 22, 4, 4, 4),
                 (3, 1, 22, 38, 40, 4, 5, 6), (3, 2, 22, 38, 42, 5, 6, 6),
                 (4, 1, 42, 60, 60, 6, 6, 6), (4, 2, 42, 60, 62, 6, 6, 6)]
        feet = [(8, [0, 0, 0], 4), (39.9, [.15, 0, 0], 5), (41.9, [.3, 0, 0], 6)]
        event = dict(doneUnixMs=9, after=[.15, 0, 0], actor="1", session="2", realm="p", generation=1)

        def replay(early, late, rows=slots, prepared=None):
            return AUDIT["spaced_service"](rows, 5, 6, {5: 38, 6: 38}, {5: early, 6: 25}, {5: late},
                                           feet, {1: (45, True)}, {"half": (10, 41), "recovery": (42, 59)},
                                           [0, 0], [event], [], prepared or {})

        tied = replay(30, 30)
        self.assertEqual(tied["recorded"]["half_ms"], 32)
        self.assertEqual(tied["spaced"]["half_ms"], 40)
        self.assertEqual(tied["spaced"]["revision_changes"], [6])
        self.assertEqual(tied["certain_refresh"], tied["spaced"])
        self.assertEqual(tied["possible_refresh"]["first_ms"], 20)
        self.assertEqual(tied["possible_refresh"]["half_ms"], 30)
        self.assertEqual(tied["possible_refresh"]["refresh_sequences"], [5])
        self.assertEqual(tied["certain_idle_8"], tied["recorded"])
        self.assertEqual(tied["certain_idle_12"]["first_ms"], 22)
        self.assertEqual(tied["certain_idle_12"]["half_ms"], 30)
        self.assertEqual(tied["certain_idle_12"]["revision_changes"], [])
        self.assertEqual(tied["certain_idle_20"], tied["recorded"])
        self.assertEqual(tied["certain_idle_12"]["missing_prepare"], [5])
        self.assertEqual(tied["possible_prepare"], tied["recorded"])
        bounded = replay(25, 26, prepared={2: 27})
        self.assertEqual(bounded["certain_prepare"]["first_ms"], 17)
        self.assertEqual(bounded["certain_idle_12"]["after_prepare"], [5])
        with self.assertRaisesRegex(ValueError, "state prepared before second slot"):
            replay(25, 26, prepared={2: 21})
        self.assertEqual(replay(31, 32)["possible_refresh"]["first_ms"], 30)
        self.assertEqual(replay(29, 29)["certain_refresh"]["first_ms"], 20)
        with self.assertRaisesRegex(ValueError, "incomplete spacing coverage"):
            replay(29, 29, slots[:-2])
        with self.assertRaisesRegex(ValueError, "invalid spacing tick"):
            replay(29, 29, [slots[1], slots[0], *slots[2:]])

    def test_deferred_feedback_keeps_publication_and_pose_receipt_separate(self):
        def pose(tick, at, applied, head, accepted):
            return dict(session="2", atUnixMs=at, doneUnixMs=at + 1, revision="3", headSeq=str(head),
                        accepted=accepted, seq=str(applied),
                        packet=dict(session="2", tick=str(tick), preparedUs=str(tick * 10000),
                                    receivedUnixMs=at - 1),
                        window=dict(ordinal=tick, pending=head-applied, applied=str(applied), draining=False))

        repeated, later = pose(3, 45, 4, 8, False), pose(4, 61, 6, 9, True)
        def replay(acks):
            return AUDIT["deferred_feedback"]([(5, 20, 35), (6, 34, 36)], [5],
                                               {2: 20, 3: 30, 4: 40}, acks, {3: (32, True)}, [-1, 2])

        a, b = replay([repeated, later])
        self.assertEqual((a["first_tick"], a["original_first_tick"]), (2, 4))
        self.assertEqual((a["candidate"]["tick"], a["observed"]["tick"]), (3, 4))
        self.assertEqual((a["revision"], a["original_revision"]), (0, 3))
        self.assertEqual(a["candidate"]["age_ms"], [25, 28])
        self.assertEqual((a["pending_if_covered"], a["callback_gain_ms"]), (3, 16))
        self.assertEqual((b["pending_if_covered"], b["callback_gain_ms"]), (3, 0))
        self.assertNotIn("observed", replay([repeated])[0])
        self.assertNotIn("candidate", replay([repeated])[1])
        with self.assertRaisesRegex(ValueError, "unmatched deferred pose source"):
            replay([pose(5, 60, 6, 9, True)])
        with self.assertRaisesRegex(ValueError, "unordered pose callbacks"):
            replay([later, repeated])
        with self.assertRaisesRegex(ValueError, "beyond predicted head"):
            replay([pose(3, 45, 4, 4, False)])

    def test_deferred_window_stops_at_divergence_and_bounds_the_next_prefix(self):
        def event(ordinal, pending):
            return dict(doneUnixMs=ordinal * 10, seq=4 + pending,
                        window=dict(ordinal=ordinal, pending=pending, applied=4,
                                    resumeAt=0, draining=pending == 48))
        ack = dict(event(1, 47), headSeq="51", seq="4")
        call = dict(atUnixMs=12, cycle=1, applied="4", pending=47)
        feedback = [dict(seq=n, candidate=dict(ordinal=1, applied=4)) for n in (5, 6)]
        def replay():
            return AUDIT["deferred_window"](feedback, [event(2, 48)], [ack], [call])

        result = replay()
        self.assertEqual(result["first_prefix"]["projected_first"], 7)
        self.assertEqual(result["first_drain_difference"]["projected_pending"], 46)
        self.assertTrue(result["first_drain_difference"]["recorded_draining"])
        call["atUnixMs"] = 10
        self.assertTrue(replay()["first_prefix"]["tied"])
        call["atUnixMs"] = 21
        self.assertIsNone(replay()["first_prefix"])
        feedback[0]["seq"] = 52
        with self.assertRaisesRegex(ValueError, "outside history"):
            replay()

    def test_residual_step_locates_first_matching_command(self):
        feet = {n: [n * .03, 0, 0] for n in range(1, 8)}
        def locate(admit, early, late, head=7):
            return AUDIT["residual_step"](100, feet[7], 2, head, feet, {3: 50, 4: admit},
                                          ({4: early}, {4: late}))
        self.assertEqual(locate(100, 90, 90), "admitted")
        self.assertEqual(locate(110, 101, 105), "before_gateway")
        self.assertEqual(locate(110, 90, 100), "at_gateway")
        self.assertEqual(locate(110, 90, 101), "uncertain_gateway")
        self.assertEqual(locate(110, 90, 101, 3), "no_matching_step")
        with self.assertRaisesRegex(ValueError, "missing residual gateway"):
            locate(110, 111, 111)

    def test_open_ack_separates_lag_and_lead_with_clock_uncertainty(self):
        def event(at, x, seq):
            return dict(doneUnixMs=at, after=[x, 0, 0], actor="1", session="2", realm="p", generation=1, seq=seq)

        def sample(opening):
            return AUDIT["same_time"](100, 133, [-1, 1], [event(80, .2, 1)], [event(110, -.2, 2)],
                                      [(99, [0, 0, 0], 1)], [1, 0], opening)
        self.assertEqual(sample(110)["behind_before_open_ack"], [1, 1])
        self.assertEqual(sample(110)["ahead_after_open_ack"], [1, 1])
        self.assertEqual(sample(101)["behind_before_open_ack"], [0, 1])
        self.assertEqual(sample(117)["ahead_after_open_ack"], [0, 1])

    def test_input_gap_does_not_assign_a_duplicate_gateway_endpoint_to_one_write(self):
        writes = [dict(first="8", last="10", count=3, atUnixMs=90),
                  dict(first="9", last="10", count=2, atUnixMs=110),
                  dict(first="8", last="8", count=1, atUnixMs=140),
                  dict(first="11", last="11", count=1, atUnixMs=200)]
        args = (8, {8: 160}, {7: 100}, [(120, 10), (141, 8)])
        r = AUDIT["input_gap"](*args, writes, [-1, 2])
        self.assertEqual(r["first_offer_from_empty_ms"], [-11, -8])
        self.assertEqual(r["first_gateway_from_empty_ms"], [20, 41])
        self.assertEqual(r["offers_before_gateway"], [1, 2])
        self.assertEqual(r["gateway_to_admission_ms"], [19, 40])
        with self.assertRaisesRegex(ValueError, "incomplete"):
            AUDIT["input_gap"](*args, writes[:-1], [-1, 2])

    def test_timed_publication_keeps_pose_callbacks_separate_from_movement_stages(self):
        check = AUDIT["check_timed_publication"]
        movement = [{"seq": 10, "offer_id": 1}]
        pose = dict(seq=10, lane="wt-datagram", prior_datagrams=[], quic={})
        receipt = dict(callbacks=[pose], quic_callbacks=1, travel=dict(half_meter=dict(stages=movement)))
        check(receipt)
        with self.assertRaisesRegex(ValueError, "callback lane"):
            check(dict(receipt, callbacks=movement))
        with self.assertRaisesRegex(ValueError, "datagram history"):
            check(dict(receipt, quic_callbacks=2))
        with self.assertRaisesRegex(ValueError, "write promises"):
            check(dict(receipt, input_gap={}))

    def test_movement_stages_preserve_gateway_ambiguity_and_shared_writes(self):
        steps = [dict(seq=str(n), atUnixMs=81, doneUnixMs=82+n-8) for n in (8, 9)]
        writes = [dict(realm="r", connection=1, lane="wt-datagram", id=i, first=str(n), last="10",
                       count=11-n, atUnixMs=t, doneUnixMs=t+1) for i, n, t in [(1, 8, 90), (2, 9, 95)]]
        promises = [dict(realm="r", connection=1, id=1, ok=True, settledUnixMs=130)]

        idle = {8: [65]}

        def trace():
            return AUDIT["movement_stages"](8, 2, 80, steps, writes, promises, [(100, 10)],
                                            {8: 115, 9: 115}, {8: 120, 9: 121}, idle, [-1, 2])

        a, b = trace()
        self.assertIsNone(a["idle_substeps_before"])
        self.assertEqual(b["idle_substeps_before"], 0)
        idle[9] = [121]
        with self.assertRaisesRegex(ValueError, "idle substep"):
            trace()
        del idle[9]
        self.assertEqual(a["offer_id"], b["offer_id"])
        self.assertEqual(a["offer_to_gateway_ms"], [8, 26])
        self.assertEqual(a["gateway_to_admission_ms"], [0, 15])
        self.assertEqual(b["offer_to_gateway_ms"], [8, 11])
        self.assertEqual(b["gateway_to_admission_ms"], [15, 15])
        self.assertEqual(b["offer_to_settlement_ms"], 40)
        self.assertEqual(b["sample_to_offer_ms"], 7)
        self.assertEqual(b["fifo_ms"], 6)
        self.assertEqual(b["key_to_application_ms"], [39, 42])
        promises[0].pop("ok")
        promises[0].pop("settledUnixMs")
        self.assertIsNone(trace()[0]["offer_to_settlement_ms"])
        promises[0]["id"] = 2
        with self.assertRaisesRegex(ValueError, "missing movement datagram"):
            trace()
        promises[0]["id"] = 1
        steps[0]["doneUnixMs"] = 91
        with self.assertRaisesRegex(ValueError, "unordered movement"):
            trace()
        steps.pop()
        with self.assertRaisesRegex(ValueError, "missing movement sample"):
            trace()

    def test_write_pressure_keeps_pending_and_rejected_promises_separate(self):
        measure = AUDIT["write_pressure"]
        writes = [dict(realm="r", connection=1, id=i, lane="wt-datagram", atUnixMs=90+i, doneUnixMs=91+i)
                  for i in range(4)]
        receipts = [dict(realm="r", connection=1, id=i, desiredSize=1-i) for i in range(4)]
        for i, t in enumerate([98, 99, 101]):
            receipts[i].update(ok=i != 2, settledUnixMs=t)
        stats = measure(receipts, writes, [100, 103], [-1, 1])
        self.assertEqual(stats["fulfilled_before_earliest_gateway"], 1)
        self.assertEqual(stats["nonpositive_desired_size"], 3)
        self.assertEqual(stats["pending_at_capture_end"], 1)
        self.assertEqual(stats["rejected"], 1)
        self.assertEqual(stats["fulfillment_ms"]["max"], 8)
        for bad in (dict(realm="s"), dict(connection=2), dict(id=1), dict(settledUnixMs=90)):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                measure([{**receipts[0], **bad}, *receipts[1:]], writes, [100, 103], [-1, 1])

    def test_return_lead_uses_replayed_head_and_all_possible_clock_ties(self):
        def event(at, x, seq, **data):
            return dict(doneUnixMs=at, after=[x, 7, 0], actor="19", session="2", realm="p",
                        generation=1, seq=str(seq), **data)

        rows = AUDIT["same_time"](100, 145, [0, 0], [event(80, .2, 7), event(115, 0, 31)],
                                  [event(115, -.56, 7, headSeq="31"), event(124, -.56, 7, headSeq="31")],
                                  [(90, [0, 0, 0], 7)], [1, 0])
        self.assertEqual(rows["sample_count"], 3)
        self.assertEqual(rows["ahead_over_10_cm"], [1, 2])
        self.assertEqual(rows["behind_over_10_cm"], [1, 1])
        self.assertEqual(rows["ahead_over_10_cm_at_24"], [1, 2])

    def test_page_activity_includes_bounds_and_excludes_request_instant(self):
        measure = AUDIT["page_activity"]
        row = measure(100, 150, [-1, 2], [90, 99, 110, 142, 150])
        self.assertEqual(row["walk_calls_before_request"], [2, 3])
        self.assertEqual(row["max_walk_call_gap_upper_ms"], 32)
        early = measure(100, 97, [-1, 2], [95])
        self.assertEqual(early["walk_calls_before_request"], [0, 0])
        self.assertEqual(early["max_walk_call_gap_upper_ms"], 0)

    def queue(self, counts, split=False, failed=(), history=(), space=None, paths=None):
        lines, events = [], {}
        for n, tx in enumerate(counts, 1):
            t = n * 10000
            tick = 2 if split and n == 3 else n
            events[((2, tick, "state", 0), "pop")] = (tick * 10000, tick * 10000, 9000)
            available = "" if space is None else f" available={space[n - 1]}"
            if paths:
                available += "".join(f" {k}={v}" for k, v in paths[n - 1].items())
            lines.append(f"TRACE osage_datagram_queue:{available} session=2 offered={n} packetized={tx} "
                         f"before_us={t} send_us={t+100} after_us={t+200} tick={tick} "
                         f"prepared_us=9000 bytes=42 failed={str(n in failed).lower()}")
        with TemporaryDirectory() as tmp:
            log = Path(tmp) / "region.log"
            log.write_text("\n".join(lines))
            return AUDIT["quic_samples"](log, "2", events, history)

    def test_quic_path_requires_complete_consistent_counter_series(self):
        sample = dict.fromkeys(AUDIT["PATH_FIELDS"], 1)
        for rows in [[{}, sample], [sample, {}], [dict(udp_tx=1), sample]]:
            with self.assertRaisesRegex(ValueError, "snapshot"):
                self.queue([0, 1], paths=rows)
        for field in AUDIT["PATH_COUNTERS"]:
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, "regression"):
                self.queue([0, 1], paths=[sample, {**sample, field: 0}])

    def test_quic_path_distinguishes_control_traffic_from_datagram_progress(self):
        baseline = dict.fromkeys(AUDIT["PATH_FIELDS"], 10)
        control = dict(baseline, udp_tx=11, ping_tx=11, rtt_us=8, cwnd_bytes=9)
        progress = dict(control, udp_tx=12, udp_rx=15, ack_rx=12)
        rows, _ = self.queue([0, 1, 1, 1, 2], paths=[baseline, baseline, control, control, progress])
        report = AUDIT["refill_packet_progress"](rows, [11, 12], 11)["path"]
        self.assertEqual(report["while_flat"]["udp_tx"], 1)
        self.assertEqual(report["while_flat"]["udp_rx"], 0)
        self.assertEqual(report["first_second_lower"]["udp_rx"], 5)
        self.assertEqual(report["first_advance_ms"]["udp_tx"], [8, 19.1])
        self.assertEqual(report["first_advance_ms"]["ack_rx"], [28, 39.1])
        self.assertIsNone(report["first_advance_ms"]["lost_packets"])
        self.assertEqual(report["last_flat"]["cwnd_bytes"], 9)
        self.assertEqual(AUDIT["quic_backlog"](rows, 15, 25)["last_before_cut"]["path"], baseline)

    def test_ping_gaps_cancel_removal_uncertainty_and_stop_at_first_progress(self):
        baseline = dict.fromkeys(AUDIT["PATH_FIELDS"], 0)
        paths = [dict(baseline, ping_tx=n, udp_tx=n) for n in (0, 2, 2, 4, 6, 8)]
        rows, _ = self.queue([0, 1, 1, 2, 3, 4], paths=paths)
        observe = AUDIT["ping_intervals"]
        early = observe(rows, 15, [21, 29], 4)
        narrow = observe(rows, 15, [23, 24], 4)
        self.assertEqual(len(early), 3)
        self.assertEqual(early[0]["increments"]["ping_tx"], 2)
        self.assertIsNone(early[0]["gap_ms"])
        self.assertEqual(early[1]["gap_ms"], [9.9, 30.1])
        self.assertEqual(early[1]["gap_ms"], narrow[1]["gap_ms"])
        self.assertNotEqual(early[1]["relative_ms"], narrow[1]["relative_ms"])
        self.assertEqual(early[2]["gap_ms"], [0, 20.1])

    def test_backlog_separates_discard_bounds_from_packets_still_waiting(self):
        measure = AUDIT["quic_backlog"]
        rows, _ = self.queue([0, 0, 1, 1, 2, 4])
        result = measure(rows, 20, 40)
        self.assertEqual(result["during_cut_offers"], 2)
        self.assertEqual(result["during_cut_packetized"], 1)
        self.assertEqual(result["first_after_restore"]["pending_frames"], [1, 2])
        rows, _ = self.queue([0, 0, 1, 1, 2, 5])
        self.assertEqual(measure(rows, 20, 40)["first_after_restore"]["pending_frames"], [2, 2])
        with self.assertRaisesRegex(ValueError, "coverage"):
            measure(rows, 20, 70)

    def test_failed_calls_never_advance_the_accepted_datagram_rank(self):
        queue = self.queue([0, 0, 1, 2], failed=(1, 4))
        measure = AUDIT["packetization"]
        read = dict(tick="2", preparedUs="9000", bytes=42, pop_ms=20, readUnixMs=60)
        row = measure(queue, read, [0, 0])
        self.assertEqual(row["candidate_offers"], [2])
        self.assertEqual(row["send_to_packet_ms"], [0, 10])
        self.assertEqual(row["unaccounted_before_offer"], 0)
        with self.assertRaisesRegex(ValueError, "no matching"):
            measure(queue, dict(read, tick="4"), [0, 0])
        with self.assertRaisesRegex(ValueError, "counters"):
            self.queue([0, 1], failed=(1,))

    def test_observed_predecessors_limit_discards_without_a_final_empty_queue(self):
        read = dict(tick="2", preparedUs="9000", bytes=42, pop_ms=20, readUnixMs=60)
        counts = [0, 0, 1, 1, 2]
        history = [dict(read, tick="1"), read]
        plain = AUDIT["packetization"](self.queue(counts), read, [0, 0])
        known = AUDIT["packetization"](self.queue(counts, history=history), read, [0, 0])
        self.assertEqual(plain["prior_discards_upper"], 1)
        self.assertEqual(known["prior_discards_upper"], 0)
        self.assertEqual(known["send_to_packet_ms"], [19.8, 30])

    def test_buffer_uses_measured_payload_space_and_preserves_saturation(self):
        samples, _ = self.queue([0, 0, 1, 2, 3], space=[8160, 0, 12, 8100, 8100])
        profile = AUDIT["buffer_profile"](samples, 20, 40)
        self.assertEqual(profile["arm"], "short")
        self.assertEqual(profile["during_cut_offers_larger_than_free_space"], 2)
        self.assertEqual(profile["first_restored_available_bytes"], 8100)
        self.assertEqual(profile["cut_discarded_by_first_restored_sample_lower"], 0)
        # Three offers in the cut. One can still fit and one was packetized
        # between counter and space samples. At least one must be gone.
        samples, _ = self.queue([0, 0, 0, 0, 0, 1], space=[8160, 8085, 8085, 8085, 8085, 8085])
        self.assertEqual(AUDIT["buffer_profile"](samples, 20, 50)["cut_discarded_by_first_restored_sample_lower"], 1)
        with self.assertRaisesRegex(ValueError, "space"):
            self.queue([0, 1], space=[8160, 8200])
        with self.assertRaisesRegex(ValueError, "unexpected empty"):
            AUDIT["buffer_profile"](self.queue([0, 0, 1], space=[6000, 4000, 4000])[0], 10, 30)

    def test_younger_survivor_bytes_bound_packetization_after_eviction(self):
        measure = AUDIT["packetization"]
        read = dict(tick="2", preparedUs="9000", bytes=42, pop_ms=20, readUnixMs=60)
        history = [read, dict(read, tick="3")]
        q = self.queue([0, 0, 0, 1], history=history, space=[8160, 8085, 8085, 8085])
        # No frame had been built at the 30 ms sample. Offer 2 returned at 20.2 ms.
        self.assertEqual(measure(q, read, [0, 0])["send_to_packet_ms"], [9.8, 20])
        # Without proof that offer 3 survived, 75 occupied bytes could still hold offer 2.
        q = self.queue([0, 0, 0, 1], history=[read], space=[8160, 8085, 8085, 8085])
        self.assertEqual(measure(q, read, [0, 0])["send_to_packet_ms"], [9.8, 39.9])

    def test_reverse_offers_preserves_identity_and_bounds_construction_time(self):
        reverse = AUDIT["FINITE"]["reverse_offers"]
        rows = [dict(bytes=size, available=free, packetized=count, tick=10+i//2,
                     prepared_us=1000, before_us=1000+i*100, send_us=1010+i*100)
                for i, (size, free, count) in enumerate([(7, 12, 4), (3, 5, 4), (1, 12, 6), (1, 11, 6)])]
        result = reverse(rows, [], 0, 12)
        self.assertEqual(result["trial_bytes"], [3, 7])
        self.assertEqual(result["opportunity_from_preparation_us"], {"1": [100, 210], "2": [100, 210]})
        self.assertEqual(result["comparisons"], [
            dict(pending_at_drain=[], additional_evictions=[], spared_evictions=[], pose=[2, 1], sibling=[1, 2],
                 other_shifts=[], pose_advance_us=[0, 110])])
        # Construction of the first part before the second offer is also valid.
        rows[1].update(available=12, packetized=5)
        split = reverse(rows, [], 0, 12)
        self.assertEqual(split["opportunity_from_preparation_us"], {"1": [0, 110], "2": [100, 210]})
        self.assertEqual(split["comparisons"][0]["pose_advance_us"], [0, 210])
        for field in ("prepared_us", "tick"):
            with self.assertRaisesRegex(ValueError, "different publications"):
                reverse([rows[0], dict(rows[1], **{field: 42}), *rows[2:]], [], 0, 12)

    def test_reverse_offers_tracks_later_opportunities_even_with_identical_evictions(self):
        reverse = AUDIT["FINITE"]["reverse_offers"]
        rows = [dict(bytes=size, available=free, packetized=count) for size, free, count in
                [(7, 12, 0), (3, 5, 0), (7, 2, 0), (2, 5, 1), (3, 12, 3), (3, 12, 3)]]
        report = reverse(rows, [], 0, 12)
        self.assertTrue(report["guarded_reverse"])
        self.assertEqual([x["other_shifts"] for x in report["comparisons"]],
                         [[[2, 2, 1]], [[2, 2, 1], [3, 3, 2]]])
        for case in report["comparisons"]:
            self.assertEqual(case["additional_evictions"], [1])
            self.assertEqual(case["pose"], [1, None])
            self.assertEqual(case["sibling"], [None, None])
        self.assertEqual(reverse(rows, [], 0, 12, {0})["status"], "no_match")

    def test_reversal_can_displace_a_record_queued_before_the_pair(self):
        reverse = AUDIT["FINITE"]["reverse_offers"]
        rows = [dict(bytes=size, available=free, packetized=count) for size, free, count in
                [(7, 3, 0), (3, 5, 1), (3, 2, 1), (2, 9, 2), (3, 12, 4), (3, 12, 4)]]
        result = reverse(rows, [4, 5], 0, 12)
        self.assertFalse(result["guarded_reverse"])
        self.assertEqual(result["comparisons"], [
            dict(pending_at_drain=[], additional_evictions=[-1, 1], spared_evictions=[-2, 0], pose=[2, None],
                 sibling=[None, 2], other_shifts=[])])
        rows[2].update(available=9, packetized=2)
        rows[3]["packetized"] = 3
        rows[4]["packetized"] = rows[5]["packetized"] = 5
        pending = reverse(rows, [4, 5], 0, 12)
        self.assertEqual(pending["status"], "trial_pending")
        self.assertNotIn("comparisons", pending)

    def test_reverse_fixed_bytes_holds_the_head_and_never_banks_spare_capacity(self):
        reverse = AUDIT["FINITE"]["reverse_offers"]
        rows = [dict(bytes=size, available=free, packetized=count) for size, free, count in
                [(7, 16, 0), (3, 9, 0), (1, 16, 2), (1, 15, 2)]]
        report = reverse(rows, [], 0, 16, fixed_bytes=True)
        self.assertEqual(report["status"], "trial_pending")
        self.assertEqual(report["through_control_drain"], [
            dict(pending_at_drain=[0], additional_evictions=[], spared_evictions=[],
                 pose=[2, 1], sibling=[1, None], other_shifts=[])])
        # Only a later large opportunity can release the original sibling.
        rows[2].update(bytes=7)
        rows[3].update(available=9)
        rows.extend([dict(bytes=1, available=16, packetized=4)] * 2)
        case = reverse(rows, [], 0, 16, fixed_bytes=True)["through_control_drain"][0]
        self.assertEqual(case["sibling"], [1, 3])
        self.assertEqual(case["pending_at_drain"], [2, 3])

    def test_spare_payload_lifetime_includes_both_clock_boundaries(self):
        hold = AUDIT["FINITE"]["hold_profiles"]
        # Constructions 1 and 2 have brackets [100,210] and [300,410].
        # The intervening offers do not consume a service opportunity.
        rows = [dict(bytes=size, available=free, packetized=n, tick=i//2,
                     prepared_us=1000, before_us=1000+100*i, send_us=1010+100*i)
                for i, (size, free, n) in enumerate([(7, 12, 0), (3, 5, 0), (1, 9, 1),
                                                    (1, 8, 1), (1, 12, 4), (1, 11, 4)])]
        result = hold(rows, [], 0, 12)
        self.assertEqual(result["spare_bytes"], 4)
        self.assertEqual(result["gap_us"], {"2": [90, 310]})
        self.assertEqual([(p["from_us"], p["through_us"], p["actions"], p["pending_at_drain"])
                          for p in result["profiles"]],
                         [(0, 89, ["expired"], [3, 3]),
                          (90, 309, ["expired", "reused"], [0, 3]),
                          (310, None, ["reused"], [0, 0])])
        for lifetime in (0, 89, 90, 91, 309, 310, 311):
            # Enumerate both timestamps independently of the profile reducer.
            expected = {"reused" if b-a <= lifetime else "expired"
                        for a in range(100, 211) for b in range(300, 411)}
            matching = [p for p in result["profiles"] if p["from_us"] <= lifetime and
                        (p["through_us"] is None or lifetime <= p["through_us"])]
            self.assertEqual(len(matching), 1)
            self.assertEqual({result["cases"][i]["action"] for i in matching[0]["cases"]}, expected)
        # A single counter jump can contain both constructions at the same time.
        rows[2].update(available=12, packetized=2)
        rows[3].update(available=11, packetized=2)
        together = hold(rows[:4], [], 0, 12)
        self.assertEqual(together["profiles"][0]["actions"], ["expired", "reused"])
        self.assertEqual(together["gap_us"], {"2": [0, 110]})

    def test_spare_payload_cannot_pay_for_an_unrelated_record(self):
        hold = AUDIT["FINITE"]["hold_profiles"]
        # The second original record is evicted. A later opportunity
        # therefore cannot redeem the first record's unused payload.
        rows = [dict(bytes=size, available=free, packetized=n, prepared_us=0,
                     before_us=i*10, send_us=i*10+1)
                for i, (size, free, n) in enumerate([(6, 11, 0), (4, 5, 0), (8, 7, 1),
                                                    (1, 3, 1), (1, 11, 3), (1, 10, 3)])]
        result = hold(rows, [], 0, 11)
        self.assertEqual(result["gap_us"], {})
        self.assertEqual(result["profiles"][0]["actions"], ["unavailable"])
        self.assertEqual(result["cases"][0]["pose"], [None, 1])
        self.assertEqual(result["cases"][0]["sibling"], [1, None])
        with self.assertRaisesRegex(ValueError, "smaller-first"):
            hold([dict(rows[0], bytes=4), *rows[1:]], [], 0, 11)

    def test_reverse_offers_matches_exhaustive_forward_event_schedules(self):
        # Three offers. The first two counter readings precede any service.
        # Enumerate every service count from counter to space, space to
        # enqueue and enqueue to counter. Drain before the last counter.
        sizes = [7, 3, 6]
        for fixed, reuse in ((False, None), (True, None), (True, True)):
            expected = {}
            for gaps in product(range(2), range(2), range(3), range(3), range(3)):
                normal, trial = [0], [1]
                clocks = [{}, {}]
                observed = [(7, 12, 0)]
                rank = 0

                def construct(count):
                    nonlocal rank
                    for _ in range(count):
                        rank += 1
                        old = normal.pop(0)
                        clocks[0][old] = rank
                        transfer = (reuse and old == 1 and trial and trial[0] == 0
                                    and clocks[0].get(0) == clocks[1].get(1) == rank-1)
                        if trial and (not fixed or transfer or sizes[trial[0]] <= sizes[old]):
                            clocks[1][trial.pop(0)] = rank

                for i, (after_counter, before_offer, after_offer) in enumerate(
                        [gaps[:3], (*gaps[3:], None)], 1):
                    count = rank
                    if after_counter + before_offer > len(normal):
                        break
                    construct(after_counter)
                    observed.append((sizes[i], 12 - sum(sizes[j] for j in normal), count))
                    construct(before_offer)
                    normal.append(i)
                    trial.append(0 if i == 1 else 2)
                    for queue in (normal, trial):
                        while sum(sizes[j] for j in queue) > 12:
                            queue.pop(0)
                    if after_offer is None:
                        after_offer = len(normal)
                    if after_offer > len(normal):
                        break
                    construct(after_offer)
                else:
                    observed.extend([(1, 12, rank)] * 2)
                    key = tuple(observed)
                    expected.setdefault(key, set()).add((
                        tuple((clocks[0].get(i), clocks[1].get(i)) for i in (0, 1)),
                        tuple(trial), tuple(sorted(clocks[0].keys() - clocks[1].keys() - set(trial))),
                        tuple(sorted((clocks[1].keys() | set(trial)) - clocks[0].keys())),
                        tuple((j, clocks[0][j], clocks[1][j]) for j in [2]
                              if j in clocks[0] and j in clocks[1] and clocks[0][j] != clocks[1][j])))
            self.assertGreater(len(expected), 5)
            for key, outcomes in expected.items():
                rows = [dict(bytes=size, available=space, packetized=n) for size, space, n in key]
                result = AUDIT["FINITE"]["reverse_offers"](rows, [], 0, 12, fixed_bytes=fixed, reuse=reuse)
                cases = result.get("comparisons", result.get("through_control_drain"))
                actual = {((tuple(c["sibling"]), tuple(c["pose"])), tuple(c["pending_at_drain"]),
                           tuple(c["additional_evictions"]), tuple(c["spared_evictions"]),
                           tuple(map(tuple, c["other_shifts"]))) for c in cases}
                self.assertEqual(actual, outcomes, (fixed, key))

    def test_fifo_repacking_charges_entire_records_and_preserves_exact_fit(self):
        enqueue = AUDIT["FINITE"]["enqueue"]
        charges = {-2: 22, -1: 18, 0: 60, 1: 64}
        queue, lost = enqueue((-2, -1), 0, charges, 100)
        self.assertEqual((queue, lost), ((-2, -1, 0), ()))
        self.assertEqual(enqueue(queue, 1, charges, 100), ((1,), queue))
        with self.assertRaisesRegex(ValueError, "exceeds"):
            enqueue((), 1, charges, 63)

    def test_fifo_repacking_retains_ambiguous_orders_and_late_evictions(self):
        replay = AUDIT["FINITE"]["histories"]
        # The third offer fits the paired queue. With two more bytes it
        # can evict part zero unless construction runs before that offer.
        rows = [dict(bytes=size, available=free, packetized=count)
                for size, free, count in [(60, 111, 0), (40, 51, 0), (10, 11, 0),
                                          (1, 111, 3), (1, 110, 3)]]
        none = frozenset()
        same = (none, none, 0, 0)
        displaced = (frozenset({0}), none, 0, 1)
        self.assertEqual(replay(rows, [], 0, 111, 0, 0), {same})
        self.assertEqual(replay(rows, [], 0, 111, 2, 4), {same, displaced})
        # The next counter excludes construction before the third offer.
        rows.insert(3, dict(bytes=1, available=1, packetized=0))
        rows[4]["packetized"] = rows[5]["packetized"] = 4
        self.assertEqual(replay(rows, [], 0, 111, 2, 4), {displaced})
        rows[2]["available"] = 12
        self.assertEqual(replay(rows, [], 0, 111, 2, 4), set())

    def test_fifo_repacking_can_save_pose_and_lose_boundary_on_the_same_offer(self):
        replay = AUDIT["FINITE"]["histories"]
        rows = [dict(bytes=size, available=free, packetized=count)
                for size, free, count in [(60, 110, 0), (40, 50, 0), (75, 70, 1),
                                          (5, 35, 1), (1, 110, 3), (1, 109, 3)]]
        self.assertEqual(replay(rows, [], 0, 110, 3, 5), {(frozenset(), frozenset(), 2, 2)})
        self.assertEqual(replay(rows, [], 0, 110, 3, 5, {1}), set())

    def test_finite_replay_decision_uses_only_pre_offer_space_and_pair(self):
        replay = AUDIT["FINITE"]["finite_replay"]
        fit = dict(record_cost_bytes=33, pending_records=0, pending_payload_bytes=0)
        rows = [dict(offered=i+1, tick=i//2, accepted_before=i, bytes=size, available=free,
                     packetized=count) for i, (size, free, count) in enumerate(
                         [(1383, 8160, 0), (647, 6744, 0), (1383, 8160, 2), (647, 6744, 2)])]
        result = replay(rows, rows[0], fit)
        self.assertEqual(result["status"], "matched")
        self.assertEqual(result["trial_bytes"], [1358, 704])
        self.assertEqual(result["margin_bytes"], 8192 - 2030 - 66 - 32)
        self.assertTrue(result["guarded_copy"])
        self.assertIsNone(replay(rows, rows[0], fit, shifted=0))
        rows[2]["available"] -= 1
        uncertain = replay(rows, rows[0], fit)
        self.assertEqual(uncertain["status"], "no_drain")
        self.assertTrue(uncertain["guarded_copy"])
        rows[2].update(available=8160, accepted_before=1)
        self.assertEqual(replay(rows, rows[0], fit)["status"], "incomplete")

    def test_pending_suffix_requires_exact_history_and_separates_later_evidence(self):
        fit = AUDIT["pending_suffix"]
        # Three 42-byte payloads cost 75 bytes apiece. The third offer
        # removes one older record before the following snapshot.
        samples = [dict(offered=i+1, accepted_before=i, bytes=42, available=space, packetized=0)
                   for i, space in enumerate([300, 225, 150, 150, 150])]
        self.assertIsNone(fit(samples, samples[1], 1))
        expected = dict(record_cost_bytes=33, prefix_samples=3, pending_records=2, pending_payload_bytes=84)
        self.assertEqual(fit(samples[:3], samples[2], 1), expected)
        later = fit(samples, samples[2], 1)
        self.assertEqual(later.pop("after_offers"), dict(pending_records=2, removed_records=1, discards_lower=1))
        self.assertEqual(later, expected)
        samples[4]["packetized"] = 1
        self.assertEqual(fit(samples, samples[2], 1)["after_offers"]["discards_lower"], 0)
        samples[3]["available"] = 149
        self.assertEqual(fit(samples, samples[2], 1), expected)
        samples[3]["available"] = 151
        failure, snapshots = {}, []
        self.assertIsNone(fit(samples, samples[3], 1, failure=failure, snapshots=snapshots))
        self.assertEqual(failure,dict(offer=4, occupied_bytes=149, nearest_suffix_bytes=150, record_cost_bytes=33))
        self.assertEqual(snapshots, [])
        samples[3].update(accepted_before=2, available=150)
        self.assertEqual(fit(samples, samples[3], 1)["pending_records"], 2)

    def test_saturated_prefix_can_only_bound_occupancy_before_an_exact_read(self):
        fit = AUDIT["pending_suffix"]
        rows = [dict(offered=i+1, accepted_before=i, bytes=42, available=space, packetized=0)
                for i, space in enumerate([210, 135, 60, 0, 60])]
        self.assertIsNone(fit(rows, rows[4], 0))
        snapshots = []
        result = fit(rows, rows[4], 0, allow_saturation=True, snapshots=snapshots)
        self.assertEqual(snapshots, [0, 1, 2, None, 2])
        self.assertEqual((result["saturated_prefix_samples"], result["pending_records"]), (1, 2))
        self.assertIsNone(fit(rows, rows[3], 0, allow_saturation=True))
        rows[3]["accepted_before"] = 2
        self.assertIsNone(fit(rows, rows[4], 0, allow_saturation=True))

    def test_repeat_window_uses_every_fragment_and_strict_handoff_time(self):
        measure = AUDIT["repeat_window"]
        parts = [dict(tick=tick, prepared_us=tick * 1000, after_us=after, bytes=42)
                 for tick, after in [(1, 1500), (1, 1900), (2, 2100), (2, 3000), (3, 3120)]]
        offers = {(n, n * 1000, 42): [s for s in parts if s["tick"] == n] for n in (1, 2, 3)}
        window = measure((parts, offers), 3, 3)
        self.assertEqual([r["all_returned_before_motion"] for r in window], [True, False, False])
        self.assertEqual([r["last_send_return_from_motion_us"] for r in window], [-1100, 0, 120])
        self.assertEqual(window[0]["before_first_offer"], {})
        for i, part in enumerate(parts):
            part.update(available=[8160, 8100, 80, 600, 42][i], rtt_us=70000+i, cwnd_bytes=5000+i)
        observed = measure((parts, offers), 3, 3)
        self.assertEqual(observed[1]["before_first_offer"], {
            "available_bytes": 80, "consumed_space_bytes": 8080, "payload_margin_bytes": -4,
            "rtt_us": 70002, "cwnd_bytes": 5002,
        })
        self.assertEqual(observed[2]["before_first_offer"]["payload_margin_bytes"], 0)
        parts[3].update(available=0, rtt_us=1, cwnd_bytes=1)
        self.assertEqual(measure((parts, offers), 3, 3), observed)
        with self.assertRaisesRegex(ValueError, "missing"):
            measure((parts[2:], offers), 3, 3)
        with self.assertRaisesRegex(ValueError, "precedes"):
            measure((parts, offers), 3.1, 3)
        offers[2, 2000, 42].pop()
        with self.assertRaisesRegex(ValueError, "failed offer"):
            measure((parts, offers), 3, 3)

    def test_split_deadlines_include_equal_lengths_and_clock_bounds(self):
        rows = [dict(readUnixMs=0), dict(tick="2", preparedUs="9000", bytes=42, readUnixMs=40),
                dict(tick="2", preparedUs="9000", bytes=42, readUnixMs=270), dict(readUnixMs=2100)]
        measure = AUDIT["split_delivery"]
        q = self.queue([0, 0, 1, 2], split=True, history=rows)
        stats = measure(q, rows, 20, [-1, 1])
        self.assertEqual(stats["split_ticks"], 1)
        self.assertEqual(stats["by_deadline_ms"]["250"][0]["complete"], 1)
        self.assertEqual(stats["by_deadline_ms"]["250"][1]["partial"], 1)
        self.assertEqual(stats["by_deadline_ms"]["1000"][1]["complete"], 1)
        self.assertEqual(measure(q, rows[::3], 20, [0, 0])["by_deadline_ms"]["250"][0]["unseen"], 1)
        with self.assertRaisesRegex(ValueError, "fragment"):
            measure(q, rows[:2] + rows[1:], 20, [0, 0])
        with self.assertRaisesRegex(ValueError, "incomplete"):
            measure(q, rows[:-1], 20, [0, 0])

    def test_split_transform_coverage_distinguishes_roles_and_packet_order(self):
        rows = [dict(readUnixMs=0),
                dict(tick="2", preparedUs="9000", bytes=42, readUnixMs=40, transforms=["7"]),
                dict(tick="2", preparedUs="9000", bytes=42, readUnixMs=270, transforms=["8"]),
                dict(readUnixMs=2520)]
        measure = AUDIT["split_delivery"]
        q = self.queue([0, 0, 1, 2], split=True, history=rows)
        actors = dict(walker="7", operator="8")
        report = measure(q, rows, 20, [-1, 1], actors=actors)
        early, late = report["by_deadline_ms"]["250"]
        self.assertEqual(early["visitors"]["complete"]["both"], 1)
        self.assertEqual(early["visitors"]["complete"]["same_fragment"], 0)
        self.assertEqual(late["visitors"]["partial"]["walker_only"], 1)
        self.assertIsNone(report["at_restore_plus_2500_ms"])
        rows[1]["transforms"] = ["7", "8"]
        rows[2].update(transforms=[], readUnixMs=2520)
        rows[-1]["readUnixMs"] = 2600
        report = measure(q, rows, 20, [-1, 1], actors=actors)
        early, late = report["at_restore_plus_2500_ms"]
        self.assertEqual(early["complete"], 1)
        self.assertEqual(late["visitors"]["partial"]["same_fragment"], 1)
        self.assertEqual(report["through_last_read"]["complete"], 1)
        rows[1]["transforms"] = ["8"]
        report = measure(q, rows, 20, [-1, 1], actors=actors)
        self.assertEqual(report["by_deadline_ms"]["100"][0]["visitors"]["partial"]["operator_only"], 1)
        for invalid in (["8", "8"], None, [7]):
            rows[1]["transforms"] = invalid
            with self.assertRaisesRegex(ValueError, "transform"):
                measure(q, rows, 20, [-1, 1], actors=actors)


    def test_bounds_cover_every_four_step_fifo_schedule(self):
        for schedule in product(("wait", "deliver", "evict", "lose"), repeat=4):
            pending, counts, reads, truth = [], [0], [], []
            for n, action in enumerate(schedule, 1):
                pending.append(n)
                # The frame counter advances even if the network loses the packet.
                counts.append(counts[-1] + int(action in ("deliver", "lose")))
                if action == "wait":
                    continue
                offer = pending.pop(0)
                if action == "deliver":
                    packet = n * 10 + 5
                    reads.append(dict(tick=str(offer), preparedUs="9000", bytes=42,
                                      pop_ms=offer * 10, readUnixMs=packet + 18))
                    truth.append(packet - offer * 10 - .15)
            with self.subTest(schedule=schedule):
                queue = self.queue(counts, history=reads)
                backlog = AUDIT["quic_backlog"](queue[0], 20, 50)
                lo, hi = backlog["first_after_restore"]["pending_frames"]
                self.assertLessEqual(lo, len(pending))
                self.assertLessEqual(len(pending), hi)
                for read, delay in zip(reads, truth):
                    result = AUDIT["packetization"](queue, read, [-1, 2])
                    lo, hi = result["send_to_packet_ms"]
                    self.assertLessEqual(lo, delay)
                    self.assertLessEqual(delay, hi)
                    lo, hi = result["packet_to_read_ms"]
                    self.assertLessEqual(lo, 18)
                    self.assertLessEqual(18, hi)

    def test_packet_bound_uses_counter_samples_and_clock_uncertainty(self):
        measure = AUDIT["packetization"]
        read = dict(tick="2", preparedUs="9000", bytes=42, pop_ms=20, readUnixMs=60)
        q = self.queue([0, 0, 1, 1, 4, 5])
        row = measure(q, read, [-1, 2])
        self.assertEqual(row["prior_discards_upper"], 0)
        self.assertEqual(row["send_to_packet_ms"], [19.8, 30])
        self.assertEqual(row["packet_to_read_ms"], [8.9, 22])
        with self.assertRaisesRegex(ValueError, "no matching"):
            measure(q, dict(read, bytes=43), [-1, 2])
        with self.assertRaisesRegex(ValueError, "after browser"):
            measure(q, dict(read, readUnixMs=14), [-1, 2])

    def test_discard_uncertainty_and_equal_fragments_widen_bounds(self):
        measure = AUDIT["packetization"]
        read = dict(tick="2", preparedUs="9000", bytes=42, pop_ms=20, readUnixMs=60)
        row = measure(self.queue([0, 0, 1, 1, 2, 4], split=True), read, [0, 0])
        self.assertEqual(row["candidate_offers"], [2, 3])
        self.assertEqual(row["candidate_parts"], [1, 2])
        self.assertEqual(row["constructed_unix_us"], [20100, 60000])
        self.assertEqual(row["prior_discards_upper"], 1)
        self.assertEqual(row["send_to_packet_ms"], [0, 39.9])
        self.assertEqual(row["packet_to_read_ms"], [0, 39.9])
        for counts in [[1], [0, 1, 0], [0, 2]]:
            with self.subTest(counts=counts), self.assertRaisesRegex(ValueError, "counters"):
                self.queue(counts)

    def test_datagram_window_unions_pending_intervals_and_counts_fragments(self):
        rows = [dict(index=i, connection=5, lane="wt-datagram", requestedUnixMs=start,
                     readUnixMs=end, bytes=50, tick=str(tick), preparedUs="80000")
                for i, (start, end, tick) in enumerate([
                    (79, 91, 1), (80, 99, 1), (90, 110, 1), (95, 112, 1), (115, 120, 3),
                    (120, 122, 2), (125, 140, 1), (130, 141, 2)])]
        events = {((2, tick, "state", 0), "pop"): (at, at, 80000)
                  for tick, at in [(1, 81000), (2, 100000), (3, 110000)]}
        history = AUDIT["datagram_history"](rows, 5, "2", events, [-1, 2], (81, 100))
        read = {k: rows[-1][k] for k in ("index", "connection", "lane", "requestedUnixMs", "readUnixMs")}
        window = AUDIT["datagram_window"]
        lo, hi = window(history, read, 2, 80000, 100, [-1, 2])
        self.assertEqual([lo["window_ms"], hi["window_ms"]], [29, 32])
        self.assertEqual([lo["no_pending_read_ms"], hi["no_pending_read_ms"]], [6, 6])
        self.assertEqual((lo["completed"], lo["bytes"], lo["older"], lo["older_ticks"]), (4, 200, 2, 1))
        self.assertEqual((hi["older"], hi["same_tick"], hi["newer"]), (3, 1, 1))
        self.assertEqual(lo["older_pops_before_during_after_cut"], [0, 2, 0])
        self.assertEqual(lo["older_pop_range_from_restore_ms"], [-19, -19])
        self.assertEqual(lo["older_pop_to_completion_ms"]["max"], 30)
        early, _ = window(history, read, 2, 80000, 140, [-1, 2])
        self.assertEqual((early["window_ms"], early["no_pending_read_ms"], early["completed"]), (0, 0, 0))
        with self.assertRaisesRegex(ValueError, "unobserved"):
            window(history, read, 2, 80000, 90, [-1, 2])
        with self.assertRaisesRegex(ValueError, "index"):
            window(history, dict(read, index=4), 2, 80000, 100, [-1, 2])
        for bad in [dict(index=5), dict(connection=7), dict(preparedUs="80100"), dict(requestedUnixMs=90)]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                AUDIT["datagram_history"]([*rows[:-1], {**rows[-1], **bad}], 5, "2", events, [-1, 2], (81, 100))

    def test_changed_receipt_is_rejected_on_replay(self):
        with TemporaryDirectory() as tmp:
            p = Path(tmp) / "receipt.json"
            p.write_text('{\n  "shifted": 1\n}\n')
            with self.assertRaisesRegex(ValueError, "raw replay"):
                AUDIT["replay"](p, lambda: {"shifted": 2})


if __name__ == "__main__":
    unittest.main()
