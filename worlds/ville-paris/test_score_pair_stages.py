# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import runpy
import unittest
from pathlib import Path

STAGES = runpy.run_path(str(Path(__file__).with_name('check-score-pair-stages.py')))


class ScorePairStages(unittest.TestCase):
    def test_partial_copies_use_each_bytes_receipt_and_conservative_clock_edges(self):
        seen = [(0, 1, 100), (0, 1, 100), (1, 2, 120), (1, 2, 120)]
        sends = [(80, None, 0, 4), (103, None, 1, 3), (121, None, 2, 4), (124, None, 1, 4)]
        first, events = STAGES['emissions'](sends, seen, 0, 4)
        self.assertEqual(first, [80]*4)
        self.assertEqual([e['repeats'] for e in events], [
            {}, {'order_unknown': 1, 'certain_before': 1}, {'order_unknown': 2}, {'certain_after': 3}])
        self.assertEqual(STAGES['completing_copy'](first, events, seen, 0, 2, 4), ([0, 43], [2, 3]))
        with self.assertRaisesRegex(ValueError, 'uncovered'):
            STAGES['emissions']([(80, None, 0, 3)], seen, 0, 4)
        with self.assertRaisesRegex(ValueError, 'after first receipt'):
            STAGES['emissions']([(104, None, 0, 4)], seen, 0, 4)

    def test_one_millisecond_can_contain_distinct_ordered_packets_and_an_earlier_prefix(self):
        seen = [(2, 8, 104), (0, 9, 100), (1, 10, 100), (1, 10, 100)]
        self.assertEqual(STAGES['prefix'](seen, 1, 2, 4), dict(last_range='earlier', wait_ms=4, bound_ms=[3, 5],
            packet_order='lower_later', target_packet=10, release_packet=8))
        tied = [(1, 11, 100), (0, 10, 100)]
        self.assertEqual(STAGES['prefix'](tied, 0, 1, 2)['bound_ms'], [0, 1])
        self.assertEqual(STAGES['prefix']([(0, 10, 100)]*2, 0, 1, 2)['bound_ms'], [0, 0])

    def test_ranking_propagates_overlapping_intervals(self):
        self.assertEqual(STAGES['rank_bounds']({'a':[100, 102], 'b':[99, 101], 'c':[90, 92]}),
                         {'a':[1, 2], 'b':[1, 2], 'c':[3, 3]})
