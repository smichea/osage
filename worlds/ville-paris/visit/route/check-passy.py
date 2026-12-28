# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check the decoded avenue independently of the sweep and its cut list."""
import argparse
from collections import Counter
import hashlib
from itertools import pairwise
import json
import math
from pathlib import Path

from passy_blocks import STREET
from passy import EAUX, ACCESS, AVENUE, COOK, WORLD, VisitFrame


def read(path):
    raw = path.read_bytes()
    assert hashlib.sha256(raw).hexdigest() == path.stem
    data = json.loads(raw)
    files = data.pop("files")
    for entry in files.values():
        raw = (path.parents[1]/entry["path"]).read_bytes()
        assert len(raw) == entry["bytes"]
        assert hashlib.sha256(raw).hexdigest() == entry["sha256"]
    return data, files, lambda key: path.parents[1]/files[key]["path"]


def plan(p):
    return p[0], p[2]


def side(a, b, p):
    return (b[0]-a[0])*(p[1]-a[1]) - (b[1]-a[1])*(p[0]-a[0])


def inside(triangle, p):
    a, b, c = triangle
    signs = [side(x,y,p) for x,y in ((a,b),(b,c),(c,a))]
    return min(signs) >= 0 or max(signs) <= 0


def clearance(points, line):
    def distance(a,b,p):
        dx,dz = b[0]-a[0],b[1]-a[1]
        fraction = ((p[0]-a[0])*dx+(p[1]-a[1])*dz)/(dx*dx+dz*dz)
        t = min(1,max(0,fraction))
        return math.dist(p,(a[0]+t*dx,a[1]+t*dz))
    return min(distance(a,b,p) for p in points for a,b in pairwise(line))


def check_lots(part,lots,axis,eaux,size):
    glass = set()
    error = 0
    for lot in lots:
        a,b = lot["start"],lot["end"]
        assert len(lot["glass"]) == lot["rows"]*lot["columns"]
        for index in lot["glass"]:
            assert index not in glass
            glass.add(index)
            assert part.indices[index//4*6:index//4*6+6] == [index+i for i in (0,1,2,0,2,3)]
            for p in part.positions[index:index+4]:
                error = max(error,abs(side(a,b,plan(p))/math.dist(a,b)+.18))
                assert 0 < math.dist(a,plan(p)) < math.dist(a,b)
    triangles = len(part.indices)//3
    assert len(glass)>=300 and triangles < 60*len(glass) and error < .001
    points = set(map(plan,part.positions))
    road = clearance(points,axis)
    gap = clearance(points,eaux)
    assert road >= 6.6-.001 and gap > 5.9
    print(f"{len(lots)} buildings, {len(glass)} bays, {triangles} triangles, +{size} bytes, "
          f"depth error {error*1000:.4f} mm, avenue {road:.4f} m, junction {gap:.4f} m")


def check_branch(part,old,extras,eaux,size):
    delta = (len(part.indices)-len(old.indices))//3
    assert 0<delta<500
    vertices = part.positions
    def surface(start,stop):
        for i in range(start*3,stop*3,3):
            tri = [vertices[j] for j in part.indices[i:i+3]]
            if all(abs(y+.65)<.001 for x,y,z in tri):
                a,b,c = map(plan,tri)
                assert side(a,b,c)<0
                yield a,b,c

    def boundary(tris):
        edges = Counter(tuple(sorted(edge)) for a,b,c in tris for edge in ((a,b),(b,c),(c,a)))
        assert all(n<=2 for n in edges.values())
        return {edge for edge,n in edges.items() if n==1}

    trunk = list(surface(0,extras["walkFirst"]))
    branch = list(surface(extras["branchFirst"],extras["postsFirst"]))
    seam = boundary(trunk) & boundary(branch)
    length = sum(math.dist(a,b) for a,b in seam)
    assert abs(length-9)<.01, length
    # The entire road must be a single strip with no holes or detached faces.
    perimeter = boundary(trunk+branch)
    adjacency = {}
    for a,b in perimeter:
        adjacency.setdefault(a,set()).add(b)
        adjacency.setdefault(b,set()).add(a)
    assert all(len(n)==2 for n in adjacency.values())
    todo = [next(iter(adjacency))]
    while todo:
        todo.extend(adjacency.pop(todo.pop(),()))
    assert not adjacency, (len(adjacency),list(adjacency)[:6])
    error = max(min(math.dist(p,q) for tri in branch for q in tri) for p in eaux[1:])
    assert error<.001

    # Inspect the opening at all elevations, including curbs and lamp bases.
    a,b = eaux[:2]
    dx,dz = ((v-u)/math.dist(a,b) for u,v in zip(a,b))
    for x,y,z in vertices:
        along = (x-a[0])*dx+(z-a[1])*dz
        across = (x-a[0])*dz-(z-a[1])*dx
        if 2<along<9 and abs(across)<2.95:
            assert abs(y+.65)<.001
    print(f"+{delta} triangles, +{size} bytes, seam {length:.5f} m, "
          f"bend/end error {error*1000:.4f} mm, one perimeter")


def check(source, result, blocks, junction):
    original, old, before = read(source)
    current, new, after = read(result)
    assert original == current and old.keys() == new.keys()
    for key in old.keys()-{"visual","contact","route"}:
        assert old[key] == new[key]
    doc, meshes, digest = COOK["source"](after("visual"))
    base, prior, pinned = COOK["source"](before("visual"))
    layer = -2 if junction else -1
    if junction:
        assert pinned=="3ee4664ad103e8f9b71ca841b6a89a665b6d114c1f2afb3f30ad9fe9dbc87a47"
        assert meshes[:-2]==prior[:-2] and meshes[-1]==prior[-1]
        assert doc["nodes"][-1]==base["nodes"][-1]
        assert doc["materials"]==base["materials"]
    else:
        assert pinned == (STREET if blocks else ACCESS) and meshes[:-1] == prior
    for key in ("nodes","materials","meshes"):
        assert doc[key][:layer] == (base[key][:-2] if junction else base[key])
    for key in ("route","contact"):
        a = json.loads(before(key).read_bytes())
        b = json.loads(after(key).read_bytes())
        assert a.pop("scene_sha256") == pinned and b.pop("scene_sha256") == digest
        assert a == b
    size = new["visual"]["bytes"]-old["visual"]["bytes"]
    assert 0 < size < (64 if junction else 2048 if blocks else 500)*1024
    node = doc["nodes"][layer]
    assert node["name"] == ("visual/Passy-blocks" if blocks else "visual/Passy-avenue") and node["mesh"] == len(meshes)+layer
    part, = meshes[layer]
    assert not doc["materials"][part.material].get("doubleSided",False)
    bank, = meshes[next(n["mesh"] for n in doc["nodes"] if n["name"]=="visual/Passy-bank")]
    roof = []
    for i in range(0,len(bank.indices),3):
        points = [bank.positions[j] for j in bank.indices[i:i+3]]
        if all(abs(p[1]+.82)<.001 for p in points):
            roof.append(tuple(map(plan,points)))
    positions = part.positions
    for p in set(map(plan,positions)):
        assert any(inside(face,p) for face in roof), p
    for i in range(0,len(part.indices),3):
        a,b,c = (positions[j] for j in part.indices[i:i+3])
        x,y,z = (q-p for p,q in zip(a,b))
        u,v,w = (q-p for p,q in zip(a,c))
        normal = (y*w-z*v,z*u-x*w,x*v-y*u)
        assert sum(t*n for t,n in zip(normal,part.normals[part.indices[i]])) > 1e-8

    frame = VisitFrame(current["frame"])
    raw = (WORLD/"visit/reference/block.geojson").read_bytes()
    assert hashlib.sha256(raw).hexdigest()=="83b80bcfb9d244bc741814778b0c61377ca3afc318259709d087d82ba49e9d31"
    features = {f["id"]:f["geometry"]["coordinates"] for f in json.loads(raw)["features"]}
    axis = [frame.geographic_to_scene(*p) for key in AVENUE for p in features[key][:-1]]
    axis.append(frame.geographic_to_scene(*features[AVENUE[-1]][-1]))
    eaux = [frame.geographic_to_scene(*p) for p in features[EAUX]]
    if junction:
        check_branch(part,prior[-2][0],node["extras"],eaux,size)
    if blocks:
        return check_lots(part,node["extras"]["lots"],axis,eaux,size)
    assert len(part.indices) < 6000*3
    road = list(map(plan,positions[:node["extras"].get("roadVertices",node["extras"]["walkFirst"]*2)]))
    error = max(min(math.dist(p,q) for q in road) for p in axis)
    assert error < .001
    # Group contiguous quads into cross-sections by shared longitudinal edges.
    rows = []
    for i in range(0,len(road),4):
        a,b,c,d = road[i:i+4]
        if not rows or rows[-1][-1] != (a,b):
            rows.append([(a,b)])
        rows[-1].append((d,c))
    segments = iter(pairwise(axis))
    a,b = next(segments)
    width = 0
    previous = None
    for row in rows:
        left,right = zip(*row)
        if previous:
            assert (left[0],left[-1]) == previous
        previous = right[0],right[-1]
        for section in (left,right):
            offsets = [side(a,b,p)/math.dist(a,b) for p in section]
            assert all(x>y for x,y in pairwise(offsets))
            width = max(width,abs(offsets[0]-3.6),abs(offsets[-1]+3.6))
        if min(math.dist(b,p) for p in right)<.001 and b!=axis[-1]:
            a,b = next(segments)
    assert b==axis[-1] and width < .001
    print(f"{len(rows)} strips, {len(part.indices)//3} triangles, +{size} bytes, "
          f"axis {error*1000:.4f} mm, edge {width*1000:.4f} mm, {digest}")


def compare_views(source,result,before,after):
    pairs = []
    for path,folder in ((source,before),(result,after)):
        page = json.loads((folder/"page.json").read_bytes())
        assert page["digest"]==path.stem
        rows = page["views"]
        assert set(rows)=={"street","sunset","bridge","above","shops","eaux"}
        for name,row in rows.items():
            raw = (folder/f"passy-{name}.png").read_bytes()
            assert hashlib.sha256(raw).hexdigest()==row["image"]
        pairs.append(rows)
    old,new = pairs
    for name,row in new.items():
        assert row["calls"]==old[name]["calls"],name
        print(name,row["calls"],"draws",row["image"]!=old[name]["image"])
    for name in ("eaux","above","shops"):
        assert old[name]["image"]!=new[name]["image"],name


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source",type=Path)
    cli.add_argument("result",type=Path)
    modes = cli.add_mutually_exclusive_group()
    modes.add_argument("--blocks",action="store_true")
    modes.add_argument("--junction",action="store_true")
    cli.add_argument("--views",nargs=2,type=Path,metavar=("BEFORE","AFTER"))
    args = cli.parse_args()
    if args.views and not args.junction:
        cli.error("--views requires --junction")
    check(args.source,args.result,args.blocks,args.junction)
    if args.views:
        compare_views(args.source,args.result,*args.views)
