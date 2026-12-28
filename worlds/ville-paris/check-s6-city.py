#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check the S6 city layers against the structural courtyard and optional paired walks."""

import argparse
import hashlib
import json
import runpy
import struct
import subprocess
from pathlib import Path

from pilot_scene import VisitFrame, read_manifest

HERE = Path(__file__).resolve().parent


def layers(scene, entrance):
    roots = scene["scenes"][scene.get("scene", 0)]["nodes"]
    nodes = [scene["nodes"][i] for i in roots]
    required = {
        "Grenelle-riverbank", "Grenelle-frontages", "Grenelle-roofs", "Eiffel",
        "Eiffel-bank", "Passy-bank", "Cygnes", "Passy-avenue", "Passy-blocks",
        *(f"Grenelle-tree-{i}" for i in range(6)),
        *(f"Cygnes-tree-{i}" for i in range(8)),
    }
    details = {}
    for name in sorted(required):
        matches = [node for node in nodes if node.get("name") == "visual/" + name]
        if len(matches) != 1 or not scene["meshes"][matches[0]["mesh"]]["primitives"]:
            raise ValueError(f"expected exactly one populated {name} root")
        details[name] = matches[0].get("extras", {})
    panels = details["Grenelle-frontages"]["panels"]
    roofs = details["Grenelle-roofs"]["records"]
    walls = {panel["sourceId"] for panel in panels}
    covered = {roof["sourceId"] for roof in roofs}
    if entrance in walls | covered or not covered <= walls:
        raise ValueError("relief over the courtyard entrance or roof without an elevation")
    lots = details["Passy-blocks"]["lots"]
    if (len(panels), len(roofs), len(lots)) != (56, 15, 12):
        raise ValueError("incomplete S6 city coverage")
    return dict(panels=len(panels), roofs=len(roofs), lots=len(lots))


def approach_gap(links, bank, avenue, poles, deck):
    """The difference of two planar heights is affine on their intersection."""
    from shapely import union_all

    def height(face, xy):
        triangle, levels = face
        (x, z), (u, v), (p, q), _ = triangle.exterior.coords
        det = (u-x)*(q-z) - (p-x)*(v-z)
        a = ((xy[0]-x)*(q-z) - (xy[1]-z)*(p-x))/det
        b = ((xy[1]-z)*(u-x) - (xy[0]-x)*(v-z))/det
        return levels[0]*(1-a-b) + levels[1]*a + levels[2]*b

    paved = union_all([tri for tri, _ in links])
    if paved.geom_type != "Polygon" or paved.interiors:
        raise ValueError("disconnected or perforated approach")
    if paved.intersection(poles).area > 1e-6:
        raise ValueError("street furniture in the approach")
    overlap = sum(tri.area for tri, _ in links) - paved.area
    overlap += paved.intersection(avenue).area + paved.intersection(deck).area
    if overlap > .0001:
        raise ValueError(f"overlapping approach faces: {overlap}")
    if paved.intersection(deck.buffer(.001)).length < 49 or paved.boundary.intersection(avenue.boundary).length < 24:
        raise ValueError("approach misses a street or deck edge")
    gap = float("inf")
    for road in links:
        for lawn in bank:
            common = road[0].intersection(lawn[0])
            if common.area > 1e-8:
                for xy in common.exterior.coords:
                    gap = min(gap, height(road, xy) - height(lawn, xy))
    if not .01 < gap < .05:
        raise ValueError(f"invalid approach clearance {gap}")
    return dict(area_m2=paved.area, minimum_gap_m=gap, overlap_m2=overlap)


def deck_clearance(scene, meshes, turnaround, frame, result):
    """Bound the gap on every triangle shared in plan by the deck and Passy."""
    from shapely import LineString, Point, Polygon, union_all

    def triangles(name, start=0, stop=None):
        node, = [n for n in scene["nodes"] if n.get("name") == name]
        for part in meshes[node["mesh"]]:
            for indices in zip(*[iter(part.indices[3*start:None if stop is None else 3*stop])] * 3, strict=True):
                points = [part.positions[i] for i in indices]
                footprint = Polygon([(x, z) for x, _, z in points])
                if footprint.area > 1e-6:
                    yield footprint, [y for _, y, _ in points]

    deck = []
    for footprint, heights in triangles("collider/road"):
        if all(abs(y + 1.14) < 1e-4 for y in heights):
            deck.append(footprint)
    surface = union_all(deck)
    stop = Point(turnaround)
    if not surface.covers(stop):
        raise ValueError("the Passy stop is off the registered deck")
    # Compare the complete shore with the archived river, including bends
    # outside the deck. Check the footprint of the avenue independently.
    features = json.loads((HERE / "visit/reference/block.geojson").read_bytes())["features"]
    river = next(f for f in features if f["id"] == "SURF_EAU0000000000144775")
    shore = river["geometry"]["coordinates"][0][0][65:77]

    outline = LineString([frame.geographic_to_scene(*p[:2]) for p in shore])
    street = "visual/Passy-avenue"
    meta = next(n["extras"] for n in scene["nodes"] if n.get("name") == street)
    first = meta.get("approachFirst", meta["postsFirst"])
    avenue = union_all([tri for tri, _ in triangles(street, 0, first)])
    if "approachFirst" in meta:
        poles = union_all([tri for tri, ys in triangles(street, meta["postsFirst"]) if min(ys) < 0])
        links = list(triangles(street, first, meta["postsFirst"]))
        bank = [(tri, ys) for tri, ys in triangles("visual/Passy-bank") if min(ys) > -2]
        result["approach"] = approach_gap(links, bank, avenue, poles, surface)
    patches, grass = [], []
    for footprint, heights in triangles("visual/Passy-bank"):
        if min(heights) < -2:
            continue  # Vertical retaining wall.
        grass.append(footprint)
        if min(heights) < -.821 and footprint.intersection(avenue).area > 1e-5:
            raise ValueError("grade lowered the avenue base")
        overlap = footprint.intersection(surface)
        if overlap.area > 1e-6:
            # Even vertices outside the intersection bound this linear face.
            if min(heights) < -1.19 or max(heights) > -1.15:
                raise ValueError(f"bank outside deck clearance band at {heights}")
            patches.append(overlap)
    if not union_all(grass).boundary.buffer(.001).covers(outline):
        raise ValueError("Passy bank moved off the registered water edge")
    section = union_all(patches)
    if not section.covers(stop) or section.area < 480:
        raise ValueError("missing bank below the Passy approach")
    return section.area


def score(paths, manifests, *, link=False):
    pages = [json.loads((path / "page.json").read_bytes()) for path in paths]
    inputs = [json.loads((path / "inputs.json").read_bytes()) for path in paths]
    for page, source, manifest in zip(pages, inputs, manifests, strict=True):
        if page["digest"] != manifest.stem or source.pop("manifest") != manifest.stem:
            raise ValueError("unbound city view")
    if inputs[0] != inputs[1]:
        raise ValueError("different browsers or render sources")
    result = {}
    for view in ("close", "mid", "above"):
        rows = [page["views"][view] for page in pages]
        for row in rows:
            if row["day"] != row["restore"] or len({v["image"] for v in row.values()}) != 3:
                raise ValueError(f"{view} conditions failed to change or restore")
        for preset in ("day", "rain", "night"):
            name = f"{view}-{preset}"
            pixels = []
            for folder, row in zip(paths, rows, strict=True):
                path = folder / f"{name}.png"
                png = path.read_bytes()
                if png[:8] != b"\x89PNG\r\n\x1a\n" or struct.unpack_from(">II", png, 16) != (1280, 720):
                    raise ValueError(f"unexpected {name} PNG header")
                if hashlib.sha256(png).hexdigest() != row[preset]["image"]:
                    raise ValueError(f"unbound {name} PNG")
                rgb = subprocess.check_output(["magick", path, "-depth", "8", "rgb:-"])
                if len(rgb) != 1280 * 720 * 3:
                    raise ValueError(f"unexpected {name} dimensions")
                pixels.append(rgb)
            left, right = pixels
            changed = sum(
                abs(left[i] - right[i]) > 5
                or abs(left[i+1] - right[i+1]) > 5
                or abs(left[i+2] - right[i+2]) > 5
                for i in range(0, len(left), 3)
            )
            if link:
                if view == "close" and left != right:
                    raise ValueError("the approach affected the courtyard")
                if view == "mid" and (changed == 0 or rows[1][preset]["calls"] > rows[0][preset]["calls"]):
                    raise ValueError("missing approach or increased draw count at Passy")
            elif changed < 10000:
                raise ValueError(f"{name} only changed {changed} pixels")
            result[name] = dict(changed=changed, calls=[row[preset]["calls"] for row in rows])
            for key in ("dark", "bright"):
                result[name][key] = [round(row[preset][key] / (1280 * 720), 4) for row in rows]
    return result


def check_visit(folder, run, manifest):
    files = read_manifest(manifest)["files"]
    if run["route_sha256"] != files["route"]["sha256"] or run["model_sha256"] != files["bollardModel"]["sha256"]:
        raise ValueError("unbound route or model")
    if run["manifest_sha256"] != manifest.stem or run["pathMode"] != "courtyard-passy":
        raise ValueError("walk belongs to another bundle or route")
    if set(run["away"]) != {"courtyard", "passy"} or len(run["final"]) != 2:
        raise ValueError("missing excursion or visitor")
    for label in ("courtyard", "passy"):
        photo = (folder / f"{label}.png").read_bytes()
        if hashlib.sha256(photo).hexdigest() != run["photos"][label]["sha256"]:
            raise ValueError(f"unbound {label} photo")
        if [person["states"][-1]["kind"] for person in run["away"][label]] != ["left", "changed"]:
            raise ValueError(f"unexpected visibility at {label}")
    for index, visitor in enumerate(run["final"]):
        expected = ["entered", "changed"] + (["left", "entered"] * 2 if index == 0 else [])
        if [event["kind"] for event in visitor["states"]] != expected:
            raise ValueError("unexpected post history")
        state = visitor["states"][-1]
        if state["id"] != run["object"] or state["revision"] != "1" or not state["detached"]:
            raise ValueError("visitor lost the fallen post")


def walks(paths, manifests):
    runs = [json.loads((path / "receipt.json").read_bytes()) for path in paths]
    for folder, run, manifest in zip(paths, runs, manifests, strict=True):
        check_visit(folder, run, manifest)
    for key in ("browser", "object", "server_sha256", "probe_sha256", "controls_sha256", "model_sha256", "courtyard"):
        if runs[0][key] != runs[1][key]:
            raise ValueError(f"walks differ in {key}")
    goals = [[row["goal"] for row in run["stations"]] for run in runs]
    if len(goals[0]) != 58 or goals[0] != goals[1]:
        raise ValueError("walking targets differ")
    return dict(legs=len(goals[0]), last_station_ms=[run["stations"][-1]["elapsed_ms"] for run in runs])


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("plain", type=Path)
    cli.add_argument("city", type=Path)
    cli.add_argument("--live", nargs=2, type=Path, metavar=("PLAIN_DIR", "CITY_DIR"))
    cli.add_argument("--views", nargs=2, type=Path, metavar=("PLAIN_DIR", "CITY_DIR"))
    cli.add_argument("--grade-control", type=Path, help="graded S6 manifest for the first views directory")
    args = cli.parse_args()
    if args.grade_control and not args.views:
        cli.error("--grade-control requires --views")
    result = runpy.run_path(str(HERE / "check-courtyard-dressing.py"))["audit"](args.plain, args.city)
    manifest = read_manifest(args.city)
    visual = manifest["files"]["visual"]
    doc, meshes, _ = runpy.run_path(str(HERE / "cook-pages.py"))["source"](args.city.parents[1] / visual["path"])
    result["layers"] = layers(doc, result["building"])
    court = manifest["files"]["courtyard"]
    turnaround = json.loads((args.city.parents[1] / court["path"]).read_bytes())["passy_xz"]
    result["bank_under_deck_m2"] = deck_clearance(doc, meshes, turnaround, VisitFrame(manifest["frame"]), result)
    if args.views:
        if args.grade_control:
            if "approach" not in result or args.grade_control.stem != "6a9de9a95b1faec19c62ed3e9e76efccdb9cedc31bbfb15a5f41b5b663bd482e":
                cli.error("expected the pinned graded control and a linked city")
            read_manifest(args.grade_control)
            result["grade_control"] = args.grade_control.stem
        result["views"] = score(args.views, (args.grade_control or args.plain, args.city),
                                link=bool(args.grade_control))
    if args.live:
        result["walks"] = walks(args.live, (args.plain, args.city))
    print(json.dumps(result, indent=2, allow_nan=False))
