#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Boundary controls for the pre-cut display clock comparison."""
from pathlib import Path
import runpy
import unittest

AUDIT = runpy.run_path(str(Path(__file__).with_name("check-door-held.py")))
latest = AUDIT["latest_range"]
visible = AUDIT["visible_range"]


class HeldTests(unittest.TestCase):
    def test_equal_service_times_keep_the_last_applied_foot(self):
        self.assertEqual(list(latest([0, 10, 10, 20], 10, 10)), [2])
        self.assertEqual(list(latest([0, 10, 10, 20], 9, 11)), [0, 1, 2])

    def test_display_can_straddle_a_completed_draw(self):
        ends = [0, 10, 20, 30]
        displays = [2, 10, 21, 33]
        self.assertEqual(list(visible(ends, displays, 17, 0)), [1])
        self.assertEqual(list(visible(ends, displays, 17, .1)), [0, 1])
        self.assertEqual(list(visible(ends, displays, 21, .1)), [0, 1, 2])

    def test_presentation_window_rejects_gaps_and_simultaneous_feedback(self):
        timing = {"offset_us": 0, "presented": [
            {"index": i, "display_us": i * 1000} for i in range(5)]}
        window = AUDIT["presentation_window"]
        self.assertEqual(window(timing, 1, 2.5)[1], [0, 1, 2, 3, 4])
        timing["presented"][3]["display_us"] = 2000
        with self.assertRaises(ValueError):
            window(timing, 1, 2.5)
        del timing["presented"][3]["display_us"]
        with self.assertRaises(ValueError):
            window(timing, 1, 2.5)

    def test_stride_requires_one_skipped_callback_per_gap(self):
        trace = {"walkFrames": [[v] * 5 for v in [10, 30, 60]]}
        stride = AUDIT["draw_stride"]
        self.assertEqual(stride(trace), 1)
        for skipped in ([20, 40], [20, 40, 70]):
            self.assertEqual(stride(dict(trace, skippedDraws=skipped)), 2)
        for skipped in ([20], [20, 23], [20, 40, 50]):
            with self.assertRaises(ValueError):
                stride(dict(trace, skippedDraws=skipped))

    def test_onset_requires_forward_progress_and_uses_presentation_feedback(self):
        timing = {"offset_us": 0, "spread_us": 100, "submission": {},
                  "presented": [{"display_us": i * 10000 + 10000, "mark_us": i * 10000, "pipeline": {}} for i in range(6)]}
        frames = [[i * 10] * 5 for i in range(6)]
        feet = [[x, 0, i] for i, x in enumerate([0, 0, -.01, .02, .10, .50])]
        press = {"downAtUnixMs": 15, "normalXZ": [1, 0]}
        metrics = AUDIT["motion_metrics"](timing, frames, feet, press, 70)
        self.assertEqual(metrics["onset_ms"], [24.9, 25.1])
        self.assertEqual(metrics["half_metre_ms"], [44.9, 45.1])
        self.assertEqual(metrics["approach_intervals"], 4)
        self.assertEqual(metrics["approach_latency_ms"]["median"], 10)
        self.assertEqual(metrics["all_intervals_ms"]["p95"], 10)
        with self.assertRaises(ValueError):
            AUDIT["motion_metrics"](timing, frames, feet, press, 60)

    def test_pair_comparison_requires_same_inputs_and_reversed_clock_order(self):
        def pair(names):
            shared = dict.fromkeys(("assets", "server_sha256", "manifest_sha256", "probe_files_sha256",
                                    "audit_files_sha256", "scenario_sha256", "observer_sha256"), "same")
            return dict(shared, comparison="frame-pair", turn_ms=0, trials=[
                dict(name=n, directory=n, complete=True, order=i, mode="page", transport="webtransport")
                for i, n in enumerate(names, 1)])

        check = AUDIT["check_pair_inputs"]
        names = ["frame-frame", "frame-wake"]
        control, candidate = pair(names), pair(reversed(names))
        check(control, candidate)
        with self.assertRaises(ValueError):
            check(control, control)
        with self.assertRaises(ValueError):
            check(control, dict(candidate, assets="different"))
        candidate["trials"][1]["complete"] = False
        with self.assertRaises(ValueError):
            check(control, candidate)

    def test_restoration_holds_host_time_fixed_and_brackets_display_clock(self):
        timing = {"offset_us": 0, "spread_us": 0, "presented": [
            {"index": i, "display_us": t * 1000} for i, t in enumerate([-200, 80, 1900])]}
        feet = [[0, 0, 0], [.2, 0, 0], [.2, 0, 0]]
        path = [(t, 0, None, feet[1]) for t in (0, 2000)]
        score = AUDIT["restored_error"](timing, feet, [0, 2000], path, 0, (-10, 10))
        self.assertEqual(score, {"samples": 1500, "p95_m": [0, .2]})

    def test_predictor_uses_completed_events_in_ordinal_order(self):
        wire = dict(actor="1", session="2")

        def event(i, x):
            return dict(wire, realm="page", generation=1, window={"ordinal": i}, doneUnixMs=10 * i,
                        after=[x, 0, 0])

        trace = dict(steps=[event(1, .2), event(3, .4)], acks=[event(2, 0)])
        history = AUDIT["predictor_events"]
        events = history(trace, wire)
        stamps, feet = [e["doneUnixMs"] for e in events], [e["after"] for e in events]
        times = [10, 30]
        path = [(t, 0, None, [0, 0, 0]) for t in times]
        score = AUDIT["held_history"](stamps, feet, times, path, 20, (-1, 1), 1)
        self.assertEqual(score["p95_m"], [0, .2])
        trace["acks"][0]["generation"] = 2
        with self.assertRaises(ValueError):
            history(trace, wire)
        trace["acks"].clear()
        with self.assertRaises(ValueError):
            history(trace, wire)

    def test_signed_counts_reverse_bounds_for_lag_and_ignore_lateral_error(self):
        stamps = [0, 1, 2, 3, 4]
        feet = [[0, 0, z] for z in (-.2, -.2, .2, .2, .1)]
        path = [(t, 0, None, [1, 0, 0]) for t in stamps]
        score = AUDIT["held_history"](stamps, feet, stamps, path, 1, (0, 1), 4, (0, 1))
        self.assertEqual(score["behind_10cm_ms"], [1, 2])
        self.assertEqual(score["ahead_10cm_ms"], [1, 3])

    def test_regional_onset_and_first_forward_queue_wait(self):
        press = dict(downAtUnixMs=100, upAtUnixMs=800, normalXZ=[1, 0])
        times = [90, 110, 150, 200, 300]
        path = [(t, 0, None, [x, 0, 0]) for t, x in zip(times, [1, 1, 1.01, 1.2, 1.5])]
        onset = AUDIT["regional_onset"]
        self.assertEqual(onset(times, path, press, (-1, 2), 400)["onset_ms"], [48, 51])
        with self.assertRaises(ValueError):
            onset(times, path, press, (-1, 2), 300)
        wire = dict(actor="1", session="2", host_minus_predictor_clock_ms=[-1, 2])
        step = dict(actor="1", session="2", seq="9", atUnixMs=115, forward=1, window={"pending": 6})
        trace = {"steps": [dict(step, forward=0, seq="8"), step]}
        queued = AUDIT["approach_input"]
        self.assertEqual(queued(trace, wire, press, {9: 130}, {9: 150}),
                         dict(seq=9, step_ms=15, pending_after=6, queued_ms=[28, 31], fifo_ms=20))
        with self.assertRaises(ValueError):
            queued(trace, wire, press, {}, {9: 150})

    def test_pending_splits_include_queue_peak_inside_clock_bounds(self):
        step = dict(doneUnixMs=90, forward=0, right=0, heading=1)
        events = [dict(step, seq="6"), dict(step, seq="7", window=dict(applied="5", pending=2)),
                  dict(atUnixMs=110, doneUnixMs=112)]
        measure = AUDIT["pending_at_press"]
        fifo, applied = {6: 92, 7: 99}, {6: 101, 7: 106}
        result = measure(events, 100, (-2, 2), fifo, applied)
        self.assertEqual(result, dict(pending=2, neutral=2, distinct_headings=1, already_applied=[0, 1],
                                      queued=[1, 2], not_admitted=[0, 1]))
        for down in (90, 110):
            with self.assertRaises(ValueError):
                measure(events, down, (0, 0), fifo, applied)
        with self.assertRaises(ValueError):
            measure(events[1:], 100, (0, 0), fifo, applied)

    def test_correction_requires_definite_lag_and_lead_at_same_completion(self):
        ack = dict(doneUnixMs=110, accepted=True, seq="4", headSeq="6", replayCount=2,
                   window=dict(applied="4", pending=2, draining=True),
                   before=[-.25, 0, 0], feet=[-.125, 0, 0], after=[.25, 0, 0])
        times = [100, 110, 150]
        path = [(t, 0, None, [x, 0, 0]) for t, x in zip(times, [-.2, 0, 0])]
        measure = AUDIT["restart_corrections"]
        events = [dict(ack, accepted=False), ack, dict(ack, doneUnixMs=1100)]
        row, = measure(events, times, path, 100, (0, 0), (1, 0))
        self.assertTrue(row["lag_to_lead"])
        self.assertEqual((row["anchor_shift_m"], row["replay_shift_m"]), (.125, .375))
        row, = measure([ack], times, path, 100, (-1, 1), (1, 0))
        self.assertFalse(row["lag_to_lead"])
        with self.assertRaises(ValueError):
            measure([dict(ack, replayCount=1)], times, path, 100, (0, 0), (1, 0))

    def test_drain_views_keep_repeated_heads_separate_and_revert_on_release(self):
        scope = dict(actor="1", session="2", generation=1, realm="page")
        zero, one, two = [[x, 0, 0] for x in range(3)]
        ack = dict(scope, accepted=True, seq="4", headSeq="6", replayCount=2, admittedThrough="5",
                   packet={"preparedUs": 100000}, open=True, window=dict(ordinal=1, draining=True),
                   atUnixMs=100, doneUnixMs=101, feet=zero, after=two)
        repeated = dict(ack, window=dict(ordinal=2, draining=True), feet=one, after=one,
                        atUnixMs=130, doneUnixMs=132)
        release = dict(ack, window=dict(ordinal=3, draining=False), seq="6", replayCount=0,
                       atUnixMs=140, doneUnixMs=141, feet=two)
        steps = [dict(scope, ackSeq="4", seq=str(n), before=a, after=b)
                 for n, a, b in [(5, zero, one), (6, one, two), (5, one, one), (6, one, one)]]
        acks = [ack, repeated, release]
        trace = dict(acks=acks, replays=steps, walkFrames=[[0, t] for t in (108, 120, 136, 150)],
                     walkDisplays=[dict(ordinal=i, foot=zero) for i in (1, 1, 2, 3)])
        draw = AUDIT["drain_draws"]
        full_views, choices = draw(trace, acks, (0, 0))
        self.assertEqual(choices[0], [zero, zero, one, two])
        self.assertEqual(choices[-1], [zero])
        self.assertEqual(full_views, dict(full=[two, two, one, zero],
                         admitted=[one, one, one, zero], timed=[zero, one, one, zero]))
        for bad in (steps[:-1], steps + steps, [dict(steps[0], realm="other")] + steps[1:],
                    [dict(steps[0], before=two)] + steps[1:]):
            with self.assertRaises(ValueError):
                draw(dict(trace, replays=bad), acks, (0, 0))

    def test_replay_floor_allows_blends_and_every_compatible_frame(self):
        timing = dict(offset_us=0, spread_us=0, presented=[
            dict(index=i, display_us=1000 * t) for i, t in enumerate([0, 10, 20])])
        choices = [[[0, 0, 0]], [[.25, 0, 0], [.75, 0, 0]], [[0, 0, 0]]]
        times = [0, 20]
        path = [(t, 0, None, [.5, 0, 10]) for t in times]
        floor = AUDIT["replay_floor"]
        args = timing, choices, times, path
        limit = floor(*args, 5, (0, 0), 5, (1, 0), before_ms=2)
        self.assertEqual(limit["over_10cm_before_flip_lower_ms"], 2)
        self.assertEqual(floor(*args, 9, (0, 0), 1, (1, 0)),
                         dict(p95_lower_m=.5, over_10cm_lower_ms=1))
        self.assertEqual(floor(*args, 9, (-1, 0), 1, (1, 0)),
                         dict(p95_lower_m=0, over_10cm_lower_ms=0))

    def test_projection_counts_fixed_misses_around_ambiguous_first_display(self):
        timing = dict(offset_us=0, spread_us=0, presented=[
            dict(index=i, display_us=i * 10000) for i in range(6)])
        times = [0, 60]
        path = [(t, 0, None, [0, 0, 0]) for t in times]
        feet = [[.2, 0, 0]] * 6
        measure = AUDIT["presentation_misses"]
        result = measure(timing, feet, {1, 3}, times, path, 1, (0, 1), 49)
        self.assertEqual(result["before"], [9, 10])
        self.assertEqual(result["gap"], [9, 11])
        self.assertEqual(result["after"], [9, 10])
        self.assertEqual(result["eligible"], [18, 22])
        self.assertEqual(result["fixed"], [27, 31])
        feet[0] = [.1, 0, 0]
        self.assertEqual(measure(timing, feet, {1}, times, path, 1, (0, 1), 10)["before"], [0, 0])

    def test_stalled_floor_allows_tangent_discs_and_earliest_fresh_display(self):
        timing = dict(offset_us=0, spread_us=0, presented=[
            dict(index=i, display_us=i * 10000) for i in range(5)])
        feet = [[.2, 0, 0]] * 5
        early = [dict(index=1, foot=[0, 0, 0])]
        path = [(0, 0, None, [0, 0, 0]), (10, 0, None, [.2, 0, 0]),
                (15, 0, None, [.201, 0, 0]), (40, 0, None, [.201, 0, 0])]
        args = timing, feet, early, 2, [0, 10, 15, 40], path, 1
        floor = AUDIT["stalled_floor"]
        self.assertEqual(floor(*args, (0, 0), 30), 9 + 5)
        self.assertEqual(floor(*args, (-1, 0), 30), 8 + 4)

    def test_deadline_uses_first_excess_miss_and_respects_clock_ambiguity(self):
        timing = dict(offset_us=0, spread_us=0, presented=[
            dict(index=i, display_us=t * 1000) for i, t in enumerate([0, 3, 5, 25])])
        times = [0, 25]
        path = [(t, 0, None, [0, 0, 0]) for t in times]
        feet = [[0, 0, 0], [.2, 0, 0], [.3, 0, 0], [0, 0, 0]]
        deadline = AUDIT["last_replaceable_draw"]
        # Twenty milliseconds permit exactly one miss. With one millisecond
        # of uncertainty the first certain miss may occur on either draw.
        self.assertEqual(deadline(timing, feet, times, path, 1, (0, 0), 20), (1, 1))
        self.assertEqual(deadline(timing, feet, times, path, 1, (0, 1), 20), (1, 2))
        feet[1] = feet[2] = feet[0]
        self.assertEqual(deadline(timing, feet, times, path, 1, (0, 1), 20), (None, None))

    def test_deadline_includes_ignored_hints_but_excludes_later_callbacks(self):
        trace = {"acks": [dict(seq="8", admittedThrough="9", window={"ordinal": 1}, accepted=True),
                          dict(seq="8", admittedThrough="10", window={"ordinal": 2}, accepted=False),
                          dict(seq="10", window={"ordinal": 3}, accepted=True)]}
        known = AUDIT["known_inputs"]
        self.assertFalse(known(trace, 1, 10)["movement_admitted"])
        self.assertTrue(known(trace, 2, 10)["movement_admitted"])
        self.assertFalse(known(trace, 2, 10)["movement_confirmed"])
        self.assertTrue(known(trace, 3, 10)["movement_confirmed"])

    def test_movement_ingress_follows_first_moving_sequence_past_idle_prefix(self):
        measure = AUDIT["movement_ingress"]
        fifo = {4: 115, 5: 135}
        self.assertEqual(measure(5, fifo, [(100, 4), (120, 6), (130, 5)]),
                         dict(sequence=5, gateway=120, admitted=135))
        for gateway in ([(100, 4)], [(140, 5)]):
            with self.assertRaises(ValueError):
                measure(5, fifo, gateway)

    def test_admission_snapshot_uses_only_the_first_extension_at_equal_times(self):
        measure = AUDIT["admission_event"]
        ingress = dict(sequence=7, admitted=150)
        events = [(100, 4, 6), (150, 6, 9), (150, 6, 12)]
        self.assertEqual(measure(ingress, events), dict(ingress, head=6, tail=9))
        with self.assertRaises(ValueError):
            measure(dict(ingress, admitted=149), events)

    def test_early_reach_separates_fixed_prefix_and_travel_limits(self):
        timing = dict(offset_us=0, spread_us=0, presented=[
            dict(index=i, display_us=i * 10000) for i in range(8)])
        times = [0, 30, 70]
        path = [(t, 0, None, [x, 0, 0]) for t, x in zip(times, [.18, .4, .4])]
        moving = times, path, 1, (0, 0), 59, (1, 0)
        early = [dict(index=i) for i in range(1, 5)]
        local = [[i * .02, 0, 0] for i in range(11)]
        view = [[x, 0, 0] for x in (0, 0, .04, .08, .12, .4, .4, .4)]
        steps = [dict(index=i, cap_m=.045) for i in range(1, 5)]
        def bound(clock, limits):
            return AUDIT["early_reach"](timing, moving, clock, early, 5, limits, local, (view, steps, {}))
        limits = {1: 0, 2: 10, 3: 10, 4: 10}
        result = bound((0, 0), limits)
        self.assertEqual(result["first_usable"], 2)
        self.assertEqual(result["misses_ms"], dict(before=[49, 49], opening=[9, 9], waiting=[10, 10],
                         fixed=[19, 19], prefix=[20, 20], travel=[10, 10], remaining=[0, 0]))
        self.assertEqual(result["lower_ms"], [49, 49, 39])
        self.assertAlmostEqual(result["draws"][0]["required_m"][0], .08)
        uncertain = bound((0, 1), limits)
        self.assertEqual(uncertain["misses_ms"]["travel"], [9, 10])
        self.assertEqual(uncertain["lower_ms"][0], 49)
        late = bound((0, 0), {i: 0 for i in limits})
        self.assertIsNone(late["first_usable"])
        self.assertEqual(late["lower_ms"], [49, 49, 49])
        with self.assertRaises(ValueError):
            bound((0, 0), limits | {2: 11})

    def test_receipt_schedule_orders_deliveries_and_replays_stale_tail(self):
        frames = [[0, t] for t in (25, 40, 50, 60, 70, 90)]
        profiles = AUDIT["receipt_schedules"](frames, [(0, 6), (10, 9)], [30, 40, 50], (0, 0))
        by_name = {s["profile"]: s for s in profiles}
        self.assertEqual(by_name["slow_first"]["events"], [[1, "9"], [2, "6"]])
        self.assertEqual(by_name["fast_first"]["events"], [[1, "6"], [3, "9"]])
        self.assertEqual(by_name["lost_first"]["events"], [[2, "9"]])
        self.assertEqual(by_name["lost_first"]["receipt_us"], 50000)
        self.assertEqual(by_name["stale"]["events"], [[1, "6"], [2, "9"], [2, "6"]])
        only = AUDIT["receipt_schedules"](frames, [(0, 6)], [30, 40, 50], (0, 0))
        lost = next(s for s in only if s["profile"] == "lost_first")
        self.assertEqual(lost["events"], [])
        self.assertIsNone(lost["receipt_us"])

    def test_reserve_waits_for_a_real_replacement_and_stops_after_one(self):
        plan = AUDIT["reserved_sends"]
        history = [(0, 6), (20000, 9), (40000, 11), (50000, 14), (50001, 15)]
        sent, status = plan(history, 10000)
        self.assertEqual(status, "recovered")
        self.assertEqual(sent, [(0, 6), (16667, 6), (30000, 9), (50000, 14), (50001, 15)])
        self.assertEqual(plan(history[:3], 10000),
                         ([(0, 6), (16667, 6), (30000, 9), (50000, 11)], "spent"))
        self.assertEqual(plan(history, 0), ([history[0], (16667, 6), *history[1:]], "spent"))
        self.assertEqual(plan([(0, 6)], 10000), ([(0, 6), (16667, 6)], "spent"))
        for invalid in ([], [(1, 6), (0, 7)], [(0, 6), (1, 6)]):
            with self.assertRaises(ValueError):
                plan(invalid, 0)

    def test_reserve_prefix_does_not_depend_on_future_extensions(self):
        plan = AUDIT["reserved_sends"]
        # At a tie the new extension wins. Earlier sends must already be final.
        for gap in (16666, 16667, 16668, 33000):
            for interval in (1, 16667, 33334, 50001):
                sends = [(0, 6), (gap, 9), (gap+interval, 11), (gap+interval+1, 14)]
                for hold in (0, 16667, 33334, 50000):
                    full, status = plan(sends, hold)
                    self.assertEqual(full, sorted(full))
                    self.assertEqual(len(full), len(sends) + int(status == "spent"))
                    for j, (at, _) in enumerate(sends[1:], 1):
                        prefix, _ = plan(sends[:j], hold)
                        self.assertEqual([x for x in full if x[0] < at], [x for x in prefix if x[0] < at])

    def test_reserve_cancels_when_newer_tail_already_sent_at_timer(self):
        plan = AUDIT["reserved_sends"]
        for at in (0, 16666, 16667):
            history = [(0, 6), (at, 9), (60000, 10)]
            self.assertEqual(plan(history, 50000), (history, "cancelled"))
        self.assertEqual(plan([(0, 6), (16668, 9)], 1),
                         ([(0, 6), (16667, 6), (16669, 9)], "spent"))

    def test_reserve_joint_loss_uses_time_and_keeps_delay_ordinals(self):
        frames = [[0, t] for t in (30, 40, 50, 67, 70, 80, 90, 100, 110, 120, 130, 170)]
        slots, plans = AUDIT["reserve_schedules"](frames, [(0, 6), (40, 9), (80, 14)],
                                                  [30, 40, 50], (0, 0))

        def events(plan, name):
            i, = plans[plan]["profiles"][name]
            return slots[i]["events"]

        self.assertEqual(events("original", "first_fixed_40"), [[5, "9"], [9, "14"]])
        self.assertEqual(events("original", "joint_fixed_40"), events("original", "first_fixed_40"))
        self.assertEqual(events("0", "joint_fixed_40"), events("original", "joint_fixed_40"))
        self.assertEqual(events("0", "first_fast_first"), [[3, "6"], [4, "9"], [10, "14"]])
        self.assertEqual(events("0", "joint_fast_first"), [[4, "9"], [10, "14"]])
        self.assertEqual(events("50000", "joint_fixed_40"), [[9, "14"]])
        self.assertEqual(plans["50000"]["status"], "recovered")
        self.assertEqual(plans["33334"]["status"], "spent")
        self.assertEqual(plans["50000"]["sends"], [[0, "6"], [16667, "6"], [80000, "14"]])

    def test_reserve_gap_sweep_keeps_outage_fixed_and_cancels_on_new_evidence(self):
        frames = [[0, t] for t in (40, 56.667, 57, 60, 63, 70, 73, 100)]
        slots, plans = AUDIT["reserve_schedules"](frames, [(0, 6), (30, 9)], [30, 40, 50], (0, 0))

        def joint(name):
            i, = plans[name]["profiles"]["joint_fixed_40"]
            return slots[i]["events"]

        self.assertEqual(joint("0"), [[5, "9"]])
        self.assertEqual(joint("gap_17"), [[2, "6"], [5, "9"]])
        self.assertEqual(joint("gap_23"), [[4, "6"], [5, "9"]])
        for ms in range(17, 34):
            plan = plans[f"gap_{ms}"]
            self.assertEqual(plan["gap_us"], ms * 1000)
            self.assertEqual(plan["hold_us"], 0)
            self.assertEqual(plan["status"], "spent" if ms < 30 else "cancelled")
            self.assertEqual(plan["profiles"]["first_fixed_40"], plan["profiles"]["joint_fixed_40"])
        self.assertEqual(joint("gap_30"), joint("original"))
        self.assertEqual(joint("gap_33"), joint("original"))

    def test_reserve_compares_upper_endpoints_for_matching_loss_and_delay(self):
        scores = [dict(p95_m=[0, hi], behind_10cm_ms=[0, lag])
                  for hi, lag in ((.09, 10), (.10, 20), (.11, 12))]
        plans = {"original": dict(profiles={"first": [0, 1], "joint": [2]}),
                 "0": dict(profiles={"first": [0, 2], "joint": [1]})}
        paired = AUDIT["reserve_report"](plans, scores)["plans"]["0"]["paired"]
        self.assertFalse(paired["first"]["passes"])
        self.assertEqual(paired["first"]["delta_ms"], -8)
        self.assertAlmostEqual(paired["first"]["delta_m"], .01)
        self.assertTrue(paired["joint"]["passes"])
        self.assertEqual(paired["joint"]["delta_ms"], 8)
        with self.assertRaises(ValueError):
            AUDIT["reserve_report"](plans, scores[:2])
        del plans["0"]["profiles"]["joint"]
        with self.assertRaises(ValueError):
            AUDIT["reserve_report"](plans, scores)

    def test_repeat_spends_second_send_and_preserves_wire_order_on_loss(self):
        frames = [[0, t] for t in (30, 40, 47, 50, 56.666, 56.667, 67, 80, 110, 120, 130)]
        extensions = [(0, 6), (40, 10), (80, 14)]
        slots, cases = AUDIT["repeat_schedules"](frames, extensions, [30, 40, 50], (0, 0))

        def events(name):
            i, = cases[name]
            return slots[i]["events"]

        self.assertEqual(events("intact_fixed_40"), [[1, "6"], [5, "6"], [9, "14"]])
        self.assertEqual(events("lost_fixed_40"), [[5, "6"], [9, "14"]])
        self.assertEqual(events("intact_slow_first"), [[2, "6"], [3, "6"], [10, "14"]])
        self.assertEqual(events("lost_slow_first"), [[2, "6"], [10, "14"]])
        self.assertEqual(events("lost_fast_first"), [[6, "6"], [8, "14"]])
        self.assertEqual(events("third_intact_fixed_40"), [[1, "6"], [5, "6"], [7, "10"]])
        self.assertEqual(events("third_lost_fast_first"), [[6, "6"], [7, "10"]])
        self.assertEqual(events(0), [[1, "6"], [9, "14"]])
        self.assertEqual(events(39), [[7, "6"], [9, "14"]])
        self.assertNotIn(40, cases)
        scores = [dict(p95_m=[0, .10]) for _ in slots]
        report = AUDIT["repeat_report"](extensions, cases, scores)
        self.assertEqual(report["passing_ms"], [[0, 39]])
        self.assertEqual(report["passing_profiles"], list(report["profiles"]))
        self.assertEqual(report["messages"], 3)
        self.assertEqual(report["period_us"], 16667)
        self.assertEqual([(ms, row["slots"]) for row in report["sweep"]
                          for ms in range(row["first_ms"], row["last_ms"] + 1)],
                         [(ms, cases[ms]) for ms in range(40)])
        with self.assertRaises(ValueError):
            AUDIT["repeat_report"](extensions, cases, [])

    def test_repeat_reports_disjoint_passes_and_requires_every_interval(self):
        cases = {"lost": [0, 1], 0: [0], 1: [0, 1], 2: [0], 3: [2]}
        scores = [dict(p95_m=[.09, hi]) for hi in (.10, .10001, .099)]
        report = AUDIT["repeat_report"]([(0, 6), (4, 10)], cases, scores)
        self.assertEqual(report["passing_ms"], [[0, 0], [2, 3]])
        self.assertEqual(report["passing_profiles"], [])

    def test_repeat_requires_a_later_send_and_keeps_clock_boundaries(self):
        frames = [[0, t] for t in (40, 60)]
        repeat = AUDIT["repeat_schedules"]
        self.assertEqual(repeat(frames, [(0, 6)], [30, 40, 50], (0, 0)), ([], {}))
        slots, cases = repeat(frames, [(0, 6), (1.001, 10)], [30, 40, 50], (-.001, 0))
        self.assertEqual(list(cases), [0, 1])
        self.assertEqual([slots[i]["events"] for i in cases[0]], [[[1, "6"]], [[0, "6"]]])
        self.assertEqual([slots[i]["clock_ms"] for i in cases[0]], [[-.001, 0], [0, 0]])
        self.assertEqual(len(cases[1]), 1)
        _, pair = repeat(frames, [(0, 6), (20, 10)], [30, 40, 50], (0, 0))
        self.assertIn("lost_fixed_40", pair)
        self.assertNotIn("third_lost_fixed_40", pair)

    def test_receipt_clock_splits_between_draws_even_when_delivery_slot_is_fixed(self):
        frames = [[0, t] for t in (10, 50, 90, 140)]
        slots = AUDIT["receipt_schedules"](frames, [(0, 20)], [30, 40, 50], (-.001, 0))
        fixed = [s for s in slots if s["profile"] == "fixed_40"]
        self.assertEqual([s["clock_ms"] for s in fixed], [[-.001, 0], [0, 0]])
        self.assertTrue(all(s["events"] == [[1, "20"]] for s in fixed))
        counts = AUDIT["receipt_counts"]
        early, limits = [dict(index=i) for i in range(4)], {0: 0, 1: 20, 2: 20, 3: 20}
        self.assertEqual([counts(frames, early, limits, s["receipt_us"], 0, 20)[3] for s in fixed], [9, 10])
        self.assertEqual(counts(frames, early, limits, 40000, 40000, 20), {0: 4, 1: 7, 2: 9, 3: 12})
        with self.assertRaises(ValueError):
            counts(frames, early, limits, 50001, 0, 20)

    def test_service_pause_holds_anchor_and_stops_at_fresh_presentation(self):
        timing = dict(offset_us=0, spread_us=0, presented=[
            dict(index=i, display_us=i * 20000) for i in range(6)])
        anchor, moved = [0, 0, 0], [.2, 0, 0]
        path = [(0, 0, None, anchor), (20, 0, None, moved), (100, 0, None, moved)]
        moving = [0, 20, 100], path, 20, (0, 1), 60, (1, 0)
        view = [anchor, moved, moved] + [[2, 0, 0]] * 3
        def pause(periods):
            return AUDIT["service_pause"](timing, moving, (0, 1), view, 3, anchor, periods)
        self.assertEqual(pause(0)["ahead_10cm_ms"], [0, 0])
        self.assertEqual(pause(2)["ahead_10cm_ms"], [33, 34])
        self.assertEqual(pause(6)["ahead_10cm_ms"], [39, 41])
        self.assertEqual(pause(6)["peak_lead_m"], .2)

    def test_service_clock_starts_at_admission_only_after_delivery(self):
        measure = AUDIT["service_counts"]
        frames = [[0, t] for t in (177, 198.999, 199, 300)]
        early = [dict(index=i) for i in range(len(frames))]
        limits = {0: 0, 1: 7, 2: 12, 3: 12}
        counts = measure(frames, early, limits, 100, (-1, 3), 0, 16)
        self.assertEqual(counts, {0: 4, 1: 5, 2: 6, 3: 12})
        self.assertEqual(measure(frames, early, limits, 100, (-1, 3), 4, 16),
                         {0: 4, 1: 7, 2: 10, 3: 12})
        self.assertEqual(measure(frames, early, dict.fromkeys(limits, 0), 0, (0, 0), 6, 2),
                         dict.fromkeys(limits, 2))

    def test_age_goal_uses_only_unapplied_steps_and_the_new_tail(self):
        path = [[x, 0, 0] for x in range(10)]
        rows = [dict(index=1, seq="8", path=path, age_ms=50),
                dict(index=2, seq="12", path=path[:3], age_ms=50)]
        def replay(first):
            control = dict(mode="direct_age", draws=[], prefixes=[
                dict(index=1, seq=first), dict(index=2, seq="14")])
            return AUDIT["carried_rows"]([[0, 0]] * 3, rows, 0, dict(head=1, tail=9), control)
        targets = replay("15")
        self.assertEqual([r["foot"] for r in targets], [path[7], path[2]])
        with self.assertRaises(ValueError):
            replay("16")

    def test_cumulative_receipt_uses_one_clock_and_includes_exact_endpoints(self):
        frames = [[0, 10], [0, 20], [0, 30]]
        schedules = AUDIT["cumulative_schedules"](frames, [(0, 6), (11, 8), (11, 10)], [10], (-1, 1))
        self.assertEqual([s["clock_ms"] for s in schedules], [[-1, 0], [0, 1], [1, 1]])
        self.assertEqual([[i for i, _ in s["events"]] for s in schedules], [[1, 2, 2], [0, 2, 2], [0, 1, 1]])

    def test_cumulative_path_only_extends_unapplied_commands_after_receipt(self):
        point = [0, 0, 0]
        rows = [dict(index=1, seq="4", path=[point] * 3), dict(index=2, seq="7", path=[point] * 2)]
        events = [[1, "6"], [2, "9"], [2, "6"]]
        prefixes = [dict(index=1, tail="6", extra=[]), dict(index=2, tail="9", extra=[point])]
        check = AUDIT["cumulative_rows"]
        self.assertEqual([len(r["path"]) for r in check(rows, events, prefixes)], [3, 3])
        for bad in ([dict(index=1, tail="9", extra=[point] * 3), prefixes[1]],
                    [prefixes[0], dict(index=2, tail="9", extra=[point] * 2)],
                    [prefixes[0], dict(index=2, tail="9", extra=[[1, 0, 0]])]):
            with self.assertRaises(ValueError):
                check(rows, events, bad)

    def test_notification_draw_uses_clock_bounds_and_accepts_exact_arrival(self):
        def slots(arrival, clock):
            return list(AUDIT["receipt_slots"]([10, 20], arrival, clock))
        self.assertEqual(slots(10, (0, 0)), [(0, (0, 0))])
        self.assertEqual(slots(10, (-2, 1)), [(0, (0, 1)), (1, (-2, 0))])
        self.assertEqual(slots(20, (0, 1)), [(1, (0, 1))])
        self.assertEqual(slots(21, (0, 1)), [(1, (1, 1)), (None, (0, 1))])
        self.assertEqual(slots(25, (-2, 1)), [(None, (-2, 1))])

    def test_carried_prefix_distinguishes_sequences_with_identical_feet(self):
        frames = [[0, 0], [0, 100], [0, 150]]
        rows = [dict(index=i, seq=str(n), path=[[0, 0, 0]] * 5, age_ms=17) for i, n in [(1, 5), (2, 8)]]
        def check(mode, a, b):
            draws = [dict(index=i, seq=str(n)) for i, n in [(1, a), (2, b)]]
            return AUDIT["carried_rows"](frames, rows, 0, dict(head=1, tail=8), dict(mode=mode, draws=draws))
        check("direct_hold", 8, 9)
        check("paced_hold", 7, 9)
        check("direct_extend", 9, 12)
        check("paced_extend", 7, 10)
        for a, b in [(7, 9), (8, 8), (9, 10)]:
            with self.assertRaises(ValueError):
                check("direct_hold", a, b)

    def test_late_phase_bounds_handle_ambiguous_return(self):
        timing = dict(offset_us=0, spread_us=0, presented=[
            dict(index=i, display_us=i * 10000) for i in range(6)])
        path = [(t, 0, None, [0, 0, 0]) for t in (0, 60)]
        metrics = AUDIT["presentation_misses"](timing, [[.2, 0, 0]] * 6, {1, 2, 3, 4, 5}, [0, 60], path,
                                                10, (0, 1), 30, {1: "projected", 2: "returning"})
        self.assertEqual(metrics["eligible"], [29, 30])
        for name in ("projected", "returning", "ordinary"):
            self.assertEqual(metrics[name], [9, 11] if name != "ordinary" else [9, 10])

    def test_missing_admission_uses_first_later_matching_command_and_draw_clock(self):
        path = [(i, 0, None, [x, 0, 0]) for i, x in enumerate([0, .05, .1, .2])]
        def classify(draw, end=13, tail=10):
            return AUDIT["missing_admission"](tail, draw, (-1, 1), 3, path, [10, 11, 12, 13],
                                               {11: 10, 12: 80, 13: 110}, end)
        self.assertEqual(classify(78), "not_queued")
        self.assertEqual(classify(79), "uncertain")
        self.assertEqual(classify(81), "queued")
        self.assertEqual(classify(120), "queued")
        self.assertEqual(classify(121), "queued_40")
        self.assertEqual(classify(121, end=11), "outside_window")
        with self.assertRaises(ValueError):
            classify(121, tail=13)

    def test_projection_limits_separate_travel_selection_and_missing_prefix(self):
        timing = dict(offset_us=0, spread_us=0, presented=[
            dict(index=i, display_us=i * 10000) for i in range(7)])
        origin, behind, ahead = [0, 0, 0], [-.2, 0, 0], [.2, 0, 0]
        path = [(t, 0, None, origin) for t in (0, 60)]
        view = [origin, behind, behind, behind, origin, origin, origin]
        rows = [dict(index=1, foot=behind, path=[behind, origin]),
                dict(index=2, foot=behind, path=[behind, origin]),
                dict(index=3, foot=behind, path=[behind]),
                dict(index=4, foot=ahead, path=[ahead])]
        steps = [dict(index=1, target=origin)]
        limits = AUDIT["projection_limits"](timing, view, steps, rows, [0, 60], path, 10, (0, 0), 40, (1, 0))
        self.assertEqual(limits["misses_ms"], dict(bounded=[30, 30], target=[30, 30], travel=[10, 10],
                         selection=[10, 10], short=[10, 10], other=[0, 0], introduced=[10, 10]))
        self.assertEqual(limits["held_prefix_floor_ms"], 20)
        self.assertEqual(limits["instant"]["ahead_10cm_ms"], [10, 10])
        self.assertAlmostEqual(limits["instant"]["max_reversal_m"], .2)
        self.assertEqual(view[1], behind)
        with self.assertRaises(ValueError):
            AUDIT["projection_limits"](timing, view, [dict(index=1, target=ahead)], rows,
                                       [0, 60], path, 10, (0, 0), 40, (1, 0))

    def test_held_prefix_must_cover_the_whole_unambiguous_display(self):
        timing = dict(offset_us=0, spread_us=0, presented=[
            dict(index=i, display_us=i * 10000) for i in range(5)])
        origin, end = [0, 0, 0], [.21, 0, 0]
        path = [(0, 0, None, origin), (15, 0, None, end), (40, 0, None, end)]
        rows = [dict(index=1, foot=origin, path=[origin, end])]
        result = AUDIT["projection_limits"](timing, [origin] * 5, [], rows, [0, 15, 40], path,
                                            10, (0, 1), 11, (1, 0))
        self.assertEqual(result["misses_ms"]["selection"], [5, 6])
        self.assertEqual(result["held_prefix_floor_ms"], 4)

    def test_notified_scores_separate_late_receipt_and_fresh_misses(self):
        timing = dict(offset_us=0, spread_us=0, presented=[
            dict(index=i, display_us=i * 10000) for i in range(6)])
        frames = [[0, 10 * i] for i in range(6)]
        path = [(t, 0, None, [0, 0, 0]) for t in (0, 60)]
        moving = [0, 60], path, 1, (0, 0), 40, (1, 0)
        feet = [[0, 0, 0]] * 6
        late = feet.copy()
        late[1] = late[3] = [.2, 0, 0]
        branches = {i: (view, [dict(index=3, phase="projected", jump_m=0)], dict(fresh_advance_m=0))
                    for i, view in [(1, feet), (2, late), (None, late)]}
        scores = AUDIT["notified_scores"](timing, frames, [dict(index=1), dict(index=2)],
                                          [dict(index=3, foot=feet[3], path=[feet[3]])],
                                          dict(admitted=0), [10, 11, 21], moving, branches)
        self.assertEqual(scores["last_passing"], 1)
        self.assertEqual(scores["last_before_fresh"], 1)
        choices = [d["choices"][0] for d in scores["delivery"]]
        self.assertEqual([x["index"] for x in choices], [1, 2, None])
        self.assertEqual(choices[1]["before_fresh_ms"], [10, 10])
        self.assertEqual(choices[2]["from_fresh_ms"], [10, 10])

    def test_delay_sweep_uses_one_offset_for_visibility_and_admission(self):
        draws = [0, 10, 20]
        feet = [[.2, 0, 0]] * 3
        times = [0, 30]
        path = [(t, 0, None, [0, 0, 0]) for t in times]
        moving = times, path, 12, (0, 4), 1, (1, 0)
        measure = AUDIT["fixed_delay_misses"]
        # The draw at 10 can be held at 12 only for offsets at most 2.
        # An offset of 3 could satisfy admission only after it stops qualifying.
        row = measure(draws, feet, moving, 10, 13, 14, 0)
        self.assertEqual(row["open"], [0, 1])
        self.assertEqual(row["admission"], [1, 1])
        self.assertEqual(row["both"], [1, 1])
        self.assertEqual(row["read"], [1, 1])
        self.assertEqual(measure(draws, feet, moving, 10, 12, 14, 0)["both"], [0, 1])
        self.assertEqual(measure(draws, feet, moving, 10, 12, 14, 3)["open"], [1, 1])
        feet[0] = [0, 0, 0]
        self.assertEqual(measure(draws, feet, moving, 10, 12, 14, 3)["read"], [0, 0])

    def test_notification_budget_respects_clock_ties_and_opening(self):
        measure = AUDIT["notification_budget"]
        draws = [0, 10, 20]
        feet = [[.2, 0, 0]] * 3
        times = [0, 30]
        path = [(t, 0, None, [0, 0, 0]) for t in times]
        moving = times, path, 12, (0, 4), 1, (1, 0)
        # At offset 2 draw 10 is visible. Above it only draw 0 qualifies.
        # The latest useful arrival is therefore 12, never 14.
        args = draws, draws, feet, moving
        result = measure(*args, 0, 0, [2, 12, 13])
        self.assertEqual(result["budget_ms"], [2, 12])
        self.assertEqual([x["fits"] for x in result["delivery"]], ["all", "some", "none"])
        self.assertEqual(measure(*args, 1, 0, [])["budget_ms"], ["opening_late", 12])
        self.assertEqual(measure(*args, 0, 0, [], spread=1)["budget_ms"], [1, 13])
        feet[0] = feet[1] = [0, 0, 0]
        self.assertEqual(measure(*args, 0, 0, [])["budget_ms"], ["already_within_target"] * 2)

    def test_notification_sweep_matches_direct_replay_at_every_clock_boundary(self):
        draws = [0, 3, 5, 6, 8, 14, 21, 28, 35]
        stamps = [v + 1 for v in draws]
        feet = [[v / 4, 0, 0] for v in [0, 1, 0, 3, 4, 1, 2, 0, 1]]
        times = list(range(32))
        path = [(t, 0, None, [t % 4 / 4, 0, 0]) for t in times]
        moving = times, path, 6, (-2, 4), 20, (1, 0)
        estimate = AUDIT["notification_budget"](draws, stamps, feet, moving, -1, 3, [0, 1])
        # Every transition is at an integer offset. At an edge evaluate
        # equality, then the limiting budget just to the right of that edge.
        budgets, indices = [], set()
        for edge in range(-2, 5):
            for shift in ([0, .001] if edge < 4 else [0]):
                missed = []
                for t in range(6, 26):
                    j = max(i for i, stamp in enumerate(stamps) if stamp + edge + shift <= t)
                    if abs(feet[j][0] - path[t][3][0]) > .1:
                        missed.append(j)
                indices.add(missed[1])
                budgets.append(draws[missed[1]] + edge - 3)
        self.assertEqual(estimate["draw_indices"], sorted(indices))
        self.assertEqual(estimate["budget_ms"], [min(budgets), max(budgets)])

    def test_chromium_update_shares_display_alignment_but_opening_is_on_page(self):
        times = [0, 30]
        path = [(t, 0, None, [0, 0, 0]) for t in times]
        moving = times, path, 12, (0, 0), 1, (1, 0)
        args = [0, 8, 18], [0, 10, 20], [[.2, 0, 0]] * 3, moving
        budget = AUDIT["notification_budget"]
        page = budget(*args, 8, 1, [7], spread=1)
        self.assertEqual(page["budget_ms"], [7, 7])
        stage = budget(*args, 8, 1, [7], spread=1, chromium_clock=True)
        self.assertEqual(stage["budget_ms"], ["opening_late", 8])
        self.assertEqual(stage["delivery"][0]["fits"], "some")
        # A newer slot only qualifies up to offset 2 even if spread permits 3.
        stage = budget(*args, -5, 1, [10], spread=3, chromium_clock=True)
        self.assertEqual(stage["budget_ms"], [1, 9])

    def test_correction_window_exposes_late_draw_without_moving_earlier_feet(self):
        measure = AUDIT["correction_window"]
        times = [0, 40]
        path = [(t, 0, None, [0, 0, 0]) for t in times]
        moving = times, path, 10, (0, 0), 20, (1, 0)
        feet = [[0, 0, 0], [.2, 0, 0], [.2, 0, 0], [.2, 0, 0]]
        args = [0, 9, 14, 30], [2, 12, 17, 33], feet, moving
        result = measure(*args, 9, 8, [1, 2], 0)
        self.assertEqual(result["deadline_ms"], [3, 3])
        first, later = result["delivery"]
        self.assertEqual(first["required_advance_ms"], [0, 0])
        self.assertEqual(later["first_draw_ms"], [4, 4])
        self.assertEqual(later["required_advance_ms"], [4, 4])
        feet[1] = feet[2] = feet[0]
        self.assertIsNone(measure(*args, 9, 8, [1], 0))

    def test_idle_anchor_uses_only_acknowledged_empty_queue_before_restart(self):
        times = [0, 10, 20, 50]
        origin, advanced = [0, 0, 0], [.2, 0, 0]
        path = [(t, 0, "Open", origin if t < 20 else advanced) for t in times]
        moving = times, path, 50, (-1, 1), 20, (1, 0)
        ack = dict(seq="5", admittedThrough="5", before=origin, feet=advanced, open=False, accepted=True,
                   window=dict(ordinal=1, draining=True), doneUnixMs=40)
        trace = dict(acks=[ack, dict(ack, window=dict(ordinal=2, draining=True), doneUnixMs=52)],
                     walkDisplays=[dict(ordinal=i) for i in [0, 1, 1, 2]])
        original = [origin] * 4
        measure = AUDIT["idle_anchor"]
        report, view = measure(trace, original, moving, 5, 35)
        self.assertEqual(report["cut_moving_steps"], 1)
        self.assertEqual(report["cut_open_steps"], 1)
        self.assertEqual(report["anchors"][0]["frames"], 2)
        self.assertEqual(view, [origin, advanced, advanced, origin])
        for change in (dict(admittedThrough="6"), dict(accepted=False), dict(doneUnixMs=49)):
            trace["acks"][0] = dict(ack, **change)
            self.assertEqual(measure(trace, original, moving, 5, 35)[1], original)

    def test_notification_profile_rejects_queue_changes(self):
        q = dict(handle="40:", kind="netem", options={"delay": dict(delay=.04, jitter=.01),
                                                     "loss-random": dict(loss=.02)})
        network = dict(transport="webtransport", protocol="udp", queues_before=[q], queues_after=[q],
                       profile=dict(one_way_delay_ms=40, jitter_ms=10, quic_udp_loss_percent=2))
        profile = AUDIT["notification_profile"]
        self.assertEqual(profile(network), [30, 40, 50])
        network["queues_after"] = [dict(q, options=dict(q["options"], delay=dict(delay=.08, jitter=.01)))]
        with self.assertRaises(ValueError):
            profile(network)

    def test_first_hint_can_precede_pose_used_at_draw(self):
        scope = dict(realm="page", actor="1", session="2", generation=1, revision="3", ownerEpoch="1")
        reads = [dict(index=i, lane="wt-datagram", readUnixMs=t, connection=1,
                      tick=str(i), preparedUs=str((t - 1) * 1000)) for i, t in enumerate([4, 7])]
        acks = [dict(scope, accepted=True, seq=str(i+5), admittedThrough="6", open=True,
                     packet=dict(read=r, tick=r["tick"], preparedUs=r["preparedUs"]),
                     doneUnixMs=r["readUnixMs"] + 1, window=dict(ordinal=i+1)) for i, r in enumerate(reads)]
        trace = dict(acks=acks, datagramReads=reads, states=[dict(scope, source="observe", open=True, atUnixMs=2)],
                     walkFrames=[[0, x, x+1] for x in (0, 9, 200)], walkDisplays=[dict(ordinal=i) for i in (0, 2, 2)])
        timing = dict(offset_us=0, spread_us=0, presented=[
            dict(index=i, display_us=t * 1000, pipeline=dict(submit_us=t * 1000, receive_us=0,
                 wait_draw_us=0, draw_us=0, swap_us=0)) for i, t in enumerate([0, 9, 200])])
        path = [(t, 0, None, [0, 0, 0]) for t in (0, 200)]
        moving = [0, 200], path, 110, (0, 0), 20, (1, 0)
        args = (trace, timing, dict(index=1, preparedOrdinal=2, seq="6"), [[.3, 0, 0]] * 3,
                moving, dict(sequence=6, gateway=1, admitted=2), [30, 40, 50])
        row = AUDIT["projection_deadline"](*args)["optimistic"]
        self.assertEqual((row["since_evidence_ms"], row["since_read_ms"]), (5, 2))
        trace["datagramReads"] = reads[1:]
        with self.assertRaises(ValueError):
            AUDIT["projection_deadline"](*args)

    def test_opening_uses_only_the_pose_available_at_each_draw(self):
        check = AUDIT["opening_history"]
        prior = dict(accepted=True, open=False, revision="2", ownerEpoch="1", seq="8", admittedThrough="8",
                     doneUnixMs=100, feet=[0, 0, 0], window=dict(ordinal=49, draining=True, pending=40))
        fresh = dict(prior, open=True, revision="3", doneUnixMs=140, window=dict(ordinal=50, draining=True))
        state = dict(source="observe", open=True, available=True, atUnixMs=110, revision="3", ownerEpoch="1")
        trace = dict(acks=[prior, fresh], states=[state], walkFrames=[[0, t] for t in (105, 120, 145)],
                     walkDisplays=[dict(ordinal=o) for o in (49, 49, 50)])
        row = dict(index=1, ordinal=49, poseOrdinal=49, seq="8", admittedThrough="8", foot=[0, 0, 0])
        check(trace, [row], 2)
        for bad in ([], [dict(row, index=0)], [dict(row, poseOrdinal=50)], [dict(row, foot=[.01, 0, 0])],
                    [dict(row, admittedThrough="9")]):
            with self.assertRaises(ValueError):
                check(trace, bad, 2)
        prior["admittedThrough"] = None
        check(trace, [], 2)

    def test_local_opening_caps_travel_and_measures_backward_correction(self):
        frames = [[0, t] for t in (0, 100, 200, 300)]
        feet = [[0, 0, 0]] * 4
        path = [[i * .02, 0, 0] for i in range(7)]
        prior = dict(seq="7", admittedThrough="7", feet=feet[0], window=dict(pending=6))
        early = [dict(index=1, foot=feet[0])]
        fresh = [dict(index=2, path=[path[1]], foot=path[2])]
        draws = [dict(index=i, phase=phase, foot=foot, cap_m=7 * 1.4 / 60, target_gap_m=gap, residual_m=0)
                 for i, phase, foot, gap in ((1, "projected", path[4], .08), (2, "projected", path[2], .04),
                                             (3, "joined", feet[0], .04))]

        def check(limit=4, stamp=0):
            return AUDIT["local_history"](frames, feet, early, fresh, dict(atUnixMs=0), prior,
                                          dict(feet=path[0], doneUnixMs=150), dict(observedUs=stamp, path=path),
                                          dict(limit=limit, draws=draws), (1, 0))

        _, _, report = check()
        self.assertAlmostEqual(report["stalled_peak_m"], .08)
        self.assertAlmostEqual(report["stalled_path_m"], .08)
        self.assertAlmostEqual(report["fresh_anchor_gap_m"], -.08)
        self.assertAlmostEqual(report["draw_anchor_gap_m"], -.06)
        self.assertAlmostEqual(report["fresh_advance_m"], -.04)
        with self.assertRaises(ValueError):
            check(limit=48)
        with self.assertRaises(ValueError):
            check(stamp=1)
        path[-1][0] = 1
        with self.assertRaises(ValueError):
            check()

    def test_bounded_projection_checks_every_draw_through_return(self):
        frames = [[0, t] for t in (0, 10, 20, 30, 40)]
        feet = [[x, 0, 0] for x in (0, 0, .12, .12, .13)]
        targets = [dict(index=1, foot=[.2, 0, 0])]
        rows = [dict(index=i, foot=[x, 0, 0], cap_m=2 * 1.4 / 60,
                     target_gap_m=gap, residual_m=residual, phase=phase)
                for i, x, gap, residual, phase in (
                    (1, .04, .2, .16, "projected"),
                    (2, .08, .08, .04, "returning"),
                    (3, .12, .04, 0, "joined"))]
        check = AUDIT["bounded_history"]
        path, report = check(frames, feet, targets, rows)
        self.assertEqual([p[0] for p in path], [0, .04, .08, .12, .13])
        self.assertEqual(feet[1][0], 0)
        self.assertAlmostEqual(report[-1]["jump_m"], .04)
        for bad in (rows[:-1], rows[::2]):
            with self.assertRaises(ValueError):
                check(frames, feet, targets, bad)
        for i, change in [(0, dict(foot=[.05, 0, 0])), (0, dict(cap_m=.05)),
                          (1, dict(residual_m=0)), (1, dict(phase="joined")),
                          (2, dict(foot=[.12, 1, 0]))]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                check(frames, feet, targets, rows[:i] + [dict(rows[i], **change)] + rows[i+1:])

    def test_restart_skips_idle_steps_and_submillimetre_drift(self):
        times = [0, 10, 1000, 2300]
        path = [(t, 0, None, [x, 0, 0]) for t, x in zip(times, [1, 1, 1.0001, 1.02])]
        restart = AUDIT["movement_index"]
        self.assertEqual(times[restart(times, path, 5)], 2300)
        with self.assertRaises(ValueError):
            restart(times, path, 2300)

    def test_resumption_excludes_uncertain_sends_and_rejected_poses(self):
        wire = {"actor": "1", "session": "2", "host_minus_predictor_clock_ms": [-2, 1]}
        send = {"actor": "1", "last": "4", "lane": "wt-datagram", "predictor": {"session": "2"}}
        pose = {"actor": "1", "session": "2"}
        trace = {"walkWrites": [dict(send, atUnixMs=101), dict(send, atUnixMs=109)],
                 "acks": [dict(pose, atUnixMs=104, accepted=False), dict(pose, atUnixMs=113, accepted=True)]}
        events = AUDIT["resumption"](trace, wire, [(90, 2), (120, 4)], {4: 126}, 100, 130)
        self.assertEqual(events["first_offer_ms"], [7, 10])
        self.assertEqual(events["first_accepted_pose_ms"], [11, 14])
        self.assertEqual(events["first_extension_ms"], 26)
        self.assertEqual(events["gateway_to_movement_ms"], 10)

    def test_endpoint_includes_earlier_repeats_and_clips_uncertain_offer_at_receipt(self):
        writes = [{"atUnixMs": t, "last": str(n)} for t, n in [(81, 4), (90, 5), (121, 4), (125, 4)]]
        bound = AUDIT["endpoint_offers"]
        self.assertEqual(bound(writes, 4, 100, 120, (-2, 1)),
                         {"last": 4, "offers": 2, "offer_ms": [-21, 20], "to_gateway_ms": [0, 41]})
        with self.assertRaises(ValueError):
            bound(writes, 4, 50, 78, (-2, 1))

    def test_receive_pause_uses_only_inner_edges_before_ingress(self):
        samples = [dict(before_us=t * 1000, send_us=(t + 1) * 1000, udp_rx=n)
                   for t, n in [(99, 1), (102, 1), (130, 1), (131, 2), (190, 2), (210, 2)]]
        pause = AUDIT["receive_pause"]
        self.assertEqual(pause(samples, 100, 210),
                         {"quiet_lower_ms": 58, "quiet_window_ms": [32, 90], "udp_rx_delta": 1, "snapshots": 4})
        self.assertEqual(pause(samples, 100, 104)["quiet_lower_ms"], 0)
        with self.assertRaises(ValueError):
            pause(samples, 100, 102)

    def test_visit_chronology_rejects_reuse_overlap_and_reverse_order(self):
        check = AUDIT["check_chronology"]
        check([(1, 2), (3, 5)])
        for windows in [[(3, 2)], [(1, 2), (1, 2)], [(1, 5), (4, 7)], [(3, 5), (1, 2)]]:
            with self.assertRaises(ValueError):
                check(windows)

    def test_no_extrapolation_past_a_capture(self):
        for lo, hi in [(-1, 0), (1, 3), (2, 1)]:
            with self.assertRaises(ValueError):
                latest([0, 1, 2], lo, hi)


if __name__ == "__main__":
    unittest.main()
