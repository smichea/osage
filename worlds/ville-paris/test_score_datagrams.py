# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import runpy
import unittest
from pathlib import Path

MODULE=runpy.run_path(str(Path(__file__).with_name('check-score-datagrams.py')))


class DatagramAudit(unittest.TestCase):
    def test_uncertain_boundaries_subtract_one_header_per_included_event(self):
        events=[(at,dict(datagrams=1,datagram_payload=length)) for at,length in
                [(96,100),(97,21),(103,32),(105,14),(117,17),(123,19),(124,100)]]
        res=MODULE['summarize'](events,100,120,1)
        self.assertEqual(res['datagrams'],[1,5])
        self.assertEqual(res['datagram_payload'],[14,103])
        self.assertEqual(res['volatile_protobuf'],[13,98])
        self.assertNotIn('volatile_protobuf',MODULE['summarize'](events,100,120,None))

    def test_preceding_and_partial_stream_repeats_are_not_new_or_volatile_bytes(self):
        names=['WEBTRANSPORT_SESSION_READY','PACKET_RECEIVED','MESSAGE_FRAME_RECEIVED','STREAM_FRAME_SENT',
               'STREAM_FRAME_RECEIVED','STREAM_FRAME_COALESCED','MESSAGE_FRAME_SENT']
        types={'QUIC_SESSION_'+name:i for i,name in enumerate(names)}
        def event(kind,at,**fields):
            return dict(type=types['QUIC_SESSION_'+kind],time=str(at),source={'id':1},params=fields)
        events=[event(names[0],1,http_datagram_version='Rfc'),event(names[4],10,stream_id=4,offset=0,length=10),
                event(names[4],105,stream_id=4,offset=7,length=7),event(names[2],107,message_length=80),
                event(names[6],109,message_length=45),event(names[4],110,stream_id=0,offset=0,length=200)]
        doc=dict(constants=dict(logEventTypes=types,timeTickOffset=0),events=events)
        _,_,streams,observed=MODULE['trace_sources'](doc)
        self.assertEqual(streams[1],{0,4})
        result=MODULE['summarize'](observed[1],100,120,1)
        self.assertEqual(result['game_stream_payload'],[7,7])
        self.assertEqual(result['game_stream_repeated'],[3,3])
        self.assertEqual(result['game_stream_new'],[4,4])
        self.assertEqual(result['volatile_protobuf'],[79,79])
