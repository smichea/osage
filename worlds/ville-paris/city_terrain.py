# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Build native half-metre terrain pages from verified local IGN window receipts."""
import argparse
from collections import defaultdict
import json
import math
from pathlib import Path
import struct
import tempfile
import zlib

from city_index import EDGE, ORIGIN, encode
import quay_mnt as mnt

V1 = "osage.paris.terrain/1"
FORMAT = "osage.paris.terrain/2"
STEP = .5
CORNERS = ((0,0), (0,1), (1,1), (1,0))


def mosaic(expected, receipt_file):
    return _merge(expected, receipt_file, receipt_file.read_bytes(), {}, (0,0))


def _merge(expected, receipt_file, raw, samples, offset):
    receipt = json.loads(raw)
    received = set()
    duplicates = 0
    vertical_keys = {}
    for entry, crop, image, info in mnt.verified_rasters(expected, receipt_file, receipt):
        received.add(entry["window"])
        vertical_keys[entry["window"]] = info["geotiff_vertical_crs"]
        c, r = crop["tile_col_row_origin"]
        c += offset[0]
        r += offset[1]
        nodata = float(info["nodata"])
        pixels = image.load()
        if isinstance(samples, RasterBlocks):
            duplicates += samples.ingest(c, r, image, nodata)
            continue
        for row in range(image.height):
            for col in range(image.width):
                key = c+col, r+row
                height = pixels[col, row]
                if not math.isfinite(height) or height == nodata:
                    height = None
                if key in samples:
                    if samples[key] != height:
                        raise ValueError(f"inconsistent elevations at catalogue pixel {key}")
                    duplicates += 1
                else:
                    samples[key] = height
    if not received:
        raise ValueError("no terrain windows")
    source = dict(data_kind=receipt["data_kind"], receipt_sha256=mnt.digest(raw),
                  catalogue_sha256=expected["catalogue_sha256"],
                  catalogue_id=expected["catalogue_id"], visit=expected["visit_manifest_sha256"],
                  geotiff_vertical_crs=vertical_keys,
                  windows=sorted(received), duplicate_samples=duplicates,
                  missing_windows=sorted({w["window"] for w in expected["windows"]} - received))
    return samples, source


def owner(origin, c, r):
    # The north-west sample owns the quad, even if its far edge crosses a tile line.
    return (math.floor((origin[0]+c*STEP)/EDGE), math.floor((origin[1]+r*STEP)/EDGE))


def seam_normals(groups, samples):
    """Sum incident face normals at vertices belonging to multiple pages."""
    seen, shared = set(), set()
    for quads in groups.values():
        vertices = {(c+i,r+j) for c,r in quads for i,j in CORNERS}
        shared.update(seen.intersection(vertices))
        seen.update(vertices)
    normals = {}
    for c,r in shared:
        dx = dz = count = 0
        for i,j in CORNERS:
            col, row = c-i, r-j
            nw,sw,se,ne = (samples.get((col+x,row+z)) for x,z in CORNERS)
            if None in (nw,sw,se,ne):
                continue
            # NW, SW, SE, NE. Each cross product has the same factor STEP.
            if (i,j) != (1,1):
                dx += nw-ne
                dz += nw-sw
                count += 1
            if (i,j) != (0,0):
                dx += sw-se
                dz += ne-se
                count += 1
        normal = dx, count*STEP, dz
        length = math.hypot(*normal)
        normals[c,r] = [v/length for v in normal]
    return normals


def _groups(samples, origin):
    groups = defaultdict(list)
    for c,r in sorted(samples):
        if all(samples.get((c+i,r+j)) is not None for i,j in CORNERS):
            groups[owner(origin,c,r)].append((c,r))
    return groups


def publish(samples, origin, source, out):
    groups = _groups(samples, origin)
    normals = seam_normals(groups, samples)
    pages = ((tile, quads, samples, normals) for tile,quads in sorted(groups.items()))
    return _publish(pages, origin, source, out, len(samples), sum(v is None for v in samples.values()))


def _publish(pages, origin, source, out, count, nodata):
    out.mkdir(parents=True, exist_ok=True)
    records = []
    for tile, quads, samples, normals in pages:
        records.append(_write_page(out, origin, tile, quads, samples, normals))
    if not records:
        raise ValueError("no complete terrain quads")
    raw = encode(dict(format=FORMAT, origin_en_m=ORIGIN, first_center_xz=origin, step_m=STEP,
                      horizontal="EPSG:2154", vertical="NGF-IGN69", tile_m=EDGE,
                      source=source, samples=count, nodata=nodata,
                      pages=records))
    path = out / (mnt.digest(raw)+".json")
    path.write_bytes(raw)
    return path


def _write_page(out, origin, tile, quads, samples, normals):
    vertices = sorted({(c+i,r+j) for c,r in quads for i,j in CORNERS})
    index = {v:k for k,v in enumerate(vertices)}
    rows = [[c,r,samples[c,r]] for c,r in vertices]
    seams = [[index[v], *normals[v]] for v in vertices if v in normals]
    data = zlib.compress(encode([rows, [index[q] for q in quads], seams]), 9)
    digest = mnt.digest(data)
    (out / (digest+".z")).write_bytes(data)
    c0,r0 = map(min,zip(*vertices))
    c1,r1 = map(max,zip(*vertices))
    bounds = [origin[0]+c0*STEP, origin[1]+r0*STEP, origin[0]+c1*STEP, origin[1]+r1*STEP]
    return dict(tile=tile, bounds_xz=bounds, sha256=digest, bytes=len(data),
                        vertices=len(rows), quads=len(quads), seams=len(seams))


class RasterBlocks:
    """Stage sparse catalogue blocks and read a small halo for each mesh page."""

    SIDE = int(EDGE / STEP)
    # Zero is unwritten. Preserve NoData and JSON integer versus float heights.
    CELL = struct.Struct("<Bd")
    BYTES = SIDE * SIDE * CELL.size

    def __init__(self, file, origin):
        self.file = file
        self.origin = origin
        self.offsets = {}
        self.tiles = set()
        self.count = self.nodata = 0

    def blocks(self, left, top, right, bottom):
        n = self.SIDE
        for x in range(left//n, (right-1)//n+1):
            for z in range(top//n, (bottom-1)//n+1):
                yield (x,z), range(max(left,x*n), min(right,(x+1)*n)), range(
                    max(top,z*n), min(bottom,(z+1)*n))

    def _read(self, block):
        self.file.seek(self.offsets[block])
        data = bytearray(self.BYTES)
        if self.file.readinto(data) != self.BYTES:
            raise OSError("short terrain scratch read")
        return data

    def ingest(self, c, r, image, nodata):
        right, bottom = c+image.width, r+image.height
        x0,z0 = owner(self.origin,c,r)
        x1,z1 = owner(self.origin,right-1,bottom-1)
        self.tiles.update((x,z) for x in range(x0,x1+1) for z in range(z0,z1+1))
        pixels = image.load()
        duplicates = 0
        n = self.SIDE
        for block, cols, rows in self.blocks(c,r,right,bottom):
            if block in self.offsets:
                data = self._read(block)
            else:
                self.offsets[block] = len(self.offsets)*self.BYTES
                data = bytearray(self.BYTES)
            for row in rows:
                base = (row%n)*n
                for col in cols:
                    pos = (base+col%n)*self.CELL.size
                    height = pixels[col-c,row-r]
                    invalid = not math.isfinite(height) or height == nodata
                    if data[pos]:
                        tag, old = self.CELL.unpack_from(data, pos)
                        if (tag == 1) != invalid or (not invalid and height != old):
                            raise ValueError(f"inconsistent elevations at catalogue pixel {(col,row)}")
                        duplicates += 1
                        continue
                    tag = 1 if invalid else 2 if isinstance(height,int) else 3
                    self.CELL.pack_into(data, pos, tag, height)
                    self.count += 1
                    self.nodata += invalid
            self.file.seek(self.offsets[block])
            self.file.write(data)
        return duplicates

    def window(self, tile):
        # A boundary vertex needs the quad on either side. Allow one extra
        # sample for rounding at a boundary and let owner() decide membership.
        x,z = tile
        left = math.floor((x*EDGE-self.origin[0])/STEP)-2
        top = math.floor((z*EDGE-self.origin[1])/STEP)-2
        n = self.SIDE
        samples = {}
        for block, cols, rows in self.blocks(left,top,left+n+5,top+n+5):
            if block not in self.offsets:
                continue
            data = self._read(block)
            for row in rows:
                base = (row%n)*n
                for col in cols:
                    tag, height = self.CELL.unpack_from(data, (base+col%n)*self.CELL.size)
                    if tag > 1:
                        samples[col,row] = int(height) if tag == 2 else height
        return samples

    def pages(self):
        for tile in sorted(self.tiles):
            samples = self.window(tile)
            groups = _groups(samples, self.origin)
            if tile in groups:
                yield tile, groups[tile], samples, seam_normals(groups, samples)


def cook(plan, receipt, out):
    return cook_many([(plan, receipt)], out)


def cook_many(inputs, out, *, in_memory=False):
    """Join verified windows in a common lattice before building any faces."""
    jobs = [(mnt.requests(plan), receipt, receipt.read_bytes()) for plan, receipt in inputs]
    if not jobs:
        raise ValueError("no terrain inputs")
    if len({job["visit_manifest_sha256"] for job,_,_ in jobs}) != 1:
        raise ValueError("different terrain visits")
    left = min(job["source_tile_bbox_en_m"][0] for job,_,_ in jobs)
    top = max(job["source_tile_bbox_en_m"][3] for job,_,_ in jobs)
    origin = [left+STEP/2-ORIGIN[0], ORIGIN[1]-top+STEP/2]
    if in_memory:
        samples = {}
        source = _collect(jobs, samples, left, top)
        return publish(samples, origin, source, out)
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryFile(dir=out) as file:
        blocks = RasterBlocks(file, origin)
        source = _collect(jobs, blocks, left, top)
        return _publish(blocks.pages(), origin, source, out, blocks.count, blocks.nodata)


def _collect(jobs, samples, left, top):
    sources = []
    # Canonical ordering assigns overlap counts to the same receipt on every run.
    def order(job):
        expected, _, raw = job
        return encode(expected), mnt.digest(raw)

    for expected, receipt, raw in sorted(jobs, key=order):
        west, _, _, north = expected["source_tile_bbox_en_m"]
        col, row = (west-left)/STEP, (top-north)/STEP
        if not col.is_integer() or not row.is_integer():
            raise ValueError("misaligned terrain grids")
        offset = int(col), int(row)
        _, source = _merge(expected, receipt, raw, samples, offset)
        if sources and sources[0]["data_kind"] != source["data_kind"]:
            raise ValueError("mixed terrain provenance")
        if len(jobs) > 1:
            source["offset_col_row"] = offset
        sources.append(source)
    if len(jobs) > 1:
        source = dict(data_kind=source["data_kind"], visit=source["visit"], inputs=sources,
                      duplicate_samples=sum(s["duplicate_samples"] for s in sources))
    return source


def rectangles(quads):
    """Cover integer quad starts with disjoint half-open rectangles."""
    rows = defaultdict(list)
    for c,r in quads:
        rows[r].append(c)
    active = {}
    previous = None
    for r, columns in sorted(rows.items()):
        if previous is not None and r != previous+1:
            for (left,right), top in active.items():
                yield left, top, right, previous+1
            active.clear()
        following = {}
        columns.sort()
        left = end = columns[0]
        for c in columns:
            if c != end:
                following[left,end] = active.pop((left,end), r)
                left = c
            end = c+1
        following[left,end] = active.pop((left,end), r)
        for (left,right), top in active.items():
            yield left, top, right, r
        active, previous = following, r
    for (left,right), top in active.items():
        yield left, top, right, previous+1


class Terrain:
    def __init__(self, path):
        raw = path.read_bytes()
        if path.name != mnt.digest(raw)+".json":
            raise ValueError("terrain directory digest mismatch")
        self.base = path.parent
        self.header = h = json.loads(raw)
        if h["format"] not in (V1,FORMAT) or (h["origin_en_m"],h["step_m"],h["horizontal"],h["vertical"],h["tile_m"]) != (
                list(ORIGIN),STEP,"EPSG:2154","NGF-IGN69",EDGE):
            raise ValueError("terrain grid mismatch")
        self.origin = h["first_center_xz"]
        self.pages = {tuple(p["tile"]):p for p in h["pages"]}
        if not self.pages or len(self.pages) != len(h["pages"]):
            raise ValueError("duplicate or empty terrain pages")

    def _grid(self, tile):
        page = self.pages[tile]
        key = page["sha256"]
        if len(key) != 64 or any(c not in "0123456789abcdef" for c in key):
            raise ValueError("invalid terrain object key")
        data = (self.base / (key+".z")).read_bytes()
        if len(data) != page["bytes"] or mnt.digest(data) != key:
            raise ValueError("terrain page digest mismatch")
        payload = json.loads(zlib.decompress(data))
        if self.header["format"] == V1:
            rows, starts = payload
        else:
            rows, starts, seams = payload
            if (len(seams) != page["seams"] or len({s[0] for s in seams}) != len(seams)
                    or any(not 0 <= i < len(rows) or not y > 0
                           or not math.isclose(math.hypot(x,y,z), 1.) for i,x,y,z in seams)):
                raise ValueError("invalid terrain normals")
        index = {(c,r):i for i,(c,r,_) in enumerate(rows)}
        if (len(index) != len(rows) or len(rows) != page["vertices"]
                or len(set(starts)) != len(starts) or len(starts) != page["quads"]):
            raise ValueError("terrain page inventory mismatch")
        if any(type(c) is not int or type(r) is not int or not math.isfinite(y)
               for c,r,y in rows):
            raise ValueError("invalid terrain sample")
        for k in starts:
            if type(k) is not int or not 0 <= k < len(rows):
                raise ValueError("invalid terrain vertex")
            c,r,_ = rows[k]
            if owner(self.origin,c,r) != tile:
                raise ValueError("terrain ownership mismatch")
            if any((c+i,r+j) not in index for i,j in CORNERS):
                raise ValueError("incomplete terrain quad")
        return rows, starts, index

    def page(self, tile):
        rows, starts, index = self._grid(tile)
        points = [(self.origin[0]+c*STEP, y, self.origin[1]+r*STEP) for c,r,y in rows]
        faces = []
        for k in starts:
            c,r,_ = rows[k]
            a,b,c1,d = (index[c+i,r+j] for i,j in CORNERS)
            faces.extend(((a,b,d), (b,c1,d)))
        return points, faces

    def _tiles(self, window):
        for tile, page in self.pages.items():
            x,z,right,bottom = page["bounds_xz"]
            if window and (right < window[0] or bottom < window[1] or x > window[2] or z > window[3]):
                continue
            yield tile

    def footprints(self, window=None):
        """Yield projected rectangle corners and original quad counts."""
        x,z = self.origin
        for tile in self._tiles(window):
            rows, starts, _ = self._grid(tile)
            for l,t,r,b in rectangles(rows[k][:2] for k in starts):
                left, right = x+l*STEP, x+r*STEP
                top, bottom = z+t*STEP, z+b*STEP
                yield ((left,top), (left,bottom), (right,bottom), (right,top)), (r-l)*(b-t)

    def projected(self, window=None):
        """Iterate whole intersecting pages for city_surface.measure."""
        for tile in self._tiles(window):
            points, faces = self.page(tile)
            xz = [(x,z) for x,_,z in points]
            for face in faces:
                yield tuple(xz[i] for i in face)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path)
    parser.add_argument("receipt", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--in-memory", action="store_true", help="use the full mosaic reference for comparison")
    parser.add_argument("--add", nargs=2, type=Path, action="append", default=[],
                        metavar=("PLAN", "RECEIPT"), help="join another local terrain acquisition")
    args = parser.parse_args()
    pairs = [(args.plan, args.receipt), *args.add]
    path = cook_many([(json.loads(plan.read_bytes()), receipt) for plan, receipt in pairs], args.out,
                     in_memory=args.in_memory)
    terrain = Terrain(path)
    vertices = quads = 0
    for tile in terrain.pages:
        points, faces = terrain.page(tile)
        vertices += len(points)
        quads += len(faces)//2
    print(json.dumps(dict(manifest=str(path), source=terrain.header["source"], pages=len(terrain.pages),
                          samples=terrain.header["samples"], nodata=terrain.header["nodata"],
                          quads=quads, projected_m2=quads*STEP**2,
                          encoded_bytes=path.stat().st_size+sum(p["bytes"] for p in terrain.pages.values()),
                          float32_positions_uint32_indices_bytes=vertices*12+quads*24)))


if __name__ == "__main__":
    main()
