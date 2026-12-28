# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import hashlib
import runpy
import tempfile
import unittest
from pathlib import Path

GAPS = runpy.run_path(str(Path(__file__).with_name('check-score-gaps.py')))
STREAM = runpy.run_path(str(Path(__file__).with_name('check-score-stream.py')))


class ShooterTimeline(unittest.TestCase):
    def test_display_writer_requires_matching_component_and_frame(self):
        channel = runpy.run_path(str(Path(__file__).with_name("check-score-channel.py")))
        fields = runpy.run_path(str(Path(__file__).with_name("check-tag-action-clock.py")))["uint_fields"]
        payload = [34,10,8,7,18,6,8,15,18,2,8,3]
        digest = hashlib.sha256(bytes([8,3])).hexdigest()
        text = "\n".join([
            'osage_update_stages: stage="display" tick=3 end_us=100 complete=true',
            f'osage_region_publication: entity=7 tick=3 digest={digest} before_us=120 after_us=122',
            f'osage_publication: session=4 entity=7 kind="change" dispatch=1 digest={digest} '
            'before_us=140 after_us=145 accepted=true',
            f'osage_publication_batch: dispatch=1 entity=7 kind="change" digest={digest} '
            'count=1 synchronous=false received_us=130 locked_us=135 delivered_us=148',
            '1970-01-01T00:00:00.000175Z TRACE drive{id=2}: quinn_proto::connection: blocked by congestion control',
            '1970-01-01T00:00:00.000180Z TRACE drive{id=3}: quinn_proto::connection: blocked by pacing',
        ])
        frame = dict(start=25,end=38,entity="7",payload=payload)
        change = dict(start=25,first_send_ms=.2,role="actor")
        delivery = dict(tick=3,changes=[change])
        writer = dict(entity=7,kind="change",digest=digest,dequeued_us=150,before_us=155,after_us=164,
                      frame_digest=hashlib.sha256(channel["framed"](payload)).hexdigest(),accepted="true")
        socket = dict(writes={("game",25,38):writer})
        with tempfile.TemporaryDirectory() as name:
            cell = Path(name)
            (cell/"server.log").write_text(text)
            def match():
                channel["view_publications"](cell,text,dict(handle=2,session=4),socket,
                                             [dict(viewFrames=[frame])],[dict(delivery=delivery)],fields)
            match()
            result, = delivery["publication"]
            self.assertEqual(result["signals"],dict(congestion_block=1))
            self.assertEqual(result["return_to_construct_us"],36)
            writer["frame_digest"] = digest
            with self.assertRaises(ValueError):
                match()

    def test_display_dispatch_can_overlap_a_producer_return(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-score-channel.py")))["publication_intervals"]
        send = dict(before_us=10,after_us=15)
        batch = dict(received_us=11,locked_us=12,delivered_us=18)
        enqueue = dict(before_us=13,after_us=17,accepted="true")
        write = dict(dequeued_us=14,before_us=16,after_us=21,accepted="true")
        result = measure(7,send,batch,enqueue,write,19)
        self.assertEqual(result["return_to_construct_us"],-2)
        self.assertEqual(result["total_us"],12)
        self.assertEqual(sum(result["elapsed_us"].values()),12)
        self.assertEqual(result["elapsed_us"]["enqueue_to_dequeue"],1)
        for bad in (dict(write,dequeued_us=12),dict(write,accepted="false"),dict(write,after_us=15)):
            with self.assertRaises(ValueError):
                measure(7,send,batch,enqueue,bad,19)
        with self.assertRaises(ValueError):
            measure(7,send,batch,enqueue,write,15)

    def test_view_waits_only_after_all_four_changes_have_arrived(self):
        channel = runpy.run_path(str(Path(__file__).with_name("check-score-channel.py")))
        fields = runpy.run_path(str(Path(__file__).with_name("check-tag-action-clock.py")))["uint_fields"]
        def blob(tag,data):
            return [tag*8+2,len(data),*data]
        frames = []
        off = 20
        for entity in range(1,5):
            display = [8,42,16,1]+(blob(3,[10,0]) if entity!=4 else [])
            component = [8,7,*blob(2,display)]
            payload = blob(4,[8,entity,*blob(2,component)])
            end = off+len(channel["framed"](payload))
            frames.append(dict(entity=str(entity),type=7,lane="game",payload=payload,start=off,end=end,
                               readUnixMs=180,decodedUnixMs=181,callbackUnixMs=182))
            off = end
        row = dict(viewTick=42,viewFrames=frames,sequence=2,startUnixMs=185,ageAtSendMs=3,
                   eyes=[0,1.65,0],otherFeet=[0,0,0],gateAtView=[0,0,0])
        sent = STREAM["StreamRanges"]([(110,[(0,off)])])
        def measure(events,projection=0):
            return channel["view_delivery"](row,dict(last_poll_us=[190000,190001]),100000,sent,
                                            STREAM["StreamRanges"](events),fields,projection)
        events = [(130,[(0,10),(20,off-1)]),(150,[(off-1,off)]),(179,[(10,20)])]
        result = measure(events)
        self.assertEqual(result["prefix_wait_ms"],29)
        self.assertEqual(result["first_gap_offset"],10)
        self.assertEqual(result["gap"],dict(before_view=True,first_send_ms=110,repeated=False,filled_ms=179))
        self.assertEqual(result["capture_to_first_send_ms"],10)
        self.assertEqual(result["callback_to_poll_ms"],[5,11.001])
        self.assertEqual(measure([(130,[(0,off-1)]),(179,[(off-1,off)])])["prefix_wait_ms"],0)
        # Make room for a two-byte projection marker on the target.
        frame = frames[1]
        frame["payload"][1] += 2
        frame["payload"].extend([32,1])
        frame["start"] -= 2
        frames[0]["start"] -= 2
        frames[0]["end"] -= 2
        with self.assertRaisesRegex(ValueError,"projection marker"):
            measure(events)
        with self.assertRaisesRegex(ValueError,"projection marker"):
            measure(events,8)
        measure(events,7)
        frame["payload"][-1] = 0
        with self.assertRaisesRegex(ValueError,"projection marker"):
            measure(events,7)
        del frame["payload"][-2:]
        frame["payload"][1] -= 2
        frame["start"] += 2
        frames[0]["start"] += 2
        frames[0]["end"] += 2
        row["otherFeet"][0] = 1
        with self.assertRaises(ValueError):
            measure(events)
        row["otherFeet"][0] = 0
        row["viewTick"] = 43
        with self.assertRaises(ValueError):
            measure(events)
        row["viewTick"] = 42
        frames[-1]["end"] -= 1
        with self.assertRaises(ValueError):
            measure(events)

    def test_marker_profile_checks_both_queue_snapshots(self):
        profile = runpy.run_path(str(Path(__file__).with_name("check-score-channel.py")))["marker_profile"]
        def queues(n=0):
            return [dict(kind="netem",handle=handle,parent="1:"+handle[0],packets=n,drops=n//50,
                         options=dict(seed=73,delay=dict(delay=.04,jitter=.01,correlation=0),**extra))
                    for handle,extra in [("20:",dict(rate=dict(rate=2500000))),("30:",{}),
                                         ("40:",{"loss-random":dict(loss=.02,correlation=0)})]]
        cell = dict(queues_before=queues(),queues_after=queues(100))
        receipt = dict(profile="S5 netem seed 73",complete=True,score_markers=True,cells=[cell])
        self.assertEqual(profile(receipt),(73,dict(packets=100,drops=2)))
        with self.assertRaises(ValueError):
            profile(dict(receipt,cells=[dict(cell,queues_after=queues())]))
        for bad in (dict(receipt,complete=False),dict(receipt,score_markers=False),
                    dict(receipt,profile="S5 netem seed 42")):
            with self.assertRaises(ValueError):
                profile(bad)
        for phase in ("queues_before","queues_after"):
            for key,value in (("seed",42),("loss-random",dict(loss=.01,correlation=0))):
                cell[phase][-1]["options"][key] = value
                with self.assertRaises(ValueError):
                    profile(receipt)
                cell[phase] = queues(100 if phase=="queues_after" else 0)

    def test_marker_summary_keeps_ambiguous_and_missing_receipts_separate(self):
        summary = runpy.run_path(str(Path(__file__).with_name("check-score-channel.py")))["marker_summary"]
        rows = [dict(original_received=original,received=marker,expired=expired,bytes=65,
                     poll_margin_us=[1,3],modeled_margin_us=[0,2])
                for original,marker,expired in [(None,True,False),(False,False,True),(True,True,False)]]
        report = summary(dict(markers=rows,requests=[{}]*3,stale_marker=dict(expired=True),marker_dispatch={}))
        self.assertEqual((report["ambiguous"],report["both"],report["neither"]),(1,1,1))
        self.assertEqual(report["transport"],dict(early=2,missing=1))
        self.assertEqual(report["modeled"],dict(overlap=2,missing=1))
        self.assertEqual(report["expired_modeled"],dict(missing=1))
        combine = runpy.run_path(str(Path(__file__).with_name("check-score-channel.py")))["combine_markers"]
        cells = [dict(seed=seed,cell=cell,markers=report) for seed,cell in
                 [(73,"control"),(73,"projected"),(42,"projected"),(42,"control")]]
        self.assertEqual(combine(cells)["modeled"],dict(overlap=8,missing=4))
        for bad in (cells[:2]*2,cells[:2]+cells[3:]+cells[2:3],cells[:-1],[dict(cells[0],seed=42),*cells[1:]]):
            with self.assertRaises(ValueError):
                combine(bad)

    def test_datagram_length_is_scoped_to_the_original_packet_and_source(self):
        decode = runpy.run_path(str(Path(__file__).with_name("check-tag-quic.py")))["decode_client_session"]
        names = ["PACKET_RECEIVED","UNAUTHENTICATED_PACKET_HEADER_RECEIVED","ACK_FRAME_RECEIVED",
                 "MESSAGE_FRAME_SENT","PACKET_SENT"]
        def event(kind,source=1,**params):
            return dict(type=kind,source=dict(id=source),time=0,params=params)
        def packet(n):
            return event(4,packet_number=n,sent_time_us=1000*n,transmission_type="NOT_RETRANSMISSION",
                         encryption_level="ENCRYPTION_FORWARD_SECURE")
        events = [event(0,self_address="client",peer_address="gateway"),
                  event(1,header_format="IETF_QUIC_SHORT_HEADER_PACKET"),event(2),
                  event(3,message_length=65),event(3,source=2,message_length=70),packet(11),packet(12)]
        constants = dict(logEventTypes={"QUIC_SESSION_"+k:i for i,k in enumerate(names)},timeTickOffset=0)
        first,second = decode(dict(constants=constants,events=events),1,"gateway")["packets"]
        self.assertEqual(first["datagrams"],[65])
        self.assertNotIn("datagrams",second)

    def test_marker_matches_the_same_connection_and_packet(self):
        channel = runpy.run_path(str(Path(__file__).with_name("check-score-channel.py")))
        prefix = "1970-01-01T00:00:01.100000Z TRACE drive{id=2}:recv{space=Data pn="
        marker = prefix+"11}: quinn_proto::connection: got datagram frame len=65"
        original = prefix+"10}: quinn_proto::connection: got stream frame id=client bidirectional stream 1 offset=5 len=64 fin=false"
        trace = "\n".join([marker,original,marker.replace("id=2","id=3")])
        arrivals = channel["marker_arrivals"](trace,dict(handle=2,start_ms=999,end_ms=1200))
        action = dict(sequence=1,duplicate=False,startUnixMs=1000,endUnixMs=1190,requestFrameBytes=64,
                      marker=dict(sequence=1,startUnixMs=1034,bytes=64))
        req = dict(sequence=1,expired=False,copies=dict(packet=10,interval=(5,69),sent_ms=1001,parts=[]),
                   decision=dict(last_poll_us=[1120000,1120001],enqueue_us=[1100123,1100127]))
        packet = dict(number=11,time=1035,datagrams=[65])
        measure = channel["score_markers"]
        row, = measure([action],[req],[packet],arrivals)
        self.assertEqual(row["poll_margin_us"],[20000,20001])
        self.assertTrue(row["original_received"])
        self.assertEqual(row["original_transit_ms"],[96,102])
        self.assertEqual(channel["marker_dispatch"]([row]),dict(samples=1,range_us=[123,127]))
        self.assertEqual(row["modeled_margin_us"],[19873,19878])
        missing = dict(packet,number=12)
        other = dict(action,sequence=2,marker=dict(action["marker"],sequence=2))
        control = dict(req,sequence=2,copies=None,stale_control=True)
        pair = measure([action,other],[req,control],[packet,missing],arrivals)
        self.assertFalse(pair[1]["received"])
        self.assertNotIn("poll_margin_us",pair[1])
        acks = [(1100,dict(smallest_observed=11,largest_observed=12,missing_packets=[]))]
        with self.assertRaises(ValueError):
            measure([action,other],[req,control],[packet,missing],arrivals,acks)
        for bad in (dict(packet,number=12),dict(packet,time=999),dict(packet,datagrams=[64])):
            with self.assertRaises(ValueError):
                measure([action],[req],[bad],arrivals)
        with self.assertRaises(ValueError):
            measure([action],[dict(req,copies=dict(packet=10,interval=(4,68)))],[packet],arrivals)

    def test_copy_budget_charges_each_attempt_once_and_preserves_poll_ties(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-score-channel.py")))["copy_budget"]
        attempts = [dict(requestFrameBytes=50+i,duplicate=i==2,sequence=i,actionMs=25*i,status=2 if i==4 else 1)
                    for i in range(5)]
        requests = [dict(sequence=i,decision=dict(submit_to_enqueue_ms=[30,40]),
                         copies=dict(parts=[]),expired=False) for i in range(5)]
        requests[1]["decision"]["submit_to_enqueue_ms"] = [70,80]
        requests[3]["copies"] = None
        requests[4].update(expired=True,copies=dict(parts=[1]),decision=dict(submit_to_last_poll_ms=[40,50]))
        report = measure(attempts,requests)
        self.assertEqual(report["extra_framed_bytes"],260)
        self.assertEqual(report["single_sends"],2)
        self.assertEqual(report["timers"][3],dict(steps=3,pending=1,expired=1,framed_bytes=54))
        self.assertEqual(report["timers"][4]["pending"],0)
        missed, = report["missed"]
        self.assertEqual(missed["counts"][0],dict(steps=0,before=0,after=1))
        self.assertEqual(missed["counts"][1],dict(steps=1,before=0,after=2))
        self.assertEqual((missed["earliest_margin_ms"],missed["latest_margin_ms"]),(-40,20))
        with self.assertRaises(ValueError):
            measure(attempts[2:],requests[2:])
        with self.assertRaises(ValueError):
            measure(attempts,requests[::-1])

    def test_last_poll_precedes_eviction_even_when_repeat_is_early(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-score-channel.py")))["repeat_deadline"]
        polls = {106:(1200000,1200002,1204000,200000000),107:(1233000,1233001,1240000,233333333)}
        event = dict(frame_tick="100",tick="107",frame_ns="0",now_ns="233333333",
                     over_window="true",at_capacity="false")
        d = dict(view_tick=100,frame_ns=0,deadline_ns=200000000,capture_unix_us=1000000,
                 gateway_unix_us=1201000,gateway_sent_unix_us=1201010,
                 adjudication_tick=107,reason="view tick expired")
        result = measure(d,1060,1180,polls,event)
        self.assertEqual(result["view_age_at_submit_ms"],[57,63])
        self.assertEqual(result["repeat_to_last_poll_ms"],[17,23.002])
        self.assertEqual(result["repeat_to_eviction_ms"],[50.001,63])
        self.assertEqual(result["gateway_to_last_poll_us"],[-1000,-998])
        self.assertEqual(result["gateway_relative_to_repeat"],"after")
        self.assertEqual(result["last_poll_relative_to_gateway"],"before")
        for repeat,order in ((1198,"overlap"),(1204,"overlap"),(1205,"before")):
            self.assertEqual(measure(d,1060,repeat,polls,event)["gateway_relative_to_repeat"],order)
        timely = dict(d,adjudication_tick=106,reason="",gateway_unix_us=1190000,gateway_sent_unix_us=1190010)
        self.assertEqual(measure(timely,1060,1205,polls,event)["last_poll_relative_to_gateway"],"after")
        self.assertEqual(result["forward_to_last_poll_us"],[-1010,-1008])
        self.assertEqual(measure(d,1060,1205,polls,event)["repeat_to_last_poll_ms"],[-8,-1.998])
        for bad in (dict(event,frame_tick=101),dict(event,at_capacity="true"),dict(event,now_ns=200000000)):
            with self.assertRaises(ValueError):
                measure(d,1060,1180,polls,bad)
        with self.assertRaises(ValueError):
            measure(dict(d,adjudication_tick=106),1060,1180,polls,event)

    def test_history_publication_inside_capture(self):
        phases = runpy.run_path(str(Path(__file__).with_name("check-score-channel.py")))["history_phases"]
        fields = runpy.run_path(str(Path(__file__).with_name("check-tag-action-clock.py")))["fields"]
        polls = {101:(9,10,110,1)}
        history = 'osage_update_stages: stage="history" tick=101 begin_us=12 record_us=15 end_us=101'
        record = ('osage_update_stages: stage="record" tick=101 membership_us=16 slot_us=17 '
                  'read_us=18 save_us=19 created_us=20 flushed_us=24 synced_us=84 '
                  'renamed_us=85 committed_us=100')
        self.assertEqual(phases([],polls,fields),{})
        result = phases([record,history],polls,fields)[101]
        self.assertEqual(sum(result.values()),100)
        self.assertEqual(result["file_sync"],60)
        self.assertEqual(result["directory_sync"],15)
        self.assertEqual(result["record_to_capture"],9)
        for lines in ([history],[record],[record,record,history],
                      [record.replace("synced_us=84","synced_us=23"),history],
                      [record,history.replace("end_us=101","end_us=111")],
                      [record,history.replace("begin_us=12","begin_us=8")]):
            with self.assertRaises(ValueError):
                phases(lines,polls,fields)

    def test_history_overrun_includes_both_request_endpoints(self):
        measure = runpy.run_path(str(Path(__file__).with_name("check-score-channel.py")))["history_overruns"]
        frames = {t:dict(tick=t,lag_us=[10,20],poll_to_capture_us=dict(file_sync=t,directory_sync=1))
                  for t in (33332,33333,33334,33335)}
        requests = [dict(sequence=9,view=33333,decision=dict(tick=33334))]
        rows = measure(frames,requests)["overruns"]
        self.assertEqual([r["sequences"] for r in rows],[[9],[9],[]])
        self.assertEqual(rows[0]["sync_us"],33334)
        self.assertIsNone(rows[0]["next_view_lag_us"])
        later = measure(frames,[dict(sequence=10,view=33335,decision=dict(tick=33335))])
        self.assertEqual(later["overruns"][0]["next_view_lag_us"],[10,20])
        self.assertIsNone(measure({1:{}},requests))
        with self.assertRaises(ValueError):
            measure({1:{},**frames},requests)

    def test_inclusive_publication_and_catch_up(self):
        channel = runpy.run_path(str(Path(__file__).with_name('check-score-channel.py')))
        trace = dict(unix_us=[[102,70000,70010],[103,103330,103340]],
                     late_us=[[102,3332,3344],[103,3329,3342]])
        polls = {101:(70008,70010,90000,1),102:(90000,90001,95000,2),103:(103340,103341,104000,3)}
        frames = channel["release_frames"](trace,polls)
        self.assertEqual(frames[101]["late_us"],[36665,36678])
        self.assertEqual(frames[101]["poll_us"],[0,10])
        same = channel["release_window"](frames,101,102)
        self.assertEqual(same["release_interval_us"],[0,0])
        self.assertEqual(same["lag_reduction_us"],[-5000,-5000])
        self.assertEqual(channel["release_window"](frames,101,103)["lag_reduction_us"],[19320,19340])
        for bad in ([],[[102,3332,3344],[103,0,10]],[[101,0,1],[103,0,1]],[[102,2,1],[103,0,1]]):
            with self.assertRaises(ValueError):
                channel["release_frames"](dict(trace,late_us=bad),polls)
        for bad in ({102:polls[102]}, {**polls,101:(69999,70001,90000,1)},
                    {**polls,104:(110000,110001,110002,4)}):
            with self.assertRaises(ValueError):
                channel["release_frames"](trace,bad)

    def test_only_same_stream_offsets_cover_request_again_before_reply(self):
        copies = runpy.run_path(str(Path(__file__).with_name('check-score-channel.py')))['request_copies']
        packets = [dict(number=i,time=t,ranges=intervals,kind="retry") for i,t,intervals in [
            (1,90,[(10,30)]),(2,100,[(10,30)]),(3,120,[(0,10),(30,40)]),
            (4,140,[(8,20)]),(5,151,[(25,35)]),(6,160,[(19,26)])]]
        self.assertIsNone(copies(packets,[],180))
        self.assertIsNone(copies(packets,[1,2],180))
        partial = copies(packets,[2],151)
        self.assertIsNone(partial["complete_after_ms"])
        self.assertEqual([p["packet"] for p in partial["parts"]],[4,5])
        self.assertEqual(partial["parts"][0]["ranges"],[(10,20)])
        self.assertEqual(copies(packets,[2],160)["complete_after_ms"],60)
        acks = [(200,dict(smallest_observed=4,largest_observed=6,missing_packets=[5]))]
        self.assertIsNone(copies(packets,[2],160,acks)["copy_ack_after_ms"])
        acks.append((210,dict(smallest_observed=5,largest_observed=5,missing_packets=[])))
        self.assertEqual(copies(packets,[2],160,acks)["copy_ack_after_ms"],110)


class ReaderMotion(unittest.TestCase):
    def test_expired_view_keeps_clock_overlap_and_unknown_original(self):
        expired = runpy.run_path(str(Path(__file__).with_name("check-score-channel.py")))["expired_views"]
        decision = dict(window=dict(lag_reduction_us=[-2,4]),enqueue_us=[120,123],last_poll_us=[119,121])
        delivery = dict(publication=[dict(return_to_construct_us=30)],callback_to_poll_ms=[-2,4])
        req = dict(sequence=7,expired=True,decision=decision,delivery=delivery,copies=None)
        marker = dict(sequence=7,expired=True,original_received=None)
        data = dict(requests=[req],markers=[marker])
        row, = expired(data)
        self.assertEqual(row["enqueue_minus_poll_us"],[-1,4])
        self.assertIsNone(row["original_received"])
        self.assertIsNone(row["complete_copy_after_ms"])
        marker["sequence"] = 8
        with self.assertRaisesRegex(ValueError,"unmatched"):
            expired(data)


    def test_compare_shooter_orders_preserves_sign_and_counts_all_attempts(self):
        compare = runpy.run_path(str(Path(__file__).with_name("check-score-channel.py")))["shooter_differences"]
        def sample(seed,enabled,expired,wait):
            return dict(cell="projected" if enabled else "control",seed=seed,expired=expired,
                        shooter=dict(attempts=96+expired,expired_sequences=list(range(expired)),
                                     motion=dict(projected=enabled),state_bytes_s=600 if enabled else 900,
                                     reliable_bytes_s=200,over_5ms=10,return_to_construct_us=dict(p95=wait)))
        rows = [sample(42,False,4,50),sample(42,True,0,20),
                sample(43,True,4,60),sample(43,False,0,40)]
        a,b = [pair["projected_minus_control"] for pair in compare(rows)]
        self.assertEqual((a["state_bytes_s"],b["state_bytes_s"]),(-300,-300))
        self.assertEqual((a["p95_us"],b["p95_us"]),(-30,20))
        self.assertEqual((a["expired_percentage_points"],b["expired_percentage_points"]),(-4,4))
        for bad in (rows[:2]+rows[2:][::-1],rows[:2]+[dict(r,seed=42) for r in rows[2:]],
                    [dict(rows[0],seed=0),dict(rows[1],seed=0),*rows[2:]]):
            with self.assertRaises(ValueError):
                compare(bad)
        rows[0]["shooter"]["attempts"] = 96
        with self.assertRaisesRegex(ValueError,"expiration count"):
            compare(rows)


    def test_waits_use_first_construction_and_include_expirations(self):
        measure = runpy.run_path(str(Path(__file__).with_name('check-score-channel.py')))['shooter_waits']
        summary = dict(duration_ms=2000,shooter_motion=dict(states=9,stateBytes=500,transforms=12),
                       reliable_bytes=dict(a=dict(game=70,independent=30)))
        def attempt(n,delay):
            first = dict(return_to_construct_us=delay,signals=dict(congestion_block=2))
            return dict(sequence=n,expired=n==3,delivery=dict(publication=[first,{}, {}, {}]))
        requests = [attempt(1,-1),attempt(2,5000),attempt(3,6000)]
        result = measure(dict(requests=requests),summary)
        self.assertEqual(result["return_to_construct_us"],dict(p50=5000,p95=6000,max=6000))
        self.assertEqual(result["expired_sequences"],[3])
        self.assertEqual(result["congested_over_5ms"],1)
        self.assertEqual(result["state_bytes_s"],250)
        self.assertEqual(result["reliable_bytes_s"],50)


    def test_projected_shooter_preserves_negotiation_and_measures_original_session(self):
        measure = runpy.run_path(str(Path(__file__).with_name('check-score-channel.py')))['score_motion']
        def edge(n):
            return dict(readers=dict(a=dict(session='1',motion=dict(states=n,stateBytes=30*n,
                        transforms=n,marked=2*n,applied=n))))
        window = dict(projectTarget=False,projectShooter=True,before=edge(2),after=edge(5))
        admitted = [dict(name='a',offerProjection=True,projection=7,sessionId=i) for i in ('1','3')]
        admitted.insert(1,dict(name='b',offerProjection=False,projection=0,sessionId='2'))
        self.assertEqual(measure(window,admitted,'a')['stateBytes'],90)
        window['projectTarget'] = True
        with self.assertRaisesRegex(ValueError,'projection mode'):
            measure(window,admitted,'a')
        window['projectTarget'] = False
        admitted[-1]['projection'] = 8
        with self.assertRaisesRegex(ValueError,'reconnect'):
            measure(window,admitted,'a')


    def test_control_rejects_projection_or_a_reconnected_reader(self):
        measure = runpy.run_path(str(Path(__file__).with_name('check-score-channel.py')))['score_motion']
        def edge(n):
            return dict(readers=dict(b=dict(session='4',motion=dict(states=n,stateBytes=30*n,
                        transforms=n,marked=0,applied=0))))
        window = dict(projectTarget=False,before=edge(0),after=edge(1))
        admitted = [dict(name='b',offerProjection=False,projection=0,sessionId='4')]
        self.assertFalse(measure(window,admitted)['projected'])
        after = window['after']['readers']['b']
        after['motion']['marked'] = 1
        with self.assertRaisesRegex(ValueError,'unverified'):
            measure(window,admitted)
        after['session'] = '5'
        with self.assertRaisesRegex(ValueError,'session changed'):
            measure(window,admitted)

    def test_only_target_projects_and_counters_are_windowed(self):
        measure = runpy.run_path(str(Path(__file__).with_name('check-score-channel.py')))['score_motion']
        def edge(n):
            return dict(readers=dict(b=dict(session='4',motion=dict(states=n,stateBytes=30*n,
                        transforms=n,marked=2*n,applied=n))))
        window = dict(projectTarget=True,before=edge(2),after=edge(5))
        admitted = [dict(name='b',offerProjection=True,projection=12,sessionId='4'),
                    dict(name='a',offerProjection=False,projection=0)]
        self.assertEqual(measure(window,admitted),dict(projected=True,states=3,stateBytes=90,
                         transforms=3,marked=6,applied=3))
        admitted[1]['projection'] = 12
        with self.assertRaisesRegex(ValueError,'negotiation'):
            measure(window,admitted)
        admitted[1]['projection'] = 0
        window['after']['readers']['b']['motion']['applied'] = 2
        with self.assertRaisesRegex(ValueError,'unverified'):
            measure(window,admitted)
        window['after'] = edge(1)
        with self.assertRaisesRegex(ValueError,'invalid motion'):
            measure(window,admitted)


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
