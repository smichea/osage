# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Regressions for the packet/range evidence used by check-tag-quic.py."""
from pathlib import Path
import runpy
import unittest

audit = runpy.run_path(str(Path(__file__).with_name('check-tag-quic.py')))


class QuicAudit(unittest.TestCase):
    def test_refragmentation_and_fin_are_scoped_to_stream(self):
        events = {
            4: [(10, [(0, 8), (4, 8)], None), (11, [(8, 10)], 10),
                (12, [(6, 10)], None), (13, [], 10)],
            8: [(11, [(0, 10)], 10)],
        }
        result = audit['stream_repeats'](events)
        self.assertEqual([(r['at_ms'], r['stream']) for r in result], [(12, 4), (13, 4)])
        self.assertEqual(result[0]['repeated_bytes'], 4)
        self.assertEqual(result[1]['repeated_fin'], 10)

    def classify(self, *, largest=15, missing=(), duplicate=False, server_repeats=(), copies=1):
        trial = dict(sequence=1, startUnixMs=100, endUnixMs=210, requestFrameBytes=63,
                     actionMs=110, duplicate=duplicate, status=1)
        server = dict(start_ms=1, end_ms=1000, repeats=server_repeats)
        packet = dict(number=15, time=105, kind='NOT_RETRANSMISSION', ranges=[(100, 163)])
        ack = dict(smallest_observed=10, largest_observed=largest, missing_packets=missing,
                   delta_time_largest_observed_us=4000)
        client = dict(repeats=[], packets=[packet]*copies, acks=[(200, ack)])
        return audit['classify'](trial, client, server)

    def test_transport_rtt_and_interval_guard(self):
        result = self.classify()
        self.assertTrue(result['eligible'])
        self.assertEqual(result['raw_ack_rtt_ms'], 95)
        self.assertEqual(result['ack_adjusted_rtt_ms'], 91)
        self.assertEqual(result['conservative_excess_ms'], 21)
        self.assertFalse(self.classify(server_repeats=[dict(at_ms=97)])['eligible'])
        self.assertTrue(self.classify(server_repeats=[dict(at_ms=96)])['eligible'])

    def test_ack_delay_applies_only_to_its_largest_packet(self):
        result = self.classify(largest=17)
        self.assertIn('raw_ack_rtt_ms', result)
        self.assertNotIn('ack_adjusted_rtt_ms', result)
        self.assertFalse(result['eligible'])
        self.assertNotIn('raw_ack_rtt_ms', self.classify(largest=17, missing=[15]))

    def test_ambiguous_writes_and_deliberate_duplicates_are_excluded(self):
        self.assertFalse(self.classify(duplicate=True)['eligible'])
        self.assertFalse(self.classify(copies=2)['eligible'])


if __name__ == '__main__':
    unittest.main()
