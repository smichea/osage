# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Plan local terrain inputs from the registered Paris footprint without network access."""
import argparse
from collections import defaultdict
import json
import math
from pathlib import Path
from urllib.parse import urlencode

import city_index as city
from city_terrain import RasterBlocks, STEP
import official_footprint as official
from pilot_scene import VisitFrame, read_manifest
import quay_mnt as mnt

CATALOGUE = "9f939d0f94094396f88d0c343c4d7e34784d9764299604d7f573e265e3eccdee"
SIDE = 2000


def tile(feature, digest, visit):
    """Match the nominal kilometre polygon to its half-pixel-shifted raster."""
    props = feature["properties"]
    catalog = dict(feature_id=feature["id"], catalogue_sha256=digest,
                   **{k:props[k] for k in ("url_mnt","systeme_planimetrique","systeme_altimetrique",
                                          "date_edition","code_mission")})
    plan = dict(manifest_sha256=visit, terrain_catalogue=catalog, windows=[])
    west, south, east, north = mnt.requests(plan)["source_tile_bbox_en_m"]
    if props["systeme_planimetrique"] != "LAMB93" or east-west != SIDE*STEP or north-south != SIDE*STEP:
        raise ValueError("unexpected IGN catalogue lattice")
    x, y = west+STEP/2, north-STEP/2
    if x%1000 or y%1000 or props["coordonnees_nw"] != f"{int(x//1000):04}-{int(y//1000):04}":
        raise ValueError("IGN tile name or grid phase mismatch")
    geometry = feature["geometry"]
    if geometry["type"] != "MultiPolygon":
        raise ValueError("unexpected IGN geometry")
    (ring,), = geometry["coordinates"]
    if len(ring) != 5 or ring[0] != ring[-1]:
        raise ValueError("expected closed IGN quadrilateral")
    points = [city.pilot_crop.projected(*p) for p in ring[:-1]]
    corners = [(x,y), (x+1000,y), (x+1000,y-1000), (x,y-1000)]
    if not any(all(math.dist(p,corners[(start+i*direction)%4]) <= .02
                   for i,p in enumerate(points))
               for start in range(4) for direction in (-1,1)):
        raise ValueError("IGN footprint disagrees with raster")
    return plan, (west,north)


def inventory(path, digest, visit):
    raw = path.read_bytes()
    if mnt.digest(raw) != digest:
        raise ValueError("unexpected IGN catalogue digest")
    document = json.loads(raw)
    features = document["features"]
    if (document["type"] != "FeatureCollection" or not features
            or document["numberMatched"] != len(features)
            or document["numberReturned"] != len(features)
            or document["crs"]["properties"]["name"] != "urn:ogc:def:crs:EPSG::4326"):
        raise ValueError("incomplete or incompatible IGN inventory")
    records, ids = {}, set()
    for feature in features:
        plan, corner = tile(feature, digest, visit)
        if corner in records or feature["id"] in ids:
            raise ValueError("ambiguous IGN inventory")
        records[corner] = plan
        ids.add(feature["id"])
    return records


def anchor(path, visit):
    (corner, plan), = inventory(path, CATALOGUE, visit).items()
    return plan, corner


def metadata_query(records):
    """Describe the centre envelope for the existing CRS:84 WFS survey."""
    centres = [city.pilot_crop.geographic(x+500,y-500)
               for x,y in (r["northwest_en_m"] for r in records)]
    xs,ys = zip(*centres)
    box = [math.floor(min(xs)*1000),math.floor(min(ys)*1000),
           math.ceil(max(xs)*1000),math.ceil(max(ys)*1000)]
    bbox = ",".join(f"{n/1000:.3f}" for n in box)+",CRS:84"
    return "https://data.geopf.fr/wfs/ows?" + urlencode(dict(
        SERVICE="WFS", VERSION="2.0.0", REQUEST="GetFeature",
        TYPENAMES="IGNF_LIDAR-HD_METADONNEE:metadata", SRSNAME="CRS:84",
        BBOX=bbox, COUNT=500, OUTPUTFORMAT="application/json"))


def needed(cell, corner):
    """Half-open sample bounds bracketing the cell plus one ring for normals."""
    x,z = cell
    west,north = corner
    c = (city.ORIGIN[0]+x*city.EDGE-west)/STEP-.5
    r = (north-city.ORIGIN[1]+z*city.EDGE)/STEP-.5
    n = int(city.EDGE/STEP)
    return math.floor(c)-1, math.floor(r)-1, math.ceil(c)+n+2, math.ceil(r)+n+2


def split(box, side=SIDE):
    left,top,right,bottom = box
    for x in range(left//side, (right-1)//side+1):
        for z in range(top//side, (bottom-1)//side+1):
            yield (x,z), (max(0,left-x*side), max(0,top-z*side),
                          min(side,right-x*side), min(side,bottom-z*side))


def union(boxes):
    """Merge touching column intervals and continue equal spans across row bands."""
    cuts = sorted({v for _,t,_,b in boxes for v in (t,b)})
    active = {}
    for y in cuts:
        spans = []
        for l,r in sorted((l,r) for l,t,r,b in boxes if t <= y < b):
            if spans and l <= spans[-1][1]:
                spans[-1] = spans[-1][0], max(r,spans[-1][1])
            else:
                spans.append((l,r))
        current = {span:active.pop(span,y) for span in spans}
        for (l,r), top in active.items():
            yield l,top,r,y
        active = current


def area(box):
    l,t,r,b = box
    return (r-l)*(b-t)


def local_windows(plan, corner, boxes):
    west,north = corner
    windows = []
    for i,(l,t,r,b) in enumerate(boxes):
        # The quay planner includes both endpoints. Use first and last centres.
        bounds = [west+(l+.5)*STEP, north-(b-.5)*STEP,
                  west+(r-.5)*STEP, north-(t+.5)*STEP]
        windows.append(dict(axis="municipal", role=str(i), bbox_en_m=bounds))
    result = dict(plan, windows=windows)
    for crop, (l,t,r,b) in zip(mnt.requests(result)["windows"], boxes, strict=True):
        if crop["tile_col_row_origin"] != [l,t] or crop["size_px"] != [r-l,b-t]:
            raise ValueError("terrain window round trip mismatch")
    return result


def build(visit, catalogue, out, *, extra=None):
    manifest = read_manifest(visit)
    VisitFrame(manifest["frame"])
    if manifest["frame"]["vertical"] != "NGF-IGN69":
        raise ValueError("unknown elevation datum")
    plan, corner = anchor(catalogue, visit.stem)
    available = {corner:plan}
    if extra:
        records = inventory(Path(extra[0]),extra[1],visit.stem)
        for key, candidate in records.items():
            if key == corner:
                expected = dict(plan["terrain_catalogue"], catalogue_sha256=extra[1])
                if candidate["terrain_catalogue"] != expected:
                    raise ValueError("IGN inventory conflicts with pinned Grenelle record")
            else:
                available[key] = candidate
    footprint = official.build(out/"footprint")
    root = Path(footprint["manifest"])
    directory = city.Directory(root)
    slots, districts = defaultdict(list), defaultdict(set)
    separate = 0
    for key in directory.pages:
        for cell, parts in directory.page(*key).items():
            box = needed(cell,corner)
            separate += area(box)
            for slot, crop in split(box):
                slots[slot].append(crop)
                for district,_ in parts:
                    districts[district].add(slot)

    controls = {}
    points = [(str(n),n,point) for n,point in footprint["checkpoints"].items()]
    points.extend((name,n,city.local((lon,lat))) for name,(n,lon,lat) in official.WOODS.items())
    for name,n,(x,z) in points:
        box = needed((math.floor(x/city.EDGE),math.floor(z/city.EDGE)),corner)
        keys = sorted(slot for slot,_ in split(box))
        if not districts[n].issuperset(keys):
            raise ValueError(f"unplanned control {name}")
        controls[name] = keys

    base_x = min(x for x,_ in slots)
    base_z = min(z for _,z in slots)
    records, blocks = [], set()
    for (x,z), fragments in sorted(slots.items()):
        boxes = sorted(union(fragments))
        for l,t,r,b in boxes:
            dx,dz = (x-base_x)*SIDE, (z-base_z)*SIDE
            blocks.update(k for k,_ in split((l+dx,t+dz,r+dx,b+dz), RasterBlocks.SIDE))
        west, north = corner[0]+x*SIDE*STEP, corner[1]-z*SIDE*STEP
        item = dict(offset_xz=[x,z], northwest_en_m=[west,north], boxes_px=boxes,
                    samples=sum(map(area,boxes)), status="unverified")
        if (west,north) in available:
            local = local_windows(available[west,north], (west,north), boxes)
            local["footprint"] = dict(sha256=root.stem, source=footprint["source"])
            raw = city.encode(local)
            item.update(status="catalogued", plan=mnt.digest(raw)+".json")
            (out/item["plan"]).write_bytes(raw)
        records.append(item)
    count = sum(item["samples"] for item in records)
    summary = dict(cells=directory.header["tiles"], slots=len(records),
                   catalogued_slots=sum(r["status"] == "catalogued" for r in records),
                   catalogued_samples=sum(r["samples"] for r in records if r["status"] == "catalogued"),
                   windows=sum(len(r["boxes_px"]) for r in records), samples=count,
                   separate_samples=separate, full_slot_samples=SIDE**2*len(records),
                   float32_bytes=4*count, scratch_bytes=len(blocks)*RasterBlocks.BYTES)
    report = dict(format="osage.paris.terrain-plan/1", visit=visit.stem, footprint=root.stem,
                  source=footprint["source"], anchor=plan["terrain_catalogue"], step_m=STEP,
                  slot_side_px=SIDE, summary=summary, controls=controls,
                  district_slots={n:sorted(keys) for n,keys in districts.items()}, slots=records)
    report["metadata_query"] = metadata_query(records)
    if extra:
        report["inventory_sha256"] = extra[1]
    (out/"terrain-plan.json").write_bytes(city.encode(report))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("visit", "catalogue", "out"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--inventory", nargs=2, metavar=("FILE", "SHA256"),
                        help="additional local WFS response and its reviewed digest")
    args = parser.parse_args()
    print(json.dumps(build(args.visit, args.catalogue, args.out, extra=args.inventory)["summary"]))
