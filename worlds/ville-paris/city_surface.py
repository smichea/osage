# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Measure projected terrain and water coverage against a pinned horizontal footprint."""
import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
import math
from pathlib import Path

import city_index as grid
from city_skyline import visit_geometry
import paging_affine
import pilot_crop

CLASSES = ("missing", "terrain", "water", "both")
RIVER = "SURF_EAU0000000000144775"
BLOCK = "83b80bcfb9d244bc741814778b0c61377ca3afc318259709d087d82ba49e9d31"


def surface_events(triangles, layer, starts, stops):
    # The signed crossing of a projected triangle changes its layer depth.
    # Matching internal edges of adjacent faces cancel before the sweep.
    edges = Counter()
    for triangle in triangles:
        a, b, c = (tuple(p) for p in triangle)
        if any(len(p) != 2 or not all(map(math.isfinite, p)) for p in (a, b, c)):
            raise ValueError("invalid projected triangle")
        cross = (b[0]-a[0])*(c[1]-a[1]) - (c[0]-a[0])*(b[1]-a[1])
        if not cross:
            continue
        sign = 1 if cross > 0 else -1
        for p, q in ((a,b), (b,c), (c,a)):
            if p[0] != q[0]:
                edge = tuple(sorted((p,q)))
                edges[edge] += sign if p[0] < q[0] else -sign
                if not edges[edge]:
                    del edges[edge]
    for edge, change in edges.items():
        if change:
            starts[edge[0][0]][layer, edge] = change
            stops[edge[1][0]].append((layer, edge))


def partition(events):
    # Within a vertex-free strip two lines can exchange order only once.
    lines = sorted(set(line for line, _, _ in events))
    cuts = {0., 1.}
    for i, (a, b) in enumerate(lines):
        for j in range(i):
            c, d = lines[j]
            if a > c and b < d:
                cuts.add((a-c) / ((a-c)+(d-b)))
    cuts = sorted(cuts)
    for left, right in zip(cuts, cuts[1:]):
        sub = []
        for (a,b), layer, change in events:
            u = a if left == 0 else a + (b-a)*left
            v = b if right == 1 else a + (b-a)*right
            sub.append((u+v, (u,v), layer, change))
        depth = [0,0,0,0]
        previous = None
        for _, line, layer, change in sorted(sub):
            # Channel 3 carries the lower-priority district in the pinned edition.
            owner = depth[0] or depth[3]
            if owner and previous != line:
                kind = int(depth[1] > 0) + 2*int(depth[2] > 0)
                yield owner, kind, right-left, previous, line
            depth[layer] += change
            previous = line
        if any(depth):
            raise ValueError("unbalanced surface edges")


def measure(shapes, terrain=(), water=()):
    """Return mutually exclusive areas in m² per (column, row, district)."""
    return _integrate(shapes, grid.coverage(shapes), terrain, water)


def _integrate(shapes, expected, terrain, water, secondary=None):
    starts, stops, _ = grid.boundary_events(shapes)
    incoming, leaving = defaultdict(dict), defaultdict(list)
    surface_events(terrain, 1, incoming, leaving)
    surface_events(water, 2, incoming, leaving)
    cuts = set(starts) | set(stops) | set(incoming) | set(leaving)
    cuts.update(x*grid.EDGE for x, _ in expected)
    cuts.update((x+1)*grid.EDGE for x, _ in expected)
    cuts = sorted(cuts)
    boundaries, active = {}, {}
    cells = {(x,z,n): [0.]*4 for (x,z), parts in expected.items() for n in parts}
    for x, end in zip(cuts, cuts[1:]):
        for key in stops.get(x, ()):
            del boundaries[key]
        for key in leaving.get(x, ()):
            del active[key]
        boundaries.update(starts.get(x, {}))
        active.update(incoming.get(x, {}))
        if not boundaries:
            continue
        events = []
        groups = {0: boundaries}
        if secondary is not None:
            groups = {0: {}, 3: {}}
            for key, edge in boundaries.items():
                groups[3 if key[0] == secondary else 0][key] = edge
        for channel, group in groups.items():
            for n, top, bottom in grid.spans(group, x, end):
                events.extend(((top, channel, n), (bottom, channel, -n)))
        for (layer, edge), change in active.items():
            events.append(((grid.height(edge,x), grid.height(edge,end)), layer, change))
        col = math.floor(x/grid.EDGE)
        for n, kind, fraction, top, bottom in partition(events):
            for row in range(math.floor(min(top)/grid.EDGE), math.ceil(max(bottom)/grid.EDGE)):
                base = row*grid.EDGE
                depth = grid.mean_fill(bottom, base) - grid.mean_fill(top, base)
                if depth > 0:
                    cells[col,row,n][kind] += depth * fraction * (end-x)
    for (x,z,n), values in cells.items():
        if abs(math.fsum(values) - expected[x,z][n]) > 1e-6:
            raise ValueError(f"unreconciled cell {x},{z},{n}")
    return cells


def summary(cells):
    areas = dict(zip(CLASSES, map(math.fsum, zip(*cells.values()))))
    return dict(area_m2=areas, tile_parts=len(cells),
                missing_parts=sum(v[0] > 1e-6 for v in cells.values()),
                empty_parts=sum(not any(v[1:]) for v in cells.values()))


def river_source():
    data = (pilot_crop.REFERENCE / "block.geojson").read_bytes()
    if sha256(data).hexdigest() != BLOCK:
        raise ValueError("unexpected IGN block")
    feature, = [f for f in json.loads(data)["features"] if f["id"] == RIVER]
    geometry = feature["geometry"]
    if geometry["type"] != "MultiPolygon":
        raise ValueError("unexpected river geometry")
    return [[[grid.local(p) for p in ring] for ring in poly] for poly in geometry["coordinates"]]


def pilot_water(path):
    frame, _, doc, meshes = visit_geometry(path)
    placements = paging_affine.world_placements(doc)
    matches = [(doc["nodes"][i], matrix) for i, (_, matrix) in placements.items()
               if doc["nodes"][i].get("name") == "water/"+RIVER]
    (node, matrix), = matches
    if node["extras"]["sourceId"] != RIVER:
        raise ValueError("river identity mismatch")
    triangles = []
    for part in meshes[node["mesh"]]:
        points = []
        for vertex in part.positions:
            x, _, z = paging_affine.apply(matrix, vertex)
            east, north = frame.scene_to_en(x,z)
            points.append((east-grid.ORIGIN[0], grid.ORIGIN[1]-north))
        for i in range(0,len(part.indices),3):
            triangles.append(tuple(points[k] for k in part.indices[i:i+3]))
    return triangles, len(placements)-1


def water_union(water):
    xs, zs = zip(*(point for triangle in water for point in triangle))
    left, top = min(xs), min(zs)
    right, bottom = max(xs), max(zs)
    ring = [(left,top),(right,top),(right,bottom),(left,bottom),(left,top)]
    return measure({1:[[ring]]}, water=water)


def terrain_input(path, terrain_path, window=None):
    audit = dict(terrain_triangles=0)
    terrain_source = None
    triangles = ()
    if terrain_path is not None:
        from city_terrain import Terrain
        terrain = Terrain(terrain_path)
        terrain_source = dict(manifest=terrain_path.stem, **terrain.header["source"])
        if terrain_source["data_kind"] == "georeferenced-fixture":
            raise ValueError("synthetic terrain cannot qualify pilot coverage")
        if terrain_source["data_kind"] != "provider-response" or terrain_source["visit"] != path.stem:
            raise ValueError("expected provider terrain for this visit")

        audit["terrain_rectangles"] = 0

        def counted():
            for (a,b,c,d), count in terrain.footprints(window):
                audit["terrain_triangles"] += 2*count
                audit["terrain_rectangles"] += 1
                yield a,b,d
                yield b,c,d

        triangles = counted()
    audit["terrain_source"] = terrain_source
    return triangles, audit


def municipal_report(path, terrain_path=None):
    """Apply the registered 7/15 priority inside each material interval."""
    import official_footprint as official

    document, source = official.read_sources(official.ROOT)
    grid.pilot_crop.verify_projection()
    shapes = grid.districts(document)
    expected, shared = official.adjusted(shapes)
    water, excluded = pilot_water(path)
    terrain, audit = terrain_input(path, terrain_path)
    cells = _integrate(shapes, expected, terrain, water, secondary=15)
    districts = defaultdict(dict)
    tile_totals = defaultdict(lambda: [0.]*4)
    for key, values in cells.items():
        districts[key[2]][key] = values
        for i, area in enumerate(values):
            tile_totals[key[:2]][i] += area
    total = summary(cells)
    union = math.fsum(v[2] for v in water_union(water).values())
    outside = union - math.fsum(total["area_m2"][k] for k in ("water", "both"))
    if outside < -1e-6:
        raise ValueError("city water exceeds full mesh union")
    unique = summary(tile_totals)
    shoreline = summary(measure({1:river_source()}, water=water))
    report = dict(visit=path.stem, boundary_source=source, overlap_m2=math.fsum(shared.values()),
                  empty_tiles=unique["empty_parts"], missing_tiles=unique["missing_parts"],
                  block=BLOCK, archived_river=shoreline,
                  credited=7, deducted=15, tiles=len(expected), water_feature=RIVER,
                  water_triangles=len(water), excluded_nodes=excluded, **audit,
                  outside_city_water_m2=max(0., outside), city=total,
                  districts=[dict(c_ar=n, **summary(parts)) for n, parts in sorted(districts.items())])
    return report, cells


def pilot_report(path, terrain_path=None):
    water, excluded = pilot_water(path)
    x, z, right, north = pilot_crop.verified_crop()
    w, h = right-x, north-z
    crop = [(0,0),(w,0),(w,-h),(0,-h),(0,0)]
    triangles, audit = terrain_input(path, terrain_path, (0,-h,w,0))
    square = measure({1:[[crop]]}, terrain=triangles, water=water)
    shoreline = measure({1:river_source()}, water=water)
    union = water_union(water)
    excess = math.fsum(v[2] for v in union.values()) - math.fsum(v[2] for v in shoreline.values())
    if excess < -1e-6:
        raise ValueError("intersection exceeds projected water union")
    report = dict(outside_river_m2=max(0.,excess), visit=path.stem, block=BLOCK, water_feature=RIVER,
                  water_triangles=len(water), excluded_nodes=excluded, **audit,
                  pilot=summary(square), river=summary(shoreline))
    return report, square, shoreline


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--cells", type=Path)
    parser.add_argument("--terrain", type=Path)
    parser.add_argument("--municipal", action="store_true", help="use all registered districts")
    args = parser.parse_args()
    if args.municipal:
        report, cells = municipal_report(args.manifest, args.terrain)
        if args.cells:
            args.cells.write_bytes(grid.encode(dict(report=report, fields=["x","z","c_ar",*CLASSES],
                                                     cells=[[*k,*v] for k,v in sorted(cells.items())])))
        print(json.dumps(report))
        return
    report, square, shoreline = pilot_report(args.manifest, args.terrain)
    if args.cells:
        def rows(cells):
            return [[x,z,*values] for (x,z,_), values in sorted(cells.items())]
        args.cells.write_bytes(grid.encode(dict(report=report, fields=["x","z",*CLASSES],
                                                 pilot=rows(square), river=rows(shoreline))))
    print(json.dumps(report))


if __name__ == "__main__":
    main()
