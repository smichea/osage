# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Extend the linked S6 walk over the Passy crossing and back."""
import argparse
import json
from itertools import combinations, pairwise
import math
from pathlib import Path
import struct

from passy_contact import terminal_cuts
from passy import EAUX, WORLD, COOK, ROAD, VisitFrame, axis, collision_shapes, profile
from visit_bundle import copy_visit_manifest, encoded, expand_grid, immutable

LINK = "917b90d3a3a4bcb69d111ec4ec9f384cd64805c128e0e503993ee11a57652341"


def footprints(shapes):
    """Project the pinned S6 base caps and shop faces onto the street."""
    def corners(label, count, stride):
        shape = next(s for s in shapes if s["name"] == "collider/passy-"+label)
        positions = shape["positions"]
        indices = shape["indices"][-count*stride:]
        if len(indices) != count*stride:
            raise ValueError("missing street faces")
        for i in range(0, len(indices), stride):
            a, b, c, u, v, d = indices[i:i+6]
            if (a, c) != (u, v):
                raise ValueError("unexpected street triangulation")
            yield [positions[3*k:3*k+3] for k in (a,b,c,d)]

    def box(points):
        (x,_,z), (u,_,v) = points[:2]
        yaw = math.atan2(z-v, u-x)
        c, s = math.cos(yaw), math.sin(yaw)
        along = [a*c-b*s for a,_,b in points]
        across = [a*s+b*c for a,_,b in points]
        left, mid = min(along), (min(across)+max(across))/2
        return dict(start=[left*c+mid*s, mid*c-left*s], yaw_deg=math.degrees(yaw),
                    width=max(along)-left, depth=max(.002, max(across)-min(across)))

    # Each lamp or signal has four boxes with twelve triangles each.
    bases = list(corners("kerbs", 21, 4*36))
    if sorted(round(p[1], 2) for cap in bases for p in cap) != [.15]*76 + [2.06]*8:
        raise ValueError("unexpected S6 lamp or signal layout")
    return [box(cap) for cap in bases] + [box(face[:2]) for face in corners("walls", 12, 6)]


def edge_support(walls):
    # A cell can reach 0.25/sqrt(2) beyond its centre. At wall contact
    # the 20 cm support disc is 10 cm inside the 30 cm collision disc.
    # Sample the missing 7.68 cm at the wall only, beneath its barrier.
    pad = .25/math.sqrt(2) - (.30-.20)
    positions, indices = [], []
    for wall in walls:
        x, z = wall["start"]
        angle = math.radians(wall["yaw_deg"])
        c, s = math.cos(angle), math.sin(angle)
        left, right = -pad, wall["width"]+pad
        first = len(positions)//3
        for u,v in ((left,-pad),(right,-pad),(right,pad),(left,pad)):
            positions.extend((x+u*c+v*s, -.5, z-u*s+v*c))
        indices.extend(first+k for k in (0,1,2,0,2,3))
    return dict(name="collider/passy-frontage", positions=positions, indices=indices)


def paired_strips(batch):
    """Match opposite directed diagonals of vertical 15 cm rectangles."""
    positions, indices = batch["positions"], batch["indices"]
    if len(indices) % 3 or len(positions) % 3:
        raise ValueError("incomplete kerb mesh")
    diagonals = {}
    for i in range(0, len(indices), 3):
        face = []
        for k in indices[i:i+3]:
            if not isinstance(k, int) or not 0 <= k < len(positions)//3:
                raise ValueError("invalid kerb index")
            face.append(tuple(positions[3*k:3*k+3]))
        for j in range(3):
            a, b, c = face[j], face[(j+1)%3], face[(j+2)%3]
            if a[1] != b[1] or a[::2] == b[::2]:
                continue
            if {round(a[1], 3), round(c[1], 3)} != {-.65, -.5}:
                continue
            if c[::2] == a[::2]:
                edge = b, c
            elif c[::2] == b[::2]:
                edge = c, a
            else:
                continue
            diagonals.setdefault(tuple(sorted(edge)), []).append((edge, a, b))
    strips = []
    for pair in diagonals.values():
        if len(pair) != 2 or pair[0][0] != pair[1][0][::-1]:
            continue
        (_, a, b), (_, c, d) = sorted(pair, key=lambda item: item[1][1])
        if a[1] < c[1] and a[::2] == d[::2] and b[::2] == c[::2]:
            strips.append(dict(start=list(a[::2]), end=list(b[::2]), width=.23, top=-.5, base=-.65))
    return strips


def kerb_edges(shapes):
    """Upper edges of the two triangular transitions from the level bridge."""
    batch = next(s for s in shapes if s["name"] == "collider/passy-kerbs")
    positions, indices = batch["positions"], batch["indices"]
    edges = []
    for i in range(0, len(indices), 3):
        triangle = sorted((positions[3*k:3*k+3] for k in indices[i:i+3]), key=lambda p: p[1])
        if [round(p[1], 3) for p in triangle] != [-1.14, -.65, -.5]:
            continue
        tip, base, top = triangle
        if base[::2] == top[::2] and tip[::2] != top[::2]:
            edges.append(dict(start=tip, end=top))
    if len(edges) != 2:
        raise ValueError("unexpected kerb taper count")
    return edges


def raised_strips(shapes, paired=False):
    """Orient the 23 cm lip with the pavement to its right in XZ."""
    batch = next(s for s in shapes if s["name"] == "collider/passy-kerbs")
    if paired:
        strips = paired_strips(batch)
        if len(strips) != 161:
            raise ValueError("unexpected paired kerb count")
        return strips
    positions, indices = batch["positions"], batch["indices"]
    strips = []
    for i in range(0, len(indices), 6):
        a,b,c,d = [positions[3*k:3*k+3] for k in (indices[i],indices[i+1],indices[i+2],indices[i+5])]
        levels = [round(q[1], 3) for q in (a,b,c,d)]
        if levels == [-.5,-.5,-.65,-.65]:
            a,b = b,a
        elif levels != [-.65,-.65,-.5,-.5]:
            continue
        strips.append(dict(start=a[::2],end=b[::2],width=.23,top=-.5,base=-.65))
    if len(strips) != 157:
        raise ValueError("unexpected full-height kerb count")
    return strips


def packed(scene, index, fmt, rows, *, replace=False):
    """Grow one tightly packed GLB stream, preserving alignment of later views."""
    views = scene.doc["bufferViews"]
    entry = scene.doc["accessors"][index]
    view = views[entry["bufferView"]]
    if (entry.get("byteOffset",0) or "byteStride" in view or
            view["byteLength"] != entry["count"]*struct.calcsize("<"+fmt)):
        raise ValueError("expected packed street stream")
    payload = b"".join(struct.pack("<"+fmt,*row) for row in rows)
    end = view["byteOffset"]+view["byteLength"]
    start = view["byteOffset"] if replace else end
    growth = len(payload)-(end-start)
    padding = -growth%4
    scene.bin[start:end] = payload + bytes(padding)
    for other in views:
        if other.get("byteOffset",0) >= end:
            other["byteOffset"] += growth + padding
    entry["count"] = len(rows) if replace else entry["count"]+len(rows)
    view["byteLength"] += growth
    return entry


def seam_pairs(points, limit):
    pairs = {}
    for a,b in combinations(dict.fromkeys(points),2):
        if math.dist(a,b)<=limit:
            if a in pairs or b in pairs:
                raise ValueError("ambiguous road seam")
            pairs[a] = pairs[b] = a
    return pairs


def subdivision(a,b,edges,points,limit):
    if a not in points or b not in points:
        return []
    axis = [y-x for x,y in zip(a,b)]
    length2 = sum(v*v for v in axis)
    cuts = [(0,a),(1,b)]
    for p in points-{a,b}:
        t = sum((y-x)*v for x,y,v in zip(a,p,axis))/length2
        if 0<t<1 and math.dist(p,[x+t*v for x,v in zip(a,axis)])<=limit:
            cuts.append((t,p))
    if len(cuts)==2:
        return []
    chain = [p for _,p in sorted(cuts)]
    return chain if all((y,x) in edges for x,y in pairwise(chain)) else []


def normal(a,b,c):
    x,y,z = [v-u for u,v in zip(a,b)]
    i,j,k = [v-u for u,v in zip(a,c)]
    n = (y*k-z*j,z*i-x*k,x*j-y*i)
    length = math.hypot(*n)
    if length<1e-8:
        raise ValueError("collapsed deck triangle")
    return tuple(v/length for v in n)


def stitch(scene,node,road,avenue):
    limit = .000015
    points = list(map(tuple,road.positions))
    if len(points)!=876 or list(road.indices)!=list(range(len(points))):
        raise ValueError("unexpected road layout")
    pairs = seam_pairs(points,limit)
    vertices = list(map(tuple,avenue.positions))
    edges = set()
    for i in range(0,len(avenue.indices),3):
        a,b,c = [vertices[j] for j in avenue.indices[i:i+3]]
        edges.update(((a,b),(b,c),(c,a)))
    boundary = set(vertices)
    near = [(p,q) for p in set(points)-boundary for q in boundary if math.dist(p,q)<=limit]
    if len(near)!=1 or near[0][0] in pairs:
        raise ValueError("ambiguous road to avenue seam")
    source,target = near[0]
    pairs[source] = target
    positions,normals = [],[]
    for i in range(0,len(points),3):
        face = [pairs.get(p,p) for p in points[i:i+3]]
        original = normal(*points[i:i+3])
        triangles = [face]
        for j in range(3):
            a,b,c = face[j:]+face[:j]
            chain = subdivision(a,b,edges,boundary,limit)
            if chain:
                if len(triangles)>1:
                    raise ValueError("multiple split edges")
                triangles = [(x,y,c) for x,y in pairwise(chain)]
        for triangle in triangles:
            n = normal(*triangle)
            if sum(x*y for x,y in zip(original,n))<.99999:
                raise ValueError("road normal changed")
            positions.extend(triangle)
            normals.extend([n]*3)
    if len(pairs)!=65 or len(positions)!=897:
        raise ValueError("unexpected road seam count")
    return pack_deck(scene,node,positions,normals)


def pack_deck(scene,node,positions,normals):
    primitive, = scene.doc["meshes"][node["mesh"]]["primitives"]
    attrs = primitive["attributes"]
    entry = packed(scene,attrs["POSITION"],"3f",positions,replace=True)
    entry["min"],entry["max"] = COOK["bounds"](positions)
    packed(scene,attrs["NORMAL"],"3f",normals,replace=True)
    indices = list(range(len(positions)))
    packed(scene,primitive["indices"],"H",[(i,) for i in indices],replace=True)
    return [v for p in positions for v in p],indices


def split_island_edge(path,shapes):
    """Split the long deck boundary at both actual float32 ramp corners."""
    doc,meshes,_ = COOK["source"](path)
    nodes = {node["name"]:node for node in doc["nodes"]}
    node = nodes["collider/road"]
    road, = meshes[node["mesh"]]
    ramp, = meshes[nodes["collider/cygnes"]["mesh"]]
    positions = list(map(tuple,road.positions))
    if len(positions)!=897 or list(road.indices)!=list(range(897)):
        raise ValueError("unexpected stitched deck")
    left,right = [tuple(ramp.positions[ramp.indices[i]]) for i in (0,5)]
    c,a,b = positions[9:12]
    axis = [y-x for x,y in zip(a,b)]
    length2 = sum(v*v for v in axis)
    last = 0
    for p in (left,right):
        t = sum((y-x)*v for x,y,v in zip(a,p,axis))/length2
        if not last<t<1 or math.dist(p,[x+t*v for x,v in zip(a,axis)])>.000015:
            raise ValueError("unexpected island ramp edge")
        last = t
    faces = [(x,y,c) for x,y in pairwise([a,left,right,b])]
    if any(normal(*face)[1]<.99999 for face in faces):
        raise ValueError("inverted island deck")
    positions[9:12] = [p for face in faces for p in face]
    normals = list(road.normals)
    normals[9:12] = [normal(*face) for face in faces for _ in face]
    scene = COOK["Glb"]([])
    scene.doc = doc
    raw = path.read_bytes()
    scene.bin = bytearray(raw[28+struct.unpack_from("<I",raw,12)[0]:])
    deck, = [s for s in shapes if s["name"]=="collider/road"]
    deck["positions"],deck["indices"] = pack_deck(scene,node,positions,normals)
    return scene.bytes()


def transverse_fans(part):
    """Retriangulate the last four unpainted Rue des Eaux strips."""
    start = 2910*3
    bases = range(5792,5808,4)
    old = [i+j for i in bases for j in (0,1,2,0,2,3)]
    p = part.positions
    if (part.indices[start:start+24]!=old or
            any(p[i+3]!=p[i+4] or p[i+2]!=p[i+5] for i in bases[:-1]) or
            len({p[i][1] for i in old})!=1 or
            any(part.channels["COLOR_0"].values[i]!=(*ROAD,255) for i in old)):
        raise ValueError("unexpected Rue des Eaux carriageway")
    near = [bases[0]]+[i+3 for i in bases]
    far = [bases[0]+1]+[i+2 for i in bases]
    faces = [(near[0],x,y) for x,y in pairwise(far)]
    faces += [(x,far[-1],y) for x,y in pairwise(near)]
    if any(normal(*(p[i] for i in tri))[1]<=0 for tri in faces):
        raise ValueError("inverted Rue des Eaux face")
    return start,[i for tri in faces for i in tri]


def append_apron(scene, node, part, frame, terminals):
    """Extend the illustrative asphalt at exact ends of the pinned cut."""
    points,_ = axis(frame)
    directions = [points[:2]]
    if terminals:
        features = json.loads((WORLD / "visit/reference/block.geojson").read_bytes())["features"]
        side, = [f["geometry"]["coordinates"] for f in features if f["id"]==EAUX]
        directions += [points[-1:-3:-1],[frame.geographic_to_scene(*p) for p in side[-1:-3:-1]]]
        node["extras"]["terminalCuts"] = 3
    depth = .75
    positions,indices = [],[]
    for cut,((x,z),(a,b)) in zip(terminal_cuts(terminals),directions,strict=True):
        length = math.hypot(a-x,b-z)
        u,v = (a-x)/length,(b-z)/length
        seam = [part.positions[i] for i in cut]
        width = 3 if len(cut)==5 else 3.6
        offsets = [(px-x)*v-(pz-z)*u for px,_,pz in seam]
        if (abs(offsets[0]+width)>.00002 or abs(offsets[-1]-width)>.00002 or
                any(l>=r for l,r in pairwise(offsets)) or
                any(math.dist(vertex,(x+v*d,-.65,z-u*d))>.00002 for vertex,d in zip(seam,offsets))):
            raise ValueError("unexpected terminal road edge")
        n,first = len(seam),len(positions)
        positions.extend((px-depth*u,y,pz-depth*v) for px,y,pz in seam)
        positions.extend(seam)
        indices.extend((first+j,) for i in range(n-1) for j in (i,i+n,i+n+1,i,i+n+1,i+1))
    primitive, = scene.doc["meshes"][node["mesh"]]["primitives"]
    attrs = primitive["attributes"]
    entry = packed(scene,attrs["POSITION"],"3f",positions)
    entry["min"],entry["max"] = COOK["bounds"](part.positions+positions)
    packed(scene,attrs["NORMAL"],"3f",[(0,1,0)]*len(positions))
    packed(scene,attrs["COLOR_0"],"4B",[(*ROAD,255)]*len(positions))
    packed(scene,primitive["indices"],"I",[(len(part.positions)+i,) for i, in indices])
    node["extras"]["apronFirst"] = len(part.indices)//3
    node["extras"]["illustrativeApronMetres"] = depth


def cook(source, output, barriers=False, slide=False, kerbs=False, island=False, paired_kerbs=False, tapered=False, apron=False, stitched=False, terminals=False):
    stitched = stitched or terminals
    apron = apron or stitched
    tapered = tapered or apron
    paired_kerbs = paired_kerbs or tapered
    kerbs = kerbs or island or paired_kerbs
    slide = slide or kerbs
    if source.stem != LINK:
        raise ValueError("expected the linked S6 manifest")
    manifest = copy_visit_manifest(source, output)
    files = manifest["files"]

    def read(role):
        return json.loads((output/files[role]["path"]).read_bytes())

    route, contact, bollard = map(read, ("route", "contact", "bollard"))
    path = output/files["visual"]["path"]
    doc, meshes, digest = COOK["source"](path)
    if (digest != route["scene_sha256"] or digest != contact["scene_sha256"]
            or bollard["contact_sha256"] != files["contact"]["sha256"]):
        raise ValueError("stale S6 street binding")
    nodes = {n.get("name"): n for n in doc["nodes"]}
    for name in ("visual/Passy-avenue", "visual/Passy-blocks"):
        nodes[name]["extras"].update(passyWalk=1, role="illustrative street with contact")
    scene = COOK["Glb"]([])
    scene.doc = doc
    raw = path.read_bytes()
    scene.bin = bytearray(raw[28+struct.unpack_from("<I",raw,12)[0]:])
    if apron:
        node = nodes["visual/Passy-avenue"]
        part, = meshes[node["mesh"]]
        if stitched:
            start,indices = transverse_fans(part)
            primitive, = doc["meshes"][node["mesh"]]["primitives"]
            entry = doc["accessors"][primitive["indices"]]
            view = doc["bufferViews"][entry["bufferView"]]
            if entry["componentType"]!=5125:
                raise ValueError("expected uint32 avenue indices")
            struct.pack_into("<24I",scene.bin,view["byteOffset"]+4*start,*indices)
        append_apron(scene,node,part,VisitFrame(manifest["frame"]),terminals)
    original_deck = None
    if stitched:
        node = nodes["collider/road"]
        road, = meshes[node["mesh"]]
        expected, = [s for s in contact["shapes"] if s["name"]=="collider/road"]
        original_deck = expected.copy()
        expected["positions"],expected["indices"] = stitch(scene,node,road,part)
    files["visual"] = immutable(output, "objects", ".glb", scene.bytes())
    shapes, new = collision_shapes(output/files["visual"]["path"])
    if ([s for s in shapes if not s["name"].startswith("collider/passy-")] != contact["shapes"]
            or len(shapes) != len(contact["shapes"])+4):
        raise ValueError("unexpected change to S6 contacts")
    if island:
        from cygnes_access import connect
        blob = connect(output/files["visual"]["path"], dict(route, scene_sha256=new), passy=True)
        files["visual"] = immutable(output, "objects", ".glb", blob)
        if terminals:
            blob = split_island_edge(output/files["visual"]["path"],shapes)
            files["visual"] = immutable(output, "objects", ".glb", blob)
        combined, new = collision_shapes(output/files["visual"]["path"])
        added = {"collider/cygnes", "collider/cygnes-wall"}
        if (len(combined) != len(shapes)+2 or not added.issubset(s["name"] for s in combined)
                or [s for s in combined if s["name"] not in added] != shapes):
            raise ValueError("unexpected island contacts")
        shapes = combined
        route["support_ids"].append("cygnes")
    contact["shapes"] = shapes
    route["support_ids"].extend(["passy-avenue", "passy-frontage"])
    if tapered:
        route["passy_kerbs"] = "tapered-v1"
    points, junction = axis(VisitFrame(manifest["frame"]))
    distances, point = profile(points)
    crossing = distances[junction]+10
    # Change sides on the level deck before the approach kerbs rise.
    ox, oz = route["bridge_end_xz"]
    u, v = route["bridge_direction_xz"]
    def deck(side):
        return ox+side*v-257.7*u, oz-side*u-257.7*v

    route["passy_walk_xz"] = [deck(8.39), deck(-8.39)] + [point(s,w,0)[::2] for s,w in (
        (132,-5.7), (crossing,-5.7),
        (crossing,5.7), (124,5.7), (124,6.95))]
    for role, data in (("route",route), ("contact",contact)):
        data["scene_sha256"] = new
        files[role] = immutable(output, "objects", ".json", encoded(data))
    bollard["contact_sha256"] = files["contact"]["sha256"]
    files["bollard"] = immutable(output, "objects", ".json", encoded(bollard))
    boxes = footprints(shapes) if barriers or slide else []
    grid_faces = [edge_support(boxes[-12:])] if slide else []
    expand_grid(output, files, route, compact=True, fill_holes=True, grid_faces=grid_faces, original_deck=original_deck)
    if boxes:
        header = read("walkHeader")
        header["street_barriers"] = boxes
        if kerbs:
            header["raised_strips"] = raised_strips(shapes, paired_kerbs)
        if tapered:
            header["kerb_edges"] = kerb_edges(shapes)
        files["walkHeader"] = immutable(output, "objects", ".json", encoded(header))
    return output/immutable(output, "manifests", ".json", encoded(manifest))["path"]


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--barriers", action="store_true")
    cli.add_argument("--slide", action="store_true", help="include barriers and subcell frontage support")
    cli.add_argument("--kerbs", action="store_true", help="include slide and raised kerb support")
    cli.add_argument("--island", action="store_true", help="include kerbs and the Cygnes ramp and path")
    cli.add_argument("--paired-kerbs", action="store_true", help="include kerbs matched by shared diagonal")
    cli.add_argument("--tapered", action="store_true", help="include paired kerbs and sloping edges")
    cli.add_argument("--apron", action="store_true", help="include tapered kerbs and an illustrative terminal apron")
    cli.add_argument("--stitched", action="store_true", help="include apron and stitch the road deck")
    cli.add_argument("--terminals", action="store_true", help="include stitched deck and both far terminal aprons")
    args = cli.parse_args()
    print(cook(args.source, args.output, args.barriers, args.slide, args.kerbs, args.island, args.paired_kerbs, args.tapered, args.apron, args.stitched, args.terminals))
