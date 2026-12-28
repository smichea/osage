# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Cook one instanced colour mesh for the eight detailed island trees."""
from hashlib import sha256
import json
import math
from pathlib import Path
import subprocess
import struct
import zlib

from city_index import ORIGIN
from city_skyline import extent, visit_geometry
from paging_affine import apply, f32, world_placements


def delta_lanes(raw, start, vertices, index_count):
    """Keep the proxy prefix and colour suffix verbatim. Predict integer bytes only."""
    offset = start+12*vertices
    end = offset+2*index_count
    encoded = bytearray(raw)
    for lane in range(12):
        row = raw[start+lane:offset:12]
        dest = start+lane*vertices
        encoded[dest+1:dest+vertices] = bytes((b-a) & 255 for a,b in zip(row,row[1:]))
        encoded[dest] = row[0]
    previous = 0
    for i, (value,) in enumerate(struct.iter_unpack("<H", raw[offset:end])):
        delta = ((value-previous+32768) & 65535)-32768
        code = (delta << 1) ^ (delta >> 15)
        encoded[offset+i] = code & 255
        encoded[offset+index_count+i] = code >> 8
        previous = value
    return encoded


def publish(visit, out, *, compact=False):
    frame, base, doc, meshes = visit_geometry(visit)
    trees = {}
    for i, (_, matrix) in world_placements(doc).items():
        node = doc["nodes"][i]
        name = node.get("name", "")
        if name.startswith("visual/Cygnes-tree-"):
            if name in trees:
                raise ValueError("duplicate island tree")
            trees[name] = node["mesh"], matrix
    names = [f"visual/Cygnes-tree-{i}" for i in range(8)]
    if set(trees) != set(names) or len({mesh for mesh,_ in trees.values()}) != 1:
        raise ValueError("expected eight shared island trees")
    part, = meshes[trees[names[0]][0]]
    material = doc["materials"][part.material]
    channel = part.channels["COLOR_0"]
    positions, indices = part.positions, part.indices
    if (not material.get("doubleSided") or material.get("alphaMode","OPAQUE") != "OPAQUE"
            or any(key.startswith("baseColor") for key in material["pbrMetallicRoughness"])
            or channel.component != 5126 or len(channel.values) != len(positions)
            or not 0 < len(positions) <= 65536 or not indices or len(indices)%3
            or min(indices) < 0 or max(indices) >= len(positions)):
        raise ValueError("unsupported tree primitive")
    rgb = bytearray()
    for color in channel.values:
        if len(color) != 3 or not all(0 <= v <= 1 for v in color):
            raise ValueError("unsupported tree colour")
        rgb.extend(round(v*255) for v in color)

    island, = [n for n in doc["nodes"] if n.get("name") == "visual/Cygnes"]
    body, = meshes[island["mesh"]]
    info = island["extras"]
    start = info["treesFirst"]*3
    if len(body.indices)-start != (info["trees"]-len(names))*92*3:
        raise ValueError("unexpected island proxy layout")
    order = body.indices[start:start+92*3]
    samples = [body.positions[i] for i in order]
    colours = body.channels["COLOR_0"]
    if colours.component != 5121 or any(colours.values[i][3] != 255 for i in order):
        raise ValueError("unexpected island proxy colours")
    trunk = extent(samples[:16*3])
    lo,hi = extent(samples)[1::3]
    bottom,top = extent(positions)[1::3]
    scale = (top-bottom)/(hi-lo)
    proxy = [(f32((x-(trunk[0]+trunk[3])/2)*scale), f32((y-lo)*scale+bottom),
              f32((z-(trunk[2]+trunk[5])/2)*scale)) for x,y,z in samples]
    proxy_indices = [len(positions)+i for i in range(len(proxy))]

    def project(p):
        east,north = frame.scene_to_en(p[0],p[2])
        return east-ORIGIN[0], base+p[1], ORIGIN[1]-north

    # Estimate each column around its own tree foot, preserving the node's
    # scale and rotation. Use the same rounded matrices as the renderer.
    origin = project(trees[names[0]][1][12:15])
    raw = bytearray()
    placed = {}
    worst = 0.
    for name in names:
        _, matrix = trees[name]
        foot = matrix[12:15]
        affine = []
        for j in (0,4,8):
            low,high = [project([foot[k]+sign*matrix[j+k] for k in range(3)]) for sign in (-1,1)]
            affine.extend(f32((b-a)/2) for a,b in zip(low,high))
            affine.append(0.)
        affine.extend(f32(a-b) for a,b in zip(project(foot),origin))
        affine.append(1.)
        raw.extend(struct.pack("<16f",*affine))
        points = placed[name] = []
        for v in positions:
            actual = tuple(a+b for a,b in zip(origin,apply(affine,v)))
            error = math.dist(actual,project(apply(matrix,v)))
            if not error <= .001:
                raise ValueError("island tree projection exceeds 1 mm")
            worst = max(worst,error)
            points.append(actual)
        points.extend(tuple(a+b for a,b in zip(origin,apply(affine,v))) for v in proxy)
    for p in proxy:
        raw.extend(struct.pack("<3f",*p))
    for i in order:
        raw.extend(bytes(colours.values[i][:3]))
    start = len(raw)
    for p in positions:
        raw.extend(struct.pack("<3f",*p))
    raw.extend(struct.pack(f"<{len(indices)}H",*indices))
    # build_riverbank emits wood, leaf patches, then woody branches.
    if len(indices) != 20143*3 or any(
            (rgb[3*v] > rgb[3*v+1]) != (i < 1795*3 or i >= (1795+13476)*3)
            for i,v in enumerate(indices)):
        raise ValueError("unexpected island tree material runs")
    script = Path(__file__).parent/"visit/route/canopy-indices.mjs"
    comparison = json.loads(subprocess.check_output(
        ["node", str(script), str(len(positions))], input=raw[start:]))
    middle = comparison.pop("indices")
    if (not 0 < len(middle) <= 19500 or len(middle)%3 or
            min(middle) < 0 or max(middle) >= len(positions)):
        raise ValueError("unexpected island middle level")
    raw.extend(struct.pack(f"<{len(middle)}H", *middle))
    raw.extend(rgb)
    if compact:
        raw = delta_lanes(raw, start, len(positions), len(indices)+len(middle))
    data = zlib.compress(raw,9)
    key = sha256(data).hexdigest()
    out.mkdir(parents=True,exist_ok=True)
    (out/(key+".z")).write_bytes(data)
    coarse = zlib.compress(raw[:start], 9)
    coarse_key = sha256(coarse).hexdigest()
    (out/(coarse_key+".z")).write_bytes(coarse)
    bounds = extent(p for points in placed.values() for p in points)
    page = dict(format="osage.paris.canopy/4" if compact else "osage.paris.canopy/3", role="illustrative", visit=visit.stem,
                sha256=key, bytes=len(data), origin=origin, bounds=bounds,
                proxy_triangles=92, vertices=len(positions), triangles=len(indices)//3, instances=len(names),
                middle_triangles=len(middle)//3, reduction=comparison,
                coarse=dict(sha256=coarse_key, bytes=len(coarse)),
                projection_error_m=worst)
    return page, placed, [*indices,*proxy_indices]
