# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
from hashlib import sha256
import json
from pathlib import Path
import runpy
import tempfile
import unittest

import city_trace

HERE = Path(__file__).parent
audit = runpy.run_path(str(HERE/"check-city-circuit.py"))["audit"]


def pinned(folder, record):
    data = json.dumps(record).encode()
    folder.mkdir(exist_ok=True)
    path = folder/(sha256(data).hexdigest()+".json")
    path.write_bytes(data)
    return path


class CircuitReceipt(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        first, second = "a"*64, "b"*64
        manifests = {k:dict(sha256=pinned(root/k, dict(pages=pages)).stem) for k,pages in (
            ("footprint",[[0,0,1,1,first]]), ("buildings",[dict(sha256=second)]), ("crossing",[]))}
        manifests["streets"] = dict(sha256="c"*64)
        self.inventory = pinned(root,dict(visit="d"*64, manifests=manifests))
        run = dict(route="test",ticks=599,direction="forward",xz=[[0,0]]*600,feet_ign69_m=[1]*600)
        walk = dict(format="osage.paris.walk-trace/2",visit="d"*64,step_s=1/60,
                    footprint=manifests["footprint"]["sha256"],streets="c"*64,runs=[run])
        self.directory = city_trace.publish(json.dumps(walk).encode(),root/"samples")
        block,size = json.loads(self.directory.read_bytes())["runs"][0]["pages"][0]
        sources = {name:sha256((HERE/"visit/route"/name).read_bytes()).hexdigest() for name in
                   ("check-city-circuit.mjs","city-trace.mjs","city-skyline.mjs","content.js")}
        rows = [dict(step=i,run=0,tick=0,state=0,block=block,samples=14400,geometry=85600,cache=0)
                for i in range(-600,432000,600)]
        self.result = dict(format="osage.paris.reader-circuit/1",sources=sources,lap=600,steps=432000,
                           inventory=self.inventory.stem,directory=self.directory.stem,spans=rows,
                           states=[[first],[second]],released=[0]*4,cache=dict(budget=0,peak=0,retained=0,readBytes=1),
                           trace=dict(bytes=size*len(rows),digest=block,resident=14400),
                           atlas=dict(buffers=85600,peakBuffers=100000,pages=1,reads=1,pending=False))

    def test_limit_inclusive(self):
        self.result["spans"][1]["geometry"] += 5000
        self.assertEqual(audit(self.result,self.inventory,self.directory)["max_drift"],.05)

    def test_reject_drift_and_mixed_evidence(self):
        for field,value,reason in [("geometry",90601,"memory drift"),("state",1,"active set"),
                                   ("block","a"*64,"sample span"),("tick",1,"sample span")]:
            with self.subTest(field=field):
                self.result["spans"][1] = dict(self.result["spans"][0],step=0,**{field:value})
                with self.assertRaisesRegex(ValueError,reason):
                    audit(self.result,self.inventory,self.directory)
