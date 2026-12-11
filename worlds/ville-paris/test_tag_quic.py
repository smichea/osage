# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Regressions for the packet/range evidence used by check-tag-quic.py."""
import json
from pathlib import Path
import runpy
import unittest
from tempfile import TemporaryDirectory

audit = runpy.run_path(str(Path(__file__).with_name('check-tag-quic.py')))


delivery = runpy.run_path(str(Path(__file__).with_name('check-score-delivery.py')))


class ScoreDelivery(unittest.TestCase):
    def test_observer_and_target_have_distinct_roles_even_on_the_same_gateway(self):
        guest = {'region': 'B', 'sessionId': '2', 'perWorldId': 'guest-2'}
        delivery['verify_identity']('o', guest, 'guest-2', None)
        with self.assertRaises(ValueError):
            delivery['verify_identity']('b', guest, 'guest-2', '1259')
        target = {'region': 'B', 'sessionId': '1', 'perWorldId': 'tag-wire-b', 'actor': '1259'}
        with self.assertRaises(ValueError):
            delivery['verify_identity']('b', target, 'tag-wire-a', '1259')

    def test_recipient_offsets_require_the_full_range_in_the_emission_window(self):
        received = [(500, [(10, 50)])]
        self.assertEqual(delivery['match_ranges'](received, [(430, [(5, 32)]), (460, [(32, 55)])], 400, 600), 1)
        for sent in [[(430, [(10, 49)])], [(520, [(0, 100)])]]:
            with self.assertRaises(ValueError):
                delivery['match_ranges'](received, sent, 400, 600)

    def test_overlapping_admission_candidates_refuse_attribution(self):
        with self.assertRaises(ValueError):
            delivery['only']([7, 10], 'observer source')


class QuicAudit(unittest.TestCase):
    def test_regional_first_quinn_handle_is_scoped_to_the_actor_server(self):
        def line(second, event):
            return f'2026-01-01T00:00:{second:02d}Z {event}\n'
        endpoints = {'A':'127.0.0.1:7879','B':'127.0.0.1:7881'}
        def join(second, session, name):
            return line(second,f'session joined session={session} who={name} transport="webtransport"')
        def frame(second, handle):
            return line(second,f'drive{{id={handle}}}: STREAM id=client bidirectional stream 1 off=0 len=8 fin=false')
        with TemporaryDirectory() as tmp:
            a = Path(tmp)/'server.log'
            b = a.with_name('target-server.log')
            actor = (line(0,'gateway listening (WebTransport) address='+endpoints['A']+' certificate=test')
                     + join(1,1,'tag-wire-a') + frame(2,4) + line(6,'session left session=1')
                     + join(7,2,'tag-wire-a'))
            a.write_text(actor)
            b.write_text(line(0,'gateway listening (WebTransport) address='+endpoints['B']+' certificate=test')
                         + join(3,1,'tag-wire-b') + frame(3,4) + join(4,2,'guest-2'))
            self.assertEqual(audit['server_trace'](a,endpoints)['handle'],4)
            a.write_text(actor+frame(2,5))
            with self.assertRaisesRegex(ValueError,'isolate one A game stream'):
                audit['server_trace'](a,endpoints)

    def test_regional_chromium_ready_source_must_belong_to_the_actor_endpoint(self):
        regional = {'A':'127.0.0.1:7879','B':'127.0.0.1:7881'}
        events = []
        for n,region in enumerate(['B','A','B','A']):
            source = {'id':100+n}
            events.extend([dict(type=1,source=source,time=str(n*300)),
                           dict(type=2,source=source,time=str(n*300),params={'peer_address':regional[region]})])
        names = {'QUIC_SESSION_WEBTRANSPORT_SESSION_READY':1,'QUIC_SESSION_PACKET_RECEIVED':2}
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/'netlog.json'
            path.write_text(json.dumps(dict(events=events,constants=dict(logEventTypes=names))))
            with self.assertRaisesRegex(ValueError,'NetLog endpoints'):
                audit['client_trace'](path,regional)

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
