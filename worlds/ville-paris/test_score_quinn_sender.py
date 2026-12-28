# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Bind application-space ACKs and authentic first copies across independent traces."""

from pathlib import Path
import runpy
import tempfile
import unittest


probe = runpy.run_path(str(Path(__file__).with_name("check-score-quinn-sender.py")))


class QuinnSenderTest(unittest.TestCase):
    def test_only_target_handle_and_application_packet_number_space(self):
        stamp = "2026-12-11T15:44:12.001000Z TRACE "
        frame = ": quinn_proto::connection::streams::state: STREAM id=server unidirectional stream 1 off=3 len=40 fin=false"
        ack = ': quinn_proto::connection: got frame Ack(Ack { largest: 5, delay: 63, ecn: None, ranges: "[4..=5,0..=2]" })'
        lines = [
            "drive{id=2}:send{space=Data pn=20}" + frame,
            "drive{id=1}:send{space=Data pn=21}" + frame,
            "drive{id=2}:recv{space=Handshake pn=8}" + ack,
            "drive{id=2}:recv{space=Data pn=17}" + ack,
            "drive{id=1}: quinn_proto::connection: blocked by pacing",
            "drive{id=2}: quinn_proto::connection: blocked by congestion control",
        ]
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "server.log"
            path.write_text("".join(stamp + line + "\n" for line in lines))
            frames, signals, acks, payloads = probe["quinn_events"](path, 2)
        self.assertEqual(payloads, {20: {"stream"}})
        self.assertEqual([frame[1:] for frame in frames], [(7, 3, 43, 20)])
        self.assertEqual([event[1] for event in signals], ["congestion_block"])
        self.assertEqual([ack[1:] for ack in acks], [(17, [(4, 5), (0, 2)])])

    def test_ack_holes_first_ack_lost_and_sender_without_packet_spans(self):
        chrome = [(8, 3, 0, 10, {7}), (11, 4, 7, 10, set()), (16, 5, 5, 9, set())]
        server = [(18, 5, [(5, 9)])]
        evidence = probe["packet_evidence"](7, 10, chrome, server)
        self.assertEqual(evidence["first_chrome_ack"], (11, 4))
        self.assertEqual(evidence["first_quinn_ack"], (18, 5))
        self.assertIsNone(
            probe["packet_evidence"](7, 10, chrome, [])["first_quinn_ack"]
        )
        with self.assertRaisesRegex(ValueError, "lacks matching"):
            probe["packet_evidence"](7, 10, chrome, [(18, 3, [(5, 9)])])
        with self.assertRaisesRegex(ValueError, "precedes"):
            probe["packet_evidence"](7, 10, chrome, [(5, 5, [(5, 9)])])

    def test_duplicate_ack_does_not_release_the_same_payload_twice(self):
        acks = [(1, 8, [(1, 3), (7, 8)]), (2, 9, [(1, 9)])]
        payloads = {2: {"stream"}, 4: {"stream", "datagram"}, 8: {"datagram"}}
        self.assertEqual(
            probe["first_payload_acks"](acks, payloads),
            {8: {2: ["stream"], 8: ["datagram"]}, 9: {4: ["datagram", "stream"]}},
        )

    def test_same_offsets_from_wrong_copy_cannot_explain_received_packet(self):
        seen = [(0, 21, 10), (1, 22, 14)]
        frames = [(5, 7, 0, 2, 20), (7, 7, 0, 1, 21), (11, 7, 1, 2, 22)]
        self.assertEqual(probe["reconcile_bytes"](0, 2, seen, frames), {21: 10, 22: 14})
        with self.assertRaisesRegex(ValueError, "byte 1"):
            probe["reconcile_bytes"](0, 2, seen, frames[:-1])
        with self.assertRaisesRegex(ValueError, "byte 1"):
            probe["reconcile_bytes"](0, 2, seen, frames[:-1] + [(20, 7, 1, 2, 22)])

    def test_browser_ack_from_another_source_or_encryption_level_is_excluded(self):
        types = {
            "QUIC_SESSION_ACK_FRAME_SENT": 1,
            "QUIC_SESSION_PACKET_SENT": 2,
            "QUIC_SESSION_TRANSPORT_PARAMETERS_SENT": 3,
        }

        def event(kind, params, source=9):
            return {
                "type": kind,
                "params": params,
                "source": {"id": source},
                "time": "10",
            }

        def ack():
            return event(
                1,
                {"smallest_observed": 0, "largest_observed": 9, "missing_packets": [2]},
            )

        def sent(level, pn):
            return event(
                2,
                {"encryption_level": level, "packet_number": pn, "sent_time_us": 10000},
            )

        events = [
            event(
                3,
                {
                    "quic_transport_parameters": "initial_max_data 200 initial_max_stream_data_uni 60"
                },
            ),
            ack(),
            sent("ENCRYPTION_HANDSHAKE", 4),
            event(
                1,
                {"smallest_observed": 0, "largest_observed": 7, "missing_packets": []},
                source=2,
            ),
            sent("ENCRYPTION_FORWARD_SECURE", 4),
            ack(),
            sent("ENCRYPTION_FORWARD_SECURE", 5),
        ]
        doc = {
            "constants": {"logEventTypes": types, "timeTickOffset": 10},
            "events": events,
        }
        self.assertEqual(
            probe["receiver_events"](doc, 9, 7), ([200, 60], [], [(20, 5, 0, 9, {2})])
        )


if __name__ == "__main__":
    unittest.main()
