# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Exercise independent reserved roof patches with different surrounding levels."""
import unittest
from unittest.mock import patch

import numpy as np
from shapely import LineString, Point, box

import build_roof_levels as roof


class RoofWindowCoverage(unittest.TestCase):
    def test_each_subcell_uses_its_own_window_in_either_order(self):
        footprint = box(-10, -6, 30, 6)
        windows = [(0, 0), (20, 0)]
        # A low terrace at the far edge and two uniform, differently elevated roofs.
        points = np.array([(x, z) for x in range(-10, 31, 2) for z in range(-6, 7, 2)
                           if all(max(abs(x-u), abs(z-v)) > roof.RADIUS for u, v in windows)])
        labels = np.array([0 if x < -7 else 1 if x < 10 else 2 for x, _ in points])
        for order in (windows, list(reversed(windows))):
            with self.subTest(order=order), patch.object(roof, "RESERVED", order):
                faces = roof.regions(footprint, points, labels, 0, np.array([10., 20., 30.]))
                for x, expected in [(0, 1), (20, 2)]:
                    for dx in (-.75, 0., .75):
                        for dz in (-.75, 0., .75):
                            sample = Point(x+dx, dz)
                            self.assertEqual([k for face, k in faces if face.contains(sample)], [expected])

    def test_four_balanced_walls_share_one_vertical_edge(self):
        heights = [1., 2.]
        footprint = box(0, 0, 2, 2)
        vertices = list(footprint.exterior.coords)
        sides = [(LineString([a, b]), 2) for a, b in zip(vertices, vertices[1:])]
        for name, levels, expected in [('alternating', [0, 1, 1, 0], 1),
                                       ('continuous', [0, 0, 1, 1], 0)]:
            with self.subTest(name=name):
                squares = [(box(x, z, x+1, z+1), levels[2*x+z])
                           for x in range(2) for z in range(2)]
                _, _, areas, four_way = roof.build_envelope(squares, heights, 0., sides, 0, 1)
                self.assertEqual(sum(areas.values()), 4.)
                self.assertEqual(four_way, expected)


if __name__ == "__main__":
    unittest.main()
