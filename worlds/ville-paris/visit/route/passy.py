# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Append an illustrative avenue on the pinned Passy backdrop."""
import argparse
from bisect import bisect_right
from itertools import pairwise
import json
import math
from pathlib import Path
import struct

from build_riverbank import COOK, WORLD, VisitFrame, collision_shapes, shoreline_controls
from visit_bundle import copy_visit_manifest, encoded, immutable

ACCESS = "87708df3c15dc8fe5350f415d2c2322b1654b6bbb2a0e22d1ce3f2f01235be15"
AVENUE = ("TRONROUT0000000000193961", "TRONROUT0000000000193209",
          "TRONROUT0000000000193204", "TRONROUT0000000000193203",
          "TRONROUT0000002004349712")
EAUX = "TRONROUT0000000000193201"
ROAD, PAINT, CURB = (30,32,34), (214,205,177), (155,142,117)
IRON, GLASS = (14,21,23), (230,210,157)
BASE, DECK, WALK = -.82, -.65, -.50


def axis(frame):
    features = json.loads((WORLD / "visit/reference/block.geojson").read_bytes())["features"]
    lines = {f["id"]: f["geometry"]["coordinates"] for f in features}
    points = []
    for key in AVENUE:
        line = lines[key]
        if points and points[-1] != line[0]:
            raise ValueError("disconnected Passy road")
        points.extend(line[1:] if points else line)
    return [frame.geographic_to_scene(*p) for p in points], points.index(lines[EAUX][0])


def profile(points):
    distances, normals = [0.], []
    for (x,z),(u,v) in pairwise(points):
        length = math.hypot(u-x,v-z)
        if length < .01:
            raise ValueError("short Passy segment")
        normals.append(((v-z)/length,(x-u)/length))
        distances.append(distances[-1]+length)
    joins = [normals[0]]
    for (x,z),(u,v) in pairwise(normals):
        den = 1+x*u+z*v
        if den < 1.8:
            raise ValueError("sharp Passy bend")
        joins.append(((x+u)/den,(z+v)/den))
    joins.append(normals[-1])

    def point(s, offset, y):
        if not 0 <= s <= distances[-1]:
            raise ValueError("outside Passy axis")
        i = min(len(points)-2,bisect_right(distances,s)-1)
        f = (s-distances[i])/(distances[i+1]-distances[i])
        x,z = ((1-f)*(points[i][j]+offset*joins[i][j]) +
               f*(points[i+1][j]+offset*joins[i+1][j]) for j in (0,1))
        return x,y,z
    return distances,point


def side_street(frame, centre, avenue, cuts, quad):
    features = json.loads((WORLD / "visit/reference/block.geojson").read_bytes())["features"]
    line = next(f["geometry"]["coordinates"] for f in features if f["id"]==EAUX)
    points = [frame.geographic_to_scene(*p) for p in line]
    distances,street = profile(points)
    if math.dist(points[0],avenue(centre,0,0)[::2])>.001 or distances[1]<=22:
        raise ValueError("unexpected Rue des Eaux approach")
    # Positive lateral distance here points back along the avenue.
    # Preserve all splits on the common edge, including the dash phase.
    fractions = sorted((centre-d)/4.5 for d in cuts if abs(centre-d)<=4.5)
    stations = [3.6,4.7,6.6,8,9,9.4,11,14,22,*distances[1:]]
    widths = {3.6:4.5,4.7:3.45}

    def edge(s,f,y,extra=0):
        w = widths.get(s,3)*f + extra
        if s==3.6:
            return avenue(centre-w,s,y)
        return street(s,w,y)

    def outer(s,sign,y):
        if s<=8:
            return avenue(centre-6*sign,s,y)
        return street(s,6*sign,y)

    for a,b in pairwise(stations):
        for l,r in pairwise(fractions):
            # Short transverse marking on the approach lane.
            color = PAINT if a==9 and l>=0 else ROAD
            quad(color,edge(a,l,DECK),edge(b,l,DECK),edge(b,r,DECK),edge(a,r,DECK))
        for sign in (-1,1):
            rows = [(edge(s,sign,DECK),edge(s,sign,WALK),edge(s,sign,WALK,.23*sign),
                     outer(s,sign,WALK),outer(s,sign,BASE)) for s in (a,b)]
            for i,color in enumerate((CURB,CURB,(112,102,88),CURB)):
                p,q = rows[0][i:i+2]
                r,t = rows[1][i:i+2]
                if i==3 and a<8:
                    continue
                quad(color,*((p,r,t,q) if sign>0 else (q,t,r,p)))
    # Close the two remaining curb faces towards the avenue.
    for sign in (-1,1):
        a,b = sorted((centre-sign*6,centre-sign*4.5))
        quad(CURB,avenue(a,3.6,DECK),avenue(b,3.6,DECK),
             avenue(b,3.6,WALK),avenue(a,3.6,WALK))


def bridge_approach(approach, avenue, cuts, quad):
    """Match the sloping deck to the oblique avenue without a second asphalt layer."""
    start, finish = 135., 147.
    world, end = approach
    # Positive bridge transverse offsets follow increasing avenue stations.
    # Split the last row wherever the avenue mesh has a vertex.
    bands = [(129., start, -12.35, -6., WALK, (112,102,88)),
             (start, finish, -6., 6., DECK, ROAD),
             (finish, 153., 6., 12.35, WALK, (112,102,88))]
    for a,b,left,right,y,colour in bands:
        def edge(d):
            s = left+(right-left)*(d-a)/(b-a)
            return (world(s,end,-1.14), world(s,end-10,y), avenue(d,-6.6,y))

        for l,r in pairwise(sorted(d for d in cuts if a <= d <= b)):
            p,q,h = edge(l)
            u,v,k = edge(r)
            quad(colour,p,u,v,q)
            quad(colour,q,v,k,h)
            if y == DECK:
                for i,j in pairwise((-6.6,-5.15,-3.83,-3.6)):
                    quad(ROAD,avenue(l,i,y),avenue(r,i,y),avenue(r,j,y),avenue(l,j,y))
    for sign,station in ((-1,start),(1,finish)):
        # Taper the kerb from the level bridge, then meet the cut pavement.
        x = sign*6
        origin = world(x,end,-1.14)
        base = world(x,end-10,DECK)
        top = world(x,end-10,WALK)
        # One triangle at the taper.
        pts = (origin,base,top)
        quad(CURB,*(pts if sign<0 else pts[::-1]))
        sections = [(base,top)] + [(avenue(station,d,DECK),avenue(station,d,WALK))
                                  for d in (-6.6,-5.15,-3.83,-3.6)]
        for (p,q),(u,v) in pairwise(sections):
            pts = (p,u,v,q)
            quad(CURB,*(pts if sign<0 else pts[::-1]))
        # Carry the outside sidewalk down to the bank.
        outer = 129. if sign<0 else 153.
        x = sign*12.35
        sections = [(world(x,end,-1.14),world(x,end,-1.16)),
                    (world(x,end-10,WALK),world(x,end-10,BASE)),
                    (avenue(outer,-6.6,WALK),avenue(outer,-6.6,BASE))]
        for (p,q),(u,v) in pairwise(sections):
            pts = (p,u,v,q)
            quad(CURB,*(pts if sign<0 else pts[::-1]))


def dress(scene, frame, *, branch=False, approach=None):
    points,junction = axis(frame)
    distances,point = profile(points)
    start,end = distances[junction]+8,distances[junction]+12
    length = distances[-1]
    vertices,colors,normals,indices = [],[],[],[]

    def quad(color,a,b,c,d=None):
        x,y,z = (q-p for p,q in zip(a,b))
        u,v,w = (q-p for p,q in zip(a,c if d is None else d))
        n = y*w-z*v,z*u-x*w,x*v-y*u
        size = math.hypot(*n)
        if size < 1e-8:
            raise ValueError("degenerate Passy face")
        first = len(vertices)
        if d is None:
            vertices.extend((a,b,c))
            normals.extend([tuple(t/size for t in n)]*3)
            colors.extend([(*color,255)]*3)
            indices.extend((first,first+1,first+2))
            return
        vertices.extend((a,b,c,d))
        normals.extend([tuple(t/size for t in n)]*4)
        colors.extend([(*color,255)]*4)
        indices.extend(first+j for j in (0,1,2,0,2,3))

    def box(s,w,y,along,across,height,color):
        corners = [(s-along/2,w-across/2),(s+along/2,w-across/2),
                   (s+along/2,w+across/2),(s-along/2,w+across/2)]
        base = [point(a,b,y) for a,b in corners]
        top = [(x,y+height,z) for x,_,z in base]
        quad(color,*top)
        quad(color,*reversed(base))
        for i in range(4):
            quad(color,base[i-1],base[i],top[i],top[i-1])

    # Split the asphalt and its markings at shared boundaries to avoid
    # z-fighting. Preserve the dash phase across all five source features.
    cuts = set(distances+[start-1,start,end,end+1])
    cuts.update(d for k in range(math.ceil(length/8)) for d in (8*k,8*k+3) if d<length)
    centreline = distances[junction]
    if branch:
        cuts.update(centreline+d for d in (-6,-4.5,4.5,6))
    if approach:
        cuts.update((129.,135.,138.5,143.5,147.,153.))
    splits = []
    carriage = len(indices)//3
    for a,b in pairwise(sorted(cuts)):
        crossing = start <= a and b <= end
        edges = [-3.6,-3.38,-3.26,-.07,0,.07,3.26,3.38,3.6]
        if crossing:
            edges = sorted(set(edges+[i*.45 for i in range(-7,8)]))
        for l,r in pairwise(edges):
            centre = abs((l+r)/2)
            white = (3.26<centre<3.38 or (centre<.07 and (a+b)/2%8<3))
            if branch and abs((a+b)/2-centreline)<4.5 and l>3:
                white = False
            if crossing:
                white = int((centre+.000001)/.45)%2==0
            if branch and (b==start or a==end):
                offsets = [i*.45 for i in range(-7,8) if l<i*.45<r]
                if offsets:
                    splits.append((len(indices),len(vertices),b==start,offsets))
            quad(PAINT if white else ROAD,point(a,l,DECK),point(b,l,DECK),
                 point(b,r,DECK),point(a,r,DECK))
    road_vertices = len(vertices)
    # Match the transverse paint boundaries on both sides of the crossing.
    # Fan from the opposite corner and keep each strip's own colour.
    for index,base,before,offsets in reversed(splits):
        origin = base if before else base+2
        chain = [(base+1 if before else base+3)]
        for offset in (offsets if before else reversed(offsets)):
            chain.append(len(vertices))
            vertices.append(point(start if before else end,offset,DECK))
            colors.append(colors[base])
            normals.append(normals[base])
        chain.extend((base+2,base+3) if before else (base,base+1))
        indices[index:index+6] = [i for a,b in pairwise(chain) for i in (origin,a,b)]
    walks = len(indices)//3

    def curb(s):
        return DECK+.015+(WALK-DECK-.015)*min(1,max(start-s,s-end,0))

    for a,b in pairwise(sorted(cuts)):
        for side in (-1,1):
            if branch and side>0 and abs((a+b)/2-centreline)<6:
                continue
            if approach and side<0 and 135 < (a+b)/2 < 147:
                continue
            # Lower the inner edge at the crossing.
            def strip(w,y,h):
                return point(a,w*side,y),point(b,w*side,h)
            rows = [strip(3.6,DECK,DECK),strip(3.6,curb(a),curb(b)),
                    strip(3.83,curb(a),curb(b)),strip(5.15,WALK,WALK),
                    strip(6.6,WALK,WALK),strip(6.6,BASE,BASE)]
            for j,((p,q),(r,s)) in enumerate(pairwise(rows)):
                if approach and side<0 and j==4 and 129 < (a+b)/2 < 153:
                    continue
                color = CURB if j in (0,1,4) else (97,88,75) if j==2 else (112,102,88)
                quad(color,*((p,q,s,r) if side>0 else (r,s,q,p)))
    extra = {}
    if branch:
        extra["roadVertices"] = road_vertices
        extra["branchFirst"] = len(indices)//3
        side_street(frame,centreline,point,cuts,quad)
    if approach:
        extra["approachFirst"] = len(indices)//3
        bridge_approach(approach,point,cuts,quad)
    furniture = len(indices)//3
    for side in (-1,1):
        for d in range(10,math.floor(length)-2,22):
            if (approach and side<0 and 135 < d < 147) or start-3 < d < end+3:
                continue
            box(d,4.35*side,WALK,.32,.32,.65,IRON)
            box(d,4.35*side,WALK+.65,.14,.14,5.65,IRON)
            box(d,3.60*side,WALK+6.18,.13,1.64,.12,IRON)
            box(d,2.88*side,WALK+6.04,.46,.88,.14,GLASS)
        # Static illustrative pedestrian signal facing across the road.
        d = start-1.6 if side<0 else end+1.6
        box(d,4.15*side,WALK,.12,.12,2.56,IRON)
        box(d,4.02*side,WALK+1.73,.41,.26,.81,IRON)
        box(d,3.87*side,WALK+2.18,.21,.04,.22,(214,16,6))
        box(d,3.87*side,WALK+1.85,.21,.04,.22,(5,31,16))

    material = len(scene.doc["materials"])
    scene.doc["materials"].append(dict(name="Passy street",doubleSided=False,
        pbrMetallicRoughness=dict(metallicFactor=0,roughnessFactor=.88)))
    parts = [(material,vertices,normals,indices,{"COLOR_0":COOK["Channel"]("VEC4",5121,colors)})]
    scene.node("visual/Passy-avenue",parts,dict(name="visual/Passy-avenue",
        extras=dict(role="visual only",roads=AVENUE,junction=EAUX,illustrative=True,
                    crossing=[start,end],roadFirst=carriage,walkFirst=walks,postsFirst=furniture,**extra)))


def cook(source,output, *, expected=ACCESS, append=dress):
    manifest = copy_visit_manifest(source,output)
    files = manifest["files"]
    allowed = {"visual","contact","route","door","walkHeader","walkHeights","districtWalkers"}
    if any(k not in allowed and not k.startswith("district/") for k in files):
        raise ValueError("unexpected visit dependency")
    frame = VisitFrame(manifest["frame"])
    shoreline_controls(source,manifest,frame)
    path = output/files["visual"]["path"]
    doc,_,digest = COOK["source"](path)
    if digest != expected:
        raise ValueError("unexpected input visual for Passy")
    scene = COOK["Glb"]([])
    scene.doc = doc
    raw = path.read_bytes()
    scene.bin = bytearray(raw[28+struct.unpack_from("<I",raw,12)[0]:])
    append(scene,frame)
    files["visual"] = immutable(output,"objects",".glb",scene.bytes())
    shapes,new = collision_shapes(output/files["visual"]["path"])
    for role in ("route","contact"):
        data = json.loads((output/files[role]["path"]).read_bytes())
        if data["scene_sha256"]!=digest or new!=files["visual"]["sha256"]:
            raise ValueError("scene binding mismatch")
        if role=="contact" and data["shapes"]!=shapes:
            raise ValueError("Passy must leave contacts intact")
        data["scene_sha256"] = new
        files[role] = immutable(output,"objects",".json",encoded(data))
    return output/immutable(output,"manifests",".json",encoded(manifest))["path"]


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source",type=Path)
    cli.add_argument("output",type=Path)
    args = cli.parse_args()
    print(cook(args.source,args.output))
