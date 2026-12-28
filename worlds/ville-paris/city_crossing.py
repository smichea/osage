# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Stream the Seine, Bir-Hakeim and optional textured banks from a pinned visit."""
import argparse
import base64
from collections import Counter, defaultdict
from hashlib import sha256
import json
import math
from pathlib import Path
import runpy
import zlib

from city_index import ORIGIN, encode
from city_skyline import WIDTH, extent, visit_geometry
from city_surface import BLOCK, RIVER
import pilot_crop
import paging_affine

FORMAT = "osage.paris.crossing/1"
BANK_FORMAT = "osage.paris.crossing/2"
TEXTURED_FORMAT = "osage.paris.crossing/3"
LANDMARK_FORMAT = "osage.paris.crossing/4"
EIFFEL = "visual/Eiffel"
EIFFEL_CENTRE = (2.294477777777778, 48.85829722222223)
MASONRY = "781ee302db9144a6ded69c761c78ec35f779a96bdd319d9a114605971df1f357"
BANKS = ("visual/Grenelle-bank", "visual/Grenelle-riverbank", "collider/quay",
         "visual/Eiffel-bank", "visual/Passy-bank", "visual/Cygnes")
WATER = "water/" + RIVER
PASSY = ("visual/Passy-avenue", "visual/Passy-blocks")
BRIDGE = ("collider/road", "collider/rail", "visual/viaduct")
clip = runpy.run_path(str(Path(__file__).with_name("cook-pages.py")))["clip"]


def masonry(part, textures):
    binding = textures.binding(part.material)
    if binding is None:
        return None
    texture = textures.entry("textures", binding["index"])
    bitmap = textures.bitmap(texture["source"])
    if bitmap.sha256 != MASONRY or "sampler" in texture or texture.get("extensions"):
        raise ValueError("expected original Grenelle masonry with default sampler")
    # The pinned generator emits one IDAT, RGB8 and filter zero on every row.
    pixels = zlib.decompress(bitmap.data[41:-16])
    gray = b"".join(pixels[i+1:i+769:3] for i in range(0, len(pixels), 769))
    channel = part.channels["TEXCOORD_0"]
    scale = {5121: 255, 5123: 65535, 5126: 1}[channel.component]
    uv = [tuple(v/scale for v in channel.values[i]) for i in part.indices]
    return uv, base64.b64encode(gray).decode("ascii")


def bank_colours(part, material, textures):
    pbr = material["pbrMetallicRoughness"]
    r, g, b, alpha = pbr.get("baseColorFactor", [1]*4)
    if alpha != 1 or material.get("alphaMode", "OPAQUE") != "OPAQUE":
        raise ValueError("expected opaque bank")
    channel = part.channels.get("COLOR_0")
    scale = {5121: 255, 5123: 65535, 5126: 1}[channel.component] if channel else 1
    colours = []
    for index in part.indices:
        values = channel.values[index] if channel else (1, 1, 1)
        if len(values) == 4 and values[3] != scale:
            raise ValueError("transparent bank vertex")
        rgb = tuple(v/scale*factor for v, factor in zip(values, (r,g,b)))
        if not all(0 <= v <= 1 for v in rgb):
            raise ValueError("invalid bank colour")
        colours.append(rgb)
    return colours, masonry(part, textures) if "baseColorTexture" in pbr else None


def extract(path, banks=False, eiffel=False, *, passy=False):
    frame, base, doc, meshes, *textures = visit_geometry(path, with_textures=banks or eiffel)
    placed = paging_affine.world_placements(doc)
    result = {}
    selected = {WATER, *BRIDGE}
    if passy:
        selected.update(PASSY)
    if banks or eiffel:
        selected.update(BANKS)
    if eiffel:
        selected.add(EIFFEL)
    for i, (_, matrix) in placed.items():
        node = doc["nodes"][i]
        name = node.get("name")
        if name not in selected:
            continue
        if name in result or (name == WATER and node["extras"]["sourceId"] != RIVER):
            raise ValueError("ambiguous crossing identity")
        if name in BANKS:
            extras = node.get("extras", {})
            field = {"visual/Grenelle-riverbank": "sourceId", "visual/Grenelle-bank": None,
                     "collider/quay": None}.get(name, "waterSource")
            if field and extras.get(field) != RIVER:
                raise ValueError("bank water source mismatch")
        if name == EIFFEL:
            extras = node["extras"]
            if (extras["sourceId"] != "Q243" or tuple(extras["centreLonLat"]) != EIFFEL_CENTRE
                    or extras["role"] != "illustrative skyline only"):
                raise ValueError("unexpected Eiffel landmark")
        if name in PASSY and node.get("extras", {}).get("passyWalk") != 1:
            raise ValueError("unlinked Passy geometry")
        result[name] = []
        for part in meshes[node["mesh"]]:
            material = doc["materials"][part.material]
            if name == EIFFEL and (not material.get("doubleSided") or
                                   "baseColorTexture" in material["pbrMetallicRoughness"]):
                raise ValueError("unexpected Eiffel material")
            if name in PASSY and ("COLOR_0" not in part.channels or
                                  "baseColorTexture" in material["pbrMetallicRoughness"]):
                raise ValueError("expected Passy vertex colours")
            if name in BANKS or name == EIFFEL or name in PASSY:
                colour = bank_colours(part, material, textures[0])
            else:
                pbr = material["pbrMetallicRoughness"]
                *colour, alpha = pbr["baseColorFactor"]
                if alpha != 1 or "baseColorTexture" in pbr or "COLOR_0" in part.channels:
                    raise ValueError("expected opaque constant crossing colour")
            points = []
            for v in part.positions:
                x,y,z = paging_affine.apply(matrix,v)
                e,n = frame.scene_to_en(x,z)
                points.append((e-ORIGIN[0], base+y, ORIGIN[1]-n))
            result[name].append((colour, [points[k] for k in part.indices]))
    if set(result) != selected:
        raise ValueError("incomplete crossing")
    return result, len(placed)-len(result)


def area2(a,b,c):
    return (b[0]-a[0])*(c[2]-a[2]) - (c[0]-a[0])*(b[2]-a[2])


def split(points):
    def span(tri, axis):
        coords = [p[axis] for p in tri]
        return range(math.floor(min(coords)/WIDTH), math.ceil(max(coords)/WIDTH))

    groups = defaultdict(list)
    for i in range(0,len(points),3):
        triangle = points[i:i+3]
        signed = area2(*triangle)
        if not signed:
            raise ValueError("degenerate water triangle")
        areas = []
        for x in span(triangle,0):
            for z in span(triangle,2):
                poly = triangle
                for axis, tile in ((0,x),(2,z)):
                    poly = clip(poly, axis, tile*WIDTH, True)
                    poly = clip(poly, axis, (tile+1)*WIDTH, False)
                for k in range(1,len(poly)-1):
                    face = poly[0],poly[k],poly[k+1]
                    area = area2(*face)
                    if not area:
                        continue
                    if area*signed < 0:
                        raise ValueError("reversed water triangle")
                    groups[x,z].extend(face)
                    areas.append(area)
        if not math.isclose(math.fsum(areas), signed, abs_tol=1e-7, rel_tol=1e-10):
            raise ValueError("lost projected water area")
    return groups


def packed(parts, bank=False):
    rows = []
    for name, colour, corners in parts:
        index = {}
        order = []
        palette = {}
        for i, p in enumerate(corners):
            key = tuple(round(v,8) for v in p)
            if bank:
                rgb = colour[0][i]
                key += (palette.setdefault(rgb, len(palette)),)
                if colour[1]:
                    key += colour[1][0][i]
            order.append(index.setdefault(key,len(index)))
        if bank:
            rows.append([name, list(palette), [p[:3] for p in index], order, [p[3] for p in index]])
            if colour[1]:
                rows[-1].extend(([p[4:] for p in index], colour[1][1]))
        else:
            rows.append([name,colour,list(index),order])
    return zlib.compress(encode(rows),9)


def passy_shore(source):
    """Continue the illustrative bank to the last archived shoreline control."""
    name = "visual/Passy-bank"
    (colour, points), = source[name]
    digest = sha256(zlib.decompress(packed([(name, colour, points)], bank=True))).hexdigest()
    if digest != "56cccf9917d80242ac0e7d21a840b8da4989c7a15bbe03366e022119646773a3":
        raise ValueError("unexpected Passy cross-section")
    raw = (pilot_crop.REFERENCE / "block.geojson").read_bytes()
    if sha256(raw).hexdigest() != BLOCK:
        raise ValueError("unexpected Passy shoreline revision")
    river, = [f for f in json.loads(raw)["features"] if f["id"] == RIVER]
    ring = river["geometry"]["coordinates"][0][0]
    (_, water), = source[WATER]
    edges = Counter()
    for i in range(0,len(water),3):
        a,b,c = water[i:i+3]
        edges.update(tuple(sorted(edge)) for edge in ((a,b),(b,c),(c,a)))
    vertices = set(water)
    rim = []
    for lon,lat in ring[61:66]:
        e,n = pilot_crop.projected(lon,lat)
        matches = [p for p in vertices if math.hypot(p[0]+ORIGIN[0]-e,ORIGIN[1]-p[2]-n) <= .001]
        if len(matches) != 1:
            raise ValueError("missing or ambiguous water control")
        rim.append(matches[0])
    if any(edges[tuple(sorted(pair))] != 1 for pair in zip(rim,rim[1:])):
        raise ValueError("expected four water boundary edges")
    # Wall foot, wall cap and the three inland breaks of the existing strip.
    seam = [points[i] for i in (0,1,11,17,23)]
    x,_,z = rim[-1]
    if math.hypot(seam[0][0]-x,seam[0][2]-z) > .001:
        raise ValueError("disconnected Passy bank")
    sections = [[(u+a-x,y,v+b-z) for a,y,b in seam] for u,_,v in rim[:-1]] + [seam]
    extra, colours = [], []
    for left,right in zip(sections,sections[1:]):
        for j in range(4):
            a,b,c,d = left[j],right[j],right[j+1],left[j+1]
            if j == 0:
                b,d = d,b
            elif area2(a,b,c) >= 0 or area2(a,c,d) >= 0:
                raise ValueError("folded Passy strip")
            extra.extend((a,b,c,a,c,d))
            colours.extend([colour[0][6*j]]*6)
    return {**source, name:[(colour,points), ((colours,None),extra)]}, dict(
        source=BLOCK, river=RIVER, ring=[61,65], profile=digest, role="illustrative",
        metres=sum(math.dist(a,b) for a,b in zip(rim,rim[1:])))


def publish(source, visit, out):
    out.mkdir(parents=True, exist_ok=True)
    records = []

    def store(kind, tile, parts):
        data = packed(parts, bank=kind in ("bank","landmark"))
        key = sha256(data).hexdigest()
        (out/(key+".z")).write_bytes(data)
        bounds = extent(tuple(round(v,8) for v in p) for _,_,points in parts for p in points)
        records.append(dict(kind=kind, tile=tile, bounds=bounds, sha256=key, bytes=len(data),
                            triangles=sum(len(points)//3 for _,_,points in parts)))

    (colour, points), = source[WATER]
    for tile, corners in sorted(split(points).items()):
        store("water", tile, [(WATER,colour,corners)])
    store("bridge", None, [(name,c,p) for name in BRIDGE for c,p in source[name]])
    banks = set(source).intersection(BANKS)
    if banks and banks != set(BANKS):
        raise ValueError("incomplete banks")
    version = BANK_FORMAT if banks else FORMAT
    for name in BANKS if banks else ():
        store("bank", None, [(name,c,p) for c,p in source[name]])
        records[-1].update(object=name, role="illustrative", omitted_textures=[])
        textured = [i for i,(c,_) in enumerate(source[name]) if c[1]]
        if textured:
            if name != "visual/Grenelle-riverbank" or len(textured) != 1:
                raise ValueError("unexpected bank texture binding")
            version = TEXTURED_FORMAT
            records[-1].update(masonry_part=textured[0], png_sha256=MASONRY)
    if EIFFEL in source:
        if not banks:
            raise ValueError("expected upstream banks for tower")
        store("landmark", None, [(EIFFEL,c,p) for c,p in source[EIFFEL]])
        records[-1].update(object=EIFFEL, role="illustrative", source_id="Q243",
                           centre_lon_lat=EIFFEL_CENTRE)
        version = LANDMARK_FORMAT
    raw = encode(dict(format=version, visit=visit, horizontal="EPSG:2154", vertical="NGF-IGN69",
                      origin_en_m=ORIGIN, page_m=WIDTH, pages=records))
    path = out/(sha256(raw).hexdigest()+".json")
    path.write_bytes(raw)
    return path


def stats(path, source):
    pages = json.loads(path.read_bytes())["pages"]
    water = [p for p in pages if p["kind"] == "water"]
    (colour, points), = source[WATER]
    x,z = 1000,-1000
    banks = [p for p in pages if p["kind"] == "bank"]
    return dict(landmark_bytes=sum(p["bytes"] for p in pages if p["kind"] == "landmark"),
                bank_bytes=sum(p["bytes"] for p in banks), bank_pages=len(banks),
                whole_bank_bytes=len(packed([(name,c,p) for name in BANKS if name in source
                                             for c,p in source[name]], bank=True)) if banks else 0,
                bank_triangles=sum(p["triangles"] for p in banks),
                directory_bytes=path.stat().st_size, water_pages=len(water),
                water_triangles=len(points)//3, split_triangles=sum(p["triangles"] for p in water),
                whole_water_bytes=len(packed([(WATER,colour,points)])),
                all_water_bytes=sum(p["bytes"] for p in water),
                crossing_water_bytes=sum(p["bytes"] for p in water if
                    p["bounds"][0] <= x <= p["bounds"][3] and p["bounds"][2] <= z <= p["bounds"][5]),
                bridge_bytes=sum(p["bytes"] for p in pages if p["kind"] == "bridge"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--banks", action="store_true")
    parser.add_argument("--eiffel", action="store_true", help="include the tower and banks")
    args = parser.parse_args()
    source, excluded = extract(args.manifest, banks=args.banks, eiffel=args.eiffel)
    path = publish(source, args.manifest.stem, args.out)
    print(json.dumps(dict(manifest=str(path), excluded_nodes=excluded, **stats(path,source))))


if __name__ == "__main__":
    main()
