# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Candidate street profiles crossing measured Passy kerbs."""
import itertools
import json
import math

from city_streets import verified
from city_support import EPS, SEAM, reach, windows
from pilot_scene import read_manifest


def load_kerbs(path):
    manifest = read_manifest(path)

    def read(role):
        entry = manifest["files"][role]
        digest = entry["sha256"]
        if len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest) or entry["path"] != f"objects/{digest}.json":
            raise ValueError("invalid kerb object path")
        raw = verified(path.parents[1]/entry["path"],digest)
        if len(raw) != entry["bytes"]:
            raise ValueError("kerb object size mismatch")
        return json.loads(raw)

    route, header = read("route"), read("walkHeader")
    if route.get("passy_kerbs") != "tapered-v1" or route["scene_sha256"] != manifest["files"]["visual"]["sha256"]:
        raise ValueError("expected tapered Passy visit")
    return header["raised_strips"], header["kerb_edges"]


def crossings(line, strips, origin):
    offset = 0.
    for (x,z),(a,b) in itertools.pairwise(line):
        dx,dz = a-x,b-z
        length = math.hypot(dx,dz)
        for strip in strips:
            u,v = strip["start"]
            h,k = strip["end"]
            ex,ez = h-u,k-v
            det = dx*ez-dz*ex
            if not det:
                continue
            t = ((u-x)*ez-(v-z)*ex)/det
            s = ((u-x)*dz-(v-z)*dx)/det
            if not (0 < t < 1 and 0 < s < 1):
                continue
            low,high = strip["base"],strip["top"]
            if abs(high-low-.15)>EPS or abs(strip["width"]-.23)>EPS:
                continue
            before,after = (low,high) if det>0 else (high,low)
            yield offset+t*length,origin+before,origin+after
        offset += length


def stepped_trace(spans, length, hits, gap):
    ordered,links = windows(spans,gap)
    transfers = {}
    for station,start,end in hits:
        entering,leaving = [],[]
        for i,span in enumerate(ordered):
            if span.shape != "collider/passy-avenue":
                continue
            if span.start < station and abs(span.end-station)<=EPS and abs(span.height(station)-start)<=SEAM:
                entering.append(i)
            if span.end > station and abs(span.start-station)<=EPS and abs(span.height(station)-end)<=SEAM:
                leaving.append(i)
        for i,j in itertools.product(entering,leaving):
            links[i].append((j,station,station))
            transfers[i,j] = station
    if not transfers:
        return None
    seeds = [(0.,i,-1) for i,s in enumerate(ordered) if s.start<=gap]
    prefix,witness,parent = reach(ordered,links,seeds)
    if not witness or prefix+gap<length:
        return None
    last = max(parent,key=lambda i:ordered[i].end)
    steps = []
    while last != -1:
        _,prev = parent[last]
        if (prev,last) in transfers:
            steps.append(transfers[prev,last])
        last = prev
    return (witness,steps[::-1]) if steps else None


def rounded_profile(path, strips, edges, *, compact=True):
    """Propose foot heights only. Independent continuous sweeps check the chords."""
    radius = .30
    segments = []
    for record in [*strips,*edges]:
        a,b = record["start"], record["end"]
        x,z = a[0],a[-1]
        dx,dz = b[0]-x,b[-1]-z
        length = math.hypot(dx,dz)
        if len(a)==3:
            h,grade = a[1],(b[1]-a[1])/length
        else:
            h,grade = record["top"],0.
        segments.append((x,z,dx/length,dz/length,length,record.get("width",0.),h,grade))

    def foot(point):
        station,x,y,z = point
        height = y
        for a,b,u,v,length,width,h,grade in segments:
            along = (x-a)*u+(z-b)*v
            if along < -radius or along > length+radius:
                continue
            across = (x-a)*v-(z-b)*u
            square = radius**2-max(0.,-across,across-width)**2
            if square < 0:
                continue
            at = min(length,max(0.,along+grade*math.sqrt(square)/math.hypot(1.,grade)))
            remaining = square-(along-at)**2
            if remaining>=0:
                contact = h+grade*at+math.sqrt(remaining)-radius
                if contact <= y+.17:
                    height = max(height,contact)
        return [station,x,height,z]

    result = [foot(path[0])]
    for a,b in itertools.pairwise(path):
        count = max(1,math.ceil((b[0]-a[0])/.02))
        # Within this single affine span, unraised samples lie on the
        # input chord. Keep each boundary of a lifted run exactly.
        samples = [result[-1]]
        keep = {0,count}
        if result[-1][2] != a[2]:
            keep.add(1)
        for i in range(1,count+1):
            raw = b if i==count else [x+(y-x)*i/count for x,y in zip(a,b)]
            p = foot(raw)
            samples.append(p)
            if p[2] != raw[2]:
                keep.update((i-1,i,i+1))
        for i,p in enumerate(samples[1:],1):
            if (not compact or i in keep) and p != result[-1]:
                result.append(p)
    return result
