# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Match WebTransport readiness with observed walking grants."""
from contextlib import redirect_stderr
from io import StringIO
import json
from pathlib import Path
import runpy
import struct
from tempfile import TemporaryDirectory
import unittest

CHECK = runpy.run_path(str(Path(__file__).with_name("check-threshold-s5.py")))


class ThresholdConnections(unittest.TestCase):
    def setUp(self):
        self.events = [
            (1, "created", -210), (1, "ready", -180), (1, "rejected", 12), (1, "client-close", 14),
            (2, "created", 25), (2, "rejected", 30), (2, "failed", 31),
            (3, "created", 45), (3, "ready", 55),
        ]
        self.cut = dict(restored_ms=1000, grant_offsets_ms=[-120, 13, 80],
                        gateway_offsets_ms=dict(joined=-153, left=20),
                        fresh_gateway_offsets_ms=dict(joined=62, input=90))

    def measure(self, events, outcome="replaced"):
        row = dict(outcome=outcome, transportEvents=[
            dict(attempt=n, event=name, unixMs=1000+at) for n, name, at in events
        ])
        return CHECK["connection_attempts"](row, self.cut)

    def test_failed_attempt_does_not_claim_grant(self):
        result = self.measure(self.events)
        self.assertEqual(result["granted_attempt"], 3)
        self.assertEqual(result["offsets_ms"][2]["failed"], 31)
        self.assertEqual(result["offsets_ms"][3]["ready"], 55)
        # A late callback on the previous connection must retain its identity.
        late = self.measure(self.events + [(2, "client-close", 60)])
        self.assertEqual(late["granted_attempt"], 3)
        self.assertEqual(late["offsets_ms"][2]["client-close"], 60)
        self.assertEqual(late["offsets_ms"][3], result["offsets_ms"][3])

    def test_missing_failed_reordered_and_ambiguous_connections(self):
        for events in (
            self.events[:-1], self.events[:-1] + [(3, "failed", 55)],
            self.events + [(3, "ready", 56)], self.events + [(3, "closed", 90)],
            self.events[:-1] + [(3, "ready", 40)], self.events[:4] + [(1, "created", 25)],
            self.events[:5] + [(2, "ready", 31)] + self.events[7:],
            self.events[:5] + self.events[7:],
        ):
            with self.subTest(events=events), self.assertRaises(ValueError):
                self.measure(events)

    def test_gateway_must_match_ready_replacement(self):
        for fresh in (dict(joined=30, input=90), dict(joined=65), dict(joined=62, input=70),
                      dict(joined=62, input=90, left=91)):
            self.cut["fresh_gateway_offsets_ms"] = fresh
            with self.assertRaises(ValueError):
                self.measure(self.events)

    def test_only_pre_cut_inputs_are_excluded_for_preloaded_walker(self):
        def event(second):
            return f'1970-01-01T00:00:0{second}Z TRACE osage_input_timing: stage="gateway" session=1 actor=1004 last=48\n'

        with TemporaryDirectory() as tmp:
            log = Path(tmp) / "region.log"
            log.write_text(event(1) + event(2) + event(4))
            read = CHECK["gateway_events"]
            self.assertEqual(read(log, 3000)["input"], -2000)
            self.assertEqual(read(log, 3000, before=2000)["input"], -1000)
            self.assertEqual(read(log, 3000, before=2500)["input"], 1000)
            self.assertNotIn("input", read(log, 3000, session=3, before=2000))

    def test_old_input_timing_is_reported_without_moving_the_cutoff(self):
        def event(ms, actor=1004, session=1):
            return (f'1970-01-01T00:00:00.{ms:03}Z TRACE osage_input_timing: stage="gateway" '
                    f'session={session} actor={actor} last=48\n')

        cut = dict(install_ms=190, start_ms=200, end_ms=690, restored_ms=700, duration_ms=500, walker=dict(drained={}))
        grants = [dict(unixMs=ms, clockErrorMs=0, grant=g) for ms, g in [(10, 1), (400, 0), (850, 2)]]
        row = dict(offers=dict(actor="1004"), fresh=dict(actor="1006", session="3"), grants=grants)
        check = CHECK["replacement_inputs"]
        with TemporaryDirectory() as tmp:
            log = Path(tmp) / "region.log"
            left = "1970-01-01T00:00:00.600Z INFO session left session=1\n"
            valid = event(199) + left + event(900, 1006, 3)
            log.write_text(valid)
            check(log, row, cut)
            self.assertEqual(cut["replacement_inputs"]["last_allowed_ms"], -1)
            self.assertEqual(cut["replacement_inputs"]["first_fresh_ms"], 700)
            with self.assertRaisesRegex(ValueError, "negative control did not expose"):
                check(log, row, dict(cut, pause_ms=[-120, 10]))
            log.write_text(event(199) + event(200) + event(401) + left + event(710) + event(900, 1006, 3))
            with redirect_stderr(StringIO()) as stderr, self.assertRaisesRegex(ValueError, "3 rejected"):
                check(log, row, cut)
            report = json.loads(stderr.getvalue())["rejected_gateway_inputs"]
            self.assertEqual(report, cut["replacement_inputs"])
            self.assertEqual(report["install_ms"], -10)
            self.assertEqual(report["departure_ms"], 400)
            self.assertEqual([x["cut_ms"] for x in report["rejected"]], [0, 201, 510])
            self.assertEqual([x["loss_ms"] for x in report["rejected"]], [-200, 1, 310])
            self.assertEqual(report["rejected"][-1]["restore_ms"], 10)
            self.assertEqual(report["rejected"][-1]["departure_ms"], 110)
            log.write_text(event(201) + event(900, 1006, 3))
            with redirect_stderr(StringIO()), self.assertRaisesRegex(ValueError, "1 rejected"):
                check(log, row, cut)
            self.assertIsNone(cut["replacement_inputs"]["rejected"][0]["departure_ms"])
            for wrong in [event(199, 1004, 3), event(199, 1006, 1)]:
                log.write_text(wrong + valid)
                with redirect_stderr(StringIO()), self.assertRaisesRegex(ValueError, "1 rejected"):
                    check(log, row, cut)
            log.write_text(valid)
            with redirect_stderr(StringIO()), self.assertRaisesRegex(ValueError, "1 rejected"):
                check(log, row, dict(cut, walker={}))

    def test_retention_needs_continuous_connection(self):
        self.cut.update(grant_offsets_ms=[-120], gateway_offsets_ms=dict(joined=-153, input=18))
        self.assertEqual(self.measure(self.events[:2], "retained")["granted_attempt"], 1)
        self.cut["gateway_offsets_ms"]["left"] = 20
        with self.assertRaises(ValueError):
            self.measure(self.events[:2], "retained")


class DoorTransfer(unittest.TestCase):
    def test_only_destination_writes_after_cutover(self):
        def event(revision):
            stamp = f"2026-01-01T00:00:0{revision}Z"
            return f'{stamp} TRACE osage_door_motion: stage="decision" revision={revision} open={str(revision%2==1).lower()}\n'

        with TemporaryDirectory() as tmp:
            folder = Path(tmp)
            source, peer = folder / "region.log", folder / "peer.log"
            source.write_text(event(1) + event(2))
            peer.write_text(event(3) + event(4))
            read = CHECK["region_history"]
            _, original = read(folder, {})
            t = original[2][0]
            cut = dict(start_ms=t-500, end_ms=t+750, transfer=dict(at_ms=t+100))
            steps, decisions = read(folder, cut)
            self.assertFalse(steps)
            self.assertEqual(list(decisions), [1, 2, 3, 4])
            self.assertEqual(cut["transfer"]["source"], original)
            self.assertEqual(set(cut["transfer"]["destination"]), {3, 4})
            for at in (t-100, t+800):
                with self.assertRaisesRegex(ValueError, "outside closed outage"):
                    read(folder, dict(cut, transfer=dict(at_ms=at)))
            for invalid in (event(3), event(2)+event(3)+event(4), event(3)+event(4)+event(4)):
                peer.write_text(invalid)
                with self.assertRaises(ValueError):
                    read(folder, cut)
            peer.write_text(event(3).replace("open=true", "open=false") + event(4))
            with self.assertRaisesRegex(ValueError, "outside closed outage"):
                read(folder, cut)


class WalkerTransfer(unittest.TestCase):
    def setUp(self):
        image = dict(actor="1004", confirmedApplied="0", pose=dict(x=1, y=0, z=2))
        initial = dict(actor=1004, image=image, session=1, home="courtyard", source="courtyard", target="bank", owner="bank",
                       principal="threshold-walker", phase="committed", capture_tick=10, source_epoch=1,
                       confirmed_tick=12, batch_tick=None, first_target_tick=12, source_checkpoint_tick=11, ack_tick=11,
                       target_ready=True, regions=dict(courtyard=12, bank=12), epoch=2, ended_tick=None)
        self.final = dict(initial, confirmed_tick=42, regions=dict(courtyard=42, bank=42))
        self.cut = dict(start_ms=10, end_ms=200, transfer=dict(at_ms=100),
                        walker=dict(at_ms=50, committed=initial, final=self.final))

    def queued_traces(self, closing=False, reopening=False):
        receipt = self.cut["walker"]
        receipt.update(origin=[0, 0, 0], headings=[1.] * 48)
        home, bank = {}, {}
        from math import cos, sin
        command = "  1: 0x3f800000\n  3: 0x3f800000\n"
        for n in range(1, 49):
            moved = min(n, 6) if closing else n
            if reopening and n > 18:
                moved += n - 18
            feet = [-sin(1)*moved*1.4/60, 0, -cos(1)*moved*1.4/60]
            tick = 10 + (n-1)//2
            (home if n <= 4 else bank)["1004", n] = (10+n, tick, "Closed" if closing and n > 6 and not (reopening and n > 18) else "Open", feet)
            if n in (2, 4, 6, 48) or (reopening and n in (12, 18)):
                image = dict(tick=tick, actor="1004", confirmedApplied=str(n), pose=dict(zip("xyz", feet)),
                             pending=[command]*(48-n))
                if n == 6:
                    receipt["committed"]["image"] = image
                else:
                    label = {2:"captured", 4:"boundary", 12:"before_transfer", 18:"before_reopen", 48:"drained"}
                    receipt[label[n]] = image

        return home, bank

    def test_close_with_pending_strides_blocks_without_ejecting(self):
        home, bank = self.queued_traces(closing=True)
        self.cut["walker"].update(at_ms=16.1, close_tick=13, close_entity=1003)
        self.cut["transfer"]["entity"] = 1003
        check = CHECK["queued_history"]
        self.assertEqual(len(check(self.cut, "1004", home, bank, 16.5)), 48)
        for closed in (16, 18):
            with self.assertRaises(ValueError):
                check(self.cut, "1004", home, bank, closed)
        key = "1004", 7
        stamp, tick, _, feet = bank[key]
        for wrong in [(stamp, tick, "Closed", bank["1004", 5][3]), (stamp, tick, "Open", feet)]:
            with self.assertRaisesRegex(ValueError, "queued step 7"):
                check(self.cut, "1004", home, {**bank, key:wrong}, 16.5)
        self.cut["walker"]["close_tick"] = 14
        with self.assertRaisesRegex(ValueError, "close request"):
            check(self.cut, "1004", home, bank, 16.5)
        self.cut["walker"]["close_tick"] = 13
        self.cut["transfer"]["entity"] = 2000
        with self.assertRaisesRegex(ValueError, "close request"):
            check(self.cut, "1004", home, bank, 16.5)

    def test_reopening_applies_only_the_remaining_thirty_strides(self):
        home, bank = self.queued_traces(closing=True, reopening=True)
        receipt = self.cut["walker"]
        receipt.update(at_ms=16.1, close_tick=13, close_entity=1003, reopen_tick=19, reopen_entity=1003)
        self.cut["transfer"].update(entity=1003, at_ms=22.5)
        check = CHECK["queued_history"]
        history = check(self.cut, "1004", home, bank, 16.5, 28.5)
        self.assertEqual(history["1004", 6][3], history["1004", 18][3])
        self.assertNotEqual(history["1004", 18][3], history["1004", 19][3])
        for reopen in (27, 30, None):
            with self.assertRaises(ValueError):
                check(self.cut, "1004", home, bank, 16.5, reopen)
        for key in ("reopen_tick", "reopen_entity"):
            receipt[key] += 1
            with self.assertRaisesRegex(ValueError, "bank reopening"):
                check(self.cut, "1004", home, bank, 16.5, 28.5)
            receipt[key] -= 1
        for seq in (18, 19, 48):
            key = "1004", seq
            wrong = (*bank[key][:3], bank["1004", seq+1 if seq == 18 else seq-1][3])
            with self.assertRaisesRegex(ValueError, f"queued step {seq}"):
                check(self.cut, "1004", home, {**bank, key:wrong}, 16.5, 28.5)
        receipt["before_reopen"]["pending"].pop()
        with self.assertRaisesRegex(ValueError, "checkpoint mismatch after step 18"):
            check(self.cut, "1004", home, bank, 16.5, 28.5)

    def test_distinct_headings_reveal_reordering_while_blocked(self):
        from math import cos, sin
        home, bank = self.queued_traces(closing=True)
        receipt = self.cut["walker"]
        self.cut["transfer"]["entity"] = 1003
        # The first six positions use the original straight fixture to within 1 mm.
        headings = [1.0 + i/10000 for i in range(48)]
        receipt.update(at_ms=16.1, close_tick=13, close_entity=1003, distinct=True,
                       headings=headings, intermediate=[])
        images = {2: receipt["captured"], 4: receipt["boundary"],
                  6: receipt["committed"]["image"], 48: receipt["drained"]}
        for seq in range(8, 48, 2):
            images[seq] = dict(receipt["drained"], tick=10+(seq-1)//2, confirmedApplied=str(seq))
            receipt["intermediate"].append(images[seq])
        for seq, image in images.items():
            half = headings[seq-1]/2
            image["rotation"] = [0, sin(half), 0, cos(half)]
            image["pending"] = [f"  1: 0x3f800000\n  3: 0x{struct.pack('>f', v).hex()}\n" for v in headings[seq:]]
        check = CHECK["queued_history"]
        check(self.cut, "1004", home, bank, 16.5)
        for seq in range(2, 48, 2):
            pending = images[seq]["pending"]
            pending[:2] = reversed(pending[:2])
            with self.subTest(applied=seq), self.assertRaisesRegex(ValueError, f"checkpoint mismatch after step {seq}$"):
                check(self.cut, "1004", home, bank, 16.5)
            pending[:2] = reversed(pending[:2])
        rotation = images[8]["rotation"]
        images[8]["rotation"] = images[10]["rotation"]
        with self.assertRaisesRegex(ValueError, "rotation after step 8"):
            check(self.cut, "1004", home, bank, 16.5)
        images[8]["rotation"] = [-component for component in rotation]
        check(self.cut, "1004", home, bank, 16.5)
        receipt["intermediate"].pop()
        with self.assertRaisesRegex(ValueError, "incomplete per-tick"):
            check(self.cut, "1004", home, bank, 16.5)
        headings[-1] = headings[-2]
        with self.assertRaisesRegex(ValueError, "duplicate offered"):
            check(self.cut, "1004", home, bank, 16.5)

    def test_preloaded_steps_cross_once_and_match_every_checkpoint(self):
        home, bank = self.queued_traces()
        receipt = self.cut["walker"]
        command = receipt["boundary"]["pending"][0]
        check = CHECK["queued_history"]
        self.assertEqual(len(check(self.cut, "1004", home, bank, 80)), 48)
        key = "1004", 5
        with self.assertRaisesRegex(ValueError, "simulator"):
            check(self.cut, "1004", {**home, key:bank[key]}, bank, 80)
        with self.assertRaisesRegex(ValueError, "simulator"):
            check(self.cut, "1004", home, {k:v for k,v in bank.items() if k != key}, 80)
        with self.assertRaisesRegex(ValueError, "queued step"):
            check(self.cut, "1004", home, {**bank, key:bank["1004", 7]}, 80)
        receipt["boundary"]["pending"][0] = command.replace("3f80", "3f00")
        with self.assertRaisesRegex(ValueError, "checkpoint mismatch"):
            check(self.cut, "1004", home, bank, 80)

    def test_retained_actor_cannot_move_on_home_or_before_commit(self):
        peer = {("1004", 48): (250, 40, "Closed", [1, 0, 2])}
        self.final["image"] = dict(self.final["image"], confirmedApplied="48")
        measure = CHECK["walker_history"]
        measure(self.cut, "1004", False, {}, peer)
        for home, remote in ((peer, peer), (peer, {}), ({}, {("1004", 48): (30, 11, "Closed", [])})):
            with self.assertRaises(ValueError):
                measure(self.cut, "1004", False, home, remote)
        with self.assertRaisesRegex(ValueError, "checkpoint disagrees"):
            measure(self.cut, "1004", False, {}, {("1004", 48): (250, 40, "Closed", [1, 0, 3])})
        self.final["owner"] = "courtyard"
        with self.assertRaises(ValueError):
            measure(self.cut, "1004", False, {}, peer)

    def test_replacement_follows_last_confirmation(self):
        self.final.update(phase="ended", ended_tick=43, regions=dict(courtyard=50, bank=50), reason="original player left the source region")
        fresh = {("1006", 1): (240, 48, "Closed", [])}
        measure = CHECK["walker_history"]
        measure(self.cut, "1004", True, fresh, {})
        for old in (fresh, {("1004", 1): (240, 48, "Closed", [])}):
            with self.assertRaises(ValueError):
                measure(self.cut, "1004", True, fresh, old)
        self.final["ended_tick"] = 44
        with self.assertRaises(ValueError):
            measure(self.cut, "1004", True, fresh, {})

    def test_two_substeps_per_transferred_tick_and_visible_tail(self):
        service = CHECK["transferred_service"]
        rows = [(n, dict(stage='"applied"', first=n, last=n, pending=48-n, tick=12+(n-1)//2))
                for n in range(1, 49)]
        observed, applied = service(rows, 12)
        self.assertEqual((observed[48], applied[48]), (1, 48))
        for bad in (rows[1:], rows[:-1], [rows[0], rows[0], *rows[2:]],
                    [(1, dict(rows[0][1], pending=23)), *rows[1:]]):
            with self.assertRaises(ValueError):
                service(bad, 12)
