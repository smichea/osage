# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Fit two illustrative masonry portals to the combined Cygnes and Passy visit."""
import argparse
import json
import math
from pathlib import Path
import struct

from build_riverbank import COOK, collision_shapes
from visit_bundle import copy_visit_manifest, encoded, immutable

SOURCE = "6915baf68ce36b35ff1d06dcda2c2688d62348c10e11898b1f68368d23804c25"
NAME = "collider/cygnes-arch"


def portals(path, route):
    doc, meshes, digest = COOK["source"](path)
    if route["scene_sha256"] != digest:
        raise ValueError("unbound bridge")
    scene = COOK["Glb"]([])
    scene.doc = doc
    raw = path.read_bytes()
    scene.bin = bytearray(raw[28+struct.unpack_from("<I", raw, 12)[0]:])
    nodes = {node["name"]: node["mesh"] for node in doc["nodes"]}
    iron = nodes["visual/viaduct"]
    indices = meshes[iron][0].indices
    # Four pairs of Y frames, each column and its two diagonal braces.
    retained = [(k,) for tri in zip(*[iter(indices)]*3, strict=True)
                if not 5472 <= min(tri) < 6048 for k in tri]
    if len(indices)-len(retained) != 288*3:
        raise ValueError("unexpected iron frame layout")
    doc["meshes"][iron]["primitives"][0]["indices"] = scene.accessor(retained, "I", "SCALAR", 5125)
    rail = meshes[nodes["visual/Cygnes-rail"]][0].positions
    u, v = route["bridge_direction_xz"]
    ox, oy, oz = [(a+b)/2 for a, b in zip(rail[48], rail[72])]
    # The outer edge of the road lies 12.35 m from its centre line.
    def world(x, y, z):
        return ox+x*u-(z-12.35)*v, oy+y, oz+x*v+(z-12.35)*u

    points, normals, triangles, colours, barriers = [], [], [], [], []

    uv = []

    def face(corners, tone):
        a,b,c,_ = corners
        x,y,z = (q-p for p,q in zip(a,b))
        i,j,k = (q-p for p,q in zip(a,c))
        normal = (y*k-z*j, z*i-x*k, x*j-y*i)
        length = math.hypot(*normal)
        if length < 1e-8:
            raise ValueError("degenerate arch quad")
        start = len(points)
        points.extend(corners)
        uv.extend([(.01,.01)]*4)
        normals.extend([tuple(t/length for t in normal)]*4)
        colours.extend([(tone,tone,tone,255)]*4)
        triangles.extend(start+t for t in (0,1,2,0,2,3))

    def prism(outline, back, front, tone):
        low, high = [[world(x,y,z) for x,y in outline] for z in (back,front)]
        face(low[::-1],tone)
        face(high,tone)
        for i in range(4):
            face([low[i-1],low[i],high[i],high[i-1]],tone-12)

    def box(left,right,base,top,back,front,tone):
        prism([(left,base),(right,base),(right,top),(left,top)],back,front,tone)

    for side in (-1,1):
        def span(depth):
            return 3.25*side-depth/2, 3.25*side+depth/2

        # Outside the 7.6 m wide rail slab, starting at its soffit.
        def rim(depth):
            return tuple(sorted((side*3.805,side*(3.25+depth/2))))

        for sign in (-1,1):
            x = sign*8.4
            left, right = x-1.8, x+1.8
            px,_,pz = world(left,0,3.25*side)
            barriers.append(dict(start=[px,pz], width=3.6, depth=2,
                                 yaw_deg=math.degrees(math.atan2(-v,u))))
            # Keep the entire pedestrian-height face on the footprint.
            box(left,right,0,.46,*span(2),166)
            for row in range(6):
                box(left,right,.46+row*.36,.82+row*.36,*span(2),208+row%2*13)
            box(left-.16,right+.16,2.62,2.83,*span(2.28),237)
            box(left,right,2.83,5.50,*span(2),206)
            box(left,right,5.50,6.42,*rim(2),206)
            for dx in (-1.32,1.32):
                box(x+dx-.19,x+dx+.19,2.83,6.42,*rim(2.19),227)
            box(x-1,x+1,3.22,5.94,*rim(2.08),175)
            box(x-.89,x+.89,3.34,5.82,*rim(2.13),213)
            box(left-.12,right+.12,6.42,7.02,*rim(2.32),209)
        # Recessed spandrels above a segmental opening and a projecting
        # ring of individually shaded stones with a deeper centre key.
        count = 31
        def arc(i,outer=False):
            angle = math.pi*(1-i/count)
            return (6.6+.74*outer)*math.cos(angle), 2.83+(2.43+.75*outer)*math.sin(angle)

        for i in range(count):
            a,b = arc(i),arc(i+1)
            if side==1:
                prism([a,b,(b[0],5.50),(a[0],5.50)],-4.215,4.215,191)
            box(a[0],b[0],5.50,6.42,*rim(1.93),191)
            key = i == count//2
            prism([a,b,arc(i+1,True),arc(i,True)],*rim(2.35 if key else 2.12+.03*(i%2)),
                  241 if key else 203+(i*19)%28)
        box(-10.52,10.52,6.22,6.42,*rim(2.48),238)
        box(-6.6,6.6,6.42,7.02,*rim(2.08),210)
        if side==1:
            # Island-facing frieze, top of the canvas at v=0.
            uv[-20:-16] = [(0.,1.),(1.,1.),(1.,0.),(0.,0.)]
        box(-10.56,10.56,7.02,7.23,*rim(2.53),229)
        box(-10.32,10.32,7.23,7.35,*rim(2.23),189)
        for sign in (-1,1):
            x = 8.4*sign
            box(x-1.35,x+1.35,7.35,7.75,*rim(2.03),213)
            box(x-1.47,x+1.47,7.75,7.92,*rim(2.25),236)

    material = len(doc["materials"])
    doc["materials"].append(dict(name="Passy limestone",pbrMetallicRoughness=dict(
        baseColorFactor=[.72,.62,.47,1],roughnessFactor=.88,metallicFactor=0)))
    channels = {"COLOR_0":COOK["Channel"]("VEC4",5121,colours),
                "TEXCOORD_0":COOK["Channel"]("VEC2",5126,uv)}
    scene.node(NAME, [(material,points,normals,triangles,channels)], dict(name=NAME))
    return scene.bytes(), barriers


def cook(source,output):
    if source.stem != SOURCE:
        raise ValueError("expected the D-373 finished island visit")
    manifest = copy_visit_manifest(source,output)
    files = manifest["files"]

    def read(role):
        return json.loads((output/files[role]["path"]).read_bytes())

    route,contact,bollard,header = map(read,("route","contact","bollard","walkHeader"))
    blob,barriers = portals(output/files["visual"]["path"],route)
    files["visual"] = immutable(output,"objects",".glb",blob)
    shapes,digest = collision_shapes(output/files["visual"]["path"])
    if (len(shapes)!=len(contact["shapes"])+1 or
            [s for s in shapes if s["name"]!=NAME]!=contact["shapes"]):
        raise ValueError("changed existing contact")
    contact["shapes"] = shapes
    route["scene_sha256"] = contact["scene_sha256"] = digest
    header["street_barriers"].extend(barriers)
    for role,data in (("route",route),("contact",contact),("walkHeader",header),("bollard",bollard)):
        if role=="bollard":
            data["contact_sha256"] = files["contact"]["sha256"]
        files[role] = immutable(output,"objects",".json",encoded(data))
    return output/immutable(output,"manifests",".json",encoded(manifest))["path"]


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source",type=Path)
    cli.add_argument("output",type=Path)
    args = cli.parse_args()
    print(cook(args.source,args.output))
