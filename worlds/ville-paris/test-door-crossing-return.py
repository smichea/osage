#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Clock and overlap controls for the two door crossings."""
from copy import deepcopy
from pathlib import Path
import runpy
import unittest
from tempfile import TemporaryDirectory
from unittest.mock import patch

replay = runpy.run_path(str(Path(__file__).with_name("check-door-crossing-return.py")))
activity = replay["activity"]


class CrossingActivity(unittest.TestCase):
    def setUp(self):
        self.timing = dict(main="1:2", offset_us=0, spread_us=0)
        self.trace = dict(timeline=dict(events=[
            dict(name="RunTask", ph="X", pid=1, tid=tid, ts=a*1000, dur=(b-a)*1000)
            for tid, a, b in [(2, 1, 7), (2, 3, 5), (2, 8, 11), (3, 0, 20)]
        ]), datagramReads=[
            dict(index=i, lane="wt-datagram", connection=1, requestedUnixMs=a, readUnixMs=b, preparedUs=stamp)
            for i, (a, b, stamp) in enumerate([(0, 4, 1000), (6, 9, 3000)])
        ])
        self.link = dict(connection=1, index=2)

    def test_distance_service_keeps_udp_changes_inside_a_flat_counter(self):
        sampler = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        base = dict.fromkeys(sampler["COUNTERS"]+sampler["GAUGES"],0)
        send = dict(base,packetized=3,udp_tx=5,before_us=800,send_us=1000)
        timer = [dict(base,before_us=t,after_us=t+100,packetized=count,udp_tx=udp)
                 for t,count,udp in [(5000,3,6),(7000,5,8),(12000,5,8),(13000,8,11)]]
        path = sampler["PathClock"]([send],timer)
        def measure(built):
            return replay["distance_service"](path,send,dict(construction_ranks=[4,6]),built)
        early, late = measure([1000,13100])
        self.assertEqual(early["wait_ms"],[4,6.1])
        self.assertEqual(early["older_frames_since_counter"],0)
        self.assertEqual(early["changes"]["udp_tx"],[1,3])
        self.assertEqual(early["jumps"][0]["while_flat"]["udp_tx"],1)
        self.assertEqual(early["jumps"][0]["udp_tx"],2)
        self.assertEqual(late["wait_ms"],[11,12.1])
        self.assertEqual(late["silent_ms"],8.9)
        self.assertEqual(late["rank_in_final_jump"],1)
        self.assertEqual([j["contains_target"] for j in late["jumps"]],[False,True])
        self.assertEqual(late["changes"]["udp_tx"],[3,6])
        self.assertEqual([x["rank"] for x in measure([11500,13100])],[6])
        with self.assertRaisesRegex(ValueError,"outside FIFO"):
            measure([8000,10000])

    def test_optional_distance_fit_retains_the_original_failure(self):
        def fit(*args, failure, **kwargs):
            failure["offer"] = 4
        failure = {}
        rows = [dict(available=5)]
        self.assertIsNone(replay["queue_prefix"](rows,fit,unresolved=failure))
        self.assertEqual(failure,dict(reason="unresolved FIFO prefix",offer=4))
        with self.assertRaisesRegex(ValueError,"unresolved FIFO prefix"):
            replay["queue_prefix"](rows,fit)

    def test_distance_delivery_links_covering_input_and_exact_fragment(self):
        reads = self.trace["datagramReads"]
        reads[0].update(bytes=60,tick="7",transforms=["8"])
        reads[1].update(bytes=70,tick="8",transforms=["7"])
        packet = dict(session="2",read=reads[1].copy(),tick="8",preparedUs=3000,receivedUnixMs=10)
        self.trace["acks"] = [dict(packet=packet,maxDatagramReads=1,atUnixMs=11,accepted=True,seq="12")]
        key = 2,8,"state",0
        events = {(key,"offer"):(3100,3200,3000),(key,"pop"):(3250,3300,3000)}
        row = dict(offered=1,accepted_before=0,tick=8,send_us=3500,prepared_us=3000)
        authority = {("7",11):(1,8,"Open",[0]),("7",12):(2,8,"Open",[1])}
        bounds = dict(candidate_offers=[1],candidate_parts=[2],prior_discards_upper=0,
                      constructed_unix_us=[3500,9000])
        sampler = dict(packetization=lambda *_:bounds,sampled_construction=lambda t,_:t)
        def measure():
            return replay["distance_delivery"](dict(regional_seq=11,ack_seq=12), self.trace,self.timing,
                authority,"7","2",[0,0],1000,events,([row],{(8,3000,70):[row]}),
                {1:{(7,1),(7,13)}},reads,[(4000,4100,0),(4900,5000,1)],sampler)
        result = measure()
        self.assertEqual(result["part"],2)
        self.assertEqual(result["application_to_covered_ms"],1)
        self.assertEqual(result["region_to_construction_ms"],[3,4])
        self.assertEqual(result["construction_to_read_ms"],[4,5])
        self.assertEqual(result["reader"]["request_to_read_ms"],3)
        with patch.dict(bounds,candidate_offers=[1,2]),self.assertRaisesRegex(ValueError,"ambiguous distance"):
            measure()
        with patch.dict(packet,session="3"),self.assertRaisesRegex(ValueError,"wrong distance"):
            measure()

    def test_distance_reader_partitions_across_construction_and_request(self):
        reads = self.trace["datagramReads"]
        reads[0].update(bytes=60,tick="7")
        reads[1].update(bytes=70,tick="8")
        packet = dict(read=reads[1].copy(),tick="8",preparedUs=3000,receivedUnixMs=10)
        callback = dict(packet=packet,maxDatagramReads=1,atUnixMs=12)
        def measure(bounds):
            return replay["distance_read"](self.trace,self.timing,reads,callback,bounds,[0,0])
        early = measure([3000,5000])
        self.assertEqual(early["construction_to_previous_ms"],[-1,1])
        self.assertEqual(early["during_previous_ms"],[0,1])
        self.assertEqual(early["before_request"]["between_reads_ms"],[1,2])
        self.assertEqual(early["before_request"]["prior_newer_packets"],[0,0])
        self.assertEqual(early["remaining_wait_ms"],[3,3])
        self.assertEqual(early["read_to_dispatch_ms"],1)
        self.assertEqual(early["dispatch_to_callback_ms"],2)
        late = measure([5000,10000])
        self.assertEqual(late["before_request"]["elapsed_ms"],[0,1])
        self.assertEqual(late["remaining_wait_ms"],[0,3])
        with self.assertRaisesRegex(ValueError,"after receipt"):
            measure([10000,11000])
        with patch.dict(packet,tick="9"),self.assertRaisesRegex(ValueError,"inconsistent distance"):
            measure([3000,4000])
        with patch.dict(callback,maxDatagramReads=8),self.assertRaisesRegex(ValueError,"serial distance"):
            measure([3000,4000])

    def test_pose_read_order_separates_counter_steps_and_intervening_requests(self):
        sampler = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        rows = [dict.fromkeys(sampler["COUNTERS"]+sampler["GAUGES"],0) |
                dict(packetized=count, udp_tx=udp, before_us=i, after_us=i)
                for i,(count,udp) in enumerate([(2,3),(4,5),(5,5)])]
        path = sampler["PathClock"]([],rows)
        late = dict(receipt="later",read_index=2,sender=dict(construction_ranks=[3,4]))
        confirm = dict(receipt="confirmed", read_index=0,sender=dict(construction_ranks=[5]))
        publication = dict(received=confirm, publications=[dict(receipt="unseen"),late,confirm])
        reads = self.trace["datagramReads"]
        reads.append(dict(reads[1], index=2, requestedUnixMs=10,readUnixMs=12))

        def measure(depth=1):
            replay["pose_read_order"](publication,path,self.trace,self.timing,depth)
            return late["after_confirmation"]

        self.assertEqual(measure(),dict(request_ms=6,wait_ms=2,intervening_reads=1,
                                        no_request_ms=3,busy_without_request_ms=[3,3]))
        self.assertEqual(late["sender"]["counter_window"],dict(packetized=[2,4],udp_tx=[3,5]))
        self.assertEqual(confirm["sender"]["counter_window"]["udp_tx"],[5,5])
        reads[1]["requestedUnixMs"] = 1
        reads[2]["requestedUnixMs"] = 2
        with self.assertRaisesRegex(ValueError,"inconsistent later pose"):
            measure()
        overlap = measure(8)
        self.assertEqual((overlap["request_ms"],overlap["wait_ms"],overlap["no_request_ms"]),(-2,8,0))
        late["sender"]["construction_ranks"] = [3,6]
        with self.assertRaisesRegex(ValueError,"unbracketed pose"):
            measure(8)

    def test_command_publication_tracks_first_offer_and_later_cumulative_pose(self):
        command = dict(seq=11,application_from_restore_ms=1)
        confirmation = dict(seq=11,tick=5,ack=dict(seq=14,tick=6),
                            delivery=dict(packet_tick=7,read_index=0,read_host_ms=[10,11]))
        events,offers,accepted,roster = {},[],{},{}
        for j,tick in enumerate((5,6,7),1):
            t = tick*1000
            key = 2,tick,"state",0
            events[key,"offer"] = t+1,t+2,t
            events[key,"pop"] = t+3,t+4,t
            row = dict(offered=j,tick=tick,prepared_us=t,send_us=t+100)
            offers.append(row)
            accepted[tick,t,64] = [row]
            roster[j] = {(7,1):"a",(7,13):"b"}
        reads = [dict(tick="7",preparedUs="7000",bytes=64,transforms=["7"],index=0,readUnixMs=10),
                 dict(tick="6",preparedUs="6000",bytes=64,transforms=["7"],index=1,readUnixMs=12),
                 dict(tick="5",preparedUs="5000",bytes=42,transforms=["3"],index=2,readUnixMs=13)]
        accepted[5,5000,42] = [dict(offered=4)]
        roster[4] = {(3,1):"z"}
        def measure():
            return replay["command_publication"](command,confirmation,events,(offers,accepted),roster,
                                                  reads,"2","7",3000)
        result = measure()
        self.assertEqual(result["first_tick_offset"],0)
        self.assertEqual([r["receipt"] for r in result["publications"]],["unseen","later","confirmed"])
        self.assertEqual(result["first"]["sibling_reads"],[2])
        self.assertEqual(result["publications"][1]["from_confirmation_read_ms"],2)
        reads.append(reads[1])
        with self.assertRaisesRegex(ValueError,"duplicate command pose"):
            measure()
        reads.pop()
        self.assertEqual(result["received_tick_offset"],2)
        self.assertEqual(result["application_to_prepare_ms"],1)
        self.assertEqual(result["first_to_received_prepare_ms"],2)
        self.assertAlmostEqual(result["offer_to_read_ms"][0],2.9)
        with patch.dict(confirmation["ack"],seq=10), self.assertRaisesRegex(ValueError,"inconsistent command"):
            measure()
        with patch.dict(reads[0],transforms=["8"]), self.assertRaisesRegex(ValueError,"unmatched command"):
            measure()
        with patch.dict(roster,{3:{(7,1):"a"}}), self.assertRaisesRegex(ValueError,"unmatched command"):
            measure()
        accepted[7,7000,64].append(offers[-1])
        with self.assertRaisesRegex(ValueError,"unmatched command"):
            measure()

    def test_first_command_classifies_overlapping_ranges_and_pending_writes(self):
        cb = dict(atUnixMs=100,doneUnixMs=104)
        writes,receipts,items = {},{},[]
        for n,(at,done,last) in enumerate([(50,70,20),(70,111,21),(75,None,20),(80,100,21),
                                           (100,103,21),(104,107,21),(110,119,21),(131,140,21)]):
            writes[n] = dict(realm="a",connection=1,id=n,atUnixMs=at)
            receipts["a",1,n] = {} if done is None else dict(settledUnixMs=done)
            items.append(dict(cycle=n,id=n,last=last,at_us=[at*1000-1000,at*1000+1000]))
        def group(last):
            return replay["restart_candidates"](items,last,140000,cb,writes,receipts)
        result = group(21)
        self.assertEqual(result["covering"],dict(settled=1,outstanding=2,boundary=3,after=2))
        self.assertEqual(result["matching"]["cycles"],[1,3,4,5,6,7])
        self.assertEqual(result["matching"]["from_done_ms"],[-34,27])
        self.assertEqual(result["matching"]["to_gateway_us"],[8000,71000])
        self.assertEqual(result["nominal_30ms"]["cycles"],[1,3,4,5,6])
        self.assertEqual(result["nominal_30ms"]["to_gateway_us"],[30000,71000])
        self.assertEqual(group(20)["matching"]["phases"],dict(outstanding=1,settled=1))
        with patch.dict(writes[1],id=22), self.assertRaisesRegex(ValueError,"ambiguous restart"):
            group(21)
        with self.assertRaisesRegex(ValueError,"no covering"):
            group(19)

    def test_old_pose_can_acknowledge_inputs_in_a_later_fragment(self):
        link = dict(index=1,readUnixMs=9,connection=1)
        self.trace["datagramReads"][1].update(tick="4",transforms=["7"])
        packet = dict(session="2",preparedUs=3000,tick="4",read=link,receivedUnixMs=10)
        self.trace["acks"] = [dict(accepted=True,seq="34",previousApplied="20",packet=packet,atUnixMs=11)]
        ack = dict(seq=34,applied_from_restore_ms=-1900,local_revision=2,panel="Open")
        result = dict(first_resumed_ack=dict(ack=ack),actor="7",session="2")
        measure = replay["restored_pose"]
        pose = measure(dict(index=0),self.trace,result)
        self.assertEqual(pose["reads_after_first"],1)
        self.assertEqual(pose["newly_confirmed"],14)
        self.assertEqual(pose["executed_from_restore_ms"],-1900)
        self.assertEqual(measure(dict(index=1),self.trace,result)["reads_after_first"],0)
        with patch.dict(packet,session="9"), self.assertRaisesRegex(ValueError,"unmatched restored"):
            measure(dict(index=1),self.trace,result)

    def test_restored_read_separates_output_from_transport_ack(self):
        gap = dict(last_us=[-90,-70],next_us=[5000,6000],count_at_removal=[15,15],
                   last_step_datagrams=2,next_increase_us=dict(ack_rx=[4000,4500]))
        offers = {(7,8000,50):[dict(offered=1,send_us=9000,udp_tx=13),
                               dict(offered=2,send_us=9200,udp_tx=12)]}
        charges = {1:({9:4},0),2:({8:4},0)}
        row = dict(index=2,tick="7",preparedUs="8000",bytes=50,readUnixMs=13,transforms=["9"])
        def measure(*reads):
            return replay["restored_reads"](reads,offers,charges,[-.5,.5],10000,[-100,10],gap)
        result = measure(row)
        self.assertTrue(result["witnessed_before_ack"])
        self.assertEqual(result["reads"][0]["offers"],[1])
        self.assertEqual(result["reads"][0]["age_us"],[4500,5500])
        late = measure(dict(row,readUnixMs=14))
        self.assertFalse(late["witnessed_before_ack"])
        self.assertTrue(late["reads"][0]["final_step"])
        self.assertEqual(late["reads"][0]["relative_to_ack"],"unresolved")
        self.assertFalse(measure(dict(row,readUnixMs=14.5))["reads"][0]["final_step"])
        with self.assertRaisesRegex(ValueError,"unresolved first"):
            measure(dict(row,readUnixMs=10))
        with self.assertRaisesRegex(ValueError,"unmatched restored"):
            measure(row,row)
        charges[2] = charges[1]
        self.assertFalse(measure(row)["reads"][0]["final_step"])
        with self.assertRaisesRegex(ValueError,"unmatched restored"):
            measure(dict(row,bytes=49))

    def test_reliable_opening_and_pose_can_be_presented_on_different_draws(self):
        stream = runpy.run_path(str(Path(__file__).with_name("summarize-door-admission.py")))["opening_stream"]
        read = dict(connection=1,lane="wt-stream",requestedUnixMs=-10,readUnixMs=8)
        change = dict(atUnixMs=9,entity="5",owner="city",epoch="1",revision="3",open=True,
                      message="componentChanged",streamRead=read)
        client = dict(states=dict(walker=[change]),entity="5",actor="7",owner="city",
                      clicks=[{},{},dict(walkerObservedAtUnixMs=9)])
        link = dict(index=2,lane="wt-datagram",connection=1,requestedUnixMs=10,readUnixMs=14)
        packet = dict(session="2",preparedUs="11000",tick="44",read=link,receivedUnixMs=15)
        self.trace["datagramReads"].append(dict(link,preparedUs="11000",tick="44",transforms=["7"]))
        self.trace.update(states=[{},{},{},dict(atUnixMs=10,ownerEpoch="1")],walkFrames=[[0,11],[0,20]],
                          acks=[dict(accepted=True,seq="30",packet=packet,atUnixMs=16,doneUnixMs=18)])
        self.timing.update(spread_us=500,presented=[dict(index=0,display_us=21000),dict(index=1,display_us=27000)])
        latest = dict(local_revision=3,panel="Open",seq=31)
        report = dict(session="2",revisions=[dict(revision=3,open=True,committed_ms=-5)],
                      first_open_ack=dict(ack=dict(panel="Open",seq=30,applied_from_restore_ms=7),
                                          first_draw=dict(index=1,latest_ack=latest)),
                      opening_transition=dict(first_open_draw=0))
        def measure():
            return replay["opening_delivery"](client,self.trace,self.timing,report,0,[-1,1],stream)
        r = measure()
        self.assertEqual(r["stream_from_restore_ms"],[7,9])
        self.assertEqual(r["new_datagrams_before_stream"],1)
        self.assertEqual(r["first_datagram_from_restore_ms"],[3,5])
        self.assertEqual(r["first_datagram_to_stream_ms"],4)
        with patch.dict(self.trace["datagramReads"][0],readUnixMs=.5), self.assertRaisesRegex(ValueError,"ambiguous"):
            measure()
        self.assertEqual(r["replica_to_first_frame_ms"],[10.5,11.5])
        self.assertTrue(r["superseded"])
        self.assertEqual(r["first_to_matched_ms"],6)
        self.assertEqual(r["prepare_from_replica_ms"],[0,2])
        with patch.dict(read,connection=2), self.assertRaisesRegex(ValueError,"stream read"):
            measure()
        with patch.dict(latest,panel="Closed"), self.assertRaisesRegex(ValueError,"unmatched opening"):
            measure()
        with patch.dict(packet,tick="43"), self.assertRaisesRegex(ValueError,"unmatched opening"):
            measure()
        with patch.dict(change,atUnixMs=11), self.assertRaisesRegex(ValueError,"notification"):
            measure()

    def test_partition_and_nested_work(self):
        result = activity(self.trace, self.timing, 2, 10, [0, 0], self.link)
        self.assertEqual(result["elapsed_ms"], [8, 8])
        self.assertEqual(result["prior_reads"], [2, 2])
        self.assertEqual(result["prior_newer_packets"], [1, 1])
        self.assertEqual(result["prior_read_outstanding_ms"], [5, 5])
        self.assertEqual(result["between_reads_ms"], [3, 3])
        self.assertEqual(result["page_task_ms"], [7, 7])
        self.assertEqual(result["page_between_reads_ms"], [3, 3])
        self.assertEqual(result["page_during_reads_ms"], [4, 4])

    def test_uncertainty_can_straddle_a_read(self):
        result = activity(self.trace, self.timing, 4, 10, [-1, 1], self.link)
        self.assertEqual(result["prior_reads"], [1, 2])
        self.assertEqual(result["prior_read_outstanding_ms"], [3, 4])
        self.assertEqual(result["between_reads_ms"], [2, 3])

    def test_read_already_waiting(self):
        result = activity(self.trace, self.timing, 12, 10, [0, 0], self.link)
        self.assertEqual(result["elapsed_ms"], [0, 0])
        self.assertEqual(result["page_task_ms"], [0, 0])

    def test_websocket_has_no_read_partition(self):
        self.timing["spread_us"] = 1000
        result = activity(self.trace, self.timing, 2, 10, [0, 0])
        self.assertEqual(result["page_task_ms"], [5, 8])
        self.assertNotIn("prior_reads", result)

    def test_overlapping_reads_are_counted_once(self):
        reads = self.trace["datagramReads"]
        reads[1].update(requestedUnixMs=3, readUnixMs=12)
        link = dict(self.link, readUnixMs=13)
        result = activity(self.trace, self.timing, 2, 10, [0, 0], link, depth=8)
        self.assertEqual(result["unfinished_at_request"], 1)
        self.assertEqual(result["prior_reads"], [1, 1])
        self.assertEqual(result["prior_newer_packets"], [0, 0])
        self.assertEqual(result["prior_read_outstanding_ms"], [8, 8])
        self.assertEqual(result["between_reads_ms"], [0, 0])
        self.assertEqual(result["page_during_reads_ms"], [7, 7])
        with self.assertRaises(ValueError):
            activity(self.trace, self.timing, 2, 10, [0, 0], link)

    def test_ninth_read_needs_capacity(self):
        first = self.trace["datagramReads"][0]
        self.trace["datagramReads"] = [
            dict(first, index=i, requestedUnixMs=i, readUnixMs=10+i) for i in range(8)]
        link = dict(self.link, index=8, readUnixMs=18)
        with self.assertRaises(ValueError):
            activity(self.trace, self.timing, 2, 9, [0, 0], link, depth=8)
        result = activity(self.trace, self.timing, 2, 10, [0, 0], link, depth=8)
        self.assertEqual(result["unfinished_at_request"], 7)
        self.assertEqual(result["prior_reads"], [1, 1])
        self.assertEqual(result["prior_read_outstanding_ms"], [8, 8])

    def test_disordered_completion_cannot_be_used_as_fifo(self):
        self.trace["datagramReads"][1].update(requestedUnixMs=2, readUnixMs=3)
        with self.assertRaises(ValueError):
            activity(self.trace, self.timing, 2, 10, [0, 0], self.link, depth=8)

    def test_invalid_prior_read(self):
        for change in (dict(index=5), dict(requestedUnixMs=3), dict(connection=9), dict(readUnixMs=11)):
            with self.subTest(change=change), self.assertRaises(ValueError):
                reads = self.trace["datagramReads"]
                trace = dict(self.trace, datagramReads=[reads[0], dict(reads[1], **change)])
                activity(trace, self.timing, 2, 10, [0, 0], self.link)


class ReopeningHistory(unittest.TestCase):
    def setUp(self):
        self.panel = dict(open=False, revision="2", ownerEpoch="1")
        self.step = dict(self.panel, seq="48", atUnixMs=1, doneUnixMs=2, after=[-1],
                         drawOrder=dict(ordinal=1, applied="0"))
        self.batch = dict(self.panel, seq="48", ackSeq="47", atUnixMs=5, before=[-1], after=[-1])
        self.ack = dict(seq="47", atUnixMs=4, doneUnixMs=6, headSeq="48", feet=[-1], after=[-1],
                        replayCount=1, drawOrder=dict(ordinal=2, applied="47"))
        self.release = dict(seq="48", atUnixMs=10, doneUnixMs=11, headSeq="48", feet=[1], after=[1],
                            replayCount=0, drawOrder=dict(ordinal=4, applied="48"))
        self.resume = dict(seq="49", atUnixMs=13, doneUnixMs=14, after=[2],
                           drawOrder=dict(ordinal=5, applied="48"))

    def history(self):
        trace = dict(steps=[self.step, self.resume], replays=[self.batch],
                     walkDisplays=[dict(ordinal=2, foot=[-1]), dict(ordinal=5, foot=[.5])],
                     walkFrames=[[0, 7], [0, 15]])
        return replay["reopening"](trace, [self.ack, self.release], dict(atUnixMs=3, actor="1"), 1,
                                   lambda foot: foot[0], lambda r: r["drawOrder"],
                                   {("1", 47): (0, 1, "Closed", [-1]), ("1", 48): (1, 2, "Open", [1])})

    def test_release_and_smoothed_draw(self):
        result = self.history()
        self.assertEqual(result["first_ack_tail"], [dict(seq=48, sampled_open=False, regional_panel="Open",
                                                         tick=2, sampled_m=-1, regional_m=1)])
        self.assertEqual(result["release_from_open_ms"], 7)
        self.assertEqual(result["next_step_from_open_ms"], 10)
        self.assertEqual([x["closed_replays"] for x in result["history"]], [1, 0])
        self.assertEqual([x["predicted_m"] for x in result["draws"]], [-1, 2])
        self.assertEqual([x["drawn_m"] for x in result["draws"]], [-1, .5])

    def test_confirmation_work_partitions_serial_read_gap(self):
        link = dict(index=0,connection=1,lane="wt-datagram",requestedUnixMs=1,readUnixMs=3)
        following = dict(link,index=1,requestedUnixMs=8,readUnixMs=9)
        ack = dict(self.ack,packet=dict(read=link),maxDatagramReads=1)
        trace = dict(datagramReads=[link,following],steps=[self.step],replays=[self.batch])
        work = replay["confirmation_work"]
        self.assertEqual(work(trace,ack),dict(steps=1,closed=1,stationary=1,
            read_to_callback_ms=1,callback_ms=2,callback_to_request_ms=2,read_to_request_ms=5,
            before_first_ms=1,first_to_last_ms=0,last_to_done_ms=1))
        empty = dict(ack,replayCount=0,headSeq=ack["seq"])
        self.assertNotIn("before_first_ms",work(dict(trace,replays=[]),empty))
        for change in (dict(index=2),dict(connection=2),dict(requestedUnixMs=5)):
            with self.subTest(change=change),patch.dict(following,change),self.assertRaises(ValueError):
                work(trace,ack)
        with self.assertRaisesRegex(ValueError,"missing serial"):
            work(trace,dict(ack,maxDatagramReads=8))
        trace["steps"].append(dict(self.step,seq="49"))
        trace["replays"].append(dict(self.batch,seq="49",atUnixMs=4))
        with self.assertRaisesRegex(ValueError,"unordered replay"):
            work(trace,dict(ack,headSeq="49",replayCount=2))

    def test_inconsistent_replay(self):
        for change in (dict(seq="49"), dict(before=[0]), dict(after=[0]), dict(open=True),
                       dict(revision="3"), dict(ownerEpoch="2"), dict(atUnixMs=8)):
            with self.subTest(change=change), self.assertRaises(ValueError):
                replay["replay_tail"](self.ack, [dict(self.batch, **change)], {48:self.step})

    def test_early_resume(self):
        self.resume["atUnixMs"] = 9
        with self.assertRaises(ValueError):
            self.history()

    def test_partial_window_is_not_a_full_drain(self):
        self.step["drawOrder"]["applied"] = "1"
        self.assertIsNone(self.history())


class MovementEvidence(unittest.TestCase):
    def setUp(self):
        self.rows = [dict(seq="20", revision="2", open=False, feet=[-.32], atUnixMs=1, doneUnixMs=2)]
        for seq, position in [(21,-.32), (22,-.27), (24,.01), (26,.10)]:
            self.rows.append(dict(seq=str(seq), headSeq="28", revision="3", open=True, feet=[position],
                                  atUnixMs=seq+80, doneUnixMs=seq+82, packet=dict(preparedUs="5000")))

    def evidence(self):
        return replay["movement_evidence"](self.rows, dict(atUnixMs=10), lambda v:v[0],
                                           23, 105, [108, 110], [-2, 2], 106)

    def test_receipt_requires_forward_progress_and_callback_completion(self):
        first, last = self.evidence()["moving_acks"]
        self.assertEqual((first["seq"], last["seq"]), (22, 24))
        self.assertAlmostEqual(first["advance_m"], .05)
        self.assertTrue(first["before_release"])
        self.assertFalse(last["before_release"])
        self.assertEqual(first["draw_minus_ready_ms"], 1)
        self.assertEqual(last["draw_minus_ready_ms"], -1)
        self.assertEqual(first["presentation_minus_ready_ms"], [4, 6])
        self.assertIsNone(first["admitted_steps"])
        self.assertFalse(first["within_budget"])

    def test_admission_is_relative_to_the_accepted_input(self):
        self.rows[2]["admittedThrough"] = "25"
        self.assertEqual(self.evidence()["moving_acks"][0]["admitted_steps"], 3)
        for tail in ("21", "29"):
            self.rows[2]["admittedThrough"] = tail
            with self.assertRaises(ValueError):
                self.evidence()

    def test_whole_steps_require_freshness_and_admission(self):
        steps = replay["projection_steps"]
        self.assertEqual(steps([100,100], 40), 6)
        self.assertEqual(steps([99,100], 40), 5)
        self.assertEqual(steps([60,80], 2), 2)
        self.assertEqual(steps([16,17], 8), 0)
        self.assertEqual(steps([20,30], None), 0)
        self.assertEqual(steps([20,30], 0), 0)
        for age in ([-1,2], [30,20], [99,100.001], [101,102]):
            self.assertEqual(steps(age, 8), 0)


class PresentedLead(unittest.TestCase):
    def test_presentation_clock_can_straddle_multiple_frames(self):
        candidates = replay["presentation_candidates"]
        times = [8, 10, 11, 14]
        self.assertEqual(list(candidates(times, 10, [0, 0], 0)), [1])
        self.assertEqual(list(candidates(times, 10, [-.8, .8], .25)), [0, 1, 2])
        for at in (7, 14):
            with self.assertRaises(ValueError):
                candidates(times, at, [0, 0], 0)

    def test_each_outstanding_input_has_one_stage(self):
        stages = replay["input_stages"]
        self.assertEqual(stages(4, 8, 9, {5:9, 6:10}, {5:7, 6:8, 7:9}, {5:8, 6:9, 7:10}),
                         dict(admitted=1, gateway=1, ambiguous=1, before_gateway=1))

    def test_first_offers_are_bracketed_and_missing_is_not_offered(self):
        commands = [dict(offered_ms=row) for row in ([1, 3], [3, 5], None, [7, 8])]
        self.assertEqual(replay["offered_count"](commands, 3), [1, 2])
        self.assertEqual(replay["offered_count"](commands, 10), [3, 3])

    def test_camera_and_prediction_can_be_on_opposite_sides(self):
        fifo = dict(regional=lambda *args: ({}, {}, {}, [], []),
                    packet_ranges=lambda *args: ([], {}, {}))
        client = dict(actor="1", sessions=dict(walker="2"), normalXZ=[1, 0], walk_steps_type=12)
        write = dict(actor="1", component=12, realm="page", connection=1, message=2,
                     atUnixMs=500, first="11", last="34")
        event = dict(doneUnixMs=0, seq="10", headSeq="34", after=[-.5, 0, 0], drawOrder=dict(applied="10"),
                     accepted=True, admittedThrough="10")
        draw = dict(foot=[.2, 0, 0], renderer=dict(camera=dict(eye=[.2, 1.65, 0])))
        trace = dict(walkWrites=[write, dict(write, atUnixMs=1100)], steps=[], acks=[event],
                     walkDisplays=[draw, draw])
        timing = dict(presented=[dict(display_us=0), dict(display_us=1100000)], offset_us=0, spread_us=0)
        report = replay["lead_replay"](fifo, None, client, trace, timing, [(0, [0, 0, 0], 10)],
                                       0, [0, 0], dict(ahead_over_10_cm_at_24=[60, 60]))
        first, last = report["samples"][0], report["samples"][-1]
        self.assertEqual(first["camera_error_m"], [.2, .2])
        self.assertEqual(first["camera_lead_m"], [-.2, -.2])
        self.assertEqual(first["offered_count"], [0, 0])
        self.assertEqual(last["offered_count"], [24, 24])
        self.assertEqual(last["confirmed"], [dict(seq=10, admitted_through=10)])
        self.assertEqual(len(report["commands"]), 24)


class CameraReplay(unittest.TestCase):
    def setUp(self):
        self.ack = dict(seq="10", headSeq="18", admittedThrough="12", feet=[0, 0, 0],
                        packet=dict(preparedUs="1000000", tick="100"))
        self.batch = [dict(after=[i, 0, 0]) for i in range(1, 9)]

    def limit(self, time, drawn=9, clock=(0, 0)):
        return replay["limited_foot"]([drawn, 0, 0], self.ack, self.batch, time, clock, lambda p:p[0])

    def test_limit_cannot_spend_unadmitted_or_stale_steps(self):
        self.assertEqual(self.limit(1090), ([2, 0, 0], 2))
        self.ack["admittedThrough"] = "18"
        self.assertEqual(self.limit(1100), ([6, 0, 0], 6))
        self.assertEqual(self.limit(1100, clock=(-1, 1)), ([0, 0, 0], 0))
        self.assertEqual(self.limit(1101), ([0, 0, 0], 0))
        self.assertEqual(self.limit(1050, drawn=-1), ([-1, 0, 0], 3))

    def test_unknown_hint_and_inconsistent_history(self):
        del self.ack["admittedThrough"]
        self.assertEqual(self.limit(1050), ([9, 0, 0], 0))
        self.ack["admittedThrough"] = "19"
        with self.assertRaises(ValueError):
            self.limit(1050)

    def test_ordinary_target_requires_admission_through_the_latest_possible_draw(self):
        covers = replay["admission_covers_draw"]
        self.assertTrue(covers(self.ack, 1032, [-1, 1]))
        self.assertFalse(covers(self.ack, 1033, [-1, 1]))
        self.assertFalse(covers(self.ack, 1000, [-1, 1]))
        self.assertFalse(covers(dict(self.ack, admittedThrough="10"), 1000, [0, 0]))
        self.assertFalse(covers(dict(self.ack, admittedThrough=None), 1000, [0, 0]))
        self.ack["admittedThrough"] = "18"
        self.assertTrue(covers(self.ack, 1101, [0, 0]))
        self.assertEqual(self.limit(1101), ([0, 0, 0], 0))

    def test_receipt_horizon_is_fixed_until_the_next_ack(self):
        gates = replay["camera_gates"]
        receipt = dict(self.ack, doneUnixMs=1090, headSeq="16")
        self.assertEqual(gates(receipt, 1099, [-1, 1]), dict(fresh=True, window=True))
        self.assertEqual(gates(receipt, 1150, [-1, 1]), dict(fresh=False, window=True))
        self.assertEqual(gates(dict(receipt, headSeq="15"), 1090, [0, 0]), dict(fresh=True, window=False))
        with self.assertRaises(ValueError):
            gates(receipt, 1089, [0, 0])

    def test_display_replay_preserves_history_and_releases_at_ack(self):
        ack = dict(self.ack, accepted=True, drawOrder=dict(ordinal=1), revision="3", open=True,
                   ownerEpoch="1", doneUnixMs=1100, feet=[-.02, 0, 0])
        release = dict(ack, seq="18", doneUnixMs=1210, drawOrder=dict(ordinal=2))
        draws = [dict(foot=[x, 0, 0], renderer=dict(camera=dict(eye=[x, 1.65, 0])), ordinal=i)
                 for i,x in [(0,.2),(1,-.4),(2,-.5),(2,-.6)]]
        for r in self.batch:
            r["ackSeq"] = "10"
        trace = dict(states=[{}, {}, {}, dict(atUnixMs=1050, revision="3", ownerEpoch="1"),
                             dict(atUnixMs=1900)], walkDisplays=draws, acks=[ack, release],
                     walkFrames=[[t-1, t, t+5] for t in (900, 1150, 1250, 2050)], replays=self.batch)
        timing = dict(presented=[dict(display_us=t*1000) for t in (950, 1200, 1300, 2100)],
                      spread_us=0, offset_us=0)
        drain = dict(last_closed_input=18, history=[dict(seq=10), dict(seq=18)])
        before = deepcopy(trace)
        result = replay["camera_replay"](trace, timing, dict(hinge=[0, 0, 0], normalXZ=[1, 0]),
                                         drain, [(0, [0, 0, 0], 10)], 1000, 2000, [0, 0])
        self.assertEqual(before, trace)
        self.assertEqual([x["draw"] for x in result["changes"]], [1])
        self.assertEqual(result["window"]["crossing_draw"], 1)
        self.assertEqual(result["window"]["peak_jump_draw"], 2)
        self.assertEqual(result["fresh"], result["recorded"])
        self.assertFalse(result["empty"]["holds"])
        for received, drawn, receipt_hold, draw_hold in (
                (1100, 1120, [1], [1]), (1100, 1150, [1], []), (1140, 1150, [], [])):
            variant = deepcopy(trace)
            variant["acks"][0].update(admittedThrough="10", doneUnixMs=received)
            variant["walkFrames"][1] = [drawn-1, drawn, drawn+5]
            tails = replay["camera_replay"](variant, timing, dict(hinge=[0, 0, 0], normalXZ=[1, 0]),
                                             drain, [(0, [0, 0, 0], 10)], 1000, 2000, [0, 0])
            self.assertEqual(tails["empty"]["holds"], [1])
            self.assertEqual(tails["empty_received"]["holds"], receipt_hold)
            self.assertEqual(tails["empty_expiring"]["holds"], draw_hold)

        # Only a current complete tail permits extra distance beyond confirmation.
        for hint, drawn, expected in (("18", 1120, .05), ("17", 1120, .1),
                                      (None, 1120, .1), ("18", 1150, .1)):
            variant = deepcopy(trace)
            variant["acks"][0].update(admittedThrough=hint, feet=[.18, 0, 0])
            variant["walkFrames"][1] = [drawn-1, drawn, drawn+5]
            paths = replay["camera_replay"](variant, timing, dict(hinge=[0, 0, 0], normalXZ=[1, 0]),
                                            drain, [(0, [0, 0, 0], 10)], 1000, 2000, [0, 0])["paths"]
            self.assertAlmostEqual(paths["catch_admitted"][1][0], expected)
            self.assertAlmostEqual(paths["catch_15"][1][0], .1)

        for i, draw in enumerate(draws):
            draw.update(paced=dict(anchor=i==1, pace=i==1), ordinary=draw["foot"].copy())
        draws[1]["ordinary"] = [.1, 0, 0]

        def live():
            return replay["camera_replay"](trace, timing, dict(hinge=[0, 0, 0], normalXZ=[1, 0]),
                                           drain, [(0, [0, 0, 0], 10)], 1000, 2000, [0, 0])

        measured = live()
        self.assertEqual(measured["live"]["changed"], [1])
        self.assertEqual(measured["live"]["catchup_draw"], 2)
        self.assertEqual(measured["recorded"]["crossing_draw"], 1)
        self.assertEqual(measured["ordinary"]["crossing_draw"], 2)
        self.assertNotIn("paced_entry", measured)
        draws[1]["renderer"]["camera"]["eye"][0] = .1
        with self.assertRaisesRegex(ValueError, "presented camera"):
            live()
        draws[1]["renderer"]["camera"]["eye"][0] = -.4
        del draws[2]["ordinary"]
        with self.assertRaisesRegex(ValueError, "incomplete paced"):
            live()

        for i,draw in enumerate(draws):
            del draw["paced"]
            draw["chord"] = i in (1, 2)
            x = (.2, .1, .04, .04)[i]
            draw["foot"] = [x, 0, 0]
            draw["ordinary"] = [x if i != 1 else .04, 0, 0]
            draw["renderer"]["camera"]["eye"][0] = x
        capped = live()
        self.assertEqual(capped["live"]["mode"], "chord")
        self.assertEqual(capped["live"]["changed"], [1])
        self.assertLess(capped["live"]["chord_error_m"], 1e-6)
        draws[1]["foot"][0] = .11
        draws[1]["renderer"]["camera"]["eye"][0] = .11
        with self.assertRaisesRegex(ValueError, "differs from bounded replay"):
            live()

        ack.update(admittedThrough="10", feet=[.13, 0, 0])
        trace["walkFrames"][1] = [1119, 1120, 1125]
        for i,draw in enumerate(draws):
            draw["expiry"] = dict(held=i==1, at=trace["walkFrames"][i][0])
        draws[1]["foot"][0] = draws[1]["renderer"]["camera"]["eye"][0] = .13
        expiring = live()["live"]
        self.assertEqual(expiring["mode"], "expiring")
        self.assertEqual(expiring["holds"], [1])
        self.assertLess(expiring["conservative_error_m"], 1e-6)
        # The budget ends between the decision and the start of rendering.
        trace["walkFrames"][1] = [1133, 1134, 1139]
        draws[1]["expiry"]["at"] = 1133
        self.assertAlmostEqual(live()["live"]["conservative_error_m"], .03)
        draws[1]["expiry"]["held"] = False
        with self.assertRaisesRegex(ValueError, "wrong expiry holds"):
            live()
        draws[1]["expiry"]["at"] = 1135
        with self.assertRaisesRegex(ValueError, "invalid expiry decision"):
            live()

        ack.update(admittedThrough="18", feet=[0, 0, 0])
        for i, draw in enumerate(draws):
            draw["expiry"].update(at=trace["walkFrames"][i][0], budget=.15 if i==1 else .1, clipped=i==1)
        draws[1]["foot"][0] = draws[1]["renderer"]["camera"]["eye"][0] = .05
        combined = live()["live"]
        self.assertEqual(combined["mode"], "combined")
        self.assertEqual(combined["boosted"], [1])
        for key, wrong in (("budget", .1), ("clipped", False)):
            old = draws[1]["expiry"][key]
            draws[1]["expiry"][key] = wrong
            with self.assertRaisesRegex(ValueError, "wrong combined decision"):
                live()
            draws[1]["expiry"][key] = old
        del draws[2]["expiry"]["budget"]
        with self.assertRaisesRegex(ValueError, "invalid combined marker"):
            live()

    def pace(self, positions, times, held, release=2, close=1000, cap=4):
        targets = [[x, 0, 0] for x in positions]
        before = deepcopy(targets)
        path, report = replay["pace_camera"](targets, times, held, release, close, lambda p:p[0], cap)
        self.assertEqual(targets, before)
        return [r[0] for r in path], report

    def test_confirmed_foot_shortens_carry_without_starting_or_overshooting(self):
        targets = [[x, 0, 0] for x in (0, .3, .5, .55, .8)]
        stamps = [0, 50, 100, 150, 200]
        feet = {1:[.15, 0, 0], 2:[.43, 0, 0], 3:[.65, 0, 0]}
        args = (targets, stamps, {1}, 4, 500, lambda p:p[0], 4)
        path, report = replay["pace_camera"](*args, entry=True, confirmed=feet)
        self.assertEqual(path, [targets[0], feet[1], feet[2], targets[3], targets[4]])
        self.assertEqual(report["overrides"], [1, 2, 3])
        self.assertAlmostEqual(report["delayed"][1]["jump_m"], .28)
        self.assertAlmostEqual(report["delayed"][1]["lag_m"], .07)
        self.assertEqual(report["catchup_draw"], 4)
        path, report = replay["pace_camera"](targets, stamps, set(), 4, 500, lambda p:p[0], 4,
                                               entry=True, confirmed=feet)
        self.assertEqual(path, targets)
        self.assertEqual(report["overrides"], [])

    def test_confirmed_foot_never_carries_through_closure_or_retreat(self):
        for close, last in [(100, .45), (500, -.1)]:
            targets = [[x, 0, 0] for x in (0, .3, last)]
            path, report = replay["pace_camera"](targets, [0, 50, 100], {1}, 2, close,
                lambda p:p[0], 4, entry=True, confirmed={2:[.35, 0, 0]})
            self.assertEqual(path[-1], targets[-1])
            self.assertEqual(report["overrides"], [])

    def test_entry_paces_first_changed_draw_only_when_enabled(self):
        targets = [[0, 0, 0], [.2, 0, 0], [.2, 0, 0], [.2, 0, 0]]
        args = (targets, [0, 50, 100, 150], {1}, 3, 500, lambda p:p[0], 4)
        control, _ = replay["pace_camera"](*args)
        path, report = replay["pace_camera"](*args, entry=True)
        self.assertEqual(control, targets)
        self.assertAlmostEqual(path[1][0], 4*1.4/60)
        self.assertAlmostEqual(path[2][0], 8*1.4/60)
        self.assertEqual(path[3], targets[3])
        self.assertEqual(report["release_lag_m"], 0)

    def test_pacing_starts_after_a_hold_and_limits_elapsed_time(self):
        path, report = self.pace([0, .3, .6, .6, .6], [0, 10, 20, 20, 200], {1})
        self.assertEqual(path[:2], [0, .3])
        self.assertAlmostEqual(path[2], .328)
        self.assertAlmostEqual(report["release_lag_m"], .272)
        self.assertEqual(path[3], path[2])
        self.assertAlmostEqual(path[4]-path[3], 4*1.4/60)
        self.assertIsNone(report["catchup_draw"])

    def test_lag_survives_release_and_clears_without_overshoot(self):
        path, report = self.pace([0, 0, .12, .12, .12, .32], [0, 20, 40, 60, 80, 100], {1}, cap=2)
        self.assertAlmostEqual(path[2], 2*1.4/60)
        self.assertEqual(report["catchup_draw"], 4)
        self.assertEqual(path[4:], [.12, .32])

    def test_no_carry_after_reversal_or_closure(self):
        for close, target in [(60, .4), (1000, -.1)]:
            path, report = self.pace([0, 0, .3, target], [0, 20, 40, 60], {1}, close=close)
            self.assertEqual(path[-1], target)
            self.assertEqual(report["catchup_draw"], 3)
        with self.assertRaises(ValueError):
            self.pace([0, 0, .3], [0, 20, 10], {1})

    def test_empty_tail_needs_an_explicit_hint_and_ends_on_release(self):
        ordinary = [[x, 0, 0] for x in (0, .35, .35, .35, .35, .35, .35, .35)]
        empty = dict(seq="7", admittedThrough="7", feet=[.06, 0, 0])
        poses = {i:(empty,) for i in range(1, 7)}
        poses[2] = (dict(empty, admittedThrough=None),)
        poses[3] = (dict(empty, admittedThrough="8"),)
        before = deepcopy((ordinary, poses))
        path, report = replay["empty_tail_path"](ordinary, poses, 1, 6, 5, lambda p:p[0])
        self.assertEqual((ordinary, poses), before)
        self.assertEqual(report["holds"], [1, 4])
        self.assertEqual(path[1], empty["feet"])
        self.assertAlmostEqual(path[2][0], .16)
        self.assertAlmostEqual(path[3][0], .26)
        self.assertEqual(path[4], path[3])
        self.assertEqual(report["catchup_draw"], 5)
        self.assertEqual(report["release_lag_m"], 0)
        self.assertEqual(path[7], ordinary[7])

    def test_empty_tail_preserves_reversal_and_reports_uncaught_lag_at_closure(self):
        ordinary = [[x, 0, 0] for x in (0, .25, -.2, .5, .5, .5)]
        empty = dict(seq=1, admittedThrough=1, feet=[.2, 0, 0])
        path, report = replay["empty_tail_path"](ordinary, {1:(empty,), 2:(empty,)},
                                                 1, 4, 3, lambda p:p[0])
        self.assertAlmostEqual(path[1][0], .1)
        self.assertAlmostEqual(path[2][0], 0)
        self.assertEqual(report["holds"], [1])
        self.assertIsNone(report["catchup_draw"])
        self.assertAlmostEqual(report["release_lag_m"], .4)
        self.assertAlmostEqual(report["final_lag_m"], .3)
        self.assertEqual(path[5], ordinary[5])

    def test_local_hints_include_the_deadline_and_reject_future_observations(self):
        ack = dict(packet=dict(preparedUs="1000000"), doneUnixMs=1010, headSeq=13, seq=10)
        poses = {0:(ack,), 1:(ack,), 2:(dict(ack, doneUnixMs=999),)}
        self.assertEqual(replay["local_hints"](poses, [1050, 1050.01, 1020]), {0:(ack,)})
        with self.assertRaisesRegex(ValueError, "decision before acknowledgement"):
            replay["local_hints"]({0:(ack,)}, [1009])

    def test_repeat_requires_previous_forward_clipping_and_current_permission(self):
        ordinary = [[x, 0, 0] for x in (0, .39, .39, .39, .39, .74, .74, .74)]
        limits = {i:ordinary[i] for i in (1, 2, 3, 4, 5, 7)}
        path, report = replay["empty_tail_path"](ordinary, {}, 1, 7, 4, lambda p:p[0],
                                                 limits=limits, ceiling=.15, trigger="repeat")
        self.assertEqual(report["boosted"], [2, 3, 7])
        for foot, expected in zip(path, (0, .1, .25, .39, .39, .49, .59, .74), strict=True):
            self.assertAlmostEqual(foot[0], expected)

    def test_reaching_a_held_target_or_reversing_breaks_the_clipping_streak(self):
        ordinary = [[x, 0, 0] for x in (0, .5, .5, .5, -.2, .5)]
        empty = dict(seq=1, admittedThrough=1, feet=[.12, 0, 0])
        limits = {i:ordinary[i] for i in range(1, 6)}
        limits[2] = empty["feet"]
        path, report = replay["empty_tail_path"](ordinary, {2:(empty,)}, 1, 5, 5, lambda p:p[0],
                                                 limits=limits, ceiling=.15, trigger="repeat")
        self.assertEqual(report["holds"], [2])
        self.assertEqual(report["boosted"], [])
        self.assertAlmostEqual(path[3][0], .22)
        self.assertAlmostEqual(path[5][0], .22)

    def test_gap_requires_confirmation_even_when_all_inputs_are_admitted(self):
        ordinary = [[x, 0, 0] for x in (0, .5, .5)]
        limits = {1:ordinary[1], 2:ordinary[2]}
        for trigger, gap, expected in (("gap", .149, []), ("gap", .15, [1]),
                                       ("either", .149, [2]), ("either", .15, [1, 2])):
            _, report = replay["empty_tail_path"](ordinary, {}, 1, 2, 2, lambda p:p[0],
                limits=limits, ceiling=.15, trigger=trigger, confirmed={1:[gap, 0, 0]})
            self.assertEqual(report["boosted"], expected)

    def test_catch_up_needs_confirmed_distance_on_this_draw_even_after_release(self):
        ordinary = [[x, 0, 0] for x in (0, .8, .8, .8, .8, .8, .8)]
        confirmed = {2:[.24, 0, 0], 3:[.9, 0, 0], 4:[.21, 0, 0]}
        before = deepcopy((ordinary, confirmed))
        path, report = replay["empty_tail_path"](ordinary, {}, 1, 5, 3, lambda p:p[0],
                                                 limits=confirmed, ceiling=.15)
        self.assertEqual((ordinary, confirmed), before)
        self.assertEqual(report["boosted"], [2, 3])
        for foot, expected in zip(path, (0, .1, .24, .39, .49, .59, .8), strict=True):
            self.assertAlmostEqual(foot[0], expected)
        self.assertEqual(path[-1], ordinary[-1])

    def test_catch_up_respects_holds_and_never_boosts_a_reversal(self):
        ordinary = [[x, 0, 0] for x in (0, .5, -.4, .4)]
        ack = dict(seq=1, admittedThrough=1, feet=[.06, 0, 0])
        path, report = replay["empty_tail_path"](ordinary, {1:(ack,)}, 1, 3, 3, lambda p:p[0],
            limits={1:ack["feet"], 2:[.8, 0, 0], 3:[.8, 0, 0]}, ceiling=.2)
        self.assertEqual(report["holds"], [1])
        self.assertEqual(report["boosted"], [3])
        self.assertAlmostEqual(path[1][0], .06)
        self.assertAlmostEqual(path[2][0], -.04)
        self.assertAlmostEqual(path[3][0], .16)

    def test_earlier_motion_uses_only_the_pose_current_on_that_draw(self):
        feet = [[x, 0, 0] for x in (0, 0, 0, .4, .6)]
        old = dict(self.ack, feet=[.06, 0, 0])
        fresh = dict(self.ack, seq="11", feet=[.08, 0, 0])
        poses = {1:(old, [120, 122], 0, old["feet"]), 2:(fresh, [30, 32], 1, [.103, 0, 0])}
        bound = dict(first=1, last_open=3, no_added_lag=dict(to_draw=3))
        args = ([-10, 10, 20, 30, 50], [(0, [0, 0, 0], 1)], 0, 40, [0, 0], 0, lambda p:p[0])
        path, report = replay["earlier_motion"](feet, poses, None, bound, args)
        self.assertEqual(report["confirmed_ahead"], [1, 2])
        self.assertEqual(report["projected_ahead"], [2])
        self.assertEqual(report["fresh"], [2])
        self.assertEqual(path[1], old["feet"])
        self.assertAlmostEqual(path[2][0], .103)
        self.assertAlmostEqual(path[3][0], .203)
        self.assertIsNone(report["current"])

    def test_jump_bound_pairs_ordinary_and_limited_on_each_clock_candidate(self):
        feet = [[x, 0, 0] for x in (0, .3, .35, .36)]
        before = deepcopy(feet)
        path, report = replay["jump_bound"](feet, 1, 3, [-20, 0, 20, 60],
            [(0, [.25, 0, 0], 1)], 0, 10, [-1, 1], 0, lambda p:p[0])
        self.assertEqual(feet, before)
        self.assertAlmostEqual(path[1][0], .1)
        self.assertAlmostEqual(path[2][0], .2)
        self.assertEqual(report["lag_samples"], dict(ordinary=[0, 1], jump_only=[1, 1],
            minimum=[1, 1], added=[0, 1], witness=[1, 1]))
        self.assertFalse(report["mismatches"])

    def test_held_image_spends_only_one_jump_and_cannot_bank_unused_distance(self):
        feet = [[x, 0, 0] for x in (0, 0, .5, .5)]
        path, report = replay["jump_bound"](feet, 1, 3, [-25, -5, 10, 100],
            [(0, [0, 0, 0], 1), (10, [.25, 0, 0], 2)], 0, 60, [0, 0], 0, lambda p:p[0])
        self.assertAlmostEqual(path[2][0], .1)
        self.assertEqual(report["lag_samples"]["jump_only"], [0, 0])
        self.assertEqual(report["lag_samples"]["added"], [3, 3])
        self.assertEqual(report["possible_added_by_draw"], {2:3})
        self.assertEqual(report["lag_samples"]["minimum"], [3, 3])
        self.assertEqual(report["clipped"], [2])
        self.assertEqual(report["no_added_lag"], dict(necessary_m=.15, from_draw=1, to_draw=2, goal_m=.15))

    def test_crossing_needs_strictly_more_than_distance_to_plane_per_draw(self):
        feet = [[x, 0, 0] for x in (-.32, -.21, .02, .2)]
        _, report = replay["jump_bound"](feet, 1, 3, [-20, 10, 30, 60],
            [(0, [-.32, 0, 0], 1)], 0, 50, [0, 0], 0, lambda p:p[0])
        self.assertEqual(report["ordinary_crossing_draw"], 2)
        self.assertAlmostEqual(report["crossing_infimum_m"], .21)
        self.assertIsNone(report["crossing_draw"])

    def test_lateral_detour_can_miss_the_projected_bound(self):
        feet = [[0, 0, 0], [.3, 0, .4], [.5, 0, .4]]
        _, report = replay["jump_bound"](feet, 1, 2, [-15, 10, 100],
            [(0, [.18, 0, 0], 1)], 0, 20, [0, 0], 0, lambda p:p[0])
        self.assertEqual(report["mismatches"], [[1, 1]])
        with self.assertRaisesRegex(ValueError, "beyond opening"):
            replay["jump_bound"](feet + [feet[-1]], 1, 2, [-15, 10, 20, 100],
                [(0, [0, 0, 0], 1)], 0, 40, [0, 0], 0, lambda p:p[0])

    def delay(self, returned=-.2, raw=-.2, latest=-.2, ack=-.2, *, at=0, clock=(0, 0), change=None, visible=-.2):
        trace = dict(acks=[dict(drawOrder=dict(ordinal=1), doneUnixMs=-30, before=-.2, after=-.2,
                                accepted=True, feet=ack)],
                     steps=[dict(window=dict(ordinal=2), doneUnixMs=-9, before=-.2, after=raw),
                            dict(window=dict(ordinal=3), doneUnixMs=at, before=raw, after=latest)],
                     walkFrames=[[-25, -24, -23], [-8, -7, -6], [20, 21, 22]],
                     walkDisplays=[dict(ordinal=i) for i in (1, 2, 3)])
        if change:
            change(trace)
        return replay["ordinary_delay"](trace, [visible, returned, latest], [-20, 10, 30],
            [(0, 0, 1)], 0, 5, clock, 0, float)

    def test_delay_first_recovery_is_disjoint_and_overshoot_is_separate(self):
        keys = ("presentation", "smoothing", "draw_wait", "stale_pose", "prediction_only",
                "presentation_overshot", "smoothing_overshot", "draw_wait_overshot")
        for key, values in zip(keys, ((0, 0, 0), (-.2, 0, 0), (-.2, -.2, 0), (),
                                      (-.2, -.2, -.2, 0), (.2,), (-.2, .2), (-.2, -.2, .2)), strict=True):
            result = self.delay(*values)
            self.assertEqual(result["visible_late"], [1, 1])
            self.assertEqual([k for k in keys if result[k] == [1, 1]], [key])
        self.assertEqual(self.delay(.2)["returned_new_lead"], [1, 1])

    def test_delay_uses_completed_events_and_resolves_equal_times_in_ordinal_order(self):
        self.assertEqual(self.delay(latest=0, at=.01)["stale_pose"], [1, 1])
        self.assertEqual(self.delay(latest=0, at=0)["draw_wait"], [1, 1])
        self.assertEqual(self.delay(latest=0, clock=(-1, 1))["draw_wait"], [0, 1])

        def tie(trace):
            trace["steps"].insert(1, dict(window=dict(ordinal=3), doneUnixMs=0, before=-.2, after=.2))
            trace["steps"][-1].update(window=dict(ordinal=4), before=.2)
            trace["walkDisplays"][-1]["ordinal"] = 4

        tied = self.delay(latest=0, change=tie)
        self.assertEqual(tied["draw_wait"], [1, 1])
        self.assertEqual(tied["predicted_ahead"], [0, 0])

    def test_delay_cannot_combine_a_late_visible_frame_with_a_future_predictor(self):
        # Only the second image is late. Prediction leaves tolerance at its presentation.
        result = self.delay(visible=0, raw=0, latest=-.2, at=10, clock=(-12, 0))
        self.assertEqual(result["visible_late"], [0, 1])
        self.assertEqual(result["predicted_recovered"], [0, 0])
        self.assertEqual(result["raw_return_recovered"], [0, 1])

    def test_delay_rejects_gaps_and_draws_before_their_input(self):
        with self.assertRaisesRegex(ValueError, "broken predictor history"):
            self.delay(change=lambda t:t["steps"][1].update(before=45))
        with self.assertRaisesRegex(ValueError, "draw predates predictor"):
            self.delay(change=lambda t:t["steps"][0].update(doneUnixMs=-6))

    def test_return_and_presentation_share_one_clock_and_resolve_ties(self):
        pairs = replay["presentation_pairs"]
        stamps = [-5, 10, 25, 50]
        returns = [-6, 8, 20, 45]
        self.assertEqual(pairs(stamps, returns, 15, [-7, 7], 0), [(0, 1), (1, 1), (1, 2)])
        self.assertEqual(pairs(stamps, returns, 10, [0, 0], 0), [(1, 1)])
        self.assertEqual(pairs(stamps, returns, 10, [0, 0], .1), [(0, 1), (1, 1)])

    def test_earlier_presentation_separates_recovery_overshoot_and_missing_draws(self):
        def replay_one(x, y, returned=-1):
            return replay["return_replay"]([x, x, y, y], [-30, -20, returned, 45], 1, 2,
                [-25, -10, 10, 50], [(0, 0, 1)], 0, 5, [0, 0], 0, float)

        self.assertEqual(replay_one(-.15, -.05)["recovered"], [1, 1])
        overshot = replay_one(-.15, .12)
        self.assertEqual(overshot["removed"], [1, 1])
        self.assertEqual(overshot["recovered"], [0, 0])
        self.assertEqual(overshot["overshot"], [1, 1])
        self.assertEqual(overshot["new_lead"], [1, 1])
        self.assertEqual(replay_one(-.15, -.12)["different_position"], [1, 1])
        self.assertEqual(replay_one(-.25, -.15)["insufficient_draws"], [1, 1])
        self.assertEqual(replay_one(-.15, -.05, 2)["no_new_draw"], [1, 1])
        self.assertEqual(replay_one(0, -.12)["new_lag"], [1, 1])
        with self.assertRaisesRegex(ValueError, "invalid draw return"):
            replay_one(0, .1, 15)

    def test_presented_crossing_and_jump(self):
        scores = replay["camera_scores"]([[-.1, 0, 0], [.2, 0, 0], [.3, 0, 0]],
            [-1, 100, 1100], [(0, [0, 0, 0], 2)], 0, 1000, [0, .1], .1, lambda p:p[0])
        self.assertEqual(scores["crossing_draw"], 1)
        self.assertAlmostEqual(scores["crossing_ms"][0], 99.9)
        self.assertAlmostEqual(scores["crossing_ms"][1], 100.2)
        self.assertAlmostEqual(scores["peak_jump_m"], .3)
        self.assertEqual(scores["first_second"]["samples"], 60)
        self.assertEqual(scores["first_second"]["over_10_cm"], [53, 54])
        self.assertEqual(scores["first_second"]["ahead_over_10_cm"], [53, 54])
        self.assertEqual(scores["first_second"]["behind_over_10_cm"], [0, 0])
        reverse = replay["camera_scores"]([[-.1, 0, 0], [.2, 0, 0], [.3, 0, 0]],
            [-1, 100, 1100], [(0, [0, 0, 0], 2)], 0, 1000, [0, .1], .1, lambda p:-p[0])
        self.assertEqual(reverse["held"]["behind_over_10_cm"], [53, 54])
        self.assertEqual(reverse["held"]["ahead_over_10_cm"], [0, 0])


class SenderTiming(unittest.TestCase):
    def test_field_roster_rejects_mismatched_offer_charge_and_duplicate_identity(self):
        samples = [dict(offered=1, tick=42, prepared_us=1000, bytes=100)]
        charges = {1:({7:30}, 1)}
        prefix = "TRACE osage_datagram_fields: session=2 offered=1 tick=42 prepared_us=1000 bytes=100 fields="
        fields = "7:1:30:"+"a"*64+",7:13:40:"+"b"*64
        with TemporaryDirectory() as folder:
            log = Path(folder)/"region.log"

            def parse(line):
                log.write_text(line+"\n")
                costs = {}
                roster = replay["offered_fields"](log, 2, samples, charges, costs=costs)
                self.assertEqual(costs,{1:{(7,1):30,(7,13):40}})
                return roster

            self.assertEqual(parse(prefix+fields), {1:{(7,1):"a"*64, (7,13):"b"*64}})
            for altered in ((prefix+fields).replace("tick=42", "tick=43"), prefix+fields[:-1],
                            prefix+fields.replace("1:30:", "1:31:"), prefix+fields.replace("13:40:", "1:40:"),
                            prefix+fields+"\n"+prefix+fields, ""):
                with self.assertRaises(ValueError):
                    parse(altered)

    def test_panel_release_matches_again_after_an_early_match_and_one_crossing_exception(self):
        release = replay["panel_release"]
        points = [[x,0,0] for x in (-.26,-.21,.16,.18,.18,.18,.18,.18)]
        stamps = [0,20,45,80,125,175,200,220]

        def measure(limit=None, confirmed=None):
            return release(points, stamps, 1, 5, 8, lambda p:p[0], .10, limit, confirmed)

        fixed, a = measure()
        self.assertEqual(a["first_match_ms"], 0)
        self.assertEqual(a["stable_ms"], 155)
        self.assertEqual(a["crossing_delay_ms"], 80)
        self.assertEqual(a["crossing_draw"], 4)
        confirmations = {2:[.004,0,0],3:[.03,0,0]}
        self.assertEqual(measure(.25)[0], fixed)
        self.assertEqual(measure(.25, {2:[-.01,0,0]})[0], fixed)
        limited, middle = measure(.15, confirmations)
        self.assertEqual(limited[2], fixed[2])
        self.assertEqual(middle["boosted"], [3])
        self.assertEqual(middle["crossing_delay_ms"], 35)
        path, b = measure(.25, confirmations)
        self.assertEqual(b["boosted"], [2])
        self.assertAlmostEqual(path[2][0], .004)
        self.assertAlmostEqual(b["peak_step_m"], .214)
        self.assertEqual(b["crossing_delay_ms"], 0)
        self.assertEqual(b["stable_draw"], 4)
        self.assertEqual(path[4:], points[4:])
        for point in points[2:]:
            point[2] = .9
        with self.assertRaisesRegex(ValueError, "still behind"):
            measure(.25, confirmations)
        stamps[4] = stamps[3]
        with self.assertRaisesRegex(ValueError, "incomplete panel release"):
            measure()

    def test_confirmed_catchup_uses_projected_progress_and_bounds_unavoidable_lag(self):
        release = replay["panel_release"]
        bound = replay["confirmed_lag_bound"]
        targets = [[-.09,0,0],[.01,0,0]] + [[.25,0,.18]]*6
        station = lambda p:p[0]
        def measure(latest, speculative=False):
            return release(targets, list(range(8)), 1, 6, 8, station, .1, .25, latest,
                           catchup=.15, speculative=speculative)

        path, score = measure({2:[.11,0,0]})
        self.assertEqual(score["accelerated"], [2])
        self.assertAlmostEqual(path[2][0], .11)
        self.assertAlmostEqual(path[2][2], .075)
        self.assertAlmostEqual(score["peak_step_m"], .125)
        stale = {2:[.01,0,0]}
        slow, baseline = measure(stale)
        self.assertEqual(baseline["accelerated"], [])
        self.assertEqual(measure({})[0],slow)
        proof = bound(targets,slow,baseline,station,stale)
        self.assertEqual(proof["critical_draw"],2)
        self.assertAlmostEqual(proof["peak_floor_m"],.14)
        fast, trial = measure(stale,True)
        self.assertAlmostEqual(trial["peak_step_m"], .15)
        with self.assertRaisesRegex(ValueError,"exceeded bound"):
            bound(targets,fast,trial,station,stale)

    def test_projected_target_requires_confirmed_motion_and_admission(self):
        def row(seq,x):
            return dict(seq=str(seq),feet=[x,0,0],open=True,revision="3",ownerEpoch="1",doneUnixMs=9,
                        admittedThrough="23",headSeq="24")
        a,b = row(10,.1),row(12,.14)
        target = [.12,0,0]
        def project():
            return replay["projected_target"](target,[a,b],dict(revision="3",ownerEpoch="1"),10,3,lambda p:p[0])
        self.assertAlmostEqual(project()[0],.20)
        self.assertIs(replay["projected_target"](target,[a,b],dict(revision="3",ownerEpoch="1"),
                                                 10,0,lambda p:p[0]),b["feet"])
        b["admittedThrough"] = "13"
        self.assertAlmostEqual(project()[0],.16)
        a["feet"][0] = -.5
        self.assertAlmostEqual(project()[0],.14+1.4/60)
        for key,value in (("open",False),("ownerEpoch","2"),("revision","2"),("doneUnixMs",11),
                          ("admittedThrough",None),("admittedThrough","12"),("admittedThrough","25"),("headSeq","12")):
            saved = b[key]
            b[key] = value
            self.assertIs(project(),target)
            b[key] = saved
        target[0] = .4
        self.assertIs(project(),target)
        target[0] = -.2
        b["feet"][0] = -.01
        self.assertAlmostEqual(project()[0],-1e-6)
        a["feet"][0] = 0
        self.assertIs(project(),target)

    def test_projection_effect_counts_held_frames_and_excludes_endpoint(self):
        path = [[x,0,0] for x in (0,.05,.01,.03,0)]
        stamps = [-50,0,400,800,900]
        baseline = [[0,0,0]]*5
        result = replay["projection_effect"](path,baseline,stamps,1,4,2)
        self.assertEqual(result["changed_draws"],[1,2,3])
        self.assertEqual(result["changed_samples"],48)
        self.assertEqual(result["changed_before_crossing"],24)
        self.assertEqual(result["peak_horizontal_m"],.05)
        with self.assertRaisesRegex(ValueError,"after closure"):
            replay["projection_effect"](path,baseline,stamps,1,2,2)

    def test_projection_distinguishes_recovery_from_new_lead(self):
        def foot(x):
            return [x,0,0]
        draws = [dict(foot=foot(x),panelTarget=foot(0)) for x in (0,.2,.4,0)]
        region = [(-50,foot(.2),1),(950,foot(.2),2)]
        result = replay["opening_window"](draws,[-40,0,400,900],1,820,0,region,[0,0],lambda p:p[0],
                                           baseline=[foot(0)]*4)["regional"]
        self.assertEqual(result["recovered"],[24,24])
        self.assertEqual(result["new_lead"],[24,24])
        self.assertEqual(result["new_lag"],[0,0])

    def test_opening_reference_caps_by_freshness_and_admission(self):
        ack = dict(seq="7",accepted=True,admittedThrough="8",packet=dict(preparedUs="100000"))
        trace = dict(acks=[ack],walkFrames=[[0,150],[0,200]])
        draws = [dict(index=i,regional_progress_m=[.2,.3]) for i in range(2)]
        group = dict(seq=7,head=11,open=True,ack_m=0,draws=draws)
        region = {(1,k+7):(0,k,"Open",[k/10,0,0]) for k in range(5)}
        def measure():
            replay["score_opening_prefixes"]([group],trace,region,1,[-1,1],lambda p:p[0])
        measure()
        self.assertEqual(group["regional_open_steps"],4)
        self.assertEqual(draws[0]["fresh_steps"],1)
        self.assertEqual(draws[1]["fresh_steps"],0)
        self.assertAlmostEqual(draws[0]["fresh_reference_lag_m"][0],.1)
        self.assertAlmostEqual(draws[0]["full_reference_lag_m"][1],-.1)
        ack["admittedThrough"] = "12"
        with self.assertRaisesRegex(ValueError,"invalid opening admission"):
            measure()

    def test_opening_predictor_groups_keep_one_anchor_across_draws(self):
        def foot(x):
            return [x,0,0]
        step = dict(seq="11",doneUnixMs=2,revision="2",open=False,ownerEpoch="1")
        replayed = dict(step,ackSeq="10",before=foot(0),after=foot(.02),atUnixMs=4)
        ack = dict(seq="10",headSeq="11",drawOrder=dict(ordinal=2),open=True,accepted=True,
                   atUnixMs=3,doneUnixMs=5,feet=foot(0),after=foot(.02),replayCount=1)
        next_step = dict(seq="12",after=foot(.06))
        trace = dict(steps=[step,next_step],replays=[replayed],walkDisplays=[dict(ordinal=2),dict(ordinal=3)])
        cases = [{0:[11,11],1:[12]},{1:[11,11]}]
        def measure():
            return replay["predictor_groups"](trace,[step,ack,next_step],[None,ack,ack],
                [(0,foot(0),10),(1,foot(.2),11),(2,foot(.3),12)],cases,lambda p:p[0])
        group, = measure()
        self.assertEqual(group["samples"],[2,3])
        self.assertEqual(group["closed_replays"],1)
        self.assertEqual(group["moving_replays"],1)
        first,last = group["draws"]
        self.assertEqual(first["samples"],[0,2])
        self.assertAlmostEqual(last["later_progress_m"],.04)
        self.assertEqual(last["regional_prefix_m"],[.2,.2])
        self.assertEqual(last["regional_progress_m"],[.2,.3])
        next_step["seq"] = "13"
        with self.assertRaisesRegex(ValueError,"noncontiguous"):
            measure()
        next_step["seq"] = "12"
        replayed["open"] = True
        with self.assertRaisesRegex(ValueError,"disconnected replay"):
            measure()

    def test_opening_clock_cells_share_one_compositor_correction(self):
        cells = replay["clock_cells"]([-5,0,1,2,5],[0],-1,2)
        pairs = replay["paired_cells"]
        self.assertEqual(list(pairs(cells,cells,0)),[(-1,-1),(0,0),(1,1),(2,2)])
        self.assertNotIn((-1,1),list(pairs(cells,cells,1)))
        self.assertIn((-1,1),list(pairs(cells,cells,1.01)))
        self.assertEqual(list(pairs([(0,2),(2,float("inf"))],[(1,float("inf"))],0)),
                         [(0,1),(2,1)])
        with self.assertRaisesRegex(ValueError,"incomplete stage coverage"):
            replay["clock_cells"]([-5,5],[4],-1,1)

    def test_opening_lag_partition_follows_one_frame_through_held_samples(self):
        trace = dict(steps=[],acks=[dict(drawOrder=dict(ordinal=1),doneUnixMs=8,after=[0,0,0],
                                         accepted=True,open=False,replayCount=4)],
                     walkFrames=[[0,10]],walkDisplays=[dict(ordinal=1,renderer=dict(start=20,end=30),
                                                           panelTarget=[0,0,0],foot=[0,0,0])])
        def measure(step,raw=0):
            trace["acks"][0]["after"][0] = raw
            region = [(0,[0,0,0],0),(step,[.2,0,0],1),(90,[.3,0,0],2)]
            return replay["opening_stages"](trace,[0,0],[40],0,[40*60,60*60],
                [r[0]*60 for r in region],region,[0,0],0,lambda p:p[0])
        for step,name in [(10,"predictor"),(20,"before_render"),(30,"render"),(40,"presentation")]:
            result = measure(step)
            self.assertEqual(result[name],[2,2])
            self.assertEqual(result["joint"],[2,2])
        self.assertEqual(measure(10)["closed_ack"],[2,2])
        trace["acks"][0]["open"] = True
        self.assertEqual(measure(10)["open_replay"],[2,2])
        trace["acks"][0]["replayCount"] = 0
        self.assertEqual(measure(10)["open_empty"],[2,2])
        self.assertEqual(measure(10,.2)["proposal"],[2,2])
        self.assertEqual(measure(50)["held"],[1,1])
        self.assertEqual(measure(61)["joint"],[0,0])
        trace["walkDisplays"][0]["renderer"]["end"] = 41
        with self.assertRaisesRegex(ValueError,"invalid opening stage order"):
            measure(10)

    def test_opening_distance_separates_closed_and_first_display_positions(self):
        draws = [dict(foot=[x],ordinal=i+1,renderer=dict(start=t+1,end=t+3))
                 for i,(x,t) in enumerate([(0,2),(.05,12),(.12,22),(.19,32)])]
        def receipt(n,x,t,order):
            return dict(seq=str(n),feet=[x],atUnixMs=t,doneUnixMs=t+1,revision="3",
                        accepted=True,drawOrder=dict(ordinal=order))
        trace = dict(states=[None]*3+[dict(atUnixMs=10,revision="3",open=True)],
            walkDisplays=draws, walkFrames=[[0,t] for t in (2,12,22,32)],
            acks=[receipt(3,.12,19,3),receipt(4,.18,35,5)])
        regional = [(1,1,"Closed",[0]),(4,2,"Open",[.05]),(15,3,"Open",[.12]),
                    (30,4,"Open",[.18]),(60,5,"Open",[.24])]
        def measure(held=100):
            return replay["opening_distance"](trace,[8,18,28,38],1,held,regional,[-1,1],1,lambda f:f[0],14)
        result = measure()
        self.assertEqual(result["region_before_restore"],1)
        self.assertEqual(result["observation_to_first_open_ms"],[7,9])
        self.assertEqual(result["first_open_from_restore_ms"],[2,6])
        early, late = result["from_closed"], result["from_first_open"]
        self.assertEqual(early["regional_at_display_m"],[.12,.18])
        self.assertEqual(early["region_to_ack_ms"],[3,5])
        self.assertEqual(early["region_to_display_ms"],[11,15])
        self.assertEqual(early["ack_to_display_ms"],[8,10])
        self.assertTrue(early["ack_available_at_draw"])
        self.assertFalse(late["ack_available_at_draw"])
        self.assertEqual(late["ack_to_draw_ms"],-3)
        self.assertEqual(late["from_first_open_ms"],20)
        self.assertEqual(late["region_to_first_open_ms"],[-14,-10])
        self.assertEqual(late["ack_from_first_open_ms"],[16,18])
        self.assertEqual(result["twenty_cm_from_closed"]["regional_seq"],5)
        self.assertNotIn("index",result["twenty_cm_from_closed"])
        self.assertNotIn("index",measure(19)["from_first_open"])
        with patch.dict(trace["acks"][1],feet=[.20]),self.assertRaisesRegex(ValueError,"distance confirmation"):
            measure()
        with patch.dict(draws[-1],ordinal=5),self.assertRaisesRegex(ValueError,"distance draw order"):
            measure()
        regional.pop(1)
        with self.assertRaisesRegex(ValueError,"incomplete opening distance"):
            measure()
        regional.pop(0)
        self.assertIn("unresolved",measure())

    def test_drain_advances_stop_at_guaranteed_hold_without_accepting_short_grid(self):
        draws = [dict(foot=[x,0,0],panelTarget=[x,0,0]) for x in (-1,0,.03,.11,.14)]
        stamps = [-50,0,600,700,850]
        def station(foot):
            return foot[0]
        short = replay["visible_advances"](draws,stamps,1,699,station)
        self.assertEqual(short["one_step"]["index"],2)
        self.assertIsNone(short["ten_cm"])
        with self.assertRaisesRegex(ValueError,"incomplete held opening"):
            replay["opening_window"](draws,stamps,1,700,1,[],[0,0],station)

    def test_first_visible_advance_includes_short_presentations(self):
        draws = [dict(foot=[x,0,0],panelTarget=[x,0,0]) for x in (-1,0,-.2,.03,0,.1,.2)]
        region = [(-10,[0,0,0],1),(900,[0,0,0],2)]
        def measure():
            return replay["opening_window"](draws,[-50,0,1,5,9,800,850],1,820,1,region,[0,0],
                                             lambda p:p[0])["first_advances"]
        self.assertEqual(measure()["one_step"],dict(index=3,from_first_open_ms=5,advance_m=.03))
        self.assertEqual(measure()["ten_cm"]["from_first_open_ms"],800)
        draws[5]["foot"][0] = .099
        self.assertIsNone(measure()["ten_cm"])

    def test_visible_opening_uses_one_offset_for_both_progress_endpoints(self):
        draws = [dict(foot=[x,0,0],panelTarget=[.2,0,0]) for x in (-1,0,.2,.4,.5)]
        region = [(t,[x,0,0],i) for i,(t,x) in enumerate([(-10,0),(0,.2),(801,.6),(900,.7)])]
        def measure(release=802,clock=(0,0),spread=0):
            return replay["opening_window"](draws,[-50,0,400,800,850],1,release,spread,region,clock,lambda p:p[0])
        exact = measure()
        self.assertEqual(exact["target_lag_over_10cm"],24)
        self.assertEqual(exact["visible_progress_m"],.4)
        self.assertEqual(exact["regional"]["behind_over_10_cm"],[24,24])
        self.assertEqual(exact["regional"]["only_display_behind"],[24,24])
        draws[0]["panelTarget"] = draws[1]["panelTarget"] = [0,0,0]
        self.assertEqual(measure()["regional"]["both_behind"],[24,24])
        draws[2]["panelTarget"] = [0,0,0]
        self.assertEqual(measure()["regional"]["only_target_behind"],[24,24])
        wide = measure(spread=2)
        # Both endpoints of the clock range include one step. The interior can include none.
        self.assertEqual(wide["regional"]["applied"],[0,1])
        self.assertEqual(wide["regional"]["progress_m"][0],0)
        self.assertAlmostEqual(wide["regional"]["progress_m"][1],.4)
        self.assertEqual(replay["compare_openings"](wide,exact)["regional"]["applied"],[-1,0])
        with self.assertRaisesRegex(ValueError,"incomplete held"):
            measure(release=801,spread=2)
        with self.assertRaisesRegex(ValueError,"incomplete opening region"):
            measure(clock=(-12,0))
        with self.assertRaisesRegex(ValueError,"unmatched opening"):
            replay["compare_openings"](wide,dict(exact,samples=47))

    def test_pressure_interval_uses_one_offset_and_groups_simultaneous_boundaries(self):
        bounds = replay["aligned_totals"]
        # The first offer enters exactly when the second leaves.
        self.assertEqual(bounds([(0,3),(10,5)],0,10,[-1,1]), [3,5])
        self.assertEqual(bounds([(0,3),(10,5)],0,10,[0,0]), [3,3])
        self.assertEqual(bounds([(1,4),(9,2)],0,10,[-2,2]), [2,6])
        self.assertEqual(bounds([],0,10,[-1,1]), [0,0])
        with self.assertRaisesRegex(ValueError,"invalid pressure"):
            bounds([],0,10,[1,0])

    def test_refill_interval_includes_initial_empty_time_and_excludes_right_endpoint(self):
        interval = replay["refill_interval"]
        rows = [(-5,1,1),(3,1,3),(4,2,3),(5,3,3),(9,3,4),(10,4,4)]
        result = interval(rows,{2:[0,1,2],4:[6,7,8],5:[10]},0,10)
        self.assertEqual(result,dict(initial=0,final=1,admitted=3,applied=2,empty_ms=7,idle_steps=6))
        with self.assertRaisesRegex(ValueError,"incomplete regional"):
            interval(rows,{},0,11)

    def test_pressure_second_counts_visible_holds_and_late_write_settlement(self):
        stamps = [-10,100,400,700,1100]
        displays = [dict(foot=[0,0,0],panelTarget=[.2 if i==1 else 0,0,0],
                         renderer=dict(end=t-(111 if i==2 else 50))) for i,t in enumerate(stamps)]
        identity = dict(connection=1,realm="page",id=2)
        trace = dict(walkDisplays=displays,sendCalls=[
            dict(actor="7",applied="1",pending=24,atUnixMs=t,deferRepeats=True,desiredSize=0,
                 offeredEnd="25" if t==40 else None) for t in (-5,20,40,1010)],
            walkWrites=[dict(**identity,message=2,actor="7",lane="wt-datagram",wireBytes=50,atUnixMs=20)],
            datagramWrites=[dict(**identity,desiredSize=0,settledUnixMs=125)])
        def measure():
            camera = dict(samples=60,ahead_over_10_cm=[0,0],behind_over_10_cm=[1,2],p95_m=[.1,.2])
            return replay["pressure_second"](trace,"7",0,[0,0],stamps,0,[(-1,0,0),(1100,0,0)],{},camera)
        result = measure()
        self.assertEqual(result["writer"],dict(pending_at_restore=[0,0],pending_at_end=[0,0],
                                                calls=[2,2],deferred=[1,1],offers=[1,1],bytes=[50,50],
                                                nonpositive=[1,1],pending_100ms=[1,1]))
        self.assertEqual(result["screen"]["frames"],[3,3])
        self.assertEqual(result["screen"]["render_delay_over_100ms"],[1,1])
        self.assertEqual(result["screen"]["target_lag_over_10cm"],[18,18])
        trial = deepcopy(result)
        trial["writer"]["bytes"] = [20,30]
        trial["region"]["empty_ms"] = 30
        delta = replay["compare_seconds"](result,trial)
        self.assertEqual(delta["writer"]["bytes"],[-30,-20])
        self.assertEqual(delta["region"]["empty_ms"],-970)
        self.assertEqual(delta["screen"]["regional"]["behind_over_10_cm"],[-1,1])
        trial["duration_ms"] = 900
        with self.assertRaisesRegex(ValueError,"unmatched pressure durations"):
            replay["compare_seconds"](result,trial)
        trace["walkWrites"][0]["atUnixMs"] = -1
        trace["datagramWrites"][0]["settledUnixMs"] = 1000
        inherited = measure()["writer"]
        self.assertEqual(inherited["pending_at_restore"],[1,1])
        self.assertEqual(inherited["pending_at_end"],[1,1])
        self.assertEqual(inherited["bytes"],[0,0])
        trace["walkWrites"][0]["atUnixMs"] = 20
        trace["datagramWrites"].clear()
        with self.assertRaisesRegex(ValueError,"missing pressure receipt"):
            measure()

    def test_refill_window_matches_all_commands_and_counts_only_frozen_head_calls(self):
        helpers = runpy.run_path(str(Path(__file__).with_name("summarize-door-admission.py")))
        writes = [dict(first=str(n),last=str(n+23),count=24,actor="7",message=2,wireBytes=300,
                       atUnixMs=0,predictor=dict(generation=1,cycle=i)) for i,n in enumerate((1,25),1)]
        calls = [dict(actor="7",generation=1,cycle=i,applied=str(n),pending=24)
                 for i,n in enumerate((0,24,24,25),1)]
        calls[2].update(deferRepeats=True,offeredEnd="48",desiredSize=0)
        trace = dict(walkWrites=writes,sendCalls=calls)
        fifo = dict.fromkeys(range(1,49),3)
        applied = {i:10+i for i in fifo}
        gateway = [(1,24),(2,48)]

        def measure():
            return replay["refill_window"](trace,"7",fifo,applied,gateway,48,[-.1,.1],helpers,5,24)
        report = measure()
        self.assertEqual(len(report["rows"]),48)
        self.assertEqual(report["rows"][24]["gateway_ms"],[2,2])
        self.assertEqual((report["calls"],report["offered"],report["bytes"],report["deferred"]),(2,1,300,1))
        self.assertEqual(report["empty_ms"],0)
        self.assertEqual(report["next_gateway_from_crossing_ms"],[-32,-32])
        self.assertEqual(report["next_admission_from_crossing_ms"],-31)
        with patch.dict(calls[2], desiredSize=1), self.assertRaisesRegex(ValueError,"wrong frozen"):
            measure()
        gateway.pop()
        with self.assertRaisesRegex(ValueError,"uncovered return input"):
            measure()

    def test_crossing_progress_uses_next_consumed_input_and_ignores_duplicate_callbacks(self):
        foot = [1,0,0]
        ack = dict(accepted=True,seq="4",headSeq="6",admittedThrough="4",feet=foot,
                   drawOrder=dict(ordinal=3),doneUnixMs=12)
        trace = dict(walkDisplays=[dict(ordinal=4)],walkFrames=[[15,16]],
                     acks=[ack,dict(ack,accepted=False,doneUnixMs=25),
                           dict(ack,seq="6",drawOrder=dict(ordinal=8),doneUnixMs=100)])
        regional = [(8,foot,4),(70,foot,5),(75,foot,6)]
        def measure():
            return replay["crossing_progress"](trace,regional,dict(crossing_draw=0,stable_draw=1),
                                               [25,50],[-1,2],.5)
        result = measure()
        self.assertEqual(result["next_input_after_stable_ms"], [17.5,21.5])
        self.assertEqual(result["callback_gap_ms"],88)
        self.assertEqual(result["next_input_to_ack_ms"],[29,32])
        regional.pop(1)
        with self.assertRaisesRegex(ValueError,"missing next regional input"):
            measure()

    def test_live_release_checks_allowance_inactive_draws_and_sustained_match(self):
        test = replay["check_live_release"]
        path = [[x,0,0] for x in (-.2,-.12,.004,.08,.08,.12)]
        score = dict(first=1,last=4,boosted=[2],stable_draw=3,crossing_draw=2)
        draws = [dict(foot=p.copy(),panelRelease=dict(active=1<=i<=4,budget=.124 if i==2 else .1))
                 for i,p in enumerate(path)]
        self.assertEqual(test(draws,path,score,6)["checked"],5)
        with patch.dict(draws[2]["panelRelease"],budget=.25), self.assertRaisesRegex(ValueError,"allowance"):
            test(draws,path,score,6)
        with patch.dict(draws[5]["panelRelease"],active=True), self.assertRaisesRegex(ValueError,"interval"):
            test(draws,path,score,6)
        draws[5]["foot"][0] += .005
        with self.assertRaisesRegex(ValueError,"release foot"):
            test(draws,path,score,6)

    def test_live_projection_checks_every_marker_including_inactive_draws(self):
        check = replay["check_live_release"]
        path = [[x,0,0] for x in (-.2,-.12,-.05,.02,.08)]
        score = dict(first=1,last=3,boosted=[],stable_draw=3,crossing_draw=3,projected_draws=[2])
        draws = [dict(foot=f,panelRelease=dict(active=1<=i<=3,budget=.1,projected=i==2))
                 for i,f in enumerate(path)]
        self.assertEqual(check(draws,path,score,5)["checked"],4)
        for i in [0,2,4]:
            with patch.dict(draws[i]["panelRelease"],projected=i!=2), self.assertRaisesRegex(ValueError,"marker"):
                check(draws,path,score,5)
        del score["projected_draws"]
        with self.assertRaisesRegex(ValueError,"unexpected projection"):
            check(draws,path,score,5)

    def test_opening_uses_rendered_leaf_and_separates_callback_draw_and_presentation(self):
        door = dict(hinge=[0,0,0], size=[2,2,.04], frame_yaw_deg=0, angle_deg=-90)
        closed = [[0,0,0],[0,2,0],[2,0,0],[2,2,0]]
        opened = [[0,0,0],[0,2,0],[0,0,2],[0,2,2]]
        def display(i):
            return dict(foot=[1,0,.32], panelTarget=[1,0,.26 if i == 1 else .32],
                        renderer=dict(start=10*i+1,end=10*i+3,panel=closed if i<2 else opened,
                                      camera=dict(eye=[1,1.65,.32])))
        trace = dict(states=[{}, {}, dict(atUnixMs=-10), dict(atUnixMs=15,open=True),
                             dict(atUnixMs=55,open=False)], walkFrames=[[0,10*i] for i in range(3)],
                     walkDisplays=[display(i) for i in range(3)],
                     acks=[dict(accepted=True,seq="8",atUnixMs=5,doneUnixMs=8)])
        timing = dict(spread_us=500,offset_us=0,
                      presented=[dict(index=i,display_us=(10*i+25)*1000) for i in range(3)])
        resumed = dict(first_draw=dict(index=1),ack=dict(seq=8))
        def measure():
            return replay["opening_transition"](trace,timing,door,resumed,[-1,1],0)
        report = measure()
        gate = replay["require_panel_guard"]
        gate(report)
        self.assertEqual((report["callback_ms"],report["callback_end_to_draw_ms"],report["open_to_draw_ms"]),
                         (3,2,5))
        self.assertEqual(report["draws"][2]["render_end_to_presentation_ms"], [21.5,22.5])
        self.assertEqual(report["draws"][1]["shown_from_open_ms"], [19.5,20.5])
        self.assertAlmostEqual(report["draws"][1]["target_clearance_m"], -.06)
        self.assertAlmostEqual(report["target_step_m"], .06)
        self.assertEqual(report["displayed_step_m"], 0)
        self.assertAlmostEqual(report["draws"][2]["clearance_m"], .68)
        self.assertAlmostEqual(replay["panel_clearance"](door,closed,[2.3,0,.42],False),.2)
        with patch.dict(trace["walkDisplays"][1], panelTarget=[1,0,.32]), self.assertRaisesRegex(ValueError,"no prevented"):
            gate(measure())
        with patch.dict(trace["walkDisplays"][2]["renderer"], panel=closed), self.assertRaisesRegex(ValueError,"rendered leaf"):
            measure()
        with patch.dict(trace["walkDisplays"][1]["renderer"], end=16), self.assertRaisesRegex(ValueError,"ambiguous opening"):
            measure()
        with patch.dict(timing["presented"][2], display_us=34000), self.assertRaisesRegex(ValueError,"opening presentation"):
            measure()
        with patch.dict(trace["walkDisplays"][1], panelTarget=[]), self.assertRaisesRegex(ValueError,"incomplete panel"):
            measure()
        with patch.dict(resumed["first_draw"], index=2):
            self.assertEqual(measure()["draws"][0]["index"], 1)
        trace["walkDisplays"][1]["foot"][2] = .26
        trace["walkDisplays"][1]["renderer"]["camera"]["eye"][2] = .26
        self.assertEqual(measure()["overlaps"], [1])
        with self.assertRaisesRegex(ValueError,"no prevented"):
            gate(measure())

    def test_moving_eviction_requires_a_changed_pair_and_the_same_sequence_at_draw(self):
        authority = {("7", n):(0, tick, "Open", [x,0,0])
                     for n,tick,x in [(18,20,0), (19,21,.02), (20,21,.04), (21,22,.06)]}
        transform = dict(offer=4, tick=21, role="walker", kind=1, certain=True,
                         state="superseded", next_read=2, next_tick=25)
        pose = dict(transform, kind=13, callback="accepted", previous_applied=18, seq=21)
        draw = dict(index=7, latest_ack=dict(seq=21), foot=[.05,0,0], presentation_from_restore_ms=[20,21])
        resumed = dict(ack=dict(seq=21, feet=[.06,0,0]), first_draw=draw)

        def measure():
            return replay["resumed_motion"](dict(rows=[transform, pose]), authority, "7", resumed)

        gate = replay["require_moving_recovery"]
        report = measure()
        gate(report)
        self.assertEqual(report["moving_offers"], [4])
        self.assertEqual(report["matches"][0]["regional_seq"], 20)
        self.assertAlmostEqual(report["matches"][0]["tick_motion_m"], .04)
        self.assertAlmostEqual(report["drawn_from_resumed_m"], .01)
        for row, key, value in [(transform,"state","repeated"), (transform,"next_read",3),
                                (pose,"certain",False), (pose,"callback","ignored"), (draw["latest_ack"],"seq",22)]:
            with patch.dict(row, {key:value}), self.assertRaisesRegex(ValueError, "no moving eviction"):
                gate(measure())
        authority["7",20] = (0,21,"Open",[0,0,0])
        with self.assertRaisesRegex(ValueError, "no moving eviction"):
            gate(measure())
        pose["next_tick"] = 21
        with self.assertRaisesRegex(ValueError, "inconsistent resumed sequence"):
            measure()

    def test_older_components_price_only_available_equal_size_and_roster(self):
        sampler = runpy.run_path(str(Path(__file__).with_name("check-door-datagram-clock.py")))
        base = dict.fromkeys(sampler["COUNTERS"]+sampler["GAUGES"],0)
        timer = [dict(base,before_us=t,after_us=t+100,packetized=count)
                 for t,count in [(2000,0),(3000,1),(5000,3),(9000,3),(11000,4)]]
        path = sampler["PathClock"]([],timer)
        rows = [dict(offered=n,tick=n,bytes=80 if n==3 else 70,send_us=250*n,after_us=250*n+1)
                for n in range(1,5)]
        offers = {(r["tick"],100*r["tick"],r["bytes"]):[r] for r in rows}
        fields = {n:{(7,13):str(n),(7,1):"private"} for n in (1,3,4)}
        fields[2] = {(8,1):"other"}
        reads = [dict(index=i,tick=str(n),preparedUs=str(100*n),bytes=rows[n-1]["bytes"],
                      transforms=["8" if n==2 else "7"]) for i,n in enumerate([2,3,4,1])]
        acks = [dict(actor="7",accepted=True,seq=seq,drawOrder=dict(ordinal=i),
                     packet=dict(tick=reads[i]["tick"],preparedUs=reads[i]["preparedUs"],read=dict(index=i)))
                for i,seq in [(1,21),(2,23)]]
        draws = [dict(ordinal=1),dict(ordinal=2)]
        option = dict(rank=4,evictions=[],constructed_older=[1,2,3])
        target = dict(publication=dict(received=dict(offered=4,read_index=2)),
                      service=[dict(rank=4,wait_ms=[8,10.1])],
                      removal=dict(older_at_space_read=[1,2,3],surviving_paths=[option]))

        def measure():
            return replay["older_components"](target,(rows,offers),fields,reads,dict(walker="7"),acks,path,draws,[25,35][:len(draws)])[0]["rows"]

        first,other,larger = measure()
        recovery = dict(paths=[dict(newly_evicted=[3,4])],
                        reserve_two=[dict(newly_evicted=[],construction_shifts=[dict(offer=4)])])
        replay["older_components"](target,(rows,offers),fields,reads,dict(walker="7"),acks,path,draws,
                                   [25,35],recovery)
        self.assertEqual(recovery["reserve_two"][0]["construction_shifts"][0]["read"]["latest_at_draw"],23)
        self.assertEqual([r["read"]["latest_at_draw"] for r in recovery["paths"][0]["lost_reads"]],[21,23])

        def selection():
            return replay["older_components"](target,(rows,offers),fields,reads,dict(walker="7"),acks,
                                               path,draws,[25,35])[0]["selection"]

        self.assertEqual(set(selection()),{"oldest","newest"})
        with patch.dict(fields,{3:{(8,1):"disjoint"}}):
            self.assertEqual(replay["compatible_ends"](rows[-1],[1,2,3],rows,fields)["guarded"],1)
        with patch.dict(rows[0],tick=4):
            self.assertEqual(selection(),{})
        with patch.dict(rows[-1],after_us=2000):
            self.assertEqual(selection()["newest"]["status"],"unproven at enqueue")
        for i,read in enumerate(reads):
            read["readUnixMs"] = 10*(i+1)
        for n in (1,3,4):
            fields[n][9,1] = str(n)
            next(r for r in reads if int(r["tick"])==n)["transforms"].append("9")
        with patch.dict(rows[2],bytes=70):
            self.assertEqual(replay["compatible_ends"](rows[-1],[3,2,1],rows,fields),dict(oldest=1,newest=3,guarded=3))
        self.assertEqual(selection()["oldest"]["passer_reads"],[
            dict(offer=1,changed=[9],status="no draw"),
            dict(offer=3,changed=[9],status="observed",draw=0,latest=[9],uncertain=[])])
        with patch.dict(reads[2],readUnixMs=25):
            self.assertEqual(selection()["oldest"]["passer_reads"][1]["uncertain"],[9])
        with patch.dict(reads[2],readUnixMs=24):
            self.assertEqual(selection()["oldest"]["passer_reads"][1]["latest"],[])
        for n in (1,3,4):
            del fields[n][9,1]
            next(r for r in reads if int(r["tick"])==n)["transforms"].remove("9")
        self.assertEqual(first["read"]["already_newer"],2)
        self.assertEqual(first["same"],[(7,1)])
        self.assertEqual(first["changed"],[(7,13)])
        self.assertEqual(first["exchange"],dict(earlier_ms=[5.9,9.1],passed_accepted=[21],
                                                passed_latest_at_draw=[21],passed_without_draw=[]))
        with patch.dict(draws[0],ordinal=2):
            self.assertEqual(measure()[0]["exchange"]["passed_latest_at_draw"],[])
        with patch.dict(draws[0],ordinal=0),patch.dict(draws[1],ordinal=0):
            self.assertEqual(measure()[0]["exchange"]["passed_without_draw"],[21])
        self.assertNotIn("private",str(first))
        self.assertEqual(other["absent"],[(8,1)])
        self.assertNotIn("exchange",other)
        self.assertNotIn("exchange",larger)
        with patch.dict(rows[-1],after_us=2000):
            self.assertEqual(measure()[0]["exchange"],"unproven at enqueue")
        with patch.dict(option,evictions=[dict(victim=2)],constructed_older=[1,3]):
            with self.assertRaisesRegex(ValueError,"inconsistent older"):
                measure()
        with patch.dict(acks[-1],accepted=False),self.assertRaisesRegex(ValueError,"unmatched accepted"):
            measure()

    def test_omitting_transform_can_admit_late_value_without_changing_pose(self):
        samples = [dict(tick=n,offered=n-9) for n in range(10,15)]
        offers = {(n,10*n,70):[samples[n-10]] for n in range(10,15)}
        fields = {i+1:{(7,1):v,(7,13):str(i)} for i,v in enumerate("abaaa")}
        reads = [dict(index=i,readUnixMs=10*i,tick=str(n),preparedUs=str(10*n),bytes=70,
                      transforms=["7"]) for i,n in enumerate([10,13,11,14])]
        acks = [dict(actor="7",packet=dict(tick=reads[i]["tick"],preparedUs=reads[i]["preparedUs"],
                    read=dict(index=i))) for i in [0,1,3]]
        refresh = dict(ceiling=dict(offers=[4]),periodic=[dict(offers=[])])
        def measure():
            replay["transform_replay"]((samples,offers),fields,reads,dict(walker="7"),acks,
                                       [5,15,20,25,35],refresh,[dict(offer=n) for n in range(1,6)])
        measure()
        self.assertEqual(refresh["pose_callbacks"],[1,4,5])
        self.assertEqual(refresh["ceiling"]["transform_replay"],dict(extra_late_reads=[2],lagging_draws=2,
                         different_draws=[dict(draw=3,original=4,trial=2)],tied_draws=[2],final_equal=True))
        self.assertEqual(refresh["periodic"][0]["transform_replay"]["different_draws"],[])
        acks.pop()
        with self.assertRaisesRegex(ValueError,"callback order"):
            measure()

    def test_refresh_reprices_state_length_at_varint_boundary(self):
        omitted = replay["omitted_bytes"]
        self.assertEqual(omitted(131,1),2)
        self.assertEqual(omitted(132,1),1)
        self.assertEqual(omitted(129,1),1)
        for size in (130,10):
            with self.assertRaisesRegex(ValueError,"invalid state envelope"):
                omitted(size,9)

    def test_walker_repeats_cross_restore_and_preserve_read_order(self):
        rows = [dict(offered=n,tick=n,bytes=70,before_us=t,after_us=t+1) for n,t in enumerate(
            [10,100,200,300,400,500,1000100],1)]
        fields = {n:{(7,13):"secret" if n < 6 else "new",(7,1):"still",(9,1):str(min(n,4)),
                     (8,1):str(min(n,4))} for n in range(1,8)}
        fields[2] = {(10,1):"sibling"}
        offers = {(n,n*10,70):[r] for n,r in enumerate(rows,1)}
        reads = [dict(index=i,readUnixMs=i*10,tick=str(n),preparedUs=str(n*10),bytes=70,transforms=["7","8","9"])
                 for i,n in enumerate([4,1,5,6])]
        acks = [dict(actor="7",accepted=i==0,seq="22",packet=dict(tick=reads[i]["tick"],
                     preparedUs=reads[i]["preparedUs"],read=dict(index=i))) for i in [0,2]]
        def measure():
            return replay["walker_repeats"]((rows,offers),fields,reads,dict(walker="7",operator="8"),acks,100,[15,35])
        unseen,accepted,ignored,new = result = measure()
        self.assertEqual((unseen["previous"],unseen["read"]),(1,None))
        self.assertEqual((accepted["first"],accepted["previous"],accepted["prior_copy_read"]),(1,3,1))
        self.assertEqual(accepted["passers"]["changed"],[9])
        self.assertEqual(accepted["passers"]["latest"],[9])
        self.assertEqual(unseen["passers"]["status"],"unread")
        self.assertTrue(accepted["pose_repeat"] and accepted["transform_repeat"])
        self.assertFalse(accepted["same_components"])
        self.assertEqual(accepted["read"]["callback"],"accepted")
        self.assertTrue(ignored["same_components"])
        self.assertEqual(ignored["prior_copy_read"],0)
        self.assertEqual(ignored["read"]["callback"],"ignored")
        self.assertEqual(new["read"]["callback"],"absent")
        self.assertFalse(new["pose_repeat"])
        self.assertTrue(new["transform_repeat"])
        self.assertIsNone(new["prior_copy_read"])
        self.assertEqual([r["pair_offset"] for r in result],[1,2,3,0])
        costs = {n:{(7,1):10,(7,13):5,(9,1):20} for n in range(1,8)}
        refresh = replay["walker_refresh"](rows,result,costs,"7",100)
        self.assertEqual(refresh["offered_bytes"],350)
        ceiling = refresh["ceiling"]
        self.assertEqual((ceiling["transform_bytes"],ceiling["pair_bytes"]),(30,45))
        self.assertEqual(ceiling["accepted_removed"],[dict(offer=4,seq=22,next_retained_read=None)])
        even,odd = refresh["periodic"][:2]
        self.assertEqual(even["offers"],[3,5])
        self.assertEqual(even["accepted_removed"],[])
        self.assertEqual(odd["offers"],[4])
        self.assertEqual(odd["accepted_removed"],[dict(offer=4,seq=22,next_retained_read=2)])
        self.assertNotIn("secret",str(result))
        with patch.dict(rows[0],after_us=100),self.assertRaisesRegex(ValueError,"incomplete walker"):
            measure()
        reads.append(dict(reads[0],index=4))
        with self.assertRaisesRegex(ValueError,"duplicate walker"):
            measure()

    def test_fields_use_first_newer_read_and_never_report_fingerprints(self):
        samples = [dict(offered=n, send_us=1000*n, after_us=1000*n+100) for n in (1, 2, 3)]
        offers = {(23, 3000, 100):[samples[2]], (22, 2000, 100):[samples[1]]}
        fields = {1:{(7,1):"original", (7,13):"pose", (9,3):"missing"},
                  2:{(7,1):"original"}, 3:{(7,1):"updated", (7,13):"pose"}}
        reads = [dict(index=i, readUnixMs=10+i, tick=str(t), preparedUs=str(p), bytes=100, transforms=["7"])
                 for i,(t,p) in enumerate([(23,3000), (22,2000)])]
        victims = dict(rows=[dict(offer=1, tick=21, certain=True, before_restore=False, eviction_offers=[2],
                                  visitors=dict(walker=dict(same_tick_read=None, next_read=0)))])

        def measure(acks=()):
            return replay["field_replacements"]((samples,offers), fields, reads, victims, {"walker":"7"}, [-1,1], acks)

        result = measure()
        self.assertEqual([r["state"] for r in result["rows"]], ["superseded", "repeated", "absent"])
        self.assertEqual(result["rows"][0]["next_tick"], 23)
        self.assertNotIn("original", str(result))
        self.assertNotIn("updated", str(result))
        self.assertEqual(result["rows"][1]["callback"], "absent")
        ack = dict(actor="7", accepted=True, seq="19", previousApplied="18",
                   packet=dict(tick="23", preparedUs="3000", read=dict(index=0)))
        self.assertEqual(measure([ack])["rows"][1]["callback"], "accepted")
        ack["accepted"] = False
        ack["previousApplied"] = "19"
        row = measure([ack])["rows"][1]
        self.assertEqual((row["callback"], row["seq"], row["previous_applied"]), ("ignored", 19, 19))
        ack["packet"]["tick"] = "22"
        with self.assertRaisesRegex(ValueError, "unmatched field callback"):
            measure([ack])
        reads[0]["transforms"] = []
        with self.assertRaisesRegex(ValueError, "roster mismatch"):
            measure()
        offers[23,3000,100].append(samples[1])
        with self.assertRaisesRegex(ValueError, "ambiguous component"):
            measure()

    def test_guarded_exchange_tracks_actual_occupants_and_late_loss(self):
        rows = [dict(bytes=70,tick=i) for i in range(1,6)]
        fields = {n:{(7,13):str(n),(7,1):str(n)} for n in range(1,6)}
        exchange = replay["guarded_enqueue"]
        first = exchange((),(1,2),rows,fields,7)
        second = exchange(first,(1,2,3),rows,fields,7)
        self.assertEqual(second,((1,2,1),(2,3,1)))
        # Slot 2 now carries tick 3, not tick 2.
        with patch.dict(rows[3],tick=3):
            self.assertEqual(exchange(second,(2,4),rows,fields,7),second)
        with patch.dict(rows[2],bytes=71):
            self.assertEqual(exchange(first,(1,2,3),rows,fields,7),first)
        with patch.dict(fields,{3:{(7,1):"partial"}}):
            self.assertEqual(exchange(first,(1,2,3,4),rows,fields,7),first)
        with patch.dict(fields,{3:{(8,1):"disjoint"}}):
            self.assertEqual(exchange(first,(1,2,3,4),rows,fields,7)[-1],(2,4,1))
        outcome = replay["guarded_outcome"](second,((1,3),(2,4)))
        self.assertEqual(outcome,dict(swaps=second,reused_by=[3],evictions=2,newly_evicted=[3],saved=[1],
                         changed_evictions=[dict(by=4,original=1,replacement=2),
                                            dict(by=5,original=2,replacement=3)]))
        with self.assertRaisesRegex(ValueError,"broken exchange chain"):
            replay["guarded_outcome"](first+((2,3,2),),())

    def test_reserve_uses_previous_complete_tick_and_all_fragment_charges(self):
        rows = [dict(tick=t,bytes=n) for t,n in [(1,3),(1,5),(3,7),(3,9),(4,1)]]
        self.assertEqual(replay["update_reserves"](rows,2),[None,None,12,12,20])

    def test_exact_reserve_and_construction_shifts(self):
        rows = [dict(offered=i+1,accepted_before=i,bytes=4,tick=i,packetized=count,available=0,
                     before_us=i*1000000,send_us=i*1000000+1,after_us=i*1000000+2,confirmed_read=False)
                for i,count in enumerate([0,0,2,3,4])]
        snaps = {i:dict(head=head,low=0,high=0) for i,head in [(1,0),(2,2),(3,3)]}
        fields = {i:{(7,13):str(i)} for i in range(1,6)}
        obs = [(1100000,1100100,0),(1200000,1200100,1),(1300000,1300100,1),(1400000,1400100,2)]
        def measure(capacity):
            rows[0]["available"] = capacity
            return replay["guarded_recovery"](rows,(rows,snaps,1),obs,1000000,fields,"7")
        result = measure(15)
        self.assertEqual(result["reserve_one"],result["paths"])
        self.assertEqual(result["reserve_two"][0]["swaps"],())
        self.assertEqual(measure(14)["reserve_one"][0]["swaps"],())
        self.assertEqual(measure(20)["reserve_two"],result["paths"])
        self.assertEqual(result["paths"][0]["construction_shifts"],[
            dict(offer=2,from_rank=2,to_rank=1,shift_ms=[99.9,300.1]),
            dict(offer=1,from_rank=1,to_rank=2,shift_ms=[99.9,300.1])])

    def test_construction_shifts_exclude_changed_victims_and_count_chain_once(self):
        moves = replay["construction_shifts"](((1,2,1),(2,3,1)),{1:8,3:9},lambda rank:(0,100))
        self.assertEqual(moves,[dict(offer=1,from_rank=8,to_rank=9,shift_ms=[0,0.1])])

    def test_guarded_recovery_stops_swaps_but_follows_evictions(self):
        rows = [dict(offered=i+1,accepted_before=i,bytes=4,tick=i,packetized=0,available=10 if i==0 else 0,
                     before_us=i*500000,send_us=i*500000+1,after_us=i*500000+2,confirmed_read=False)
                for i in range(9)]
        snaps = {i:dict(head=i-2,low=i-2,high=i-2) for i in range(2,8)}
        fields = {i:{(7,13):str(i)} for i in range(1,10)}
        result = replay["guarded_recovery"](rows,(rows,snaps,1),[],1000000,fields,"7")
        self.assertEqual((result["walker_updates"],result["through_offer"]),(2,6))
        path, = result["paths"]
        self.assertEqual(path["swaps"],((2,3,2),(3,4,2)))
        self.assertEqual(path["reused_by"],[4])
        self.assertEqual(path["evictions"],4)
        self.assertEqual(path["newly_evicted"],[])
        self.assertEqual(path["changed_evictions"][-1],dict(by=6,original=4,replacement=2))

    def test_eviction_orders_exclude_confirmed_reads_and_the_lookahead_offer(self):
        rows = [dict(offered=i+1, accepted_before=i, bytes=4, packetized=count, send_us=10*i,
                     after_us=10*i+1, confirmed_read=False) for i,count in enumerate([0, 0, 0, 0, 1, 1])]
        snaps = {2:dict(head=0, low=0, high=0), 3:dict(head=1, low=0, high=1),
                 4:dict(head=2, low=1, high=1)}
        prefix = rows, snaps, 1
        orders = replay["eviction_orders"]
        self.assertEqual(orders(rows, prefix, [], 10, 2, 3), {((1, 2),)})
        rows[0]["confirmed_read"] = True
        with self.assertRaisesRegex(ValueError, "no compatible FIFO"):
            orders(rows, prefix, [], 10, 2, 3)
        rows[3]["packetized"] = 1
        rows[4]["packetized"] = 2
        rows[5]["packetized"] = 3
        snaps[3] = dict(head=2, low=0, high=1)
        snaps[4] = dict(head=3, low=0, high=1)
        self.assertEqual(orders(rows, prefix, [], 10, 2, 3), {()})
        rows[0]["confirmed_read"] = False
        # Two removals can be two constructions or one eviction followed
        # by construction. The space reading can follow the counter.
        self.assertEqual(orders(rows, prefix, [], 10, 2, 3), {(), ((1, 2),)})
        self.assertEqual(orders(rows, prefix, [(15, 16, 1)], 10, 2, 3), {()})

    def test_pose_wait_accounts_for_older_construction_and_eviction(self):
        rows = [dict(offered=i+1, accepted_before=i, bytes=4, packetized=count, send_us=10*i,
                     available=space, after_us=10*i+1, confirmed_read=False)
                for i,(count,space) in enumerate([(0,11),(0,6),(0,1),(0,1),(2,6),(2,1),(2,1)])]
        snaps = {2:dict(head=0,low=0,high=0),3:dict(head=1,low=1,high=1),
                 4:dict(head=3,low=1,high=1),5:dict(head=3,low=1,high=1)}
        pose = dict(offered=3,receipt="confirmed")
        result = replay["pose_removal"](rows,(rows,snaps,1),[],pose)
        self.assertEqual(result["older_at_space_read"],[1,2])
        self.assertEqual(result["older_bytes"],10)
        self.assertEqual(result["surviving_paths"],[dict(rank=2,evictions=[dict(victim=1,by=3)],
                                                         constructed_older=[2])])

    def test_pose_removal_preserves_ambiguous_eviction_and_bounds_rank(self):
        rows = [dict(offered=i+1, accepted_before=i, bytes=4, packetized=count, send_us=10*i,
                     available=1 if i==1 else 6, after_us=10*i+1, confirmed_read=False)
                for i,count in enumerate([0, 0, 1, 2, 3])]
        snaps = {i:dict(head=0 if i<2 else i, low=0, high=1) for i in range(4)}
        pose = dict(offered=1, receipt="unseen")

        def measure(timer):
            return replay["pose_removal"](rows, (rows,snaps,1), timer, pose)

        ambiguous = measure([])
        self.assertTrue(ambiguous["eviction_possible"])
        self.assertEqual(ambiguous["construction_ranks"], [1])
        self.assertEqual(ambiguous["removed_by_offer"], 3)
        sent = measure([(2,3,0),(7,8,1)])
        self.assertFalse(sent["eviction_possible"])
        self.assertEqual(sent["constructed_us"], [2,8])
        self.assertEqual(sent["queue_ms"], [0.002,0.008])
        dropped = measure([(12,13,0)])
        self.assertEqual(dropped["construction_ranks"], [])
        self.assertNotIn("constructed_us", dropped)
        pose["receipt"] = "later"
        with self.assertRaisesRegex(ValueError, "received evicted"):
            measure([(12,13,0)])

    def test_pose_constructed_immediately_after_enqueue(self):
        rows = [dict(offered=i+1, accepted_before=i, bytes=4, packetized=i, send_us=10*i,
                     available=5, after_us=10*i+1, confirmed_read=True) for i in range(4)]
        snaps = {i:dict(head=i, low=0, high=0) for i in range(3)}
        pose = dict(offered=1, receipt="later")
        result = replay["pose_removal"](rows, (rows,snaps,1), [], pose)
        self.assertEqual(result["construction_ranks"], [1])
        self.assertFalse(result["eviction_possible"])
        del snaps[1], snaps[2]
        with self.assertRaisesRegex(ValueError, "missing pose removal"):
            replay["pose_removal"](rows, (rows,snaps,1), [], pose)

    def test_eviction_coverage_keeps_uncertain_parts_and_uses_first_newer_read(self):
        samples = [dict(offered=i+1, tick=20, prepared_us=1000, send_us=2000+i*1000,
                        after_us=2100+i*1000, part=i+1, bytes=12) for i in range(4)]
        history = [dict(index=i, readUnixMs=10+i, tick=str(t), preparedUs="1000", transforms=actors)
                   for i,(t,actors) in enumerate([(20, ["a"]), (23, ["b"]), (21, ["a","b"])])]
        coverage = replay["eviction_coverage"](samples, {((1,2),), ((1,3),(2,3))}, history,
                                               dict(walker="a", operator="b", other="c"), [-1,1], 2500)
        self.assertEqual(coverage["discarded"], [1,2])
        self.assertEqual((coverage["certain"],coverage["possible"]), (1,2))
        first, second = coverage["rows"]
        self.assertTrue(first["certain"] and first["before_restore"])
        self.assertFalse(second["certain"] or second["before_restore"])
        roles = first["visitors"]
        self.assertEqual(roles["walker"]["same_tick_read"], 0)
        self.assertIsNone(roles["operator"]["same_tick_read"])
        self.assertEqual(roles["operator"]["next_tick"], 23)
        self.assertAlmostEqual(roles["operator"]["from_eviction_ms"][0], 4.9)
        self.assertEqual(roles["operator"]["from_eviction_ms"][1], 8)
        self.assertNotIn("next_read", roles["other"])

    def test_construction_pauses_exclude_sampling_uncertainty_and_singletons(self):
        observations = [(0, 100, 4), (10000, 10100, 4), (40100, 40200, 4),
                        (48000, 48100, 5), (50000, 50100, 6), (80000, 80100, 6)]
        pause = replay["idle_construction"](observations, 0, 90000)
        self.assertEqual(pause, dict(longest_ms=40, over_frame_ms=40, over_frame_count=1))
        self.assertEqual(replay["idle_construction"](observations, 45000, 49000)["longest_ms"], 0)

    def test_fifo_history_separates_discards_and_delivered_records(self):
        rows = [dict(offered=i+1, accepted_before=i, bytes=42, available=space, packetized=counter,
                     confirmed_read=i in (1, 2), send_us=i*10, after_us=i*10+1, tick=i//2, part=i%2+1)
                for i,(space,counter) in enumerate([(210,0),(135,0),(60,0),(60,0),(135,2),(135,3)])]

        fit = runpy.run_path(str(Path(__file__).with_name("summarize-door-admission.py")))["pending_suffix"]
        prefix = replay["queue_prefix"](rows, fit)
        self.assertEqual(prefix[1][2]["high"], 0)
        self.assertEqual(prefix[1][4]["low"], 0)
        self.assertEqual(prefix[1][4]["high"], 1)
        report = replay["fragment_backlog"](rows, prefix, [], rows[2], [35, 40], 5)
        self.assertEqual(report["pending"], 2)
        self.assertEqual(report["older_tick"], 2)
        self.assertEqual(report["before_restore"], 1)
        self.assertEqual(report["discarded_ahead"], [0, 1])
        self.assertEqual(report["constructed_ahead"], [1, 2])
        rows[0]["confirmed_read"] = True
        report = replay["fragment_backlog"](rows, prefix, [], rows[2], [35, 40], 5)
        self.assertEqual(report["discarded_ahead"], [0, 0])
        self.assertEqual(report["constructed_ahead"], [2, 2])
        rows[2]["available"] = 61
        with self.assertRaisesRegex(ValueError, "wrong queued payload"):
            replay["fragment_backlog"](rows, prefix, [], rows[2], [35, 40], 5)

    def test_reader_window_requires_observed_edges(self):
        rows = [dict(before_us=t, packetized=i) for i,t in enumerate([10, 20, 30, 40])]
        snaps = {i:dict(pending=i, low=i, high=i+1) for i in (0, 2, 3)}
        window = replay["reader_window"](rows, snaps, 10, 40)
        self.assertEqual(window, dict(offers=3, exact=2, peak_observed_pending=2, discarded=[1,3], constructed=2))
        with self.assertRaisesRegex(ValueError, "missing reader snapshots"):
            replay["reader_window"](rows, snaps, 20, 40)

    def test_residual_targets_use_the_current_run_and_include_the_deadline(self):
        regional = [(1, .2, 1), (2, 0, 2), (3, .15, 3), (4, .25, 4), (5, .9, 5)]
        deadlines = [(7, 4, True), (8, 5, False)]
        self.assertEqual(list(replay["residual_targets"](regional, deadlines, float)),
                         [(7, 4, True, .25, 3, 4), (8, 5, False, .9, 5, 5)])
        with self.assertRaisesRegex(ValueError, "before regional history"):
            list(replay["residual_targets"](regional, [(1, 0, True)], float))

    def test_residual_bounds_separate_uncertain_deadlines_and_absent_packets(self):
        rows = [dict(certain=True, relative_ms=dict(prepared=[0, 0], read=[-1, 1])),
                dict(certain=False, relative_ms=dict(prepared=[-1, -1], read=[2, 3])),
                dict(certain=True, relative_ms=dict(prepared=[1, 1]))]
        self.assertEqual(replay["deadline_counts"](rows), dict(prepared=[1, 2], read=[0, 1]))
        rows[0]["relative_ms"]["read"] = [5, 4]
        with self.assertRaisesRegex(ValueError, "inverted milestone"):
            replay["deadline_counts"](rows)

    def test_residual_tick_can_coalesce_a_position_beyond_the_sample(self):
        regional = [(1, [0], 1), (2, [.2], 2), (4, [.4], 3)]
        authority = {("a", n):(t, tick, "Open", f) for (t,f,n),tick in zip(regional, [1,2,2])}
        key = (7, 2, "state", 0)
        events = {(key, "offer"):(5100, 5200, 5000), (key, "pop"):(5400, 5400, 5000)}
        result = replay["residual_packets"]([(0, 3, True)], regional, authority, lambda p:p[0],
            dict(acks=[]), "7", "a", events, [], None, None, None, [0,0])
        row, = result["rows"]
        self.assertEqual((row["first_seq"], row["tick_last_seq"]), (2, 3))
        self.assertFalse(row["tick_in_range"])
        self.assertEqual(row["relative_ms"]["prepared"], [2, 2])
        self.assertNotIn("accepted", row["relative_ms"])

    def test_replacement_budget_counts_completed_draws_separately_from_presentations(self):
        frames = [[0, 0, 1], [10, 10, 12], [20, 20, 25], [35, 36, 40]]
        stamps = [5, 15, 34, 51]
        bound = dict(no_added_lag=dict(to_draw=1), critical_sample_ms=30, last_open=2)
        args = frames, stamps, [-1, 1], .5, bound
        windows = replay["replacement_window"]
        self.assertEqual(windows(*args, dict(remaining_m=0)), dict(required_draws=0))
        report = windows(*args, dict(remaining_m=.101))
        self.assertEqual(report["required_draws"], 2)
        first, second = report["candidates"]
        self.assertEqual(first["return_minus_sample_ms"], [-6, -4])
        self.assertEqual(first["present_minus_sample_ms"], [2.5, 5.5])
        self.assertTrue(first["within_opening"])
        self.assertFalse(second["within_opening"])
        self.assertEqual(second["start_minus_sample_ms"], [4, 6])
        stamps[2] = 18
        with self.assertRaisesRegex(ValueError, "replacement timing"):
            windows(*args, dict(remaining_m=.1))

    def test_regional_progress_tracks_steps_through_first_critical_sample(self):
        frames = [[0, 0, 1], [10, 11, 12], [20, 21, 24]]
        regional = [(0, 0, 1), (10, .05, 2), (19, .12, 3), (23, .16, 4),
                    (28, .2, 5), (32, .3, 6), (40, .4, 7)]
        bound = dict(first=1, initial_m=0, critical_sample_ms=32, no_added_lag=dict(to_draw=2, goal_m=.2))
        rows = [dict(draw=1, target_m=.02, reach_m=.02), dict(draw=2, target_m=.3, reach_m=.12)]
        reads = dict(at_preparation=dict(draws=rows, deficit_m=.08), optimistic=dict(deficit_m=.1))
        args = frames, regional, float, bound, reads, 30, [-1, 1], 1
        report = replay["regional_progress"](*args)
        self.assertEqual([p["seq"] for p in report["stages"]["previous"]], [1, 2])
        self.assertEqual([p["seq"] for p in report["stages"]["presented"]], [5, 6])
        self.assertEqual(report["present_to_sample_ms"], [0, 4])
        self.assertAlmostEqual(report["construction_m"], .02)
        self.assertAlmostEqual(report["publication_m"], .03)
        self.assertAlmostEqual(report["remaining_m"], .05)
        bound["critical_sample_ms"] = 40
        with self.assertRaisesRegex(ValueError, "wrong critical sample"):
            replay["regional_progress"](*args)
        bound["critical_sample_ms"] = 32
        rows.pop()
        with self.assertRaisesRegex(ValueError, "incomplete preparation replay"):
            replay["regional_progress"](*args)

    def test_construction_replay_bounds_uncertain_delivery_and_caps_travel(self):
        packet = dict(seq=7, tick=32, prepared_ms=0, constructed_ms=[39, 43],
                      admitted=1, stations=[.02, .04, .06])
        args = ([packet], [[0, 0], [40, 41], [80, 81]], [0, 0, .4], 1, 2, .2, [-1, 1])
        best = replay["construction_reach"](*args, True)
        safe = replay["construction_reach"](*args, False)
        self.assertEqual(best["before_m"], .04)
        self.assertEqual(best["draws"][0]["source"], dict(seq=7, tick=32, steps=1))
        self.assertAlmostEqual(best["deficit_m"], .06)
        self.assertEqual(safe["before_m"], 0)
        self.assertAlmostEqual(safe["deficit_m"], .1)

    def test_construction_replay_cannot_project_after_expiry_or_before_construction(self):
        packet = dict(seq=5, tick=42, prepared_ms=0, constructed_ms=[101, 105],
                      admitted=6, stations=[.01, .03, .05, .07, .09, .11, .13])
        args = ([packet], [[0, 0], [90, 100], [100, 110]], [0, 0, 0], 1, 2, .2, [0, 0])
        best = replay["construction_reach"](*args, True)
        self.assertEqual(best["before_m"], 0)
        self.assertEqual(best["at_m"], .01)
        prepared = replay["construction_reach"](*args, True, at_preparation=True)
        self.assertEqual(prepared["before_m"], .1)
        self.assertEqual(packet["constructed_ms"], [101, 105])
        packet["constructed_ms"] = [98, 99]
        best = replay["construction_reach"](*args, True)
        self.assertEqual(best["draws"][0]["source"]["steps"], 6)
        self.assertEqual(best["before_m"], .1)
        self.assertEqual(best["at_m"], .13)
        packet["constructed_ms"] = [99, 98]
        with self.assertRaisesRegex(ValueError, "invalid construction time"):
            replay["construction_reach"](*args, True)

    def test_packet_window_separates_preparation_construction_and_local_read(self):
        frames = [[0, 1], [10, 11], [20, 21], [35, 36]]
        timing = dict(prepared_us=10000, constructed_us=[13000, 19500])
        read = dict(preparedUs="10000", readUnixMs=23)
        window = replay["packet_window"](frames, 1, 3, timing, read, [-1, 1])
        self.assertEqual(window["prepared"]["draws"], [1, 2])
        self.assertEqual(window["constructed"]["draws"], [0, 1])
        self.assertEqual(window["read"], dict(draws=[0, 0], relative_to_last_ms=[2, 3]))
        with self.assertRaisesRegex(ValueError, "inconsistent packet"):
            replay["packet_window"](frames, 1, 3, timing, dict(read, preparedUs=9000), [-1, 1])

    def test_signed_request_and_clock_bounds(self):
        measure = replay["sender_intervals"]
        result = measure(1000, 2000, [3000, 5000], 2, 8, [-1, 1])
        self.assertEqual(result["prepare_to_pop_ms"], 1)
        self.assertEqual(result["pop_to_construction_ms"], [1, 3])
        self.assertEqual(result["construction_to_request_ms"], [-4, 0])
        self.assertEqual(result["construction_to_read_ms"], [2, 6])
        for bracket in ([1000, 4000], [3000, 2200], [9100, 9200]):
            with self.assertRaises(ValueError):
                measure(1000, 2000, bracket, 2, 8, [-1, 1])

    def test_uncertain_parts_and_discards_preserve_possible_ranks(self):
        bounds = replay["construction_bounds"]
        offers = [dict(accepted_before=i) for i in range(4)]
        candidates = dict(candidate_offers=[3, 4], prior_discards_upper=1, constructed_unix_us=[0, 100])
        counts = [(10, 12, 1), (20, 23, 2), (25, 30, 3), (40, 43, 4)]
        self.assertEqual(bounds(offers, candidates, counts), [10, 43])
        exact = dict(candidates, candidate_offers=[3], prior_discards_upper=0)
        self.assertEqual(bounds(offers, exact, counts), [20, 30])
        with self.assertRaises(ValueError):
            bounds(offers, dict(exact, constructed_unix_us=[31, 40]), counts)

    def test_actor_mapping_uses_gateway_sessions(self):
        fields = runpy.run_path(str(Path(__file__).with_name("check-door-fifo-wait.py")))["FIELDS"]
        lines = ['osage_input_timing: stage="gateway" session=5 actor=108',
                 'osage_input_timing: stage="gateway" session=3 actor=76']
        sessions = dict(operator="5", walker="3")
        with TemporaryDirectory() as folder:
            log = Path(folder)/"region.log"
            log.write_text("\n".join(lines))
            identify = replay["visitor_actors"]
            self.assertEqual(identify(log, sessions, "76", fields), dict(operator="108", walker="76"))
            for changes in (lines[:1], lines+[lines[0].replace("108", "90")],
                            [lines[0].replace("108", "76"), lines[1]]):
                log.write_text("\n".join(changes))
                with self.assertRaises(ValueError):
                    identify(log, sessions, "76", fields)

    def test_mirror_to_reader(self):
        log = """osage_mirror_queue: stage="offer" session=2 lane="state" entity=0 tick=7 prepared_us=1000 before_us=1200 after_us=1300
osage_mirror_queue: stage="pop" session=2 lane="state" entity=0 tick=7 prepared_us=1000 before_us=2000 after_us=2000
osage_datagram_queue: session=2 offered=1 packetized=0 before_us=2200 send_us=2300 after_us=2400 tick=7 prepared_us=1000 bytes=42 failed=false
osage_datagram_clock: session=2 before_us=3300 after_us=3400 packetized=0
osage_datagram_clock: session=2 before_us=4100 after_us=4200 packetized=1
"""
        target = dict(read_index=0, packet_tick=7)
        result = dict(session="2", crossings=[dict(delivery=target)])
        read = dict(index=0, lane="wt-datagram", connection=1, tick="7", preparedUs="1000",
                    bytes=42, requestedUnixMs=12, readUnixMs=15)
        trace = dict(datagramReads=[read], walkWrites=[dict(connection=1)])
        cut = dict(cut_installed_unix_ms=0, cut_removed_unix_ms=1)
        with TemporaryDirectory() as folder:
            path = Path(folder)/"region.log"
            path.write_text(log)
            replay["attach_sender"](result, trace, path, [0, 0], cut)
            self.assertEqual(target["sender_timing"]["constructed_us"], [3300, 4200])
            self.assertEqual(target["sender_timing"]["construction_to_request_ms"], [7.8, 8.7])
            for bad in (log.replace("bytes=42", "bytes=41"), log.replace('stage="pop"', 'stage="lost"'),
                        log.replace("osage_datagram_clock:", "other:")):
                path.write_text(bad)
                with self.assertRaises(ValueError):
                    replay["attach_sender"](result, trace, path, [0, 0], cut)


class ReaderComparison(unittest.TestCase):
    def compare(self, variant="ahead", arms=None, **changes):
        net = dict(transport="webtransport", states_sha256="hash", served_sha256="hash",
                   manifest_sha256="manifest", server_sha256="server", profile="S5",
                   network_helper_sha256="network", launcher_sha256="launcher",
                   s5_profile_sha256="profile", probe_sha256="probe", served_assets=["app"])

        if arms:
            net["walk_admission_hint"] = True

        def read(path):
            if path.name == "door-states.json":
                return dict(browser="Chromium")
            return dict(net, **changes) if path.parent.name == "ahead" else net

        def check(manifest, folder, depth, *, residuals):
            self.assertEqual(residuals, variant == "short")
            report = dict(sender="single", transport="webtransport", reader_depth=depth)
            if arms:
                report["send_buffer"] = dict(arm=arms[int(folder.name == "ahead")])
                report["return_history"] = dict(movement=dict(first_delivery=dict(sender_timing={})))
            return report

        compare = replay["compare"]
        with patch.dict(compare.__globals__, read=read, digest=lambda path: "hash", check=check):
            return compare(None, [Path("serial"), Path("ahead")], variant)

    def test_paced_pair_requires_the_same_full_closed_window(self):
        extract = replay["return_inputs"]
        report = dict(files={"network-trace.json": "trace"}, return_history=dict(last_closed_input=52))
        steps = [dict(seq=i, revision=2, open=False, forward=1, right=0, heading=-3.86, run=False)
                 for i in range(5, 53)]
        with patch.dict(extract.__globals__, read=lambda path:dict(steps=steps), digest=lambda path:"trace"):
            self.assertEqual(extract(Path("control"), report), [[1, 0, -3.86, False]]*48)
            for key, value in (("seq", 8), ("revision", 1), ("open", True), ("forward", -1), ("right", 1)):
                with patch.dict(steps[0], {key:value}), self.assertRaises(ValueError):
                    extract(Path("control"), report)
            steps.pop()
            with self.assertRaises(ValueError):
                extract(Path("control"), report)

    def test_projected_hold_requires_the_walker_clock(self):
        measure = replay["projected_hold"]
        press = dict(opening=3,upAtUnixMs=1300)
        client = dict(normalXZ=[0,1],presses=[{},press],clicks=[dict(revision=3,walkerObservedAtUnixMs=100)])
        self.assertIsNone(measure(client))
        press["minimumOpenMs"] = 1200
        with self.assertRaisesRegex(ValueError,"wrong projected return heading"):
            measure(client)
        press["returnHeading"] = 0
        self.assertEqual(measure(client),1200)
        press["upAtUnixMs"] -= 1
        with self.assertRaisesRegex(ValueError,"short projected"):
            measure(client)
        client["presses"][0]["minimumOpenMs"] = 1200
        with self.assertRaisesRegex(ValueError,"unexpected return"):
            measure(client)

    def test_replay_stages_keep_shared_draws_and_partial_movement_separate(self):
        def batch(n,stationary,latest):
            return dict(seq=48-n,pending=n,next_draw=dict(index=latest,latest_seq=latest),
                work=dict(steps=n,stationary=stationary,reused=0,eligible=max(0,stationary-1),
                          callback_ms=n,read_to_request_ms=n+1))
        stages = replay["replay_stages"]([batch(8,8,42),batch(6,6,42),batch(4,2,44),
                                          batch(2,0,46),batch(0,0,48)])
        self.assertEqual(stages["stationary"],dict(callbacks=2,pending=[8,6],steps=14,eligible=12,
            reused=0,callback_ms=14,read_to_request_ms=16,following_draws=1,superseded=1))
        self.assertEqual(stages["moving"]["pending"],[2])
        self.assertEqual(stages["mixed"]["pending"],[4])

    def test_reuse_matches_equal_suffix_and_fixed_points_only(self):
        def batch(n,eligible,enabled,stationary=None):
            return dict(seq=48-n,pending=n,next_draw=dict(latest_seq=48-n),
                work=dict(steps=n,closed=n,reuse_enabled=enabled,reused=eligible if enabled else 0,
                          eligible=eligible,stationary=n if stationary is None else stationary,
                          callback_ms=1 if enabled else 4,read_to_request_ms=2 if enabled else 5))
        control = [batch(n,n-1,False) for n in (10,8,6,4)]
        trial = [batch(8,7,True),batch(6,0,True),batch(4,3,True,3)]
        trial[0]["next_draw"].update(latest_seq=42,from_callback_ms=[50,51])
        match = replay["matched_replays"]
        self.assertEqual(match(control,trial),[dict(pending=8,eligible=7,callback_ms=[4,1],
            read_to_request_ms=[5,2],superseded=[False,True],callback_to_display_ms=[None,[50,51]])])
        with self.assertRaisesRegex(ValueError,"inconsistent closed replay"):
            match(control,trial+trial)
        with patch.dict(trial[0]["work"],reused=6), self.assertRaisesRegex(ValueError,"inconsistent closed"):
            match(control,trial)
        with patch.dict(trial[0]["next_draw"],latest_seq=39), self.assertRaisesRegex(ValueError,"stale"):
            match(control,trial)

    def test_return_heading_uses_stroll_float_precision(self):
        match = replay["match_strolls"]
        first = [[1, 0, -3.864833794480843, False] for _ in range(48)]
        second = deepcopy(first)
        second[0][2] = -3.8648337944808433
        self.assertGreater(match(first, second), 0)
        second[0][2] += 1e-6
        with self.assertRaisesRegex(ValueError, "different return inputs"):
            match(first, second)

    def test_depths_are_explicit(self):
        visits = self.compare()["visits"]
        self.assertEqual([visits[k]["reader_depth"] for k in ("serial", "ahead")], [1, 8])

    def test_hints_require_separate_serial_control(self):
        with self.assertRaises(ValueError):
            self.compare("admission")
        visits = self.compare("admission", walk_admission_hint=True)["visits"]
        self.assertEqual([visits[k]["reader_depth"] for k in ("serial", "admission")], [1, 1])

    def test_buffer_comparison_needs_measured_capacities(self):
        pair = self.compare("short", arms=("default", "short"))
        self.assertEqual(list(pair["visits"]), ["serial", "short"])
        for arms in (("default", "default"), ("short", "default"), ("short", "short")):
            with self.assertRaises(ValueError):
                self.compare("short", arms=arms)

    def test_unmatched_trials(self):
        for change in (dict(transport="websocket"), dict(server_sha256="other"), dict(private_opening=True),
                       dict(served_assets=["changed"]), dict(states_sha256="other"), dict(walk_admission_hint=True)):
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.compare(**change)


if __name__ == "__main__":
    unittest.main()
