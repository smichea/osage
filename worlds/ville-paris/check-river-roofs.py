#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare exported Grenelle roof triangles with equal-budget uniform subdivision."""
from collections import Counter
import json
import math
from pathlib import Path
import random
import runpy
import sys

from pilot_scene import read_manifest

source = runpy.run_path(str(Path(__file__).with_name("cook-pages.py")))["source"]


def edges(tris):
    directed = Counter((a,b) for t in tris for a,b in zip(t,t[1:]+t[:1]))
    if max(directed.values()) > 1:
        raise ValueError("two faces traverse a shared edge in the same direction")
    counts = Counter(tuple(sorted(pair)) for pair in directed)
    if max(counts.values()) > 2:
        raise ValueError("non-manifold roof")
    return {pair for pair,n in counts.items() if n == 1}


def area(a,b,c):
    return ((b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]))*.5


def uniform(triangles):
    def mid(a,b):
        return tuple((x+y)*.5 for x,y in zip(a,b))
    for a,b,c in triangles:
        p,q,r = mid(a,b),mid(b,c),mid(c,a)
        yield from ((a,p,r),(p,b,q),(r,q,c),(p,q,r))


def lookup(tris, p):
    for index,(a,b,c) in enumerate(tris):
        size = area(a,b,c)
        u,v,w = area(p,b,c)/size, area(a,p,c)/size, area(a,b,p)/size
        if min(u,v,w) >= -1e-6:
            return u*a[1]+v*b[1]+w*c[1], index, (u,v,w)
    raise ValueError(f"gap in roof at {p}")


def check(before, after):
    old, new = (read_manifest(p)["files"]["visual"] for p in (before,after))
    doc, meshes, digest = source(after.parents[1]/new["path"])
    base, original, old_digest = source(before.parents[1]/old["path"])
    if old_digest != old["sha256"] or digest != new["sha256"] or meshes[:len(original)] != original:
        raise ValueError("unverified roof comparison")
    if doc["nodes"][:-1] != base["nodes"]:
        raise ValueError("changed base scene")
    nodes = {n["name"]:n for n in doc["nodes"]}
    names = {p["sourceId"] for p in nodes["visual/Grenelle-frontages"]["extras"]["panels"]}
    roof = nodes["visual/Grenelle-roofs"]
    part, = meshes[roof["mesh"]]
    records = roof["extras"]["records"]
    if {r["sourceId"] for r in records} != names or len(records) != len(names):
        raise ValueError("roof inventory differs from frontages")
    rng = random.Random(294)
    errors = [0.,0.]
    angles = [0.,0.]
    total = samples = reference_count = adaptive_count = rims = 0
    worst = 0.
    for record in records:
        node = nodes["collider/"+record["sourceId"]]
        wall, = meshes[node["mesh"]]
        cap = [tuple(wall.positions[j] for j in wall.indices[i:i+3]) for i in range(0,len(wall.indices),3)
               if wall.normals[wall.indices[i]][1] > .99]
        outline = edges(cap)
        base_y = max(y for _,y,_ in wall.positions)
        commercial = node["extras"]["usage_1"] == "Commercial et services"

        def ideal(p):
            x, _, z = p
            def distance(a,b):
                u,v = b[0]-a[0], b[2]-a[2]
                t = max(0.,min(1.,((x-a[0])*u+(z-a[2])*v)/(u*u+v*v)))
                return math.hypot(x-a[0]-t*u,z-a[2]-t*v)
            d = min(distance(a,b) for a,b in outline)
            return base_y+.16+(0 if commercial else min(1.65*d,1.86+.22*d,3.65))

        start = record["first"]
        if start != adaptive_count+rims:
            raise ValueError("unaccounted roof geometry")
        count = record["count"]
        end = start+count+record["rim"]
        all_faces = [tuple(part.positions[j] for j in part.indices[3*i:3*i+3]) for i in range(start,end)]
        actual = all_faces[:count]
        if edges(all_faces[:-1]) == outline:
            raise ValueError("missing rim negative control passed")
        if edges(all_faces) != outline or any(area(*t)<=0 for t in actual):
            raise ValueError(f"roof edge or orientation mismatch {record}")
        old_area = sum(area(*t) for t in cap)
        if abs(old_area-sum(area(*t) for t in actual)) > .002:
            raise ValueError("projected area mismatch")
        if any(abs(ideal(p)-p[1]) > .001 for t in actual for p in t):
            raise ValueError("roof vertex off profile")
        reference = [tuple((x,ideal((x,y,z)),z) for x,y,z in t) for t in uniform(uniform(cap))]
        reference_count += len(reference)
        adaptive_count += count
        rims += record["rim"]

        for t in cap:
            for _ in range(20):
                u,v = sorted([rng.random(),rng.random()])
                p = tuple(u*a+(v-u)*b+(1-v)*c for a,b,c in zip(*t))
                exact = ideal(p)
                for i, triangles in enumerate((reference,actual)):
                    value, index, weights = lookup(triangles,p)
                    diff = abs(value-exact)
                    errors[i] += area(*t)*diff**2
                worst = max(worst,diff)
                a,b,c = actual[index]
                u,v,w = (j-i for i,j in zip(a,b))
                r,s,k = (j-i for i,j in zip(a,c))
                flat = (v*k-w*s,w*r-u*k,u*s-v*r)
                first = 3*(start+index)
                ns = [part.normals[j] for j in part.indices[first:first+3]]
                shading = [sum(x*y for x,y in zip(row,weights)) for row in zip(*ns)]
                x,_,z = p
                grad = (ideal((x-.002,0,z))-ideal((x+.002,0,z)),.004,
                        ideal((x,0,z-.002))-ideal((x,0,z+.002)))
                for i,n in enumerate((flat,shading)):
                    cos = sum(a*b for a,b in zip(n,grad))/(math.hypot(*n)*math.hypot(*grad))
                    angles[i] += area(*t)*math.degrees(math.acos(max(-1.,min(1.,cos))))
                total += area(*t)
                samples += 1
    rms = [math.sqrt(e/total) for e in errors]
    growth = new["bytes"]-old["bytes"]
    result = dict(flat_degrees=angles[0]/total,shading_degrees=angles[1]/total,
                  buildings=len(records),samples=samples,uniform=reference_count,adaptive=adaptive_count,
                  rims=rims,uniform_rms=rms[0],adaptive_rms=rms[1],worst_m=worst,extra_bytes=growth)
    print(json.dumps(result,indent=2))
    if (angles[1] >= angles[0] or rms[1] >= min(.15,rms[0]) or adaptive_count > reference_count or growth >= 3*1024**2
            or len(part.indices) != 3*(adaptive_count+rims)):
        raise ValueError("roof quality or cost outside target")


if __name__ == "__main__":
    check(*map(Path,sys.argv[1:]))
