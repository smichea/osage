# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Search a single connected S7 itinerary through ordered endpoint neighbourhoods."""
import argparse
import heapq
import json
import math
from pathlib import Path
import tempfile

from city_streets import Streets, local

ORDER = ("Boulogne", "Bir-Hakeim", "Île de la Cité", "Bastille", "Vincennes")


def itinerary(graph, groups, mode, *, allowed=None):
    """Use a zero-cost stage change at the same node only."""
    if mode not in ("survey", "pedestrian", "light_vehicle") or len(groups) < 2:
        raise ValueError("invalid mode or itinerary")
    groups = [frozenset(group) for group in groups]
    if any(type(n) is not int or not 0 <= n < len(graph.points) for group in groups for n in group):
        raise ValueError("unknown candidate node")
    queue = [(0, 1, n) for n in groups[0]]
    heapq.heapify(queue)
    best = {(1, n): 0 for n in groups[0]}
    parent = {}
    settled, reached = 0, int(bool(queue))

    def offer(state, distance, previous, link):
        if distance < best.get(state, math.inf):
            best[state] = distance
            parent[state] = previous, link
            heapq.heappush(queue, (distance, *state))

    while queue:
        cost, stage, node = heapq.heappop(queue)
        state = stage, node
        if best[state] != cost:
            continue
        settled += 1
        reached = max(reached, stage)
        if stage == len(groups):
            links, visits = [], []
            while state in parent:
                previous, link = parent[state]
                if link is None:
                    visits.append((state[1], len(links)))
                else:
                    links.append(link)
                state = previous
            visits.append((state[1], len(links)))
            stops = [[n, len(links)-remaining] for n, remaining in reversed(visits)]
            chain = dict(directory=graph.digest, start=state[1], end=node, mode=mode,
                         distance_um=cost, links=links[::-1], surface_verified=False)
            points = graph.geometry(chain)
            return dict(settled=settled, reached=reached, stops=stops, chain=chain,
                        projected_length_m=math.fsum(math.dist(a, b) for a, b in zip(points, points[1:])))
        if node in groups[stage]:
            offer((stage+1, node), cost, state, None)
            # Progress is free. Remaining here cannot improve any continuation.
            continue
        for key, direction, other, weight, access in graph.adj[node]:
            if allowed is not None and key not in allowed:
                continue
            if mode != "survey" and access.get(mode) not in (direction, "both"):
                continue
            offer((stage, other), cost+weight, state, [key, direction])
    return dict(settled=settled, reached=reached, chain=None)


def area_chain(graph, request, allowed):
    """Bind the plan to the same graph as the independently replayed edge filter."""
    if request["directory"] != graph.digest:
        raise ValueError("itinerary directory mismatch")
    areas = request["areas"]
    groups = []
    for area in areas:
        xy, radius = area["xz"], area["radius_m"]
        if (not isinstance(xy, list) or len(xy) != 2 or
                not all(type(v) in (float, int) and math.isfinite(v) for v in [*xy, radius]) or radius <= 0):
            raise ValueError("invalid itinerary area")
        groups.append([i for i, point in enumerate(graph.points) if math.dist(xy, point) <= radius])
    result = itinerary(graph, groups, "survey", allowed=allowed)
    if not result["chain"] or not result["chain"]["links"]:
        raise ValueError(f"no nonempty filtered itinerary, reached {result['reached']} areas")
    result.update(areas=areas, candidates=groups)
    return result


def visits(areas, positions, reverse):
    """A sample may witness overlapping consecutive areas."""
    order = range(len(areas)-1, -1, -1) if reverse else range(len(areas))
    hits = []
    tick = 0
    for i in order:
        area = areas[i]
        while tick < len(positions):
            gap = math.dist(positions[tick], area["xz"])
            if gap <= area["radius_m"]:
                hits.append(dict(area=i, tick=tick, gap_m=gap))
                break
            tick += 1
        else:
            return dict(hits=hits, missed=i)
    return dict(hits=hits, missed=None)


def audit(graph, radius):
    from city_inventory import REVIEW
    import official_footprint

    if not math.isfinite(radius) or radius <= 0:
        raise ValueError("a finite positive search radius is required")
    with tempfile.TemporaryDirectory() as tmp:
        footprint = official_footprint.build(Path(tmp))
    targets = {name: local(point) for name, point in REVIEW.items()}
    targets.update({f"district-{n}": point for n, point in footprint["checkpoints"].items()})
    rows = {}
    for name, target in targets.items():
        gaps = [math.dist(point, target) for point in graph.points]
        nearest = min(range(len(gaps)), key=gaps.__getitem__)
        rows[name] = dict(target_xz=target, nearest_node=nearest, gap_m=gaps[nearest],
                          candidates=[n for n, d in enumerate(gaps) if d <= radius])
    groups = [rows[name]["candidates"] for name in ORDER]
    routes = {}
    for mode in ("survey", "pedestrian"):
        result = itinerary(graph, groups, mode)
        result["missing_links"] = [[a, b] for a, b in zip(ORDER, ORDER[1:])
                                   if not itinerary(graph, [rows[a]["candidates"], rows[b]["candidates"]], mode)["chain"]]
        routes[mode] = result
    return dict(format="osage.paris.itinerary/1", directory=graph.digest, street_source=graph.header["source"],
                footprint=Path(footprint["manifest"]).stem, boundary_source=footprint["source"],
                order=ORDER, radius_m=radius, targets=rows, routes=routes, target_m=24000,
                unassessed=["endpoint_connectors", "support", "clearance", "controller", "release"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--radius-m", required=True, type=float)
    args = parser.parse_args()
    print(json.dumps(audit(Streets(args.directory), args.radius_m), ensure_ascii=False, allow_nan=False))
