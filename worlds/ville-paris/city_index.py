#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Build a sparse horizontal boundary directory for Paris, without terrain payloads."""

import argparse
from collections import defaultdict
from hashlib import sha256
import json
import math
from pathlib import Path
import time

import pilot_crop

EDGE = 81
SIDE = 9
ORIGIN = tuple(pilot_crop.verified_crop()[:2])
SOURCE = "https://opendata.paris.fr/explore/dataset/arrondissements/"
FORMAT = "osage.paris.footprint/1"


def encode(value):
    return json.dumps(value, allow_nan=False, sort_keys=True, separators=(",", ":")).encode()


def local(point):
    if (len(point) != 2 or any(type(v) not in (int, float) for v in point)
            or not (2 < point[0] < 3 and 48 < point[1] < 49)):
        raise ValueError("expected Paris longitude, latitude")
    east, north = pilot_crop.projected(*point)
    return east - ORIGIN[0], ORIGIN[1] - north


def districts(document):
    if document.get("type") != "FeatureCollection":
        raise ValueError("expected an arrondissement FeatureCollection")
    crs = document.get("crs")
    if crs and crs["properties"]["name"] not in (
            "urn:ogc:def:crs:OGC:1.3:CRS84", "EPSG:4326", "urn:ogc:def:crs:EPSG::4326"):
        raise ValueError("expected geographic GeoJSON")
    result = {}
    for feature in document["features"]:
        properties = {k.lower(): v for k, v in feature["properties"].items()}
        number = properties.get("c_ar")
        if type(number) is not int or not 1 <= number <= 20 or number in result:
            raise ValueError("missing, duplicate or invalid c_ar")
        if str(properties.get("c_arinsee")) != str(75100 + number):
            raise ValueError("inconsistent municipal code")
        shape = feature["geometry"]
        if shape["type"] not in ("MultiPolygon", "Polygon"):
            raise ValueError("expected polygons")
        polys = shape["coordinates"]
        if shape["type"] == "Polygon":
            polys = [polys]
        if not polys or not all(polys):
            raise ValueError("empty district")
        result[number] = [[[local(p) for p in ring] for ring in poly] for poly in polys]
    if set(result) != set(range(1, 21)):
        raise ValueError("expected all twenty municipal arrondissements")
    return result


def height(edge, x):
    (a, b), (c, d) = edge
    if x == c:
        return d
    return b + (d - b) * ((x - a) / (c - a))


def mean_fill(edge, base):
    """Mean height below a linear edge in a row, clamped to [0, EDGE]."""
    a, b = sorted((edge[0] - base, edge[1] - base))
    if b <= 0:
        return 0
    if a >= EDGE:
        return EDGE
    if a >= 0 and b <= EDGE:
        return (a + b) / 2
    low, high = max(a, 0), min(b, EDGE)
    return ((high - low) * (high + low) / 2 + max(0, b - EDGE) * EDGE) / (b - a)


def spans(active, x, end):
    # Pair crossings within each ring. Sweep the resulting intervals
    # from north to south, subtracting holes before combining districts.
    groups = defaultdict(list)
    for (number, part, ring, _), edge in active.items():
        groups[number, part, ring].append((height(edge, x), height(edge, end)))
    events = []
    for (number, part, ring), lines in groups.items():
        lines.sort()
        if len(lines) % 2:
            raise ValueError("open boundary")
        for i, line in enumerate(lines):
            entering = (i % 2 == 0) != (ring > 0)
            events.append((line, entering, (number, part)))
    owner = previous = None
    for line, entering, key in sorted(events):
        if previous is not None and line[1] < previous[1] - 1e-8:
            raise ValueError("crossing boundaries")
        if entering:
            if owner is not None:
                raise ValueError("overlapping districts or polygons")
            owner = key
        else:
            if key != owner:
                raise ValueError("hole outside polygon or overlapping districts")
            if line != previous:
                yield owner[0], previous, line
            owner = None
        previous = line
    if owner is not None:
        raise ValueError("unclosed interval")


def boundary_events(shapes):
    starts, stops = defaultdict(dict), defaultdict(list)
    expected = defaultdict(float)
    for number, polys in shapes.items():
        for part, poly in enumerate(polys):
            for ring, points in enumerate(poly):
                if len(points) < 4 or points[0] != points[-1]:
                    raise ValueError("expected closed rings")
                area = pilot_crop.area(points)
                if not math.isfinite(area) or area <= 0:
                    raise ValueError("degenerate boundary")
                expected[number] += area if not ring else -area
                for i, (a, b) in enumerate(zip(points, points[1:])):
                    if a[0] == b[0]:
                        continue
                    left, right = sorted((a, b))
                    key = number, part, ring, i
                    starts[left[0]][key] = left, right
                    stops[right[0]].append(key)
    return starts, stops, expected


def coverage(shapes):
    starts, stops, expected = boundary_events(shapes)
    cuts = set(starts) | set(stops)
    if not cuts:
        raise ValueError("empty footprint")
    cuts.update(range(math.floor(min(cuts) / EDGE) * EDGE, math.ceil(max(cuts)), EDGE))
    cuts = sorted(cuts)
    active, cells = {}, defaultdict(lambda: defaultdict(float))
    for x, end in zip(cuts, cuts[1:]):
        for key in stops.get(x, ()):
            del active[key]
        active.update(starts.get(x, {}))
        col = math.floor(x / EDGE)
        for number, top, bottom in spans(active, x, end):
            for row in range(math.floor(min(top) / EDGE), math.ceil(max(bottom) / EDGE)):
                depth = mean_fill(bottom, row * EDGE) - mean_fill(top, row * EDGE)
                if depth > 0:
                    cells[col, row][number] += (end - x) * depth
    for number, area in expected.items():
        measured = math.fsum(parts.get(number, 0) for parts in cells.values())
        if area <= 0 or abs(measured - area) > 1e-5:
            raise ValueError(f"{number}: area discrepancy {measured - area}")
    return cells


def bounds(cells):
    xs, zs = zip(*cells)
    return [min(xs), min(zs), max(xs) + 1, max(zs) + 1]


def publish(shapes, source, out):
    return publish_cells(coverage(shapes), source, out)


def publish_cells(cells, source, out):
    pages, totals = defaultdict(list), defaultdict(lambda: [0, 0])
    for (x, z), parts in sorted(cells.items()):
        if sum(parts.values()) > EDGE**2 + 1e-6:
            raise ValueError("overfull city cell")
        # Square millimetres. Retain even a sub-unit positive sliver.
        contributions = []
        for number, area in sorted(parts.items()):
            units = max(1, round(area * 1_000_000))
            contributions.append([number, units])
            totals[number][0] += 1
            totals[number][1] += units
        pages[x // SIDE, z // SIDE].append([x, z, contributions])
    out.mkdir(parents=True, exist_ok=True)
    records = []
    for (x, z), tiles in sorted(pages.items()):
        data = encode(tiles)
        digest = sha256(data).hexdigest()
        (out / (digest + ".json")).write_bytes(data)
        records.append([x, z, len(tiles), len(data), digest])
    manifest = dict(format=FORMAT, source=source, crs="EPSG:2154", origin_en_m=ORIGIN,
                    axes=["east", "south"], tile_m=EDGE, page_side=SIDE, pages=records,
                    bounds_xz_exclusive=bounds(cells), area_unit="mm2",
                    districts=[[n, *totals[n]] for n in sorted(totals)], tiles=len(cells))
    data = encode(manifest)
    path = out / (sha256(data).hexdigest() + ".json")
    path.write_bytes(data)
    return path


class Directory:
    """Load only the directory and pages containing the queried coordinates."""

    def __init__(self, path):
        data = path.read_bytes()
        if sha256(data).hexdigest() + ".json" != path.name:
            raise ValueError("directory digest mismatch")
        self.base = path.parent
        self.header = h = json.loads(data)
        if (h["format"], h["origin_en_m"], h["axes"], h["crs"], h["tile_m"], h["page_side"]) != (
                FORMAT, list(ORIGIN), ["east", "south"], "EPSG:2154", EDGE, SIDE):
            raise ValueError("incompatible footprint")
        self.pages = {(x, z): (count, size, key) for x, z, count, size, key in h["pages"]}
        if (not self.pages or len(self.pages) != len(h["pages"]) or h["area_unit"] != "mm2"
                or any(not 1 <= p[0] <= SIDE**2 for p in self.pages.values())
                or sum(p[0] for p in self.pages.values()) != h["tiles"]):
            raise ValueError("invalid page inventory")

    def page(self, x, z):
        meta = self.pages.get((x, z))
        if not meta:
            return {}
        count, size, key = meta
        if len(key) != 64 or any(c not in "0123456789abcdef" for c in key):
            raise ValueError("invalid page key")
        data = (self.base / (key + ".json")).read_bytes()
        if len(data) != size or sha256(data).hexdigest() != key:
            raise ValueError("page digest mismatch")
        rows = json.loads(data)
        if len(rows) != count:
            raise ValueError("unexpected page length")
        cells = {(i, j): parts for i, j, parts in rows}
        if len(cells) != count or any((i // SIDE, j // SIDE) != (x, z) for i, j in cells):
            raise ValueError("misplaced or duplicate tile")
        for parts in cells.values():
            if (not parts or len(set(n for n, _ in parts)) != len(parts)
                    or any(type(n) is not int or not 1 <= n <= 20 or type(a) is not int or a <= 0
                           for n, a in parts)
                    or sum(a for _, a in parts) > EDGE**2 * 1_000_000 + len(parts)):
                raise ValueError("invalid tile contributions")
        return cells

    def audit(self):
        """Check all pages offline. Shared pages count once per touching district."""
        totals = defaultdict(lambda: [0, 0, 0, 0])
        extents = []
        for key, (_, size, _) in self.pages.items():
            cells = self.page(*key)
            x, z, end_x, end_z = bounds(cells)
            extents.extend([(x, z), (end_x - 1, end_z - 1)])
            seen = set()
            for parts in cells.values():
                for number, area in parts:
                    seen.add(number)
                    totals[number][0] += 1
                    totals[number][1] += area
            for number in seen:
                totals[number][2] += 1
                totals[number][3] += size
        if (bounds(extents) != self.header["bounds_xz_exclusive"]
                or [[n, *totals[n][:2]] for n in sorted(totals)] != self.header["districts"]):
            raise ValueError("inconsistent city summary")
        return [dict(c_ar=n, tiles=t, area_mm2=a, pages=p, reachable_page_bytes=b)
                for n, (t, a, p, b) in sorted(totals.items())]

    def lookup(self, x, z):
        i, j = math.floor(x / EDGE), math.floor(z / EDGE)
        return self.page(i // SIDE, j // SIDE).get((i, j), [])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("geojson", type=Path)
    parser.add_argument("out", type=Path)
    for key in ("sha256", "edition", "licence"):
        parser.add_argument("--" + key, required=True)
    args = parser.parse_args()
    if not args.edition.strip() or not args.licence.strip():
        parser.error("edition and licence must be nonempty")
    start = time.monotonic()
    raw = args.geojson.read_bytes()
    if sha256(raw).hexdigest() != args.sha256:
        parser.error("boundary digest mismatch")
    pilot_crop.verify_projection()
    shapes = districts(json.loads(raw))
    source = dict(dataset=SOURCE, attribution="Ville de Paris", edition=args.edition,
                  licence=args.licence, sha256=args.sha256, coordinates="longitude,latitude")
    path = publish(shapes, source, args.out)
    directory = Directory(path)
    report = directory.audit()
    print(json.dumps(dict(manifest=str(path), seconds=time.monotonic()-start,
                          tiles=directory.header["tiles"], pages=len(directory.pages),
                          directory_bytes=path.stat().st_size,
                          page_bytes=sum(p[1] for p in directory.pages.values()),
                          districts=report)))


if __name__ == "__main__":
    main()
