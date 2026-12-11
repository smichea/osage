#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Replay the absolute/reduced/reduced/absolute 32-pedestrian Chromium campaign."""
import argparse
from collections import Counter, defaultdict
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


def draw_census(raw):
    """Partition actual WebGL submissions for each frame, including multipass materials."""
    sources = raw["sources"]
    counts, triangles, callback_deltas = [], [], []
    materials = defaultdict(set)
    geometries = defaultdict(set)
    for frame in raw["rows"]:
        frame_calls, frame_triangles = Counter(), Counter()
        actor_triangles = Counter()
        for key, calls, tris in frame["submissions"]:
            src = sources[key]
            if calls < 1 or tris < 0:
                raise ValueError("invalid WebGL counter delta")
            actor = src["actor"]
            # Material names come from the loaded catalogue. Object paths
            # distinguish static scene meshes which share a material.
            label = ("pedestrian/" + src["mesh"] + "/" + (src["materialName"] or src["materialType"]) if actor is not None
                     else "scene/" + "/".join(src["path"]))
            frame_calls[label] += calls
            frame_triangles[label] += tris
            materials[label].add(src["material"])
            geometries[label].add(src["geometry"])
            if actor is not None:
                actor_triangles[actor] += tris
        if sum(frame_calls.values()) != frame["calls"] or sum(frame_triangles.values()) != frame["triangles"]:
            raise ValueError("WebGL census does not cover the frame")
        if set(actor_triangles) != set(frame["draws"]):
            raise ValueError("pedestrian identities disagree with the independent skin callbacks")
        # onAfterRender counts a mesh callback; grouped geometry and two-sided
        # transparent passes can differ from its estimate of submitted triangles.
        callback_deltas.extend(actor_triangles[actor] - value for actor, value in frame["draws"].items())
        counts.append(frame_calls)
        triangles.append(frame_triangles)
    groups = {}
    for label in sorted(materials):
        calls = [row[label] for row in counts]
        tris = [row[label] for row in triangles]
        groups[label] = dict(calls=[min(calls), max(calls)], triangles=[min(tris), max(tris)],
                             materials=len(materials[label]), geometries=len(geometries[label]))
    return dict(groups=groups, actor_triangle_delta_against_callback=[min(callback_deltas), max(callback_deltas)])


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
        if "sources" in raw:
            triangles = sum(tris for key, _, tris in frame["submissions"] if raw["sources"][key]["actor"] is not None)
        else:
            triangles = sum(frame["draws"].values())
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
    if "sources" in raw:
        common["draw_census"] = True
        result["draw_census"] = draw_census(raw)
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
    parser.add_argument("--cell", action="store_true", help="reduce one visit, including submission groups if captured")
    args=parser.parse_args()
    result=reduce_cell(args.root)[1] if args.cell else compare(args.root)
    print(json.dumps(result,indent=2,allow_nan=False))
