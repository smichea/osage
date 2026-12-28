# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Geometric and grid guards on the experimental deck stitch."""
import math
import struct
import unittest

from passy_access import normal, seam_pairs, subdivision
from visit_bundle import preserve_deck_grid


class DeckStitch(unittest.TestCase):
    def test_isolated_pairs(self):
        a,b,c = (0,0,0),(.00001,0,0),(.00002,0,0)
        self.assertEqual(seam_pairs([a,a,b,b],.000015),{a:a,b:a})
        self.assertFalse(seam_pairs([a,c],.000015))
        with self.assertRaises(ValueError):
            seam_pairs([a,b,c],.000015)

    def test_opposite_chain(self):
        a,b,c,d = (0,0,0),(1,0,.000004),(2,0,0),(3,0,0)
        pts = {a,b,c,d,(1,.01,0)}
        edges = {(b,a),(c,b),(d,c)}
        self.assertEqual(subdivision(a,d,edges,pts,.000015),[a,b,c,d])
        self.assertFalse(subdivision(d,a,edges,pts,.000015))
        self.assertFalse(subdivision(a,d,edges-{(c,b)},pts,.000015))
        with self.assertRaises(ValueError):
            normal(a,c,d)

    def test_old_grid_or_reject(self):
        def samples(*xs):
            return struct.pack(f"<{len(xs)}f",*xs)
        original = samples(1,math.nan)
        self.assertEqual(preserve_deck_grid(original,samples(1+2**-23,math.nan)),original)
        for changes in [(1,), (1,0), (math.nan,math.nan), (math.inf,math.nan), (1+2**-22,math.nan)]:
            with self.assertRaises(ValueError):
                preserve_deck_grid(original,samples(*changes))
