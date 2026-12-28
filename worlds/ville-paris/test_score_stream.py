# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import runpy
import unittest
from pathlib import Path

MODULE = runpy.run_path(str(Path(__file__).with_name('check-score-stream.py')))
RANGES = MODULE['StreamRanges']


class ScoreFrameRanges(unittest.TestCase):
    def test_clips_straddles_and_duplicates_then_waits_for_an_earlier_gap(self):
        wire = RANGES([(1,[(0,5)]),(3,[(7,12)]),(4,[(11,15)]),(5,[(5,7)]),(8,[(9,13)])])
        frame = wire.cover(8,14)
        self.assertEqual((frame['first_ms'],frame['complete_ms'],frame['contiguous_ms']),(3,4,5))
        self.assertEqual(frame['repeated_bytes'],5)
        self.assertEqual([f['matching'] for f in frame['frames']], [[8,12],[11,14],[9,13]])
        self.assertTrue(frame['frames'][0]['straddles_start'])
        self.assertTrue(frame['frames'][1]['straddles_end'])

    def test_missing_frame_or_prefix_fails(self):
        for frames in [[(0,4),(6,8)],[(2,8)]]:
            with self.assertRaisesRegex(ValueError, 'incomplete STREAM evidence'):
                RANGES([(1,frames)]).cover(4,8)

    def test_one_segment_carries_two_frames(self):
        stream = RANGES([(1,[(0,18)])])
        for a,b in [(0,10),(10,18)]:
            self.assertEqual(stream.cover(a,b)['frames'][0]['matching'],[a,b])

    def test_one_arrival_can_match_multiple_segments_and_indistinguishable_copies(self):
        emits = RANGES([(1,[(0,8)]),(2,[(8,12)]),(6,[(4,9)])]).cover(4,10)
        arrival = RANGES([(7,[(0,12)])]).cover(4,10)
        MODULE['match_arrivals'](emits,arrival,0)
        f = arrival['frames'][0]
        self.assertTrue(f['ambiguous_copy'])
        self.assertEqual([c['matching'] for c in f['quinn_candidates']], [[4,8],[8,10],[4,9]])
        arrival['frames'][0]['at_ms'] = 1
        with self.assertRaisesRegex(ValueError,'without a causally compatible'):
            MODULE['match_arrivals'](emits,arrival,0)
