#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Policy oracle controls on independent call and native-offer records."""

import runpy
import unittest
from pathlib import Path

check_calls = runpy.run_path(str(Path(__file__).with_name("check-door-walk-bytes.py")))[
    "check_calls"
]


def audit(samples, mode="paced-suffix"):
    rows, calls = [], []
    for index, (at, applied, pending, packets) in enumerate(samples, 1):
        call = {
            "actor": "1024",
            "session": "3",
            "realm": "worker",
            "generation": 1,
            "cycle": index,
            "pending": pending,
            "applied": str(applied),
            "atUnixMs": at - 0.05,
            "doneUnixMs": at + 0.1,
        }
        calls.append(call)
        for slot in range(packets):
            count = min(pending - 24 * slot, 24)
            first = applied + 1 + 24 * slot
            rows.append(
                {
                    "id": len(rows) + 1,
                    "first": str(first),
                    "last": str(first + count - 1),
                    "count": count,
                    "atUnixMs": at + slot * 0.05,
                    "doneUnixMs": at + slot * 0.05,
                    "predictor": {**call, "packetIndex": slot + 1},
                }
            )
    return check_calls(rows, calls, mode, "1024", "3")


class AdmissionHint(unittest.TestCase):
    def test_native_packet_uses_only_the_received_tail_then_returns_to_prefix(self):
        calls, writes = [], []
        for i, first in enumerate((4, 7, 4, 7), 1):
            call = dict(actor="5", session="2", realm="page", generation=1, cycle=i,
                        admittedThrough="6", applied="3", pending=47 if i == 1 else 48,
                        atUnixMs=i, doneUnixMs=i+0.5)
            calls.append(call)
            writes.append(dict(first=str(first), count=24, atUnixMs=i, doneUnixMs=i+0.1,
                               predictor=dict(call, packetIndex=1)))
        def measure():
            return check_calls(writes, calls, "admitted-prefix", "5", "2")["admission_hints"]
        self.assertEqual(measure()["shifted"], 2)
        writes[2]["first"] = "7"
        with self.assertRaisesRegex(ValueError, "alternation"):
            measure()
        writes[2]["first"] = "4"
        writes[3]["first"] = "8"
        with self.assertRaisesRegex(ValueError, "interval"):
            measure()


class FixedSchedule(unittest.TestCase):
    measure = staticmethod(
        runpy.run_path(str(Path(__file__).with_name("door_full_prefix_cost.py")))[
            "measure"
        ]
    )

    def test_exact_prefix_size_and_uncertain_clock_edge(self):
        def call(cycle, at, pending=48):
            return {
                "cycle": cycle,
                "generation": 1,
                "atUnixMs": at,
                "doneUnixMs": at + 0.1,
                "pending": pending,
                "applied": "12",
            }

        calls = [
            call(1, 10),
            call(2, 100),
            call(3, 160),
            call(4, 175),
            call(5, 2060, 0),
        ]

        def offered(c):
            return {
                "predictor": c,
                "first": "13",
                "last": "36",
                "count": 24,
                "wireBytes": 308,
                "lane": "websocket",
            }

        rows = [offered(calls[0]), offered(calls[2])]
        window = {
            "start_unix_ms": 100,
            "end_unix_ms": 2100,
            "clock_aligned_bytes_lower": 308,
            "clock_aligned_bytes_upper": 308,
        }
        calls[-1] = call(5, 2120, 0)
        control = {"identical_suppressed": 2, "identical_retried": 1}
        report = self.measure(calls, rows, window, [-0.5, 0.5], control)
        self.assertEqual(report["suppressed_calls_in_cut"], [1, 2])
        self.assertEqual(
            report["extra_default_api_bytes_at_same_calls_in_cut"], [308, 616]
        )
        self.assertEqual(report["modeled_default_api_bytes_in_cut"], [616, 924])
        for bad in (
            [rows[1]],
            [rows[0], {**rows[1], "wireBytes": 307}],
            [rows[0], {**rows[1], "lane": "wt-stream"}],
            rows + [rows[1]],
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.measure(calls, bad, window, [-0.5, 0.5], control)

    def test_first_saturation_without_repeat(self):
        samples = [(0, 10, 45, 1), (10, 10, 48, 1), (70, 14, 20, 1)]
        c = audit(samples, "paced-full-prefix")["full_prefix_cadence"]
        self.assertEqual(c["changed_offered"], 1)
        self.assertNotIn("identical_retried", c)
        self.assertNotIn("identical_suppressed", c)


class Cadence(unittest.TestCase):
    def test_full_prefix_saturation_deadline_and_ack(self):
        first = [(0, 0, 47, 1), (1, 0, 48, 1), (15, 0, 48, 0), (52, 0, 48, 1)]
        result = audit(first + [(54, 1, 47, 1), (55, 1, 48, 1)], "paced-full-prefix")
        self.assertEqual(result["two_batch_calls"], 0)
        self.assertEqual(result["full_prefix_cadence"]["identical_suppressed"], 1)
        for wrong in [
            (60, 0, 48, 1),
            (110, 0, 48, 0),
            (53, 1, 48, 0),
            (53, 1, 47, 0),
            (53, 1, 48, 2),
        ]:
            with self.subTest(wrong=wrong), self.assertRaises(ValueError):
                audit(first + [wrong], "paced-full-prefix")

    def test_changed_deadline_gap_and_idle(self):
        d = audit(
            [
                (0, 0, 1, 1),
                (10, 0, 25, 2),
                (20, 0, 25, 1),
                (25, 0, 26, 2),
                (100, 0, 26, 1),
                (125, 0, 26, 2),
                (203, 1, 25, 2),
                (450, 1, 25, 2),
                (550, 26, 0, 0),
            ]
        )
        self.assertEqual(d["armed_send_calls"], 9)
        c = d["suffix_cadence"]
        self.assertEqual(
            (c["changed_offered"], c["identical_suppressed"], c["identical_retried"]),
            (3, 2, 2),
        )
        self.assertEqual(c["deadline_overlaps_measurement_bounds"], 1)

    def test_wrong_packets_rejected(self):
        for bad, reason in [
            ((15, 0, 48, 0), "missing prefix"),
            ((20, 0, 47, 1), "changed suffix"),
            ((20, 1, 47, 1), "changed suffix"),
            ((20, 0, 48, 2), "retried early"),
            ((111, 0, 48, 1), "due identical suffix omitted"),
            ((115, 0, 49, 2), "pending window"),
        ]:
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, reason):
                audit([(10, 0, 48, 2), bad])


if __name__ == "__main__":
    unittest.main()
