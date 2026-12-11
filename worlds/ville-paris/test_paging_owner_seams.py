# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""A compact legacy mesh can have collision faces on either side of its visual cell."""

from pathlib import Path
import runpy
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
COOK = runpy.run_path(str(HERE / "cook-pages.py"))
AUDIT = runpy.run_path(str(HERE / "check-page-owner-seams.py"))["audit"]


class OwnerSeams(unittest.TestCase):
    def test_compact_colliders_at_positive_and_negative_boundaries(self):
        positions = [(x, 0, z) for z in range(5) for x in range(13)]
        indices = []
        for z in range(4):
            for x in range(12):
                i = 13 * z + x
                indices.extend([i, i + 13, i + 1, i + 1, i + 13, i + 14])
        part = COOK["Part"](0, positions, [(0, 1, 0)] * len(positions), indices, {})
        model = COOK["Glb"]([{"name": "floor"}])
        for x in [-70.25, 57.75]:
            model.node(
                0, [part], {"translation": [x, 0, 0], "name": "support/" + str(x)}
            )
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            source = folder / "source.glb"
            source.write_bytes(model.bytes())
            COOK["cook"](source, folder / "pages", 128)
            report = AUDIT(source, folder / "pages")
            self.assertEqual(len(report["checked_owners"]), 2)
            for row in report["checked_owners"]:
                self.assertEqual(row["source"]["triangles"], 96)
                self.assertGreater(row["published"]["triangles"], 96)
                self.assertEqual(len(row["physical_tiles"]), 2)
                self.assertGreater(row["matched_boundary_vertices"], 2)
