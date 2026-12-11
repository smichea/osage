# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import runpy
import unittest
from pathlib import Path

GAPS = runpy.run_path(str(Path(__file__).with_name('check-score-gaps.py')))
STREAM = runpy.run_path(str(Path(__file__).with_name('check-score-stream.py')))


class MissingPrefix(unittest.TestCase):
    def observation(self, events, complete=None):
        timing = STREAM['StreamRanges'](events).cover(20, 26)
        if complete is not None:
            timing['complete_ms'] = complete
        row = dict(writer={'start': 20, 'end': 26}, netlog=timing, revision=2, field='target', reader='b',
                   recovered=False, connection={'session': 1, 'source': 99})
        frames = GAPS['FrameClasses']([[4,'welcome'],[10,'other'],[14,'pose-suffix'],
                                      [18,'pose-absolute'],[20,'snapshot'],[26,'other']], 4)
        samples = GAPS['received_at'](events, [timing['complete_ms'], timing['contiguous_ms']])
        return GAPS['classify'](row, samples, frames)

    def test_separates_all_missing_bytes_from_last_missing_bytes(self):
        row = self.observation([(1,[(0,5),(18,22)]), (2,[(22,26),(13,15)]),
                                (3,[(5,12),(14,17)]), (4,[(12,14),(16,18)])])
        self.assertEqual(row['missing_at_score_completion'],
                         [[5,10,'other'],[10,13,'pose-suffix'],[15,18,'pose-absolute']])
        self.assertEqual(row['missing_before_contiguity'],[[12,13,'pose-suffix'],[17,18,'pose-absolute']])
        summary = GAPS['summarize']([row])
        self.assertEqual(summary['final_gap_display_only'],1)
        self.assertEqual(summary['final_missing_bytes'],{'pose-suffix':1,'pose-absolute':1})

    def test_tied_completions_are_first_seen_within_the_same_millisecond(self):
        row = self.observation([(1,[(0,5)]),(2,[(20,26)]),(2,[(5,20)]),(3,[(20,26)])])
        self.assertEqual((row['gap_ms'],row['missing_at_score_completion']),(0,[]))

    def test_incorrect_score_completion_is_rejected(self):
        with self.assertRaisesRegex(ValueError,'disagrees'):
            self.observation([(1,[(0,4)]),(2,[(20,26)]),(3,[(4,20)])],complete=3)
