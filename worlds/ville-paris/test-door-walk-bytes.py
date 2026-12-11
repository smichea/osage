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


class Cadence(unittest.TestCase):
    def test_full_prefix_saturation_deadline_and_ack(self):
        first = [(0, 0, 47, 1), (1, 0, 48, 1), (15, 0, 48, 0), (52, 0, 48, 1)]
        result = audit(first + [(54, 1, 47, 1), (55, 1, 48, 1)], "paced-full-prefix")
        self.assertEqual(result["two_batch_calls"], 0)
        self.assertEqual(result["full_prefix_cadence"]["identical_suppressed"], 1)
        for wrong in [(60, 0, 48, 1), (110, 0, 48, 0), (53, 1, 48, 0),
                      (53, 1, 47, 0), (53, 1, 48, 2)]:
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
