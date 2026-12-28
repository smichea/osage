#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check the placed skyline geometry and bearings independently of the cook."""
import json
import math
from pathlib import Path
import runpy
import sys

import paging_affine
from pilot_scene import read_manifest, VisitFrame

WORLD = Path(__file__).parent
SOURCE = runpy.run_path(str(WORLD / "cook-pages.py"))["source"]


def tangent(lon, lat, dest_lon, dest_lat):
    def ecef(a,b):
        n = 6378137/math.sqrt(1-.0066943799901413165*math.sin(b)**2)
        return (n*math.cos(b)*math.cos(a), n*math.cos(b)*math.sin(a),
                n*(1-.0066943799901413165)*math.sin(b))
    a,b,c,d = map(math.radians,(lon,lat,dest_lon,dest_lat))
    x,y,z = (q-p for p,q in zip(ecef(a,b),ecef(c,d)))
    return (y*math.cos(a)-x*math.sin(a),
            (x*math.cos(a)+y*math.sin(a))*math.sin(b)-z*math.cos(b))


def check(before, after):
    docs = []
    sizes = []
    for path in (before,after):
        manifest = read_manifest(path)
        record = manifest["files"]["visual"]
        doc, meshes, digest = SOURCE(path.parents[1]/record["path"])
        if digest != record["sha256"]:
            raise ValueError("unverified visual")
        docs.append((doc,meshes))
        sizes.append(record["bytes"])
    old, source = docs[0]
    if doc["nodes"][:-2] != old["nodes"] or meshes[:-2] != source:
        raise ValueError("unexpected source changes")
    matrices = paging_affine.world_placements(doc)

    def geometry(name):
        i, = [j for j,n in enumerate(doc["nodes"]) if n["name"] == name]
        part, = meshes[doc["nodes"][i]["mesh"]]
        points = [paging_affine.apply(matrices[i][1],p) for p in part.positions]
        return [tuple(points[j] for j in part.indices[k:k+3]) for k in range(0,len(part.indices),3)]

    tower = geometry("visual/Eiffel")
    land = geometry("visual/Eiffel-bank")
    vertices = {p for tri in tower for p in tri}
    bottom = min(y for _,y,_ in vertices)
    height = max(y for _,y,_ in vertices)-bottom
    base = [(x,z) for x,y,z in vertices if y==bottom]
    width = max(math.dist(a,b) for a in base for b in base)/math.sqrt(2)
    if len(base)!=16 or abs(width-125)>.01 or abs(height-330)>.01:
        raise ValueError("landmark dimensions")

    def supported(p):
        for tri in land:
            if any(abs(q[1]-bottom)>.001 for q in tri):
                continue
            signs = [(b[0]-a[0])*(p[1]-a[2])-(b[2]-a[2])*(p[0]-a[0])
                     for a,b in zip(tri,tri[1:]+tri[:1])]
            if min(signs)>=0 or max(signs)<=0:
                return True
        return False

    if not all(map(supported,base)):
        raise ValueError("foot outside the bank")
    centre = tuple(sum(row)/len(row) for row in zip(*base))
    for level,span in ((57,74),(115,43),(276,18)):
        deck = [(x,z) for x,y,z in vertices if abs(y-bottom-level)<.001]
        if abs(max(math.dist(p,centre) for p in deck)*math.sqrt(2)-span)>.01:
            raise ValueError(f"platform {level}")
    frame = VisitFrame(manifest["frame"])
    reference = tangent(frame.lon,frame.lat,2.294477777777778,48.85829722222222)
    if math.dist(reference,centre)>.1:
        raise ValueError("tower position")
    bridge = json.loads((WORLD/"visit/reference/bridge.geojson").read_bytes())
    corners = bridge["geometry"]["coordinates"][0][:-1]
    midpoint = tuple(sum(row)/len(row) for row in zip(*corners))
    origin = frame.geographic_to_scene(*midpoint)
    route = json.loads((after.parents[1]/manifest["files"]["route"]["path"]).read_bytes())
    bearings = {}
    for key,(x,z) in (("bridge",origin),("spawn",route["route"][0]["xz"])):
        def bearing(p):
            return math.degrees(math.atan2(p[0]-x,z-p[1]))
        diff = abs(bearing(reference)-bearing(centre))
        if diff>.03:
            raise ValueError("incorrect bearing")
        bearings[key]=dict(degrees=bearing(centre),error_deg=diff,distance_m=math.dist((x,z),centre))
    if sizes[1]-sizes[0] >= 3*1024**2:
        raise ValueError("landmark size")
    return dict(height_m=height,base_m=width,centre_xz=centre,tower_faces=len(tower),
                bank_faces=len(land),extra_bytes=sizes[1]-sizes[0],bearings=bearings)


if __name__ == "__main__":
    print(json.dumps(check(*map(Path,sys.argv[1:])),indent=2))
