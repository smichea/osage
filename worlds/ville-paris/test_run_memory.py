# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Negative controls for the continuous playback receipt."""
from copy import deepcopy
from pathlib import Path
import runpy
import unittest

audit = runpy.run_path(str(Path(__file__).with_name("check-run-memory.py")))["audit"]


class RunMemory(unittest.TestCase):
    def setUp(self):
        run = dict(route="grid-run", direction="forward", ticks=720,
                   pages=[["a"*64, 1024], ["b"*64, 350]], districts=[[0, 16], [620, 15]])
        self.walk = dict(format="osage.paris.walk-pages/1", width=600, step_s=1/60,
                         runs=[None, run])
        blocks = [dict(block="a"*64, first=0, last=598, frames=300, bytes=30000,
                       trace=24*(603+124), geometries=3, textures=1),
                  dict(block="b"*64, first=600, last=720, frames=61, bytes=20000,
                       trace=24*124, geometries=2, textures=0)]
        samples = []
        for i in range(13):
            processes = [dict(role="browser", pid=42, rss=200, pss=150, anon=100),
                         dict(role="renderer", pid=50+(i>2), rss=100+i, pss=90, anon=55)]
            samples.append(dict(at=i*1000+2, cost=30, tick=i*60, processes=processes,
                                rss=300+i, pss=240, anon=155))
        self.result = dict(run=1, width=600, elapsed=12040, blocks=blocks, maxGap=2,
                           regressions=0, districts=[[0, 16], [620, 15]], samples=samples, misses=[])

    def test_recomputed_peaks(self):
        report = audit(self.result, self.walk)
        self.assertEqual(report["peak_kib"], dict(rss=312, pss=240, anon=155))
        self.assertEqual(report["membership_changes"], 1)
        self.assertEqual(report["staged"], 1)
        self.assertEqual(report["peak_bytes"], 30000)

    def test_coverage_with_explicit_miss(self):
        self.result["samples"].pop(3)
        self.result["misses"] = [dict(second=3, tick=180, reason="ESRCH")]
        self.assertEqual(audit(self.result, self.walk)["max_sample_gap_ms"], 2000)
        self.result["misses"] = []
        with self.assertRaisesRegex(ValueError, "sampling time"):
            audit(self.result, self.walk)

    def test_reject_incomplete_and_inconsistent_receipts(self):
        for path, replacement in [
            (("blocks", 0, "block"), "b"*64),
            (("blocks", 0, "first"), 1),
            (("blocks", 1, "last"), 719),
            (("blocks", 1, "trace"), 0),
            (("blocks", 0, "frames"), 2),
            (("blocks", 0, "bytes"), -1),
            (("districts", 1, 0), 619),
            (("districts", 1, 1), 16),
            (("regressions",), 1),
            (("maxGap",), 700),
            (("samples", 4, "processes", 0, "pid"), 43),
            (("samples", 2, "cost"), 1500),
            (("elapsed",), 900),
            (("samples", 0, "pss"), 10),
            (("samples", 0, "processes", 1, "pid"), 42),
            (("samples", 0, "processes", 1, "role"), "utility"),
            (("samples", 5, "tick"), 0),
            (("samples", 12, "tick"), 719),
        ]:
            with self.subTest(path=path):
                data = deepcopy(self.result)
                target = data
                for field in path[:-1]:
                    target = target[field]
                target[path[-1]] = replacement
                with self.assertRaises(ValueError):
                    audit(data, self.walk)

    def test_reject_whole_block_missing_from_samples(self):
        self.result["misses"] = [dict(second=i, tick=i*60, reason="ENOENT") for i in range(10,13)]
        del self.result["samples"][10:]
        with self.assertRaisesRegex(ValueError, "missing process coverage"):
            audit(self.result, self.walk)
