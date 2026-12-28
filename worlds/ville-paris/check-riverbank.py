#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Cut the cooked Grenelle mesh independently between the water and upper bank."""
import argparse
from collections import Counter
import hashlib
import itertools
import json
import math
from pathlib import Path
import runpy

import paging_affine
from pilot_scene import VisitFrame, read_manifest

SOURCE = runpy.run_path(str(Path(__file__).with_name("cook-pages.py")))["source"]
EPS = .001


def sections(triangles, station):
    for tri in triangles:
        points = []
        for a, b in itertools.pairwise((*tri, tri[0])):
            if min(a[0], b[0]) <= station < max(a[0], b[0]):
                t = (station - a[0]) / (b[0] - a[0])
                points.append(tuple(x + (y-x)*t for x, y in zip(a[1:], b[1:])))
        if points:
            yield tuple(points)


def connected(edges, start, end):
    """Trace the face cuts in (axis distance, height), including vertical faces."""
    def distance(point, edge):
        a, b = edge
        delta = [y-x for x, y in zip(a, b)]
        norm = sum(d*d for d in delta)
        if not norm:
            return math.dist(a, point)
        k = sum((p-x)*d for x, p, d in zip(a, point, delta)) / norm
        return math.dist(point, [x + max(0, min(1, k))*d for x, d in zip(a, delta)])

    todo = [e for e in edges if distance(start, e) <= EPS]
    seen = set(todo)
    while todo:
        edge = todo.pop()
        if distance(end, edge) <= EPS:
            return True
        for other in edges:
            if other not in seen and any(distance(p, other) <= EPS for p in edge):
                seen.add(other)
                todo.append(other)
    return False


def check_frontages(doc, meshes, base):
    node, = [n for n in doc["nodes"] if n["name"] == "visual/Grenelle-frontages"]
    part, = meshes[node["mesh"]]
    panels = node["extras"]["panels"]
    sources = {n["extras"]["sourceId"]: n for n in base["nodes"]
               if n.get("extras", {}).get("layer") == "batiment"}
    faces = len(part.indices)//3
    bays = balconies = 0
    buildings = set()
    for panel, end in zip(panels, [p["first"] for p in panels[1:]] + [faces]):
        key = panel["sourceId"]
        source, = meshes[sources[key]["mesh"]]
        a, b = panel["start"], panel["end"]
        height = panel["height"]
        width = math.dist(a, b)
        dx, dz = (b[0]-a[0])/width, (b[1]-a[1])/width
        # Both endpoints must belong to the same original outward wall.
        corners = {(x, z, round(y, 3)) for (x, y, z), (nx, ny, nz) in zip(source.positions, source.normals)
                   if math.dist((nx, ny, nz), (-dz, 0, dx)) < EPS}
        if not all((*p, y) in corners for p in (a, b) for y in (0, round(height, 3))):
            raise ValueError(f"unbound elevation {key}")
        vertices = part.indices[3*panel["first"]:3*end]
        depth = []
        windows = 0
        for i in set(vertices):
            x, y, z = part.positions[i]
            offset = (x-a[0])*dx + (z-a[1])*dz
            d = (z-a[1])*dx - (x-a[0])*dz
            if not (-EPS <= offset <= width+EPS and -EPS <= y <= height+EPS and .04-EPS <= d <= .72+EPS):
                raise ValueError(f"relief outside wall limits {key}")
            depth.append(d)
            if abs(d-.14) < EPS:
                windows += 1
        if windows != 4*panel["columns"]*panel["rows"] or abs(min(depth)-.04) > EPS:
            raise ValueError(f"incomplete window layout {key}")
        if abs(max(depth)-.72) < EPS:
            balconies += 1
        elif abs(max(depth)-.39) > EPS:
            raise ValueError(f"missing cornice {key}")
        buildings.add(key)
        bays += windows//4
    if len(buildings) < 8 or bays < 200 or not balconies or faces >= 60*bays:
        raise ValueError("frontage coverage or cost outside target")
    return dict(buildings=len(buildings), walls=len(panels), balcony_walls=balconies, windows=bays, faces=faces)


def check_island(geometry, doc, route, frame, canopy):
    ox, oz = route["bridge_end_xz"]
    u, v = route["bridge_direction_xz"]
    def project(p):
        x,z = frame.geographic_to_scene(*p[:2])
        return (x-ox)*v-(z-oz)*u, (x-ox)*u+(z-oz)*v

    features = json.loads((Path(__file__).parent/"visit/reference/block.geojson").read_bytes())["features"]
    data = {f["id"]: f["geometry"]["coordinates"] for f in features}
    shore = list(map(project, data["SURF_EAU0000000000144775"][0][0]))
    polygon = shore[23:60]
    node, = [n for n in doc["nodes"] if n["name"]=="visual/Cygnes"]
    meta = node["extras"]
    kit = geometry["visual/Cygnes"]
    cap = kit[:meta["capTriangles"]]
    boundary = Counter(tuple(sorted((a[:2],b[:2]))) for t in cap for a,b in zip(t,t[1:]+t[:1]))
    actual = [pair for pair,n in boundary.items() if n==1]
    expected = list(itertools.pairwise(polygon+[polygon[0]]))
    if len(actual)!=len(expected) or max(boundary.values())>2:
        raise ValueError("island edge count")
    for a,b in expected:
        if not any(math.dist(a,x)<EPS and math.dist(b,y)<EPS for e in actual for x,y in (e,e[::-1])):
            raise ValueError("missing outline segment")
    def area(poly):
        return abs(sum(a[0]*b[1]-a[1]*b[0] for a,b in zip(poly,poly[1:]+poly[:1])))/2
    if abs(sum(map(area,cap))-area(polygon))>.03:
        raise ValueError("island projected area mismatch")

    def intervals(faces, s):
        spans = []
        for lo,hi in sorted(sorted((a[0],b[0])) for a,b in sections(faces,s)):
            if spans and lo<=spans[-1][1]+EPS:
                spans[-1][1] = max(spans[-1][1],hi)
            else:
                spans.append([lo,hi])
        return spans

    cuts = sorted(y+(z-y)*x/(x-w) for (x,y),(w,z) in itertools.pairwise(shore) if x*w<0)
    water = geometry["water/SURF_EAU0000000000144775"]
    crossings = [q for span in intervals(water,0) for q in span]
    if len(cuts)!=4 or len(crossings)!=4 or max(abs(a-b) for a,b in zip(cuts,crossings))>EPS:
        raise ValueError(f"Seine crossing mismatch {cuts} {crossings}")
    if math.dist(intervals(cap,0)[0],cuts[1:3])>EPS:
        raise ValueError("island does not meet river arms")
    for name,i in (("visual/Passy-bank",0),("visual/Grenelle-riverbank",3)):
        if min(abs(p[0]-cuts[i]) for e in sections(geometry[name],0) for p in e)>EPS:
            raise ValueError(f"missing riverbank {name}")
    for station in range(-500,-80):
        a,b = intervals(cap,station)[0]
        if any(min(hi,b)-max(lo,a)>EPS for lo,hi in intervals(water,station)):
            raise ValueError(f"water overlaps island at {station}")
        for bank in ("visual/Grenelle-bank","visual/Passy-bank"):
            for lo,hi in intervals(geometry[bank],station):
                if any(min(hi,q)-max(lo,p)>EPS for p,q in intervals(water,station)):
                    raise ValueError(f"bank covers river at {station}")

    paths = [list(map(project,data["TRONROUT0000000000"+suffix])) for suffix in ("193966","193965","195660")]
    segments = [e for line in paths for e in itertools.pairwise(line)]
    path = kit[meta["pathFirst"]:meta["treesFirst"]]
    if len(path)!=2*len(segments):
        raise ValueError("wrong island path length")
    for i,(a,b) in enumerate(segments):
        p,q,r = path[2*i]
        _,_,s = path[2*i+1]
        for x,y,target in ((p,s,a),(q,r,b)):
            if math.dist([(j+k)/2 for j,k in zip(x,y)][:2],target)>EPS or abs(math.dist(x,y)-4)>EPS:
                raise ValueError(f"path section {i} off mapped axis")
    trees = kit[meta["treesFirst"]:]
    near = [n for n in doc["nodes"] if n["name"].startswith("visual/Cygnes-tree-")]
    if len(near) != (8 if canopy else 0):
        raise ValueError("unexpected near tree count")
    if near:
        shared, = {n["mesh"] for n in doc["nodes"] if n["name"].startswith("visual/Grenelle-tree-")}
        ground = cap[0][0][2]
        for i,n in enumerate(near):
            name = f"visual/Cygnes-tree-{i}"
            if n["mesh"] != shared or n["name"] != name:
                raise ValueError("island tree does not share the bank mesh")
            heights = [p[2] for face in geometry[name] for p in face]
            height = 8.5 + 2.6*math.sin(1.34*i)**2
            if abs(min(heights)-ground)>EPS or abs(max(heights)-ground-height)>EPS:
                raise ValueError(f"{name} outside vertical bounds")
            x,_,z = n["translation"]
            root = ((x-ox)*v-(z-oz)*u, (x-ox)*u+(z-oz)*v)
            along = 25 + 11*(i//2)
            for a,b in segments:
                length = math.dist(a,b)
                if along <= length:
                    ds,dt = ((q-p)/length for p,q in zip(a,b))
                    offset = 5.35 if i%2 else -5.35
                    target = (a[0]+along*ds+dt*offset, a[1]+along*dt-ds*offset)
                    if math.dist(root,target)>EPS:
                        raise ValueError(f"{name} off planting row")
                    break
                along -= length
            else:
                raise ValueError("planting beyond path")
    if meta["trees"] != 118 or len(trees) != 92*(118-len(near)):
        raise ValueError("planting count or cost")
    return dict(area_m2=area(polygon),outline=len(actual),deck_crossings_m=crossings,
                path_m=sum(math.dist(*e) for e in segments),trees=meta["trees"],near=len(near),faces=len(kit))


def check(before, after, frontages=False, island=False, canopy=False):
    old, new = (read_manifest(p)["files"] for p in (before, after))

    def read(path, record):
        blob = (path.parents[1] / record["path"]).read_bytes()
        if len(blob) != record["bytes"] or hashlib.sha256(blob).hexdigest() != record["sha256"]:
            raise ValueError("unverified object")
        return blob

    if old.keys() != new.keys():
        raise ValueError("role inventory changed")
    for role, record in new.items():
        data = read(after, record)
        if role in {"route", "contact", "bollard"}:
            field, binding = ("contact_sha256", "contact") if role == "bollard" else ("scene_sha256", "visual")
            a, b = json.loads(read(before, old[role])), json.loads(data)
            if a.pop(field) != old[binding]["sha256"] or b.pop(field) != new[binding]["sha256"] or a != b:
                raise ValueError(f"unexpected change to {role}")
        elif role != "visual" and record != old[role]:
            raise ValueError(f"changed {role}")

    route = json.loads(read(after, new["route"]))
    ox, oz = route["bridge_end_xz"]
    u, v = route["bridge_direction_xz"]
    doc, meshes, digest = SOURCE(after.parents[1] / new["visual"]["path"])
    base, original, old_digest = SOURCE(before.parents[1] / old["visual"]["path"])
    if old_digest != old["visual"]["sha256"] or digest != new["visual"]["sha256"]:
        raise ValueError("unverified visual input")
    if island:
        i, = [j for j,n in enumerate(base["nodes"]) if n["name"]=="visual/Grenelle-bank"]
        if doc["nodes"][i]["mesh"] != len(meshes)-3:
            raise ValueError("unexpected bank substitution")
        base["nodes"][i] = dict(base["nodes"][i],mesh=len(meshes)-3)
    if meshes[:len(original)] != original or doc["nodes"][:len(base["nodes"])] != base["nodes"]:
        raise ValueError("source geometry changed")
    geometry = {}
    mapped = {}
    tarmac, trees, paint, stone = [], [], [], []
    tree_faces = 0
    for i, (_, matrix) in paging_affine.world_placements(doc).items():
        node = doc["nodes"][i]
        name = node["name"]
        tree = name.startswith("visual/Grenelle-tree-")
        if not tree and not name.startswith("visual/Cygnes-tree-") and not (island and name in ("visual/Cygnes","visual/Passy-bank")) and name not in ("visual/Grenelle-bank", "visual/Grenelle-riverbank", "water/SURF_EAU0000000000144775"):
            continue
        triangles = geometry[name] = []
        for part in meshes[node["mesh"]]:
            vertices = []
            for j, p in enumerate(part.positions):
                x, y, z = paging_affine.apply(matrix, p)
                vertices.append(((x-ox)*v-(z-oz)*u, (x-ox)*u+(z-oz)*v, y))
                if name == "visual/Grenelle-riverbank" and "TEXCOORD_0" in part.channels:
                    uv = part.channels["TEXCOORD_0"].values[j]
                    if math.dist(mapped.setdefault(p, uv), uv) > 1e-5:
                        raise ValueError("discontinuous masonry coordinates")
            faces = list(zip(*[iter(vertices[j] for j in part.indices)]*3, strict=True))
            triangles.extend(faces)
            if tree:
                trees.extend(vertices)
                tree_faces += len(faces)
            if name == "visual/Grenelle-riverbank":
                finish = doc["materials"][part.material]["name"]
                if finish == "mark":
                    paint.extend(faces)
                if finish == "limestone":
                    stone.extend(faces)
                if finish == "tarmac":
                    tarmac.extend(faces)
                if finish in {"leaf", "lightleaf", "trunk"}:
                    trees.extend(vertices)
                    tree_faces += len(faces)
    copies = [name for name in geometry if name.startswith("visual/Grenelle-tree-")]
    if copies and (len(copies) != 6 or tree_faces >= 6*24000):
        raise ValueError("unexpected broadleaf count or triangle budget")
    bank = geometry["visual/Grenelle-riverbank"]
    if not mapped:
        raise ValueError("no masonry UVs")
    # A missing vertical retaining face can still cover the same XZ
    # footprint. Remove it as a negative control for the 3D cut test.
    without_wall = [tri for tri in bank if max(p[2] for p in tri)-min(p[2] for p in tri) < 2]
    widths = []
    for s in range(-80, 81):
        # Move off the end edges to keep the cut inside the f32 strip.
        station = max(-79.9999, min(s, 79.9999))
        water = max(p for e in sections(geometry["water/SURF_EAU0000000000144775"], station)
                    for p in e if p[0] < 0)
        high = min(p for e in sections(geometry["visual/Grenelle-bank"], station) for p in e)
        cuts = list(sections(bank, station))
        if not connected(cuts, water, high):
            raise ValueError(f"open section at {s} m from {water} to {high}")
        if connected(list(sections(without_wall, station)), water, high):
            raise ValueError(f"negative control passed at {s} m")
        widths.append(high[0]-water[0])
    frame = VisitFrame(read_manifest(before)["frame"])
    block = json.loads((Path(__file__).parent / "visit/reference/block.geojson").read_bytes())
    port = next(f for f in block["features"] if f["id"] == "TRONROUT0000002341415441")
    axis = [frame.geographic_to_scene(*p[:2]) for p in port["geometry"]["coordinates"]]

    def distance(x, z):
        def segment(a, b):
            dx, dz = b[0]-a[0], b[1]-a[1]
            t = ((x-a[0])*dx + (z-a[1])*dz) / (dx*dx + dz*dz)
            k = min(1., max(0., t))
            return math.hypot(x-a[0]-k*dx, z-a[1]-k*dz)
        return min(segment(a, b) for a, b in itertools.pairwise(axis))

    # Recover longitudinal distances independently from the projected IGN axis.
    track = [((x-ox)*v-(z-oz)*u, (x-ox)*u+(z-oz)*v) for x, z in reversed(axis)]

    def position(s):
        length = 0.
        for a, b in itertools.pairwise(track):
            if a[0]-EPS <= s <= b[0]+EPS:
                f = (s-a[0])/(b[0]-a[0])
                return length + f*math.dist(a, b), a[1]+f*(b[1]-a[1])
            length += math.dist(a, b)
        raise ValueError("paint outside axis")

    intervals = {-1: [], 0: [], 1: []}
    for face in paint:
        ds, offsets = zip(*[(d, t-mid) for s, t, _ in face for d, mid in [position(s)]])
        band = round(sum(offsets)/3/2.725)
        if band not in intervals or any(abs(abs(t-band*2.725)-.075) > EPS for t in offsets):
            raise ValueError("bad stripe edge")
        intervals[band].append((min(ds), max(ds)))
    end = position(80)[0]
    strokes = [(d, min(d+3, end)) for d in range(0, math.ceil(end), 8)]
    phase_error = 0.
    for band, spans in intervals.items():
        merged = []
        for lo, hi in sorted(spans):
            if merged and lo <= merged[-1][1]+EPS:
                merged[-1] = (merged[-1][0], max(hi, merged[-1][1]))
            else:
                merged.append((lo, hi))
        expected = [(0., end)] if band else strokes
        if len(merged) != len(expected):
            raise ValueError(f"missing or extra paint in band {band}")
        phase_error = max(phase_error, *(math.dist(a,b) for a,b in zip(merged, expected)))
    if phase_error > EPS:
        raise ValueError("paint phase mismatch")
    errors = []
    for station in range(10, 80):
        sample = station + .0001
        points = [p[0] for e in sections(tarmac, sample) for p in e]
        if not points or abs(max(points)-min(points)-6) > EPS:
            raise ValueError(f"road width mismatch at {station}")
        mid = (max(points)+min(points))/2
        floor = min(p[1] for e in sections(tarmac, sample) for p in e)
        kerbs = list(sections(stone, sample))
        for side in (mid-3, mid+3):
            if not connected(kerbs, (side, floor), (side, floor+.12)):
                raise ValueError(f"missing kerb at {station}")
        errors.append(distance(ox+sample*v+mid*u, oz-sample*u+mid*v))
    if max(errors) > EPS:
        raise ValueError("Port de Suffren centreline mismatch")
    clearance = min(distance(ox+s*v+t*u, oz-s*u+t*v) for s, t, _ in trees)
    if clearance <= 3 or min(p[0] for p in trees) <= 14:
        raise ValueError(f"planting enters a road corridor at {clearance} m")
    relief = check_frontages(doc, meshes, base) if frontages else None
    reach = check_island(geometry,doc,route,frame,canopy) if island else None
    return dict(visual=digest, island=reach, relief=relief, triangles=len(bank), sections=len(widths), missing_wall_rejections=len(widths),
                strokes=len(strokes), max_phase_error_m=phase_error,
                port_samples=len(errors), max_axis_error_m=max(errors), tree_faces=tree_faces,
                tree_vertex_to_axis_m=clearance,
                axis_gap_m=widths[80],
                width_range_m=[min(widths), max(widths)], masonry_positions=len(mapped),
                extra_bytes=new["visual"]["bytes"]-old["visual"]["bytes"])


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("before", type=Path)
    cli.add_argument("after", type=Path)
    cli.add_argument("--frontages", action="store_true")
    cli.add_argument("--cygnes", action="store_true")
    cli.add_argument("--canopy", action="store_true")
    args = cli.parse_args()
    print(json.dumps(check(args.before, args.after, args.frontages, args.cygnes or args.canopy, args.canopy), indent=2))
