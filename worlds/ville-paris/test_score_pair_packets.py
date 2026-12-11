# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import runpy
import unittest
from pathlib import Path

AUDIT = runpy.run_path(str(Path(__file__).with_name('check-score-pair-packets.py')))


class ScorePacketIdentity(unittest.TestCase):
    def test_same_millisecond_packets_and_a_later_combined_copy(self):
        # Arrival of an overlapping retransmission must not merge the first copies.
        frames = [(100, 7, 0, 2), (100, 8, 2, 4), (101, 9, 0, 4)]
        copies = AUDIT['first_copies'](frames, 4)
        self.assertEqual([p for _, p, _ in copies], [7, 7, 8, 8])
        with self.assertRaisesRegex(ValueError, 'missing'):
            AUDIT['first_copies'](frames, 5)
