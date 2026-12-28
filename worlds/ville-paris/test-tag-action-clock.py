# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Controls for the free-running regional action clock audit."""

from pathlib import Path
import json
import runpy
from itertools import combinations_with_replacement, product
import unittest
from tempfile import TemporaryDirectory

AUDIT = runpy.run_path(str(Path(__file__).with_name("check-tag-action-clock.py")))


LINKED = runpy.run_path(str(Path(__file__).with_name("check-tag-linked-clock.py")))


def fixture(sweep=False):
    # Keep logical time separate from the sortable event timestamps.
    period = 33_333 if sweep else 1000
    timeline = [(n, period*n, n*33_333_333) for n in range(1, 810)]
    rows, receipts = [], []
    sequences = [0, 0]
    view = 1
    schedule = [(wait, 0) for wait in (4, 5, 6, 7, 6, 5)]
    if sweep:
        schedule = list(zip([5, 4]*10, [0, 36, 4, 32, 6, 30, 8, 28, 16, 20, 20, 16, 28, 8, 30, 6, 32, 4, 36, 0]))
    for wait, offset in schedule:
        for group in ((0,), (0, 1), (0, 1), (1,)):
            trigger = view + wait
            ready = trigger*period+10
            start = ready + offset*1000
            tick = trigger + 1 + (offset >= 32)
            for player in group:
                sequences[player] += 1
                common = dict(request=700+len(rows), actor=player+1, principal=str(player), session=player+5,
                              sequence=sequences[player], view_tick=view)
                expired = tick-view > 6
                reason = "view tick expired" if expired else ""
                result = [] if expired else [8, 1, 16, 2-player]
                receipts.append(dict(common, trigger_tick=trigger, trigger_us=start,
                                     received_us=tick*period+100, result=result, reason=reason))
                if sweep:
                    receipts[-1].update(offset_ms=offset, ready_us=ready)
                rows.append(dict(common, gateway_to_region_monotonic_us=950, gateway_unix_us=start+10,
                                 region_unix_us=tick*period-(2030 if sweep else 30), lookup_unix_us=tick*period+10+player,
                                 recorded_unix_us=tick*period+20, reply_queued_unix_us=tick*period+30,
                                 adjudication_tick=tick, frame_ns=view*33_333_333, decision_ns=tick*33_333_333,
                                 age_ns=(tick-view)*33_333_333, durable_result=result, reason=reason,
                                 status="Rejected" if expired else "Ok",
                                 eviction=dict(tick=view+7, over_window=True) if expired else None))
            view += 10
    return rows, {"live": receipts, "dispatch_sweep": sweep}, timeline


class SharedDeadline(unittest.TestCase):
    replay = runpy.run_path(str(Path(__file__).with_name("replay-tag-cutoff.py")))

    def test_bounds_agree_with_joint_enumeration(self):
        intervals = list(combinations_with_replacement(range(3), 2))
        for a, b, d in product(intervals, repeat=3):
            for hold, old_a, old_b in product((False, True), repeat=3):
                expected = set()
                for stamp in range(d[0], d[1]+1):
                    choices = []
                    for (lo, hi), old in ((a, old_a), (b, old_b)):
                        choices.append({hold and old or t < stamp or (t == stamp and tie)
                                        for t in range(lo, hi+1) for tie in (True, False)})
                    expected.update(product(*choices))
                got = self.replay["outcomes"]([a, b], [old_a, old_b], d, hold)
                self.assertEqual(set(got), expected)

    def test_holding_inbox_recovers_late_request_without_deferring_previous_one(self):
        pair = dict(receiver="B", releases=[[100, 102], [200, 201]],
                    B=dict(extra_ticks=1, status="Rejected", enqueue_us=[115,116], cutoff_unix_us=[108,109]),
                    R=dict(extra_ticks=0, status="Ok", enqueue_us=[113,114], cutoff_unix_us=[117,118]))
        sweep = self.replay["sweep"]
        self.assertEqual(sweep([pair], 0, False)["deferred"], [1, 1])
        self.assertEqual(sweep([pair], 0, True)["split"], [1, 1])
        self.assertEqual(sweep([pair], 14, True)["split"], [0, 1])
        actual = sweep([pair], 17, True)
        self.assertEqual(actual["resolved"], [1, 1])
        self.assertEqual(actual["recovered"], [1, 1])
        self.assertEqual(actual["additional_wait_p95_us"], [8, 11])
        with self.assertRaises(AssertionError):
            sweep([pair], 98, True)
        pair["B"]["enqueue_us"] = [109, 110]
        with self.assertRaises(AssertionError):
            sweep([pair], 17, True)


class WalkOfferReplay(unittest.TestCase):
    plan = runpy.run_path(str(Path(__file__).with_name("walk-offer-replay.py")))

    def test_published_backlog_preserves_intervening_messages_and_charges_empty_scans(self):
        rows = [dict(kind="welcome", first=100),
                dict(kind="display", tick=100, applied_us=1, walk_ready=[2, 0],
                     walk_send_us=[3, 5], sent_steps=[1, 1, 24]),
                dict(kind="display", tick=103, applied_us=10, walk_ready=[12, 2],
                     walk_send_us=[13, 15], sent_steps=[1, 1, 24]),
                dict(kind="other", sdk_stream_us=[6, 8, 9, 10, 17], read_us=18, applied_us=20),
                dict(kind="state", tick=103, acks=[[1, 4]], sdk_datagram_us=[10, 11, 25], read_us=26,
                     applied_us=30, walk_ack_us=33),
                dict(kind="end", actor=1)]
        options = self.plan["candidates"](rows, 0)
        def replay(depth):
            prefixes = self.plan["ready_prefixes"](rows, options, [0, 1])
            return self.plan["ready_slots"](prefixes, options, depth)[1]
        for depth, cost, through in ((0, 0, 24), (1, 5, 24), (2, 18, 28), (8, 18, 28)):
            offer = replay(depth)
            self.assertEqual((offer["waited_us"], offer["through"], offer["at"]), (cost, through, 13+cost))
        prefixes = self.plan["ready_prefixes"](rows, options, [0, 1])
        for depth, reason, through in ((1, "busy", 24), (2, "advanced", 28)):
            offer = self.plan["ready_slots"](prefixes, options, depth, skip_busy=True)[1]
            self.assertEqual((offer["reason"], offer["through"]), (reason, through))
        rows[2]["walk_ready"] = [12, 1]
        self.assertEqual(replay(8)["reason"], "exhausted")
        rows[2]["walk_ready"] = [12, 2]
        rows[4]["sdk_datagram_us"][1] = 14
        with self.assertRaisesRegex(ValueError, "SDK timestamps"):
            replay(2)
        rows[2]["walk_ready"] = [14, 2]
        with self.assertRaisesRegex(ValueError, "invalid published"):
            replay(2)

    def test_backlog_never_crosses_another_slot(self):
        rows = [dict(kind="welcome", first=100),
                dict(kind="display", tick=100, applied_us=1, walk_ready=[2, 0],
                     walk_send_us=[3, 5], sent_steps=[1, 1, 24]),
                dict(kind="display", tick=103, applied_us=10, walk_ready=[12, 2],
                     walk_send_us=[13, 15], sent_steps=[1, 1, 24]),
                dict(kind="state", tick=146, acks=[[1, 8]], sdk_datagram_us=[10, 11, 25], read_us=26,
                     applied_us=30, walk_ack_us=33, walk_ready=[34, 1], walk_send_us=[35, 40],
                     sent_steps=[1, 9, 32]),
                dict(kind="end", actor=1)]
        options = self.plan["candidates"](rows, 0)
        def replay():
            prefixes = self.plan["ready_prefixes"](rows, options, [0, 1, 2])
            return self.plan["ready_slots"](prefixes, options, 8)
        offers = replay()
        self.assertEqual([o["through"] for o in offers], [24, 24, 32])
        self.assertEqual(offers[1]["reason"], "next slot")
        rows[3]["walk_ready"] = [34, 0]
        with self.assertRaisesRegex(ValueError, "invalid published"):
            replay()

    def test_reserved_display_wait_uses_same_tick_only_and_expires_on_ties(self):
        def replay(events, wait=10):
            rows = [dict(kind="welcome", first=100),
                    dict(kind="display", tick=100, applied_us=1, sent_steps=[1, 1, 24]),
                    dict(kind="state", tick=102, applied_us=10, acks=[[1, 4]]),
                    dict(kind="display", tick=103, applied_us=20, sent_steps=[1, 5, 28]),
                    *(dict(kind="state", tick=t, applied_us=at, acks=[[1, ack]]) for t, at, ack in events),
                    dict(kind="display", tick=106, applied_us=35, sent_steps=[1, 7, 30]),
                    dict(kind="end", actor=1)]
            opts = self.plan["candidates"](rows, 0)
            indices = [j for j, o in enumerate(opts) if o["source"] == "display"]
            result = self.plan["wait_slots"](rows, opts, indices, wait)
            self.assertEqual(len(result), 3)
            self.assertEqual(result[0]["at"], 1)
            self.assertEqual(result[-1]["at"], 35+wait)
            return result[1]

        for events, wait, reason, through, at in (
                ([(103, 27, 6)], 10, "advanced", 30, 27),
                ([(103, 30, 6)], 10, "timeout", 28, 30),
                ([(103, 33, 6)], 10, "timeout", 28, 30),
                ([(103, 26, 4)], 10, "unchanged", 28, 26),
                ([(104, 26, 8), (103, 27, 6)], 10, "overtaken", 28, 26),
                ([], 10, "timeout", 28, 30),
                ([], 20, "next slot", 28, 35),
                ([], 0, "immediate", 28, 20)):
            with self.subTest(reason=reason, events=events):
                offer = replay(events, wait)
                self.assertEqual((offer["reason"], offer["through"], offer["at"]), (reason, through, at))

    def test_wait_keeps_first_and_complete_slots_and_rejects_late_service(self):
        rows = [dict(kind="welcome", first=0),
                dict(kind="display", tick=0, applied_us=1, sent_steps=[1, 1, 24]),
                dict(kind="state", tick=2, applied_us=10, acks=[[1, 4]]),
                dict(kind="display", tick=3, applied_us=20, sent_steps=[1, 5, 28]),
                dict(kind="end", actor=1)]
        opts = self.plan["candidates"](rows, 0)
        plan = self.plan["wait_trial"](rows, opts, [0, 2], 10, {25: 29}, 28, {}, None, [])
        self.assertEqual(plan["unsupported"], 2)
        opts[2].update(ack=168, through=192)
        self.assertEqual(self.plan["wait_slots"](rows, opts, [0, 2], 10)[1]["at"], 20)

    def test_distinct_receipts_match_exhaustive_assignments(self):
        match = self.plan["distinct_receipts"]
        subsets = [[n for n in range(3) if mask & (1 << n)] for mask in range(8)]
        for groups in product(subsets, repeat=3):
            self.assertEqual(match(groups), any(len(set(path)) == 3 for path in product(*groups)))
        self.assertFalse(match([[1], [1]]))
        self.assertTrue(match([[1, 2], [1]]))

    def repeated_display(self, start=20):
        return [dict(kind="welcome", first=100, last=219),
                dict(kind="display", tick=100, applied_us=9, sent_steps=[8, 1, 24], walk_send_us=[10, 11]),
                dict(kind="display", tick=103, applied_us=start-1, sent_steps=[8, 1, 24],
                     walk_send_us=[start, start+1]),
                dict(kind="state", tick=102, applied_us=start+2, walk_ack_us=start+3, acks=[[8, 4]]),
                dict(kind="end", actor=8)]

    def test_repeat_wait_keeps_retries_and_timeout_wins_ties(self):
        replay = self.plan["repeat_slots"]
        rows = self.repeated_display()
        for wait, reason, through in ((0, "immediate", 24), (3, "timeout", 24), (4, "advanced", 28)):
            first, retry = replay(rows, wait)
            self.assertEqual((first["at"], retry["reason"], retry["through"]), (10, reason, through))
        rows[3].update(acks=[[7, 4]])
        self.assertEqual(replay(rows, 4)[1]["reason"], "timeout")
        rows.insert(-1, dict(kind="display", tick=106, applied_us=28, sent_steps=[8, 1, 24], walk_send_us=[30, 31]))
        self.assertEqual(replay(rows, 10)[1]["reason"], "next slot")
        self.assertEqual(replay(rows, 10)[2]["at"], 40)
        rows[-2]["tick"] = 105
        with self.assertRaises(ValueError):
            replay(rows, 10)

    def test_compressed_retry_never_waits_beyond_one_tick(self):
        replay = self.plan["repeat_slots"]
        for start, reason, at in ((33340, "timeout", 33343), (33343, "immediate", 33343),
                                  (33350, "immediate", 33350)):
            retry = replay(self.repeated_display(start), 10, compressed=True)[1]
            self.assertEqual((retry["reason"], retry["at"]), (reason, at))

    def test_repeat_matching_retains_loss_and_endpoint_ambiguity(self):
        trial = self.plan["repeat_trial"]
        rows = self.repeated_display()
        ticks = [dict(offset=10, step=24, cutoff_us=[36, 37])]
        result = trial(rows, 5, {24: 32}, [(30, 24), (32, 24)], ticks)
        self.assertEqual((result["early"], result["unsupported"]), ([10], []))
        lost = trial(rows, 5, {24: 32}, [(30, 24)], ticks)
        self.assertEqual((lost["early"], lost["unsupported"]), ([], [24]))
        with self.assertRaises(ValueError):
            trial(rows, 5, {}, [(15, 24), (16, 24)], ticks)

    def test_gateway_shift_keeps_ambiguity_and_missing_packets(self):
        evaluate = self.plan["gateway_support"]
        rows = [dict(sent_steps=[1, 1, 24], walk_send_us=[at, at+1]) for at in (0, 10, 30)]
        offers = [dict(waited_us=wait, through=n, reason="timeout") for wait, n in ((0, 24), (5, 26), (0, 30))]
        stalls = [dict(step=24, deadline_us=[25, 25])]
        report = evaluate(rows, offers, [(20, 24)], {24: 24, 25: 25, 27: 50}, stalls)
        self.assertEqual(report, dict(all_candidates=[24, 25, 27], any_candidate=[27], early=[], possible=[24], timeout_margin=None))
        with self.assertRaisesRegex(ValueError, "unmatched"):
            evaluate(rows, offers, [(20, 30)], {}, [])

    def test_timeout_penalty_uses_the_best_remaining_covering_group(self):
        rows = [dict(sent_steps=[1, 1, n], walk_send_us=[1, 2]) for n in (24, 24, 28, 30)]
        offers = [dict(through=n, reason="timeout" if wait else "immediate", waited_us=wait)
                  for n, wait in ((24, 1), (26, 4), (28, 2), (30, 0))]
        evaluate = self.plan["gateway_support"]
        arrivals = [(10, 24), (10, 28), (20, 30)]
        result = evaluate(rows, offers, arrivals, {24: 15, 25: 20}, [])
        self.assertEqual(result["timeout_margin"], dict(us=3, step=24))
        self.assertIsNone(evaluate(rows, offers, arrivals, {24: 20}, [])["timeout_margin"])
        self.assertEqual(evaluate(rows, offers, arrivals, {24: 12}, [])["timeout_margin"], dict(us=0, step=24))

    def test_candidate_order_stale_ack_and_last_tick(self):
        rows = [dict(kind="welcome", first=100), dict(kind="display", tick=100, applied_us=1),
                dict(kind="display", tick=116, applied_us=2, sent_steps=[1, 1, 24]),
                dict(kind="state", tick=139, acks=[[1, 10]], applied_us=3),
                dict(kind="display", tick=141, applied_us=4),
                dict(kind="state", tick=141, acks=[[1, 12]], applied_us=5),
                dict(kind="state", tick=140, acks=[[1, 11]], applied_us=6),
                dict(kind="state", tick=142, acks=[[1, 14]], applied_us=7),
                dict(kind="state", tick=220, acks=[[1, 16]], applied_us=8),
                dict(kind="display", tick=219, applied_us=9), dict(kind="end", actor=1)]
        choices = self.plan["candidates"](rows, 16)
        self.assertEqual([(o["offset"], o["ack"], o["shared"]) for o in choices],
                         [(16, 0, True), (39, 10, False), (41, 10, True), (41, 12, False),
                          (42, 14, True), (119, 16, True)])

    def test_walk_fifo_retains_first_values_and_rejects_gaps_and_excess_history(self):
        arrivals = {10: [(0, 24), (25, 49), (24, 48), (0, 24)], 11: [(32, 54)], 13: [(30, 54)]}
        heads = self.plan["walk_fifo"](arrivals, 10, 14)
        self.assertEqual(list(heads.values()), [(2, 48), (4, 48), (6, 48), (8, 54), (10, 54)])
        with self.assertRaises(ValueError):
            self.plan["walk_fifo"]({1: [(0, 25)]}, 1, 2)

    def test_continuation_keeps_prefix_and_spacing_and_checks_deadlines(self):
        plan = self.plan["walk_continuation"]
        opts = [dict(offset=t, ack=a, through=a+24, at=t, shared=shared)
                for t, a, shared in ((16, 0, True), (37, 20, True), (39, 22, True),
                                     (40, 24, False), (41, 24, True))]
        bounds = {1: 18, 25: 39, 45: 42}
        self.assertIsNone(plan(opts, [0, 1], 48, bounds, 2, "shared"))
        self.assertEqual(plan(opts, [0, 1], 48, bounds, 2, "expanded"), opts[:2]+[opts[3]])
        self.assertIsNone(plan(opts, [0, 1], 48, bounds, 3, "expanded"))
        self.assertIsNone(plan(opts, [0, 2], 48, {}, 0, "expanded"))

    def test_receipt_assignment_retains_unmatched_packets_and_reordering(self):
        batches = [dict(applied_us=t, offset=i, source="display", through=24, send_us=[t+1, t+2])
                   for i, t in enumerate([10, 20, 30])]
        assign = self.plan["delivery_maps"]
        maps = list(assign(batches, [(4, 24), (5, 24)], [(25, 24), (35, 24)]))
        self.assertEqual(len(maps), 4)
        self.assertTrue(all(list(m.values()).count(None) == 1 for m in maps))
        self.assertTrue(any(list(m.values()) == [(5, 35, 1), (4, 25, 0), None] for m in maps))
        self.assertEqual(list(assign(batches, [(4, 24)], [(10, 24)])), [])
        with self.assertRaisesRegex(ValueError, "ambiguous receipt key"):
            list(assign(batches*2, [], []))

    def test_extra_state_preserves_the_anchor_and_reserves_all_future_slots(self):
        trigger = self.plan["extra_state_trigger"]
        anchor = dict(offset=46, through=72)
        candidate = dict(source="state", shared=True, offset=48, through=84)
        self.assertFalse(trigger([anchor], candidate.copy(), 0))
        self.assertFalse(trigger([anchor], dict(candidate, through=82), 12))
        self.assertFalse(trigger([anchor], dict(candidate, source="display"), 12))
        self.assertFalse(trigger([anchor]*16, candidate.copy(), 12))
        self.assertTrue(trigger([anchor]*15, candidate, 12))
        self.assertTrue(candidate["extra"])
        next_offer = dict(candidate, offset=49, through=86)
        next_offer.pop("extra")
        self.assertTrue(trigger([anchor, candidate], next_offer, 12))
        self.assertNotIn("extra", next_offer)

    def test_measured_admissions_recompute_feedback_even_if_a_later_packet_arrives_first(self):
        rows = [dict(kind="welcome", first=100),
                dict(kind="display", tick=100, applied_us=1, sent_steps=[8, 1, 24]),
                dict(kind="display", tick=103, applied_us=12),
                dict(kind="state", tick=101, prepared_us=21, read_us=22, applied_us=23, acks=[[8, 0]]),
                dict(kind="display", tick=106, applied_us=24), dict(kind="end", actor=8)]
        polls = {100+i: (10*i+9, 10*i+10) for i in range(5)}
        def replay(arrivals):
            return self.plan["feedback_walk"](rows, 0, polls, 104, 3, 0,
                                              delivery=lambda o: arrivals[o["offset"]])
        offers, history, samples = replay({0: (103, 37, 1), 3: (101, 19, 0), 6: None})
        self.assertEqual(samples, [(1, 0, 2)])
        self.assertEqual(offers[-1]["through"], 26)
        self.assertEqual(history[104], (8, 24))
        with self.assertRaisesRegex(ValueError, "invalid measured walk admission"):
            replay({0: (100, 11, 0)})

    def test_hint_uses_sampled_tail_without_modifying_ack_or_skipping_a_loss(self):
        rows = [dict(kind="welcome", first=100),
                dict(kind="display", tick=100, applied_us=1, sent_steps=[8, 1, 24]),
                dict(kind="state", tick=100, prepared_us=11, read_us=12, applied_us=13, acks=[[8, 2]]),
                dict(kind="display", tick=103, applied_us=14),
                dict(kind="state", tick=101, prepared_us=21, read_us=22, applied_us=23, acks=[[8, 4]]),
                dict(kind="state", tick=100, prepared_us=11, read_us=24, applied_us=25, acks=[[8, 2]]),
                dict(kind="display", tick=106, applied_us=26), dict(kind="end", actor=8)]
        polls = {100+i: (10*i+9, 10*i+10) for i in range(40)}
        def run(limit, drop=None):
            return self.plan["feedback_walk"](rows, 0, polls, 139, 3, 0, hint=limit, drop=drop)
        offers, history, samples = run(24)
        self.assertEqual([(o["ack"], o["base"], o["through"]) for o in offers],
                         [(0, 0, 24), (2, 24, 48), (4, 28, 52)])
        self.assertEqual(history[102], (6, 52))
        self.assertEqual(samples, [(0, 2, 2), (1, 4, 4), (0, 2, 2)])
        retry, history, _ = run(24, 1)
        self.assertEqual((retry[-1]["base"], retry[-1]["through"], history[139]), (24, 48, (48, 48)))
        bounded, _, _ = run(2)
        self.assertEqual([o["base"] for o in bounded], [0, 4, 6])
        with self.assertRaisesRegex(ValueError, "hint limit"):
            run(25)

    def test_missing_or_stale_hint_falls_back_to_applied_even_after_a_long_offer(self):
        base = self.plan["hint_base"]
        for advice in (None, (5, 6, 24), (6, 4, 24), (6, 6, 5), (6, 6, 55), (6, 6, None)):
            self.assertEqual(base(6, 6, advice, 16), 6)
        self.assertEqual(base(6, 6, (6, 6, 24), 16), 22)
        rows = [dict(kind="welcome", first=0),
                dict(kind="display", tick=0, applied_us=1, sent_steps=[8, 1, 24]),
                dict(kind="state", tick=0, prepared_us=11, read_us=12, applied_us=13, acks=[[8, 2]]),
                dict(kind="display", tick=3, applied_us=14),
                dict(kind="state", tick=1, prepared_us=21, read_us=22, applied_us=23, acks=[[8, 4]]),
                dict(kind="display", tick=6, applied_us=24),
                dict(kind="state", tick=16, prepared_us=171, read_us=172, applied_us=173, acks=[[8, 34]]),
                dict(kind="display", tick=17, applied_us=174), dict(kind="end", actor=8)]
        polls = {i: (10*i+9, 10*i+10) for i in range(20)}
        for fallback in (None, (0, 2, 24)):
            offers, _, _ = self.plan["feedback_walk"](
                rows, 0, polls, 19, 3, 0, hint=16,
                advisory=lambda t, h, tail: fallback if t == 1 else (t, h, tail))
            self.assertEqual([o["through"] for o in offers[:3]], [24, 42, 28])
            self.assertEqual(offers[-1]["ack"], 34)

    def test_hint_does_not_read_an_arrival_between_state_and_display(self):
        rows = [dict(kind="welcome", first=0),
                dict(kind="display", tick=0, applied_us=1, sent_steps=[8, 1, 24]),
                dict(kind="state", tick=0, prepared_us=11, read_us=12, applied_us=13, acks=[[8, 0]]),
                dict(kind="display", tick=3, applied_us=25), dict(kind="end", actor=8)]
        polls = {t: (10*t+9, 10*t+10) for t in range(6)}
        offers, history, _ = self.plan["feedback_walk"](rows, 0, polls, 5, 3, 15, hint=24)
        self.assertEqual(history[1], (2, 24))
        self.assertEqual(offers[-1]["base"], 0)

    def test_queue_hint_reassigns_transport_by_ordinal_and_drops_excess(self):
        rows = [dict(kind="welcome", first=0),
                dict(kind="display", tick=0, applied_us=1, sent_steps=[8, 1, 24]),
                dict(kind="state", tick=0, prepared_us=11, read_us=12, applied_us=13, acks=[[8, 2]]),
                dict(kind="display", tick=3, applied_us=30),
                dict(kind="state", tick=40, prepared_us=411, read_us=412, applied_us=413, acks=[[8, 26]]),
                dict(kind="state", tick=43, prepared_us=441, read_us=442, applied_us=443, acks=[[8, 26]]),
                dict(kind="display", tick=46, applied_us=461), dict(kind="end", actor=8)]
        polls = {i: (10*i+9, 10*i+10) for i in range(120)}
        slots = self.plan["walk_fifo"]({0: [(0, 24)], 38: [(2, 26)], 47: [(26, 50)]}, 0, 119)
        batches = [dict(source=kind, offset=tick, applied_us=at, send_us=[at+1, at+2], ack=ack, through=ack+24)
                   for kind, tick, at, ack in (("display", 0, 1, 0), ("display", 3, 30, 2),
                                               ("state", 40, 413, 26), ("display", 46, 461, 26))]
        import io
        import json
        cases = io.StringIO()
        report = self.plan["queue_trials"](rows, 0, polls, slots, batches, [(0, 24), (38, 26), (47, 50)],
                                           [(5, 24), (385, 26), (475, 50)], hint_cases=cases)["hints"]
        captured = [json.loads(line) for line in cases.getvalue().splitlines()]
        self.assertEqual(len(captured), 32)  # Two assignments of the delivered offer through 50.
        self.assertEqual({c["limit"] for c in captured}, {8, 16})
        self.assertTrue(all(c["arrivals"][0] == [0, 0] for c in captured))
        self.assertEqual(report["8_ordinal30"]["measured_losses"], [1, 1])
        self.assertEqual(report["0_ordinal"]["applied_at_close"], [50, 50])
        # Packet three was lost. Packet four moves to State 43, then display 46 has no ordinal left.
        self.assertEqual(report["8_ordinal"]["measured_losses"], [1, 1])
        self.assertEqual(report["8_ordinal"]["new_sends"], [1, 1])
        self.assertEqual(report["8_ordinal"]["packets"], [5, 5])
        self.assertEqual(report["8_ordinal"]["applied_at_close"], [58, 58])
        self.assertEqual(report["8_drop"]["acknowledged"], [34, 34])

    def test_advance_one_admission_preserves_send_cutoff_and_recomputes_state(self):
        rows = [dict(kind="welcome", first=0),
                dict(kind="display", tick=29, applied_us=280, sent_steps=[8, 1, 24]),
                dict(kind="state", tick=39, prepared_us=393, read_us=394, applied_us=395, acks=[[8, 22]]),
                dict(kind="display", tick=40, applied_us=402),
                dict(kind="state", tick=42, prepared_us=423, read_us=424, applied_us=425, acks=[[8, 24]]),
                dict(kind="end", actor=8)]
        polls = {i: (10*i, 10*i+1) for i in range(120)}
        slots = self.plan["walk_fifo"]({29: [(0, 24)], 44: [(22, 46)]}, 29, 119)
        batches = [dict(source="display", offset=29, applied_us=280, send_us=[281, 282], ack=0, through=24),
                   dict(source="display", offset=40, applied_us=402, send_us=[403, 410], ack=22, through=46)]
        def run():
            return self.plan["queue_trials"](rows, 0, polls, slots, batches, [(29, 24), (44, 46)],
                                              [(285, 24), (435, 46)])
        result = run()
        self.assertEqual(result["final_decision"], dict(offset=40, state=39, ack=22, missing=146))
        self.assertEqual(result["idle"][0]["candidates"], [])
        trial = result["idle"][1]["candidates"][0]
        self.assertEqual((trial["gain"], trial["acknowledged"], trial["budget_us"]), ([2, 2], [26, 26], 9))
        self.assertEqual(result["idle"][-1]["deficit"], 122)
        self.assertFalse(result["idle"][-1]["recoverable"])
        rows[-2]["acks"] = [[8, 26]]
        with self.assertRaisesRegex(ValueError, "queue trial control mismatch"):
            run()

    def test_shift_multiple_arrivals_respects_poll_and_transfer_boundaries(self):
        starts = [i*1000 for i in range(120)]
        observed = {0: (139, 38500, 0), 1: (143, 42500, 1), 2: (146, 45500, 2), 3: None}
        finishes = {0: 36000, 1: 37000, 2: 41000, 3: 42000}
        shift = self.plan["earlier_admissions"]
        changed = shift(observed, finishes, starts, 100, 8000)
        self.assertEqual(changed, {0: observed[0], 1: (141, 40999, 1), 2: (142, 41000, 2), 3: None})
        self.assertEqual(shift(observed, finishes, starts, 100, 8000, 5000), observed)
        self.assertEqual(shift(observed, finishes, starts, 100, 8000, 3000)[2], (145, 44000, 2))

    def test_queue_deadline_includes_trigger_but_ignores_stale_and_foreign_states(self):
        rows = [dict(kind="welcome", first=100),
                dict(kind="state", tick=107, applied_us=10, acks=[[8, 8]]),
                dict(kind="state", tick=106, applied_us=11, acks=[[8, 6]]),
                dict(kind="state", tick=109, applied_us=12, acks=[[9, 10]]),
                dict(kind="display", tick=110, applied_us=13), dict(kind="end", actor=8)]
        deadlines = self.plan["queue_deadlines"](rows)
        self.assertEqual(deadlines[10, 7, "state"], 107)
        self.assertEqual(deadlines[13, 10, "display"], 107)

    def test_advance_prices_only_new_state_sends_at_crossing(self):
        rows = [dict(kind="welcome", first=0),
                dict(kind="display", tick=29, applied_us=280000, sent_steps=[8, 1, 24]),
                dict(kind="state", tick=40, prepared_us=400003, read_us=400004, applied_us=400005, acks=[[8, 24]]),
                dict(kind="state", tick=48, prepared_us=480003, read_us=480004, applied_us=480005, acks=[[8, 24]]),
                dict(kind="state", tick=54, prepared_us=540003, read_us=540004, applied_us=540005, acks=[[8, 32]]),
                dict(kind="end", actor=8)]
        polls = {i: (10000*i, 10000*i+1) for i in range(120)}
        slots = self.plan["walk_fifo"]({29: [(0, 24)], 51: [(24, 48)]}, 29, 119)
        batches = [dict(source="display", offset=29, applied_us=280000, send_us=[280001, 280002], ack=0, through=24),
                   dict(source="state", offset=40, applied_us=400005, send_us=[400006, 400007], ack=24, through=48),
                   dict(source="state", offset=54, applied_us=540005, send_us=[540006, 540007], ack=32, through=56)]
        result = self.plan["queue_trials"](rows, 0, polls, slots, batches, [(29, 24), (51, 48)],
                                           [(285000, 24), (505000, 48)])
        sweep = result["sweep"]
        self.assertEqual(len(sweep), 30)
        self.assertEqual(sweep["30000_40000"]["new_sends"], [1, 1])
        self.assertEqual(sweep["30000_40000"]["sample"], [54, 54])
        self.assertEqual(sweep["30000_40000"]["missing"], [130, 130])
        crossing = next(g for g in result["idle"] if g["deficit"])
        self.assertEqual((crossing["offset"], crossing["deficit"]), (48, 2))
        trial = crossing["candidates"][0]
        self.assertEqual(trial["changed_slots"], 1)
        self.assertEqual(trial["new_sends_required"], 1)
        self.assertEqual(trial["acknowledged"], [])
        self.assertEqual(set(trial["priced"]), {"30000", "40000", "50000"})
        for item in trial["priced"].values():
            self.assertEqual((item["gain"], item["at_close"], item["acknowledged"]), ([2, 2], [50, 50], [38, 38]))

        # Without the receipt at 54 the new send at 48 becomes the final decision.
        del rows[-2]
        shorter = self.plan["queue_trials"](rows, 0, polls, slots, batches[:2], [(29, 24), (51, 48)],
                                            [(285000, 24), (505000, 48)])
        self.assertEqual(shorter["final_decision"]["state"], 40)
        changed = shorter["sweep"]["30000_40000"]
        self.assertEqual((changed["decision"], changed["sample"], changed["missing"]),
                         ([48, 48], [48, 48], [142, 142]))

    def test_feedback_samples_missing_stale_and_post_window_states(self):
        rows = [dict(kind="welcome", first=100),
                dict(kind="display", tick=100, applied_us=10, sent_steps=[8, 1, 24]),
                dict(kind="state", tick=101, prepared_us=21, read_us=22, applied_us=23, acks=[[9, 8]]),
                dict(kind="display", tick=103, applied_us=24),
                dict(kind="state", tick=103, prepared_us=41, read_us=55, applied_us=56, acks=[[8, 0]]),
                dict(kind="state", tick=102, prepared_us=31, read_us=57, applied_us=58, acks=[[8, 6]]),
                dict(kind="display", tick=106, applied_us=61),
                dict(kind="state", tick=220, prepared_us=1211, read_us=1212, applied_us=1213, acks=[[8, 192]]),
                dict(kind="end", actor=8)]
        polls = {100+i: (10*i+9, 10*i+10) for i in range(121)}
        offers, history, samples = self.plan["feedback_walk"](rows, 0, polls, 220, 3, 0)
        self.assertEqual(samples, [(3, 0, 8), (2, 6, 6), (120, 192, 32)])
        self.assertEqual([o["ack"] for o in offers], [0, 0, 8])
        self.assertEqual(history[100], (2, 24))
        self.assertEqual(history[220], (32, 32))
        rows[4]["prepared_us"] = 40
        with self.assertRaisesRegex(ValueError, "precedes service"):
            self.plan["feedback_walk"](rows, 0, polls, 220, 3, 0)

    def test_feedback_changes_state_eligibility_and_bounds_service(self):
        rows = [dict(kind="welcome", first=100),
                dict(kind="display", tick=137, applied_us=375, sent_steps=[8, 1, 24]),
                dict(kind="state", tick=138, prepared_us=391, read_us=392, applied_us=393, acks=[[8, 2]]),
                dict(kind="state", tick=140, prepared_us=411, read_us=412, applied_us=413, acks=[[8, 2]]),
                dict(kind="end", actor=8)]
        polls = {100+i: (10*i+9, 10*i+10) for i in range(60)}
        def simulate(spacing, cost):
            return self.plan["feedback_walk"](rows, 37, polls, 159, spacing, cost)
        self.assertEqual([o["through"] for o in simulate(3, 0)[0]], [24, 32])
        self.assertEqual([o["through"] for o in simulate(None, 0)[0]], [24, 28, 32])
        self.assertEqual([o["through"] for o in simulate(3, 40)[0]], [24])
        self.assertEqual(len(simulate(4, 0)[0]), 1)
        with self.assertRaisesRegex(ValueError, "invalid feedback clocks"):
            simulate(3, -1)

    def test_feedback_budget_loss_recomputes_ack_and_counts_dropped_packets(self):
        rows = [dict(kind="welcome", first=100),
                dict(kind="display", tick=100, applied_us=1, sent_steps=[8, 1, 24])]
        polls = {100+i: (50000*i+49999, 50000*i+50000) for i in range(120)}
        for t, (_, close) in polls.items():
            rows.append(dict(kind="state", tick=t, prepared_us=close+1, read_us=close+2,
                             applied_us=close+3, acks=[[8, 0]]))
            rows.append(dict(kind="display", tick=t, applied_us=close+4))
        rows.append(dict(kind="end", actor=8))
        slots = {t: (min(192, (t-99)*2), 0) for t in polls}
        runs = self.plan["feedback_budget"](rows, 0, polls, slots, 40000)
        self.assertEqual(runs["unrestricted"]["packets"], 85)
        self.assertEqual(runs["cap_only"]["packets"], 40)
        self.assertLess(runs["cap_only"]["acknowledged"], 192)
        self.assertEqual(runs["both"], runs["spacing_only"])
        self.assertEqual(runs["both"]["acknowledged"], 192)
        for mode, run in runs.items():
            self.assertEqual(len(run["losses"]), run["packets"])
            loss = run["losses"][0]
            self.assertEqual(loss["first_miss"], 0)
            if mode not in ("unrestricted", "cap_only", "spacing_only", "both"):
                self.assertEqual(loss["retry"], 1)
                self.assertEqual(loss["acknowledged"], 192)
            else:
                self.assertIsNone(loss["retry"])
                self.assertEqual(loss["packets"], 1)
                self.assertEqual(loss["acknowledged"], 0)
        for mode, gap in (("reserved", 0), ("reserved_spaced", 3)):
            run = runs[mode]
            self.assertEqual(sum(o["through"] == 192 for o in run["offers"]), 2)
            terminal, repeat = run["offers"][-2:]
            self.assertEqual(repeat["offset"]-terminal["offset"], gap)
            loss = run["losses"][-2]
            self.assertEqual(loss["retry"], run["packets"]-1)
            self.assertEqual(loss["acknowledged"], 192)
            self.assertEqual(loss["window"]["next_us"], 1)
            self.assertGreater(loss["window"]["spaced"], 0)
            self.assertNotIn("window", run["losses"][-1])
        compare = runpy.run_path(str(Path(__file__).with_name("compare-mirror-profiles.py")))
        totals = compare["feedback_budget_summary"]([dict(progress=dict(feedback_budget={"40000": runs}))])
        result = totals["40000"]["reserved"]
        self.assertEqual(result["terminal"], dict(reached=1, available=1, spaced=1, retried=1,
                                                  recovered=1, supported=1))
        self.assertEqual(result["always_complete"], 1)
        self.assertEqual(result["robust"], 0)
        self.assertEqual(totals["40000"]["cap_only"]["terminal"]["reached"], 0)
        self.assertEqual(result["loss_stages"]["first"], dict(drops=1, complete=1, missed=1, both=0))
        self.assertEqual(result["loss_stages"]["terminal"]["drops"], 1)
        self.assertEqual(sum(v["drops"] for v in result["loss_stages"].values()), runs["reserved"]["packets"])
        self.assertEqual(totals["40000"]["cap_only"]["loss_stages"]["first"]["drops"], 0)
        for name, _, cap in self.plan["reserved_rules"]():
            run = runs[name]
            self.assertLessEqual(max(l["packets"] for l in run["losses"]), cap)
            if name.endswith("_spaced"):
                offsets = [o["offset"] for o in run["offers"]]
                self.assertTrue(all(b-a >= 3 for a, b in zip(offsets, offsets[1:])))
        self.assertIsNone(runs["both"]["losses"][-1]["retry"])
        self.assertLess(runs["both"]["losses"][-1]["applied"], 192)
        for index in (-1, 1):
            with self.assertRaisesRegex(ValueError, "missing dropped"):
                self.plan["feedback_walk"](rows, 0, polls, 219, 3, 0, cap=1, drop=index)

    def test_early_retry_requires_unacknowledged_first_display(self):
        initial = dict(offset=16, through=24)
        display = dict(offset=17, through=24, source="display", ack=0)
        def accept(o, spacing=0, offers=(initial,)):
            return self.plan["reserved_trigger"](offers, o, spacing=spacing, early=True)
        self.assertTrue(accept(display))
        self.assertFalse(accept(display, spacing=3))
        self.assertTrue(accept(dict(display, offset=19), spacing=3))
        self.assertFalse(accept(dict(display, through=26, ack=2)))
        self.assertFalse(accept(dict(display, source="state")))
        self.assertFalse(accept(dict(display, offset=18), offers=(initial, display)))

    def test_pause_coverage_respects_window_spacing_and_reservation(self):
        def accept(t, elapsed, delta, spacing=0, packets=2):
            prior = [dict(offset=t-elapsed, through=90)]*packets
            o = dict(offset=t, through=90+delta, source="display", ack=66+delta)
            return self.plan["reserved_trigger"](prior, o, spacing=spacing, pause=True)
        for t in (36, 63):
            self.assertTrue(accept(t, 2, 4))
            self.assertFalse(accept(t, 2, 4, spacing=3))
            self.assertFalse(accept(t, 2, 2))
            self.assertTrue(accept(t, 3, 0, spacing=3))
            self.assertFalse(accept(t, 3, 4, packets=38))
        for t in (35, 64):
            self.assertFalse(accept(t, 2, 4))
            self.assertFalse(accept(t, 3, 0))

    def test_packet39_requires_unconfirmed_first_crossing(self):
        def accept(t, ack, policy="late", previous=162, crossing=168, count=38):
            offers = [dict(offset=100, through=previous)]*(count-1)+[dict(offset=103, through=crossing)]
            current = dict(source="display", offset=t, ack=ack, through=min(ack+24, 192))
            return self.plan["packet39_retry"](offers, current, policy)
        self.assertFalse(accept(105, 148, "early"))
        self.assertTrue(accept(106, 150, "early"))
        self.assertFalse(accept(113, 162))
        self.assertTrue(accept(114, 162))
        self.assertFalse(accept(114, 163))
        self.assertFalse(accept(114, 168))
        self.assertFalse(accept(114, 162, previous=168))
        self.assertFalse(accept(114, 162, crossing=166))
        self.assertFalse(accept(114, 162, count=37))
        self.assertFalse(accept(114, 162, count=39))
        self.assertTrue(accept(113, 161, previous=161))
        with self.assertRaisesRegex(ValueError, "unknown packet"):
            accept(114, 162, "other")

    def test_packet39_preserves_last_slot_and_normal_terminal_path(self):
        offers = [dict(offset=100, through=162)]*37+[dict(offset=103, through=168)]
        stalled = dict(source="display", offset=114, ack=162, through=186)
        terminal = dict(source="state", offset=119, ack=168, through=192)
        trigger = self.plan["timer_trigger"]
        self.assertFalse(trigger(offers, stalled))
        for policy in ("early", "late"):
            self.assertTrue(trigger(offers, stalled, policy=policy))
            self.assertFalse(trigger(offers+[stalled], dict(stalled, offset=118), policy=policy))
            self.assertTrue(trigger(offers+[stalled], terminal, policy=policy))
            self.assertTrue(trigger(offers, terminal, policy=policy))
            self.assertTrue(trigger(offers+[terminal], terminal, policy=policy))
            self.assertFalse(trigger(offers, dict(stalled, ack=164, through=188), policy=policy))

    def test_packet39_stall_requires_a_newer_actor_sample(self):
        def state(t, ack):
            return dict(kind="state", tick=t, acks=[[8, ack]], applied_us=1000+t)
        rows = [dict(kind="welcome", first=100),
                dict(kind="display", tick=116, applied_us=10, sent_steps=[8, 1, 24]),
                state(117, 0), state(212, 162), state(212, 162), state(211, 162),
                state(213, 162), state(214, 164), state(215, 164),
                dict(kind="end", actor=8)]
        stream = self.plan["candidate_stream"]
        self.assertEqual([o["ack"] for o in stream(rows, 16)], [0, 162, 164])
        stalled = [o for o in stream(rows, 16, include_stalls=True) if o["source"] == "stalled"]
        self.assertEqual([o["offset"] for o in stalled], [113, 115])
        offers = [dict(offset=100, through=162)]*37+[dict(offset=103, through=168)]
        trigger = self.plan["timer_trigger"]
        self.assertTrue(trigger(offers, stalled[0], policy="stall"))
        self.assertFalse(trigger(offers, stalled[1], policy="stall"))
        self.assertFalse(trigger(offers, dict(stalled[0], source="display"), policy="stall"))
        self.assertFalse(trigger(offers, dict(stalled[0], offset=105), policy="stall"))
        self.assertFalse(trigger(offers, dict(stalled[0], ack=160, through=184), policy="stall"))
        self.assertFalse(trigger(offers[:-1], stalled[0], policy="stall"))
        self.assertFalse(trigger(offers+[stalled[0]], stalled[0], policy="stall"))

    def test_packet39_before_service_cutoff_keeps_terminal_retry_without_loss(self):
        # Start after offer 38. Offer 37 covered 162, offer 38 through 168 may be lost.
        def replay(policy, lost):
            offers = [dict(offset=100, through=162)]*37+[dict(offset=103, through=168)]
            head, tail = 160, 162 if lost else 168
            ack = 160
            pending = []
            history = {}
            for tick in range(112, 132):
                arrivals = [(a, b) for due, a, b in pending if due == tick]
                head, tail = self.plan["walk_tick"](head, tail, arrivals)
                history[tick] = head
                source = "state" if head > ack else "stalled"
                ack = head
                if tick >= 120 or len(offers) >= 40:
                    continue
                for kind in (source, "display"):
                    if len(offers) == 40:
                        break
                    option = dict(offset=tick, source=kind, ack=ack, through=min(ack+24, 192))
                    if self.plan["timer_trigger"](offers, option, policy=policy):
                        offers.append(option)
                        pending.append((tick+3, ack, option["through"]))
            return history[116], head, [o["through"] for o in offers[38:]]

        self.assertEqual(replay(None, True), (162, 162, []))
        self.assertEqual(replay("late", True), (162, 192, [186, 192]))
        self.assertEqual(replay("stall", True), (164, 192, [186, 192]))
        self.assertEqual(replay("early", False), (170, 192, [186, 192]))
        self.assertEqual(replay("stall", False), (168, 192, [192, 192]))

    def test_extension_trace_replaces_only_the_actor_prefix(self):
        rows = [dict(kind="welcome", first=100), dict(kind="display", tick=116, applied_us=10),
                dict(kind="state", tick=117, acks=[[9, 3]], applied_us=11),
                dict(kind="state", tick=118, acks=[[9, 6], [8, 8]], applied_us=12),
                dict(kind="end", actor=8)]
        offers = [dict(offset=16, source="display", at=10, ack=0, through=24),
                  dict(offset=18, source="state", at=12, ack=10, through=34, extra=True)]
        trace = self.plan["extension_trace"]
        events, sends = trace(rows, 10, 16, [(18, 8, 10)], offers)
        self.assertEqual(events, [10, 16, [[16, None], [18, 10]]])
        self.assertEqual(sends, [[0, 0, 24, False], [1, 10, 34, True]])
        for samples in ([(17, 8, 10)], [(18, 6, 10)], [(18, 8, 10)]*2):
            with self.assertRaises(ValueError):
                trace(rows, 10, 16, samples, offers)

    def test_selector_rejects_mismatched_triggers_feedback_and_missing_cases(self):
        import json
        from unittest.mock import patch
        rows = [dict(kind="welcome", first=100), dict(kind="end", actor=8)]
        offer = dict(offset=16, source="display", ack=0, through=24, at=1)
        reference = self.plan["selector_expected"]([offer], {100: (2, 24)}, [(0, 0, 2)], None, 0)
        expected = {(None, 0): reference, **{(0, width): dict(reference, lost=1)
                                            for width in (0, 1000, 5000, 20000)}}
        def verify(results):
            with patch("subprocess.run") as run:
                run.return_value.stdout = "\n".join(map(json.dumps, results))
                total = self.plan["check_selector"]("reader", rows, 0, {100: (9, 10)}, 100,
                                                     "timer_p50_1", [5000], expected)
                request = json.loads(run.call_args.kwargs["input"])
                self.assertNotIn("offers", request)
                self.assertNotIn("samples", request)
                self.assertEqual(len(request["schedules"][0]["losses"]), 5)
                return total
        results = list(expected.values())
        self.assertEqual(verify(results)["cases"], 5)
        for key, value in (("offers", [dict(offer, source="timer")]), ("samples", [[0, 1]]),
                           ("history", [[2, 23]]), ("lost", 1)):
            with self.assertRaisesRegex(ValueError, "disagrees on "+key):
                verify([dict(reference, **{key: value}), *results[1:]])
        with self.assertRaises(ValueError):
            verify(results[:-1])
        with self.assertRaises(ValueError):
            verify(results+[results[-1]])

    def test_paired_timer_profiles_validate_both_absolute_deadlines(self):
        profiles = self.plan["start_profiles"]
        samples = [[5000001+1000*i, 20000001+1000*(127-i)] for i in range(128)]
        self.assertEqual(profiles(samples), {"p50": [5064, 20064], "p95": [5122, 20122]})
        for bad in (samples[:-1], [[5000000, 19999999]]*128, [[22000000, 21000000]]*128,
                    [[4999999, 20000000]]*128, [[5000000.0, 20000000]]*128, [[5000000]]*128):
            with self.assertRaisesRegex(ValueError, "invalid paired"):
                profiles(bad)

    def test_second_timer_survives_grouped_loss_and_cancels_on_progress(self):
        rows = [dict(kind="welcome", first=100),
                dict(kind="display", tick=100, applied_us=10, sent_steps=[8, 1, 24], walk_send_us=[11, 25]),
                dict(kind="state", tick=100, prepared_us=70001, read_us=70002, applied_us=70003, acks=[[8, 0]]),
                dict(kind="display", tick=101, read_us=110000, applied_us=110001),
                dict(kind="end", actor=8)]
        polls = {100: (69999, 70000)}
        trials = self.plan["feedback_budget"](rows, 0, polls, {100: (2, 24)}, 40000, {"p50": [6200, 21500]})
        one = trials["timer_p50_1"]
        two = trials["timer_p50_2"]
        self.assertEqual([o["at"] for o in two["offers"]], [10, 6210, 21510])
        self.assertEqual(one["losses"][0]["bursts"]["20000"]["acknowledged"], 0)
        self.assertEqual(two["losses"][0]["bursts"]["20000"]["acknowledged"], 2)
        self.assertEqual(two["losses"][1]["bursts"]["20000"]["lost"], 2)
        self.assertEqual(two["losses"][1]["bursts"]["20000"]["acknowledged"], 2)
        self.assertNotIn("bursts", two["losses"][2])
        stream = self.plan["timer_stream"](rows, [6200, 80000])
        def sends(drop):
            return self.plan["feedback_walk"](stream, 0, polls, 100, 3, 40000, drop=drop,
                                               burst_us=20000 if drop == 0 else 0,
                                               rule=self.plan["timer_trigger"], cap=40)[0]
        self.assertEqual(len(sends(None)), 2)
        self.assertEqual(len(sends(0)), 3)
        rows[1]["walk_send_us"][1] = 30000
        stalled = self.plan["timer_stream"](rows, [6200, 21500])
        self.assertEqual([o["applied_us"] for o in stalled if o["kind"] == "timer"], [30000])

    def test_start_timer_waits_for_busy_reader_and_initial_send(self):
        rows = [dict(kind="welcome", first=100),
                dict(kind="display", tick=100, applied_us=10, sent_steps=[8, 1, 24], walk_send_us=[11, 25]),
                dict(kind="other", read_us=25, applied_us=32),
                dict(kind="display", tick=101, read_us=40, applied_us=41),
                dict(kind="end", actor=8)]
        timer = self.plan["start_timer"]
        stream, wake = timer(rows, 5, 0)
        self.assertEqual(wake, 32)
        self.assertEqual(stream[3], dict(kind="timer", tick=100, applied_us=32))
        self.assertEqual(timer(rows, 5, 22)[1], 37)
        self.assertEqual(timer(rows, 100, 0), (rows, None))
        for wait, lag in ((0, 0), (2, -1)):
            with self.assertRaisesRegex(ValueError, "invalid first retry clock"):
                timer(rows, wait, lag)
        rows[2]["read_us"] = 33
        with self.assertRaisesRegex(ValueError, "reversed reader"):
            timer(rows, 5, 0)

    def test_first_retry_timer_cancels_on_simulated_ack_and_charges_bursts(self):
        rows = [dict(kind="welcome", first=100),
                dict(kind="display", tick=100, applied_us=10, sent_steps=[8, 1, 24], walk_send_us=[11, 25]),
                dict(kind="display", tick=100, read_us=5010, applied_us=5020),
                dict(kind="state", tick=100, prepared_us=50001, read_us=50002, applied_us=50003, acks=[[8, 0]]),
                dict(kind="display", tick=101, read_us=120000, applied_us=120001),
                dict(kind="end", actor=8)]
        trials = self.plan["start_trials"](rows, 0, {100: (49999, 50000)}, {100: (2, 24)})
        def cases(wait, lag):
            return {c["burst_us"]: c for t in trials if t["wait_us"] == wait and t["lag_us"] == lag
                    for c in t["cases"]}
        self.assertIsNone(cases(100000, 0)[None]["retry_us"])
        self.assertEqual(cases(100000, 0)[0]["retry_us"], 100000)
        self.assertEqual(cases(5000, None)[5000]["source"], "display")
        self.assertEqual(cases(5000, 0)[5000]["source"], "timer")
        self.assertEqual(cases(5000, 0)[5000]["retry_us"], 5010)
        self.assertEqual(cases(5000, 0)[5000]["acknowledged"], 2)
        self.assertEqual(cases(5000, 0)[20000]["lost"], 2)
        self.assertEqual(cases(5000, 0)[20000]["acknowledged"], 0)
        compare = runpy.run_path(str(Path(__file__).with_name("compare-mirror-profiles.py")))
        totals = compare["start_summary"]([dict(progress=dict(start_trials=trials))])
        self.assertEqual(len(totals), 16)
        self.assertEqual(totals[5]["cases"][-1]["multiple"], 1)

    def test_burst_report_reuses_only_isolated_drops(self):
        rows = [dict(kind="welcome", first=100),
                dict(kind="display", tick=100, applied_us=10, sent_steps=[8, 1, 24]),
                dict(kind="display", tick=100, applied_us=1010),
                dict(kind="end", actor=8)]
        runs = self.plan["feedback_budget"](rows, 0, {100: (49999, 50000)}, {100: (2, 24)}, 40000)
        first, second = runs["combined"]["losses"]
        self.assertEqual(first["applied"], 2)
        self.assertEqual(set(first["bursts"]), {"5000", "20000"})
        self.assertEqual(first["bursts"]["5000"]["lost"], 2)
        self.assertEqual(first["bursts"]["5000"]["applied"], 0)
        self.assertNotIn("bursts", second)
        compare = runpy.run_path(str(Path(__file__).with_name("compare-mirror-profiles.py")))
        totals = compare["feedback_budget_summary"]([dict(progress=dict(feedback_budget={"40000": runs}))])
        reports = totals["40000"]["combined"]["bursts"]
        self.assertEqual(reports["1000"]["multiple"], 0)
        self.assertEqual(reports["1000"]["supported"], 2)
        self.assertEqual(reports["5000"]["multiple"], 1)
        self.assertEqual(reports["5000"]["supported"], 1)

    def test_bridge_requires_reachable_terminal_and_leaves_packet_40(self):
        def accept(n, previous, current, elapsed=3):
            offers = [dict(offset=105, through=previous)]*n
            offer = dict(offset=105+elapsed, through=current, source="state")
            return self.plan["reserved_trigger"](offers, offer, spacing=3, budget="reachable")
        self.assertFalse(accept(38, 166, 167))
        self.assertFalse(accept(38, 166, 168, 2))
        self.assertTrue(accept(38, 166, 168))
        self.assertFalse(accept(38, 168, 180))
        self.assertFalse(accept(39, 166, 172))
        self.assertTrue(accept(39, 172, 192))

    def test_save_changes_one_interval_after_step_120(self):
        def accept(before, previous, current, elapsed=3):
            offers = [dict(offset=70, through=before), dict(offset=73, through=previous)]
            o = dict(offset=73+elapsed, through=current, source="display")
            return self.plan["reserved_trigger"](offers, o, spacing=0, budget="save")
        self.assertFalse(accept(116, 122, 128))
        self.assertTrue(accept(116, 122, 134))
        self.assertTrue(accept(116, 122, 122, 6))
        self.assertTrue(accept(122, 134, 140))

    def test_burst_clock_excludes_right_endpoint_and_counts_all_sends(self):
        rows = [dict(kind="welcome", first=100),
                dict(kind="display", tick=100, applied_us=10, sent_steps=[8, 1, 24]),
                dict(kind="display", tick=100, applied_us=10),
                dict(kind="display", tick=100, applied_us=14),
                dict(kind="display", tick=100, applied_us=15),
                dict(kind="end", actor=8)]
        def run(drop, width):
            offers, history, _ = self.plan["feedback_walk"](
                rows, 0, {100: (19, 20)}, 100, 3, 0, rule=lambda a, b: True, drop=drop, burst_us=width)
            self.assertEqual(len(offers), 4)
            return history[100]
        self.assertEqual(run(0, 5), (2, 24))
        self.assertEqual(run(0, 6), (0, 0))
        self.assertEqual(run(1, 6), (2, 24))
        for drop, width in ((0, -1), (None, 1)):
            with self.assertRaisesRegex(ValueError, "invalid walk loss window"):
                run(drop, width)

    def test_terminal_reservation_protects_two_slots_and_allows_only_one_repeat(self):
        accept = self.plan["reserved_trigger"]
        offers = [dict(offset=i, through=160+i//2) for i in range(38)]
        self.assertFalse(accept(offers, dict(offset=45, through=186, source="display"), spacing=3))
        terminal = dict(offset=116, through=192, source="state")
        self.assertTrue(accept(offers, terminal, spacing=3))
        offers.append(terminal)
        self.assertFalse(accept(offers, dict(terminal, offset=118), spacing=3))
        self.assertTrue(accept(offers, dict(terminal, offset=119), spacing=3))
        self.assertFalse(accept(offers+[terminal], dict(terminal, offset=119), spacing=0))

    def test_lost_terminal_window_excludes_tick_120_and_nonadvancing_states(self):
        rows = [dict(kind="welcome", first=100),
                dict(kind="display", tick=116, applied_us=10, sent_steps=[8, 1, 24]),
                dict(kind="state", tick=219, applied_us=20, acks=[[8, 168]]),
                dict(kind="state", tick=219, applied_us=21, acks=[[8, 170]]),
                dict(kind="display", tick=220, applied_us=22),
                dict(kind="end", actor=8)]
        terminal = list(self.plan["candidate_stream"](rows, 16))[1]
        window = self.plan["terminal_window"](rows, 16, {219: (168, 190)}, terminal)
        self.assertEqual(window, dict(offset=119, remaining=0, displays=0, spaced=0, next_us=None))
        with self.assertRaisesRegex(ValueError, "terminal offer absent"):
            self.plan["terminal_window"](rows, 16, {219: (166, 190)}, terminal)

    def test_paced_terminal_extension_and_display_retry(self):
        def accept(t, endpoint, source="state"):
            return self.plan["advancing_trigger"](
                [dict(offset=10, through=190)], dict(offset=t, through=endpoint, source=source),
                spacing=3, minimum=6, retry=6)
        self.assertFalse(accept(12, 192))
        self.assertTrue(accept(13, 192))
        self.assertFalse(accept(13, 191))
        self.assertFalse(accept(16, 190))
        self.assertFalse(accept(15, 190, "display"))
        self.assertTrue(accept(16, 190, "display"))

    def test_first_gap_changes_only_the_initial_interval(self):
        opts = [dict(offset=t, shared=True, source="display") for t in (16, 19, 20, 21, 22, 23, 24, 25)]
        opts.insert(2, dict(offset=20, shared=False, source="state"))
        for gap, expected in ((3, [16, 19, 22, 25]), (4, [16, 20, 23]), (5, [16, 21, 24])):
            chosen = self.plan["receipt_indices"](opts, first_gap=gap)
            self.assertEqual([opts[i]["offset"] for i in chosen], expected)
            self.assertNotIn(2, chosen)

    def test_first_gap_counts_service_and_idle_ticks_separately(self):
        rows = [dict(kind="welcome", first=100),
                dict(kind="display", tick=100, applied_us=1, sent_steps=[8, 1, 24]),
                dict(kind="display", tick=103, applied_us=3, sent_steps=[8, 1, 24]),
                dict(kind="state", tick=103, prepared_us=5, read_us=5, applied_us=5, acks=[[8, 2]]),
                dict(kind="display", tick=104, applied_us=5),
                dict(kind="display", tick=106, applied_us=19, sent_steps=[8, 3, 26]),
                dict(kind="end", actor=8)]
        polls = {100+i: (i, i+1) for i in range(120)}
        slots = {100+i: (min(24, 2*i), 24) for i in range(1, 120)}
        def simulate():
            return self.plan["first_gap_trials"](rows, 0, slots, polls, [(101, 24)],
                                                   dict(gaps=[dict(first=41, last=44, step=24)]))
        baseline, fourth, fifth = simulate()
        self.assertEqual(fourth["delays"][0]["covered"], [41, 42, 43, 44])
        self.assertEqual(fourth["delays"][0]["moving"], [])
        self.assertEqual(fourth["delays"][0]["gain"], 2)
        self.assertTrue(baseline["delays"][0]["supported"])
        self.assertTrue(fifth["delays"][1]["before_gap"])
        slots[102] = (5, 24)
        with self.assertRaisesRegex(ValueError, "recorded service"):
            simulate()

    def test_idle_schedule_charges_first_and_later_service_deadlines(self):
        opts = [dict(offset=t, ack=a, through=a+24, at=t+1, source="display" if shared else "state", shared=shared)
                for t, a, shared in ((0, 0, True), (3, 4, False), (6, 8, True))]
        ticks = [dict(step=24, cutoff_us=[10, 11], ack_us=3, send_us=8)]
        def replay(deadlines):
            return self.plan["idle_schedule"](opts, deadlines, 32, ticks, delay_us=5)
        result = replay({1: 6, 25: 10})
        self.assertEqual(result["opportunities"], 1)
        self.assertEqual(result["expanded"]["uniform"]["met"], 1)
        self.assertEqual(result["shared"]["optimistic"]["met"], 0)
        self.assertIsNone(result["shared"]["uniform"])
        self.assertIsNone(replay({1: 5})["expanded"]["uniform"])
        self.assertIsNone(replay({25: 8})["expanded"]["uniform"])

    def test_service_frontier_matches_exhaustive_prefixes(self):
        opts = [dict(offset=t, ack=4*i, through=24+4*i, at=i+1)
                for i, t in enumerate((0, 3, 5, 6, 9, 8, 11, 12))]
        for cap, start, delay in product((1, 2, 3, 4), (0, 2, 5, 9), (1, 3, 7)):
            deadlines = {n: start+max(0, n-24)//4 for n in range(1, 49)}
            report = self.plan["service_frontier"](opts, deadlines, 48, delay, cap)
            margins = []
            for flags in product((False, True), repeat=7):
                path = [opts[0]]+[o for o, take in zip(opts[1:], flags, strict=True) if take]
                if path[-1]["through"] < 48 or len(path) > cap:
                    continue
                if any(b["offset"] < a["offset"]+3 for a, b in zip(path, path[1:])):
                    continue
                margin = [at-next(o["at"] for o in path if o["through"] >= n) for n, at in deadlines.items()]
                if min(margin) >= 0:
                    margins.append(margin)
            if not margins:
                self.assertEqual(report, {"reason": "no zero-delay schedule"})
            elif max(map(min, margins)) >= delay:
                self.assertIsNone(report)
            else:
                self.assertEqual(report["max_delay_us"], max(map(min, margins)))
                self.assertEqual(report["first_step"], max(next(i for i, d in enumerate(m, 1) if d < delay)
                                                           for m in margins))
                self.assertLessEqual(len(report["offers"]), cap)

    def test_spacing_can_block_a_timely_trigger(self):
        opts = [dict(offset=t, ack=a, through=a+24, at=t) for t, a in ((0, 0), (3, 4), (5, 6), (7, 8))]
        report = self.plan["service_frontier"](opts, {25: 8, 29: 10}, 30, 5, 3)
        self.assertEqual((report["first_step"], report["max_delay_us"]), (29, 3))
        self.assertEqual(report["earliest"], opts[2])
        self.assertEqual(report["two_tick_offers"], opts[:3])
        self.assertIsNone(self.plan["service_frontier"](opts, {25: 8, 29: 9}, 30, 5, 3)["two_tick_offers"])

    def test_receipt_plan_keeps_first_eligible_offer_even_when_later_is_better(self):
        opts = [dict(offset=t, ack=a, through=a+24, at=t, shared=True, source="display")
                for t, a in ((0, 0), (3, 0), (4, 4), (7, 6))]
        ticks = [dict(step=24, cutoff_us=[10, 10], ack_us=4, send_us=6)]
        report = self.plan["idle_schedule"](opts, {25: 11}, 30, ticks, delay_us=5)["shared"]
        self.assertEqual(report["uniform"]["met"], 1)
        self.assertEqual(report["receipt"]["uniform"]["first_step"], 25)
        self.assertEqual(report["receipt"]["uniform"]["late_us"], 1)
        self.assertEqual(report["receipt"]["optimistic"]["met"], 0)

    def test_deadline_ties_and_unsupported_service(self):
        rows = [dict(kind="welcome", first=10), dict(kind="display", tick=10, applied_us=1, sent_steps=[1, 1, 24]),
                dict(kind="state", tick=51, acks=[[1, 10]], applied_us=20, sent_steps=[1, 11, 34]), dict(kind="end", actor=1)]
        stalls = [dict(step=24, start=41, deadline_us=[30, 30], send_to_gateway_us=[10, 10])]
        report = self.plan["replay"](rows, 0, 34, stalls, {}, {})
        mode = report["modes"]["shared"]
        self.assertEqual((mode["early"]["capped"]["met"], mode["possible"]["capped"]["met"]), (0, 1))
        with self.assertRaisesRegex(ValueError, "receipt baseline"):
            self.plan["replay"](rows, 0, 34, stalls, {i: (2*i, 34) for i in range(1, 14)},
                                {i: (i+5, i+6) for i in range(1, 14)})

    def test_display_fallback_cannot_explain_earlier_service(self):
        opts = [dict(offset=t, ack=a, through=a+24, at=t+1, source=source)
                for t, a, source in ((0, 0, "display"), (3, 4, "display"), (4, 6, "state"))]
        def plan(options, deadlines, target, limits, cap):
            return self.plan["receipt_plan"](options, deadlines, target, limits, cap, expanded=True, display_gap=4)
        self.assertEqual(plan(opts, {25: 4}, 28, {}, 40),
                         dict(unsupported=2, reason="service cutoff", through=24, late_us=1))
        self.assertEqual(plan(opts, {25: 5}, 28, {}, 40)["indices"], [0, 2])

    def test_receipt_trials_change_one_rule_at_a_time(self):
        rows = [dict(kind="welcome", first=100), dict(kind="display", tick=100, applied_us=1, sent_steps=[1, 1, 24]),
                dict(kind="state", tick=103, acks=[[1, 6]], applied_us=2),
                dict(kind="display", tick=103, applied_us=3, sent_steps=[1, 7, 30]),
                dict(kind="display", tick=104, applied_us=4), dict(kind="end", actor=1)]
        trials = self.plan["replay"](rows, 0, 30, [], {}, {})["trials"]
        self.assertEqual({name: plan["indices"] for name, plan in trials.items()},
                         dict(baseline=[0, 2], state_only=[0, 1], delay_only=[0, 3], combined=[0, 1]))
        del rows[3]["sent_steps"]
        with self.assertRaisesRegex(ValueError, "receipt baseline"):
            self.plan["replay"](rows, 0, 30, [], {}, {})

    def test_optimizer_matches_all_subsequences_including_binding_caps(self):
        # Apply the feasibility rules directly to all subsequences, independently of the graph.
        stalls = [dict(step=n, start=i) for i, n in enumerate((24, 28, 36, 44))]
        limits = list(zip((24, 28, 36, 44), (2, 4, 6, 8)))
        for offsets, spacing, deadline in product(((0, 1, 3, 5, 6, 9, 10, 12), (0, 3, 2, 6, 9, 8, 11, 12)),
                                                  (0, 3), (3, 8)):
            options = [dict(offset=t, ack=4*i, through=24+4*i, at=i+1) for i, t in enumerate(offsets)]
            links = self.plan["edges"](options, {25: deadline}, spacing)
            paths = []
            for flags in product((False, True), repeat=7):
                path = [0]+[i for i in range(1, 8) if flags[i-1]]
                if options[path[-1]]["through"] < 48 or len(path) < 2 or options[path[1]]["at"] > deadline:
                    continue
                if any((spacing and offsets[j]-offsets[i] < spacing) or options[j]["ack"] > options[i]["through"]
                       for i, j in zip(path, path[1:])):
                    continue
                times = [next(j for j in path if options[j]["through"] > n) for n, _ in limits]
                score = sum(options[j]["at"] <= limit for j, (_, limit) in zip(times, limits, strict=True))
                paths.append((path, times, score))
            for cap in (2, 3, 4, 8):
                actual = self.plan["optimize"](options, links, 48, limits, cap)
                earliest = self.plan["earliest"](options, links, 48, stalls, cap)
                for key, bound in (("capped", cap), ("unlimited", 8)):
                    valid = [p for p in paths if len(p[0]) <= bound]
                    best = max(((score, -len(path)) for path, _, score in valid), default=None)
                    item = actual[key]
                    self.assertEqual(item and (item["met"], -item["packets"]), best)
                    if item:
                        self.assertTrue(any(item["indices"] == path and item["met"] == score
                                            for path, _, score in valid))
                    for i, result in enumerate(earliest):
                        self.assertEqual(result[key], min((times[i] for _, times, _ in valid), default=None))


class ServerComparison(unittest.TestCase):
    compare = runpy.run_path(str(Path(__file__).with_name("compare-mirror-profiles.py")))

    def test_datagram_bound_uses_transport_clock_before_consumer_backlog(self):
        measure = self.compare["datagram_reads"]
        stamp = 1797288981767467
        row = dict(kind="state", tick=20, prepared_us=stamp-100, read_us=stamp+900000,
                   sdk_datagram_us=[stamp, stamp+10, stamp+899999], bytes=117)
        history = measure([dict(kind="display"), row])
        self.assertEqual(history[20]["readUnixMs"]*1000, stamp)
        self.assertEqual(history[20]["received"], stamp+900000)
        with self.assertRaisesRegex(ValueError, "duplicate walk datagram"):
            measure([row, row])
        for bad in (None, [], [stamp, stamp-1, stamp], [stamp, stamp, stamp+900001]):
            with self.assertRaisesRegex(ValueError, "invalid SDK datagram"):
                measure([dict(row, sdk_datagram_us=bad)])
        with self.assertRaisesRegex(ValueError, "invalid SDK datagram"):
            measure([row, dict(row, tick=21, sdk_datagram_us=[stamp-1, stamp, stamp])])

    def test_stall_distinguishes_late_ack_trigger_and_gateway_with_repeated_endpoints(self):
        measure = self.compare["stall_input"]
        stall = dict(start=43, end=45, step=72)
        polls = {144: (200, 202), 146: (240, 241)}
        batches = [dict(through=72, applied_us=125, send_us=[127, 131]),
                   dict(through=78, applied_us=170, send_us=[174, 178]),
                   dict(through=78, applied_us=182, send_us=[185, 190])]
        states = [dict(offset=40, applied=48, read_us=145, applied_us=149),
                  dict(offset=41, applied=54, read_us=159, applied_us=160)]
        slots = {144: (72, 72), 145: (72, 72), 146: (74, 78)}
        def replay(gate=230):
            return measure(stall, 100, batches, states, polls, [(146, 78)], [(gate, 78)], slots)
        r = replay()
        self.assertEqual((r["late"], r["send_to_gateway_us"], r["first_served"]), ("gateway", [40, 56], 46))
        self.assertEqual(r["candidate_batches"], [1, 2])
        stall["end"] = 44
        self.assertEqual(replay()["empty_ticks"], 2)
        stall["end"] = 45
        self.assertEqual(r["ready_before_poll"], [41])
        self.assertEqual(replay(202)["late"], "gateway overlap")
        self.assertEqual(replay(199)["late"], "inbox")
        batches.pop()
        batches[-1].update(applied_us=203, send_us=[205, 210])
        self.assertEqual(replay()["late"], "trigger")
        states[-1].update(read_us=203, applied_us=203)
        self.assertEqual(replay()["late"], "ack")
        slots[145] = (72, 78)
        with self.assertRaisesRegex(ValueError, "simulator"):
            replay()
        with self.assertRaisesRegex(ValueError, "precedes all matching offers"):
            measure(stall, 100, batches, states, polls, [(144, 78)])

    def test_idle_budget_separates_tail_bound_from_actual_ack(self):
        ticks = [dict(tail_us=t, ack_us=a, send_us=s, cutoff_us=[50, 51])
                 for t, a, s in [(12, 14, 16), (5, 14, 15), (5, 10, 16), (5, 8, 12), (5, 8, 9)]]
        self.assertEqual(self.compare["idle_budget"](ticks, 40),
                         {"tail": 1, "ack": 1, "ack overlap": 1, "send": 1, "fits": 1})

    def test_idle_stage_preserves_ties_and_missing_milestones(self):
        stage = self.compare["idle_stage"]
        for stamps, expected in [((None, None, None), "no ack"), ((10, 20, 30), "ack overlap"),
                                 ((9, None, None), "no send"), ((9, 12, 30), "send overlap"),
                                 ((8, 9, None), "no gateway"), ((8, 9, 11), "gateway overlap"),
                                 ((7, 8, 9), "inbox")]:
            self.assertEqual(stage(10, 12, *stamps, 42, 41), expected)
        self.assertEqual(stage(10, 12, 7, 8, 9, 41, 41), "simulator")
        with self.assertRaises(ValueError):
            stage(12, 10, 7, 8, 9, 42, 41)

    def test_idle_tick_reconciliation_handles_missed_and_split_gaps(self):
        def replay(samples):
            region = dict(gaps=[dict(first=41, last=44, step=42), dict(first=46, last=46, step=44)],
                          idle_ticks=5)
            self.compare["classify_idle"](region, 100, [dict(through=44, send_us=[425, 426])],
                                          [dict(offset=40, applied=20, read_us=415)],
                                          {100+t: (10*t, 10*t+1) for t in range(41, 47)},
                                          [(145, 44)], [(435, 44)],
                                          {100+t: (42, 42) if t < 45 else (44, 44) for t in range(40, 47)},
                                          samples)
            return region
        samples = [dict(start=40, end=41, step=42), dict(start=43, end=44, step=42)]
        region = replay(samples)
        self.assertEqual(region["stages"], {"ack": 1, "send": 1, "gateway": 1, "inbox": 1, "no ack": 1})
        self.assertEqual((region["sampled_ticks"], region["missed_gaps"], region["split_gaps"]), (2, 1, 1))
        for bad in (dict(start=40, end=41, step=42), dict(start=41, end=42, step=43),
                    dict(start=44, end=45, step=42)):
            with self.assertRaises(ValueError):
                replay(samples+[bad])

    def test_regional_walk_service_counts_idle_ticks_before_completion(self):
        measure = self.compare["walk_service"]
        slots = {100+i: (min(192, 44+2*max(0, i-42)), 192) for i in range(40, 120)}
        self.assertEqual(measure(slots, 100), dict(start=44, final=192, idle_ticks=2,
                         gaps=[dict(first=41, last=42, step=44)], unused_steps=4, short=0))
        slots = {100+i: (min(158, 44+2*(i-40)), 158) for i in range(40, 120)}
        self.assertEqual(measure(slots, 100)["short"], 10)
        del slots[161]
        with self.assertRaises(ValueError):
            measure(slots, 100)

    def test_retry_coverage_checks_later_sends_and_duplicate_endpoints(self):
        rows = [dict(sent_steps=[8, 1, 24], walk_send_us=[1, 2]),
                dict(sent_steps=[8, 5, 28], walk_send_us=[10, 11], walk_repeat=dict(reason="advanced")),
                dict(sent_steps=[8, 5, 28], walk_send_us=[20, 21])]
        batches = [dict(through=r["sent_steps"][-1]) for r in rows]
        support = runpy.run_path(str(Path(__file__).with_name("walk-offer-replay.py")))["gateway_support"]
        def replay(at):
            return self.compare["retry_coverage"](rows, batches, [(3, 24), (at, 28)], {25: 30}, support)
        self.assertEqual(replay(18)["any_candidate"], [25])
        self.assertEqual(replay(22)["any_candidate"], [])
        self.assertEqual(replay(22)["all_candidates"], [25])

    def test_live_repeat_pairs_require_identical_starts_and_no_scan(self):
        a = dict(server="release", manifest="bridge", readers="six", netem_seed=101, walk_input=True,
                 reader_args=["gateway", "cadence"], view_lead=3, walk_ready=True, walk_delay=16)
        b = dict(a, walk_repeat=True)
        def pair(x, y):
            return self.compare["match"]([(x, y)], cadence=True, discovery=True, view_lead=3, compare_repeat=True)
        self.assertEqual(pair(a, b)["walk_delay"], 16)
        for x, y in ((a, a), (b, a), (a, dict(b, walk_scan=True)), (a, dict(b, walk_delay=0))):
            with self.assertRaises(ValueError):
                pair(x, y)

    def test_live_repeat_checks_release_and_late_timer(self):
        audit = self.compare["AUDIT"]["walk_retries"]
        first = dict(kind="display", applied_us=10, walk_ready=[11, 0], walk_send_us=[12, 13],
                     sent_steps=[8, 1, 24])
        retry = dict(base=4, expiry=8021, release=40, reason="advanced", count=1)
        second = dict(kind="display", applied_us=20, walk_ready=[21, 0], walk_send_us=[41, 42],
                      sent_steps=[8, 5, 28], walk_repeat=retry)
        state = dict(kind="state", tick=5, applied_us=32, walk_ack_us=35, acks=[[8, 4]])
        def replay(slot=second, trigger=state):
            return audit([dict(kind="welcome", last=119), first, slot, trigger, dict(kind="end", actor=8)])[1]
        self.assertEqual(replay()["advanced"], 4)
        for invalid in (dict(retry, expiry=8020), dict(retry, reason="timeout"), dict(retry, base=6),
                        dict(retry, count=2), dict(retry, release=34)):
            with self.assertRaises(ValueError):
                replay(dict(second, walk_repeat=invalid))
        slot = dict(second, walk_repeat=dict(retry, base=0, release=8200, reason="timeout"),
                    sent_steps=[8, 1, 24], walk_send_us=[8210, 8220])
        self.assertEqual(replay(slot, dict(state, applied_us=8300, walk_ack_us=8310))["overshoot_us"], 179)
        following = dict(first, applied_us=35, walk_ready=[44, 0], walk_send_us=[45, 46])
        slot = dict(second, walk_repeat=dict(retry, base=0, reason="next slot"), sent_steps=[8, 1, 24])
        following.update(walk_repeat=dict(retry, expiry=8044, base=0, reason="end", release=45))
        self.assertEqual(replay(slot, following)["next_send_us"], 3)

    def test_scan_pair_requires_identical_timed_starts(self):
        a = dict(server="release", manifest="bridge", readers="six", netem_seed=101, walk_input=True,
                 reader_args=["gateway", "cadence"], view_lead=3, walk_ready=True, walk_delay=16)
        b = dict(a, walk_scan=True)
        def pair(x, y):
            return self.compare["match"]([(x, y)], cadence=True, discovery=True, view_lead=3, compare_scan=True)
        self.assertEqual(pair(a, b)["walk_delay"], 16)
        for x, y in ((a, a), (b, a), (a, dict(b, walk_delay=0)), (a, dict(b, walk_ready=False))):
            with self.assertRaises(ValueError):
                pair(x, y)

    def test_live_scan_preserves_order_and_checks_snapshot(self):
        scan = self.compare["AUDIT"]["walk_scan"]
        initial = dict(kind="display", tick=10, applied_us=1, walk_ready=[2, 0], walk_send_us=[3, 4],
                       sent_steps=[8, 1, 24], walk_scan=[0, 0])
        sent = dict(kind="display", tick=13, applied_us=10, walk_ready=[11, 2], walk_send_us=[16, 17],
                    sent_steps=[8, 7, 30], walk_scan=[2, 6])
        other = dict(kind="other", sdk_stream_us=[1, 2, 3, 5, 12], read_us=12, applied_us=18)
        state = dict(kind="state", tick=13, acks=[[8, 6]], sdk_datagram_us=[8, 9, 14], read_us=15, applied_us=19)
        def run(slot=sent, frame=other, pose=state):
            return scan([initial, slot, frame, pose, dict(actor=8, kind="end")])[-1]
        self.assertEqual(run()["advanced"], 6)
        for change in (dict(walk_ready=[11, 5]), dict(walk_ready=[11, 1]), dict(walk_scan=[1, 6])):
            with self.assertRaises(ValueError):
                run(dict(sent, **change))
        with self.assertRaises(ValueError):
            run(pose=dict(state, tick=14))
        with self.assertRaises(ValueError):
            run(frame=dict(other, read_us=17))
        with self.assertRaises(ValueError):
            run(frame=dict(other, kind="display", tick=16))

    def test_walk_input_pair_changes_only_the_start(self):
        a = dict(server="release", manifest="bridge", readers="six", netem_seed=101, walk_input=True,
                 reader_args=["gateway", "cadence"], view_lead=3)
        b = dict(a, walk_delay=16)
        match = self.compare["match"]
        self.assertTrue(match([(a, b)], cadence=True, discovery=True, view_lead=3, compare_delay=16)["walk_input"])
        for pair in ((a, a), (b, a), (a, dict(b, walk_input=False)), (a, dict(b, defer_tail=True))):
            with self.assertRaises(ValueError):
                match([pair], cadence=True, discovery=True, view_lead=3, compare_delay=16)

    def test_pause_score_report_names_expiries_after_successful_audit(self):
        report = runpy.run_path(str(Path(__file__).with_name("check-mirror-s5.py")))["score_report"]
        shots = [dict(request=i, outcome=[1]) for i in range(1, 5)]
        self.assertEqual(report("wt-ab", shots), "wt-ab scored 4/4")
        shots[-1].update(outcome=[0], detail="view tick expired")
        self.assertEqual(report("wt-ab", shots), "wt-ab scored 3/4 — request 4 view tick expired")

    def test_receipt_summary_weights_visits_once_and_keeps_completion_bounds(self):
        def walk(n, lo, hi):
            trial = dict(packets=[35, 36], extra=[2, 3], idle=[6, 8], acknowledged=[lo, hi])
            report = dict(assignments=n, trials={"12_40000": trial})
            return dict(acknowledged=192, progress=dict(receipt_trials=report))
        summarize = self.compare["receipt_summary"]
        result = summarize([walk(1, 192, 192), walk(36, 184, 192)])
        self.assertEqual(result["assignments"], 37)
        self.assertEqual(result["trials"]["12_40000"],
                         dict(packets=[70, 72], extra=[4, 6], idle=[12, 16], confirmed=[1, 2],
                              max_packets=36, regressions=1))
        with self.assertRaisesRegex(ValueError, "inconsistent receipt trials"):
            summarize([walk(0, 192, 192)])

    def test_hold_predictions_preserve_missing_slots_and_costs(self):
        project = self.compare["hold_predictions"]
        def pair(predicted, actual):
            held = dict(sdk_order=dict(slots=[dict(offset=t, arrival=a) for t, a in predicted]))
            direct = dict(first=300, triggers=[300+t for t in actual],
                          pre_pause_paths=[dict(arrival="before") for _ in actual[:2]])
            return dict(left=dict(eligibility=held), right=dict(eligibility=direct))
        rows = [pair([(12, "before"), (34, "missing_cost")], [12, 35, 83]),
                pair([(13, "after"), (35, "before")], [13])]
        first, second, third, fourth = project(rows)
        self.assertEqual(first["offsets"], dict(same=2))
        self.assertEqual(second["offsets"], dict(different=1, projection_only=1))
        self.assertEqual(second["arrivals"], [dict(projected="before", direct="missing", count=1),
                                              dict(projected="missing_cost", direct="before", count=1)])
        self.assertEqual(third["offsets"], dict(direct_only=1, both_missing=1))
        self.assertEqual(fourth["offsets"], dict(both_missing=2))
        rows[0]["right"]["eligibility"]["pre_pause_paths"].pop()
        with self.assertRaisesRegex(ValueError, "unmatched direct timing"):
            project(rows)

    def test_reader_hold_pair_changes_only_delivery(self):
        held = dict(server="release", manifest="bridge", readers="six", netem_seed=101, walk_input=True,
                    reader_args=["gateway", "cadence"], view_lead=3, walk_delay=16, score_receive=True,
                    hold_view=True)
        direct = dict(held, hold_view=False)
        def pair(a, b, **kwargs):
            return self.compare["match"]([(a, b)], cadence=True, discovery=True, view_lead=3,
                                         compare_hold=True, **kwargs)
        self.assertTrue(pair(held, direct)["hold_view"])
        for a, b in ((direct, held), (held, held), (direct, direct), (held, dict(direct, view_lead=2)),
                     (held, dict(direct, walk_delay=15)), (held, dict(direct, score_receive=False))):
            with self.assertRaises(ValueError):
                pair(a, b)
        with self.assertRaises(ValueError):
            pair(held, dict(direct, selector_timers=1), compare_selector=1)

    def test_extension_reader_checks_exact_receipt_index_and_marker(self):
        from unittest.mock import patch
        rows = [dict(kind="welcome", first=100), dict(kind="display", tick=116, sent_steps=[8, 1, 24]),
                dict(kind="state", tick=117, acks=[[8, 2]]),
                dict(kind="state", tick=118, acks=[[8, 10]], sent_steps=[8, 11, 34], walk_extension=10),
                dict(kind="end", actor=8)]
        check = self.compare["verify_extensions"]
        with patch("subprocess.check_output", return_value="[[0,0,24,false],[2,10,34,true]]"):
            self.assertEqual(check("reader", rows, 10, 16), dict(events=3, sends=2))
        for result in ("[[0,0,24,false],[1,10,34,true]]", "[[0,0,24,false],[2,10,34,false]]"):
            with patch("subprocess.check_output", return_value=result), self.assertRaisesRegex(ValueError, "mismatch"):
                check("reader", rows, 10, 16)

    def test_resume_service_tracks_queue_and_spare_steps(self):
        slots = {i: (68, 68) for i in range(169, 178)}
        slots[169] = (66, 68)
        slots[177] = (70, 76)
        polls = {i: (10*i, 10*i+1) for i in slots}
        samples = self.compare["resume_service"](100, slots, polls, 1500)
        self.assertEqual(len(samples), 8)
        self.assertEqual(samples[0], dict(offset=70, cutoff_us=[1700, 1701], interval_us=10,
                                         after_resume_us=201, queued_before=2, added=0, served=2,
                                         queued_after=0, spare_steps=-2))
        self.assertEqual((samples[-1]["added"], samples[-1]["queued_after"]), (8, 6))

    def test_feedback_distinguishes_gateway_from_terminal_reader_delay(self):
        feedback = self.compare["walk_feedback"]
        state = dict(offset=0, applied=168, prepared_us=10, read_us=60, applied_us=61)
        row = dict(state_us=60, datagram=dict(sdk_us=[20, 30, 59]))
        reach = dict(first_unreachable=None)
        progress = dict(reachability=reach, timeline={"B-player": [row]},
                        batches=[dict(send_us=[40, 45], applied_us=35)])
        result = feedback(progress, [state])
        self.assertEqual((result["read_after_send_us"], result["applied_after_decision_us"]), (15, 26))
        self.assertEqual(feedback(progress, [dict(state, applied=167)])["reason"], "no qualifying State")
        reach["first_unreachable"] = dict(offset=76, cutoff_us=[89, 90])
        progress["regional"] = dict(gaps=[dict(first=73, last=76, step=80, admission=77,
                                               ticks=[dict(offset=76, stage="gateway")],
                                               ack_us=60, send_us=70, gateway_us=101)])
        result = feedback(progress, [dict(state, applied=57)])
        self.assertEqual(result["relative_to_close_us"], dict(ack_us=-30, send_us=-20, gateway_us=11))
        self.assertEqual(result["stage"], "gateway")

    def test_extension_progress_preserves_empty_timer_dispatches(self):
        from unittest.mock import patch
        walk = self.compare["walk_inputs"]
        rows = [dict(session=1), dict(actor=7)]
        window = dict(first=0, states=[], cadence=dict(stalls=[]))
        progress = dict(batches=[dict(through=24)])
        with TemporaryDirectory() as tmp, patch.dict(walk.__globals__, {"walk_reachability": lambda *args: {}}):
            path = Path(tmp)/"server.log"
            path.write_text("TRACE osage_input_cutoff: tick=2 session=1 actor=7 last=24\n"
                            "TRACE osage_input_cutoff: tick=2 before_us=100 after_us=101\n")
            walk(path, rows, window, progress, False, live_pair=True, direct=True, extension_trial=True)
        self.assertEqual(progress["dispatches"], [])
        self.assertNotIn("receipt_trials", progress)

    def test_live_extension_pair_requires_direct_ordinary_control(self):
        control = dict(server="release", manifest="bridge", readers="six", netem_seed=73,
                       walk_input=True, walk_ready=True, score_receive=True, hold_view=False,
                       reader_args=["gateway", "cadence"], view_lead=3, walk_delay=16)
        trial = dict(control, walk_extension=12)
        def pair(a, b, minimum):
            return self.compare["match"]([(a, b)], cadence=True, discovery=True, view_lead=3,
                                         compare_extension=minimum)
        self.assertTrue(pair(control, trial, 12)["walk_ready"])
        for a, b, n in [(trial, trial, 12), (control, trial, 10), (control, trial, 0),
                        (dict(control, hold_view=True), dict(trial, hold_view=True), 12),
                        (control, dict(trial, walk_delay=17), 12)]:
            with self.assertRaises(ValueError):
                pair(a, b, n)

    def test_live_selector_pair_requires_a_matching_control(self):
        control = dict(server="release", manifest="bridge", readers="six", netem_seed=101, walk_input=True,
                       reader_args=["gateway", "cadence"], view_lead=3, walk_delay=16)
        trial = dict(control, selector_timers=2)
        def pair(a, b, timers):
            return self.compare["match"]([(a, b)], cadence=True, discovery=True, view_lead=3,
                                         compare_selector=timers)
        self.assertTrue(pair(control, trial, 2)["walk_input"])
        for a, b, timers in ((trial, trial, 2), (control, trial, 1), (control, trial, 0),
                             (control, dict(trial, walk_delay=17), 2), (control, dict(trial, walk_repeat=True), 2)):
            with self.assertRaises(ValueError):
                pair(a, b, timers)

    def test_selector_pairs_keep_missing_scores_and_incomplete_walks(self):
        def visit(ack, idle, packets, fourth):
            walk = dict(acknowledged=ack, offers=[{}]*packets, repeated_steps=2*packets,
                        progress=dict(regional=dict(idle_ticks=idle)))
            decisions = [dict(request=i, reason="") for i in range(1, 4)]
            if fourth is not None:
                decisions.append(dict(request=4, reason=fourth))
            return dict(walks=dict(B=walk), eligibility=dict(scores=dict(decisions=decisions)))
        a = visit(192, 7, 35, None)
        b = visit(192, 4, 37, "view tick expired")
        c = visit(190, 1, 38, "")
        rows = [dict(seed=42, cell=cell, left=x, right=y)
                for cell, x, y in (("wt-ab", a, b), ("wt-ba", c, a))]
        paired = self.compare["selector_pairs"](rows)
        self.assertEqual(paired["completions"], dict(both=1, trial_only=1))
        self.assertEqual(paired["completed_deltas"], [
            dict(seed=42, cell="wt-ab", packets=2, repeated_steps=4, idle_ticks=-3)])
        self.assertEqual(paired["score_transitions"][-2:], [
            dict(request=4, control="missing", trial="view tick expired", count=1),
            dict(request=4, control="scored", trial="missing", count=1)])

    def test_fourth_request_counts_only_complete_concurrent_intervals(self):
        measure = self.compare["fourth_request"]
        rows = [dict(session=2, kind="welcome"), dict(kind="display", read_us=20),
                dict(kind="state", read_us=21), dict(kind="display", read_us=29),
                dict(kind="state", read_us=30)]
        writers = {2: [dict(lane="game", before_us=t, after_us=t+1, start=0, end=50)
                       for t in (20, 22, 29)]}
        frames = {10: (20, 22), 11: (24, 25), 12: (29, 30)}
        events = [dict(request=i, stream=dict(session=2, reader_task=1, read_us=t))
                  for i, t in enumerate([1, 5, 15, 30], 1)]
        events[-1].update(sdk_write=dict(stamps_us=[18, 19, 20]), view=9, final_tick=11,
                          gateway_us=32, poll_us=[24, 25])
        self.assertIsNone(measure(events[:3], rows, writers, frames))
        report = measure(events, rows, writers, frames)
        self.assertEqual(report["polls"], [2])
        self.assertEqual(report["write_margin_us"], [4, 5])
        self.assertEqual(report["read_margin_us"], [-6, -5])
        self.assertEqual([report[k] for k in ("display_reads", "state_reads", "game_writes", "game_bytes")],
                         [1, 1, 1, 50])
        events[-1]["stream"]["reader_task"] = 2
        with self.assertRaisesRegex(ValueError, "wrong action reader"):
            measure(events, rows, writers, frames)

    def test_walk_capacity_crosses_only_below_168_and_replays_service(self):
        replay = self.compare["walk_reachability"]
        batches = [dict(ack=0, through=24, offset=16, send_us=[1, 2])]
        slots = {i: (min(24, 2*(i-118)), 24) for i in range(119, 220)}
        polls = {i: (10*i, 10*i+1) for i in slots}
        def run(offers=batches, stamp=1189):
            return replay(100, offers, [(119, 24)], [(stamp, 24)], slots, polls,
                          [dict(offset=119, applied=24)])
        report = run()
        self.assertEqual(report["first_unreachable"],
                         dict(offset=48, applied=24, ceiling=166, cutoff_us=[1480, 1481]))
        self.assertEqual(report["spare_packets"], 39)
        self.assertIsNone(report["first_terminal_state"])
        with self.assertRaisesRegex(ValueError, "wrong walk replay budget"):
            run(batches*41)
        with self.assertRaisesRegex(ValueError, "wrong walk replay cutoff"):
            run(stamp=1192)
        slots[147] = (23, 24)
        with self.assertRaisesRegex(ValueError, "walk service replay mismatch"):
            run()

    def test_walk_gap_counts_only_strictly_concurrent_receipts(self):
        measure = self.compare["walk_gap"]
        rows = [dict(kind="other", read_us=t) for t in (1, 100, 103, 120, 200)]
        ticks = [dict(offset=i, pop_us=t-1, state_us=t, display_us=None, ack=i)
                 for i, t in enumerate((103, 110, 120))]
        gap = measure(rows, 10, 100, 120, {"B-new": ticks})
        self.assertEqual(gap["duration_us"], 17)
        self.assertEqual(gap["during"]["B-new"], dict(pops=2, displays=0, states=[1], ack=1))
        self.assertIsNone(measure(rows, 10, 120, 120, {}))

    def test_walk_progress_keeps_unseen_state_and_checks_common_ack(self):
        measure = self.compare["walk_progress"]
        window = dict(first=10, offers=[dict(offset=1, applied_us=50, through=24, ack=0)])
        rows = [dict(kind="display", tick=11, read_us=49, applied_us=50, sent_steps=[9, 1, 24])]
        queue = {((i, 10, "state", 0), "pop"): (15, 16, 10) for i in range(3)}
        def replay(ack=2):
            readers = {label: dict(session=i, firstDisplays=[], states=[] if i == 0 else
                            [dict(tick=10, prepared=10, received=20, applied=2 if i == 1 else ack)])
                       for i, label in enumerate(("B-player", "B-old", "B-new"))}
            return measure(readers, window, {}, queue, dict(resumed_us=30), rows)
        result = replay()
        player = result["timeline"]["B-player"][0]
        self.assertEqual((player["pop_us"], player["state_us"], player["ack"]), (15, None, None))
        self.assertEqual(result["batches"][0]["ack"], 0)
        with self.assertRaisesRegex(ValueError, "conflicting walk acknowledgement"):
            replay(3)
        del queue[((1, 10, "state", 0), "pop")]
        with self.assertRaisesRegex(ValueError, "unmatched walk State pop"):
            replay()

    def test_score_state_progress_excludes_older_packets_and_boundary_ties(self):
        measure = self.compare["score_state_progress"]
        delivery = dict(write_us=[20, 25], sdk=dict(stamps_us=[100, 105, 110, 115, 120]))
        rows = [dict(tick=t, prepared=p, received=r) for t, p, r in
                [(1, 21, 40), (2, 25, 50), (4, 60, 70), (3, 35, 75), (5, 80, 100)]]
        self.assertEqual(measure(delivery, rows), dict(count=2, newest_tick=4, last_to_chunk_us=25))
        self.assertEqual(measure(delivery, rows[:2]), dict(count=0, newest_tick=None, last_to_chunk_us=None))

    def test_score_delivery_checks_both_neighbours_and_shared_chunks(self):
        measure = self.compare["score_delivery"]
        index = {(1, 3, "left"): dict(accepted="true", end=33, before_us=51, after_us=55, stream=4),
                 (1, 3, "right"): dict(accepted="true", start=51, before_us=70, after_us=71, stream=4)}
        bracket = dict(previous=dict(entity=3, digest="left", received=85, sdk_stream_us=[66, 67, 69, 70, 80]),
                       next=dict(entity=3, digest="right", received=98, sdk_stream_us=[74, 76, 80, 83, 97]),
                       bytes=17, sdk_stream_us=[66, 70, 71, 72, 88])
        pause = dict(before_us=20, resume_us=40, resumed_us=42)
        def replay(sample):
            return measure(index, 1, sample, 10, 91, pause)
        row = replay(bracket)
        self.assertTrue(row["across_pause"])
        self.assertEqual(row["resume_to_write_us"], [13, 30])
        self.assertEqual(row["write_to_chunk_us"], [-4, 11])
        self.assertEqual(row["sdk"]["chunk_to_read_us"], 25)
        self.assertEqual(row["sdk"]["delivery_us"], 16)
        for stamps in (None, [65, 70, 71, 72, 88], [66, 70, 71, 72, 79], [75, 76, 77, 78, 89]):
            with self.assertRaises(ValueError):
                replay(dict(bracket, sdk_stream_us=stamps))
        with self.assertRaises(ValueError):
            replay(None)

    def test_score_receipt_requires_both_observers(self):
        measure = self.compare["score_receive_summary"]
        reader = dict(writes=[dict(sdk={})])
        score = dict(revision=1, readers={"B-old": reader, "B-new": {}, "B-player": reader})
        with self.assertRaisesRegex(ValueError, "missing B score"):
            measure([score], "writes")

    def test_score_bracket_matches_one_stream_and_allows_late_writer_resumption(self):
        measure = self.compare["score_bracket"]
        left = dict(stream=4, end=50, after_us=100, accepted="true")
        right = dict(stream=4, start=180, before_us=120, accepted="true")
        bracket = dict(previous=dict(entity=3, digest="first", received=101),
                       next=dict(entity=7, digest="last", received=150), bytes=128)

        def replay(row=right, sample=bracket):
            return measure({(1, 3, "first"): left, (1, 7, "last"): row}, 1, sample, 80, 110)

        result = replay()
        self.assertEqual(result["recorded_to_write_us"], [20, 40])
        self.assertEqual(result["write_to_read_us"], [-10, 10])
        self.assertIsNone(replay(sample=None))
        for bad in (dict(stream=0), dict(start=179), dict(before_us=99), dict(accepted="false")):
            with self.assertRaises(ValueError):
                replay(dict(right, **bad))
        with self.assertRaises(ValueError):
            replay(sample=dict(bracket, previous=dict(entity=7, digest="first", received=101)))

    def score_fixture(self):
        readers = {f"{region}-{role}": dict(session=n, action_us=[15, 45], tag_us=[16, 47], last_us=60,
                                           visibility=[[dict(received=1, present=True)] for _ in range(2)])
                   for region in "AB" for n, role in enumerate(("player", "old", "new"), 1)}
        decisions, actions = [], []
        for n, (reason, stage, revision) in enumerate([("", None, 1), ("view tick expired", "history", 1),
                                                     ("view tick unavailable", "presence", 1), ("", None, 2)], 1):
            decisions.append(dict(request=n, reason=reason, revision=revision, reply_us=10*n+3,
                                  outcome=[0]*4 if reason else [1, 8, revision, 100+n]))
            actions.append(dict(actor=7, epoch=1, session=1, request=n, reason=reason, adjudication_tick=100+n,
                                status="Rejected" if reason else "Ok", lookup_unix_us=10*n,
                                recorded_unix_us=10*n+1, reply_queued_unix_us=10*n+2,
                                regional_checks=dict(failed_at=stage), durable_result=[] if reason else [8, 1]))
        return dict(ids=[7, 8], epoch=1, revision=2, decisions=decisions, readers=readers), actions

    def test_missing_late_requests_are_diagnostic_only(self):
        scores, actions = self.score_fixture()
        scores["revision"] = 1
        scores["decisions"].pop()
        actions.pop()
        for reader in scores["readers"].values():
            reader["tag_us"].pop()
            reader["action_us"].pop()
        history = self.compare["score_history"]
        with self.assertRaisesRegex(ValueError, "incomplete score decisions"):
            history(scores, actions)
        history(scores, actions, expected=3)
        with self.assertRaisesRegex(ValueError, "incomplete score decisions"):
            history(scores, actions[:-1], expected=3)

        scores["decisions"].pop()
        with self.assertRaisesRegex(ValueError, "incomplete score decisions"):
            history(scores, actions[:-1])
        history(scores, actions[:-1], expected=2)
        with self.assertRaisesRegex(ValueError, "incomplete score decisions"):
            history(scores, actions, expected=2)

    def test_unrecovered_zero_revision_requires_evidence_of_final_absence(self):
        scores, actions = self.score_fixture()
        scores.update(revision=0, decisions=[dict(scores["decisions"][1], request=1, revision=0)])
        actions = [dict(actions[1], request=1)]
        for reader in scores["readers"].values():
            reader.update(action_us=[], tag_us=[])
        reader = scores["readers"]["A-player"]
        reader["visibility"][1].append(dict(received=20, present=False))
        history = self.compare["score_history"]
        with self.assertRaisesRegex(ValueError, "missing score re-entry"):
            history(scores, actions, expected=1, unrecovered=True)
        reader["missing"] = [8]
        with self.assertRaisesRegex(ValueError, "unexpected final score absence"):
            history(scores, actions, expected=1)
        history(scores, actions, expected=1, unrecovered=True)
        decision, = scores["decisions"]
        self.assertEqual(decision["at_reply"]["A-player"], [0, None])
        self.assertEqual(decision["reentry"], [
            dict(reader="A-player", component="tag_us", after_us=None, revision=None)])
        reader["missing"] = [7]
        with self.assertRaisesRegex(ValueError, "unexpected final score absence"):
            history(scores, actions, expected=1, unrecovered=True)

    def test_score_replay_distinguishes_absence_from_a_zero_score(self):
        scores, actions = self.score_fixture()
        reader = scores["readers"]["A-old"]
        reader["visibility"][1] += [dict(received=20, present=False), dict(received=38, present=True)]
        self.compare["score_history"](scores, actions)
        first, expired, unavailable, last = scores["decisions"]
        self.assertEqual((first["all_readers_us"], last["max_component_gap_us"]), (5, 2))
        self.assertEqual(expired["at_reply"]["A-old"], [1, None])
        self.assertEqual(unavailable["at_reply"]["B-player"], [1, 1])
        self.assertEqual(unavailable["reentry"], [dict(reader="A-old", component="tag_us", after_us=5, revision=1)])
        reader["visibility"][1].pop()
        with self.assertRaisesRegex(ValueError, "missing score re-entry"):
            self.compare["score_history"](scores, actions)

    def test_score_replay_rejects_mismatched_clocks_revisions_and_reasons(self):
        for mutate in (lambda s, a: s["readers"].pop("B-new"),
                       lambda s, a: s["decisions"][1].update(revision=2),
                       lambda s, a: s["decisions"][2].update(outcome=[1, 8, 2, 103]),
                       lambda s, a: s["readers"]["B-player"].update(action_us=[9, 45]),
                       lambda s, a: s["readers"]["B-old"].update(tag_us=[16]),
                       lambda s, a: a[1]["regional_checks"].update(failed_at="presence"),
                       lambda s, a: a[2].update(durable_result=[1]),
                       lambda s, a: a[0].update(session=3)):
            scores, actions = self.score_fixture()
            mutate(scores, actions)
            with self.assertRaises(ValueError):
                self.compare["score_history"](scores, actions)

    def test_pair_budget_exhausts_spacing_and_retains_two_later_slots(self):
        measure = self.compare["pair_budget"]
        before = [112, 114, 134, 136]
        bounds = {112: [1, 3], 114: [6, 8], 134: [9, 10], 136: [4, 5]}
        for rest in ([198, 219], [175, 220], [219, 175]):
            self.assertIsNone(measure(before+rest, 100, 140, bounds)["best"])
        result = measure(before+[201, 175, 197], 100, 140, bounds)
        self.assertEqual(result["pairs"], 3)
        self.assertEqual(result["best"], dict(offsets=[14, 36], margin_us=[4, 5]))
        self.assertEqual(result["upper_us"], 5)

    def test_pre_pause_budget_stops_before_unavailable_presence(self):
        measure = self.compare["pre_pause_budget"]
        frames = {138: (80, 81), 139: (90, 92), 140: (100, 101)}
        self.assertEqual(measure(frames, 138, 140, 70), [10, 11])
        self.assertEqual(measure(frames, 140, 140, 70), [20, 22])
        self.assertEqual(measure(frames, 143, 140, 95), [-5, -3])

    def test_pair_cost_uses_separate_enqueue_intervals_in_request_order(self):
        measure = self.compare["pair_budget"]
        bounds = {114: [15, 17], 136: [10, 14]}
        result = measure([114, 136, 158, 180], 100, 140, bounds, [(11, 12), (6, 9)])
        self.assertEqual(result["best"], dict(offsets=[14, 36], margin_us=[1, 6]))
        self.assertEqual(result["upper_us"], 6)
        reverse = measure([114, 136, 158, 180], 100, 140, bounds, [(6, 9), (11, 12)])
        self.assertEqual(reverse["best"]["margin_us"], [-2, 3])

    def test_sdk_capture_orders_equal_receipts_by_ordinal_and_preserves_end(self):
        reorder = self.compare["sdk_capture"]
        header = b"OWC1"+(1).to_bytes(4, "little")+b"W"
        def packet(t, payload):
            return t.to_bytes(8, "little")+b"12345678"+len(payload).to_bytes(4, "little")+payload
        raw = header+packet(11, b"state")+packet(12, b"held")+packet(15, b"end")
        rows = [dict(kind="state", read_us=11, sdk_input=[2, 10, False]),
                dict(kind="display", read_us=12, sdk_input=[1, 10, True]), dict(kind="end")]
        self.assertEqual(reorder(raw, rows), header+packet(10, b"held")+packet(10, b"state")+packet(15, b"end"))
        for invalid in [raw[:-1], raw+b"x", raw[4:]]:
            with self.assertRaises(ValueError):
                reorder(invalid, rows)
        for change in (dict(read_us=12), dict(sdk_input=[1, 10, False]), dict(sdk_input=[2, 12, False])):
            with self.assertRaises(ValueError):
                reorder(raw, [dict(rows[0], **change), *rows[1:]])

    def test_sdk_order_recomputes_state_lead_spacing_cost_and_poll_ties(self):
        project = self.compare["sdk_projection"]
        frames = {i: (100*i, 100*i+2, 100*i+5, i*33_333_333) for i in range(100, 230)}
        ticks = [112, 113, 134, 135, 157, 179, 201]
        replay = dict(candidates=[dict(tick=t, newestState=t+(4 if t == 112 else 1),
                                       read_us=t*100+10, applied_us=t*100+20) for t in ticks],
                      triggers=[113, 135, 157, 179])
        evictions = {t: t+9 for t in ticks}
        paths = [dict(request=1, enqueue_cost_us=[578, 580]), dict(request=2, enqueue_cost_us=[383, 384])]
        def run(costs):
            return project(replay, 100, 3, costs, frames, evictions, 140)["slots"]
        slots = run(paths)
        self.assertEqual([s["offset"] for s in slots], [13, 35, 57, 79])
        self.assertEqual(slots[0]["arrival"], "overlap")
        self.assertEqual(slots[0]["margin_us"], [0, 4])
        self.assertEqual(slots[1]["cutoff"], 39)
        self.assertEqual(slots[1]["arrival"], "after")
        self.assertNotIn("arrival", slots[2])
        self.assertEqual(run(paths[:1])[1]["arrival"], "missing_cost")
        with self.assertRaisesRegex(ValueError, "wrong SDK order cost"):
            run(paths[::-1])
        replay["triggers"][0] = 112
        with self.assertRaisesRegex(ValueError, "trigger mismatch"):
            run(paths)

    def test_pre_pause_path_separates_hold_and_signed_sdk_return(self):
        trace = self.compare["pre_pause_path"]
        frames = {136: (8, 9, 10), 139: (80, 82), 140: (99, 100)}
        event = dict(request=2, view=136, decision=140, final_tick=142, applied_us=60,
                     gateway_us=81, send_us=[65, 85], sdk=dict(reader_wait_us=20), display=dict(read_us=55))
        action = dict(immediate=event, capture_unix_us=10, region_unix_us=95,
                      lookup_unix_us=110, gateway_sent_unix_us=96)
        hold = dict(first_us=30, release_us=48)
        path = trace(action, frames, 140, hold)
        self.assertEqual(path["stages_us"], dict(display=25, held=13, reader=7, apply=5, dispatch=5,
                                                sdk_send=20, transit=-4, gateway_to_region=14, region_to_lookup=15))
        self.assertEqual(path["enqueue_cost_us"], [21, 35])
        self.assertEqual(path["margin_us"], [-15, 1])
        self.assertEqual(path["arrival"], "overlap")
        self.assertFalse(path["decision_before_pause"])
        with self.assertRaisesRegex(ValueError, "unexpected unheld reader delay"):
            trace(action, frames, 140, None)
        direct = trace(dict(action, immediate=dict(event, sdk=dict(reader_wait_us=0))), frames, 140, None)
        self.assertEqual(direct["stages_us"]["held"], 0)
        self.assertEqual(direct["stages_us"]["display"], 45)
        for bad in (dict(capture_unix_us=11), dict(lookup_unix_us=98), dict(region_unix_us=101)):
            with self.assertRaises(ValueError):
                trace(dict(action, **bad), frames, 140, hold)

    def test_pre_pause_summary_keeps_ties_missing_costs_and_impossible_pairs(self):
        summarize = self.compare["pre_pause_summary"]
        first = dict(request=1, stages_us=dict(held=8), arrival="before", decision_before_pause=True)
        second = dict(request=2, stages_us=dict(held=0), arrival="after", decision_before_pause=False)
        rows = [dict(pre_pause_paths=[first]), dict(pre_pause_paths=[first, second], priced_pair=dict(pairs=0))]
        for lo, hi in [(0, 1), (-1, 0), (1, 2), (-2, -1)]:
            rows.append(dict(pre_pause_paths=[first, second],
                             priced_pair=dict(pairs=1, best=dict(margin_us=[lo, hi]), upper_us=hi)))
        report = summarize(rows)
        self.assertEqual(report["pairs"], dict(missing_cost=1, no_pair=1, overlap=2, before=1, after=1))
        self.assertEqual(report["slots"][1]["missing"], 1)
        self.assertEqual(report["slots"][0]["decided_before_pause"], 6)
        self.assertEqual(report["slots"][1]["stages_us"]["held"]["n"], 5)

    def test_held_slot_failures_keep_their_stage_and_position(self):
        visit = dict(eligibility=dict(first=100), immediate=[
            dict(request=1, view=112, decision=120, reason="view tick expired"),
            dict(request=2, view=137, decision=140, reason="view tick unavailable")],
            rejections=[dict(request=1, checks=dict(failed_at="history")),
                        dict(request=2, checks=dict(failed_at="presence"))])
        slots = self.compare["held_outcomes"]([visit])
        self.assertEqual([s["failures"] for s in slots], [{"history": 1}, {"presence": 1}, {}, {}])
        self.assertEqual(slots[1]["view_and_decision"], [[37, 40]])
        self.assertEqual([s["missing"] for s in slots], [0, 0, 1, 1])

    def test_held_selection_requires_actual_overtaking(self):
        measure = self.compare["held_selection"]
        hold = dict(count=3, release=17, release_us=90, wait_us=42)
        first = dict(offset=12, lead=5, read_us=91, remaining_us=[-2, -1])
        later = dict(offset=15, lead=2, read_us=96, remaining_us=[90, 91])
        def check(a, b, delay=hold):
            return measure(dict(hold=delay, view_plans=[dict(limit=None, slots=[a]), dict(limit=2, slots=[b])]), 2)
        self.assertEqual(check(first, later)["skipped_ticks"], 3)
        for args in ((first, later, None), (first, later, dict(hold, count=0)), (first, first),
                     (dict(first, read_us=89), later), (first, dict(later, lead=3))):
            with self.assertRaises(ValueError):
                check(*args)

    def test_view_slots_use_only_eligible_receipts_and_recompute_spacing(self):
        slots = self.compare["view_slots"]
        candidates = [dict(tick=t, newestState=state) for t, state in
                      [(111, None), (112, 117), (113, 117), (115, 117), (134, 135),
                       (137, 137), (159, 158), (181, 181), (210, 220), (220, 220)]]
        for limit, ticks in [(None, [112, 134, 159, 181]), (2, [115, 137, 159, 181]), (0, [137, 159, 181])]:
            self.assertEqual([r["tick"] for r in slots(candidates, 100, limit)], ticks)
        self.assertEqual(slots([dict(tick=219, newestState=None)], 100, 0)[0]["tick"], 219)

    def test_tail_pair_requires_equal_view_limit_and_exactly_one_deferred_arm(self):
        a = dict(server="release", manifest="bridge", readers="six", netem_seed=101,
                 reader_args=["gateway", "cadence"], view_lead=3)
        b = dict(a, defer_tail=True)
        match = self.compare["match"]
        self.assertEqual(match([(a, b)], cadence=True, discovery=True, view_lead=3, compare_tail=True)["left"],
                         "release")
        for pair in ((a, a), (b, a), (b, b), (dict(a, view_lead=None), b), (a, dict(b, view_lead=2)),
                     (dict(a, walk_delay=16), b)):
            with self.assertRaises(ValueError):
                match([pair], cadence=True, discovery=True, view_lead=3, compare_tail=True)
        with self.assertRaisesRegex(ValueError, "final slot pairing"):
            match([(dict(a, view_lead=None), b)], cadence=True, discovery=True, view_lead=3)

    def test_view_pair_keeps_both_reader_schedules_identical(self):
        match = self.compare["match"]
        a = dict(server="release", manifest="bridge", readers="six", netem_seed=101,
                 reader_args=["gateway", "cadence"])
        b = dict(a, view_lead=2)
        self.assertEqual(match([(a, b)], cadence=True, discovery=True, view_lead=2)["left"], "release")
        for pair in ((a, a), (b, a), (dict(a, reader_args=["gateway"]), b), (a, dict(b, view_lead=1)),
                     (a, dict(b, hold_view=True)),
                     (a, dict(b, server="dev"))):
            with self.assertRaises(ValueError):
                match([pair], cadence=True, discovery=True, view_lead=2)

    def test_display_write_matches_raw_component_and_queue(self):
        measure = self.compare["display_times"]
        action = dict(session=7, request=1, view_tick=41, capture_unix_us=10,
                      immediate=dict(applied_us=60, poll_us=[70, 71]))
        display = dict(session=7, entity=10, tick=41, request=1, digest="display", read_us=55, bytes=128)
        queue = {((7, 41, "display", 10), "pop"): (15, 15, 0)}
        write = dict(kind="change", entity=10, digest="display", lane="game", stream=4, accepted="true",
                     start=12, end=142, dequeued_us=18, before_us=20, after_us=25)
        for end in (25, 58):
            measure([action], [display], queue, {7: [dict(write, after_us=end)]})
            v = action["immediate"]["display"]
            self.assertEqual(v["read_minus_poll_us"], [-16, -15])
            self.assertEqual(v["return_to_read_us"], 55-end)
            self.assertEqual(sum(v[k] for k in ("pop_to_dequeue_us", "dequeue_to_write_us",
                                                "in_write_us", "return_to_read_us")), 40)
        for bad in (dict(digest="other"), dict(entity=11), dict(accepted="false"), dict(end=141),
                    dict(dequeued_us=14), dict(before_us=56), dict(lane="other")):
            with self.assertRaises(ValueError):
                measure([action], [display], queue, {7: [dict(write, **bad)]})
        for wrong in ({7: [write, write]}, {8: [write]}):
            with self.assertRaises(ValueError):
                measure([action], [display], queue, wrong)
        with self.assertRaises(ValueError):
            measure([action], [display], {}, {7: [write]})
        samples = [23, 24, 28, 37, 51]
        measure([action], [dict(display, sdk_stream_us=samples)], queue, {7: [write]}, sdk_receive=True)
        sdk = action["immediate"]["sdk"]
        self.assertEqual((sdk["return_to_chunk_us"], sdk["capacity_us"], sdk["delivery_us"]), (-2, 9, 14))
        self.assertEqual(sdk["chunk_minus_poll_us"], [-48, -47])
        self.assertEqual(sdk["chunk_to_read_us"], 32)
        measure([action], [dict(display, sdk_stream_us=samples, sdk_read_us=52)], queue, {7: [write]}, True)
        sdk = action["immediate"]["sdk"]
        self.assertEqual((sdk["chunk_to_read_us"], sdk["reader_wait_us"], sdk["consumer_us"]), (29, 3, 1))
        for bad_read in (50, 56):
            with self.assertRaisesRegex(ValueError, "SDK receive"):
                measure([action], [dict(display, sdk_stream_us=samples, sdk_read_us=bad_read)], queue, {7: [write]}, True)
        for bad in (None, samples[:-1], [19, 24, 28, 37, 51], [23, 24, 37, 28, 51], [23, 24, 28, 37, 56]):
            with self.assertRaisesRegex(ValueError, "SDK receive"):
                measure([action], [dict(display, sdk_stream_us=bad)], queue, {7: [write]}, sdk_receive=True)

    def test_walk_display_compares_state_in_receipt_order(self):
        measure = self.compare["walk_times"]
        display = dict(session=7, entity=10, tick=41, digest="display", read_us=55, bytes=42,
                       applied_us=56, sdk_stream_us=[44, 45, 46, 47, 54])
        queue = {((7, 41, "display", 10), "pop"): (15, 15, 0)}
        write = dict(kind="change", entity=10, digest="display", lane="game", stream=4, accepted="true",
                     start=12, end=55, dequeued_us=18, before_us=20, after_us=25)
        offer = dict(offset=3, ack=6, through=30, applied_us=56, states=2)
        states = [dict(offset=5, applied=6, read_us=39, applied_us=40),
                  dict(offset=2, applied=2, read_us=42, applied_us=43)]
        window = dict(first=38, offers=[offer], states=states)

        def replay(row=display):
            return measure(window, [row], queue, {7: [write]}, {41: (8, 9, 10)})[0]

        item = replay()
        self.assertIsNone(item["same_tick"])
        self.assertEqual((item["ack"], item["newest_state"]), (6, 5))
        self.assertNotIn("chunk_minus_poll_us", item["sdk"])
        states.append(dict(offset=3, applied=4, read_us=65, applied_us=66))
        self.assertEqual(replay()["same_tick"]["ahead_us"], -10)
        states[1]["offset"] = 3
        states.pop()
        self.assertEqual(replay()["same_tick"]["ahead_of_chunk_us"], 2)
        for bad in (dict(session=8), dict(applied_us=57), dict(sdk_stream_us=None)):
            with self.assertRaises(ValueError):
                replay(dict(display, **bad))
        offer["ack"] = 2
        with self.assertRaisesRegex(ValueError, "acknowledgement"):
            replay()

    def test_gateway_trial_matches_six_handshakes_and_two_lookups(self):
        measure = self.compare["connection_times"]
        labels = [f"{side}-{role}" for side in "AB" for role in ("player", "new", "old")]
        rows = [dict(label=label, start_us=10*i, connect_us=10*i+2, end_us=10*i+9,
                     port=7878 if i < 3 else 7880, lookup=i in (0, 3)) for i, label in enumerate(labels)]
        joins = [dict(label=label, at_us=10*i+4) for i, label in enumerate(labels)]
        self.assertEqual(measure(rows, joins, "ba", True),
                         dict(lookups=2, lookup_us=4, connect_us=42, elapsed_us=59, join_span_us=50))
        control = [dict(row, lookup=True) for row in rows]
        self.assertEqual(measure(control, joins, "ba", False)["lookup_us"], 12)
        for i, change in [(1, dict(lookup=True)), (3, dict(lookup=False)), (4, dict(port=7878)),
                          (5, dict(start_us=48)), (0, dict(end_us=3))]:
            with self.assertRaises(ValueError):
                measure(rows[:i]+[dict(rows[i], **change)]+rows[i+1:], joins, "ba", True)
        with self.assertRaises(ValueError):
            measure(rows, joins, "ab", True)
        a = dict(server="release", manifest="bridge", readers="six", netem_seed=73, reader_args=[])
        b = dict(a, reader_args=["gateway"])
        match = self.compare["match"]
        self.assertEqual(match([(a, b)], discovery=True)["left"], "release")
        shared = dict(b, reader_args=["gateway", "cadence"])
        self.assertEqual(match([(b, shared)], discovery=True, cadence=True)["left"], "release")
        for pair in ((a, shared), (b, b), (shared, b), (b, dict(shared, server="dev"))):
            with self.assertRaises(ValueError):
                match([pair], discovery=True, cadence=True)
        for bad in (a, dict(b, server="dev"), dict(b, reader_args=["cadence"])):
            with self.assertRaises(ValueError):
                match([(a, bad)], discovery=True)

    def test_third_view_clips_sync_at_both_resume_and_assembly(self):
        budget = self.compare["third_view_budget"]
        pause = dict(resume_us=25, resumed_us=40)
        eligibility = dict(first=100, last=219, latestThird=197,
                           previousPublication=dict(min_us=-40, max_us=-10, order="early"))
        a = [dict(tick=t, assembly_us=[90, 100]) for t in range(100, 220)]
        b = []
        for t in range(100, 220):
            start = (t-196)*100 + 20
            b.append(dict(tick=t, record_span_us=[start, start+90], publication_us=[start+40, start+60],
                          update_span_us=[start-2, start+96], assembly_us=[start+91, start+93],
                          record_us=dict(file_sync=30, directory_sync=20)))
        clocks = {side: dict(first=100, last=219, phases=rows) for side, rows in zip("AB", (a, b))}
        result = budget(pause, clocks, eligibility)
        self.assertEqual(result["min_us"], dict(available=50, record=50, file_sync=20, directory_sync=10,
                                                other_record=20, outside_record=0))
        self.assertEqual(result["max_us"], dict(available=75, record=75, file_sync=30, directory_sync=20,
                                                other_record=25, outside_record=0))
        self.assertEqual(result["to_publication"]["max_us"]["directory_sync"], 0)
        self.assertEqual(result["to_publication"]["min_us"]["file_sync"], 20)
        self.assertEqual(result["excess_over_sync"], dict(min_us=-70, max_us=-30))
        self.assertEqual(result["outside_sync"]["min_us"]["total"], 0)
        self.assertEqual(result["outside_sync"]["max_us"]["other_record"], 25)
        a[97]["assembly_us"] = [125, 135]
        eligibility["previousPublication"] = dict(min_us=-75, max_us=-45, order="early")
        # A later record overlaps the deadline, with a ten-unit gap between records.
        upper = budget(pause, clocks, eligibility)["max_us"]
        self.assertEqual((upper["record"], upper["outside_record"], upper["file_sync"]), (100, 10, 35))
        with self.assertRaises(ValueError):
            budget(pause, clocks, dict(eligibility, latestThird=198))
        with self.assertRaises(ValueError):
            budget(dict(pause, resumed_us=126), clocks, eligibility)
        # Include the tail of the preceding update and the gap to the target.
        earlier = budget(dict(resume_us=10, resumed_us=11), clocks, eligibility)
        self.assertEqual(earlier["outside_sync"]["max_us"],
                         dict(total=40, before_record=2, other_record=30, assembly=2, after_record_other=4,
                              between_updates=2))
        b[97]["update_span_us"][0] = 115
        with self.assertRaisesRegex(ValueError, "overlapping update"):
            budget(pause, clocks, eligibility)
        b[97]["update_span_us"][0] = 118
        b[97]["record_span_us"][0] = 109
        with self.assertRaises(ValueError):
            budget(pause, clocks, eligibility)

    def test_only_server_may_differ_within_each_seed(self):
        match = self.compare["match"]
        a = dict(server="dev", manifest="bridge", readers="six", netem_seed=42)
        b = dict(a, server="release")
        c, d = (dict(item, netem_seed=73) for item in (a, b))
        self.assertEqual(match([(a, b), (c, d)])["right"], "release")
        for pairs in ([(a, a)], [(a, d)], [(a, b), (a, b)], [(a, b), (d, c)],
                      [(a, dict(b, readers="other"))], [(a, dict(b, manifest="other"))],
                      [(a, b), (dict(c, readers="other"), dict(d, readers="other"))]):
            with self.assertRaises(ValueError):
                match(pairs)

    def test_refill_requires_the_same_server_and_exactly_one_changed_option(self):
        match = self.compare["match"]
        a = dict(server="release", manifest="bridge", readers="six", netem_seed=73, reader_args=[])
        b = dict(a, reader_args=["refill"])
        self.assertEqual(match([(a, b)], refill=12)["left"], "release")
        early = dict(a, reader_args=["refill18"])
        self.assertEqual(match([(a, early)], refill=18)["right"], "release")
        for pair in ((a, early), (a, a), (b, a), (a, dict(b, server="dev")), (a, dict(b, reader_args=["delay"]))):
            with self.assertRaises(ValueError):
                match([pair], refill=12)
        with self.assertRaises(ValueError):
            match([(a, dict(b, server="dev"))])

    def test_cadence_pair_only_changes_reader_mode(self):
        match = self.compare["match"]
        a = dict(server="release", manifest="bridge", readers="six", netem_seed=73, reader_args=[])
        b = dict(a, reader_args=["cadence"])
        self.assertEqual(match([(a, b)], cadence=True)["right"], "release")
        for pair in ((a, a), (b, a), (a, dict(b, server="dev")), (a, dict(b, reader_args=["refill"]))):
            with self.assertRaises(ValueError):
                match([pair], cadence=True)
        with self.assertRaises(ValueError):
            match([(a, b)], cadence=True, refill=12)

    def test_pool_complete_cycles_including_short_series(self):
        a = dict(cycles=1, update_ns=1000000, gap_ns=500000, record_us=400, sync_us=300,
                 drain_us=30000, strict_failure=None, eligibility=dict(margin=0))
        b = dict(a, cycles=3, update_ns=9000000, drain_us=60000, strict_failure="no complete sporting series",
                 eligibility=dict(margin=-2))
        summary = self.compare["aggregate"]([a, b])
        self.assertEqual(summary["strict_passes"], 1)
        self.assertEqual(summary["margin_ticks"], [0, -2])
        self.assertEqual(summary["per_cycle_ms"], dict(update=2.5, gap=0.25, record=0.2, sync=0.15))
        self.assertEqual(summary["drain_ms"]["max"], 60)

    def test_unconfirmed_drain_keeps_failure_without_inventing_a_duration(self):
        unknown = dict(strict_failure="no sustained recovery", drain_us=None, eligibility=dict(margin=None),
                       cycles=99, update_ns=999999999)
        known = dict(strict_failure=None, drain_us=3000, eligibility=dict(margin=12),
                     cycles=2, update_ns=2000000, gap_ns=0, record_us=0, sync_us=0)
        summary = self.compare["aggregate"]([unknown, known])
        self.assertEqual((summary["visits"], summary["strict_passes"], summary["unconfirmed_drains"]), (2, 1, 1))
        self.assertEqual(summary["margin_ticks"], [None, 12])
        self.assertEqual(summary["drain_ms"]["n"], 1)
        self.assertEqual(summary["per_cycle_ms"]["update"], 1)
        untimed = self.compare["aggregate"]([unknown])
        self.assertEqual(untimed["drain_ms"], {"n": 0})
        self.assertIsNone(untimed["per_cycle_ms"])


class PeerPause(unittest.TestCase):
    audit = runpy.run_path(str(Path(__file__).with_name("audit-mirror-s5.py")))

    def test_live_selector_validates_timers_dispatch_and_cancellation(self):
        def send(n, tick, elapsed, due=None):
            kind = "timer" if due else "display"
            return dict(kind=kind, tick=tick, applied_us=100+elapsed, sent_steps=[8, 1, 24],
                        walk_send_us=[101+elapsed, 102+elapsed], walk_stream=False,
                        walk_selector=dict(number=n, trigger=kind, offset=tick-100, elapsed_us=elapsed, due_us=due))
        rows = [dict(kind="welcome", first=100), send(1, 116, 0), send(2, 116, 6000, 5000),
                send(3, 116, 21500, 20000), dict(kind="end", actor=8)]
        audit = self.audit["selector_walk"]
        self.assertEqual(len(audit(rows, 16, 2)), 3)
        for bad in (send(3, 116, 19000, 20000), send(3, 117, 21500, 20000),
                    send(3, 116, 21500, 5000), send(4, 116, 21500, 20000)):
            with self.assertRaises(ValueError):
                audit(rows[:3]+[bad, rows[-1]], 16, 2)
        with self.assertRaises(ValueError):
            audit(rows, 16, 1)
        with self.assertRaises(ValueError):
            audit(rows[:3]+[dict(kind="state", tick=117, applied_us=8000, acks=[[8, 2]])]+rows[3:], 16, 2)
        with self.assertRaises(ValueError):
            audit(rows[:2]+[send(2, 116, 21000, 5000)]+rows[3:], 16, 2)

    def test_sdk_write_preserves_late_writer_resumption(self):
        measure = self.audit["sdk_write_times"]
        item = dict(send_us=[10, 30], stream=dict(read_us=22), poll_us=[24, 25])
        for written in (18, 29):
            measure(item, [11, 14, written])
            trace = item["sdk_write"]
            self.assertEqual(trace["write_to_read_us"], 22-written)
            self.assertEqual(trace["write_minus_poll_us"], [written-25, written-24])
            self.assertEqual(sum(trace[k] for k in ("entry_us", "frame_us", "write_us", "exit_us")), 20)
        for bad in (None, [11, 14], [9, 14, 18], [11, 10, 13], [11, 14, 13], [11, 23, 24],
                    [11, 14, 31], [11, 14, 18.0]):
            with self.assertRaisesRegex(ValueError, "SDK write"):
                measure(item, bad)

    def test_stream_timing_requires_one_frame_per_session_action(self):
        measure = self.audit["stream_times"]
        event = dict(pid=77, reader_task=8, request_id=1, actor=11, read_us=25, framed_us=26,
                     decoded_us=27, queued_us=30)
        def action():
            return dict(session=3, actor=11, transport="webtransport", gateway_pid="77", reader_task=8, request=1,
                        immediate=dict(send_us=[20, 23], gateway_us=32, poll_us=[30, 31]))
        for queued, bounds in ((30, [2, 5]), (35, [0, 5])):
            row = action()
            measure([row], [dict(event, queued_us=queued)], 3, 11)
            trace = row["immediate"]["stream"]
            self.assertEqual(trace["queue_to_gateway_us"], bounds)
            self.assertEqual(trace["read_minus_poll_us"], [-6, -5])
            self.assertEqual(trace["read_to_gateway_us"], 7)
        row = action()
        row["immediate"]["send_us"] = [20, 29]
        measure([row], [event], 3, 11)
        self.assertEqual(row["immediate"]["stream"]["return_to_read_us"], -4)
        for bad in (dict(pid=76), dict(reader_task=9), dict(request_id=2), dict(actor=12),
                    dict(read_us=19), dict(framed_us=24), dict(decoded_us=33, queued_us=34), dict(queued_us=26)):
            with self.assertRaises(ValueError):
                measure([action()], [dict(event, **bad)], 3, 11)
        for events in ([], [event, event], [event, dict(event, request_id=2)]):
            with self.assertRaises(ValueError):
                measure([action()], events, 3, 11)
        with self.assertRaises(ValueError):
            measure([action()], [event], 4, 11)

    def test_immediate_send_retains_overlap_and_signed_return_interval(self):
        measure = self.audit["immediate_times"]
        frames = {t: (10*t-2, 10*t-1, 10*t, t*40_000_000) for t in range(1, 8)}
        action = dict(view_tick=1, request=1, capture_unix_us=10, deadline_ns=240_000_000,
                      gateway_unix_us=58, region_unix_us=62, adjudication_tick=7, reason="view tick expired",
                      eviction=dict(tick=7))
        trigger = dict(shot=1, tick=1, applied_us=14, action_send_us=[17, 60])
        reply = dict(request=1, detail=action["reason"], read_us=85)
        result = measure(action, trigger, reply, frames)
        self.assertEqual((result["final_tick"], result["poll_us"]), (6, [58, 59]))
        self.assertEqual((result["apply_to_send_us"], result["in_send_us"], result["return_to_gateway_us"]),
                         (3, 43, -2))
        self.assertEqual(result["gateway_minus_poll_us"], [-1, 0])
        for gate, expected in ((57, "before"), (58, "overlap"), (59, "overlap"), (61, "after")):
            self.assertEqual(measure(dict(action, gateway_unix_us=gate), trigger, reply, frames)["arrival"], expected)
        early = measure(dict(action, eviction=dict(tick=5)), trigger, reply, frames)
        self.assertEqual(early["final_tick"], 4)
        for bad in (dict(shot=2), dict(tick=3), dict(action_send_us=[12, 16]), dict(action_send_us=[60, 61]),
                    dict(action_send_us=[17, 16]), dict(action_send_us=[17, 86])):
            with self.assertRaises(ValueError):
                measure(action, dict(trigger, **bad), reply, frames)
        del frames[7]
        with self.assertRaises(ValueError):
            measure(action, trigger, reply, frames)

    def test_shared_schedule_requires_exact_state_and_display_sends(self):
        window = self.audit["walk_window"]
        rows = [dict(kind="welcome", first=100, last=219),
                dict(kind="display", tick=139, applied_us=39, sent_steps=[3, 1, 24]),
                dict(kind="state", tick=142, acks=[[3, 6]], prepared_us=42, read_us=43, applied_us=44,
                     sent_steps=[3, 7, 30]),
                dict(kind="display", tick=142, applied_us=45),
                dict(kind="display", tick=217, applied_us=118, sent_steps=[3, 7, 30]),
                dict(kind="end", actor=3, ack=6)]
        self.assertEqual(window(rows, {142: 42}, cadence=True)["repeated_steps"], 42)
        with self.assertRaises(ValueError):
            window(rows, {142: 42})
        rows[3]["sent_steps"] = rows[2]["sent_steps"]
        with self.assertRaisesRegex(ValueError, "shared walk cadence"):
            window(rows, {142: 42}, cadence=True)
        del rows[2]["sent_steps"]
        with self.assertRaisesRegex(ValueError, "shared walk cadence"):
            window(rows, {142: 42}, cadence=True)

    def test_last_slot_can_wait_only_on_a_supported_prefix(self):
        def state(offset, ack):
            return dict(kind="state", tick=offset, applied_us=offset, acks=[[3, ack]])

        def replay(*tail):
            rows = [dict(kind="welcome", first=0), dict(kind="display", tick=0, applied_us=0),
                    *(state(42+i*12, 24*(i+1)) for i in range(6)), *tail, dict(kind="end", actor=3)]
            return self.audit["walk_cadence"](rows, [], defer_tail=True)

        moved = replay(state(117, 166), state(118, 168))
        self.assertEqual((moved["offers"][-1]["offset"], moved["through"]), (118, 192))
        self.assertIsNone(moved["unsupported"])
        self.assertEqual(replay(state(117, 163), state(118, 165))["through"], 187)
        self.assertEqual(replay(state(117, 166), state(119, 167))["through"], 191)
        self.assertEqual(replay(state(117, 166), state(120, 168))["through"], 168)
        self.assertIsNotNone(replay(state(117, 166), state(118, 169))["unsupported"])

    def test_late_start_preserves_the_original_end_and_spacing(self):
        rows = [dict(kind="welcome", first=100, last=219),
                *(dict(kind="display", tick=t, applied_us=t) for t in (100, 115, 116, 117, 119, 219, 220)),
                dict(kind="end", actor=3)]
        offers = self.audit["walk_cadence"](rows, [], delay=16)["offers"]
        self.assertEqual([o["offset"] for o in offers], [16, 19, 119])
        for delay in (-1, 40, True):
            with self.assertRaisesRegex(ValueError, "invalid walk delay"):
                self.audit["walk_window"](rows, {}, cadence=True, delay=delay)

    def test_live_extension_keeps_next_slot_and_checks_marker(self):
        rows = [dict(kind="welcome", first=0, last=119),
                dict(kind="display", tick=16, applied_us=16, sent_steps=[3, 1, 24]),
                dict(kind="display", tick=22, applied_us=22, sent_steps=[3, 1, 24]),
                dict(kind="state", tick=24, acks=[[3, 10]], prepared_us=24, read_us=25, applied_us=26,
                     sent_steps=[3, 11, 34], walk_extension=10),
                dict(kind="display", tick=25, applied_us=27, sent_steps=[3, 11, 34]),
                dict(kind="display", tick=119, applied_us=119, sent_steps=[3, 11, 34]),
                dict(kind="end", actor=3, ack=10)]
        def replay(minimum):
            return self.audit["walk_window"](rows, {24: 24}, cadence=True, delay=16, extension=minimum)
        plan = replay(10)["cadence"]["offers"]
        self.assertEqual([o["offset"] for o in plan], [16, 22, 24, 25, 119])
        self.assertEqual(plan[2]["extension"], 10)
        for n in (0, 9, 12):
            with self.assertRaises(ValueError):
                replay(n)
        rows[3].pop("walk_extension")
        with self.assertRaisesRegex(ValueError, "wrong shared walk cadence"):
            replay(10)

    def test_live_deferred_slot_replays_replacement_and_missing_trigger(self):
        def state(t, ack):
            return dict(kind="state", tick=t, acks=[[3, ack]], prepared_us=t, read_us=t, applied_us=t)

        prefix = [dict(kind="welcome", first=0, last=119),
                  dict(kind="display", tick=0, applied_us=0, sent_steps=[3, 1, 24]),
                  *(dict(state(42+12*i, n), sent_steps=[3, n+1, n+24]) for i, n in enumerate(range(24, 145, 24))),
                  state(117, 166)]
        def replay(*tail):
            rows = [*prefix, *tail, dict(kind="end", actor=3, ack=168 if tail else 166)]
            return self.audit["walk_window"](rows, {i: i for i in range(120)}, cadence=True,
                                              defer_tail=True)["cadence"]["deferred_tail"]

        missing = replay()
        self.assertTrue(missing["changed"])
        self.assertIsNone(missing["replacement"])
        self.assertEqual(missing["through"], 168)
        display = dict(kind="display", tick=118, applied_us=118)
        result = replay(display, state(118, 168), dict(display, applied_us=119, sent_steps=[3, 169, 192]))
        self.assertEqual(result["original"]["offset"], 117)
        self.assertEqual(result["replacement"]["source"], "display")
        self.assertEqual(result["through"], 192)
        with self.assertRaisesRegex(ValueError, "shared walk cadence"):
            replay(display, dict(state(118, 168), sent_steps=[3, 169, 192]))

    def test_state_can_move_but_not_duplicate_a_display_offer(self):
        def display(t):
            return dict(kind="display", tick=100+t, applied_us=t*10)

        def state(t, ack):
            return dict(kind="state", tick=100+t, acks=[[4, 192], [3, ack]], applied_us=t*10)

        rows = [dict(kind="welcome", first=100), display(39), state(40, 20), state(42, 24),
                dict(state(41, 22), applied_us=421), dict(display(42), applied_us=460),
                state(47, 24), state(48, 24), state(49, 24), state(50, 24),
                display(51), state(54, 26), display(54), state(120, 28), dict(kind="end", actor=3)]
        actual = [dict(through=24, applied_us=390), dict(through=48, applied_us=460)]
        replay = self.audit["walk_cadence"](rows, actual)
        self.assertEqual([(o["source"], o["offset"], o["ack"]) for o in replay["offers"]],
                         [("display", 39, 0), ("state", 42, 24), ("display", 51, 24), ("state", 54, 26)])
        self.assertEqual(replay["stalls"], [dict(start=47, end=50, max_lead=8, step=24,
                                                 earlier_us=40, replay_offset=42)])
        self.assertEqual(replay["repeated_steps"], 46)
        self.assertIsNone(replay["unsupported"])

    def test_replay_caps_packets_and_detects_unoffered_ack(self):
        rows = [dict(kind="welcome", first=100)]
        for t in range(121):
            rows.extend([dict(kind="state", tick=100+t, applied_us=t, acks=[[3, t]]),
                         dict(kind="display", tick=100+t, applied_us=t)])
        rows.append(dict(kind="end", actor=3))
        replay = self.audit["walk_cadence"](rows, [])
        self.assertEqual([o["offset"] for o in replay["offers"]], list(range(0, 120, 3)))
        self.assertEqual(replay["offers"][13]["source"], "display")
        self.assertEqual(replay["offers"][14]["source"], "state")
        rows[3]["acks"] = [[3, 25]]
        invalid = self.audit["walk_cadence"](rows, [])
        self.assertEqual(invalid["unsupported"], dict(offset=1, ack=25, through=24))
        self.assertIsNone(invalid["repeated_steps"])

    def test_offered_walk_tail_and_missing_acknowledgement_are_distinct(self):
        delivery = self.audit["walk_delivery"]
        end = dict(kind="end", actor=3, ack=188)
        offers = [dict(sent_steps=[3, start, start+23]) for start in range(1, 169, 20)]
        offers.append(dict(sent_steps=[3, 165, 188]))
        self.assertEqual(delivery([*offers, end]), dict(offered=188, acknowledged=188, unsent=4, pending=0))
        self.assertEqual(delivery([*offers, dict(sent_steps=[3, 169, 192]), end]),
                         dict(offered=192, acknowledged=188, unsent=0, pending=4))
        for bad in ([*offers, dict(end, ack=189)], [*offers[1:], end], [dict(sent_steps=[4, 1, 192]), end]):
            with self.assertRaises(ValueError):
                delivery(bad)

    def test_one_extra_batch_only_at_the_first_eligible_advancing_ack(self):
        window = self.audit["walk_window"]
        def state(offset, ack):
            return dict(kind="state", tick=100+offset, acks=[[3, ack]], prepared_us=offset,
                        read_us=offset+1, applied_us=offset+2)
        def batch(offset, ack):
            return dict(kind="display", tick=100+offset, applied_us=offset+2, sent_steps=[3, ack+1, ack+24])
        rows = [dict(kind="welcome", first=100, last=219), batch(0, 0), state(39, 12), state(40, 12),
                dict(state(41, 14), sent_steps=[3, 15, 38]), batch(42, 14), state(48, 28), batch(117, 28),
                dict(kind="end", actor=3, ack=28)]
        starts = {s["tick"]: s["prepared_us"] for s in rows if s["kind"] == "state"}
        result = window(rows, starts, refill=12)
        self.assertEqual(result["refill"], dict(offset=41, ack=14, repeated=10))
        self.assertEqual(result["repeated_steps"], 44)
        with self.assertRaises(ValueError):
            window(rows, starts)
        for i, bad in ((2, dict(rows[2], sent_steps=[3, 13, 36])), (3, dict(rows[3], sent_steps=[3, 13, 36])),
                       (4, state(41, 14)), (6, dict(rows[6], sent_steps=[3, 29, 52]))):
            with self.assertRaises(ValueError):
                window(rows[:i]+[bad]+rows[i+1:], starts, refill=12)

    def test_refill_threshold_is_inclusive_and_can_remain_unused(self):
        window = self.audit["walk_window"]
        rows = [dict(kind="welcome", first=100, last=219),
                dict(kind="display", tick=139, applied_us=39, sent_steps=[3, 1, 24]),
                dict(kind="state", tick=141, acks=[[3, 6]], prepared_us=41, read_us=42, applied_us=43),
                dict(kind="display", tick=217, applied_us=118, sent_steps=[3, 7, 30]),
                dict(kind="end", actor=3, ack=6)]
        self.assertIsNone(window(rows, {141: 41}, refill=12)["refill"])
        with self.assertRaises(ValueError):
            window(rows, {141: 41}, refill=18)
        rows[2]["sent_steps"] = [3, 7, 30]
        result = window(rows, {141: 41}, refill=18)
        self.assertEqual(result["refill"]["repeated"], 18)
        self.assertEqual(result["repeated_steps"], 42)
        with self.assertRaises(ValueError):
            window(rows, {141: 41}, refill=12)

    def test_walk_deadline_uses_received_state_ticks_and_ignores_stale_acks(self):
        window = self.audit["walk_window"]
        def state(offset, value, read):
            return dict(kind="state", tick=100+offset, acks=[[4, 192], [3, value]],
                        prepared_us=offset, read_us=read, applied_us=read+1)
        rows = [dict(kind="welcome", first=100, last=219), state(81, 98, 90), state(82, 98, 91),
                state(116, 164, 120), state(115, 162, 121),
                dict(kind="display", tick=217, applied_us=125, sent_steps=[3, 165, 188]),
                state(118, 168, 130), dict(kind="end", actor=3, ack=168)]
        starts = {v["tick"]: v["prepared_us"] for v in rows if v["kind"] == "state"}
        result = window(rows, starts)
        self.assertEqual(result["last_available"], 116)
        self.assertEqual(result["first_short"]["offset"], 82)
        self.assertEqual(result["first_short"]["max_ack"], 166)
        self.assertEqual(result["first_short"]["refill_after_prepare_us"], 43)
        self.assertEqual(result["threshold_after_offer_us"], 6)
        self.assertEqual(result["offers"][-1]["ack"], 164)
        for i, bad in ((2, state(82, 102, 91)), (3, state(116, 164, 115)),
                       (5, dict(rows[5], sent_steps=[3, 163, 186])), (5, dict(rows[5], tick=216))):
            with self.assertRaises(ValueError):
                window(rows[:i]+[bad]+rows[i+1:], starts)
        # Delivering a newer State before the display changes the bound.
        rows[5:] = [state(118, 168, 122), dict(rows[5], sent_steps=[3, 169, 192]), rows[-1]]
        self.assertIsNone(window(rows, starts)["first_short"])

    def test_previous_publication_preserves_overlap_and_ties(self):
        compare = self.audit["previous_publication"]
        a = dict(tick=97, assembly_us=[30, 40])
        for bounds, order in (([5, 29], "early"), ([41, 52], "late"), ([5, 30], "uncertain"),
                              ([40, 45], "uncertain"), ([31, 33], "uncertain")):
            self.assertEqual(compare(a, dict(tick=96, publication_us=bounds)),
                             dict(min_us=bounds[0]-40, max_us=bounds[1]-30, order=order))
        for tick, bounds in ((97, [1, 2]), (96, [2, 1])):
            with self.assertRaises(ValueError):
                compare(a, dict(tick=tick, publication_us=bounds))

    def test_capture_drift_uses_only_strictly_earlier_peer_polls(self):
        local = {t: (10*t-2, 10*t-1, 10*t, t) for t in range(1, 6)}
        peer = {1: (8, 9, 10, 1), 2: (24, 25, 29, 2), 3: (36, 37, 50, 3)}
        result = self.audit["capture_drift"](1, 3, local, peer)
        # A's tick 3 poll ends exactly at B's tick 2 capture.
        self.assertEqual(result["minimum_b_lead"], [0, 2])
        self.assertEqual(sum(result["difference_us"]), result["end_skew_us"]-result["start_skew_us"])
        peer[3] = (28, 37, 50, 3)
        with self.assertRaises(ValueError):
            self.audit["capture_drift"](1, 3, local, peer)

    def test_prepared_state_can_be_offered_after_next_poll(self):
        frames = {1: (1, 2, 3, 10), 2: (9, 10, 11, 20)}
        events = {((i, 1, "state", 0), "offer"): (12, 14, 5) for i in (1, 2)}
        def measure():
            return self.audit["preparation_spans"](1, 2, frames, events, {1, 2})
        self.assertEqual(measure(), dict(capture_to_prepare_us=2, prepare_to_next_poll_us=4))
        events[((1, 1, "state", 0), "offer")] = (11, 12, 6)
        with self.assertRaises(ValueError):
            measure()

    def test_startup_separates_join_edges_and_requires_three_confirmed_captures(self):
        measure = self.audit["startup_costs"]
        joins = [20, 32, 34, 45, 54, 65]
        releases = [(101, 1, 2), (105, 19, 20), (106, 52, 53), (109, 60, 75)]
        samples = {t: (10*i, 10*i+3, 10*i+6, 6000, 2) for i, t in enumerate(range(101, 109), 1)}
        result = measure(releases, 108, joins, samples)
        self.assertEqual(result["sustained"], [dict(first=102, last=104, joined=1, peak=3)])
        self.assertEqual(result["first_lead"], [1, 1])
        self.assertEqual({k: v["count"] for k, v in result["groups"].items()},
                         dict(before=1, a_only=1, b_joining=1, all=1, crossing=3))
        self.assertEqual(result["groups"]["crossing"], dict(count=3, update_ns=18000, sync_us=6))
        # A release still in progress at capture 103 leaves a gap in the run.
        releases[1] = (105, 19, 33)
        self.assertEqual(measure(releases, 108, joins, samples)["sustained"], [])
        with self.assertRaises(ValueError):
            measure(releases, 108, joins[:-1], samples)
        del samples[103]
        with self.assertRaises(ValueError):
            measure(releases, 108, joins, samples)

    def test_suspension_separates_existing_lead_and_new_releases(self):
        frames = {t: (0, 0, at, t) for t, at in enumerate((12, 41, 42, 48, 55), 101)}
        releases = [(101, 10, 11), (102, 14, 15), (104, 35, 36), (105, 48, 49)]
        pause = dict(before_us=16, stopped_us=18, resume_us=38, resumed_us=39)
        def run():
            return self.audit["release_lead"](releases, 105, pause, dict(first=101, last=105), frames,
                                              suspended=True)["suspension"]
        self.assertEqual(run(), dict(last_capture=[101, 101], stop_release=[102, 102], resume_release=[104, 104],
                                     pre_stop_lead=[1, 1], released_during_stop=[2, 2]))
        # A release tied with the guard request can fall on either side.
        pause["before_us"] = 15
        self.assertEqual(run()["pre_stop_lead"], [0, 1])
        self.assertEqual(run()["released_during_stop"], [2, 3])
        pause["resume_us"] = 36
        self.assertEqual(run()["released_during_stop"], [0, 3])
        frames[102] = (0, 0, 30, 102)
        with self.assertRaisesRegex(ValueError, "capture during stop"):
            run()

    def test_release_bounds_retain_ties_and_multi_tick_jumps(self):
        frames = {t: (0, 0, at, t) for t, at in enumerate((12, 41, 42, 48, 55), 101)}
        releases = [(101, 10, 11), (104, 35, 40), (105, 48, 49)]
        pause = dict(resume_us=38, resumed_us=39)
        def run():
            return self.audit["release_lead"](releases, 105, pause, dict(first=101, last=105), frames)
        result = run()
        self.assertEqual(result["resume_lead"], [0, 3])
        self.assertEqual(result["capture_lead"], [[0, 0], [2, 2], [1, 1], [0, 1], [0, 0]])
        self.assertEqual(result["earliest_drain"], dict(elapsed_us=0))
        self.assertEqual(result["confirmed_drain"], dict(tick=105, elapsed_us=17))
        releases[1] = (104, 34, 36)
        self.assertEqual(run()["earliest_drain"], dict(tick=104, elapsed_us=9))
        releases[1] = (104, 42, 43)
        with self.assertRaises(ValueError):
            run()
        releases.pop()
        with self.assertRaises(ValueError):
            run()

    def test_no_drain_before_end_of_window(self):
        frames = {t: (0, 0, at, t) for t, at in enumerate((12, 41, 42), 101)}
        result = self.audit["release_lead"]([(101, 10, 11), (104, 35, 36)], 104,
            dict(resume_us=38, resumed_us=39), dict(first=101, last=103), frames)
        self.assertIsNone(result["confirmed_drain"])
        self.assertIsNone(result["earliest_drain"])

    def test_loop_gaps_separate_poll_sleep_from_clock_reads(self):
        frames = {i: (0, 0, i*20, i) for i in range(1, 10)}
        data = dict(first=1, last=9, capture_lead=[[0, 0]]*9)
        data["capture_lead"][3] = [2, 2]
        samples = {i: dict(released=i, clock_reads=2, gap_ns=10, sleep_ns=6, read_ns=3, update_ns=40)
                   for i in frames}
        samples[4]["released"] = 6
        for i in (5, 6):
            samples[i].update(released=6, clock_reads=1, sleep_ns=0)
        def run():
            return self.audit["loop_intervals"](samples, data, frames, 70, 4, 7)
        data["capture_lead"][4] = [1, 1]
        result = run()
        self.assertEqual(result["before"]["sums"]["sleep_ns"], 6)
        self.assertEqual(result["draining"]["already_released"], 2)
        self.assertEqual(result["draining"]["sums"]["other_ns"], 14)
        self.assertEqual(result["after"]["first"], 8)
        for key, value in (("released", 7), ("read_ns", 11), ("clock_reads", 0), ("sleep_ns", 5)):
            previous = samples[5][key]
            samples[5][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                run()
            samples[5][key] = previous
        samples[5].update(clock_reads=2, sleep_ns=2)
        with self.assertRaises(ValueError):
            run()

    def test_no_backlog_keeps_post_resume_ticks_out_of_drain(self):
        with TemporaryDirectory() as tmp:
            log = Path(tmp)/"region.log"
            lines = [f"osage_server::shared_tick: shared region update tick={i} update_us=1 released={i} "
                     "update_ns=1001 gap_ns=80 clock_reads=1 read_ns=10 sleep_ns=0\n" for i in range(1, 8)]
            log.write_text("".join(lines))
            def read():
                return self.audit["update_durations"](log,
                    dict(first=1, last=7, confirmed_drain=dict(elapsed_us=0), capture_lead=[[0, 0]]*7),
                    {i: (0, 0, i*20, i) for i in range(1, 8)}, 65, 50)
            result = read()["loop"]
            self.assertIsNone(result["draining"])
            self.assertEqual(result["after"]["count"], 2)
            log.write_text("".join(lines).replace("update_ns=1001", "update_ns=2001", 1))
            with self.assertRaises(ValueError):
                read()

    def test_stage_coverage_and_external_witnesses(self):
        lines = [
            'osage_input_cutoff: tick=7 before_us=3 after_us=4 receive_us=2',
            'osage_update_stages: stage="history" tick=7 begin_us=5 record_us=6 end_us=7',
            'osage_update_stages: stage="display" tick=7 begin_us=9 assembled_us=10 end_us=11 complete=true',
            'osage_update_stages: stage="state" tick=7 begin_us=12 prepared_us=13 end_us=14',
            'osage_server::shared_tick: shared region update tick=7 update_us=13 begin_us=1 end_us=15',
        ]
        offers = {((sid, 7, "state", 0), "offer"): (17, 18, 13) for sid in (1, 2, 3)}
        loop = dict(samples=[dict(update_ns=13500)], before=None, after=None,
                    draining=dict(first=7, last=7, count=1))
        data = dict(first=7, last=7, service=dict(loop=loop))
        with TemporaryDirectory() as tmp:
            log = Path(tmp)/"region.log"
            def measure(rows):
                log.write_text("\n".join(rows))
                return self.audit["update_phases"](log, data, {7: (3, 4, 8, 100)}, offers, [], AUDIT["fields"])
            result = measure(lines)
            self.assertEqual(result[0]["envelope_delta_ns"], 500)
            self.assertEqual(list(loop["draining"]["stages_us"].values()), [1]*14)
            self.assertNotIn("record_us", result[0])
            record = ('osage_update_stages: stage="record" tick=7 membership_us=6 slot_us=6 read_us=6 '
                      'save_us=6 created_us=6 flushed_us=6 synced_us=7 renamed_us=7 committed_us=7')
            measured = measure(lines+[record])[0]["record_us"]
            self.assertEqual(measured["file_sync"], 1)
            self.assertEqual(sum(measured.values()), 1)
            self.assertEqual(loop["draining"]["record_us"], measured)
            for bad in ([record]*2, [record.replace("slot_us=6", "slot_us=7")],
                        [record.replace("read_us=6", "")], [record.replace("committed_us=7", "committed_us=8")]):
                with self.assertRaises(ValueError):
                    measure(lines+bad)
            for bad in (lines[1:], lines+[lines[0]], lines[:1]+lines[2:]):
                with self.assertRaises(ValueError):
                    measure(bad)
            for old, new in (("assembled_us=10", "assembled_us=12"), ("complete=true", "complete=false"),
                             ("prepared_us=13", "prepared_us=14"), ("end_us=15", "end_us=12")):
                with self.subTest(old=old), self.assertRaises(ValueError):
                    measure([line.replace(old, new) for line in lines])
            loop["samples"][0]["update_ns"] = 15001
            with self.assertRaises(ValueError):
                measure(lines)

    def test_service_excludes_first_and_last_update(self):
        with TemporaryDirectory() as tmp:
            log = Path(tmp)/"region.log"
            lines = [f"osage_server::shared_tick: shared region update tick={i} update_us={i*2}\n"
                     for i in range(1, 6)]
            log.write_text("".join(lines))
            def read():
                return self.audit["update_durations"](log, dict(first=1, last=5, confirmed_drain=dict(tick=5)),
                    {i: (0, 0, i*20, i) for i in range(1, 6)}, 25)
            self.assertEqual(read()["full_us"], 14)
            self.assertEqual(read()["span_us"], 60)
            log.write_text("".join(lines[1:]))
            with self.assertRaises(ValueError):
                read()

    def test_require_live_leader_and_resumed_peer(self):
        pause = dict(before_us=39500, stopped_us=39700, resume_us=44700, resumed_us=44800,
                     held_us=5100, requested_ms=5, target_tick=40, stopped_tick=40, resumed_tick=44)
        missing = {side+"-"+name: [40, 41, 42, 43, 44] if side == "A" else []
                   for name in ("player", "old", "new") for side in "AB"}
        window = dict(first=0, last=50, incomplete=missing)
        local = {t: (0, 0, t*1000, t) for t in range(51)}
        peer = {t: (0, 0, t*1000+(5000 if t >= 40 else 0), t) for t in range(51)}
        def measure():
            return self.audit["pause_window"](pause, window, local, peer)
        report = measure()
        self.assertEqual(report["complete_tick"], 45)
        self.assertEqual(report["active_ticks"], list(range(40, 45)))
        self.assertEqual(report["b_capture_gap_us"], 6000)
        with self.assertRaises(ValueError):
            self.audit["pause_window"](pause, window, peer, peer)
        with self.assertRaises(ValueError):
            self.audit["pause_window"](pause, window, local, local)
        missing["A-old"].pop()
        with self.assertRaises(ValueError):
            measure()

    def test_marker_alone_cannot_prove_pose_recovery(self):
        actions = [dict(status="Ok", view_tick=t, actor=1, epoch=1, principal="A", session=1)
                   for t in (35, 48)]
        poses = {35: {}, 46: dict(applied_us=50000)}
        marker = dict(kind="display", tick=45, has_pose=False, complete=True, applied_us=49000)
        def run():
            return self.audit["pose_recovery"](dict(first_absent=40, complete_tick=45), dict(first=0, last=50),
                dict(resume_us=44000, resumed_us=45000), {"A-old": poses}, {"A-old": [marker]}, actions)
        self.assertEqual(run()["readers"]["A-old"]["resume_to_update_us"], [5000, 6000])
        actions[1]["epoch"] = 2
        with self.assertRaises(ValueError):
            run()
        actions[1]["epoch"] = 1
        del poses[46]
        with self.assertRaises(ValueError):
            run()


class DispatchTimer(unittest.TestCase):
    audit = staticmethod(runpy.run_path(str(Path(__file__).with_name("audit-mirror-s5.py")))["dispatch_times"])

    @staticmethod
    def series(plan=(0, 50, 80, 110)):
        rows = []
        for i, ms in enumerate(plan, 1):
            start = i*1_000_000
            send = start+ms*1000+120
            rows.append(dict(kind="display", shot=i, applied_us=start, delay_ms=ms))
            if ms:
                rows.append(dict(kind="state", read_us=start+1000, applied_us=start+1010))
            rows.append(dict(kind="dispatch", request=i, started_us=send, finished_us=send+10))
        return rows

    def test_reverse_schedule_and_preserve_intervening_reads(self):
        for order, plan in (("ab", [0, 50, 80, 110]), ("ba", [110, 80, 50, 0])):
            rows = self.series(plan)
            dispatch = self.audit(rows, order)
            self.assertEqual([x["delay_ms"] for x in dispatch.values()], plan)
            self.assertEqual([x["reads"] for x in dispatch.values()], [int(ms > 0) for ms in plan])
            self.assertTrue(all(x["late_us"] == 120 for x in dispatch.values()))

    def test_dispatch_history_separates_timer_and_ingress(self):
        frames = {i: (10*i-2, 10*i-1, 10*i, i*33_333_333) for i in range(1, 10)}
        row = dict(view_tick=1, adjudication_tick=9, capture_unix_us=10, frame_ns=33_333_333,
                   region_unix_us=88, lookup_unix_us=91, gateway_unix_us=85, status="Rejected",
                   reason="view tick expired", eviction=dict(tick=8, over_window=True))
        for start, stage in ((81, "before_dispatch"), (80, "dispatch_tie"), (79, "before_gateway")):
            result = AUDIT["dispatch_history"](row, frames, 11, start)
            self.assertEqual(result["expiry_stage"], stage)
        self.assertEqual(result["eviction_us"], [79, 80])
        self.assertEqual(result["eviction_vs_event"]["dispatch"], "overlap")
        self.assertEqual(result["eviction_vs_event"]["gateway"], "before")
        row["gateway_unix_us"] = 79
        self.assertEqual(AUDIT["dispatch_history"](row, frames, 11, 77)["expiry_stage"], "before_region")
        row["eviction"]["tick"] = 7
        with self.assertRaises(AssertionError):
            AUDIT["dispatch_history"](row, frames, 11, 77)

    def test_missing_peer_view_is_distinct_from_absent_marker(self):
        measure = runpy.run_path(str(Path(__file__).with_name("audit-mirror-s5.py")))["linked_display_window"]
        ticks = range(40, 160)
        local = {t: (0, 0, t, t) for t in ticks}
        peer = {t: (0, 0, t+10, t) for t in ticks}
        player = [dict(kind="welcome", first=40, last=159)]
        player.extend(dict(kind="display", tick=t, has_pose=False, complete=t != 53) for t in ticks)
        result = measure({"A-player": player}, local, peer)
        self.assertEqual(result["incomplete"]["A-player"], [53])
        self.assertEqual(result["capture_B_minus_A_us"], [10]*120)
        with self.assertRaises(ValueError):
            measure({"A-player": player[:-1]}, local, peer)

    def test_bad_dispatch_receipts(self):
        for index, key, value in ((1, "request", 2), (2, "delay_ms", 0), (3, "applied_us", 3_000_000),
                                  (4, "started_us", 2_049_999), (4, "finished_us", 2_050_000)):
            rows = self.series()
            rows[index][key] = value
            with self.subTest(index=index, key=key), self.assertRaises(ValueError):
                self.audit(rows, "ab")
        rows = self.series()
        for malformed in (rows[:-1], rows[:1]+rows[2:], rows+[rows[-1]], rows[1:]):
            with self.assertRaises(ValueError):
                self.audit(malformed, "ab")


class RegionalChecks(unittest.TestCase):
    def test_unavailable_at_either_stage(self):
        check = AUDIT["regional_checks"]
        row = dict(lookup_unix_us=100, recorded_unix_us=200, view_tick=320, geometry_ticks_consulted=[],
                   status="Rejected", reason="view tick unavailable")
        saved = dict(history_end_us="110", check_error=row["reason"])
        self.assertIsNone(check(row, {}))
        self.assertEqual(check(row, saved)["failed_at"], "history")
        current = dict(saved, presence_end_us="180")
        with self.assertRaises(AssertionError):
            check(row, current)
        row["geometry_ticks_consulted"] = [320]
        self.assertEqual(check(row, current), dict(history_us=10, presence_us=70, commit_us=20,
                                                 error=row["reason"], failed_at="presence"))
        for bad in (saved, dict(current, history_end_us=99), dict(current, presence_end_us=109),
                    dict(current, presence_end_us=201), dict(presence_end_us=180),
                    dict(current, check_error="view tick expired")):
            with self.assertRaises(AssertionError):
                check(row, bad)

    def test_presence_journals_credit_only_the_fresh_hit(self):
        check = AUDIT["check_presence_scores"]
        first = dict(actor=22, epoch=1, principal="left", sequence=1, request=411, durable_result=[],
                     reason="view tick unavailable", adjudication_tick=16)
        hit = dict(first, sequence=2, request=414, durable_result=[8, 1, 16, 23, 24, 1, 32, 18],
                   reason="", adjudication_tick=18)
        rejection = dict(actor=22, epoch=1, sequence=1, arguments=[8, 1], result=[], rejection=first["reason"])
        accepted = dict(rejection, sequence=2, result=hit["durable_result"], rejection="")
        pending = dict(times_tagged=0, last_tag=0, last_action=0, sequences={"22": 1}, outcomes=[rejection])
        sender = dict(pending, last_action=1, sequences={"22": 2}, last_played_tick=18, outcomes=[rejection, accepted])
        recipient = dict(times_tagged=1, last_tag=1, last_action=0)
        before = dict(format="score", binding=dict(course="course"), generations={"A": 1, "B": 1},
                      score=dict(course="course", epoch=1, revision=0, players=dict(left=pending)))
        after = dict(before, score=dict(before["score"], revision=1, players=dict(left=sender, right=recipient)))
        self.assertEqual(check([hit, first], before, after),
                         dict(revision=1, recipient="right", points=1, last_played_tick=18, outcomes=2))
        for path, value in (
            (("generations", "B"), 2),
            (("score", "revision"), 2),
            (("score", "players", "right", "times_tagged"), 0),
            (("score", "players", "right", "last_tag"), 0),
            (("score", "players", "left", "outcomes", 0, "arguments"), [8, 2]),
            (("score", "players", "left", "outcomes"), [rejection, accepted, accepted]),
            (("score", "players", "left", "last_played_tick"), 19),
        ):
            changed = json.loads(json.dumps(after))
            parent = changed
            for key in path[:-1]:
                parent = parent[key]
            parent[path[-1]] = value
            with self.subTest(path=path), self.assertRaises(AssertionError):
                check([first, hit], before, changed)
        pending["last_played_tick"] = 16
        with self.assertRaises(AssertionError):
            check([first, hit], before, after)

    def test_retries_straddle_recovery_without_rechecking_the_view(self):
        row = dict(actor=22, session=1, sequence=1, principal="left", epoch=1, request=411, view_tick=10, adjudication_tick=16,
                   age_ns=199_999_998, lookup_unix_us=30, reply_queued_unix_us=40, status="Rejected",
                   durable_result=[], reason="view tick unavailable", regional_checks=dict(failed_at="presence"))
        fresh = dict(row, sequence=2, request=414, view_tick=17, adjudication_tick=18, status="Ok", reason="",
                     durable_result=[8, 1, 16, 23, 24, 1, 32, 18], regional_checks=dict(failed_at=None),
                     gateway_unix_us=90, reply_queued_unix_us=100)
        peer = {15: (0, 0, 10, 0), 16: (0, 0, 50, 0)}
        lines = []
        for request, tick, start in ((412, 16, 20), (413, 17, 60), (415, 19, 110)):
            prefix = f"osage_tag_timing: actor=22 session=1 request_id={request}"
            lines.extend([f"{prefix} stage=gateway unix_us={start}",
                          f"{prefix} stage=region tick={tick} action=paris.tag/1 unix_us={start+1}",
                          f'{prefix} stage=reply unix_us={start+22} status=Rejected reason="view tick unavailable"'])
        with TemporaryDirectory() as tmp:
            log = Path(tmp)/"A.log"
            def verify(events):
                log.write_text("\n".join(events))
                return AUDIT["check_presence_replay"]([row, fresh], log, peer)
            self.assertEqual(verify(lines)["retries"], {412: 42, 413: 82, 415: 132})
            for bad in (lines[:-1], lines+[lines[0]], lines+[prefix+" stage=lookup"],
                        [line.replace("tick=17", "tick=16") for line in lines],
                        [line.replace("unix_us=42", "unix_us=51") for line in lines],
                        [line.replace("unix_us=60", "unix_us=49") for line in lines],
                        [line.replace("unix_us=110", "unix_us=99") for line in lines],
                        [line.replace("unavailable", "expired") for line in lines]):
                with self.assertRaises(AssertionError):
                    verify(bad)

    def test_only_successful_avatar_decision_requires_presence(self):
        check = AUDIT["regional_checks"]
        row = dict(lookup_unix_us=1, recorded_unix_us=5, view_tick=10, geometry_ticks_consulted=[10],
                   status="Ok", reason="", durable_result=[8, 1])
        with self.assertRaises(AssertionError):
            check(row, dict(history_end_us=2))
        self.assertIsNone(check(row, dict(history_end_us=2, presence_end_us=4))["failed_at"])
        row["durable_result"] = [8, 2]
        self.assertIsNone(check(row, dict(history_end_us=2))["presence_us"])
        with self.assertRaises(AssertionError):
            check(row, dict(history_end_us=2, presence_end_us=4))


class LiveClock(unittest.TestCase):
    def test_linked_send_requires_strict_order_and_equal_frame_clocks(self):
        local = {1: (10, 11, 12, 100), 2: (20, 21, 22, 200)}
        peer = {1: (9, 10, 11, 100), 2: (14, 15, 16, 200)}
        row = dict(view_tick=1, adjudication_tick=2, gateway_unix_us=16, gateway_sent_unix_us=25,
                   region_unix_us=19, lookup_unix_us=23, frame_ns=100, decision_ns=200, deadline_ns=200)
        def run():
            return AUDIT["linked_enqueue"](row, local, peer)
        report = run()
        self.assertEqual(report["enqueue_us"], [16, 19])
        self.assertEqual(report["deadline_margin_ns"], 0)
        self.assertEqual([p["between"] for p in report["polls"]], [False, True])
        self.assertEqual(report["polls"][1]["B_minus_A_us"], [-7, -5])
        row["gateway_unix_us"] = 15
        self.assertEqual(run()["polls"][1]["enqueue_vs_B"], "overlap")
        self.assertFalse(run()["polls"][1]["between"])
        peer[2] = (14, 15, 16, 201)
        with self.assertRaises(AssertionError):
            run()
        del peer[2]
        with self.assertRaises(KeyError):
            run()

    def test_duplicate_envelope_has_one_lookup_and_two_matching_replies(self):
        outcome = dict(actor=7,epoch=1,sequence=2,arguments=[8,1,16,2,24,3],
                       result=[8,2,32,4],rejection="")
        prefix = "osage_tag_timing: session=1 actor=7 request_id=5 stage="
        stages = ["gateway pid=1 transport=webtransport unix_us=20 monotonic_us=1",
                  "gateway pid=1 transport=webtransport unix_us=21 monotonic_us=2",
                  "region pid=1 tick=4 action=paris.tag/1 unix_us=22 monotonic_us=3",
                  "region pid=1 tick=4 action=paris.tag/1 unix_us=23 monotonic_us=4",
                  "lookup unix_us=24 tick=4 view_tick=3 now_ns=40 epoch=1 sequence=2 principal=a",
                  "geometry geometry_tick=3",
                  'recorded unix_us=25 tick=4 view_tick=3 epoch=1 sequence=2 accepted=true reason=""',
                  'reply unix_us=26 status=Ok reason=""','reply unix_us=27 status=Ok reason=""']
        with TemporaryDirectory() as tmp:
            log,journal = Path(tmp)/"log",Path(tmp)/"journal"
            journal.write_text(json.dumps(dict(players=dict(a=dict(outcomes=[outcome])))))
            def measure(keys):
                log.write_text("osage_tag_timing: stage=capture unix_us=10 frame_tick=3 frame_ns=10 window_ns=200000000\n"
                               +"\n".join(prefix+s for s in stages))
                return AUDIT["reduce"](log,log,journal,duplicate_keys=keys)
            self.assertEqual(measure({(1,5,7)})[0]["gateway_unix_us"],20)
            with self.assertRaises(AssertionError):
                measure(set())
            stages[-1] = 'reply unix_us=27 status=Rejected reason="changed"'
            with self.assertRaises(AssertionError):
                measure({(1,5,7)})

    def test_overlap_extends_bounded_journal_and_rejects_rewrites(self):
        def snapshot(*numbers):
            outcomes = [dict(epoch=1,actor=7,sequence=n,arguments=[n]) for n in numbers]
            return dict(binding="course",score=dict(epoch=1,players=dict(a=dict(outcomes=outcomes))))
        join = AUDIT["join_snapshots"]
        final = snapshot(4,5)
        result = join(final,[snapshot(1,2),snapshot(2,3,4)])
        self.assertEqual([o["sequence"] for o in result["a"]["outcomes"]],[1,2,3,4,5])
        self.assertEqual(len(final["score"]["players"]["a"]["outcomes"]),2)
        changed = snapshot(3,4)
        changed["score"]["players"]["a"]["outcomes"][-1]["arguments"] = [0]
        for prior in (changed,snapshot(1,2),snapshot(4,4),dict(snapshot(4),binding="other")):
            with self.assertRaises(ValueError):
                join(final,[prior])

    def test_linked_cutoff_cannot_follow_capture(self):
        with TemporaryDirectory() as tmp:
            log = Path(tmp)/"region.log"
            poll = "TRACE osage_input_cutoff: tick=2 before_us=10 after_us=11\n"
            capture = ('TRACE osage_tag_timing: stage="capture" unix_us=12 frame_tick=2 '
                       'frame_ns=33333333 window_ns=200000000\n')
            log.write_text(poll+capture)
            self.assertEqual(AUDIT["linked_polls"](log), {2: (10, 11, 12, 33333333)})
            for bad in (capture+capture, capture.replace("unix_us=12", "unix_us=9"),
                        capture.replace("window_ns=200000000", "window_ns=200000001")):
                log.write_text(poll+bad)
                with self.assertRaises(AssertionError):
                    AUDIT["linked_polls"](log)

    def test_six_steps_are_inside_only_when_the_clock_is_inside(self):
        rows, sdk, timeline = fixture()
        AUDIT["check_live"](rows, sdk, timeline)
        self.assertEqual(rows[6]["age_ns"], 199_999_998)
        self.assertEqual(rows[6]["expiry_stage"], "accepted")
        self.assertEqual(rows[12]["expiry_stage"], "before_lookup")
        self.assertEqual(rows[18]["expiry_stage"], "before_gateway")
        self.assertEqual(rows[12]["captures_after_gateway"], [1, 1])
        self.assertEqual([r["prior_lookups"] for r in rows[:3]], [0, 0, 1])

    def test_sample_ties_and_a_capture_while_queued(self):
        for gate, region, expected in ((0, 1, "gateway_tie"), (-20, 0, "region_tie"),
                                       (-20, 1, "before_region"), (1, 2, "before_gateway")):
            rows, sdk, timeline = fixture()
            row = rows[12]
            at = row["adjudication_tick"] * 1000
            row.update(gateway_unix_us=at+gate, region_unix_us=at+region)
            AUDIT["check_live"](rows, sdk, timeline)
            self.assertEqual(row["expiry_stage"], expected)
            if gate == 0:
                self.assertEqual(row["captures_after_gateway"], [0, 1])

    def test_gateway_before_capture_can_still_miss_the_inbox(self):
        rows, sdk, timeline = fixture(True)
        AUDIT["check_live"](rows, sdk, timeline)
        bounds = {n: (at-2000, at-1998) for n, at, _ in timeline}
        AUDIT["check_cutoffs"](rows, bounds)
        # 32 ms reaches the gateway before the capture, after the empty poll.
        late = rows[18]
        self.assertEqual(late["dispatch_delay_us"], 32_000)
        self.assertGreater(late["gateway_lead_us"], 0)
        self.assertEqual(late["gateway_vs_cutoff"], "late")
        self.assertEqual(late["extra_ticks"], 1)
        self.assertEqual(rows[0]["gateway_vs_cutoff"], "early")
        tick = late["trigger_tick"] + 1
        bounds[tick] = late["gateway_unix_us"], late["gateway_unix_us"] + 1
        AUDIT["check_cutoffs"](rows, bounds)
        self.assertEqual(late["gateway_vs_cutoff"], "overlap")
        del bounds[tick]
        with self.assertRaises(KeyError):
            AUDIT["check_cutoffs"](rows, bounds)

    def test_reject_swapped_offsets_and_inconsistent_pair_readiness(self):
        for field in ("ready_us", "offset_ms"):
            rows, sdk, timeline = fixture(True)
            sdk["live"][7][field] += 1
            with self.assertRaises(AssertionError):
                AUDIT["check_live"](rows, sdk, timeline)

    def test_cutoff_reader_skips_intents_and_refuses_duplicate_polls(self):
        with TemporaryDirectory() as directory:
            log = Path(directory) / "region.log"
            poll = "TRACE osage_input_cutoff: tick=2 before_us=10 after_us=11\n"
            log.write_text("TRACE osage_input_cutoff: tick=2 actor=4 last=12\n" + poll)
            self.assertEqual(AUDIT["inbox_cutoffs"](log), {2: (10, 11)})
            log.write_text(poll * 2)
            with self.assertRaises(AssertionError):
                AUDIT["inbox_cutoffs"](log)

    def test_linked_cutoff_gap_requires_both_observations_strictly_inside(self):
        compare = LINKED["between_cutoffs"]
        a = dict(cutoff_unix_us=[100, 103], gateway_unix_us=110)
        r = dict(cutoff_unix_us=[120, 122], gateway_unix_us=117)
        self.assertTrue(compare(a, r))
        self.assertTrue(compare(r, a))
        for gate in (99, 103, 120, 123):
            self.assertFalse(compare(a, dict(r, gateway_unix_us=gate)))
        self.assertFalse(compare(a, dict(r, cutoff_unix_us=[101, 105])))

    def test_crossed_schedule_balances_authority_and_order(self):
        plan = LINKED["schedule"](True)
        self.assertEqual(len(plan), 40)
        self.assertEqual(plan, plan[::-1])
        for ms in range(32, 37):
            for region in "AB":
                for first in (False, True):
                    self.assertEqual(plan.count((ms, region, first)), 2)

    def test_dispatch_checks_completion_before_second_send(self):
        dispatch = LINKED["dispatch_order"]
        early = dict(trigger_us=10, sent_us=12, received_us=50)
        late = dict(trigger_us=13, sent_us=15, received_us=60)
        trial = dict(B=late, R=early, reference_first=True)
        self.assertEqual(dispatch(trial, "B", True), 3)
        self.assertEqual(dispatch(dict(A=early, R=late, reference_first=False), "A", False), -3)
        for bad in (dict(trial, reference_first=False), dict(trial, R=late, B=early),
                    dict(trial, R=dict(early, sent_us=14)), dict(trial, R=dict(early, received_us=11))):
            with self.assertRaises(AssertionError):
                dispatch(bad, "B", True)

    def test_strict_poll_and_gateway_intervals(self):
        order = LINKED["poll_order"]
        a = dict(cutoff_unix_us=[100, 103], gateway_unix_us=110)
        r = dict(cutoff_unix_us=[120, 122], gateway_unix_us=117)
        self.assertEqual(order(a, r), "gateways_between_polls")
        a.update(gateway_unix_us=98)
        r.update(gateway_unix_us=125)
        self.assertEqual(order(a, r), "polls_between_gateways")
        self.assertEqual(order(r, a), "polls_between_gateways")
        self.assertEqual(order(a, dict(r, gateway_unix_us=122)), "overlap")
        self.assertEqual(order(a, dict(r, gateway_unix_us=110)), "other")

    def test_enqueue_bracket_and_early_receive(self):
        bounds = {6: (100, 103), 7: (200, 201)}
        row = dict(trigger_tick=5, adjudication_tick=7, next_capture_unix_us=110,
                   region_unix_us=190, lookup_unix_us=220, gateway_unix_us=95, gateway_sent_unix_us=100)
        AUDIT["check_cutoffs"]([row], bounds)
        self.assertEqual(row["gateway_vs_cutoff"], "early")
        self.assertEqual(row["enqueue_vs_cutoff"], "overlap")
        row.update(gateway_unix_us=104, gateway_sent_unix_us=210)
        AUDIT["check_cutoffs"]([row], bounds)
        self.assertEqual(row["enqueue_us"], [104, 190])
        self.assertEqual(row["enqueue_vs_cutoff"], "late")
        with self.assertRaises(AssertionError):
            AUDIT["check_cutoffs"]([dict(row, gateway_sent_unix_us=90)], bounds)

    def test_enqueue_overlap_prevents_strict_attribution(self):
        a = dict(cutoff_unix_us=[100, 103], gateway_unix_us=110, enqueue_us=[110, 115])
        r = dict(cutoff_unix_us=[120, 122], gateway_unix_us=117, enqueue_us=[117, 120])
        self.assertEqual(LINKED["poll_order"](a, r), "gateways_between_polls")
        self.assertEqual(LINKED["poll_order"](a, r, enqueue=True), "overlap")
        r.update(enqueue_us=[117, 119])
        self.assertEqual(LINKED["poll_order"](a, r, enqueue=True), "gateways_between_polls")

    def test_hold_publication_and_next_release(self):
        measure = LINKED["measure_tick"]
        event = dict(wait=dict(before_us=101, after_us=108, target_us=107),
                     display=dict(before_us=112, after_us=114, complete="true"),
                     offers=[dict(session=1, prepared_us=115, before_us=117, after_us=120),
                             dict(session=2, prepared_us=115, before_us=123, after_us=125)])
        result = measure(event, "A", 100, 7, (109, 110), 111, 124)
        self.assertEqual(result["slack_us"], -1)
        self.assertEqual(result["wait_us"], 7)
        self.assertEqual(result["assembly_us"], 2)
        self.assertEqual(result["sessions"], [1, 2])
        self.assertEqual(result["published_us"], 25)
        for wait in (dict(before_us=101, after_us=106, target_us=107),
                     dict(before_us=101, after_us=108, target_us=108)):
            with self.assertRaises(AssertionError):
                measure(dict(event, wait=wait), "A", 100, 7, (109, 110), 111, 124)

    def test_phase_plan_crosses_receiver_and_order_without_shifting_the_peer(self):
        plan = LINKED["phase_trial"]
        rows = []
        for j, (ms, receiver, first) in enumerate(LINKED["schedule"](True)):
            for k in range(2):
                offset = 6000 + 250*(ms-32)
                lead = receiver if j%4 < 2 else "R"
                advanced = lead if k == j%2 else None
                trial = dict(release_offset_us=offset, advanced=advanced, releases=[[100, 110]])
                trial.update({r: dict(trigger_us=100+offset) for r in "ABR"})
                row = plan(j*2+k, ms, receiver, trial)
                self.assertEqual(row["delays"]["B" if receiver == "A" else "A"], 7000)
                update = {r: dict(poll_us=delay, complete=True, slack_us=10)
                          for r, delay in row["delays"].items()}
                row.update(receiver=receiver, reference_first=first, updates=[update]*3,
                           decision_delta=int(bool(advanced)), enqueue_order="gateways_between_polls")
                row.update({r: dict(status="Rejected" if r == advanced else "Ok", sdk_roundtrip_us=2000)
                            for r in (receiver, "R")})
                rows.append(row)
        report = {"inputs": {"sdk.json": "one"}, "pairs": rows}
        summary = LINKED["phase_summary"]([report])
        self.assertEqual(summary["aligned"]["pairs"], 40)
        for key, skew in (("linked_advanced", -1000), ("reference_advanced", 1000)):
            self.assertEqual(summary[key]["introduced"], 20)
            self.assertEqual(summary[key]["split_enqueue_order"]["gateways_between_polls"], 20)
            self.assertEqual(summary[key]["advanced_expired_alone"], 20)
            self.assertEqual(summary[key]["linked_minus_reference_poll_us"]["median"], skew)
        with self.assertRaises(AssertionError):
            plan(79, ms, receiver, dict(trial, advanced=None))
        with self.assertRaises(AssertionError):
            plan(79, ms, receiver, dict(trial, release_offset_us=6500))
        with self.assertRaises(AssertionError):
            LINKED["phase_summary"]([report, report])

    def test_paced_summary_pairs_by_block_even_when_control_is_second(self):
        def pair(index, held):
            sample = dict(poll_us=100 + held, published_us=300 + held, assembly_us=20,
                          complete=True, slack_us=10)
            update = {k: sample for k in "ABR"}
            action = dict(sdk_roundtrip_us=2000, status="Ok")
            return dict(hold_us=7000 if held else 0, offset_ms=32, reference_first=False,
                        receiver="A", block=index, decision_delta=int(held == (index == 0)),
                        A=action, R=action, updates=[update]*3)
        report = {"inputs": {"sdk.json": "one"}, "pairs": [pair(i, held) for i in range(40)
                  for held in ((True, False) if i % 2 else (False, True))]}
        summarize = LINKED["summarize"]
        result = summarize([report])[32]
        self.assertEqual(result["introduced"], 1)
        self.assertEqual(result["resolved"], 39)
        self.assertEqual(result["paired_linked_delta_us"][1]["published_us"]["median"], 1)
        with self.assertRaises(AssertionError):
            summarize([report, report])
        report["pairs"][1]["receiver"] = "B"
        with self.assertRaises(AssertionError):
            summarize([report])

    def test_bad_joins_and_incomplete_capture_history_are_rejected(self):
        for field in ("actor", "session", "sequence", "request", "trigger_tick", "view_tick", "received_us"):
            rows, sdk, timeline = fixture()
            sdk["live"][2][field] = -1
            with self.assertRaises(AssertionError, msg=field):
                AUDIT["check_live"](rows, sdk, timeline)
        rows, sdk, timeline = fixture()
        with self.assertRaises(AssertionError):
            AUDIT["check_live"](rows, sdk, timeline[:3]+timeline[4:])
        rows[0]["durable_result"][3] = 1
        with self.assertRaises(AssertionError):
            AUDIT["check_live"](rows, sdk, timeline)


if __name__ == "__main__":
    unittest.main()
