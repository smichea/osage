# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Exercise independent reserved roof patches with different surrounding levels."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from urllib.parse import urlencode
from unittest.mock import patch

import numpy as np
from shapely import LineString, Point, box

import build_roof_levels as roof
from check_levels import check_training
from height_controls import map_point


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

    def test_training_heights_match_the_cached_response_at_each_position(self):
        cells = [dict(x=x, z=0, mns_m=60+x, mnt_m=36) for x in range(10)]
        coords = [map_point(cell['x'], cell['z']) for cell in cells]
        lon, lat = zip(*coords)
        query = urlencode(dict(lon='|'.join(map(str, lon)), lat='|'.join(map(str, lat))))
        response = [dict(lon=x, lat=y, measures=[
            dict(title='IGN - MNS - France Métropolitaine', z=cell['mns_m']),
            dict(title='IGN - MNT - France Métropolitaine', z=cell['mnt_m'])])
            for (x, y), cell in zip(coords, cells)]
        raw = json.dumps(dict(elevations=response)).encode()
        batch = dict(file='batch.json', url='https://example.invalid/?'+query,
                     sha256=hashlib.sha256(raw).hexdigest())
        fit = dict(cells=cells, source_urls=[batch])
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory)
            (out/'mns-samples').mkdir()
            (out/'mns-samples'/batch['file']).write_bytes(raw)
            self.assertEqual(check_training(out, fit)['verified_fitting_response_rows'], len(cells))
            for key in ('mns_m', 'mnt_m'):
                with self.subTest(field=key):
                    cells[1][key] += 1
                    with self.assertRaisesRegex(ValueError, 'Training height differs'):
                        check_training(out, fit)
                    cells[1][key] -= 1


if __name__ == "__main__":
    unittest.main()
