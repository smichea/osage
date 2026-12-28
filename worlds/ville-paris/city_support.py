# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Audit grade continuity of surveyed axes against a pinned visit collision mesh."""
import argparse
from collections import defaultdict
import heapq
import itertools
import json
import math
from pathlib import Path
from typing import NamedTuple

from city_index import EDGE, ORIGIN, encode
from city_streets import Streets, verified
from city_surface import BLOCK
from pilot_scene import VisitFrame, read_manifest
from quay_acquisition import deck_spans

FLOORS = {"collider/"+name for name in (
    "road", "quay", "passy-avenue", "passy-frontage", "cygnes", "courtyard-floor")}
EPS = 1e-8
SEAM = .001
SENSITIVITY = 1e-5


class Span(NamedTuple):
    start: float
    end: float
    low_station_y: float
    high_station_y: float
    shape: str
    face: int

    def height(self, station):
        if station <= self.start:
            return self.low_station_y
        if station >= self.end:
            return self.high_station_y
        t = (station-self.start)/(self.end-self.start)
        return self.low_station_y + t*(self.high_station_y-self.low_station_y)


def contact(a,b,gap=EPS):
    """Closed station interval where two affine grades agree within SEAM."""
    lo,hi = max(a.start,b.start),min(a.end,b.end)
    if lo > hi + gap:
        return None
    hi = max(lo,hi)
    u = a.height(lo)-b.height(lo)
    v = a.height(hi)-b.height(hi)
    if max(u,v) < -SEAM or min(u,v) > SEAM:
        return None
    if u == v:
        return lo,hi
    t0,t1 = sorted(((-SEAM-u)/(v-u),(SEAM-u)/(v-u)))
    return lo+max(0.,t0)*(hi-lo),lo+min(1.,t1)*(hi-lo)


def windows(spans, gap):
    ordered = sorted(spans)
    active, links = [], defaultdict(list)
    for i,span in enumerate(ordered):
        active = [j for j in active if ordered[j].end+gap >= span.start]
        for j in active:
            window = contact(ordered[j],span,gap)
            if window is not None:
                links[j].append((i,*window))
                links[i].append((j,*window))
        active.append(i)
    return ordered, links


def trace(spans, length, gap=EPS):
    ordered, links = windows(spans,gap)
    projected, end = 0.,0.
    gaps = []
    for span in ordered:
        if span.start > end + EPS:
            gaps.append([end,span.start])
        projected += max(0.,span.end-max(end,span.start))
        end = max(end,span.end)
    if end + EPS < length:
        gaps.append([end,length])

    seeds = [(0.,i,-1) for i,s in enumerate(ordered) if s.start <= gap]
    prefix, witness, _ = reach(ordered,links,seeds)
    return dict(length_m=length, projected_m=projected, prefix_m=prefix,
                continuous=bool(witness) and prefix+gap >= length, witness=witness, gaps_m=gaps)


def reach(ordered, links, heap):
    # Reaching the same span earlier permits every transfer available later.
    heapq.heapify(heap)
    parent = {}
    last = -1
    while heap:
        station,i,previous = heapq.heappop(heap)
        if i in parent:
            continue
        parent[i] = station,previous
        if last == -1 or ordered[i].end > ordered[last].end:
            last = i
        for j,lo,hi in links[i]:
            if j not in parent and station <= hi:
                heapq.heappush(heap,(max(station,lo),j,i))
    prefix = 0. if last == -1 else ordered[last].end
    witness, exit_at = [],prefix
    while last != -1:
        span = ordered[last]
        enter,last = parent[last]
        witness.append([span.shape,span.face,enter,exit_at,span.height(enter),span.height(exit_at)])
        exit_at = enter
    return prefix, witness[::-1], parent


def longest_fragment(spans):
    """Reuse transfer windows, pruning only starts reached at their first station."""
    ordered, links = windows(spans,EPS)
    dominated = set()
    best = None
    searches = 0
    for i,span in enumerate(ordered):
        if i in dominated:
            continue
        searches += 1
        end, witness, reached = reach(ordered,links,[(span.start,i,-1)])
        for j,(at,_) in reached.items():
            if at <= ordered[j].start:
                dominated.add(j)
        length = end-span.start
        if length > 0 and (best is None or length > best["length_m"]):
            best = dict(start_m=span.start,end_m=end,length_m=length,witness=witness)
    return dict(fragment=best,searches=searches,seeds=len(ordered))



def bins(points):
    xs,zs = zip(*points)
    return itertools.product(range(math.floor(min(xs)/EDGE),math.floor(max(xs)/EDGE)+1),
                             range(math.floor(min(zs)/EDGE),math.floor(max(zs)/EDGE)+1))


class FloorIndex:
    def __init__(self, shapes, origin):
        self.faces = []
        self.bins = defaultdict(list)
        for shape in shapes:
            name = shape["name"]
            if name not in FLOORS:
                continue
            vertices = list(zip(*[iter(shape["positions"])]*3,strict=True))
            for face,ids in enumerate(zip(*[iter(shape["indices"])]*3,strict=True)):
                (x,y,z),(u,h,v),(p,k,q) = (vertices[i] for i in ids)
                det = (u-x)*(q-z)-(p-x)*(v-z)
                if det >= -1e-10:
                    continue
                dx = ((h-y)*(q-z)-(k-y)*(v-z))/det
                dz = ((u-x)*(k-y)-(p-x)*(h-y))/det
                tri = ((x,z),(u,v),(p,q))
                for cell in bins(tri):
                    self.bins[cell].append(len(self.faces))
                self.faces.append((tri,origin+y,dx,dz,name,face))

    def intersections(self, line):
        spans = []
        offset = 0.
        tested = full = 0
        for a,b in itertools.pairwise(line):
            length = math.dist(a,b)
            if not length:
                continue
            full += len(self.faces)
            candidates = {i for cell in bins([a,b]) for i in self.bins.get(cell,())}
            tested += len(candidates)
            for i in candidates:
                tri,y,dx,dz,name,face = self.faces[i]
                intervals = deck_spans(a,b,[tri])
                if not intervals:
                    continue
                (lo,hi), = intervals
                x,z = tri[0]
                base = y + dx*(a[0]-x) + dz*(a[1]-z)
                slope = (dx*(b[0]-a[0])+dz*(b[1]-a[1]))/length
                spans.append(Span(offset+lo,offset+hi,base+slope*lo,base+slope*hi,name,face))
            offset += length
        return spans,offset,tested,full

    def audit(self, line, *, include_profile=False):
        spans,offset,tested,full = self.intersections(line)
        strict = trace(spans,offset)
        relaxed = strict if strict["continuous"] else trace(spans,offset,SENSITIVITY)
        if include_profile:
            strict["profile"] = relaxed["witness"]
        return dict(**strict, tested_faces=tested, full_scan_faces=full, seam_m=SEAM, gap_m=EPS,
                    sensitivity_gap_m=SENSITIVITY, sensitivity_continuous=relaxed["continuous"],
                    sensitivity_prefix_m=relaxed["prefix_m"])


class VisitSupport:
    def __init__(self, path):
        manifest = read_manifest(path)
        self.frame = VisitFrame(manifest["frame"])
        entry = manifest["files"]["contact"]
        digest = entry["sha256"]
        if (len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest)
                or entry["path"] != f"objects/{digest}.json"):
            raise ValueError("invalid contact path")
        raw = verified(path.parents[1]/entry["path"],digest)
        data = json.loads(raw)
        if (len(raw) != entry["bytes"] or data["scene_sha256"] != manifest["files"]["visual"]["sha256"]
                or manifest["frame"]["vertical"] != "NGF-IGN69"):
            raise ValueError("contact frame or scene mismatch")
        self.visit = path.stem
        self.contact = digest
        self.origin = manifest["frame"]["origin_height_m"]
        self.index = FloorIndex(data["shapes"],self.origin)

    def scene_line(self, points):
        return [self.frame.en_to_scene(ORIGIN[0]+x,ORIGIN[1]-z) for x,z in points]

    def audit(self, points):
        line = self.scene_line(points)
        return dict(visit=self.visit,contact=self.contact,**self.index.audit(line))


def inventory(graph, support):
    if graph.header["source"].get("block") != BLOCK:
        raise ValueError("expected the archived street block")
    axes = {}
    for number in range(len(graph.members)):
        for key,line in graph.page(number).items():
            axes[key] = support.audit(line)
    summary = {k:sum(a[k] for a in axes.values()) for k in (
        "length_m","projected_m","tested_faces","full_scan_faces","continuous","sensitivity_continuous")}
    return dict(directory=graph.digest,visit=support.visit,contact=support.contact,
                seam_m=SEAM, floors=sorted(FLOORS), summary=summary,axes=axes)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("streets",type=Path)
    parser.add_argument("manifest",type=Path)
    parser.add_argument("out",type=Path)
    args = parser.parse_args()
    report = inventory(Streets(args.streets),VisitSupport(args.manifest))
    args.out.write_bytes(encode(report))
    print(json.dumps(report["summary"]))


if __name__ == "__main__":
    main()
