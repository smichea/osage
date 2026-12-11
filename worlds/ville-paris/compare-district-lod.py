#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Replay the absolute/reduced/reduced/absolute 32-pedestrian Chromium campaign."""
import argparse
import hashlib
import json
import math
from pathlib import Path


def read(path):
    return json.loads(path.read_bytes())


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()


def quantile(values, ratio):
    return sorted(values)[math.ceil(len(values)*ratio)-1]


def reduce_cell(path):
    raw, pins = read(path/"page.json"), read(path/"inputs.json")
    assert raw["digest"] == pins["manifest"] and raw["count"] == 32 and not raw["audit"]
    assert "/manifests/"+raw["digest"]+".json" in raw["requests"]
    assert sha(path/("normal-"+raw["digest"]+".png")) == raw["screenshotSha256"]
    frames = raw["rows"]
    assert len(frames) == 40
    ids = set(frames[0]["pop"])
    assert len(ids) == 32 and set(raw["drawn"]) == ids
    intervals=[b["at"]-a["at"] for a,b in zip(frames,frames[1:])]
    assert min(intervals)>0
    walkers=[]
    for frame in frames:
        assert set(frame["pop"]) == ids and set(frame["draws"]) == ids
        assert frame["width"]==1280 and frame["height"]==720
        assert all(frame[k]==frames[0][k] for k in ("eye","direction"))
        # The fixed entrance camera sees the whole measured cohort on this course.
        triangles=sum(frame["draws"].values())
        assert 0<triangles<=frame["triangles"]
        walkers.append(triangles)
    gpu=raw["gpu"]
    assert gpu["issued"]+gpu["conflicts"]==(len(frames) if gpu["supported"] else 0)
    samples=gpu["samples"]
    assert len(samples)+gpu["unresolved"]+gpu["disjoint"]==gpu["issued"]
    assert len({s["index"] for s in samples})==len(samples)
    assert all(0<=s["index"]<len(frames) and math.isfinite(s["ms"]) and s["ms"]>=0 for s in samples)
    result=dict(cell=path.name, manifest=raw["digest"], screenshot=raw["screenshotSha256"], receipt=sha(path/"page.json"),
                frames=len(frames), moved=len(raw["moved"]), animated=len(raw["animated"]), drawn=len(raw["drawn"]),
                actor_triangles_min=min(walkers),actor_triangles_max=max(walkers),
                all_triangles_median=quantile([f["triangles"] for f in frames],.5),
                calls_median=quantile([f["calls"] for f in frames],.5),
                interval_p50_ms=quantile(intervals,.5),interval_p95_ms=quantile(intervals,.95),
                submit_p95_ms=quantile([f["submitMs"] for f in frames],.95),
                gpu_p95_ms=quantile([s["ms"] for s in samples],.95) if len(samples)>=30 else None,
                gpu_supported=gpu["supported"],gpu_samples=len(samples),
                unresolved=gpu["unresolved"],disjoint=gpu["disjoint"],conflicts=gpu["conflicts"])
    common=dict(files=pins["files"],chromium=pins["chromium"],renderer=raw["device"],ids=sorted(ids),
                eye=frames[0]["eye"],direction=frames[0]["direction"])
    return common,result


def compare(root):
    common=None
    runs=[]
    for name in ("full-1","reduced-1","reduced-2","full-2"):
        match,row=reduce_cell(root/name)
        if common is not None and common!=match:
            raise ValueError("runtime, camera or population changed in "+name)
        common=match
        runs.append(row)
    a,b,c,d=runs
    assert a["manifest"]==d["manifest"] and b["manifest"]==c["manifest"] and a["manifest"]!=b["manifest"]
    for full,low in ((a,b),(d,c)):
        assert low["actor_triangles_max"] < full["actor_triangles_min"]
    return dict(common=common,runs=runs)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    print(json.dumps(compare(parser.parse_args().root),indent=2,allow_nan=False))
