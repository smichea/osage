# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Inventory sparse pilot layers sharing 81 m cells with the official Paris footprint."""
import argparse
import base64
from collections import defaultdict
from fractions import Fraction
from hashlib import sha256
import json
import math
import runpy
from pathlib import Path
import subprocess
import time
import zlib

import city_canopy
import city_crossing as crossing
from city_index import Directory, EDGE, encode, local
import city_skyline as skyline
import city_streets as streets
import official_footprint
import paging_affine
from pilot_scene import read_manifest
from visit_bundle import immutable, valid_digest, verified_size


# Authored view centres in longitude and latitude. Eiffel uses the visit landmark.
REVIEW = {
    "Bir-Hakeim": (2.2875, 48.8555),
    "Eiffel": crossing.EIFFEL_CENTRE,
    "Île de la Cité": (2.348, 48.854),
    "Montmartre": (2.343, 48.8865),
    "Bastille": (2.369, 48.853),
    "Canal Saint-Martin": (2.365, 48.871),
    **{name: (lon, lat) for name, (_, lon, lat) in official_footprint.WOODS.items()},
}


def segment(a, b):
    """Split at exact grid events so a corner crossing has no spurious interval."""
    if a == b:
        return
    cuts = {0, 1}
    axes = []
    for p, q in zip(a, b):
        p, q = Fraction(p) / EDGE, Fraction(q) / EDGE
        axes.append((p, q-p))
        for k in range(math.floor(min(p, q))+1, math.ceil(max(p, q))):
            cuts.add((k-p)/(q-p))
    times = sorted(cuts)
    for left, right in zip(times, times[1:]):
        t = (left+right)/2
        yield tuple(math.floor(p+t*d) for p, d in axes)


def triangle(vertices):
    """Strict separating axes in XZ, using the exact decoded binary coordinates."""
    ratios = [[p[i].as_integer_ratio() for i in (0, 2)] for p in vertices]
    scale = max(d for row in ratios for _, d in row)
    step = EDGE * scale
    points = [tuple(n*(scale//d) for n, d in row) for row in ratios]
    tests = []
    for (x, z), (u, v) in zip(points, points[1:]+points[:1]):
        nx, nz = z-v, u-x
        values = [nx*i+nz*j for i, j in points]
        if min(values) == max(values):
            return
        dx, dz = nx*step, nz*step
        tests.append((dx, dz, min(values)-max(dx, 0)-max(dz, 0),
                      max(values)-min(dx, 0)-min(dz, 0)))
    xs, zs = [range(min(axis)//step, (max(axis)-1)//step+1) for axis in zip(*points)]
    for i in xs:
        for j in zs:
            if all(low < dx*i+dz*j < high for dx, dz, low, high in tests):
                yield i, j


def mesh_cells(points, indices):
    cells = set()
    for k in range(0, len(indices), 3):
        cells.update(triangle([points[i] for i in indices[k:k+3]]))
    return cells


class Layer:
    def __init__(self):
        self.features = set()
        self.pages = {}
        self.boxes = set()
        self.cells = defaultdict(set)

    def add(self, page, name, cells):
        key = page["sha256"]
        if key not in self.pages:
            self.pages[key] = page["bytes"]
            bounds = page["bounds"]
            x, z, u, v = bounds if len(bounds) == 4 else [bounds[i] for i in (0, 2, 3, 5)]
            self.boxes.update((i, j) for i in range(math.floor(x/EDGE), math.floor(u/EDGE)+1)
                              for j in range(math.floor(z/EDGE), math.floor(v/EDGE)+1))
        self.features.add(name)
        for cell in cells:
            self.cells[cell].add((name, key))

    def measure(self, tiles):
        hit = tiles.intersection(self.cells)
        rows = {row for tile in hit for row in self.cells[tile]}
        pages = {key for _, key in rows}
        boxes = tiles & self.boxes
        if not hit <= boxes:
            raise ValueError("geometry exceeds page bounds at tile resolution")
        return dict(present=len(hit), absent=len(tiles)-len(hit), box_excess=len(boxes-hit),
                    features=len({name for name, _ in rows}), pages=len(pages),
                    page_bytes=sum(self.pages[key] for key in pages))


def crossing_layers(path):
    header = read_manifest(path)
    landmark = header["format"] == crossing.LANDMARK_FORMAT
    banks = landmark or header["format"] in (crossing.BANK_FORMAT, crossing.TEXTURED_FORMAT)
    if (not banks and header["format"] != crossing.FORMAT) or (
            header["origin_en_m"], header["page_m"]) != (list(crossing.ORIGIN), crossing.WIDTH):
        raise ValueError("incompatible crossing")
    layers = {"bridge": Layer(), "water": Layer()}
    pending = set(crossing.BANKS) if banks else set()
    if banks:
        layers["bank"] = Layer()
    if landmark:
        layers["landmark"] = Layer()
        pending.add(crossing.EIFFEL)
    for page in header["pages"]:
        if page["kind"] in ("bank","landmark"):
            if ((page["kind"] == "landmark") != (page["object"] == crossing.EIFFEL)
                    or (page["kind"] == "landmark" and (page.get("source_id") != "Q243"
                        or tuple(page["centre_lon_lat"]) != crossing.EIFFEL_CENTRE))):
                raise ValueError("invalid landmark identity")
            if page.get("role") != "illustrative" or page.get("object") not in pending:
                raise ValueError("invalid bank page")
            pending.remove(page["object"])
        key = page["sha256"]
        if len(key) != 64 or any(c not in "0123456789abcdef" for c in key):
            raise ValueError("invalid crossing page key")
        data = (path.parent / (key+".z")).read_bytes()
        if sha256(data).hexdigest() != key or len(data) != page["bytes"]:
            raise ValueError("crossing digest mismatch")
        count = 0
        for part, row in enumerate(json.loads(zlib.decompress(data))):
            if page["kind"] in ("bank","landmark"):
                name, palette, points, indices, codes, *texture = row
                if part == page.get("masonry_part"):
                    if (page["object"] != "visual/Grenelle-riverbank" or
                            header["format"] not in (crossing.TEXTURED_FORMAT, crossing.LANDMARK_FORMAT)
                            or page["png_sha256"] != crossing.MASONRY
                            or len(texture) != 2 or len(texture[0]) != len(points)):
                        raise ValueError("invalid masonry binding")
                elif texture:
                    raise ValueError("unexpected texture")
                if len(codes) != len(points) or any(type(i) is not int or not 0 <= i < len(palette) for i in codes):
                    raise ValueError("invalid bank palette")
                allowed = (page["object"],)
            else:
                name, _, points, indices = row
                allowed = (crossing.WATER,) if page["kind"] == "water" else crossing.BRIDGE
            if (name not in allowed or not indices or len(indices) % 3
                    or any(i < 0 or i >= len(points) for i in indices)):
                raise ValueError("invalid crossing mesh")
            count += len(indices)//3
            layers[page["kind"]].add(page, name, mesh_cells(points, indices))
        if count != page["triangles"]:
            raise ValueError("crossing count mismatch")
    if pending:
        raise ValueError("missing bank page")
    return layers


def inventory(directory, layers):
    districts = directory.audit()
    by_district = defaultdict(set)
    tiles = set()
    for key in directory.pages:
        for cell, parts in directory.page(*key).items():
            tiles.add(cell)
            for number, _ in parts:
                by_district[number].add(cell)

    def measure(cells):
        return {name: layer.measure(cells) for name, layer in layers.items()}

    occupied = set().union(*(layer.cells for layer in layers.values()))
    for row in districts:
        cells = by_district[row["c_ar"]]
        row["layers"] = measure(cells)
        row["without_pilot_layers"] = len(cells-occupied)
    # Absence is the complement of each sparse list within the pinned directory.
    return dict(tiles=len(tiles), without_pilot_layers=len(tiles-occupied),
                districts=districts, layers=measure(tiles),
                present_xz={k: sorted(tiles.intersection(v.cells)) for k, v in layers.items()},
                encoded={k: dict(features=len(v.features), pages=len(v.pages),
                                 page_bytes=sum(v.pages.values()), outside_tiles=len(v.cells.keys()-tiles))
                         for k, v in layers.items()})


def roof_opening(triangles, area):
    """Match the inner boundary of the level roof to the authored yard."""
    top = max(p[1] for p in triangles)
    edges = set()
    for i in range(0, len(triangles), 3):
        face = triangles[i:i+3]
        if all(y == top for _, y, _ in face):
            for a, b in zip(face, face[1:]+face[:1]):
                edge = (a[::2], b[::2])
                if edge[::-1] in edges:
                    edges.remove(edge[::-1])
                else:
                    edges.add(edge)
    links = dict(edges)
    if len(links) != len(edges) or set(links) != set(links.values()):
        raise ValueError("Malformed roof boundary")
    matches = []
    while links:
        ring = [min(links)]
        while (point := links.pop(ring[-1])) != ring[0]:
            ring.append(point)
        size = abs(sum(a*d-b*c for (a,b), (c,d) in zip(ring, ring[1:]+ring[:1])))/2
        if abs(size-area) < .02:
            matches.append(ring)
    if len(matches) != 1:
        raise ValueError("Expected one matching courtyard roof opening")
    return top, matches[0]


def sky_fraction(x, z, edges, height, directions):
    # First hit per azimuth handles corners that hide part of the opening.
    total = 0.
    for u, v in directions:
        nearest = math.inf
        for a, b, dx, dz in edges:
            det = u*dz-v*dx
            if abs(det) < 1e-12:
                continue
            t = ((a-x)*v-(b-z)*u)/det
            if 0 <= t <= 1:
                r = ((a-x)*dz-(b-z)*dx)/det
                if 0 <= r < nearest:
                    nearest = r
        if not math.isfinite(nearest):
            raise ValueError("Open courtyard boundary")
        total += nearest**2/(nearest**2+height**2)
    return total/len(directions)


def court_sky(triangles, area, floor):
    top, ring = roof_opening(triangles, area)
    height = top-floor
    edges = [(x,z,u-x,v-z) for (x,z),(u,v) in zip(ring, ring[1:]+ring[:1])]
    xs, zs = zip(*ring)
    span = max(max(xs)-min(xs), max(zs)-min(zs))*64/60
    origin = [(min(axis)+max(axis)-span)/2 for axis in (xs,zs)]
    if height <= 0 or span <= 0:
        raise ValueError("Invalid courtyard height or width")
    directions = [(math.cos(a), math.sin(a)) for a in (math.tau*(i+.5)/128 for i in range(128))]
    data = bytearray([255])*4096
    for j in range(64):
        z = origin[1]+(j+.5)*span/64
        for i in range(64):
            x = origin[0]+(i+.5)*span/64
            if sum((b>z) != (b+dz>z) and x < a+(z-b)*dx/dz for a,b,dx,dz in edges)%2:
                f = sky_fraction(x,z,edges,height,directions)
                if f > 50/2540:
                    raise ValueError("Expected a deep courtyard")
                data[64*j+i] = round(f*2540)
    perimeter = sum(math.hypot(dx,dz) for _,_,dx,dz in edges)
    return dict(origin=origin, span=span, height=height, ring=ring, slope=max(math.dist(a,b) for a in ring for b in ring)/height,
                opening=area/(2*area+height*perimeter), pixels=base64.b64encode(data).decode("ascii"))


def courtyard_page(visit, out, layer, buildings):
    """Keep the original indexed fittings and UV seams in a single placed page."""
    frame, base, doc, meshes, textures = skyline.visit_geometry(visit, with_textures=True)
    record = read_manifest(visit)["files"]["courtyard"]
    recipe = read_manifest(visit.parent.parent/"objects"/(record["sha256"]+".json"))
    building = recipe["building"]
    roles = {"collider/courtyard-floor": "paving", "collider/courtyard-passage": "lining",
             "furnish/porte-cochere": None, "furnish/courtyard-casements": None}
    found = {}
    for i, (_, matrix) in paging_affine.world_placements(doc).items():
        node = doc["nodes"][i]
        name = node.get("name")
        if name not in roles:
            continue
        if name in found or node["extras"]["sourceId"] != building:
            raise ValueError("ambiguous courtyard object")
        parts = found[name] = []
        for part in meshes[node["mesh"]]:
            pbr = doc["materials"][part.material]["pbrMetallicRoughness"]
            *colour, alpha = pbr["baseColorFactor"]
            if alpha != 1 or "COLOR_0" in part.channels:
                raise ValueError("expected opaque courtyard finish")
            points = []
            for vertex in part.positions:
                x, y, z = paging_affine.apply(matrix, vertex)
                east, north = frame.scene_to_en(x, z)
                points.append([round(v, 8) for v in (east-crossing.ORIGIN[0], base+y, crossing.ORIGIN[1]-north)])
            row = [name, colour, points, part.indices]
            if roles[name]:
                binding = textures.binding(part.material)
                texture = textures.entry("textures", binding["index"])
                bitmap = textures.bitmap(texture["source"])
                uv = part.channels["TEXCOORD_0"]
                if (bitmap.sha256 != recipe["dressing"]["texture_sha256"][roles[name]]
                        or "sampler" in texture or uv.component != 5126 or len(uv.values) != len(points)):
                    raise ValueError("unexpected courtyard material")
                rgba = subprocess.check_output(["magick", "png:-", "-depth", "8", "rgba:-"], input=bitmap.data)
                if len(rgba) != 256*256*4 or rgba[3::4] != b"\xff"*(256*256):
                    raise ValueError("expected an opaque 256 square courtyard texture")
                row.extend([None, uv.values, base64.b64encode(rgba).decode("ascii")])
            elif "baseColorTexture" in pbr:
                raise ValueError("unexpected courtyard trim map")
            parts.append(row)
    if found.keys() != roles.keys() or any(not v for v in found.values()) or any(
            len(found[k]) != 1 for k in roles if roles[k]):
        raise ValueError("expected complete dressed courtyard")
    rows = [part for name in roles for part in found[name]]
    data = zlib.compress(encode(rows), 9)
    key = sha256(data).hexdigest()
    bounds = skyline.extent(p for row in rows for p in row[2])
    page = dict(format="osage.paris.courtyard/1", visit=visit.stem, building=building, bounds=bounds, sha256=key, bytes=len(data),
                triangles=sum(len(row[3])//3 for row in rows))
    page["sky"] = court_sky(buildings[building], recipe["courtyard_area_m2"], max(p[1] for p in rows[0][2]))
    for name, _, points, indices, *_ in rows:
        layer.add(page, name, mesh_cells(points, indices))
    (out/(key+".z")).write_bytes(data)
    return page


def passy_pages(visit, out, street, layer):
    manifest = read_manifest(visit)
    files = manifest["files"]
    objects = visit.parent.parent/"objects"
    if not all(valid_digest(files.get(role, {}).get("sha256")) for role in ("route", "courtyard")):
        raise ValueError("missing Passy route or bank anchor")
    route = read_manifest(objects/(files["route"]["sha256"]+".json"))
    bank = read_manifest(objects/(files["courtyard"]["sha256"]+".json")).get("passy_xz")
    walk = route.get("passy_walk_xz")
    approach = route.get("route")
    if (route["scene_sha256"] != files["visual"]["sha256"]
            or not isinstance(walk, list) or len(walk) < 2
            or not isinstance(approach, list) or not approach or not isinstance(approach[0], dict)
            or not {"passy-avenue", "passy-frontage"}.issubset(route["support_ids"])):
        raise ValueError("incompatible Passy walk")
    for point in (approach[0].get("xz"), bank, *walk):
        if (not isinstance(point, list) or len(point) != 2
                or not all(type(v) in (float, int) and math.isfinite(v) for v in point)):
            raise ValueError("invalid Passy waypoint")
    pages = []
    for name in crossing.PASSY:
        data = crossing.packed([(name, colour, corners) for colour, corners in street[name]], bank=True)
        rows = json.loads(zlib.decompress(data))
        bounds = skyline.extent(p for row in rows for p in row[2])
        page = dict(object=name, bounds=bounds, sha256=sha256(data).hexdigest(), bytes=len(data),
                    triangles=sum(len(row[3])//3 for row in rows))
        for _, _, points, indices, _ in rows:
            layer.add(page, name, mesh_cells(points, indices))
        immutable(out, "crossing", ".z", data)
        pages.append(page)
    return dict(format="osage.paris.passy/1", visit=visit.stem, route=files["route"]["sha256"],
                height=manifest["frame"]["origin_height_m"], pages=pages)


def _refresh_base(visit, out, inventory):
    if inventory.resolve().parent != out.resolve():
        raise ValueError("material refresh requires the same inventory store")
    report = read_manifest(inventory)
    if report.get("format") != "osage.paris.inventory/3" or report.get("visit") != visit.stem:
        raise ValueError("material refresh requires the pinned city visit")
    read_manifest(visit)
    for layer in ("footprint", "buildings", "crossing", "streets"):
        entry = report.get("manifests", {}).get(layer, {})
        key = entry.get("sha256")
        if not valid_digest(key) or verified_size(out/layer/(key+".json"), key, entry.get("bytes")) is None:
            raise ValueError(f"missing or invalid {layer} directory")
    return report


def refresh_daylight(visit, out, inventory, *, overcast=False):
    """Replace only the sky selection on a pinned city visit."""
    import city_daylight
    start = time.monotonic()
    report = _refresh_base(visit, out, inventory)
    report["daylight"] = city_daylight.cook(out, overcast=overcast, cache=True)
    return publish_inventory(report, out, start, asphalt=False, albedo_q=3)


def refresh_asphalt(visit, out, inventory, *, albedo_q=3):
    """Reuse the pinned city layers and replace only the bridge texture set."""
    start = time.monotonic()
    report = _refresh_base(visit, out, inventory)
    return publish_inventory(report, out, start, asphalt=True, albedo_q=albedo_q)


def build(visit, out, *, passy_shore=False, canopy=False, asphalt=False, daylight=False, overcast=False,
          courtyard=False, skyline_cells=False, albedo_q=3, passy_walk=False, compact_canopy=False):
    start = time.monotonic()
    footprint = official_footprint.build(out/"footprint")
    boundary = Path(footprint["manifest"])
    buildings, _, _, excluded = skyline.extract(visit)
    roofs, _ = skyline.publish(buildings, visit.stem, out/"buildings", cells=skyline_cells)
    roads = streets.publish(*streets.archive(), out/"streets")
    source, omitted = crossing.extract(visit, eiffel=True, passy=passy_walk)
    if passy_walk:
        street = {name: source.pop(name) for name in crossing.PASSY}
        omitted += len(street)  # Count exclusions from the original crossing directory.
    if passy_shore:
        source, extension = crossing.passy_shore(source)
    river = crossing.publish(source, visit.stem, out/"crossing")
    layers = crossing_layers(river)
    if passy_walk:
        layers["passy"] = Layer()
        passy = passy_pages(visit, out, street, layers["passy"])
    if courtyard:
        layers["courtyard"] = Layer()
        court = courtyard_page(visit, out/"crossing", layers["courtyard"], buildings)
    canopy = canopy or compact_canopy
    if canopy:
        grove, placed, indices = city_canopy.publish(visit, out/"crossing", compact=compact_canopy)
        layers["canopy"] = Layer()
        coarse = dict(grove["coarse"], bounds=grove["bounds"])
        for name,points in placed.items():
            layers["canopy"].add(grove, name, mesh_cells(points, indices))
            layers["canopy"].add(coarse, name, mesh_cells(points, indices[grove["triangles"]*3:]))
    layers["buildings"] = Layer()
    for page, name, mesh in skyline.Skyline(roofs).meshes():
        layers["buildings"].add(page, name, mesh_cells(*mesh))
    graph = streets.Streets(roads)
    layers["streets"] = Layer()
    route = streets.island_chain(graph)
    promenade = Layer()
    for number, page in enumerate(graph.header["pages"]):
        for name, line in graph.page(number).items():
            cells = {c for a, b in zip(line, line[1:]) for c in segment(a, b)}
            layers["streets"].add(page, name, cells)
            if name in streets.ISLAND:
                promenade.add(page, name, cells)
    directory = Directory(boundary)
    report = inventory(directory, layers)
    report["checkpoints"] = [[n,*xz] for n,xz in sorted(footprint["checkpoints"].items())]
    report["review_xz"] = {name: local(point) for name,point in REVIEW.items()}
    for name,point in report["review_xz"].items():
        if not directory.lookup(*point):
            raise ValueError(f"review point outside municipal cells {name}")
    report["island_path"] = dict(name=streets.ISLAND_NAME, subset_of="streets", route=route,
                                 tiles_xz=sorted(promenade.cells),
                                 shared_pages=sorted(promenade.pages),
                                 shared_page_bytes=sum(promenade.pages.values()))
    report.update(format="osage.paris.inventory/3", cell_m=EDGE, visit=visit.stem,
                  boundary_source=footprint["source"], street_source=graph.header["source"],
                  crossing_excluded_nodes=omitted, skyline_excluded_nodes=excluded,
                  unassessed=["terrain", "park_paths"], bank_role="illustrative",
                  manifests={p.parent.name: dict(sha256=p.stem, bytes=p.stat().st_size)
                             for p in (boundary, roads, roofs, river)})
    if passy_walk:
        report["passy_walk"] = passy
    if courtyard:
        report["courtyard"] = court
    if canopy:
        report["canopy"] = grove
    if passy_shore:
        report["passy_shore"] = extension
    if daylight or overcast:
        import city_daylight
        report["daylight"] = city_daylight.cook(out, overcast=overcast, cache=True)
    return publish_inventory(report, out, start, asphalt=asphalt, albedo_q=albedo_q)


def publish_inventory(report, out, start, *, asphalt, albedo_q):
    if asphalt:
        finish = runpy.run_path(str(Path(__file__).with_name("bundle-asphalt.py")))
        report["asphalt"] = finish["cook_finishes"](out, cache=True, albedo_q=albedo_q)
    raw = encode(report)
    path = out/immutable(out, ".", ".json", raw)["path"]
    return dict(path=str(path), bytes=len(raw), hours=(time.monotonic()-start)/3600,
                without_pilot_layers=report["without_pilot_layers"], layers=report["layers"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("visit", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--passy-walk", action="store_true", help="Include the linked avenue and shopfronts")
    parser.add_argument("--passy-shore", action="store_true", help="Extend the illustrative bank to the archived cut")
    parser.add_argument("--compact-canopy", action="store_true", help="Include the Cygnes trees with lossless delta coding")
    parser.add_argument("--canopy", action="store_true", help="Include the eight detailed Cygnes trees")
    parser.add_argument("--asphalt", action="store_true", help="Include the three local bridge surface maps")
    parser.add_argument("--overcast",action="store_true",help="Include daylight and the local CC0 overcast panorama for live weather")
    parser.add_argument("--daylight",action="store_true",help="Include the local CC0 daylight panorama")
    parser.add_argument("--courtyard", action="store_true", help="Include the dressed Grenelle passage")
    parser.add_argument("--skyline-cells", action="store_true", help="Split skyline owners into editable 81 m cells")
    refresh = parser.add_mutually_exclusive_group()
    refresh.add_argument("--refresh-daylight", type=Path, metavar="INVENTORY",
                         help="Replace skies in this store with --daylight (clear only) or --overcast (both)")
    refresh.add_argument("--refresh-asphalt", type=Path, metavar="INVENTORY",
                        help="Recook only the road maps of an existing inventory in this output directory")
    parser.add_argument("--albedo-q", type=int, default=3, help="Road colour JPEG quantizer (2 to 31, default 3)")
    args = parser.parse_args()
    if not 2 <= args.albedo_q <= 31 or (args.albedo_q != 3 and not (args.asphalt or args.refresh_asphalt)):
        parser.error("--albedo-q needs --asphalt or --refresh-asphalt and a value from 2 to 31")
    if args.refresh_daylight:
        if any((args.passy_shore, args.canopy, args.compact_canopy, args.asphalt, args.courtyard, args.skyline_cells, args.passy_walk)):
            parser.error("--refresh-daylight inherits the existing inventory layers")
        if args.daylight == args.overcast:
            parser.error("--refresh-daylight requires exactly one of --daylight or --overcast")
        result = refresh_daylight(args.visit, args.out, args.refresh_daylight, overcast=args.overcast)
    elif args.refresh_asphalt:
        if any((args.passy_shore, args.canopy, args.compact_canopy, args.asphalt, args.daylight, args.overcast, args.courtyard, args.skyline_cells, args.passy_walk)):
            parser.error("--refresh-asphalt inherits the existing inventory layers")
        result = refresh_asphalt(args.visit, args.out, args.refresh_asphalt, albedo_q=args.albedo_q)
    else:
        result = build(args.visit, args.out, passy_shore=args.passy_shore, canopy=args.canopy, compact_canopy=args.compact_canopy,
                       asphalt=args.asphalt, daylight=args.daylight, overcast=args.overcast, courtyard=args.courtyard,
                       skyline_cells=args.skyline_cells, albedo_q=args.albedo_q, passy_walk=args.passy_walk)
    print(json.dumps(result, indent=2))
