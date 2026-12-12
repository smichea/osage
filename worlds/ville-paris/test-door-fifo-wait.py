#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Negative and boundary controls for the historical walker FIFO audit."""

import runpy
import unittest
from pathlib import Path

AUDIT = runpy.run_path(str(Path(__file__).with_name("check-door-fifo-wait.py")))


def step(at, tick, head, last, pending):
    return at, {
        "stage": "applied",
        "tick": tick,
        "first": head + 1,
        "last": last,
        "pending": pending,
    }


def queue(at, head, last, pending):
    return at, {
        "stage": "queued",
        "tick": 2,
        "applied": head,
        "last": last,
        "pending": pending,
    }


def visits():
    return [
        step(10, 1, 0, 0, 0),
        step(11, 1, 0, 0, 0),
        queue(20, 0, 1, 1),
        queue(21, 0, 2, 2),
        queue(22, 0, 1, 2),
        step(23, 2, 0, 1, 1),
        step(24, 2, 1, 2, 0),
    ]


class FIFO(unittest.TestCase):
    def test_retried_head_can_be_applied_while_the_rest_of_its_prefix_is_in_flight(self):
        def call(cycle, when, pending=48, generation=1):
            return dict(cycle=cycle, generation=generation, pending=pending, applied="0",
                        atUnixMs=when, doneUnixMs=when + 1)

        calls = [call(1, 1), call(2, 10), call(3, 18, 20), call(4, 20), call(5, 25, generation=2)]
        known = {1: 2, 2: 15, 3: 11, 4: 5}
        writes = [{"atUnixMs": 1, "first": 1, "last": 24}, {"atUnixMs": 20, "first": 1, "last": 24}]
        args = (calls, writes, known, {1: 2, 2: 15, 3: 14, 4: 5}, {1: 3, 4: 6}, {1: 4}, [-1, 1], 40,
                {"start_unix_ms": 0, "end_unix_ms": 30}, [30, 31], [38, 39])
        row, = AUDIT["full_prefix_heads"](*args)
        self.assertEqual((row["cycle"], row["write"], row["location"]), (2, False, "already_applied"))
        self.assertEqual(row["prefix_members"], {
            "already_applied": 1, "already_admitted": 1, "not_yet_at_gateway": 21, "clock_or_packet_ambiguity": 1})
        self.assertEqual(row["first_definitely_missing"], {
            "sequence": 2, "gateway_minus_call_ms": [3, 6], "arrived_from_a_prior_write": True})
        writes[1]["atUnixMs"] = 15
        ambiguous, = AUDIT["full_prefix_heads"](*args)
        self.assertFalse(ambiguous["first_definitely_missing"]["arrived_from_a_prior_write"])
        self.assertEqual(AUDIT["ingress_at_call"](9, 9, 12, 40, {}, {}, {}, {}),
                         ("not_yet_at_gateway", [28, None]))
        self.assertEqual(AUDIT["ingress_at_call"](9, 9, 12, 40, {}, {}, {9: 45}, {}),
                         ("not_yet_at_gateway", [28, 36]))

    def test_queues_each_number_once_and_consumes_at_most_two(self):
        fifo, applied, idle, _, _ = AUDIT["reconstruct"](visits())
        self.assertEqual(fifo, {1: 20, 2: 21})
        self.assertEqual(applied, {1: 23, 2: 24})
        self.assertEqual(idle[1], [10, 11])
        for events in (
            visits()[:-1],
            visits()[:-1] + [step(24, 2, 1, 1, 1)],
            visits()[:2] + [queue(20, 0, 1, 2)],
            visits() + [step(19, 3, 2, 2, 0)],
        ):
            with self.subTest(events=events), self.assertRaises(ValueError):
                AUDIT["reconstruct"](events)

    def test_only_a_delivered_pose_can_move_the_offer(self):
        binding = {"actor": "5", "session": "2", "realm": "page", "generation": 1}
        identity = tuple(binding.values())
        states = [(1, 0, 4), (2, 1, 4), (3, 1, 22), (4, 2, 22)]
        calls = [dict(binding, cycle=i, applied="1", pending=48, atUnixMs=i*10, doneUnixMs=i*10+1)
                 for i in range(1, 6)]
        ack = dict(binding, seq="1", accepted=True, doneUnixMs=15)
        rows = [dict(cycle=c["cycle"], head=2) for c in calls]

        def measure(acks):
            return AUDIT["received_fifo_tails"](
                rows, calls, acks, states, identity, [0, 0],
                {"start_unix_ms": 0, "end_unix_ms": 25}, [29, 30], [70, 71],
            )

        offers = measure([ack])
        self.assertEqual([(o["cycle"], o["first"], o["once"], o["alternating"]) for o in offers],
                         [(2, 5, True, True), (4, 5, False, True)])
        self.assertIsNone(rows[0]["pose_hint"])
        self.assertEqual(rows[-1]["pose_hint"]["shift"], 3)
        self.assertEqual(measure([dict(ack, doneUnixMs=20)]), [])
        self.assertEqual(measure([dict(ack, accepted=False)]), [])
        with self.assertRaisesRegex(ValueError, "identity"):
            measure([dict(ack, generation=2)])

    def test_duplicate_endpoints_bound_covers(self):
        writes = [
            {"first": "8", "last": "9", "count": 2, "atUnixMs": 1},
            {"first": "6", "last": "9", "count": 4, "atUnixMs": 2},
        ]
        ranges, possible, certain = AUDIT["packet_ranges"](
            writes, [(1.5, 9), (3, 9)], 0, 5
        )
        self.assertEqual(ranges, [(1.5, 8, 8, 9), (3, 6, 8, 9)])
        self.assertEqual(possible[6], 3)
        self.assertNotIn(6, certain)
        self.assertEqual(certain[8], 1.5)
        for invalid in ([(0.9, 9)], [(3, 11)]):
            with self.assertRaisesRegex(ValueError, "no preceding"):
                AUDIT["packet_ranges"](writes, invalid, 0, 5)

    def test_queue_and_clock_bounds_do_not_invent_an_absent_prefix(self):
        fifo, applied, idle, samples, _ = AUDIT["reconstruct"](visits())

        def measure(first, ranges=((10.5, 2, 2, 2),), start=(10, 10.2)):
            return AUDIT["timeline"](
                fifo,
                applied,
                idle,
                samples,
                ranges,
                {1: first, 2: 10.5},
                {1: 19, 2: 10.5},
                start,
                (30, 31),
                2,
            )

        actual = measure(18)
        self.assertEqual(
            actual["time_budget_ms"]["nonempty_fifo_before_target"], [4, 4]
        )
        self.assertEqual(
            actual["time_budget_ms"]["empty_fifo_before_target"], [9.8, 10]
        )
        self.assertEqual(actual["target_wait_for_predecessors_ms"], 2)
        gap = actual["gap_witnesses"][0]
        self.assertEqual(gap["gateway_missing_ms"], [18, 19])
        self.assertEqual(gap["missed_substeps_before_any_possible_cover"], 1)
        self.assertEqual(gap["proven_empty_without_cover_ms"], 7)
        self.assertEqual(
            measure(9)["gap_witnesses"][0]["proven_empty_without_cover_ms"], 0
        )
        self.assertEqual(measure(9, [(10.5, 1, 2, 2)])["gap_witnesses"], [])
        self.assertEqual(measure(9, [(10.5, 49, 49, 49)])["gap_witnesses"], [])
        post = measure(18, start=(25, 26))
        self.assertEqual(post["time_budget_ms"]["applied_target_to_public_ack"], [4, 6])
        self.assertEqual(post["time_budget_ms"]["empty_fifo_before_target"], [0, 0])


if __name__ == "__main__":
    unittest.main()
