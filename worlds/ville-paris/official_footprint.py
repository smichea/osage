#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Build a separately attributed footprint from the pinned Paris Data edition."""

import argparse
from collections import defaultdict
from hashlib import sha256
import json
import math
from pathlib import Path
import time
import tomllib

import city_index as city

ROOT = Path(__file__).resolve().parents[2]
EDITION = "2026-12-03T09:00:17+00:00"
EXPORT = "b16dbdc2a5f19bbfff1d9644102695694645d8d90ce6c53b582da13e5b178729"
PUBLISHER = "Direction de l'Urbanisme - Ville de Paris"
WOODS = {"Boulogne": (16, 2.25, 48.86), "Vincennes": (12, 2.445, 48.83)}


def read_sources(root):
    assets = tomllib.loads((root / "assets/manifest.toml").read_text())["asset"]
    docs, hashes = {}, {}
    for name in ("arrondissements.geojson", "metadata.json"):
        path = "assets/paris-data/" + name
        entry, = [a for a in assets if a["path"] == path]
        data = (root / path).read_bytes()
        hashes[name] = sha256(data).hexdigest()
        if (hashes[name] != entry["sha256"] or entry["author"] != PUBLISHER
                or entry["licence"] != "ODbL-1.0" or entry["source"] != city.SOURCE + "information/"):
            raise ValueError(f"unverified Paris Data source {name}")
        docs[name] = json.loads(data)
    meta = docs["metadata.json"]
    fields = meta["metas"]["default"]
    if (hashes["arrondissements.geojson"] != EXPORT or meta["dataset_id"] != "arrondissements"
            or fields["data_processed"] != EDITION or fields["records_count"] != 20
            or fields["publisher"] != PUBLISHER or fields["license"] != "Open Database License (ODbL)"):
        raise ValueError("unexpected Paris Data edition or licence")
    return docs["arrondissements.geojson"], dict(
        dataset=city.SOURCE, attribution=PUBLISHER, edition=EDITION, licence="ODbL-1.0",
        licence_url=fields["license_url"], sha256=EXPORT, metadata_sha256=hashes["metadata.json"],
        coordinates="longitude,latitude")


def intersect_bands(a, b):
    """Intersect two linear north/south bands on the unit strip."""
    cuts = {0., 1.}
    for l0, l1 in a:
        for r0, r1 in b:
            d0, d1 = l0-r0, l1-r1
            if d0*d1 < 0:
                cuts.add(d0/(d0-d1))
    cuts = sorted(cuts)

    def at(line, u):
        return line[0] + u*(line[1]-line[0])

    for left, right in zip(cuts, cuts[1:]):
        mid = (left+right)/2
        top = max(a[0], b[0], key=lambda line: at(line, mid))
        bottom = min(a[1], b[1], key=lambda line: at(line, mid))
        if at(bottom, mid) > at(top, mid):
            yield right-left, (at(top, left), at(top, right)), (at(bottom, left), at(bottom, right))


def overlap(first, second):
    starts, stops, _ = city.boundary_events({7: first, 15: second})
    cuts = set(starts) | set(stops)
    edge = city.EDGE
    cuts.update(range(math.floor(min(cuts)/edge)*edge, math.ceil(max(cuts)), edge))
    cuts = sorted(cuts)
    active = {7: {}, 15: {}}
    shared = defaultdict(float)
    for x, end in zip(cuts, cuts[1:]):
        for key in stops.get(x, ()):
            del active[key[0]][key]
        for key, line in starts.get(x, {}).items():
            active[key[0]][key] = line
        if not all(active.values()):
            continue
        bands = [[(top, bottom) for _, top, bottom in city.spans(lines, x, end)]
                 for lines in active.values()]
        for a in bands[0]:
            for b in bands[1]:
                for fraction, top, bottom in intersect_bands(a, b):
                    for row in range(math.floor(min(top)/edge), math.ceil(max(bottom)/edge)):
                        depth = city.mean_fill(bottom, row*edge) - city.mean_fill(top, row*edge)
                        if depth > 0:
                            shared[math.floor(x/edge), row] += (end-x)*fraction*depth
    return dict(shared)


def adjusted(shapes):
    # Every pair except 7/15 goes through the strict topology check.
    cells = city.coverage({k: v for k, v in shapes.items() if k != 15})
    others = city.coverage({k: v for k, v in shapes.items() if k != 7})
    shared = overlap(shapes[7], shapes[15])
    removed = math.fsum(shared.values())
    if not 0 < removed <= 0.01:
        raise ValueError(f"unexpected 7/15 overlap {removed} m2")
    for key in shared:
        if 7 not in cells.get(key, {}) or 15 not in others.get(key, {}):
            raise ValueError("misplaced overlap")
    for key, parts in others.items():
        if 15 in parts:
            net = parts[15] - shared.get(key, 0)
            if net <= 0:
                raise ValueError("overlap consumes a contribution")
            cells[key][15] = net
    expected = city.boundary_events(shapes)[2]
    for number, area in expected.items():
        measured = math.fsum(parts.get(number, 0) for parts in cells.values())
        if abs(measured - (area - (removed if number == 15 else 0))) > 1e-5:
            raise ValueError(f"adjusted district area mismatch {number}")
    return cells, shared


def build(out, root=ROOT):
    start = time.monotonic()
    document, source = read_sources(root)
    city.pilot_crop.verify_projection()
    shapes = city.districts(document)
    cells, shared = adjusted(shapes)
    source["overlap"] = dict(credited=7, deducted=15, tiles_mm2=[
        [x, z, round(a*1e6)] for (x, z), a in sorted(shared.items())])
    path = city.publish_cells(cells, source, out)
    index = city.Directory(path)
    report = index.audit()
    surfaces = {f["properties"]["c_ar"]: f["properties"]["surface"] for f in document["features"]}
    for item in report:
        item["source_surface_m2"] = surfaces[item["c_ar"]]
        item["delta_m2"] = item["area_mm2"]/1e6 - item["source_surface_m2"]
    checkpoints = {}
    for feature in document["features"]:
        properties = feature["properties"]
        number, point = properties["c_ar"], properties["geom_x_y"]
        checkpoints[number] = city.local((point["lon"], point["lat"]))
        if index.lookup(*checkpoints[number]) != [[number, city.EDGE**2 * 1_000_000]]:
            raise ValueError(f"district control mismatch {number}")
    for wood, (n, lon, lat) in WOODS.items():
        if index.lookup(*city.local((lon, lat))) != [[n, city.EDGE**2 * 1_000_000]]:
            raise ValueError(f"missing interior control in {wood}")
    return dict(manifest=str(path), source=source, seconds=time.monotonic()-start,
                tiles=index.header["tiles"], pages=len(index.pages), directory_bytes=path.stat().st_size,
                page_bytes=sum(p[1] for p in index.pages.values()), districts=report,
                area_m2=sum(r["area_mm2"] for r in report)/1e6, overlap_m2=math.fsum(shared.values()),
                woods=WOODS, checkpoints=checkpoints)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    print(json.dumps(build(parser.parse_args().out), ensure_ascii=False))
