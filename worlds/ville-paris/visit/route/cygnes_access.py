# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Experimental deck-to-island link for the pinned Cygnes canopy visit."""
import argparse
import json
import math
from pathlib import Path
import struct

from build_riverbank import COOK, collision_shapes
from visit_bundle import copy_visit_manifest, encoded, expand_grid, immutable

TERMINALS = "f5b140f65660bc5272546c3fea9b452472110b8cd694ea54f608bdf6d8965997"
CANOPY = "caacd8455816e55751cd86c0110bb1c030a7eba759678e306a13037a2d944894"
PASSY = "9d2827059564b30a64fa85709082b4c129f9de780356166935dee2c30fb88dcb"


def connect(path, route, *, passy=False):
    doc, meshes, digest = COOK["source"](path)
    allowed = (PASSY, TERMINALS) if passy else (CANOPY,)
    if digest not in allowed or route["scene_sha256"] != digest:
        raise ValueError("unexpected base scene for island connection")
    raw = path.read_bytes()
    scene = COOK["Glb"]([])
    scene.doc = doc
    scene.bin = bytearray(raw[28 + struct.unpack_from("<I", raw, 12)[0]:])
    nodes = {node["name"]: node for node in doc["nodes"]}
    ox, oz = route["bridge_end_xz"]
    u, v = route["bridge_direction_xz"]

    def world(s, t, y):
        return ox + s*v + t*u, y, oz - s*u + t*v

    def along(p):
        return (p[0]-ox)*u + (p[2]-oz)*v

    def replace_indices(mesh, indices):
        doc["meshes"][mesh]["primitives"][0]["indices"] = scene.accessor(
            [(i,) for i in indices], "I", "SCALAR", 5125)

    # Move the visual path into the support mesh, omitting the buried
    # first segment and fitting its next section to the deck edge.
    island = nodes["visual/Cygnes"]
    meta = island["extras"]
    kit = meshes[island["mesh"]][0]
    start, end = 3*meta["pathFirst"], 3*meta["treesFirst"]
    strip = kit.indices[start:end]
    positions = [kit.positions[i] for i in strip]
    centre = (along(positions[1])+along(positions[2]))/2
    top = [world(-12.35, centre+d, -1.14) for d in (-2, 2)]
    replace_indices(island["mesh"], kit.indices[:start]+kit.indices[end:])
    meta.update(treesFirst=meta.pop("pathFirst"), role="island ground and proxies")
    lower = [positions[7], positions[8]]

    # The pinned viaduct has one long iron beam and one post across
    # the opening. Retain the two spans outside the new passage.
    viaduct = nodes["visual/viaduct"]["mesh"]
    iron = meshes[viaduct][0]
    keep = []
    removed = 0
    for tri in zip(*[iter(iron.indices)]*3, strict=True):
        if 1368 <= min(tri) < 1392 or 2208 <= min(tri) < 2232:
            removed += 1
        else:
            keep.extend(tri)
    if removed != 22:
        raise ValueError("unexpected viaduct rail")
    replace_indices(viaduct, keep)

    def publish(name, material, faces):
        points, normals, indices = [], [], []
        for face in faces:
            a,b,c = face[:3]
            x,y,z = (q-p for p,q in zip(a,b))
            i,j,k = (q-p for p,q in zip(a,c))
            n = y*k-z*j, z*i-x*k, x*j-y*i
            size = math.hypot(*n)
            if name == "collider/cygnes" and n[1] <= 0:
                raise ValueError("inverted island support")
            if size < 1e-8:
                raise ValueError("degenerate access face")
            first = len(points)
            points.extend(face)
            normals.extend([tuple(t/size for t in n)]*len(face))
            indices.extend(first+t for t in ((0,1,2) if len(face)==3 else (0,1,2,0,2,3)))
        scene.node(name, [(material,points,normals,indices,{})], dict(name=name))

    def solid(a,b,c,d, height):
        floor = [a,b,c,d]
        roof = [(x,y+height,z) for x,y,z in floor]
        return [floor,roof[::-1]]+[[floor[i-1],roof[i-1],roof[i],floor[i]] for i in range(4)]

    def finish(name, rgb):
        doc["materials"].append(dict(name=name,doubleSided=True,
            pbrMetallicRoughness=dict(baseColorFactor=[*rgb,1],metallicFactor=0,roughnessFactor=.92)))
        return len(doc["materials"])-1

    metal = finish("Cygnes iron", doc["materials"][iron.material]["pbrMetallicRoughness"]["baseColorFactor"][:3])
    bars = []
    for left,right in ((along(iron.positions[1370]),centre-2),(centre+2,along(iron.positions[1368]))):
        bars.extend(solid(*(world(s,t,-.453) for s,t in
            [(-12.175,left),(-12.025,left),(-12.025,right),(-12.175,right)]),.152))
    for sign in (-1,1):
        a,b = centre+2*sign,centre+2.16*sign
        bars.extend(solid(*(world(s,t,-1.14) for s,t in
            [(-12.35,a),(-12.025,a),(-12.025,b),(-12.35,b)]),.91))
    publish("visual/Cygnes-rail",metal,bars)

    # Split the twisted top quad into its two actual contact planes.
    floor = [[top[0],*lower],[top[0],lower[1],top[1]]]
    for i in range(12,len(positions),6):
        a,b,c,_,_,d = positions[i:i+6]
        count = math.ceil(max(math.dist(a,b), math.dist(d,c))/5)
        for j in range(1,count+1):
            section = [tuple(x+(y-x)*j/count for x,y in zip(p,q)) for p,q in ((a,b),(d,c))]
            floor.extend([[lower[0],*section],[lower[0],section[1],lower[1]]])
            lower = section
    if digest == TERMINALS:
        # Keep the last survey point inside both the paving and the sampled grid.
        a,b = lower
        dx,dz = b[0]-a[0],b[2]-a[2]
        width = math.hypot(dx,dz)
        if abs(width-4)>.001 or a[1]!=b[1]:
            raise ValueError("unexpected island terminal width or crossfall")
        far = [(x-.75*dz/width,y,z+.75*dx/width) for x,y,z in lower]
        floor.extend([[a,*far],[a,far[1],b]])
    paving = finish("Cygnes paving",[154/255,134/255,97/255])
    # The upper surface is open below. Keep its sun-facing triangles
    # out of the depth pass, as in the D-300 island comparison.
    doc["materials"][paving]["doubleSided"] = False
    publish("collider/cygnes",paving,floor)
    lower = [positions[7], positions[8]]
    walls = []
    for side,(a,b) in enumerate(zip(top,lower)):
        sign = -1 if side==0 else 1
        def outside(p):
            x,y,z = p
            return x+sign*.16*u,y,z+sign*.16*v
        walls.extend(solid(a,b,outside(b),outside(a),.91))
        for p,q in ((a,b),(outside(b),outside(a))):
            walls.append([p,q,(q[0],-4.77,q[2]),(p[0],-4.77,p[2])])
    publish("collider/cygnes-wall",finish("Cygnes stone",[.42,.37,.31]),walls)
    return scene.bytes()


def cook(source, output, *, compact=False):
    manifest = copy_visit_manifest(source, output)
    files = manifest["files"]
    allowed = {"visual","contact","route","door","walkHeader","walkHeights","districtWalkers"}
    if any(k not in allowed and not k.startswith("district/") for k in files):
        raise ValueError("unhandled visit dependency")
    route, contact = [json.loads((output/files[k]["path"]).read_bytes()) for k in ("route","contact")]
    blob = connect(output/files["visual"]["path"],route)
    files["visual"] = immutable(output,"objects",".glb",blob)
    shapes,digest = collision_shapes(output/files["visual"]["path"])
    added = {"collider/cygnes","collider/cygnes-wall"}
    if (contact["scene_sha256"] != CANOPY or digest != files["visual"]["sha256"]
            or [s for s in shapes if s["name"] not in added] != contact["shapes"]
            or len(shapes) != len(contact["shapes"])+2):
        raise ValueError("unexpected change to existing supports")
    contact["shapes"] = shapes
    route["support_ids"].append("cygnes")
    for role, data in (("route",route),("contact",contact)):
        data["scene_sha256"] = digest
        files[role] = immutable(output,"objects",".json",encoded(data))
    expand_grid(output, files, route, compact=compact)
    return output/immutable(output,"manifests",".json",encoded(manifest))["path"]


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source",type=Path)
    cli.add_argument("output",type=Path)
    cli.add_argument("--compact", action="store_true", help="publish a block dictionary for repeated heights")
    args = cli.parse_args()
    print(cook(args.source, args.output, compact=args.compact))
