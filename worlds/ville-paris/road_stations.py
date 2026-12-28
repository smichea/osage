#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Cook a directed WFS road axis and independently pinned finite portal crossings."""

import argparse
import hashlib
import itertools
import json
import math
from pathlib import Path
import runpy

HERE = Path(__file__).resolve().parent
TRAFFIC = runpy.run_path(str(HERE / "check-junction-traffic.py"))
GEOMETRY = runpy.run_path(str(HERE / "check-s6-route-geometry.py"))
project = TRAFFIC["PROJECT"]
cross, delta, point = (GEOMETRY[name] for name in ("cross", "delta", "point"))


def axis(path, digest, links):
    raw = TRAFFIC["verified"](path, digest)
    roads = {f["properties"]["cleabs"]: f for f in raw["features"]}
    axes = {key: [tuple(p[:2]) for p in f["geometry"]["coordinates"]] for key, f in roads.items()}
    snapshot = TRAFFIC["recent_records"](path, digest, axes)
    if not links:
        raise ValueError("empty road sequence")
    vertices, sections, seen = [], [], set()
    for link in links:
        key, travel = link["id"], link["direction"]
        if key in seen or key not in roads:
            raise ValueError(f"missing or repeated road {key}")
        seen.add(key)
        feature = roads[key]
        props = feature["properties"]
        allowed = snapshot["features"][key]["current_direction_in_retained_xy_order"]
        if travel not in ("forward", "reverse") or allowed not in (travel, "both"):
            raise ValueError(f"unsupported travel direction on {key}")
        if (props.get("etat_de_l_objet") != "En service" or props.get("acces_vehicule_leger") != "Libre"
                or props.get("fictif") is not False or props.get("prive") is not False
                or props.get("reserve_aux_bus") or props.get("periode_de_fermeture")):
            raise ValueError(f"unverified light vehicle access on {key}")
        line = feature["geometry"]["coordinates"]
        if travel == "reverse":
            line = line[::-1]
        if vertices and vertices[-1] != line[0]:
            raise ValueError(f"disconnected road at {key}")
        first = max(0, len(vertices) - 1)
        vertices.extend(line[1:] if vertices else line)
        sections.append(dict(id=key, direction=travel, source_direction=props["sens_de_circulation"],
                             lanes=props.get("nombre_de_voies"), first=first, last=len(vertices) - 1))
    frame = dict(longitude_deg=vertices[0][0], latitude_deg=vertices[0][1])
    points = [project(p, frame) for p in vertices]
    lengths = [math.dist(a, b) for a, b in itertools.pairwise(points)]
    if not all(d > 0 for d in lengths):
        raise ValueError("zero-length projected segment")
    stations = list(itertools.accumulate(lengths, initial=0.))
    return dict(roads_sha256=digest, service_timestamp=snapshot["service_timestamp"],
                frame=frame, sections=sections, vertices=vertices, xz_m=points,
                stations_m=stations, length_m=stations[-1])


def crossing(route, line):
    """Count transverse crossings only. A shared vertex counts once."""
    if len(line) != 2 or not all(
        len(p) == 2 and all(type(v) in (float, int) and math.isfinite(v) for v in p)
        and abs(p[0]) <= 180 and abs(p[1]) <= 90 for p in line
    ):
        raise ValueError("expected two finite longitude/latitude pairs")
    c, d = (project(p, route["frame"]) for p in line)
    station, position = transverse(route["xz_m"], route["stations_m"], c, d)
    return dict(station_m=station, xz_m=position, section_xz_m=[c, d], section_lon_lat=line)


def transverse(points, stations, c, d):
    """Interpolate either station or clock time along the polyline."""
    edge = delta(d, c)
    width = math.dist(c, d)
    if width == 0:
        raise ValueError("empty portal")
    side = [cross(edge, delta(p, c)) / width for p in points]
    side = [0 if abs(s) < 1e-7 else s for s in side]
    along = [sum(a*b for a, b in zip(delta(p, c), edge)) / width for p in points]
    hits = []
    for i, a in enumerate(points):
        if side[i] == 0 and 0 <= along[i] <= width:
            if (i == 0 or i == len(points)-1 or side[i-1]*side[i+1] >= 0
                    or min(along[i], width-along[i]) < 1e-7):
                raise ValueError("ambiguous portal touch")
            hits.append((stations[i], a))
        if i == len(points)-1:
            break
        if side[i] == side[i+1] == 0 and min(along[i:i+2]) <= width and max(along[i:i+2]) >= 0:
            raise ValueError("collinear portal")
        if side[i]*side[i+1] < 0:
            t = side[i] / (side[i]-side[i+1])
            u = along[i] + t*(along[i+1]-along[i])
            if min(abs(u), abs(u-width)) < 1e-7:
                raise ValueError("portal end touch")
            if 0 < u < width:
                hits.append((stations[i]+t*(stations[i+1]-stations[i]), point(a, points[i+1], t)))
    if len(hits) != 1:
        raise ValueError(f"expected one portal crossing, found {len(hits)}")
    return hits[0]


def passage_times(route, frames, hz):
    """Measure separate crossings for the emitter and camera on the simulation clock."""
    if not frames or type(hz) is not int or hz <= 0:
        raise ValueError("missing simulation clock")
    for i, frame in enumerate(frames):
        if type(frame["tick"]) is not int or frame["tick"] != frames[0]["tick"] + i:
            raise ValueError("discontinuous simulation clock")
    times = [i / hz for i in range(len(frames))]
    result = {}
    for key in ("source_xz_m", "listener_xz_m"):
        points = [f[key] for f in frames]
        if not all(len(p) == 2 and all(math.isfinite(v) for v in p) for p in points):
            raise ValueError("invalid track position")
        bounds = {}
        for role in ("entry", "exit"):
            c, d = route[role]["section_xz_m"]
            time, pos = transverse(points, times, c, d)
            bounds[role] = dict(seconds=time, xz_m=pos)
        if bounds["entry"]["seconds"] >= bounds["exit"]["seconds"]:
            raise ValueError("backwards traversal")
        result[key.removesuffix("_xz_m")] = bounds
    return result


def cook(roads, portals, recipe):
    route = axis(roads, recipe["roads_sha256"], recipe["links"])
    evidence = TRAFFIC["verified"](portals, recipe["portals_sha256"])
    if not isinstance(evidence.get("source"), str) or not evidence["source"].strip():
        raise ValueError("missing portal provenance")
    entry, exit_ = (crossing(route, evidence[k]) for k in ("entry", "exit"))
    if entry["station_m"] >= exit_["station_m"]:
        raise ValueError("portal order disagrees with direction")
    route.update(entry=entry, exit=exit_, portal_source=evidence["source"],
                 portals_sha256=recipe["portals_sha256"],
                 covered_m=exit_["station_m"]-entry["station_m"])
    return route


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("roads", "portals", "recipe"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--trace", type=Path, help="Local source and listener positions on consecutive simulation ticks")
    args = parser.parse_args()
    pinned = args.recipe.read_bytes()
    receipt = cook(args.roads, args.portals, json.loads(pinned))
    receipt["recipe_sha256"] = hashlib.sha256(pinned).hexdigest()
    if args.trace:
        data = args.trace.read_bytes()
        trace = json.loads(data)
        if trace["frame"] != receipt["frame"] or trace["recipe_sha256"] != receipt["recipe_sha256"]:
            raise ValueError("trace frame or route mismatch")
        receipt["trace_sha256"] = hashlib.sha256(data).hexdigest()
        receipt["passages"] = passage_times(receipt, trace["frames"], trace["hz"])
    print(json.dumps(receipt, allow_nan=False, indent=2))
