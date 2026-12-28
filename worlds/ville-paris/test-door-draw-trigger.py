#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Controls for the event-driven walking draw experiment."""
from pathlib import Path
import runpy
import unittest

AUDIT = runpy.run_path(str(Path(__file__).with_name("check-door-draw-trigger.py")))


def fixture(mode):
    identity = dict(actor="1", session="2", generation=3, realm="page", ownerEpoch="4", revision="3", open=True)
    state = dict(identity, source="observe", atUnixMs=12)
    pose = dict(identity, accepted=True, seq="8", admittedThrough="10", doneUnixMs=14,
                window=dict(ordinal=4, draining=True))
    events = [dict(reason="opening", at=12, index=1, opportunity=15),
              dict(reason="pose", at=14, index=1, opportunity=15, ordinal=4)]
    return dict(states=[state], acks=[pose], drawTrigger=dict(events=events, mode=mode),
                walkFrames=[[t, t+1, t+2, t+3, t+4] for t in (5, 16, 25, 35)],
                walkDisplays=[dict(ordinal=i, foot=[x, 0, 0]) for i, x in zip((3, 5, 5, 6), (0, .2, .3, .3))],
                skippedDraws=[30] if mode == "promote" else [15, 22, 30])


class TriggerTests(unittest.TestCase):
    def test_coalesced_reasons_do_not_double_count_extra_frame(self):
        for mode in ("promote", "observe"):
            trace = fixture(mode)
            self.assertEqual(AUDIT["verify"](trace), {1: 15} if mode == "promote" else {})
            trace["skippedDraws"].append(42)
            AUDIT["verify"](trace)
            trace["skippedDraws"].append(43)
            with self.assertRaises(ValueError):
                AUDIT["verify"](trace)

    def test_trigger_after_skip_waits_for_regular_frame(self):
        trace = fixture("observe")
        trace["skippedDraws"][0] = 11
        for e in trace["drawTrigger"]["events"]:
            del e["opportunity"]
        self.assertEqual(AUDIT["verify"](trace), {})
        trace["skippedDraws"][0] = 13
        with self.assertRaises(ValueError):
            AUDIT["verify"](trace)

    def test_mixed_identity_invalid_prefix_or_unmatched_callback_fails(self):
        for changes in (dict(generation=7), dict(accepted=False), dict(admittedThrough="8")):
            trace = fixture("promote")
            trace["acks"][0].update(changes)
            with self.assertRaises(ValueError):
                AUDIT["verify"](trace)
        for changes in (dict(at=13), dict(opportunity=16), dict(ordinal=1), dict(index=2)):
            trace = fixture("promote")
            trace["drawTrigger"]["events"][1].update(changes)
            with self.assertRaises(ValueError):
                AUDIT["verify"](trace)

    def test_held_control_keeps_next_slot_and_rejects_lateral_response(self):
        trace = fixture("promote")
        timing = dict(offset_us=0, spread_us=0, presented=[dict(display_us=i*20000) for i in range(4)])
        feet = [[0, 0, 0], [.05, 0, .3], [.2, 0, .3], [.25, 0, .3]]
        held = AUDIT["hold_previous"](feet, [1])
        self.assertEqual(held, [feet[0], feet[0], feet[2], feet[3]])
        original = AUDIT["response"](trace, timing, feet, [1, 0])
        control = AUDIT["response"](trace, timing, held, [1, 0])
        self.assertEqual(original["one_mm"]["after_pose_ms"], [6, 6])
        self.assertEqual(control["one_mm"]["after_pose_ms"], [26, 26])
        self.assertEqual(original["ten_cm"], control["ten_cm"])
        with self.assertRaises(ValueError):
            AUDIT["hold_previous"](feet, [1, 2])

    def test_archived_callback_budget_does_not_invent_a_presentation(self):
        trace = fixture("observe")
        del trace["drawTrigger"]
        trace["skippedDraws"][0] = 13
        result = AUDIT["available_slots"](trace, 10, (-1, 1), [5, 6])
        self.assertTrue(result["opening"]["free"])
        self.assertEqual(result["opening"]["remaining_ms"], [1, 4])
        self.assertFalse(result["pose"]["free"])
        self.assertEqual(result["pose"]["remaining_ms"], [-2, 1])
        trace["skippedDraws"][0] = 14
        with self.assertRaises(ValueError):
            AUDIT["available_slots"](trace, 10, (-1, 1), [5, 6])

    def test_first_prefix_respects_total_travel_and_reports_unreachable_anchor(self):
        trace = fixture("promote")
        row = dict(index=1, path=[[0, 0, 0], [.02, 0, 0], [.04, 0, 0], [.045, 0, .03]])
        result = AUDIT["first_prefix"](trace, row, (1, 0))
        self.assertAlmostEqual(result["cap_m"], 2 * 1.4 / 60)
        self.assertEqual(result["max_progress_m"], .04)
        self.assertEqual(result["prefix_steps"], 2)
        row["path"] = [[.1, 0, 0]]
        self.assertIsNone(AUDIT["first_prefix"](trace, row, (1, 0))["prefix_steps"])

    def test_task_union_and_actual_display_are_separate(self):
        trace = fixture("promote")
        trace["timeline"] = dict(events=[dict(name="RunTask", pid=1, tid=t, ts=a*1000, dur=b*1000, ph="X")
                                          for t, a, b in [(1, 10, 4), (1, 11, 2), (1, 16, 5), (2, 0, 50)]])
        timing = dict(main="1:1", offset_us=0, spread_us=100, presented=[
            dict(display_us=t*1000) for t in (17, 26, 34, 50)])
        metrics = AUDIT["score"](trace, timing, 20, (-1, 2))
        self.assertEqual(metrics["extra_indices"], [1])
        self.assertEqual(metrics["opening"]["main_task_ms"], 3)
        self.assertEqual(metrics["pose"]["main_task_ms"], 1)
        self.assertEqual(metrics["pose"]["from_restart_ms"], [4.9, 8.1])
        self.assertEqual(metrics["pose"]["to_display_ms"], [11.9, 12.1])
        self.assertEqual(metrics["pose"]["next_display_ms"], 8)
        self.assertEqual(metrics["pose"]["jump_m"], .2)


if __name__ == "__main__":
    unittest.main()
