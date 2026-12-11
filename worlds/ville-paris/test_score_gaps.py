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

    def test_preexisting_offset_counts_overlaps_once_and_excludes_clock_guard(self):
        priority = runpy.run_path(str(Path(__file__).with_name('check-score-prefix-priority.py')))
        wire = STREAM['StreamRanges']([(2,[(0,11)]),(4,[(5,13)]),(7,[(10,18)]),(9,[(17,22)])])
        # The comparison uses a 3-ms guard, so at 10 ms the ranges observed at 7 ms remain uncertain.
        self.assertEqual(priority['framed_before'](wire, 5, 21, 10), 8)

    def test_higher_offset_fixes_lower_positions_even_if_missing_bytes_were_not_framed_yet(self):
        priority = runpy.run_path(str(Path(__file__).with_name('check-score-prefix-priority.py')))
        wire = STREAM['StreamRanges']([(1,[(0,2)]),(5,[(8,10)]),(20,[(2,8)])])
        written = [{'after_us':6000,'accepted':'true','end':16}, {'after_us':7000,'accepted':'false','end':30}]
        upper = priority['AssignedPrefix'](wire, written)
        self.assertEqual((upper.before(5), upper.before(9), upper.before(11)),(2,10,16))
        self.assertEqual(priority['framed_before'](wire,2,8,11),0)

    def test_writer_bounds_partition_the_half_open_holes_at_enqueue(self):
        coverage = runpy.run_path(str(Path(__file__).with_name('check-score-write-prefix.py')))['coverage']
        gaps = [(1,3,'other'),(9,16,'pose-absolute'),(17,19,'snapshot')]
        self.assertEqual(coverage(gaps,10,14,19),dict(accepted=3,uncertain=4,unoffered=4))
        self.assertEqual(coverage(gaps,16,16,19),dict(accepted=9,uncertain=0,unoffered=2))
        self.assertEqual(coverage(gaps,19,19,19),dict(accepted=11,uncertain=0,unoffered=0))
        with self.assertRaisesRegex(ValueError,'writer bounds'):
            coverage(gaps,10,22,19)
        with self.assertRaisesRegex(ValueError,'overlapping'):
            coverage(gaps+[(18,19,'other')],10,14,19)

    def test_independent_score_uses_its_own_header_and_framed_digest(self):
        import hashlib
        channel = runpy.run_path(str(Path(__file__).with_name('check-score-channel.py')))
        payload = bytes(range(128))  # A two-byte protobuf length, distinct from the WT stream header.
        raw = b'\x80\x01' + payload
        frame = dict(lane='independent', start=0, end=len(raw), readUnixMs=107, wirePayload=payload)
        score = dict(entity='51', channelFrame=frame, scoreBytes=b'component', beforeApplyMs=107, afterReadMs=107)
        writer = dict(kind='change', accepted='true', before_us=100000, entity=51,
                      frame_digest=hashlib.sha256(raw).hexdigest(), digest=hashlib.sha256(b'component').hexdigest())
        # The final three bytes only become available at 107, after the preface and frame prefix.
        ranges = STREAM['StreamRanges']([(104, [(0, len(raw))]), (107, [(len(raw), len(raw) + 3)])])
        socket = dict(source=10, streams={'independent':15}, writes={('independent',0,len(raw)):writer},
                      ranges={'independent':ranges})
        record = channel['check_frame'](socket, score, 'independent', False, 98000)
        self.assertEqual(record['write_to_contiguous_ms'], [4,10])
        with self.assertRaisesRegex(ValueError, 'instead of'):
            channel['check_frame'](socket, score, 'game', False, 98000)
        frame['wirePayload'] = bytes(reversed(payload))
        with self.assertRaisesRegex(ValueError, 'disagree'):
            channel['check_frame'](socket, score, 'independent', False, 98000)

    def test_independent_holes_split_at_preamble_and_score_record_boundaries(self):
        channel = runpy.run_path(str(Path(__file__).with_name('check-score-channel-gaps.py')))
        gaps = [(1,4),(7,12)]
        self.assertEqual(list(channel['split_pieces'](gaps,3,[5,9])), [(1,3,None),(3,4,0),(7,8,0),(8,12,1)])
        score = channel['player'](bytes([8,1,16,3,24,25,32,140,1]))
        self.assertEqual(score,dict(epoch=1,times_tagged=3,last_tag_revision=25,last_action_revision=140))
        with self.assertRaisesRegex(ValueError,'incomplete score revision'):
            channel['player'](bytes([32,128]))

    def test_two_frames_in_one_write_need_consecutive_ranges_and_the_same_call_interval(self):
        groups=runpy.run_path(str(Path(__file__).with_name('check-score-pair-writes.py')))['group_bounds']
        common=dict(call_start=11,call_end=47,before_us=300,after_us=310,gather_start_us=195,gather_end_us=290,
                    lookup='waited',accepted='true')
        a=dict(common,start=11,end=31)
        b=dict(common,start=31,end=47)
        self.assertEqual(groups([b,a]),[a,b])
        for invalid in (dict(b,start=32),dict(b,before_us=301),dict(b,end=46)):
            with self.assertRaises(ValueError):
                groups([a,invalid])
