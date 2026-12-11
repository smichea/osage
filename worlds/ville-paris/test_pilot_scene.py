# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

import hashlib
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import pilot_crop
import pilot_scene


FRAME = dict(horizontal="WGS84-local-tangent", axes=["east", "up", "south"], units="m",
             longitude_deg=2.28755943222, latitude_deg=48.8557191467)
TOOL = Path(pilot_scene.__file__)


class HorizontalFrameTests(unittest.TestCase):
    def test_projected_true_north_and_grid_north_are_distinct(self):
        f = pilot_scene.VisitFrame(FRAME)
        en = pilot_crop.projected(f.lon, f.lat)
        self.assertLess(math.dist(f.en_to_scene(*en), (0, 0)), 1e-6)
        east = f.en_to_scene(en[0] + 100, en[1])
        north = f.en_to_scene(en[0], en[1] + 100)
        self.assertGreater(east[0], 99)
        self.assertLess(east[1], -0.8)
        self.assertLess(north[0], -0.8)
        self.assertLess(north[1], -99)
        true_north = f.scene_to_en(0, -100)
        bearing = math.degrees(math.atan2(true_north[0] - en[0], true_north[1] - en[1]))
        self.assertAlmostEqual(bearing, -pilot_crop.N * (f.lon - 3), places=7)
        for p in pilot_crop.perimeter(pilot_crop.verified_crop()):
            self.assertLess(math.dist(f.scene_to_en(*f.en_to_scene(*p)), p), 1e-5)

    def test_verified_cli_converts_both_directions_without_a_vertical_field_or_a_visual(self):
        with tempfile.TemporaryDirectory() as tmp:
            def manifest(frame):
                raw = json.dumps({"frame": frame}).encode()
                p = Path(tmp, hashlib.sha256(raw).hexdigest() + ".json")
                p.write_bytes(raw)
                return p

            def cli(path, *options):
                return subprocess.run([sys.executable, TOOL, path, *map(str, options)],
                                      text=True, capture_output=True, check=False)

            p = manifest(FRAME)
            corner = pilot_crop.verified_crop()[:2]
            out = cli(p, "--to-scene", *corner)
            self.assertEqual(out.returncode, 0, out.stderr)
            x, z = json.loads(out.stdout)["scene_xz_m"]
            self.assertLess(x, 0)
            self.assertGreater(z, 0)
            inverse = cli(p, "--to-lambert", x, z)
            self.assertEqual(inverse.returncode, 0, inverse.stderr)
            self.assertLess(math.dist(json.loads(inverse.stdout)["lambert_en_m"], corner), 1e-5)
            self.assertIn("outside the frozen pilot", cli(p, "--to-scene", corner[0] - 1, corner[1]).stderr)
            self.assertIn("finite", cli(p, "--to-lambert", "nan", 0).stderr)
            self.assertIn("outside the geographic", cli(p, "--to-lambert", 0, 2e7).stderr)
            bad = manifest(dict(FRAME, axes=["east", "up", "north"]))
            self.assertNotEqual(cli(bad, "--to-scene", *corner).returncode, 0)
            self.assertIn("manifest origin outside", cli(manifest(dict(FRAME, latitude_deg=47)), "--to-scene", *corner).stderr)
            p.write_bytes(p.read_bytes() + b" ")
            self.assertIn("SHA-256", cli(p, "--to-scene", *corner).stderr)


if __name__ == "__main__":
    unittest.main()
