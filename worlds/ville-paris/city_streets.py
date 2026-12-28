# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Build a paged Paris survey graph and run bounded centreline queries offline."""
import argparse
from collections import defaultdict, deque
from hashlib import sha256
import heapq
import itertools
import json
import math
from pathlib import Path
import zlib

from city_index import ORIGIN, encode, local
from city_skyline import WIDTH
from city_surface import BLOCK
from pilot_crop import REFERENCE

FORMAT = "osage.paris.streets/1"
DECK = "TRONROUT0000002005284711"
DECK_SHA = "12b2d3b71b236e6ec2ac7a2ddab7479c72eaf1eeccb97d0d5a4ead6c09f9fbaa"
UNIT = 1_000_000
ISLAND = ("TRONROUT0000000000193966", "TRONROUT0000000000193965", "TRONROUT0000000000195660")
ISLAND_NAME = "Allée des Cygnes"


def verified(path, digest):
    data = path.read_bytes()
    if sha256(data).hexdigest() != digest:
        raise ValueError("street digest mismatch")
    return data


def archive():
    block = json.loads(verified(REFERENCE/"block.geojson", BLOCK))
    roads = {}
    for feature in block["features"]:
        if feature["properties"]["layer"] != "troncon_de_route":
            continue
        key = feature["id"]
        if key in roads or feature["geometry"]["type"] != "LineString":
            raise ValueError("ambiguous road geometry")
        roads[key] = feature["geometry"]["coordinates"]
    deck, = json.loads(verified(REFERENCE/"deck-road.geojson", DECK_SHA))["features"]
    props = deck["properties"]
    if (props["cleabs"] != DECK or [p[:2] for p in deck["geometry"]["coordinates"]] != roads[DECK]
            or props["acces_vehicule_leger"] != "Libre" or props["sens_de_circulation"] != "Sens inverse"
            or props["acces_pieton"] is not None):
        raise ValueError("inconsistent bridge access evidence")
    source = dict(block=BLOCK, deck=DECK_SHA, excluded_features=len(block["features"])-len(roads))
    return roads, {DECK: {"light_vehicle": "reverse"}}, source


def length(points):
    return math.ceil(UNIT*math.fsum(math.dist(a,b) for a,b in itertools.pairwise(points)))


def store(out, data, suffix):
    key = sha256(data).hexdigest()
    (out/(key+suffix)).write_bytes(data)
    return key


def publish(roads, evidence, source, out):
    if not roads or not evidence.keys() <= roads.keys() or any(len(p)<2 for p in roads.values()):
        raise ValueError("invalid road inventory")
    # Keys are exact source lon/lat pairs. Quantising projected coordinates could join distinct axes.
    nodes = sorted({tuple(line[i]) for line in roads.values() for i in (0,-1)})
    ids = {p:i for i,p in enumerate(nodes)}
    groups, edges = defaultdict(list), {}
    for key, line in sorted(roads.items()):
        points = [local(p) for p in line]
        cost = length(points)
        if not cost:
            raise ValueError("zero-length axis")
        xs,zs = zip(*points)
        tile = tuple(math.floor((min(v)+max(v))/(2*WIDTH)) for v in (xs,zs))
        a,b = ids[tuple(line[0])], ids[tuple(line[-1])]
        access = evidence.get(key,{})
        if any(m not in ("light_vehicle","pedestrian") or d not in ("forward","reverse","both")
               for m,d in access.items()):
            raise ValueError("invalid directed evidence")
        edges[key] = [a,b,cost,access]
        groups[tile].append([key,points])
    out.mkdir(parents=True,exist_ok=True)
    pages = []
    for tile, rows in sorted(groups.items()):
        for key,_ in rows:
            edges[key].append(len(pages))
        xs,zs = zip(*(point for _,line in rows for point in line))
        data = zlib.compress(encode(rows),9)
        pages.append(dict(tile=tile, bounds=[min(xs),min(zs),max(xs),max(zs)],
                          sha256=store(out,data,".z"), bytes=len(data)))
    root = encode(dict(format=FORMAT, source=source, origin_en_m=ORIGIN, crs="EPSG:2154",
                       page_m=WIDTH, nodes=nodes, edges=edges, pages=pages))
    return out/(store(out,root,".json")+".json")


class Search:
    """One unit pops a candidate, considers an arc or reconstructs one link."""
    def __init__(self, graph, start, end, mode, *, allowed=None):
        if mode not in ("survey","light_vehicle","pedestrian"):
            raise ValueError("unknown street query mode")
        if not all(type(i) is int and 0 <= i < len(graph.points) for i in (start,end)):
            raise ValueError("unknown street node")
        self.start, self.end = start,end
        self.settled = self.units = 0
        self.done = False
        self.result = None
        self.steps = self._run(graph,start,end,mode,None if allowed is None else frozenset(allowed))

    def advance(self, budget):
        if type(budget) is not int or budget < 1:
            raise ValueError("expected positive integer search budget")
        if not self.done:
            for _ in range(budget):
                try:
                    next(self.steps)
                    self.units += 1
                except StopIteration as stop:
                    self.result = stop.value
                    self.done = True
                    break
        return self.done

    def _run(self, graph, start, end, mode, allowed):
        queue = [(0,0,start,0)]
        best = {start:0}
        parent = {}
        while queue:
            _,_,node,cost = heapq.heappop(queue)
            yield
            if best[node] != cost:
                continue
            self.settled += 1
            if node == end:
                chain = deque()
                while node != start:
                    node,key,direction = parent[node]
                    chain.appendleft((key,direction))
                    yield
                return dict(directory=graph.digest, mode=mode, surface_verified=False,
                            start=self.start, end=self.end,
                            distance_um=cost, links=chain)
            for key,direction,other,weight,access in graph.adj[node]:
                yield
                if allowed is not None and key not in allowed:
                    continue
                if mode != "survey" and access.get(mode) not in (direction,"both"):
                    continue
                candidate = cost+weight
                if candidate < best.get(other,math.inf):
                    best[other] = candidate
                    parent[other] = node,key,direction
                    h = math.floor(UNIT*math.dist(graph.points[other],graph.points[end]))
                    heapq.heappush(queue,(candidate+h,h,other,candidate))
        return None


class Streets:
    def __init__(self,path):
        self.base, self.digest = path.parent, path.stem
        self.header = h = json.loads(verified(path,self.digest))
        if (h["format"],h["origin_en_m"],h["crs"],h["page_m"]) != (FORMAT,list(ORIGIN),"EPSG:2154",WIDTH):
            raise ValueError("incompatible street frame")
        self.points = [local(p) for p in h["nodes"]]
        self.adj = [[] for _ in self.points]
        self.members = [set() for _ in h["pages"]]
        for key,(a,b,cost,access,page) in sorted(h["edges"].items()):
            if (not 0 <= page < len(self.members) or not 0 <= a < len(self.points)
                    or not 0 <= b < len(self.points) or cost < math.floor(UNIT*math.dist(self.points[a],self.points[b]))
                    or cost <= 0):
                raise ValueError("invalid street edge")
            self.members[page].add(key)
            self.adj[a].append((key,"forward",b,cost,access))
            self.adj[b].append((key,"reverse",a,cost,access))

    def page(self,number):
        page = self.header["pages"][number]
        digest = page["sha256"]
        if len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest):
            raise ValueError("invalid street page key")
        raw = verified(self.base/(digest+".z"),digest)
        rows = json.loads(zlib.decompress(raw))
        lines = dict(rows)
        if len(raw) != page["bytes"] or len(rows) != len(lines) or lines.keys() != self.members[number]:
            raise ValueError("street page inventory mismatch")
        for key,line in rows:
            a,b,cost,_,_ = self.header["edges"][key]
            if (tuple(line[0]) != self.points[a] or tuple(line[-1]) != self.points[b]
                    or length(line) != cost):
                raise ValueError("street geometry mismatch")
        return lines

    def geometry(self,result):
        if result["directory"] != self.digest:
            raise ValueError("street revision mismatch")
        pages, points = {}, []
        node, total = result["start"], 0
        for key,direction in result["links"]:
            a,b,cost,access,page = self.header["edges"][key]
            if direction == "reverse":
                a,b = b,a
            elif direction != "forward":
                raise ValueError("invalid link direction")
            if a != node or (result["mode"] != "survey" and access.get(result["mode"]) not in (direction,"both")):
                raise ValueError("invalid street traversal")
            node, total = b, total+cost
            if page not in pages:
                pages[page] = self.page(page)
            line = pages[page][key]
            if direction == "reverse":
                line = line[::-1]
            if points and points[-1] != line[0]:
                raise ValueError("disconnected street chain")
            points.extend(line[1:] if points else line)
        if node != result["end"] or total != result["distance_um"]:
            raise ValueError("street destination or distance mismatch")
        return points or [list(self.points[node])]


def island_chain(graph):
    """Resolve the pinned named promenade without assuming endpoint numbers."""
    if graph.header["source"].get("block") != BLOCK:
        raise ValueError("unexpected island block")
    features = json.loads(verified(REFERENCE/"block.geojson",BLOCK))["features"]
    axes = {f["id"]: f["geometry"]["coordinates"] for f in features
            if all(f["properties"].get("nom_voie_ban_"+side) == ISLAND_NAME
                   for side in ("gauche","droite"))}
    if set(axes) != set(ISLAND) or not axes.keys() <= graph.header["edges"].keys():
        raise ValueError("missing island axes")
    edges = [graph.header["edges"][key] for key in ISLAND]
    route = dict(directory=graph.digest, mode="survey", surface_verified=False,
                 start=edges[0][0], end=edges[-1][1], distance_um=sum(e[2] for e in edges),
                 links=[[key,"forward"] for key in ISLAND])
    expected = [list(local(p)) for i,key in enumerate(ISLAND) for p in axes[key][int(i>0):]]
    if graph.geometry(route) != expected:
        raise ValueError("island geometry differs from archive")
    return route


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out",type=Path)
    parser.add_argument("--between", nargs=2, metavar=("START","END"),
                        help="source endpoint pairs, e.g. TRONROUT0000000000193966:0 TRONROUT0000000000195660:1")
    parser.add_argument("--mode", choices=("survey","light_vehicle","pedestrian"))
    parser.add_argument("--support-visit", type=Path, help="audit the complete selected chain on a pinned contact mesh")
    args = parser.parse_args()
    if args.support_visit and not args.between:
        parser.error("--support-visit requires a selected chain")
    if bool(args.between) != bool(args.mode):
        parser.error("provide both --between and --mode for a query")
    path = publish(*archive(),args.out)
    graph = Streets(path)
    query = {}
    if args.between:
        def endpoint(text):
            key, _, side = text.partition(":")
            if key not in graph.header["edges"] or side not in ("0","1"):
                parser.error("expected a known source ID with :0 or :1")
            return graph.header["edges"][key][int(side)]
        job = Search(graph, *map(endpoint,args.between), args.mode)
        while not job.advance(16):
            pass
        query = dict(mode=args.mode, settled=job.settled, units=job.units, chain=None)
        if job.result:
            query["chain"] = dict(job.result, links=list(job.result["links"]), xz_m=graph.geometry(job.result))
            if args.support_visit:
                from city_support import VisitSupport
                query["support"] = VisitSupport(args.support_visit).audit(query["chain"]["xz_m"])
    else:
        for i in range(len(graph.members)):
            graph.page(i)
    print(json.dumps(dict(manifest=str(path), **query, nodes=len(graph.points), axes=len(graph.header["edges"]),
                          length_m=sum(e[2] for e in graph.header["edges"].values())/UNIT,
                          pages=len(graph.members), directory_bytes=path.stat().st_size,
                          page_bytes=sum(p["bytes"] for p in graph.header["pages"]))))


if __name__ == "__main__":
    main()
