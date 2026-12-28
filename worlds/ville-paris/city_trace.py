# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Publish exact controller samples for the municipal replay."""
import argparse
from collections import defaultdict
from itertools import pairwise
import hashlib
import json
import math
from pathlib import Path
import re
import struct
from tempfile import NamedTemporaryFile
import zlib


def district_lookup(shapes):
    """Index projected ring edges once for all runs in a replay."""
    strips = defaultdict(list)
    for number, polygons in shapes.items():
        for part, rings in enumerate(polygons):
            for ring in rings:
                if len(ring) < 4 or ring[0] != ring[-1]:
                    raise ValueError("Open district ring")
                for (a, b), (c, d) in pairwise(ring):
                    for row in range(math.floor(min(b, d)/81), math.floor(max(b, d)/81)+1):
                        strips[row].append(((number, part), a, b, c, d))

    def locate(point):
        x, z = point
        covered = set()
        edge = 21
        for key, a, b, c, d in strips.get(math.floor(z/81), ()):
            if not min(b, d) <= z <= max(b, d):
                continue
            cross = (c-a)*(z-b) - (d-b)*(x-a)
            if cross == 0 and min(a, c) <= x <= max(a, c):
                edge = min(edge, key[0])
            elif (b > z) != (d > z) and (cross > 0) == (d > b):
                covered.symmetric_difference_update((key,))
        owner = min(edge, min((key[0] for key in covered), default=21))
        return owner if owner <= 20 else 0

    return locate


def official_lookup(footprint, digest):
    import city_index
    import official_footprint as official
    if hashlib.sha256(footprint).hexdigest() != digest:
        raise ValueError("Trace footprint mismatch")
    header = json.loads(footprint)
    if (header["format"] != city_index.FORMAT or header["tile_m"] != city_index.EDGE
            or header["axes"] != ["east", "south"] or header["crs"] != "EPSG:2154"
            or header["origin_en_m"] != list(city_index.ORIGIN)
            or header["source"]["sha256"] != official.EXPORT):
        raise ValueError("Unexpected district source")
    document, _ = official.read_sources(official.ROOT)
    return district_lookup(city_index.districts(document))


WIDTH = 600


def store(emit, data, suffix):
    key = hashlib.sha256(data).hexdigest()
    emit(key+suffix, data)
    return key


def page_run(run, emit, locate):
    ticks, xz, feet = run["ticks"], run["xz"], run["feet_ign69_m"]
    if (type(ticks) is not int or ticks < 1 or len(xz) != ticks+1 or len(feet) != ticks+1
            or run["direction"] not in ("forward", "reverse") or not isinstance(run["route"], str)
            or any(len(pair) != 2 for pair in xz)):
        raise ValueError("Invalid controller run")
    pages = []
    for start in range(0, ticks+1, WIDTH):
        raw = bytearray()
        for i in range(max(0, start-3), min(ticks+1, start+WIDTH+3)):
            sample = (*xz[i], feet[i])
            if not all(type(v) in (float, int) and math.isfinite(v) for v in sample):
                raise ValueError("Invalid controller sample")
            raw.extend(struct.pack("<3d", *sample))
        # Keep each coordinate's exponent and mantissa lanes together.
        data = zlib.compress(b"".join(raw[j::24] for j in range(24)), 6)
        pages.append([store(emit, data, ".z"), len(data)])
    entry = dict(route=run["route"], direction=run["direction"], ticks=ticks, pages=pages)
    if locate:
        changes = []
        for i, point in enumerate(xz):
            district = locate(point)
            if not changes or changes[-1][1] != district:
                changes.append([i, district])
        entry["districts"] = changes
    return entry


def publish_directory(walk, source, runs, emit):
    if not runs:
        raise ValueError("Empty controller trace")
    header = {k: walk[k] for k in ("visit", "step_s", "footprint", "streets")}
    header.update(format="osage.paris.walk-pages/1", source=source, width=WIDTH, runs=runs)
    return store(emit, json.dumps(header, separators=(",", ":")).encode(), ".json")


def trace_pages(walk, source, emit, locate=None):
    """Build independently verified ten-second blocks with camera context."""
    entries = [page_run(run, emit, locate) for run in walk["runs"]]
    return publish_directory(walk, source, entries, emit)


def stream_walk(walk, folder, footprint=None):
    """Write the canonical trace and compute pages without decoding a second walk."""
    from city_index import encode
    if walk["format"] != "osage.paris.walk-trace/2" or walk["step_s"] != 1/60:
        raise ValueError("Incompatible controller trace")
    locate = official_lookup(footprint, walk["footprint"]) if footprint is not None else None
    pages = folder/"pages"
    pages.mkdir(parents=True, exist_ok=True)
    entries = []
    digest = hashlib.sha256()

    def emit(name, data):
        install(pages/name, data)

    with NamedTemporaryFile(dir=folder, delete=False) as tmp:
        pending = Path(tmp.name)

        def write(data):
            digest.update(data)
            tmp.write(data)

        def write_object(row):
            write(b"{")
            for i, key in enumerate(sorted(row)):
                write((b"," if i else b"")+encode(key)+b":")
                value = row[key]
                if key == "runs":
                    write(b"[")
                    for j, run in enumerate(value):
                        if j:
                            write(b",")
                        entries.append(page_run(run, emit, locate))
                        write_object(run)
                    write(b"]")
                elif key in ("xz", "feet_ign69_m"):
                    write(b"[")
                    for start in range(0, len(value), 4096):
                        if start:
                            write(b",")
                        write(encode(value[start:start+4096])[1:-1])
                    write(b"]")
                else:
                    write(encode(value))
            write(b"}")

        try:
            write_object(walk)
            if not entries:
                raise ValueError("Empty controller trace")
            size = tmp.tell()
            tmp.close()
            source = digest.hexdigest()
            pending.replace(folder/(source+".json"))
        finally:
            pending.unlink(missing_ok=True)
    directory = publish_directory(walk, source, entries, emit)
    return dict(sha256=source, bytes=size, directory=directory)


def install(path, data):
    """Replace only after the complete object is ready on the same filesystem."""
    with NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        pending = Path(tmp.name)
        try:
            tmp.write(data)
            tmp.close()
            pending.replace(path)
        finally:
            pending.unlink(missing_ok=True)


def publish(raw, out, footprint=None):
    walk = json.loads(raw)
    if walk["format"] != "osage.paris.walk-trace/2" or walk["step_s"] != 1/60:
        raise ValueError("Incompatible controller trace")
    out.mkdir(parents=True, exist_ok=True)
    source = hashlib.sha256(raw).hexdigest()
    locate = official_lookup(footprint, walk["footprint"]) if footprint is not None else None
    directory = trace_pages(walk, source, lambda name, data: install(out/name, data), locate)
    return out/(directory+".json")


def register(walk, folder, files):
    """Check page metadata and lengths without loading sample bodies."""
    if (walk["width"] != 600 or not walk["runs"] or
            not re.fullmatch("[0-9a-f]{64}", walk["source"])):
        raise ValueError("Invalid trace directory")
    for run in walk["runs"]:
        ticks = run["ticks"]
        if (type(ticks) is not int or ticks < 1 or len(run["pages"]) != 1+ticks//600 or
                run["direction"] not in ("forward", "reverse") or not isinstance(run["route"], str)):
            raise ValueError("Invalid controller run")
        for key, size in run["pages"]:
            if (not re.fullmatch("[0-9a-f]{64}", key) or type(size) is not int or not 0 < size <= 16384):
                raise ValueError("Invalid trace block")
            path = folder/(key+".z")
            if not path.is_file() or path.stat().st_size != size:
                raise ValueError("Missing or incomplete trace block")
            files["/city/"+path.name] = path


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trace", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--footprint", type=Path, help="Label samples using the official footprint root")
    args = parser.parse_args()
    raw = args.trace.read_bytes()
    if args.trace.name != hashlib.sha256(raw).hexdigest()+".json":
        parser.error("Controller trace digest mismatch")
    print(publish(raw, args.out, args.footprint.read_bytes() if args.footprint else None))
