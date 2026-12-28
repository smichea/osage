#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Reject incomplete or mismatched district load traces."""
import copy
import runpy
import unittest
from pathlib import Path

CHECK = runpy.run_path(str(Path(__file__).with_name("check-district-load.py")))


def fixture(mode):
    ticks = range(30, 661, 30) if mode != "clock" else [120]
    entries = [
        dict(tick=t, ns=1000, residents=128, active=128, saved=128 if mode != "clock" else 0,
             corrected=int(t == 120), anchors=64 if t >= 120 else 0)
        for t in ticks
    ]
    report = dict(resident_mode=mode, resident_commits=[copy.deepcopy(entries) for _ in range(4)],
                  manifest="f" * 64, cpu_sets=None, profile="release", state_identity_defaults=True)
    if mode == "async":
        report["resident_writers"] = [
            dict(fences=[[t, (t-1)//30*30, 10] for t in range(1, 661)],
                 durable=[[t, 1500] for t in ticks]) for _ in range(4)]
        for rows in report["resident_commits"]:
            for row in rows:
                row["ns"] = 400
    return dict(report=report, workers=[[dict(ns=5000, tick=t) for t in range(1, 661)] for _ in range(4)])


class Certificates(unittest.TestCase):
    def test_alignment_and_coverage(self):
        report = dict(certified_translations=True, warm_history=True)
        player = dict(warm_poses=[[[4, 0, [0, 0, 0]]]], packed_poses=[[[4, 1, [1, 0, 0]]]],
                      pose_certificates=[False, True])
        check = CHECK["check_certificates"]
        self.assertEqual(check(report, [player]), dict(observed=2, certified=1))
        for flags in ([False], [True, False], [False, 1], [False, False], [False, True, True]):
            with self.assertRaises(ValueError):
                check(report, [dict(player, pose_certificates=flags)])
        report["certified_translations"] = False
        with self.assertRaises(ValueError):
            check(report, [player])
        self.assertEqual(check(report, [dict(player, pose_certificates=[False, False])])["certified"], 0)


class PackedRepeats(unittest.TestCase):
    @staticmethod
    def frame(tick, x=0):
        return [0, tick, 0, [[actor, [x, 0, 0]] for actor in (1, 2, 3)]]

    def test_warm_confirmation_refresh_and_change(self):
        player = dict(actors=[1, 2], warm_frames=[self.frame(209), self.frame(210)],
                      packed_frames=[self.frame(t) for t in (211, 212, 239, 240)] +
                                    [self.frame(t, 1) for t in (241, 242, 243, 270)])
        stats = CHECK["packed_repeats"]([player])
        self.assertEqual((stats["roots"], stats["nonplayer"], stats["repeated"]), (24, 8, 7))
        self.assertEqual(stats["candidates"], 4)
        self.assertTrue(stats["ten_percent"])
        self.assertEqual(stats["original"]["intervals"], 8)
        self.assertEqual(stats["retained"]["intervals"], 4)
        self.assertEqual(stats["retained"]["max_ticks"], 30)
        self.assertEqual(stats["guarded_candidates"], 4)

    def test_reader_isolation_and_long_gap(self):
        player = dict(actors=[1, 2], warm_frames=[self.frame(209), self.frame(210)],
                      packed_frames=[self.frame(230), self.frame(259)])
        second = dict(actors=[4], warm_frames=[self.frame(210, 1)], packed_frames=[self.frame(230)])
        stats = CHECK["packed_repeats"]([player, second])
        self.assertEqual(stats["candidates"], 1)
        self.assertEqual(stats["original"]["over_30"], 0)
        self.assertEqual(stats["retained"]["over_30"], 1)
        self.assertEqual(stats["retained"]["max_ticks"], 49)
        self.assertEqual(stats["guarded"], stats["original"])

    def test_keep_final_observation_and_existing_long_gap(self):
        player = dict(actors=[1, 2], warm_frames=[self.frame(209), self.frame(210)],
                      packed_frames=[self.frame(t) for t in (211, 212, 250, 251)])
        stats = CHECK["packed_repeats"]([player])
        self.assertEqual(stats["guarded_candidates"], 1)
        self.assertEqual(stats["guarded"]["max_ticks"], 38)
        self.assertEqual(stats["guarded"]["over_30"], 1)

    def test_requires_history(self):
        with self.assertRaisesRegex(ValueError, "warm and packed"):
            CHECK["packed_repeats"]([dict(actors=[1], packed_frames=[self.frame(211)])])


class SocketComparison(unittest.TestCase):
    @staticmethod
    def capture(enabled, delay):
        data = fixture("async")
        data["report"].update(websocket_nodelay=enabled, hub_entries=True, membership_timing=True,
                              warm_history=True, packed_poses=True,
                              accepted_sockets=[[enabled]*n for n in (64, 32, 32, 32)])
        data["epoch_us"] = 0
        for step in data["workers"][0]:
            step["begin_us"] = step["tick"]*1000000//30
        def frames(actor):
            for tick in range(211, 360):
                at = 11980000 - (359-tick)*33333
                yield [at+delay, tick, at, [[actor, [0, 0, 0]]]]
        data["players"] = [dict(actors=[a, a], packed_frames=list(frames(a))) for a in range(64)]
        return data

    def test_membership_pair_requires_matching_hub_ticks_and_options(self):
        old, new = self.capture(True, 5000), self.capture(True, 5000)
        for data in (old, new):
            data["report"]["certified_translations"] = True
            for row in data["workers"][0]:
                row.update(members=64, membership_ns=row["tick"]*100, entries=int(row["tick"] == 359), ns=50000)
        compare = CHECK["compare_membership"]
        self.assertEqual(compare(new, old)["trial"], dict(median_ns=28500, p95_ns=35200,
                         updates_with_entries=1, entries=1, total_step_p99_ns=50000))
        new["workers"][0][210]["members"] = 63
        with self.assertRaisesRegex(ValueError, "population"):
            compare(new, old)
        new["report"]["certified_translations"] = False
        with self.assertRaisesRegex(ValueError, "certified"):
            compare(new, old)

    def test_translation_pair(self):
        old, new = self.capture(True, 5000), self.capture(True, 5000)
        for enabled, data in [(True, new), (False, old)]:
            data["report"].update(certified_translations=enabled, phases=[
                dict(phase="packed", worst_client_p95_state_bps=112000,
                     delivery=dict(p95_max_gap_us=500000), remote_poses=dict(p95_max_gap_us=900000))])
            for player in data["players"]:
                player.update(warm_poses=[], packed_poses=[[[1, 2, [0, 0, 0]]]], pose_certificates=[enabled])
        compare = CHECK["compare_translations"]
        self.assertEqual(compare(new, old)["enabled"]["certified"], 64)
        with self.assertRaises(ValueError):
            compare(old, new)
        old["report"].update(websocket_nodelay=False, accepted_sockets=[[False]*n for n in (64, 32, 32, 32)])
        with self.assertRaises(ValueError):
            compare(new, old)

    def test_p99_boundary_and_last_tick(self):
        for delay in (8000, 8001):
            result = CHECK["compare_sockets"](self.capture(True, delay), self.capture(False, 10000))
            self.assertEqual(result["p99_target_met"], delay == 8000)
            self.assertEqual(result["immediate"]["final_margin_us"]["min"], 20000-delay)

    def test_reject_unmatched_sockets(self):
        for fault in ("count", "wrong", "integer", "manifest", "mode", "schedule", "incomplete"):
            trial, old = self.capture(True, 5000), self.capture(False, 10000)
            report = trial["report"]
            if fault == "count":
                report["accepted_sockets"][1].pop()
            elif fault in ("wrong", "integer"):
                report["accepted_sockets"][0][3] = 1 if fault == "integer" else False
            elif fault == "manifest":
                report["manifest"] = "0"*64
            elif fault == "incomplete":
                trial["players"][0]["packed_frames"].pop()
            elif fault == "mode":
                old = self.capture(True, 10000)
            else:
                report["resident_commits"][1][0]["tick"] -= 1
            with self.assertRaises(ValueError):
                CHECK["compare_sockets"](trial, old)


class PackedTiming(unittest.TestCase):
    def test_membership_timing(self):
        sample = dict(ns=4000000, membership_ns=2500000, tick=1, members=2, entries=4, cached=2, begin_us=6500000)
        data = dict(epoch_us=0, report=dict(membership_timing=True), workers=[[sample]],
                    players=[dict(hub_entries=[[0, 1, 1, []], [0, 2, 1, []]])])
        self.assertEqual(CHECK["membership_cost"](data)["membership_ms"], 2.5)
        for key, value in (("cached", 5), ("membership_ns", 4000001), ("membership_ns", None),
                           ("cached", 1025), ("entries", 1)):
            with self.subTest(key=key, value=value):
                changed = dict(sample, cached=0)
                changed[key] = value
                with self.assertRaises(ValueError):
                    CHECK["membership_cost"](dict(data, workers=[[changed]]))

    def test_hub_entry_evidence(self):
        for fault in ("none", "late", "missing", "unknown", "position", "tick"):
            players = [dict(actors=[i, i], warm_frames=[[100]],
                            hub_entries=[[10, 1, 2, [0, 0, 0]], [11, 2, 3, [0, 0, 0]]]) for i in [1, 2]]
            report = dict(warm_history=True, hub_entries=True)
            entries = players[1]["hub_entries"]
            if fault == "none":
                CHECK["check_entries"](report, players)
                continue
            if fault == "late":
                entries[1][0] = 101
            elif fault == "missing":
                entries.pop()
            elif fault == "unknown":
                entries[1][1] = 3
            elif fault == "position":
                entries[1][3][0] = 1
            else:
                entries[1][2] = 190
            with self.assertRaises(ValueError):
                CHECK["check_entries"](report, players)

    def test_remote_pose_requires_matching_tick_position_and_sdk_arrival(self):
        frames = [[[10, 211, 900, [[i, [0, 0, 0]]]], [20, 212, 950, [[i, [1, 0, 0]]]]] for i in [1, 2]]
        for fault in ("none", "stale", "arrival", "duplicate", "sequence", "missing"):
            with self.subTest(fault=fault):
                poses = [[[2, 7, [0, 0, 0]]], [[2, 8, [1, 0, 0]]]]
                players = [dict(packed_poses=poses, remote_poses=[[10, 2], [20, 2]]),
                           dict(packed_poses=[[], []], remote_poses=[])]
                check = CHECK["check_packed_poses"]
                if fault == "none":
                    check(players, [1, 2], frames)
                    continue
                if fault == "stale":
                    poses[1][0][2][0] = 0
                elif fault == "arrival":
                    players[0]["remote_poses"][1][0] += 1
                elif fault == "duplicate":
                    poses[0].append(poses[0][0])
                elif fault == "sequence":
                    poses[1][0][1] = 6
                else:
                    poses.pop()
                with self.assertRaises(ValueError):
                    check(players, [1, 2], frames)

    def test_loss_and_duplicate_do_not_shift_later_slots(self):
        epoch = 1000000000
        hub = [dict(tick=tick, begin_us=epoch + tick*1000000//30 + 100) for tick in range(1, 361)]
        players = []
        for i in range(64):
            actor = 1001+i
            frames = [[t*1000000//30 + 600, t, hub[t-1]["begin_us"] + 200, [[actor, [0, 0, 0]]]]
                      for t in range(211, 360)]
            players.append(dict(actors=[actor, actor], packed_frames=frames, transforms=[]))
        data = dict(epoch_us=epoch, workers=[hub], players=players)
        CHECK["check_playout"](players, hub, epoch)
        report = dict(warm_history=True, packed_poses=True)
        for w in hub:
            w["members"] = 64
        for p in players:
            p.update(warm_frames=[[t*1000000//30 + 600, t, hub[t-1]["begin_us"] + 200,
                                   [[p["actors"][0], [0, 0, 0]]]] for t in range(190, 211)],
                     packed_poses=[[] for _ in range(149)], warm_poses=[[] for _ in range(21)], remote_poses=[])
        CHECK["check_history"](report, players, hub, epoch)
        players[0]["warm_frames"][-1][1] = 211
        with self.assertRaisesRegex(ValueError, "clock disagreement"):
            CHECK["check_history"](report, players, hub, epoch)
        frames = players[1]["packed_frames"]
        frames.pop(0)
        players[2]["packed_frames"].append(frames[0])
        frames[1][3] = []
        frames[2][0] -= 400
        frames[-1][0] = 12000000
        result = CHECK["packed_timing"](data)
        self.assertEqual(result["received"], 9535)
        self.assertEqual(result["final_missing"], 0)
        self.assertEqual(result["final_late"], 1)
        for key in ("missing", "duplicate", "without_self", "late"):
            self.assertEqual(result[key], 1)
        self.assertEqual(result["after_stamp_us"]["min"], -100)
        self.assertEqual(result["worst"], dict(reader=1, tick=359, start_us=100, before_stamp_us=200,
                                               after_stamp_us=33034, total_us=33334))
        with self.assertRaisesRegex(ValueError, "packed frame count"):
            CHECK["check_playout"](players, hub, epoch)


class ResidentReceipts(unittest.TestCase):
    def test_compare(self):
        data, control = fixture("checkpoints"), fixture("clock")
        self.assertEqual(CHECK["resident_cost"](data)["commits"]["count"], 88)
        comparison = CHECK["compare_residents"](data, control)
        self.assertEqual(comparison["extra_commit_ms_by_worker"], [.021] * 4)
        self.assertAlmostEqual(comparison["extra_commit_us_per_update"], 84 / 2640)

    def test_async(self):
        data = fixture("async")
        trial = CHECK["resident_cost"](data)
        self.assertEqual(trial["max_lag_ticks"], 30)
        self.assertEqual(trial["completion"]["count"], 88)
        self.assertEqual(trial["main_ms"], (88*400 + (2640-88)*10)/1e6)
        control = fixture("checkpoints")
        # Sparse saves give the control a zero p95 across all releases.
        self.assertFalse(CHECK["compare_residents"](data, control)["p95_halved"])
        for sample in (data, control):
            for rows in sample["report"]["resident_commits"]:
                rows[:] = [dict(rows[0], tick=t, corrected=1, anchors=64) for t in range(15, 661, 15)]
        for writer in data["report"]["resident_writers"]:
            writer["durable"] = [[t, 1500] for t in range(15, 661, 15)]
        self.assertTrue(CHECK["compare_residents"](data, control)["p95_halved"])
        # Confirm tick 15, then regress to startup while both still fit the window.
        data["report"]["resident_writers"][0]["fences"][15][1] = 15
        with self.assertRaisesRegex(ValueError, "recovery floor"):
            CHECK["resident_cost"](data)

    def test_invalid_writer(self):
        for fault in ("missing", "inverted", "late", "future", "wait", "gap", "count", "unsaved"):
            with self.subTest(fault=fault):
                data = fixture("async")
                writers = data["report"]["resident_writers"]
                fences, done = writers[0]["fences"], writers[0]["durable"]
                if fault == "missing":
                    done.pop()
                elif fault == "inverted":
                    done.reverse()
                elif fault == "late":
                    fences[30][1] = 0
                elif fault == "future":
                    fences[29][1] = 30
                elif fault == "wait":
                    fences[29][2] = 401
                elif fault == "gap":
                    fences.pop()
                elif fault == "count":
                    writers.pop()
                else:
                    fences[30][1] = 29
                with self.assertRaises(ValueError):
                    CHECK["resident_cost"](data)

    def test_missing_or_invalid_save(self):
        for fault in ("saved", "active", "duration", "missed", "correction", "last"):
            with self.subTest(fault=fault):
                data = fixture("checkpoints")
                rows = data["report"]["resident_commits"][0]
                if fault in ("saved", "active"):
                    rows[0][fault] -= 1
                elif fault == "duration":
                    rows[0]["ns"] = 6000
                elif fault == "correction":
                    rows[3]["corrected"] = 0
                else:
                    rows.pop(1 if fault == "missed" else -1)
                with self.assertRaises(ValueError):
                    CHECK["resident_cost"](data)

    def test_different_runs(self):
        for fault in ("manifest", "cpu_sets", "corrections"):
            with self.subTest(fault=fault):
                data, control = fixture("checkpoints"), fixture("clock")
                if fault == "corrections":
                    for worker in control["report"]["resident_commits"]:
                        worker[0]["tick"] -= 1
                else:
                    control["report"][fault] = "changed"
                with self.assertRaises(ValueError):
                    CHECK["compare_residents"](data, control)


class WorkerMemory(unittest.TestCase):
    def setUp(self):
        epoch = 7200000000
        self.rows = []
        workers = [[] for _ in range(4)]
        self.data = dict(epoch_us=epoch, report=dict(worker_memory=self.rows), workers=workers)
        for second in range(22):
            row = []
            for index in range(4):
                at = second*1000000+500000+index*100
                members = (0 if index else 64) if 9 <= second < 12 else 16
                for offset in (-30000,30000):
                    workers[index].append(dict(begin_us=epoch+at+offset,members=members))
                rss = (100 if second<6 else 200 if second<12 else 105)*1024
                row.append(dict(pid=index+1,begin_us=at,end_us=at+80,rss=rss,pss=51200,anonymous=40960))
            self.rows.append(row)

    def heap_fixture(self):
        for index in range(4):
            self.data["workers"][index] = [
                dict(begin_us=self.data["epoch_us"]+tick*1000000//30, ns=1000000,
                     members=(64 if index==0 else 0) if 9 <= tick/30 < 12 else 16)
                for tick in range(1,661)]
        rows = [dict(tick=15+30*s,allocated=200+s,free=100-s,mapped=50) for s in range(22)]
        rows.insert(16, dict(tick=480,trim_ns=2300,released=1))
        self.data["report"].update(heap_mode="trim",worker_heap=[copy.deepcopy(rows) for _ in range(4)])

    def test_heap_medians_and_trim_step(self):
        self.heap_fixture()
        check = CHECK["worker_heap"]
        hub = check(self.data)["workers"][0]
        self.assertEqual(hub["used"],[254,260,270])
        self.assertEqual(hub["free"],[96,90,80])
        self.assertEqual(hub["trim"],dict(ns=2300,step_ns=1000000,released=1))
        self.data["report"]["heap_mode"] = "observe"
        for rows in self.data["report"]["worker_heap"]:
            rows.pop(16)
        self.assertIsNone(check(self.data)["workers"][0]["trim"])

    def test_adaptive_heap_replay(self):
        self.heap_fixture()
        report = self.data["report"]
        report["heap_mode"] = "adaptive"
        for index,rows in enumerate(report["worker_heap"]):
            rows.pop(16)
            for row in rows:
                step = self.data["workers"][index][row["tick"]-1]
                step["lag"] = 0
                row.update(views=step["members"], stale=0, subscriptions=0, mapped=0,
                           allocated=(18 if step["members"]==64 else 7)*1048576, free=6*1048576)
        hub = report["worker_heap"][0]
        self.data["workers"][0][374]["lag"] = 1
        hub.insert(15,dict(tick=435,trim_ns=2300,released=1))
        check = CHECK["worker_heap"]
        result = check(self.data)
        self.assertEqual(result["views_checked"],88)
        self.assertEqual([w["trim_tick"] for w in result["workers"]],[435,None,None,None])
        for key in ("views","stale","subscriptions"):
            changed = copy.deepcopy(self.data)
            changed["report"]["worker_heap"][1][0][key] += 1
            with self.assertRaisesRegex(ValueError,"spatial views"):
                check(changed)
        hub[15]["tick"] = 405
        with self.assertRaisesRegex(ValueError,"trim event"):
            check(self.data)
        hub.pop(15)
        with self.assertRaisesRegex(ValueError,"release schedule"):
            check(self.data)

    def test_bad_heap_observations(self):
        self.heap_fixture()
        for fault in ("missing","late","duration","double","tick","time","mode","population","negative"):
            with self.subTest(fault=fault):
                data = copy.deepcopy(self.data)
                rows = data["report"]["worker_heap"][2]
                if fault == "missing":
                    rows.pop(16)
                elif fault == "late":
                    rows[16]["tick"] += 1
                elif fault == "duration":
                    rows[16]["trim_ns"] = 1000001
                elif fault == "double":
                    rows.insert(16,rows[16])
                elif fault == "tick":
                    rows[4]["tick"] -= 1
                elif fault == "time":
                    data["workers"][2][134]["begin_us"] += 250000
                elif fault == "mode":
                    data["report"]["heap_mode"] = "observe"
                elif fault == "population":
                    data["workers"][2][479]["members"] = 0
                else:
                    rows[3]["mapped"] = -1
                with self.assertRaises(ValueError):
                    CHECK["worker_heap"](data)

    def test_worker_median_and_limit(self):
        self.rows[5][0]["rss"] *= 2
        for second in (19,21):
            self.rows[second][1]["rss"] += 1024
            self.rows[second][2]["rss"] = 94*1024
        stats = CHECK["worker_memory"](self.data)
        self.assertEqual(stats["read_p95_us"],80)
        self.assertEqual(stats["workers"][0]["rss"],[102400,204800,107520])
        self.assertEqual([w["within_five_percent"] for w in stats["workers"]],[True,False,False,True])

    def test_compare_memory_controls(self):
        report = self.data["report"]
        report.update(manifest="c"*64, resident_mode="async", recovery_window_end_s=3,
                      phases=[dict(phase="packed", workers=[dict(p99_us=i) for i in range(4)],
                                   worst_client_p95_state_bps=120000)])
        baseline = copy.deepcopy(self.data)
        del baseline["report"]["worker_memory"]
        compare = CHECK["compare_memory"]
        self.assertEqual(compare(self.data,baseline)["control"]["worst_step_p99_us"], {"packed":3})
        with self.assertRaises(ValueError):
            compare(self.data,self.data)
        for key in ("manifest","resident_mode","websocket_nodelay","cpu_sets","certified_translations"):
            changed = copy.deepcopy(baseline)
            changed["report"][key] = "changed"
            with self.assertRaisesRegex(ValueError,key):
                compare(self.data,changed)

    def test_invalid_memory_evidence(self):
        for fault in ("count","same_pid","pid","membership","delay","unit","order","pss"):
            with self.subTest(fault=fault):
                data = copy.deepcopy(self.data)
                rows = data["report"]["worker_memory"]
                sample = rows[4][1]
                if fault == "count":
                    rows.pop()
                elif fault == "same_pid":
                    rows[0][1]["pid"] = rows[0][0]["pid"]
                elif fault == "pid":
                    sample["pid"] += 1
                elif fault == "membership":
                    data["workers"][1][8]["members"] = 15
                elif fault == "delay":
                    sample["end_us"] = 5000000
                elif fault == "unit":
                    sample["rss"] += 1
                elif fault == "order":
                    sample["begin_us"] -= 50
                else:
                    sample["pss"] = 1024*101
                with self.assertRaises(ValueError):
                    CHECK["worker_memory"](data)


class Endurance(unittest.TestCase):
    def test_missing_transfer_windows(self):
        clients = self.data[1]
        for t in (0,1,51,57,90):
            clients[1]["state"][t] = 0
        clients[2]["state"][51] = 0
        with self.assertRaisesRegex(ValueError,"2 clients over 2 seconds") as failure:
            CHECK["endurance"](self.data)
        self.assertIn("3 client-seconds",str(failure.exception))
        self.assertIn("51 (cycle 2+6, clients 2, starts [30, 30, 30, 30])",str(failure.exception))
        self.assertIn("57 (cycle 2+12, clients 1",str(failure.exception))


    def setUp(self):
        def population(i, s):
            return (0 if i else 64) if 6 <= s%45 < 12 else 16

        header = dict(format="osage.district-endurance/1", release=True, epoch_us=0,
                      cycles=2, manifest="a"*64, glibc_tunables=None)
        players = [dict(actors=list(range(1001+i*5,1001+i*5+(5 if i%4 else 1))),
                        state=[20]*91,reliable=[10]*91,steps=[60]*91) for i in range(64)]
        workers = [[dict(tick=t,begin_us=t*1000000//30,ns=1000,lag=0,members=population(i,t//30))
                    for t in range(1,2701)] for i in range(4)]
        rows = [[dict(pid=i+1,rss=102400,pss=2048,anonymous=1024,begin_us=s*1000000+500000+i,
                      end_us=s*1000000+500001+i) for i in range(4)] for s in range(90)]
        heaps = []
        for i in range(4):
            events = []
            for s in range(90):
                n = population(i,s)
                events.append(dict(tick=s*30+15,allocated=(10 if n == 64 else 2)*1048576,
                                   free=5000000,mapped=0,views=n,stale=0,subscriptions=0))
                if not i and s%45 == 13:
                    events.append(dict(tick=s*30+15,trim_ns=10,released=1))
            heaps.append(events)
        self.data = [header,players,rows,heaps,workers]

    def test_scheduler_intervals(self):
        header,players,rows,_,_ = self.data
        for t,row in enumerate(rows):
            for item in row:
                item["scheduler"] = dict(cost_us=1,tasks={str(item["pid"]):[200*t,100*t]})
        with self.assertRaisesRegex(ValueError,"undeclared"):
            CHECK["endurance"](self.data)
        header["scheduler"] = "schedstat/1"
        rows[1][0]["scheduler"]["tasks"]["12"] = [90000,10000]
        result = CHECK["endurance"](self.data)
        windows = result["scheduler"]["intervals"]
        self.assertEqual(len(windows),89)
        self.assertEqual(windows[0][0],dict(run_ns=200,wait_ns=100,joined=1,left=0))
        self.assertEqual(windows[1][0],dict(run_ns=200,wait_ns=100,joined=0,left=1))
        players[1]["state"][6] = 0
        with self.assertRaisesRegex(ValueError,"missing client state.*scheduler intervals"):
            CHECK["endurance"](self.data)
        rows[2][0]["scheduler"]["tasks"]["1"][1] = 0
        with self.assertRaisesRegex(ValueError,"counter reversal"):
            CHECK["endurance"](self.data)
        del rows[1][0]["scheduler"]
        with self.assertRaisesRegex(ValueError,"scheduler sample"):
            CHECK["endurance"](self.data)

    def test_heap_alignment(self):
        for second in (9,54):
            row = self.data[2][second][3]
            for key in ("begin_us","end_us"):
                row[key] += 99997
        CHECK["endurance"](self.data)
        for second in (9,54):
            row = self.data[2][second][3]
            row["begin_us"] += 1
        with self.assertRaisesRegex(ValueError,"heap sampling time for 2 pairs") as error:
            CHECK["endurance"](self.data)
        self.assertIn("54 (cycle 2+9, worker 3, -100001 us)",str(error.exception))

    def test_intermediate_rss_is_separate_from_final_gate(self):
        for row in self.data[2][42:45]:
            for i,delta in enumerate((5,-5,6,-6)):
                row[i]["rss"] += delta*1024
        for row in self.data[2][87:90]:
            row[0]["rss"] += 8*1024
        report = CHECK["endurance"](self.data)
        self.assertEqual(report["budget_misses"],["worker 0 final RSS"])
        stats = report["intermediate_rss"]
        self.assertEqual(stats["cycles_checked"],1)
        self.assertEqual(stats["cycles_over_limit"],1)
        self.assertEqual(stats["endpoints_over_limit"],2)
        self.assertEqual([w["missed_cycles"] for w in stats["workers"]],[[],[],[1],[1]])
        self.assertEqual(stats["workers"][3]["worst_drift"],-0.06)
        del self.data[2][44]
        with self.assertRaisesRegex(ValueError,"endurance dimensions"):
            CHECK["endurance"](self.data)

    def test_full_length_rss_summary(self):
        warm = [100]*4
        history = []
        for cycle in range(1,161):
            delta = [0,0,0,0]
            if cycle in (3,80,159,160):
                delta[2] = -9 if cycle in (80,159) else 6
            history.append(dict(end=[100+d for d in delta],
                                within_five_percent=[abs(d)<=5 for d in delta]))
        stats = CHECK["rss_excursions"](warm,history)
        self.assertEqual(stats["cycles_checked"],159)
        self.assertEqual(stats["cycles_over_limit"],3)
        self.assertEqual(stats["workers"][2]["missed_cycles"],[3,80,159])
        self.assertEqual(stats["workers"][2]["worst_cycle"],80)
        self.assertEqual(stats["workers"][2]["worst_delta_bytes"],-9)

    def test_reference_survives_rearming(self):
        check = CHECK["endurance"]
        self.assertEqual(check(self.data)["budget_misses"],[])
        for row in self.data[2][42:]:
            row[1]["rss"] += 6144
        self.assertEqual(check(self.data)["budget_misses"],["worker 1 final RSS"])
        self.data[3][0].pop(60)
        with self.assertRaisesRegex(ValueError,"adaptive schedule"):
            check(self.data)

    def test_continuity(self):
        self.data[2][45][1]["pid"] += 10
        with self.assertRaisesRegex(ValueError,"memory sample"):
            CHECK["endurance"](self.data)

    def test_release_beyond_clock(self):
        self.data[4][1][-1]["lag"] = 1
        with self.assertRaisesRegex(ValueError,"worker update order"):
            CHECK["endurance"](self.data)

    def test_mapping_control(self):
        control = CHECK["endurance"](self.data)
        control["glibc_tunables"] = "glibc.malloc.tcache_count=1"
        trial = copy.deepcopy(control)
        trial["glibc_tunables"] += ":glibc.malloc.mmap_threshold=131072"
        def compare(a,b):
            return CHECK["endurance_comparison"](a,b,empty=False)
        self.assertFalse(compare(control,trial)["lower_on_returning_workers"])
        trial["cycles"][-1]["end"] = [103424,101376,101376,101376]
        self.assertTrue(compare(control,trial)["lower_on_returning_workers"])
        trial["manifest"] = "b"*64
        with self.assertRaisesRegex(ValueError,"endurance control"):
            compare(control,trial)

    def test_empty_floor_rearms_and_keeps_the_control_distinct(self):
        self.data[0]["glibc_tunables"] = "glibc.malloc.tcache_count=1"
        for heap in self.data[3][1:]:
            for row in heap:
                row["allocated"] = (6 if row["views"] else 3)*1048576
                row["free"] = 3*1048576
        control = CHECK["endurance"](self.data)
        self.data[0]["heap_mode"] = "adaptive-empty"
        with self.assertRaisesRegex(ValueError,"adaptive schedule"):
            CHECK["endurance"](self.data)
        for heap in self.data[3][1:]:
            for second in (52,7):
                heap.insert(second+1,dict(tick=30*second+15,trim_ns=64,released=1))
        trial = CHECK["endurance"](self.data)
        self.assertEqual(trial["trims"][1:],[[225,1575]]*3)
        self.assertEqual(len(trial["calls"]),8)
        compare = CHECK["endurance_comparison"]
        trial["warm"][1] -= 1024
        result = compare(control,trial,empty=True)
        self.assertFalse(result["lower_on_returning_workers"])
        self.assertEqual(result["growth_delta"],[0,1024,0,0])
        with self.assertRaisesRegex(ValueError,"endurance control"):
            compare(control,trial,empty=False)
        self.data[0]["heap_mode"] = "adaptive"
        with self.assertRaisesRegex(ValueError,"adaptive schedule"):
            CHECK["endurance"](self.data)

    def test_second_cycle_limits(self):
        self.data[1][10]["state"][55] = 17000
        self.data[4][3][1600]["ns"] = 40000000
        self.data[4][3][1601]["ns"] = 40000000
        self.assertEqual(CHECK["endurance"](self.data)["budget_misses"],["second 53 step","second 53 state"])


if __name__ == "__main__":
    unittest.main()
