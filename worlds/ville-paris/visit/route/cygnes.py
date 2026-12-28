# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Dress the archived northern reach of Île aux Cygnes."""
from itertools import pairwise
import json
import math
from pathlib import Path
import subprocess

ALLEE = ("TRONROUT0000000000193966", "TRONROUT0000000000193965", "TRONROUT0000000000195660")
GRASS = (62, 83, 35, 255)
STONE = (119, 105, 78, 255)
SAND = (154, 134, 97, 255)


def triangulate(outline):
    script = """import {ShapeUtils, Vector2} from 'three';
      const points=JSON.parse(process.argv[1]).map(p=>new Vector2(...p));
      console.log(JSON.stringify(ShapeUtils.triangulateShape(points,[])));"""
    return json.loads(subprocess.check_output(
        ["node","--input-type=module","-e",script,"--",json.dumps(outline)], cwd=Path(__file__).parent))


def build(scene, meshes, channel, frame, ring, features, local, world, level, end, canopy=False, *, grade=False, link=False):
    shore = [frame.geographic_to_scene(*p[:2]) for p in ring]
    outline = shore[23:60]
    path = []
    for key in ALLEE:
        line = next(f["geometry"]["coordinates"] for f in features if f["id"] == key)
        segment = [frame.geographic_to_scene(*p[:2]) for p in line]
        if path and path[-1] != segment[0]:
            raise ValueError("disconnected island path")
        path.extend(segment[1:] if path else segment)

    material = len(scene.doc["materials"])
    scene.doc["materials"].append(dict(name="Cygnes kit", doubleSided=True,
        pbrMetallicRoughness=dict(metallicFactor=0,roughnessFactor=.94)))
    points, normals, colors, indices = [], [], [], []

    def face(colour, a, b, c, *rest):
        x,y,z = (q-p for p,q in zip(a,b))
        u,v,w = (q-p for p,q in zip(a,c))
        axis = y*w-z*v, z*u-x*w, x*v-y*u
        size = math.hypot(*axis)
        if size < 1e-8:
            raise ValueError("degenerate island face")
        first = len(points)
        points.extend((a,b,c,*rest))
        colors.extend([colour]*(3+len(rest)))
        normals.extend([tuple(q/size for q in axis)]*(3+len(rest)))
        indices.extend(first+j for j in ((0,1,2,0,2,3) if rest else (0,1,2)))

    def publish(name, extras):
        parts = [(material,points,normals,indices,{"COLOR_0":channel("VEC4",5121,colors)})]
        scene.node(name,parts,dict(name=name,extras=extras))

    # Substitute a new visual ribbon for the straight extension. The
    # original geometry stays in the source prefix for comparison.
    old = next(n for n in scene.doc["nodes"] if n["name"]=="visual/Grenelle-bank")
    bank = meshes[old["mesh"]][0].positions
    rim = [(-80,end)] + [local(*shore[i]) for i in (19,20,21)]
    height = bank[1][1]
    inset = -.3-end
    for (s,t),(u,v) in pairwise(rim):
        face(STONE,world(s,t,level-.2),world(s,t,height),world(u,v,height),world(u,v,level-.2))
        face(SAND,world(s,t,height),world(s,t+inset,height),world(u,v+inset,height),world(u,v,height))
    edge = [(world(s,1000.3,height),world(s,t+inset,height)) for s,t in reversed(rim)]
    edge.extend(zip(bank[2::2],bank[3::2]))
    for (a,b),(c,d) in pairwise(edge):
        face((100,87,68,255),a,c,d,b)
    publish("visual/Cygnes-banks",dict(replaces=old["mesh"],role="visual banks only"))
    # Keep the original node name and index for the bank seam checker.
    scene.doc["scenes"][0]["nodes"].pop()
    old["mesh"] = scene.doc["nodes"].pop()["mesh"]

    points, normals, colors, indices = [], [], [], []
    # Opposite bank, including both cross-section controls near Passy.
    rim = [local(*p) for p in shore[65:77]]
    if grade:
        # The S6 deck is 24.7 m wide. Keep its full footprint clear,
        # then rise back to street datum over six metres on each side.
        for cut in (-18.5, -12.5, 12.5, 18.5):
            i = next(i for i, ((s,_),(u,_)) in enumerate(pairwise(rim)) if s < cut < u)
            (s,t),(u,v) = rim[i:i+2]
            rim.insert(i+1, (cut, t+(v-t)*(cut-s)/(u-s)))

    def ground(s,t,depth):
        along = (31-depth)/6
        if link and abs(s) <= 18.5 and depth in (25,31):
            # Rise along the bridge axis instead of the skewed shoreline.
            along = 1. if depth == 25 else 0.
            depth = t + (260.25 if depth == 25 else 270.25)
        weight = min(1., max(0., (18.5-abs(s))/6)) * min(1., max(0., along))
        return world(s,t-depth,-.82-.34*weight if grade else -.82)

    for (s,t),(u,v) in pairwise(rim):
        face(STONE,world(s,t,level-.2),ground(s,t,0),ground(u,v,0),world(u,v,level-.2))
        for a,b in pairwise((0,25,31,180) if grade else (0,180)):
            p,q,r,h = ground(s,t,a),ground(u,v,a),ground(u,v,b),ground(s,t,b)
            if grade and a == 25 and p[1] != q[1]:
                face(GRASS,p,q,r)
                face(GRASS,p,r,h)
            else:
                face(GRASS,p,q,r,h)
    publish("visual/Passy-bank",dict(role="visual only",waterSource="SURF_EAU0000000000144775"))

    points, normals, colors, indices = [], [], [], []
    y = level+1.23
    for row in triangulate(outline):
        face(GRASS,*[(outline[i][0],y,outline[i][1]) for i in reversed(row)])
    cap_count = len(indices)//3
    for (x,z),(u,v) in pairwise(outline+[outline[0]]):
        face(STONE,(x,level-.2,z),(u,level-.2,v),(u,y,v),(x,y,z))

    # Use one shared cross section at each bend. The path has no authored
    # link to the upper deck and ends at the final surveyed point.
    strips = []
    for i,(x,z) in enumerate(path):
        a,b = path[max(i-1,0)],path[min(i+1,len(path)-1)]
        dx,dz = (q-p for p,q in zip(a,b))
        scale = 2/math.hypot(dx,dz)
        strips.append([(x+k*dz*scale,y+.035,z-k*dx*scale) for k in (-1,1)])
    path_first = len(indices)//3
    for (a,b),(c,d) in pairwise(strips):
        face(SAND,a,c,d,b)

    def tree(x,z,i):
        h = 8.5+2.6*math.sin(1.34*i)**2
        if canopy and i < 8:
            mesh = scene.doc["meshes"][scene.models["broadleaf"]]
            position = mesh["primitives"][0]["attributes"]["POSITION"]
            bounds = scene.doc["accessors"][position]
            foot = bounds["min"][1]
            scale = h / (bounds["max"][1] - foot)
            angle = i * 1.2
            scene.node("broadleaf", (), dict(name=f"visual/Cygnes-tree-{i}",
                       translation=[x, y-foot*scale, z], scale=[scale]*3,
                       rotation=[0, math.sin(angle), 0, math.cos(angle)]))
            return
        for trunk, profile in [(True,[(0,.22),(h*.64,.14)]),
                               (False,[(h*.32,1.3),(h*.52,3.2),(h*.77,2.9),(h*.96,1.6),(h,.25)])]:
            rows = []
            for j,(up,r) in enumerate(profile):
                row = []
                for k in range(8):
                    angle = k*math.pi/4+i*.73
                    radius = r*(1+.16*math.cos(j*2.7+k*4.3+i))
                    row.append((x+radius*math.cos(angle),y+up,z+radius*math.sin(angle)))
                rows.append(row)
            for j,(lo,hi) in enumerate(pairwise(rows)):
                for k in range(8):
                    light = .55+j*.19+.16*math.sin(k*7.2+i)
                    colour = (42,28,17,255) if trunk else tuple(round(c*light) for c in (34,65,17))+(255,)
                    face(colour,lo[k-1],hi[k-1],hi[k],lo[k])
            if not trunk:
                for k in range(1,7):
                    face(colour,rows[-1][0],rows[-1][k+1],rows[-1][k])
                    face(colour,rows[0][0],rows[0][k],rows[0][k+1])

    first_tree = len(indices)//3
    distance, station, count = 0., 25., 0
    for a,b in pairwise(path):
        length = math.dist(a,b)
        dx,dz = ((q-p)/length for p,q in zip(a,b))
        while station < distance+length and station < 674:
            for offset in (-5.35,5.35):
                along = station-distance
                tree(a[0]+dx*along+dz*offset,a[1]+dz*along-dx*offset,count)
                count += 1
            station += 11
        distance += length
    publish("visual/Cygnes",dict(waterSource="SURF_EAU0000000000144775",ring=[23,59],
            capTriangles=cap_count,pathFirst=path_first,axes=list(ALLEE),treesFirst=first_tree,
            trees=count,role="visual only, clipped downstream, illustrative planting"))
