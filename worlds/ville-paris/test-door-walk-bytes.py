#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Policy oracle controls on independent call and native-offer records."""

import runpy
import unittest
from pathlib import Path

AUDIT = runpy.run_path(str(Path(__file__).with_name("check-door-walk-bytes.py")))
check_calls = AUDIT["check_calls"]


def audit(samples, mode="paced-suffix", pressure=None, retry=False, pose=None):
    rows, calls = [], []
    for index, (at, applied, pending, packets) in enumerate(samples, 1):
        call = {
            "actor": "1024",
            "session": "3",
            "realm": "worker",
            "generation": 1,
            "cycle": index,
            "pending": pending,
            "applied": str(applied),
            "atUnixMs": at - 0.05,
            "doneUnixMs": at + 0.1,
        }
        if pressure is not None:
            call.update(deferRepeats=True, desiredSize=pressure[index-1], offeredEnd=rows[-1]["last"] if rows else None)
        if pose is not None:
            call.update(sendOnPose=True, fromPose=index in pose)
        if retry:
            call["retryAt"] = at
        calls.append(call)
        for slot in range(packets):
            count = min(pending - 24 * slot, 24)
            first = applied + 1 + 24 * slot
            rows.append(
                {
                    "id": len(rows) + 1,
                    "first": str(first),
                    "last": str(first + count - 1),
                    "count": count,
                    "atUnixMs": at + slot * 0.05,
                    "doneUnixMs": at + slot * 0.05,
                    "predictor": {**call, "packetIndex": slot + 1},
                }
            )
    return check_calls(rows, calls, mode, "1024", "3")


class RepeatPressure(unittest.TestCase):
    def test_private_suffix_requires_matching_receipt_and_application(self):
        calls, rows = [], []
        event = dict(at=15, actor="1", session="2", applied="8", restart="9", tail="32")
        for i in range(1, 5):
            call = dict(actor="1", session="2", realm="page", generation=1, cycle=i,
                        pending=40, applied="8", atUnixMs=i*10, doneUnixMs=i*10+1,
                        deferRepeats=True, desiredSize=int(i != 2), offeredEnd="32" if i > 1 else None)
            calls.append(call)
            if i in (2, 3):
                call["openingSuffix"] = dict(offset=24, receipt=15)
            if i == 2:
                continue
            first, count = (33, 16) if i == 3 else (9, 24)
            rows.append(dict(first=str(first), last=str(first+count-1), count=count,
                             atUnixMs=i*10, doneUnixMs=i*10+1, wireBytes=224,
                             predictor=dict(call, packetIndex=1)))
        result = check_calls(rows, calls, None, "1", "2", [event])
        self.assertEqual(result["repeat_pressure"]["opening_suffix"], 1)
        for bad in [dict(session="3"), dict(tail="31"), dict(at=31)]:
            with self.assertRaisesRegex(ValueError, "suffix anchor"):
                check_calls(rows, calls, None, "1", "2", [dict(event, **bad)])
        with self.assertRaisesRegex(ValueError, "missing private suffix write"):
            check_calls(rows[:1]+rows[2:], calls, None, "1", "2", [event])
        fifo = dict.fromkeys(range(33, 49), 40)
        applied = dict.fromkeys(fifo, 50)
        self.assertEqual(AUDIT["suffix_delivery"](rows, fifo, applied, [0, 1])[0]["admitted_ms"], [24, 25])
        del applied[34]
        with self.assertRaisesRegex(ValueError, "missing private suffix application"):
            AUDIT["suffix_delivery"](rows, fifo, applied, [0, 1])

    def test_moved_prefix_suppresses_exactly_one_matching_call(self):
        rows = [(10, 0, 48, 1), (12, 4, 44, 1), (15, 4, 44, 0), (19, 4, 44, 1)]
        result = audit(rows, None, [1, 0, 1, 1], pose={2})
        self.assertEqual(result["repeat_pressure"], dict(new=2, retried=1, pose=1, moved=1))
        for i in (1, 2, 3):
            bad = rows.copy()
            bad[i] = (*rows[i][:3], 1-rows[i][3])
            with self.assertRaises(ValueError):
                audit(bad, None, [1]*4, pose={2})
        changed = audit(rows[:2]+[(15, 5, 43, 1)], None, [1]*3, pose={2})
        self.assertNotIn("moved", changed["repeat_pressure"])

    def test_pose_offer_requires_the_matching_full_window(self):
        check = AUDIT["check_pose_sends"]
        actor = dict(actor="1", session="2", generation=3)
        call = dict(actor, fromPose=True, applied="8", pending=42, atUnixMs=100)
        ack = dict(actor, accepted=True, previousApplied="2", headSeq="50", seq="8", doneUnixMs=99)
        check([call], [ack])
        for bad in (dict(ack, generation=4), dict(ack, previousApplied="3"), dict(ack, accepted=False),
                    dict(ack, doneUnixMs=101), dict(ack, headSeq="49")):
            with self.assertRaises(ValueError):
                check([call], [bad])
        with self.assertRaises(ValueError):
            check([call, call], [ack])

    def test_retry_once_after_250_ms_and_rearm_on_capacity(self):
        times = [1, 10, 259, 260, 510, 520, 530, 780, 781, 790]
        sizes = [1, 0, 0, 0, 0, 1, 0, -1, 0, 0]
        samples = [(t, 0, 48, int(t in (1, 260, 520, 781))) for t in times]
        result = audit(samples, None, sizes, retry=True)
        self.assertEqual(result["repeat_pressure"], dict(new=1, deferred=6, retried=3, extra=2))
        for index in (2, 3, 4, 7, 8):
            bad = samples.copy()
            bad[index] = (*samples[index][:3], 1-samples[index][3])
            with self.assertRaises(ValueError):
                audit(bad, None, sizes, retry=True)

    def test_native_capacity_comes_from_the_same_writer(self):
        row = dict(id=17, realm="page", connection=2, lane="wt-datagram", predictor=dict(cycle=2))
        calls = [dict(desiredSize=1), dict(desiredSize=-1)]
        receipt = dict(id=17, realm="page", connection=2, desiredSize=-1)
        AUDIT["check_capacity"]([row], calls, [receipt])
        for bad in ([], [receipt, receipt], [dict(receipt, connection=3)], [dict(receipt, desiredSize=1)]):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                AUDIT["check_capacity"]([row], calls, bad)

    def test_approach_can_seed_the_first_suppression(self):
        call = dict(actor="1", session="2", realm="page", generation=1, cycle=1, pending=2,
                    applied="1", atUnixMs=2, doneUnixMs=2, deferRepeats=True, offeredEnd="3", desiredSize=0)
        calls = [call, dict(call, cycle=2, atUnixMs=3, doneUnixMs=3, desiredSize=1)]
        rows = [dict(last="3", atUnixMs=1),
                dict(first="2", count=2, atUnixMs=3, doneUnixMs=3, predictor=dict(calls[1], packetIndex=1))]
        self.assertEqual(check_calls(rows, calls, None, "1", "2")["repeat_pressure"]["deferred"], 1)
        with self.assertRaisesRegex(ValueError, "previous prefix"):
            check_calls(rows[1:], calls, None, "1", "2")

    def test_partial_ack_then_retry_and_new_end(self):
        samples = [(1, 0, 3, 1), (2, 1, 2, 0), (3, 1, 2, 1), (4, 1, 3, 1)]
        result = audit(samples, None, [0, -1, 1, 0])
        self.assertEqual(result["repeat_pressure"], dict(new=2, deferred=1, retried=1))
        for bad in ([0, 1, 1, 0], [0, 0, 0, 0], [None, 0, 1, 0]):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                audit(samples, None, bad)
        with self.assertRaisesRegex(ValueError, "missing prefix"):
            audit([(1, 0, 24, 1), (2, 1, 24, 0)], None, [0, 0])


class AdmissionHint(unittest.TestCase):
    def test_private_opening_checks_recipient_empty_prefix_and_clock(self):
        line = ('osage_door_motion: stage="private_opening" session=1 actor=2 door=3 '
                'owner_epoch=4 open_revision=3 restart=11 tail=15 admitted_us=100000')
        event = dict(session="1", actor="2", entity="5", door="3", epoch="4", revision="3",
                     restart="11", tail="15", admittedUs="100000", applied="10", at=160)
        def run(rows, previous=10):
            return AUDIT["opening_delivery"]([line], rows, "2", "1", "3", "4", [-1, 2],
                                             [(90, 10, previous), (101, 10, 15)])
        self.assertEqual(run([event])[0]["delay_ms"], [59, 62])
        self.assertNotIn("independent", run([event])[0])
        frame = dict(start=12, end=50, readUnixMs=142, decodedUnixMs=145)
        self.assertEqual(run([dict(event, independent=frame)])[0]["independent"],
                         dict(start=12, end=50, bytes=38, admission_to_read_ms=[41, 44],
                              read_to_decode_ms=3, decode_to_listener_ms=15))
        for bad in (None, dict(frame, start=50), dict(frame, readUnixMs=146),
                    dict(frame, decodedUnixMs=161), dict(frame, readUnixMs=97), dict(frame, payload=[])):
            with self.assertRaises(ValueError):
                run([dict(event, independent=bad)])
        for patch in (dict(session="9"), dict(entity="2"), dict(tail="16"), dict(epoch="5"), dict(at=90)):
            with self.assertRaises(ValueError):
                run([{**event, **patch}])
        with self.assertRaisesRegex(ValueError, "missing private delivery"):
            run([])
        with self.assertRaisesRegex(ValueError, "unverified private prefix"):
            run([event], 11)

    def test_private_stream_can_complete_two_records_in_one_read(self):
        def event(head, at, start):
            return dict(session="1", actor="2", entity="5", door="3", epoch="4", revision="3",
                        restart=str(head+1), tail=str(head+2), admittedUs=str(at*1000), applied=str(head),
                        at=155, independent=dict(start=start, end=start+40, readUnixMs=150, decodedUnixMs=151))
        first, second = event(10, 100, 0), event(12, 125, 40)
        lines = ['osage_door_motion: stage="private_opening" session=1 actor=2 door=3 owner_epoch=4 '
                 'open_revision=3 restart={restart} tail={tail} admitted_us={admittedUs}'.format(**e)
                 for e in (first, second)]
        def run():
            return AUDIT["opening_delivery"](lines, [first, second], "2", "1", "3", "4", [-1, 2],
                                             [(90, 10, 10), (101, 10, 12), (121, 12, 12), (126, 12, 14)])
        self.assertEqual([r["independent"]["bytes"] for r in run()], [40, 40])
        second["independent"]["start"] = 39
        with self.assertRaisesRegex(ValueError, "independent frame order"):
            run()
        second.pop("independent")
        with self.assertRaisesRegex(ValueError, "missing independent"):
            run()

    def test_native_packet_uses_only_the_received_tail_then_returns_to_prefix(self):
        calls, writes = [], []
        for i, first in enumerate((4, 7, 4, 7), 1):
            call = dict(actor="5", session="2", realm="page", generation=1, cycle=i,
                        admittedThrough="6", applied="3", pending=47 if i == 1 else 48,
                        atUnixMs=i, doneUnixMs=i+0.5)
            calls.append(call)
            writes.append(dict(first=str(first), count=24, atUnixMs=i, doneUnixMs=i+0.1,
                               predictor=dict(call, packetIndex=1)))
        def measure():
            return check_calls(writes, calls, "admitted-prefix", "5", "2")["admission_hints"]
        self.assertEqual(measure()["shifted"], 2)
        writes[2]["first"] = "7"
        with self.assertRaisesRegex(ValueError, "alternation"):
            measure()
        writes[2]["first"] = "4"
        writes[3]["first"] = "8"
        with self.assertRaisesRegex(ValueError, "interval"):
            measure()


class FixedSchedule(unittest.TestCase):
    measure = staticmethod(
        runpy.run_path(str(Path(__file__).with_name("door_full_prefix_cost.py")))[
            "measure"
        ]
    )

    def test_exact_prefix_size_and_uncertain_clock_edge(self):
        def call(cycle, at, pending=48):
            return {
                "cycle": cycle,
                "generation": 1,
                "atUnixMs": at,
                "doneUnixMs": at + 0.1,
                "pending": pending,
                "applied": "12",
            }

        calls = [
            call(1, 10),
            call(2, 100),
            call(3, 160),
            call(4, 175),
            call(5, 2060, 0),
        ]

        def offered(c):
            return {
                "predictor": c,
                "first": "13",
                "last": "36",
                "count": 24,
                "wireBytes": 308,
                "lane": "websocket",
            }

        rows = [offered(calls[0]), offered(calls[2])]
        window = {
            "start_unix_ms": 100,
            "end_unix_ms": 2100,
            "clock_aligned_bytes_lower": 308,
            "clock_aligned_bytes_upper": 308,
        }
        calls[-1] = call(5, 2120, 0)
        control = {"identical_suppressed": 2, "identical_retried": 1}
        report = self.measure(calls, rows, window, [-0.5, 0.5], control)
        self.assertEqual(report["suppressed_calls_in_cut"], [1, 2])
        self.assertEqual(
            report["extra_default_api_bytes_at_same_calls_in_cut"], [308, 616]
        )
        self.assertEqual(report["modeled_default_api_bytes_in_cut"], [616, 924])
        for bad in (
            [rows[1]],
            [rows[0], {**rows[1], "wireBytes": 307}],
            [rows[0], {**rows[1], "lane": "wt-stream"}],
            rows + [rows[1]],
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.measure(calls, bad, window, [-0.5, 0.5], control)

    def test_first_saturation_without_repeat(self):
        samples = [(0, 10, 45, 1), (10, 10, 48, 1), (70, 14, 20, 1)]
        c = audit(samples, "paced-full-prefix")["full_prefix_cadence"]
        self.assertEqual(c["changed_offered"], 1)
        self.assertNotIn("identical_retried", c)
        self.assertNotIn("identical_suppressed", c)


class Cadence(unittest.TestCase):
    def test_full_prefix_saturation_deadline_and_ack(self):
        first = [(0, 0, 47, 1), (1, 0, 48, 1), (15, 0, 48, 0), (52, 0, 48, 1)]
        result = audit(first + [(54, 1, 47, 1), (55, 1, 48, 1)], "paced-full-prefix")
        self.assertEqual(result["two_batch_calls"], 0)
        self.assertEqual(result["full_prefix_cadence"]["identical_suppressed"], 1)
        for wrong in [
            (60, 0, 48, 1),
            (110, 0, 48, 0),
            (53, 1, 48, 0),
            (53, 1, 47, 0),
            (53, 1, 48, 2),
        ]:
            with self.subTest(wrong=wrong), self.assertRaises(ValueError):
                audit(first + [wrong], "paced-full-prefix")

    def test_changed_deadline_gap_and_idle(self):
        d = audit(
            [
                (0, 0, 1, 1),
                (10, 0, 25, 2),
                (20, 0, 25, 1),
                (25, 0, 26, 2),
                (100, 0, 26, 1),
                (125, 0, 26, 2),
                (203, 1, 25, 2),
                (450, 1, 25, 2),
                (550, 26, 0, 0),
            ]
        )
        self.assertEqual(d["armed_send_calls"], 9)
        c = d["suffix_cadence"]
        self.assertEqual(
            (c["changed_offered"], c["identical_suppressed"], c["identical_retried"]),
            (3, 2, 2),
        )
        self.assertEqual(c["deadline_overlaps_measurement_bounds"], 1)

    def test_wrong_packets_rejected(self):
        for bad, reason in [
            ((15, 0, 48, 0), "missing prefix"),
            ((20, 0, 47, 1), "changed suffix"),
            ((20, 1, 47, 1), "changed suffix"),
            ((20, 0, 48, 2), "retried early"),
            ((111, 0, 48, 1), "due identical suffix omitted"),
            ((115, 0, 49, 2), "pending window"),
        ]:
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, reason):
                audit([(10, 0, 48, 2), bad])


if __name__ == "__main__":
    unittest.main()
