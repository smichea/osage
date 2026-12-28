# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Pairing is stricter than matching race hashes and independent of timing."""

import json
from pathlib import Path
import runpy
import tempfile
import unittest

bench = runpy.run_path(str(Path(__file__).with_name("attest-bench.py")))


class PairedFrames(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.paths = [Path(tmp.name)/side/"report.json" for side in ("a", "b")]
        self.report = dict(bench="kart-lap/3", tier="T2", camera="race", track="paddock", sky="noon",
                           without=[], resolution=[320, 180], rendered=[272, 153], assets=True,
                           frames=dict(total=160, timed=34), grid_steps=3, race="83767d38d5178525",
                           camera_path="0123456789abcdef",
                           screenshots=[f"shot-{i:05}.png" for i in (20, 60, 100, 140)])
        for i, path in enumerate(self.paths):
            path.parent.mkdir()
            path.write_text(json.dumps(dict(self.report, loading_frames=3+i, frame_ms=dict(mean=900+i))))
            for shot in self.report["screenshots"]:
                (path.parent/shot).write_bytes(b"\x89PNG\r\n\x1a\n" + shot.encode())

    def compare(self):
        return bench["compare_frames"](*self.paths)

    def test_timing_is_separate(self):
        self.assertEqual(self.compare(), [])
        self.assertFalse(bench["attest"](self.report, "T2", True)[0])

    def test_motion_and_configuration(self):
        for key, value in (("camera_path", "f"*16), ("race", "0"*16), ("grid_steps", 4),
                           ("frames", {"total": 161}), ("sky", "evening"), ("screenshots", ["../outside"])):
            with self.subTest(key=key):
                self.paths[1].write_text(json.dumps({**self.report, key: value}))
                self.assertTrue(self.compare())
        for path in self.paths:
            path.write_text(json.dumps({k: v for k, v in self.report.items() if k != "camera_path"}))
        self.assertIn("missing or different camera_path", self.compare())

    def test_capture_changes(self):
        name = self.report["screenshots"][2]
        shot = self.paths[1].parent/name
        shot.write_bytes(shot.read_bytes()[:-1]+b"x")
        self.assertIn(name, self.compare()[0])
        shot.unlink()
        self.assertIn(name, self.compare()[0])
        shot.symlink_to(self.paths[0].parent/name)
        self.assertIn(name, self.compare()[0])
