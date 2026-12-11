#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Audit native page geometry for legacy collision owners which straddle tile boundaries."""

import argparse
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import runpy
import struct
import tempfile
import zlib

import paging_affine
import paging_channels

HERE = Path(__file__).resolve().parent
COOK = runpy.run_path(str(HERE / "cook-pages.py"))


def triangles(parts, matrix):
    for p in parts:
        vertices = [paging_affine.apply(matrix, v) for v in p.positions]
        for a, b, c in zip(*[iter(p.indices)] * 3):
            yield vertices[a], vertices[b], vertices[c]


def stats(faces):
    area = 0.0
    moment = [0.0] * 3
    exact = Counter()
    for a, b, c in faces:
        u = [b[i] - a[i] for i in range(3)]
        v = [c[i] - a[i] for i in range(3)]
        m = 0.5 * math.hypot(
            *(
                u[(i + 1) % 3] * v[(i + 2) % 3] - u[(i + 2) % 3] * v[(i + 1) % 3]
                for i in range(3)
            )
        )
        area += m
        for i in range(3):
            moment[i] += m * (a[i] + b[i] + c[i]) / 3
        exact[tuple(sorted(tuple(p) for p in (a, b, c)))] += 1
    return dict(
        triangles=len(faces),
        distinct=len(exact),
        duplicate_faces=len(faces) - len(exact),
        area=area,
        centroid=[x / area for x in moment],
    )


def audit(source, pages):
    doc, meshes, sha = COOK["source"](source)
    index = json.loads((pages / "index.json").read_bytes())
    assert index["source_sha256"] == sha
    edge = index["edge_m"]

    def cell(p):
        return math.floor(p / edge + 0.5)

    selected = {}
    transforms = paging_affine.world_placements(doc)
    for i in COOK["tree"](doc)[1]:
        node = doc["nodes"][i]
        if not node.get("name", "").startswith(("collider/", "support/")):
            continue
        geometry = meshes[node["mesh"]]
        points, faces = paging_channels.geometry(geometry)
        matrix = transforms[i][1]
        points = [paging_affine.apply(matrix, p) for p in points]
        a, b = COOK["bounds"](points)
        owner = tuple(cell((a[k] + b[k]) * 0.5) for k in (0, 2))
        if max(b[k] - a[k] for k in (0, 2)) > edge:
            continue
        shape = paging_channels.collision_shape(i, node["name"], points, faces, False)
        physical = {
            k
            for k, _, _ in paging_channels.collision_pages(shape, cell, COOK["bounds"])
        }
        if physical - {owner}:
            selected[i] = (node["name"], list(triangles(geometry, matrix)), physical)
    actual = defaultdict(lambda: defaultdict(list))
    missing = []
    with tempfile.TemporaryDirectory() as tmp:
        glb = Path(tmp) / "page.glb"
        for t in index["tiles"]:
            key = (t["x"], t["z"])
            data = zlib.decompress((pages / t["visual"]["file"]).read_bytes()[8:])
            size = struct.unpack_from("<I", data)[0]
            draws = json.loads(data[4 : 4 + size])
            local = data[4 + size :]
            owners = {d[1] for d in draws if isinstance(d, list)}
            if local:
                glb.write_bytes(local)
                g, parts, _ = COOK["source"](glb)
                placements = paging_affine.world_placements(g)
                for j in (d for d in draws if isinstance(d, int)):
                    n = g["nodes"][j]
                    i = n["extras"]["osage_source_node"]
                    owners.add(i)
                    if i in selected:
                        actual[i][key].extend(
                            triangles(parts[n["mesh"]], placements[j][1])
                        )
            for i in set(t.get("physics", {}).get("source_nodes", [])) - owners:
                missing.append((key, i))
    assert not missing, missing
    rows = []
    for i, (name, source_faces, physical) in selected.items():
        pieces = actual[i]
        assert physical <= pieces.keys()
        before = stats(source_faces)
        after = stats([f for fs in pieces.values() for f in fs])
        assert before["duplicate_faces"] == after["duplicate_faces"], name
        rel = abs(before["area"] - after["area"]) / before["area"]
        shift = math.dist(before["centroid"], after["centroid"])
        assert rel < 1e-5 and shift < 0.0001, (name, rel, shift)
        shared = 0
        for key, faces in pieces.items():
            for component, axis in [(0, 0), (1, 2)]:
                neighbour = list(key)
                neighbour[component] += 1
                neighbour = tuple(neighbour)
                if neighbour not in pieces:
                    continue
                seam = (key[component] + 0.5) * edge

                def boundary(faces):
                    return {
                        tuple(round(c, 4) for c in p)
                        for f in faces
                        for p in f
                        if abs(p[axis] - seam) < 1e-6
                    }

                side, other = boundary(faces), boundary(pieces[neighbour])
                assert side == other, (
                    name,
                    key,
                    neighbour,
                    len(side - other),
                    len(other - side),
                )
                shared += len(side)
        assert shared, name
        rows.append(
            dict(
                owner=i,
                name=name,
                source=before,
                published=after,
                tiles=sorted(pieces),
                physical_tiles=sorted(physical),
                matched_boundary_vertices=shared,
                relative_area_error=rel,
                centroid_shift_m=shift,
            )
        )
    return dict(
        source_sha256=sha, unmatched_collision_owners=missing, checked_owners=rows
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("glb", type=Path)
    p.add_argument("pages", type=Path)
    p.add_argument("out", type=Path)
    args = p.parse_args()
    args.out.write_text(json.dumps(audit(args.glb, args.pages), indent=2) + "\n")
