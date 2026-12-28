#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Boundary checks for walking admission dispatch."""
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import unittest

PROBE = runpy.run_path(str(Path(__file__).with_name("check-door-dispatch.py")))


class DispatchTests(unittest.TestCase):
    def test_construction_interval_uses_both_ends_of_each_read(self):
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        bounds = clock["bounds"]
        samples = [(1, 2, 0), (3, 5, 1), (6, 8, 2), (9, 10, 4), (10, 12, 5), (14, 15, 6)]
        self.assertEqual(bounds(samples, 4, 10), [2, 6])
        self.assertEqual(bounds(samples, 5, 9), [0, 4])
        self.assertEqual(bounds([(1, 2, 3), (15, 16, 3)], 3, 14), [0, 0])
        with self.assertRaises(ValueError):
            bounds(samples, 3, 15)

    def test_concurrent_counter_reads_may_overlap_but_cannot_regress(self):
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        observations = clock["observations"]
        offers = [dict(before_us=1, send_us=3, packetized=0), dict(before_us=10, send_us=14, packetized=1)]
        observations(offers, [(2, 4, 0), (11, 13, 0), (16, 17, 2)])
        for timer in ([(15, 16, 0)], [(4, 5, 2)], [(4, 6, 1), (7, 9, 0)], [(5, 4, 1)]):
            with self.assertRaises(ValueError):
                observations(offers, timer)

    def test_sampler_tightens_only_observed_brackets(self):
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        offers = [dict(before_us=t, send_us=t+1, after_us=t+2, prepared_us=t-1, tick=i//2,
                       packetized=n, part=i%2+1)
                  for i, (t, n) in enumerate(((5000, 0), (6000, 0), (33000, 2), (34000, 2)))]
        timer = [(4000, 4001, 0), (7000, 7001, 0), (18000, 18001, 0), (22000, 22001, 1), (24000, 24001, 1)]
        probe = clock["measure"](offers, timer, 0, {0: 0, 1: 30000, 2: 61000})
        counts = probe["all_ticks"]
        self.assertEqual((counts["eligible"], counts["missing_pair"], counts["missing_next_read"]), (1, 1, 1))
        self.assertEqual((counts["offer_rank_exact"], counts["rank_exact"]), (0, 1))
        self.assertEqual(probe["rank_sampled"], [1, 1])
        self.assertEqual(probe["first_increase_sampled_us"], [18000, 22001])
        self.assertEqual(probe["first_increase_offer_us"], [6000, 33001])
        self.assertEqual(clock["first_increase"](timer, 1, 1000), [23000, None])
        early = [(4000, 4001, 0), (6001, 6004, 1), (7000, 7001, 1), (24000, 24001, 1)]
        uncertain = clock["measure"](offers, early, 0)
        self.assertEqual(uncertain["sampled"], [0, 1])
        self.assertEqual(uncertain["rank_sampled"], [1, 1])
        self.assertEqual(probe["at_17ms"], [0, 0])
        self.assertEqual(probe["sampled"], [1, 1])
        self.assertEqual(probe["deadline_reads_us"], [22001, 24000])
        control = clock["measure"](offers, [], 0)
        self.assertEqual(probe["offer_only"], control["offer_only"])
        self.assertEqual(control["offer_only"], [0, 2])
        with self.assertRaises(ValueError):
            clock["measure"](offers, timer[:-1], 0)
        offers[1]["after_us"] = 23000
        late = clock["measure"](offers, timer, 0)
        self.assertTrue(late["late_pair"])
        self.assertNotIn("sampled", late)

    def test_counter_order_uses_whole_snapshots_and_separates_same_gap(self):
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        base = dict(before_us=101, send_us=102, after_us=103, packetized=3, ack_rx=8, udp_tx=5,
                    udp_rx=9, lost_packets=0, congestion_events=0, cwnd_bytes=12000, rtt_us=52000)
        ack = dict(base, before_us=104, after_us=107, ack_rx=9, udp_rx=10, cwnd_bytes=9000)
        built = dict(ack, before_us=108, after_us=109, packetized=5, udp_tx=6, rtt_us=41000)
        later = dict(built, before_us=112, after_us=113, lost_packets=1)
        path = clock["PathClock"]([base], [ack, built, later])
        result = path.restart(base, 100)
        self.assertEqual(result["first_us"]["packetized"], [4, 9])
        self.assertEqual(result["first_us"]["ack_rx"], [1, 7])
        self.assertEqual(result["first_us"]["congestion_events"], [12, None])
        self.assertEqual(result["order"]["ack_rx"], "before")
        self.assertEqual(result["order"]["udp_tx"], "same_gap")
        self.assertEqual(result["order"]["lost_packets"], "absent_at_construction")
        self.assertEqual(result["last_flat"]["udp_rx"], 1)
        self.assertEqual(result["first_higher"]["packetized"], 2)
        cohort = path.cohort([base, built])
        self.assertEqual((cohort["increased"], cohort["no_increase"], cohort["ack_rx_before"]), (1, 1, 1))
        repeated = clock["PathClock"]([base], [ack, dict(built, ack_rx=10)]).cohort([base])
        self.assertEqual(repeated["ack_rx_before_and_same_gap"], 1)
        self.assertNotIn("ack_rx_before_and_same_gap", cohort)
        shared = path.cohort([base, ack])
        self.assertEqual((shared["distinct_increases"], shared["max_ticks_per_increase"]), (1, 2))
        self.assertEqual((shared["ack_rx_at_distinct_increase"], shared["udp_tx_at_distinct_increase"]), (0, 1))
        issue, = path.unmatched([dict(base, tick=20)], {20: 100})
        self.assertEqual((issue["counter"], issue["ack_before"], issue["jump"]), (3, 1, 2))
        self.assertNotIn("order", path.restart(built, 100))
        self.assertNotIn("at_23ms", result)
        end = dict(later, before_us=24000, after_us=24001, udp_tx=7)
        deadline = clock["PathClock"]([base], [ack, built, later, end]).restart(base, 100)["at_23ms"]
        self.assertEqual(deadline["udp_tx"], [1, 2])
        self.assertEqual(deadline["ack_rx"], [1, 1])

    def test_udp_gap_uses_both_sides_of_removal_and_censors_ambiguous_counts(self):
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        rows = [dict(before_us=t, after_us=t+2, packetized=1, ack_rx=0, udp_tx=n, udp_rx=0,
                     lost_packets=0, congestion_events=0, cwnd_bytes=12000, rtt_us=52000)
                for t, n in [(0, 1), (10, 2), (20, 2), (30, 3), (40, 3), (60, 3), (70, 5)]]
        paths = clock["PathClock"]([], rows)
        gap = paths.udp_gap(50)
        self.assertEqual((gap["last_us"], gap["next_us"]), ([-30, -18], [10, 22]))
        self.assertEqual((gap["duration_us"], gap["preceding_step_us"]), ([28, 52], [8, 32]))
        self.assertEqual(paths.udp_gap(25), dict(count_at_removal=[2, 3]))
        self.assertNotIn("duration_us", paths.udp_gap(5))
        rows[3]["udp_tx"] = rows[4]["udp_tx"] = rows[5]["udp_tx"] = 4
        gap = clock["PathClock"]([], rows).udp_gap(50)
        self.assertEqual(gap["last_step_datagrams"], 2)
        self.assertEqual(gap["preceding_step_us"], [8, 32])
        self.assertEqual(gap["duration_us"], [28, 52])

    def test_udp_gap_keeps_ping_offers_separate_from_finer_receive_clock(self):
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        base = dict(packetized=1, ack_rx=0, udp_rx=0, lost_packets=0, congestion_events=0,
                    cwnd_bytes=12000, rtt_us=52000)
        offers = [dict(base, before_us=t, send_us=t+1, udp_tx=n, ping_tx=p, udp_rx=r, ack_rx=a)
                  for t, n, p, r, a in [(0, 1, 0, 0, 0), (40, 3, 1, 0, 0), (90, 6, 2, 1, 1)]]
        timer = [dict(base, before_us=t, after_us=t+1, udp_tx=n, udp_rx=r, ack_rx=a)
                 for t, n, r, a in [(30, 3, 0, 0), (60, 3, 1, 0), (70, 4, 1, 1)]]
        gap = clock["PathClock"](offers, timer).udp_gap(50)
        self.assertEqual(gap["steps"]["inside"]["udp_rx"], 1)
        self.assertEqual(gap["steps"]["inside"]["ack_rx"], 0)
        self.assertEqual(gap["steps"]["leave"]["ack_rx"], 1)
        self.assertEqual(gap["steps"]["leave"]["udp_tx"], 1)
        self.assertEqual(gap["steps"]["leave"]["offer_gap"], dict(window_us=[-10, 41], udp_tx=3, ping_tx=1))
        self.assertEqual(gap["next_increase_us"]["udp_rx"], [-10, 11])

    def test_pose_cost_joins_browser_callback_to_first_changed_write(self):
        cost = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["pose_cost"]
        wire = dict(host_minus_predictor_clock_ms=[-2, 2], repeat_pressure=dict(pose=1, moved=1))
        actor = dict(actor="1", session="2", generation=3)
        ack = dict(actor, accepted=True, seq="8", previousApplied="2", headSeq="50",
                   packet=dict(read=dict(index=4)), atUnixMs=100, doneUnixMs=102)
        context = dict(actor, fromPose=True, sendOnPose=True, deferRepeats=True, cycle=1,
                       offeredEnd="26", applied="8", pending=42, desiredSize=0, atUnixMs=103)
        key = dict(id=45, connection=1, realm="page")
        write = dict(key, atUnixMs=103, doneUnixMs=104, last="32", predictor=context, wireBytes=120)
        trace = dict(sendCalls=[context, dict(context, cycle=2, offeredEnd="32", fromPose=False, atUnixMs=110)],
                     datagramWrites=[dict(key, desiredSize=0, settledUnixMs=130)], walkWrites=[write], acks=[ack])
        initial = dict(seq=8, index=4)
        result = cost(trace, wire, 90000, True, initial)
        self.assertEqual((result["callback_to_write_us"], result["after_replay_us"]), (3000, 1000))
        self.assertEqual(result["first_changed_us"], [11000, 15000])
        self.assertTrue(result["changed_on_pose"])
        with self.assertRaises(ValueError):
            cost(trace, wire, 90000, False, initial)
        with self.assertRaises(ValueError):
            cost(trace, wire, 90000, True, dict(initial, index=3))

    def test_retry_cost_charges_one_copy_and_keeps_timestamp_ties_open(self):
        cost = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["retry_cost"]
        wire = dict(host_minus_predictor_clock_ms=[-1, 1], repeat_pressure=dict(extra=1))
        trace = dict(sendCalls=[], walkWrites=[], datagramWrites=[])
        for cycle, (at, last, capacity) in enumerate([(10, "24", 1), (20, "24", 0), (270, "24", 0),
                                                      (280, "25", 0), (300, "26", 1)]):
            context = dict(cycle=cycle, pending=48, applied=str(int(last)-24), deferRepeats=True, desiredSize=capacity,
                           offeredEnd=("24" if cycle in (1, 2, 3) else "25"))
            trace["sendCalls"].append(dict(context, atUnixMs=at, doneUnixMs=at+1, retryAt=at))
            if cycle == 1:
                continue
            key = dict(id=cycle, connection=1, realm="page")
            trace["walkWrites"].append(dict(key, predictor=context, last=last, atUnixMs=at, doneUnixMs=at+1,
                                             wireBytes=100))
            trace["datagramWrites"].append(dict(key, desiredSize=capacity, settledUnixMs=max(280, at+2)))
        result = cost(trace, wire, 280000, True)
        self.assertEqual((result["bytes"], result["extra_bytes"]), (400, 100))
        self.assertEqual(result["peak_pending"], [2, 3])
        self.assertEqual(result["first_changed_us"], [0, 21000])
        with self.assertRaises(ValueError):
            cost(trace, wire, 280000, False)
        del trace["walkWrites"][1]
        with self.assertRaises(ValueError):
            cost(trace, wire, 280000, True)

    def test_restart_write_bounds_keep_repeats_and_separate_nominal_delay(self):
        check = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["restart_writes"]
        wire = dict(actor="7", session="3", host_minus_predictor_clock_ms=[-1, 1])
        event = dict(sequence=10, gateway_last=12, gateway=150)
        actor = dict(actor="7", session="3", generation=1)
        trace = dict(steps=[dict(actor, seq="10", atUnixMs=80)], sendCalls=[], walkWrites=[], datagramWrites=[])
        for cycle, stamp in enumerate((90, 110, 115, 121, 145, 152)):
            context = dict(actor, cycle=cycle, applied="9", pending=3, desiredSize=int(cycle != 2),
                           offeredEnd="12", deferRepeats=True)
            trace["sendCalls"].append(dict(context, atUnixMs=stamp, doneUnixMs=stamp+1))
            if cycle == 2:
                continue
            key = dict(id=cycle, connection=1, realm="page")
            trace["walkWrites"].append(dict(key, actor="7", lane="wt-datagram", atUnixMs=stamp,
                doneUnixMs=stamp+1, predictor=context, first="10", last="12", count=3))
            trace["datagramWrites"].append(dict(key, desiredSize=1, ok=True, settledUnixMs=stamp+60))
        result = check(trace, wire, event, 100000)
        self.assertEqual(result["deferred_cycles"], [2])
        self.assertEqual(check(trace, wire, event, 100000, moved=[2])["deferred_cycles"], [])
        self.assertEqual(result["endpoint"], dict(count=4, covering=4, write_us=[-11000, 46000],
                                                 to_gateway_us=[4000, 61000]))
        self.assertEqual(result["nominal"], dict(count=3, covering=3, write_us=[-11000, 20000],
                                                to_gateway_us=[30000, 61000]))
        self.assertTrue(result["attempts"][0]["repeated"])
        self.assertEqual(result["attempts"][-1]["settled_us"], [104000, 106000])
        trace["walkWrites"][0].update(first="11", count=2)
        self.assertEqual(check(trace, wire, event, 100000)["endpoint"]["covering"], 3)
        trace["datagramWrites"][0]["settledUnixMs"] = 80
        with self.assertRaises(ValueError):
            check(trace, wire, event, 100000)
        trace["datagramWrites"].append(trace["datagramWrites"][0])
        with self.assertRaises(ValueError):
            check(trace, wire, event, 100000)

    def test_confirming_queue_preserves_equal_parts_and_bounds_batched_construction(self):
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        base = dict(ack_rx=0, udp_rx=0, lost_packets=0, congestion_events=0, cwnd_bytes=12000, rtt_us=52000)
        offers = [dict(base, offered=i, accepted_before=i-1, available=space, tick=tick, prepared_us=tick,
                       part=2 if i == 4 else 1, bytes=10, before_us=i*10-2, send_us=i*10, packetized=n, udp_tx=n)
                  for i, (space, tick, n) in enumerate([(100, 1, 0), (88, 2, 0), (76, 3, 0),
                                                       (88, 3, 2), (100, 5, 4), (88, 6, 4)], 1)]
        timer = [dict(base, before_us=t, after_us=t+1, packetized=n, udp_tx=u)
                 for t, n, u in [(45, 2, 2), (47, 4, 2)]]
        paths = clock["PathClock"](offers, timer)
        check = clock["confirmation_queue"]
        source = dict(tick="3", preparedUs="3", bytes=10)
        result = check(paths, source, [52, 54])
        self.assertEqual(result["construction_us"], [5, 18])
        self.assertEqual(result["construction_to_read_us"], [4, 9])
        a, b = result["candidates"]
        self.assertEqual((a["pending_through_us"], a["removed_by_us"]), (8, 20))
        self.assertEqual((a["possible_frames"], b["possible_udp"]), (2, 2))
        self.assertEqual((a["pending_before"], b["pending_before"]), (2, 1))
        self.assertEqual(a["path"]["first_us"]["packetized"], [-2, 10])
        offers[3]["restoring"] = True
        self.assertEqual(check(paths, source, [52, 54])["construction_us"], [15, 18])
        for read in ([41, 43], [52, 58]):
            with self.assertRaises(ValueError):
                check(paths, source, read)
        offers[4]["available"] = 99
        with self.assertRaises(ValueError):
            check(paths, source, [52, 54])

    def test_movement_latency_keeps_offer_ambiguity_and_excludes_restoration(self):
        stages = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["movement_stages"]
        event = dict(gateway=11, admitted=12, movement_us=13000, movement_tick=8)
        source = dict(tick="10", preparedUs="15000", bytes=800, readUnixMs=20)
        offers = [dict(tick=10, prepared_us=15000, bytes=800, send_us=t, restoring=t == 18000)
                  for t in (16000, 17000, 18000)]
        result = stages(event, offers, source, 10000, [9000, 11000], 21)
        self.assertEqual(result, dict(gateway_us=1000, admission_us=1000, application_us=1000,
                                      preparation_us=2000, skipped_ticks=2, offer_us=[1000, 2000],
                                      offer_to_read_us=[2000, 5000], read_to_callback_us=1000))
        for bad in (dict(event, movement_us=16000), dict(event, movement_tick=11)):
            with self.assertRaises(ValueError):
                stages(bad, offers, source, 10000, [9000, 11000], 21)
        with self.assertRaises(ValueError):
            stages(event, offers[2:], source, 10000, [9000, 11000], 21)

    def test_walking_recovery_separates_read_application_and_movement(self):
        check = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["movement_recovery"]
        wire = dict(actor=7, session=3, host_minus_predictor_clock_ms=[-1, 1])
        reads = [dict(index=i, connection=1, tick=str(10+i), preparedUs=str(6000+i*1000), readUnixMs=12+i)
                 for i in range(3)]
        acks = [dict(actor="7", session="3", atUnixMs=13+i, accepted=i > 0, seq=str(6+i),
                     previousApplied=str(5+i), replayCount=3-i, revision=str(i+1),
                     packet=dict(read=r, preparedUs=r["preparedUs"], tick=r["tick"]))
                for i, r in enumerate(reads)]
        trace = dict(datagramReads=reads, acks=acks)
        result = check(trace, wire, 10000, 8)
        self.assertEqual(result["first_read"]["age_us"], [5000, 7000])
        self.assertEqual((result["initial"]["index"], result["movement"]["index"]), (1, 2))
        self.assertEqual(result["movement"]["at_us"], [4000, 6000])
        self.assertEqual(result["callback_to_confirmation_us"], 1000)
        self.assertEqual(check(trace, wire, 10000, 7)["callback_to_confirmation_us"], 0)
        with self.assertRaises(ValueError):
            check(trace, wire, 12000, 8)
        with self.assertRaises(ValueError):
            check(trace, wire, 10000, 9)
        acks[1]["packet"]["tick"] = "33"
        with self.assertRaises(ValueError):
            check(trace, wire, 10000, 8)

    def test_match_pose_bounds_both_clocks_and_keeps_unfavourable_outcomes(self):
        match = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["match_poses"]

        def arm(t, delay, crossed=False):
            recovery = dict(initial=dict(at_us=[t, t+2]), movement=dict(at_us=[t+delay, t+delay+2]),
                            callback_to_confirmation_us=delay,
                            stages=dict(gateway_us=t+delay//2, admission_us=1, application_us=2,
                                        preparation_us=3, offer_us=[1, 3], offer_to_read_us=[delay//2-9, delay//2-7],
                                        read_to_callback_us=0))
            gap = dict(movement_recovery=recovery, cut_path=dict(witnesses=[1] if crossed else []),
                       pose_cost=dict(changed_end=8, callback_to_write_us=delay//2, changed_on_pose=False),
                       restart_writes=dict(gateway_last=7))
            return dict(transform_age_us=dict(udp_gap=gap))

        pairs = [dict(control=arm(10, 30), probe=arm(90, 2)),
                 dict(control=arm(13, 30, True), probe=arm(13, 40))]
        reports = [dict(frame=p, wake=dict(control=arm(80, 10), probe=arm(10, 10))) for p in pairs]
        result = match(reports, 5)
        self.assertEqual(result["wake"], dict(matches=[], rejected=dict(timing=4)))
        self.assertEqual(result["frame"]["rejected"], dict(timing=2, crossing=1))
        self.assertEqual(result["frame"]["matches"], [
            dict(control_run=1, probe_run=2, initial_delta_us=[1, 5], restored_to_confirmation_delta_us=[11, 15],
                 callback_to_confirmation_delta_us=10, callback_to_write_delta_us=5,
                 stage_deltas_us=dict(to_gateway=[3, 7], gateway_to_offer=[-2, 2],
                                      offer_to_read=[3, 7], read_to_callback=0),
                 endpoint_matches=[False, False], changed_on_pose=False)])
        self.assertEqual(match(reports, 4)["frame"]["matches"], [])
        for pair in pairs:
            for visit in pair.values():
                recovery = visit["transform_age_us"]["udp_gap"]["movement_recovery"]
                recovery["confirmation_queue"] = dict(construction_us=[2, 5], construction_to_read_us=[1, 2])
        deltas = match(reports, 5)["frame"]["matches"][0]["stage_deltas_us"]
        self.assertEqual(deltas["construction"], [-3, 3])
        self.assertEqual(deltas["construction_to_read"], [-1, 1])
        pairs[1]["control"] = arm(16, 20)
        self.assertEqual(len(match(reports, 5)["frame"]["matches"]), 2)

    def test_cut_removal_retains_clock_uncertainty_and_checks_both_directions(self):
        root = Path(__file__).parent
        check = runpy.run_path(str(root / "check-door-datagram-clock.py"))["removal_window"]
        delay = dict(delay=0.04, jitter=0.01, correlation=0)
        queues = [dict(kind="netem", parent="1:4", options=dict(delay=delay))]
        anchor = dict(before_ns=101000, after_ns=104000, unix_ns=1002500)
        outage = dict(installed_ns=1000, remove_start_ns=90000, removed_ns=100000,
                      clock_after_removal=anchor, dropped={k: dict(packets=1) for k in ("walker_to", "walker_from")})
        network = dict(network_helper_sha256=PROBE["digest"](root / "courtyard_door_network.py"),
                       s5_profile_sha256=PROBE["digest"](root / "visit/route/check-s5.py"),
                       profile=dict(one_way_delay_ms=40, jitter_ms=10), protocol="udp", service_port=7879,
                       queues_before=queues, queues_after=queues, outage=outage)
        self.assertEqual(check(network, 1000), [-12, 2])
        for bad in (dict(network, queues_after=[]), dict(network, network_helper_sha256="changed"),
                    dict(network, outage=dict(outage, remove_start_ns=100001))):
            with self.assertRaises(ValueError):
                check(bad, 1000)
        with self.assertRaises(ValueError):
            check(network, 1050)
        outage["dropped"]["walker_from"]["packets"] = 0
        with self.assertRaises(ValueError):
            check(network, 1000)

    def test_cut_path_isolates_prior_step_without_assuming_the_ack_identity(self):
        check = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["cut_path"]
        gap = dict(last_us=[-36000, -34000], next_us=[51000, 54000], count_at_removal=[8, 8],
                   last_step_datagrams=2, next_increase_us=dict(ack_rx=[51000, 54000]))
        offer = dict(tick=1, prepared_us=12, bytes=20, udp_tx=6)
        key = (1, 12, 20, False)
        result = check(gap, [-17000, 3], [offer], [(key, [20000, 24000])])
        self.assertEqual(result["forward_input_us"], [-6000, 16000])
        self.assertEqual(result["gate"], "overlap")
        self.assertEqual(result["reverse_send_us"], [1000, 24000])
        self.assertTrue(result["possible_return"])
        self.assertEqual(result["witnesses"], [dict(tick=1, bytes=20, read_us=[20000, 24000])])
        for rows, interval in (([offer], [49000, 51000]), ([offer, dict(offer, udp_tx=5)], [1000, 5000])):
            self.assertEqual(check(gap, [-17000, 3], rows, [(key, interval)])["witnesses"], [])
        gap["last_us"] = [-122000, -120000]
        result = check(gap, [-17000, 3], [], [])
        self.assertFalse(result["possible_return"])
        self.assertEqual(result["gate"], "closed")
        gap["last_us"] = [-21000, -19000]
        self.assertEqual(check(gap, [-17000, 3], [], [])["gate"], "open")
        gap["next_increase_us"]["ack_rx"] = [1000, 12000]
        self.assertFalse(check(gap, [-17000, 3], [], [])["possible_return"])
        self.assertEqual(check({}, [-1, 1], [], []), dict(removal_us=[-1, 1]))

    def test_udp_silence_checks_pending_suffix_and_matched_receipts(self):
        from collections import Counter
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        offers = [dict(tick=i, prepared_us=t, before_us=t, send_us=t+1, packetized=0, bytes=42,
                       accepted_before=n, available=space, offered=i+1, ack_rx=0, udp_tx=1, udp_rx=0,
                       lost_packets=0, congestion_events=0, cwnd_bytes=12000, rtt_us=52000)
                  for i, (n, space) in enumerate(((0, 200), (1, 125), (2, 50), (2, 50),
                                                 (3, 50), (4, 50), (5, 50), (6, 50)))
                  for t in [10*i]]
        paths = clock["PathClock"](offers, [])
        gap = dict(last_us=[-25, -22], next_us=[25, 30], duration_us=[47, 55])
        missing = Counter((i, i*10, 42, False) for i in [0, 1, 3])
        check = clock["silent_queue"]
        result = check(offers, paths, 40, gap, missing)
        self.assertEqual(result["removed"], 3)
        self.assertEqual(result["groups"], dict(initial=dict(records=2, pending=0),
                                                before=dict(records=1, pending=0), after=dict(records=2, pending=2)))
        with self.assertRaises(ValueError):
            check(offers, paths, 40, gap, Counter())
        offers[-1]["packetized"] = 1
        self.assertIsNone(check(offers, clock["PathClock"](offers, []), 40, gap, missing))
        self.assertIsNone(check(offers, paths, 40, {}, missing))

    def test_concurrent_path_snapshots_require_a_common_counter_order(self):
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        base = dict(before_us=5, send_us=9, after_us=14, packetized=1, ack_rx=3, udp_tx=4,
                    udp_rx=5, lost_packets=0, congestion_events=0, cwnd_bytes=12000, rtt_us=50000)
        later = dict(base, before_us=4, after_us=10, packetized=2)
        clock["PathClock"]([base], [later])
        for bad in (dict(later, ack_rx=2), dict(later, after_us=4), dict(later, before_us=11),
                    {k: v for k, v in later.items() if k != "udp_tx"}):
            with self.assertRaises(ValueError):
                clock["PathClock"]([base], [bad])

    def test_budget_counts_only_pressure_and_rotates_over_pressure_events(self):
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        rows, offers = [], []
        for tick, (available, parity) in enumerate(((99, 0), (100, 1), (80, 1))):
            pressure = available < 100
            row = dict(tick=tick, prepared_us=tick+1, parity=parity, reduce=True, pressure=pressure,
                       full=100, sent=80 if pressure else 100, available=available, skipped=int(pressure))
            rows.append(row)
            offers.extend(dict(tick=tick, prepared_us=tick+1, bytes=row["sent"]//2) for _ in range(2))
        cost, decisions = clock["budget_cost"](rows, offers, True)
        self.assertEqual((cost["full_bytes"], cost["offered_bytes"], cost["pressured"]), (300, 260, 2))
        self.assertEqual(decisions[2, 3]["parity"], 1)
        with self.assertRaises(ValueError):
            clock["budget_cost"](rows, offers, False)
        with self.assertRaises(ValueError):
            clock["budget_cost"](rows, offers[:-1], True)
        rows[2]["parity"] = 0
        with self.assertRaises(ValueError):
            clock["budget_cost"](rows, offers, True)

    def test_early_budget_prices_restoration_and_checks_every_held_value(self):
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        cost = clock["budget_cost"]
        first = dict(tick=1, prepared_us=1, available=300, full=100, sent=100,
                     skipped=0, reserve=3, pressure=False, reduce=True, parity=0)
        second = dict(first, tick=2, prepared_us=101, available=299, sent=70, skipped=2, pressure=True)
        offers = [dict(tick=t, prepared_us=p, bytes=b, available=300, send_us=s, after_us=s+1)
                  for t, p, b, s in ((1, 1, 40, 2), (1, 1, 60, 4), (2, 101, 30, 104),
                                     (2, 101, 40, 106), (2, 101, 20, 118))]
        record = dict(tick=2, prepared_us=101, restored=1, superseded=1, expired=False)
        totals, _ = cost([first, second], offers, True, 3, [record])
        self.assertEqual((totals["offered_bytes"], totals["deferred"], totals["omitted"]), (190, 2, 1))
        self.assertEqual(totals["restore_delay_us"]["maximum"], 11)
        self.assertEqual(totals["queue_occupied_bytes"]["maximum"], 1)
        self.assertTrue(offers[-1]["restoring"])
        for invalid in ([], [record, record], [dict(record, expired=True)], [dict(record, superseded=0)],
                        [dict(record, tick=1)]):
            with self.assertRaises(ValueError):
                cost([first, second], offers, True, 3, invalid)
        with self.assertRaises(ValueError):
            cost([first, second], offers[:-1], True, 3, [record])
        with self.assertRaises(ValueError):
            cost([first, second], offers, True, 1, [record])

    def test_restoration_phase_uses_send_time_and_observed_tick_span(self):
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        rows = [dict(tick=i, send_us=t, restoring=i != 3)
                for i, t in enumerate([8, 9, 10, 15, 19, 20, 21])]
        self.assertEqual(clock["restore_phases"](rows, 1, 5, 10, 20), dict(before=1, during=2, after=1))

    def test_value_trace_joins_every_offer_and_rejects_repeated_entities(self):
        parse = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["transform_fields"]
        rows = [dict(offered=i, tick=8, prepared_us=17, bytes=100) for i in [1, 2]]
        line = "TRACE osage_datagram_values: session=4 offered=1 tick=8 prepared_us=17 bytes=100 others=1 transforms="
        second = line.replace("offered=1", "offered=2") + "7:35,8:40"
        with TemporaryDirectory() as d:
            log = Path(d)/"server.log"
            log.write_text(line+"\n"+second+"\n")
            self.assertEqual(parse(log, 4, rows), {1: ({}, 1), 2: ({7: 35, 8: 40}, 1)})
            for bad in ("", line, second.replace("8:40", "7:40"), second.replace("8:40", "8:65"),
                        second.replace("tick=8", "tick=9")):
                log.write_text(line+"\n"+bad+"\n")
                with self.assertRaises(ValueError):
                    parse(log, 4, rows)

    def test_pressure_pairs_charge_both_restorations_and_keep_open_tail(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["pressure_pairs"]
        offers = [dict(tick=t, prepared_us=t, bytes=n, restoring=extra)
                  for t, n, extra in [(1, 50, False), (1, 20, True), (2, 60, False), (2, 5, True),
                                      (3, 70, False), (3, 10, False), (4, 150, False)]]
        decisions = {(t, t): dict(pressure=t != 3) for t in range(1, 5)}
        result = measure(offers, decisions)
        self.assertTrue(result["open_tail"])
        self.assertEqual((result["all"]["count"], result["all"]["total"]), (2, 280))
        self.assertEqual(result["continued"]["maximum"], 135)
        self.assertEqual(result["released"]["maximum"], 145)
        self.assertEqual(result["through_next"]["maximum"], 295)
        self.assertFalse(result["open_release"])
        truncated = measure(offers[:-1], decisions)
        self.assertTrue(truncated["open_release"])
        self.assertNotIn("through_next", truncated)

    def test_release_age_requires_both_clock_endpoints_and_separates_cut(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["release_age"]
        starts = [100, 400000, 900000, 3500000, 4000000]
        offers = [dict(tick=i, prepared_us=i, part=1, send_us=t)
                  for i, t in enumerate(t for start in starts for t in (start-1, start))]
        decisions = {(r["tick"], r["tick"]): dict(pressure=r["tick"]%2 == 0) for r in offers}
        reads = [(100, 50, {1}), (400000, 390000, {1}), (500000, 10, {1}), (4250000, 4000000, {1})]
        result = measure(offers, decisions, reads, {1}, [-1, 1], 1000000, 1200000)
        self.assertEqual((result["total"], result["uncovered"]), (5, 2))
        self.assertEqual([result[k]["transitions"] for k in ("before", "cut_or_recovery", "following")], [1, 1, 1])
        self.assertEqual([x["p95"] for x in result["before"]["initial"]], [10000, 399950])
        self.assertEqual([x["p95"] for x in result["before"]["after_250ms"]], [260000, 260000])

    def test_release_charges_restorations_separately_and_cannot_renew_itself(self):
        cost = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["budget_cost"]
        rows, settlements, offers = [], [], []
        for tick, (available, sizes) in enumerate([(299, [65, 17]), (300, [65, 20]), (300, [50, 50])]):
            key = dict(tick=tick, prepared_us=tick+10)
            selected = tick < 2
            rows.append(dict(key, reserve=3, available=available, full=100, pressure=tick == 0,
                             extend=True, release=tick == 1, reduce=True, parity=int(tick > 0),
                             skipped=int(selected), separate=80 if selected else 100,
                             combined=65 if selected else 0, max=65, pack=True, packed=selected,
                             sent=65 if selected else 100))
            if selected:
                settlements.append(dict(key, restored=1, superseded=0, expired=False))
            offers.extend(dict(key, bytes=b, available=300, send_us=t, after_us=t+1)
                          for t, b in enumerate(sizes, 20))
        def run():
            return cost(rows, offers, True, 3, settlements, packing=True, pack=True, extend=True)[0]
        result = run()
        self.assertEqual((result["pressured"], result["extensions"]), (1, 1))
        self.assertEqual((result["pressured_total_bytes"], result["extension_total_bytes"]), (82, 85))
        self.assertEqual((result["extension_restored_bytes"], result["offered_bytes"]), (20, 267))
        self.assertEqual((result["extension_full_bytes"], result["extension_growth"]), (100, 0))
        offers[3]["bytes"] = 40
        self.assertEqual(run()["extension_growth"], 1)
        offers[3]["bytes"] = 20
        for tick in range(3):
            rows[tick]["release"] = not rows[tick]["release"]
            with self.assertRaisesRegex(ValueError, "wrong release"):
                run()
            rows[tick]["release"] = not rows[tick]["release"]

    def test_hold_budget_replays_wire_order_charges_and_excludes_protected_fields(self):
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        replay = clock["replay_hold"]
        original = {9: 5, 1: 20, 7: 6, 8: 3}
        self.assertEqual(replay(original, {7}, 1, 8), ([9, 8], 8))
        self.assertEqual(replay(original, {7}, 1, 7), ([9], 5))
        self.assertEqual(replay(original, {9}, 1, 9), ([7, 8], 9))
        self.assertEqual(replay(original, set(), 0, 0), ([], 0))
        self.assertEqual(replay(original, set(), 1, 0), ([9, 1, 7, 8], 34))

    def test_hold_budget_trace_rejects_wrong_cap_or_field_order(self):
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        with TemporaryDirectory() as d:
            log = Path(d)/"server.log"
            log.write_text("TRACE osage_datagram_hold: session=2 tick=8 prepared_us=12 protected=0 "
                           "held=9,8 cap=8 original=9:5,1:20,8:3\n")
            rows = list(clock["hold_rows"](log, 2))
        offers = [dict(tick=8, prepared_us=12, offered=1),
                  dict(tick=8, prepared_us=12, offered=2, restoring=True)]
        fields = {1: ({1: 20}, 1), 2: ({9: 5, 8: 3}, 0)}
        decisions = {(8, 12): dict(skipped=2, restored=2, pressure=True, sent=70)}
        check = clock["check_coalescing"]
        result = check(rows, offers, decisions, fields, 8)
        self.assertEqual(result["held_bytes"]["maximum"], 8)
        with self.assertRaises(ValueError):
            check(rows, offers, decisions, fields, 9)
        with self.assertRaises(ValueError):
            check(rows, offers, decisions, {**fields, 1: ({1: 19}, 1)}, 8)
        with self.assertRaises(ValueError):
            check([((8, 12), 0, [8, 9], 8, rows[0][4])], offers, decisions, fields, 8)
        with self.assertRaises(ValueError):
            check([rows[0][:3]], offers, decisions, fields, 8)

    def test_coalescing_requires_newer_primary_and_original_tick_flush(self):
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        with TemporaryDirectory() as d:
            log = Path(d)/"server.log"
            log.write_text("TRACE osage_datagram_hold: session=2 tick=8 prepared_us=12 protected=0 held=7,9\n"
                           "TRACE osage_datagram_hold: session=2 tick=9 prepared_us=15 protected=1 held=\n")
            rows = list(clock["hold_rows"](log, 2))
        offers = [dict(tick=8, prepared_us=12, offered=1),
                  dict(tick=8, prepared_us=12, offered=2, restoring=True),
                  dict(tick=9, prepared_us=15, offered=3)]
        fields = {1: ({}, 1), 2: ({7: 30}, 0), 3: ({9: 20}, 1)}
        decisions = {(8, 12): dict(skipped=2, restored=1, pressure=True, sent=70),
                     (9, 15): dict(skipped=0, pressure=True, sent=220)}
        check = clock["check_coalescing"]
        result = check(rows, offers, decisions, fields)
        sizes = result.pop("primary_bytes")
        self.assertEqual((sizes["protected"]["total"], sizes["unprotected"]["total"]), (220, 70))
        self.assertEqual(result, dict(held=2, restored=1, replacements=1, protected_under_pressure=1))
        for index, value in [(1, ({7: 11}, 1)), (2, ({6: 30}, 0)), (2, ({7: 30}, 1)), (3, ({7: 30}, 1))]:
            with self.assertRaises(ValueError):
                check(rows, offers, decisions, {**fields, index: value})
        with self.assertRaises(ValueError):
            check(rows[:1], offers[:2], decisions, fields)
        with self.assertRaises(ValueError):
            check([rows[0], ((8, 15), 1, [])], [*offers[:2], dict(offers[2], tick=8)],
                  {**decisions, (8, 15): decisions[9, 15]}, fields)

    def test_pending_values_preserve_equal_ticks_final_transforms_and_mixed_records(self):
        pending = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["pending_values"]
        records = [dict(offered=i+1, tick=t, restoring=i == 0) for i, t in enumerate([8, 8, 9, 10])]
        fields = {1: ({1: 10, 2: 12}, 0), 2: ({1: 10, 3: 16}, 1), 3: ({2: 13}, 0), 4: ({2: 14, 3: 17}, 0)}
        distinct = {}
        pending(records[:2], fields, distinct)
        result = pending(records, fields, distinct)
        pending(records[:2], fields, distinct)
        self.assertEqual((len(distinct), sum(distinct.values())), (7, 3))
        self.assertEqual((result["transforms"], result["newer"], result["newer_bytes"]), (7, 3, 41))
        self.assertEqual((result["restored"], result["restored_newer"]), (2, 1))
        self.assertEqual(result["fully_covered_records"], 1)
        fields[3] = ({2: 13}, 1)
        self.assertEqual(pending(records, fields)["fully_covered_records"], 0)

    def test_budget_snapshot_precedes_first_offer_and_excludes_failed_or_future_values(self):
        queue = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["queue_value_report"]
        rows = [dict(offered=i, tick=i, prepared_us=i, part=1, accepted_before=n, available=space, bytes=10)
                for i, (n, space) in enumerate([(0, 100), (1, 88), (1, 88), (2, 76), (3, 88)], 1)]
        fields = {i: ({e: 5}, 0) for i, e in enumerate([7, 8, 7, 8, 8], 1)}
        decisions = {(i, i): dict(pressure=i == 5, available=64) for i in fields}
        result = queue(rows, decisions, fields)
        sample, = result["snapshots"]
        self.assertEqual((sample["records"], sample["newer"], sample["charged"]), (3, 1, 36))
        self.assertEqual(result["distinct"]["records"], 3)
        self.assertEqual(result["distinct"]["fully_covered_payload"], 10)
        self.assertEqual(result["distinct"]["newer_in_whole_bytes"], 5)
        for bad in [65, 100]:
            decisions[5, 5]["available"] = bad
            with self.assertRaises(ValueError):
                queue(rows, decisions, fields)

    def test_older_records_exclude_failures_and_keep_partial_publications(self):
        older = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["older_records"]
        rows = [dict(tick=t, prepared_us=t, offered=i+1, part=part, accepted_before=n,
                     available=100 if i == 0 else 64, bytes=10, restoring=part == 3)
                for i, (t, part, n) in enumerate([(1, 1, 0), (1, 2, 1), (2, 1, 2),
                                                 (3, 1, 2), (3, 3, 3), (4, 1, 4)])]
        fit = dict(pending_records=3, pending_payload_bytes=30, record_cost_bytes=2)
        decisions = {(1, 1): dict(skipped=0), (3, 3): dict(packed=True, skipped=5)}
        result = older(rows, 5, fit, decisions)
        self.assertEqual([r["offered"] for r in result["records"]], [2, 4, 5])
        self.assertEqual(result["counts"], dict(full=1, packed=1, restored=1))
        self.assertEqual((result["publications"], result["charged"]), (2, 36))
        with self.assertRaises(ValueError):
            older(rows, 5, dict(fit, record_cost_bytes=1), decisions)

    def test_quarter_budget_rotates_under_pressure_and_checks_the_high_phase_bit(self):
        cost = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["budget_cost"]
        rows, offers, settlements = [], [], []
        for tick, phase in enumerate([0, 1, 2, 3, 0]):
            key = dict(tick=tick, prepared_us=tick+10)
            rows.append(dict(key, reserve=3, available=299, full=100, pressure=True, reduce=True, parity=phase%2,
                             phase=phase, groups=4, skipped=3, separate=50, combined=35, max=65, pack=True,
                             packed=True, sent=35))
            offers.append(dict(key, bytes=35, available=299))
            settlements.append(dict(key, restored=0, superseded=3, expired=False))
        def run():
            return cost(rows, offers, True, 3, settlements, packing=True, pack=True, quarter=True)[0]
        self.assertEqual(run()["offered_bytes"], 175)
        rows[2]["phase"] = 0
        with self.assertRaises(ValueError):
            run()
        rows[2].update(phase=2, groups=2)
        with self.assertRaises(ValueError):
            run()

    def test_packing_boundary_and_separate_restoration(self):
        cost = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["budget_cost"]
        key = dict(tick=1, prepared_us=10)
        row = dict(key, reserve=3, available=299, full=100, pressure=True, reduce=True, parity=0,
                   skipped=1, separate=80, combined=65, max=65, pack=True, packed=True, sent=65)
        settlement = dict(key, restored=1, superseded=0, expired=False)
        def run(decision, sizes):
            offers = [dict(key, bytes=b, available=299, send_us=t, after_us=t+1) for t, b in enumerate(sizes, 20)]
            totals, _ = cost([decision], offers, True, 3, [settlement], packing=True, pack=True)
            self.assertTrue(offers[-1]["restoring"])
            self.assertEqual(offers[0].get("packed", False), decision["packed"])
            return totals
        totals = run(row, [65, 20])
        self.assertEqual((totals["saved_bytes"], totals["offered_bytes"]), (15, 85))
        self.assertEqual((totals["pressured_primary_bytes"], totals["pressured_total_bytes"]), (65, 85))
        separate = dict(row, max=64, packed=False, sent=80)
        self.assertEqual(run(separate, [40, 40, 20])["saved_bytes"], 0)
        for invalid in (dict(row, max=64), dict(row, pack=False), dict(row, sent=64)):
            with self.assertRaises(ValueError):
                run(invalid, [65, 20])
        with self.assertRaises(ValueError):
            run(dict(separate, max=65), [40, 40, 20])

    def test_reduced_receipts_use_primary_records_only(self):
        counts = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["primary_receipts"]
        rows = [dict(tick=t, prepared_us=t, part=1, send_us=t, packed=t >= 3) for t in range(6)]
        rows += [dict(rows[1], part=2), dict(rows[3], restoring=True)]
        decisions = {(t, t): dict(skipped=1) for t in range(6)}
        result = counts(rows, decisions, {(1, 1): 1, (2, 2): 2, (3, 3): 1, (4, 4): 0}, 1, 4, 2, 4)
        self.assertEqual(result["before"]["partial"], 1)
        self.assertEqual(result["during"], dict(complete=0, partial=0, absent=2))
        self.assertEqual(result["after"]["complete"], 1)

    def test_recovery_prefix_requires_a_closing_counter_and_excludes_rejected_offers(self):
        prefix = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))["recovery_prefix"]
        offers = [dict(tick=i, prepared_us=i, before_us=i, send_us=i, packetized=int(i >= 7), bytes=42,
                       accepted_before=accepted, available=space, offered=i+1, packed=True)
                  for i, (accepted, space) in enumerate(((0, 200), (1, 125), (2, 50), (2, 50),
                                                        (3, 50), (4, 50), (5, 50), (6, 50)))]
        result = prefix(offers, 0, 7, {(0, 0): 1, (1, 1): 1})
        self.assertEqual((result["flat_us"], result["snapshot_us"], result["packed_removed"]), (6, 5, 2))
        with self.assertRaises(ValueError):
            prefix(offers, 0, 7, {(0, 0): 1, (1, 1): 0})
        self.assertNotIn("removed", prefix(offers, 5, 7, {}))

    def test_packed_restart_finishes_before_the_next_offer(self):
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        offers = [dict(before_us=t, send_us=t+1, after_us=t+2, prepared_us=t-1, tick=i,
                       packetized=i, part=1, packed=True) for i, t in enumerate((5000, 33000))]
        timer = [(4000, 4001, 0), (22000, 22001, 0), (24000, 24001, 1)]
        result = clock["measure"](offers, timer, 0, {0: 0})
        self.assertEqual(result["pair_us"], 5002)
        self.assertEqual(result["all_ticks"]["eligible"], 1)
        offers[0]["after_us"] = 23000
        self.assertTrue(clock["measure"](offers, timer, 0)["late_pair"])

    def test_restart_counts_older_construction_without_crediting_the_new_pair(self):
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        samples = [dict(tick=i//2, prepared_us=t-20, before_us=t-1, send_us=t, offered=i+1,
                        accepted_before=i, bytes=42, available=space, packetized=n)
                   for i, (t, space, n) in enumerate(((100, 300, 0), (101, 225, 0),
                                                      (10000, 150, 0), (10001, 75, 0), (30000, 150, 2)))]
        timer = [(18000, 18001, 2), (29000, 29001, 2)]
        check = clock["restart_budget"]
        decision = {(1, 9980): {}}
        result = check(samples, timer, 1000, decision)
        self.assertEqual(result["restart_ranks"], [2, 2])
        self.assertTrue(result["both_still_pending"])
        samples[-1].update(before_us=24000, send_us=24001)
        self.assertFalse(check(samples, timer, 1000, decision)["both_still_pending"])
        samples[-1].update(accepted_before=3)
        with self.assertRaises(ValueError):
            check(samples, timer, 1000, decision)

    def test_transform_age_tracks_missing_refresh_and_ignores_out_of_order_state(self):
        clock = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        reads = [(100, 50, {1, 2}), (1800, 1700, {1}), (1900, 500, {1})]
        sample = clock["ages"](reads, {1, 2}, 1000, 3000, 0)
        self.assertEqual((sample["count"], sample["p50"], sample["maximum"]), (4, 950, 1950))
        self.assertEqual(clock["ages"](reads, {1}, 2000, 3000, 0)["maximum"], 300)
        self.assertEqual(clock["ages"](reads, {1}, 2000, 3000, 201)["maximum"], 1950)
        with self.assertRaises(ValueError):
            clock["ages"](reads, {3}, 1000, 3000, 0)

    def test_inclusive_window_excludes_newer_tail_at_same_instant(self):
        window = PROBE["window"]
        self.assertFalse(window(16_999_999, 30000))
        self.assertTrue(window(17_000_000, 30000))
        self.assertTrue(window(23_000_000, 30000))
        self.assertFalse(window(23_000_001, 30000))
        self.assertFalse(window(20_000_000, 20000))

    def test_offer_and_byte_clocks(self):
        samples = [dict(send_us=t, bytes=90) for t in (999, 1000, 18000, 21000, 24000, 1001000)]
        result = PROBE["opportunities"](samples, 1000, 23000)
        self.assertEqual(result, dict(first_offer_us=0, after_timer_us=20000,
                                      in_window_us=[17000, 20000], state_bytes=360))
        with self.assertRaises(ValueError):
            PROBE["opportunities"](samples[:-1], 1000, 23000)

    def test_state_offer_clock_groups_parts_and_rejects_missing_ones(self):
        events = {((2, tick, "state", 0), "offer"): (at, at+2, at-1)
                  for tick, at in enumerate((999, 1100, 66000, 101000))}
        samples = [dict(tick=tick, before_us=before+3, prepared_us=prepared, part=j, bytes=size)
                   for ((_, tick, _, _), _), (before, _, prepared) in events.items()
                   for j, size in enumerate((1383, 647), 1)]
        rows = PROBE["state_offers"](samples, events, "2", 1000)
        self.assertEqual([r["offset_us"] for r in rows], [100, 65000])
        self.assertEqual(rows[1]["parts"], [1383, 647])
        with self.assertRaises(ValueError):
            PROBE["state_offers"](samples[3:], events, "2", 1000)
        samples[2]["prepared_us"] += 1
        with self.assertRaises(ValueError):
            PROBE["state_offers"](samples, events, "2", 1000)

    def test_outbox_excludes_common_loss_and_pairs_only_shared_ticks(self):
        audit = runpy.run_path(str(Path(__file__).with_name("summarize-door-outbox.py")))
        self.assertEqual(audit["read_samples"](['test recorded ... admission-outbox {"n":1}',
                                                'admission-outbox {"n":2}', 'ok']), [{"n": 1}, {"n": 2}])
        visits = [dict(trace="walk", gateway=dict(states=[
            dict(tick=t, parts=[1383, 647]) for t in (1, 2, 3)]))]
        samples = []
        for scoped in (False, True):
            for busy, service in audit["CONDITIONS"]:
                for _ in range(5):
                    row = dict(scoped=scoped, busy_ms=busy, service_ms=service, displaced_ticks=[2],
                               displaced_bytes=2030, missing_bytes=[2030, 4060], missing_ticks=[[1], [1, 2]],
                               delay_ns=[[3, [20, 40]]], copy_ns=None, reason="expired")
                    samples.append(dict(trace="walk", result=row))
        summarize = audit["summarize"]
        first = summarize(visits, samples)[0]
        self.assertEqual(first["displaced_bytes"], 5 * 2030)
        self.assertEqual(first["added_p95_ns"], 20)
        with self.assertRaises(ValueError):
            summarize(visits, samples[1:])
        samples[0]["result"]["displaced_ticks"] = [1]
        with self.assertRaises(ValueError):
            summarize(visits, samples)

    def test_independent_notice_preserves_record_order_and_fixed_byte_limits(self):
        replay = runpy.run_path(str(Path(__file__).with_name("walk_admission_buffer.py")))["independent"]
        rows = [dict(packetized=n, available=free, bytes=4, before_us=t, send_us=t+1, after_us=t+2)
                for n, free, t in ((7, 10, 10), (9, 20, 40))]
        samples = [(0, 1, 7), (10, 11, 7), (13, 14, 7), (20, 21, 8), (30, 31, 9), (40, 41, 9), (50, 51, 9)]
        def run(payload):
            return replay(rows, [9], 1, 20, payload, samples, 5)["policies"]
        policies = run(4)
        fifo, = policies["records_fifo"]
        self.assertEqual((fifo["rank"], fifo["construction_us"]), (2, [15, 26]))
        self.assertEqual(fifo["pending_bytes"], 4)
        priority, = policies["records_priority"]
        self.assertEqual((priority["rank"], priority["construction_us"]), (1, [8, 16]))
        self.assertEqual(priority["pending_bytes"], 4)
        limited, = policies["bytes_priority"]
        self.assertEqual(limited["pending_bytes"], 13)
        self.assertEqual(limited["displaced_bytes"], 0)
        evicted, = run(5)["records_fifo"]
        self.assertEqual(evicted["displaced_bytes"], 9)
        self.assertEqual(evicted["rank"], 1)
        with self.assertRaisesRegex(ValueError, "queue window"):
            run(10)
        rows[0]["available"] = 9
        with self.assertRaisesRegex(ValueError, "no compatible"):
            run(4)

    def test_attach_selects_first_fit_without_using_future_receipt(self):
        choose = PROBE["ADMISSION"]["attachment_candidates"]
        rows = [dict(tick=n, prepared_us=n*10, bytes=size, offered=n, send_us=n*10+1, confirmed_read=n>=3)
                for n, size in enumerate([8, 6, 5, 6], 1)]
        budgets = [dict(tick=n, prepared_us=n*10, max=10) for n in range(1, 5)]
        history = [dict(tick=str(n), preparedUs=str(n*10), bytes=rows[n-1]["bytes"], readUnixMs=n+1)
                   for n in (3, 4)]
        candidates = choose(rows[:3], rows[3:], budgets, history, 4)
        self.assertEqual(candidates["queued"]["index"], -2)
        self.assertIsNone(candidates["queued"]["read_ms"])
        self.assertEqual(candidates["next"]["index"], 0)
        self.assertEqual(candidates["next"]["read_ms"], 5)
        self.assertIsNone(choose(rows[:3], rows[3:], budgets, history, 5)["next"])
        with self.assertRaisesRegex(ValueError, "ambiguous carrier"):
            choose(rows[:3], rows[3:], budgets, history+history, 4)
        with self.assertRaisesRegex(ValueError, "unmatched datagram"):
            choose(rows[:3], rows[3:], budgets[1:], history, 4)

    def test_attachment_charges_bytes_until_construction_and_checks_ordinary_eviction(self):
        replay = runpy.run_path(str(Path(__file__).with_name("walk_admission_buffer.py")))["independent"]
        rows = [dict(packetized=n, available=free, bytes=4, before_us=t, send_us=t+1, after_us=t+2)
                for n, free, t in ((7, 10, 10), (9, 20, 40))]
        samples = [(0, 1, 7), (10, 11, 7), (13, 14, 7), (20, 21, 8), (30, 31, 9), (40, 41, 9), (50, 51, 9)]
        def run(payload):
            choices = dict(queued=dict(index=-1, limit=15), next=dict(index=0, limit=15), missing=None)
            return replay(rows, [9], 1, 20, payload, samples, 5, attachments=choices)["attachments"]
        self.assertEqual(run(5)["queued"]["outcomes"], ["constructed"])
        self.assertEqual(run(5)["next"]["outcomes"], ["constructed"])
        self.assertEqual(run(5)["missing"]["outcomes"], ["no_fit"])
        self.assertEqual(run(6)["next"]["outcomes"], ["displaced"])
        self.assertEqual(run(6)["queued"]["outcomes"], ["displaced"])
        with self.assertRaisesRegex(ValueError, "attachment size"):
            run(7)

    def test_construction_attachment_skips_evicted_records_but_never_skips_loss(self):
        replay = runpy.run_path(str(Path(__file__).with_name("walk_admission_buffer.py")))["independent"]
        # The next ordinary offer evicts the oldest of two queued records.
        # Its successor is constructed but never reaches the browser.
        rows = [dict(packetized=n, available=free, bytes=7, before_us=t, send_us=t+1, after_us=t+2)
                for n, free, t in ((7, 4, 10), (9, 20, 40))]
        samples = [(0, 1, 7), (10, 11, 7), (13, 14, 7), (20, 21, 8), (30, 31, 9), (40, 41, 9), (50, 51, 9)]
        eligible = {i: dict(index=i, limit=12, read_ms=60 if i==0 else None) for i in (-2, -1, 0)}
        result = replay(rows, [7, 7], 1, 20, 3, samples, 5,
                        attachments=dict(queued=eligible[-2], construction=eligible))["attachments"]
        self.assertEqual(result["queued"]["outcomes"], ["evicted"])
        self.assertEqual(result["construction"]["index"], -1)
        self.assertIsNone(result["construction"]["read_ms"])

    def test_independent_notice_requires_quiet_counter_across_admission(self):
        capture = PROBE["ADMISSION"]["independent_offer"]
        rows = [dict(before_us=0, after_us=2, packetized=0), dict(before_us=5, after_us=6, packetized=1)]
        with self.assertRaisesRegex(ValueError, "unresolved admission"):
            capture(rows, [], 3)

    def test_timed_notice_evictions_and_priority_opportunity_bounds(self):
        buffer = runpy.run_path(str(Path(__file__).with_name("walk_admission_buffer.py")))
        rows = [dict(packetized=n, available=25-used, bytes=9, before_us=t-1, send_us=t)
                for n, used, t in ((0, 0, 5000), (0, 10, 6000), (2, 0, 30000), (2, 0, 31000))]
        source = dict(rows=rows, charge=1, capacity=25, pending=[])
        capture = dict(copy_bytes=4, next_us=24000, gateway=dict(buffer=source))
        self.assertIsNone(buffer["report"](dict(capture, next_us=23000)))
        report = buffer["report"](capture)
        for service in ("records", "bytes"):
            always = report[service+"_always"]
            self.assertEqual({x["copy_displaced_bytes"] for x in always}, {0, 9})
            room = report[service+"_room"]
            self.assertEqual({x["copy"] for x in room}, {"skipped", "pending"})
            self.assertTrue(all(not x["copy_displaced_bytes"] for x in room))
            priority = report[service+"_priority"]
            both, = [x for x in priority if x["copy"] == "constructed"]
            self.assertEqual(both["first_us"], [6000, 20000])
            self.assertEqual(both["copy_us"], [20000, 30000])
            self.assertEqual((both["first_rank"], both["copy_rank"]), (1, 2))
            self.assertEqual(both["ordinary_pending_bytes"], 18)
            self.assertTrue(all(x["first_us"][0] >= 20000 for x in priority if x["copy"] == "skipped"))
        mixed = buffer["report"](capture, append=2)
        same, = mixed["records_append"]
        self.assertEqual(same["original_rank"], same["attached_rank"])
        self.assertEqual(same["attached_us"], [6000, 30000])
        limited, = mixed["bytes_append"]
        self.assertEqual(limited["attached"], "pending")
        self.assertEqual(limited["ordinary_pending_bytes"], 9)
        self.assertEqual(limited["displaced_bytes"], 0)
        with self.assertRaises(ValueError):
            buffer["report"](capture, append=1383)
        rows[1]["available"] += 1
        with self.assertRaises(ValueError):
            buffer["report"](capture)

    def test_retirement_counts_only_waiting_records_and_preserves_service_limits(self):
        buffer = runpy.run_path(str(Path(__file__).with_name("walk_admission_buffer.py")))
        rows = [dict(packetized=n, available=30-used, bytes=9, before_us=t-1, send_us=t)
                for n, used, t in ((0, 20, 5000), (0, 30, 6000), (3, 0, 30000), (3, 0, 31000))]
        source = dict(rows=rows, charge=1, capacity=30, pending=[9, 9])
        capture = dict(copy_bytes=4, next_us=24000, gateway=dict(buffer=source))
        with self.assertRaises(ValueError):
            buffer["report"](capture, retirement=True)
        with self.assertRaises(ValueError):
            buffer["histories"](**source, payload=4, append=1, retire=3)
        result = buffer["report"](capture, append=1, retirement=True)
        plain = buffer["report"](capture, append=1)
        for service in ("records", "bytes"):
            self.assertEqual(result[service+"_0"], [dict(row, retired_records=0, retired_bytes=0)
                                                    for row in plain[service+"_append"]])
        self.assertEqual(result["records_summary"], dict(possible_min_bytes=0, guaranteed=False))
        self.assertEqual(result["bytes_summary"], dict(possible_min_bytes=None, guaranteed=False))
        self.assertTrue(buffer["retirement_summary"]([result["records_2"]], 30000)["guaranteed"])
        full, = result["records_2"]
        self.assertEqual((full["retired_records"], full["retired_bytes"]), (2, 18))
        self.assertEqual((full["attached_rank"], full["spared_bytes"]), (2, 0))
        limited, = result["bytes_2"]
        self.assertEqual(limited["attached"], "pending")
        # A construction before the first offer consumes one old record.
        rows[1].update(packetized=1, available=10)
        rows[2].update(packetized=4)
        rows[3].update(packetized=4)
        paths = buffer["report"](capture, append=1, retirement=True)["records_2"]
        self.assertEqual({row["retired_bytes"] for row in paths}, {9, 18})

    def test_admission_capacity_needs_bracketed_timer_and_matching_suffix(self):
        samples = [dict(tick=t, offered=i+1, accepted_before=i, bytes=9, packetized=n,
                        before_us=at, send_us=at+1, after_us=at+2, available=8160-used)
                   for i, (t, at, n, used) in enumerate(((1, 10, 0, 0), (1, 11, 0, 42),
                                                        (2, 100, 0, 84), (2, 101, 0, 126),
                                                        (3, 25000, 4, 0), (3, 25001, 4, 42)))]
        source = PROBE["buffer_history"](samples, 2, 0)
        self.assertEqual(source["pending"], [9, 9])
        self.assertEqual(source["charge"], 33)
        self.assertEqual(source["capacity"], 8192)
        samples[4]["before_us"] = 23000
        self.assertIsNone(PROBE["buffer_history"](samples, 2, 0))

    def test_writer_delay_and_outage_are_separate(self):
        visit = dict(next_us=24000, drain=dict(updates=[{}, {}], first_offer_us=10000))
        result = dict(bytes=[39, 40], trials=[
            dict(busy_us=busy, wake_ns=20000000, dispatch_ns=max(busy * 1000, 20000000))
            for busy in (0, 21000, 24000) for _ in range(10)])
        result["anchored"] = [dict(deadline_us=us, wake_ns=us*1000, dispatch_ns=us*1000)
                              for us in (19000, 20000, 30000)] * 10
        report = PROBE["assess"](visit, result)
        self.assertEqual(report["original_bytes"], 79)
        self.assertEqual(report["copy_bytes"], 39)
        self.assertEqual(report["summary"][0]["surviving"][20000], 0)
        self.assertEqual(report["summary"][21000]["surviving"][20000], 10)
        self.assertEqual(report["summary"][21000]["surviving"][23000], 0)
        self.assertEqual(report["summary"][24000]["cancelled"], 10)
        self.assertEqual(report["summary"][24000]["in_window"], 0)
        self.assertEqual(report["summary"]["admission_19"]["in_window"], 10)
        self.assertEqual(report["summary"]["offer_20"]["cancelled"], 10)
        result["anchored"][2]["deadline_us"] = 20000
        with self.assertRaises(ValueError):
            PROBE["assess"](visit, result)
        result["anchored"][2]["deadline_us"] = 30000
        result["trials"][0]["wake_ns"] -= 1
        with self.assertRaises(ValueError):
            PROBE["assess"](visit, result)


if __name__ == "__main__":
    unittest.main()
