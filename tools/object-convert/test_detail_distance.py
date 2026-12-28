# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

"""Measure native detail switches and analytic silhouette error on a round sign."""

import json
import math
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

from glb import Glb

CITY = os.environ.get("OSAGE_CITY_BIN")
NAMES = ("high", "medium", "low", "veryLow")
COUNTS = (96, 24, 12, 6)
RADIUS = 4
ENTER = (0, 3, 2, 1.5)
HOLD = (0, 4, 2.5, 2.25)


def sagitta(sides):
    # Every coarse edge midpoint faces a vertex of the primary polygon.
    return RADIUS * (1 - math.cos(math.pi / sides))


def sign(path):
    asset = Glb("sign")
    alternatives = []
    for name, n in zip(NAMES, COUNTS, strict=True):
        points = [(0, 0, 0)]
        indices = []
        for i in range(n):
            angle = i * math.tau / n
            points.append((RADIUS * math.cos(angle), RADIUS * math.sin(angle), 0))
            indices.extend([0, i + 1, (i + 1) % n + 1])
        mesh = asset.mesh(name, [asset.primitive(points, indices)])
        if name == "high":
            asset.node["mesh"] = mesh
        else:
            # Round the bound outwards for the packed float32 positions.
            alternatives.append(dict(level=name, mesh=mesh, maxDeviationM=sagitta(n) + 1e-6))
    asset.node_meta["visualLods"] = alternatives
    path.write_bytes(asset.encode())


def observe(exe, path, distances, height=720, fov=60):
    cmd = [exe, "--scene", str(path), "--inspect-object"]
    for d in distances:
        cmd.extend(["--detail-view", f"0,0,{d}", "0,0,0", str(fov), str(height)])
    return json.loads(subprocess.check_output(cmd))["detailViews"]


def reference(distances, height, fov, enter, hold):
    # Independent projection for the centred front-facing sign. No depth
    # extent. The bounding box corner is sqrt(2) times the radius off axis.
    f = height / (2 * math.tan(math.radians(fov / 2)))
    current, levels = 0, []
    for d in distances:
        scale = f / d * math.sqrt(1 + 2 * (RADIUS / d) ** 2)
        errors = [0] + [scale * (sagitta(n) + 1e-6) for n in COUNTS[1:]]
        if errors[current] > hold[current]:
            current = max(i for i, err in enumerate(errors) if err <= hold[i])
        else:
            current = max(current, max(i for i, err in enumerate(errors) if err <= enter[i]))
        levels.append(current)
    return levels


def measures(distances, levels, height, fov):
    f = height / (2 * math.tan(math.radians(fov / 2)))
    changes, previous, worst = [], 0, 0
    for d, level in zip(distances, levels, strict=True):
        if level != previous:
            changes.append(d)
            previous = level
        if level:
            worst = max(worst, f / d * sagitta(COUNTS[level]))
    return dict(transitions=changes, triangles=sum(COUNTS[i] for i in levels), worst_px=worst)


@unittest.skipUnless(CITY, "set OSAGE_CITY_BIN to run the native reader")
class SignDetailTest(unittest.TestCase):
    def test_round_trip(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "sign.glb"
            sign(path)
            for height, fov in [(720, 60), (1440, 60), (720, 35)]:
                with self.subTest(height=height, fov=fov):
                    out = list(range(5, 801))
                    distances = out + out[-2::-1]
                    samples = observe(CITY, path, distances, height, fov)
                    levels = [NAMES.index(s["nodes"][0]["level"]) for s in samples]
                    self.assertEqual(levels, reference(distances, height, fov, ENTER, HOLD))
                    for d, i, sample in zip(distances, levels, samples, strict=True):
                        self.assertEqual(sample["triangles"], COUNTS[i])
                        error = sample["nodes"][0]["errorBoundPx"]
                        self.assertLessEqual(error, HOLD[i])
                        if i:
                            self.assertLessEqual(measures([d], [i], height, fov)["worst_px"], error)
                    current = measures(distances, levels, height, fov)
                    old = reference(distances, height, fov, [1] * 4, [2] * 4)
                    precise = measures(distances, old, height, fov)
                    self.assertEqual(len(current["transitions"]), 6)
                    self.assertLess(current["triangles"], precise["triangles"])
                    for a, b in zip(current["transitions"], precise["transitions"], strict=True):
                        self.assertLess(a, b)
                    # Shake the camera around each outward threshold after
                    # crossing it. No oscillation back to a finer mesh.
                    jitter = [5]
                    expected = [0]
                    for i, d in enumerate(current["transitions"][:3], 1):
                        jitter.extend([d, d * 0.98, d * 1.02] * 6)
                        expected.extend([i] * 18)
                    samples = observe(CITY, path, jitter, height, fov)
                    self.assertEqual([NAMES.index(s["nodes"][0]["level"]) for s in samples], expected)


if __name__ == "__main__":
    unittest.main()
