#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Boundary controls for auditing a pair of Chromium FIFO-hint visits."""

from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import unittest

AUDIT = runpy.run_path(str(Path(__file__).with_name("summarize-door-admission.py")))


class AdmissionMatrix(unittest.TestCase):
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

    def test_changed_receipt_is_rejected_on_replay(self):
        with TemporaryDirectory() as tmp:
            p = Path(tmp) / "receipt.json"
            p.write_text('{\n  "shifted": 1\n}\n')
            with self.assertRaisesRegex(ValueError, "raw replay"):
                AUDIT["replay"](p, lambda: {"shifted": 2})


if __name__ == "__main__":
    unittest.main()
