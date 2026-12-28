#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Negative and boundary controls for the historical walker FIFO audit."""

import runpy
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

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
    def test_inbox_cutoff_preserves_order_capacity_and_timestamp_ties(self):
        prefix = AUDIT["inbox_prefix"]
        rows = [(8, 3, 3, 4), (9, 1, 1, 2), (10, 3, 4, 5), (11, 6, 6, 6)]
        # A later fill of 1–2 cannot repair the earlier rejected 3–4.
        self.assertEqual(prefix(rows, 0, 0, 0, 9.5, 9.5), [2, 2])
        self.assertEqual(prefix(rows, 0, 0, 0, 10, 10), [2, 5])
        self.assertEqual(prefix(rows, 2, 0, 2, 12, 12), [2, 6])
        self.assertEqual(prefix([(8, 47, 47, 49)], 0, 0, 46, 10, 10), [46, 46])

    def test_inbox_requires_ordered_owner_records_and_empty_poll_before_admission(self):
        rows = ["tick=3 session=1 actor=7 last=2", "tick=3 before_us=10000 after_us=10005",
                "tick=4 before_us=20000 after_us=20001"]
        slots = [(3, 1, 5, 11, 12, 0, 1, 2), (3, 2, 5, 11, 13, 1, 2, 2), (4, 1, 13, 21, 22, 2, 2, 2)]
        with TemporaryDirectory() as tmp:
            log = Path(tmp) / "region.log"

            def measure(lines):
                log.write_text("".join(f"TRACE osage_input_cutoff: {s}\n" for s in lines))
                return AUDIT["inbox_batches"](log, "7", "1", slots,
                                              [(7, 1, 1, 2), (10.002, 2, 2, 3)], 15)

            self.assertEqual(measure(rows)[0]["gateway_prefix"], [2, 3])
            for bad in (rows[1:], rows[:-1], [rows[1], rows[0], rows[2]],
                        [rows[0].replace("last=2", "last=1"), *rows[1:]],
                        [rows[0], rows[1].replace("10005", "11005"), rows[2]]):
                with self.subTest(bad=bad), self.assertRaises(ValueError):
                    measure(bad)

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

    def test_slots_bracket_the_drain_before_both_substeps(self):
        slots = []
        AUDIT["reconstruct"](visits(), slots=slots)
        self.assertEqual(slots[2:], [(2, 1, 11, 20, 23, 0, 1, 2), (2, 2, 11, 20, 24, 1, 2, 2)])
        with self.assertRaisesRegex(ValueError, "admission after start"):
            AUDIT["reconstruct"](visits()[:-1] + [queue(23, 1, 2, 1), visits()[-1]], slots=[])
        with self.assertRaisesRegex(ValueError, "unordered input ticks"):
            AUDIT["reconstruct"](visits()[:2] + [step(19, 3, 0, 0, 0)], slots=[])

    def test_refill_preserves_ambiguous_repeats_until_writes_are_exhausted(self):
        offers = [dict(cycle=1, at=10, old=[2, 3], updated=[2, 3]),
                  dict(cycle=2, at=21, old=[3, 2], updated=[3, 3])]
        def replay(gateway, distinct=False):
            return AUDIT["shifted_refill"](offers, gateway, 2, 4, 1, [14, 15], 40, -1, distinct=distinct)

        rows = replay([(18, 4), (20, 4)])
        self.assertEqual(rows[0]["first_missing"], [5, 5])
        self.assertEqual(rows[1]["first_missing"], [5, 6])
        self.assertEqual(replay([(18, 4), (20, 4)], True)[1]["first_missing"], [6, 6])
        self.assertEqual(replay([(21, 4)], True)[0]["first_missing"], [5, 6])
        with self.assertRaisesRegex(ValueError, "more receipts"):
            replay([(18, 4), (19, 4)], True)
        with self.assertRaisesRegex(ValueError, "overlaps filter"):
            replay([(15, 4)])
        with self.assertRaisesRegex(ValueError, "no refill write"):
            replay([(25, 3)])

    def test_refill_does_not_splice_alternatives_or_credit_a_suppressed_offer(self):
        offers = [dict(cycle=1, at=1, old=[2, 3], updated=[4, 2]),
                  dict(cycle=2, at=2, old=[2, 3], updated=[2, 2]),
                  dict(cycle=3, at=3, old=[2, 3]), dict(cycle=4, at=4, updated=[3, 3])]
        rows = AUDIT["shifted_refill"](offers, [(10, 4), (11, 4)], 2, 4, 1, [6, 7], 11, 0)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["matching_writes"], 3)
        self.assertEqual(rows[0]["first_missing"], [3, 4])
        offers[0]["updated"] = [1, 25]
        with self.assertRaisesRegex(ValueError, "invalid refill packet"):
            AUDIT["shifted_refill"](offers, [(10, 4)], 2, 4, 1, [6, 7], 11, 0)

    def test_refill_can_wait_for_a_later_repeated_pose(self):
        def step(n, ordinal):
            return dict(seq=n, forward=1, right=0, run=False, heading=1.5, revision=2 if n == 9 else 3,
                        window=dict(ordinal=ordinal))

        def pose(tick, ordinal, accepted):
            return dict(seq=9, accepted=accepted, doneUnixMs=tick + 20, revision=3,
                        packet=dict(tick=tick, preparedUs=tick * 1000), window=dict(ordinal=ordinal, draining=False))

        trace = dict(steps=[step(9, 1), step(10, 3)], acks=[pose(30, 2, True), pose(40, 4, False)])
        def replay(tick):
            return AUDIT["refill_feedback"](trace, 9, 50, (tick, 2, 0, 0, tick - 1, 9, 9, 9))

        self.assertEqual(replay(30)["release_delay_ms"], 0)
        self.assertEqual(replay(40)["release_delay_ms"], 10)
        self.assertEqual(replay(40)["original_steps_until_callback"], 1)
        trace["steps"][1]["heading"] = 0
        with self.assertRaisesRegex(ValueError, "held movement changed"):
            replay(40)

    def test_refill_pressure_counts_writes_separately_across_clock_edges(self):
        def call(i, at):
            return dict(cycle=i, atUnixMs=at, deferRepeats=True, offeredEnd=24, applied=0,
                        pending=48, desiredSize=0)

        calls = [call(1, 8), call(2, 14), call(3, 19)]
        calls[2]["offeredEnd"] = 23
        writes = {1: {"atUnixMs": 11}, 3: {"atUnixMs": 20}}
        measure = AUDIT["refill_pressure"]
        counts = measure(calls, writes, [10, 12], 20, [-1, 1])
        self.assertEqual(counts, {"calls": [1, 2], "writes": [0, 2],
                                  "nonpositive": [1, 2], "suppressed": [1, 1]})
        with self.assertRaisesRegex(ValueError, "unexpected refill suppression"):
            measure(calls, {}, [10, 12], 20, [-1, 1])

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
