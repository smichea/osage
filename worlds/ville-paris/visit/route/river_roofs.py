# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Build a conforming illustrative zinc skin over the original Grenelle caps."""
from collections import Counter, defaultdict
from functools import lru_cache
import heapq
import math


def edges(t):
    a, b, c = t
    return ((a, b), (b, c), (c, a))


def cap(part):
    return [tuple(part.positions[j][::2] for j in part.indices[i:i+3])
            for i in range(0, len(part.indices), 3) if part.normals[part.indices[i]][1] > .99]


def boundary(faces):
    counts = Counter(tuple(sorted(pair)) for t in faces for pair in edges(t))
    return [e for e, count in counts.items() if count == 1]


def height_field(faces, commercial):
    segments = [(x, z, u-x, v-z, (u-x)**2+(v-z)**2) for (x,z),(u,v) in boundary(faces)]

    @lru_cache(maxsize=None)
    def height(p):
        if commercial:
            return 0.
        best = 100.
        for x, z, dx, dz, length2 in segments:
            a, b = p[0]-x, p[1]-z
            t = min(1., max(0., (a*dx+b*dz)/length2))
            best = min(best, (a-t*dx)**2 + (b-t*dz)**2)
        d = math.sqrt(best)
        return min(1.65*d, 1.86+.22*d, 3.65)

    return height


def midpoint(a, b):
    return ((a[0]+b[0])/2, (a[1]+b[1])/2)


def refine(faces, height, budget):
    # Replacing both incident faces gives a single shared edge subdivision.
    active, incident, queue = {}, defaultdict(set), []
    serial = 0

    def insert(t):
        nonlocal serial
        serial += 1
        active[serial] = t
        a, b, c = t
        area2 = (b[1]-a[1])*(c[0]-a[0]) - (c[1]-a[1])*(b[0]-a[0])
        if area2 <= 0:
            raise ValueError("inverted cap")
        centre = ((a[0]+b[0]+c[0])/3, (a[1]+b[1]+c[1])/3)
        worst = abs(height(centre)-sum(map(height, t))/3)
        chosen = None
        for u, v in edges(t):
            incident[u, v].add(serial)
            err = abs(height(midpoint(u, v))-(height(u)+height(v))/2)
            for i,j in ((u,v),(v,u)):
                quarter = midpoint(i, midpoint(i,j))
                err = max(err, abs(height(quarter)-(.75*height(i)+.25*height(j))))
            if err > worst*.94:
                worst, chosen = err, (u, v)
        if worst > .018:
            heapq.heappush(queue, (-worst*area2**.16, serial, chosen, centre))

    def remove(i):
        t = active.pop(i)
        for e in edges(t):
            incident[e].remove(i)
        return t

    for t in faces:
        insert(t)
    while queue and len(active)+2 <= budget:
        _, i, edge, centre = heapq.heappop(queue)
        if i not in active:
            continue
        if edge is None:
            for a, b in edges(remove(i)):
                insert((a, b, centre))
        else:
            u, v = edge
            p = midpoint(u, v)
            for j in sorted(incident[u, v] | incident[v, u]):
                t = remove(j)
                a, b = (u, v) if edge in edges(t) else (v, u)
                c, = (q for q in t if q != a and q != b)
                insert((a, p, c))
                insert((p, b, c))
    return list(active.values())


def roofs(scene, meshes, channel):
    front = next(n for n in scene.doc["nodes"] if n["name"] == "visual/Grenelle-frontages")
    selected = {row["sourceId"] for row in front["extras"]["panels"]}
    points, normals, colors, records = [], [], [], []
    for node in scene.doc["nodes"]:
        data = node.get("extras", {})
        if data.get("sourceId") not in selected:
            continue
        part, = meshes[node["mesh"]]
        faces = cap(part)
        base = max(p[1] for p in part.positions)
        commercial = data["usage_1"] == "Commercial et services"
        height = height_field(faces, commercial)
        # Give long, simple polygons a share of the unused flat-roof budget.
        length = sum(math.dist(a,b) for a,b in boundary(faces))
        skin = refine(faces, height, int(len(faces)*9 + 1.65*length))
        records.append(dict(sourceId=data["sourceId"], first=len(points)//3, count=len(skin)))
        tint = int(data["sourceId"][-2:]) % 5

        def triangle(a, b, c, profile=False):
            dx, dy, dz = (v-u for u,v in zip(a,b))
            ex, ey, ez = (v-u for u,v in zip(a,c))
            cross = (dy*ez-dz*ey, dz*ex-dx*ez, dx*ey-dy*ex)
            length = math.hypot(*cross)
            normal = tuple(q/length for q in cross)
            points.extend((a,b,c))
            if profile:
                x, z = ((a[k]+b[k]+c[k])/3 for k in (0,2))
                grad = (height((x-.01,z))-height((x+.01,z)), .02,
                        height((x,z-.01))-height((x,z+.01)))
                normal = tuple(q/math.hypot(*grad) for q in grad)
            normals.extend([normal]*3)
            colors.extend([(31+tint*4, 39+tint*4, 48+tint*4, 255)]*3)
        # Raise even flat patches clear of the original cap. Close the
        # edge against both the street face and courtyard walls.
        for t in skin:
            triangle(*[(x, base+.16+height((x,z)), z) for x,z in t], profile=True)
        outside = set(boundary(skin))
        for t in skin:
            for a, b in edges(t):
                if tuple(sorted((a,b))) in outside:
                    lo = (a[0], base, a[1])
                    hi = (b[0], base, b[1])
                    p = (a[0], base+.16, a[1])
                    q = (b[0], base+.16, b[1])
                    triangle(lo, q, p)
                    triangle(lo, hi, q)
        records[-1]["rim"] = 2*len(outside)
    mat = len(scene.doc["materials"])
    scene.doc["materials"].append(dict(name="Zinc roof study", pbrMetallicRoughness=dict(
        metallicFactor=.25, roughnessFactor=.65)))
    parts = [(mat, points, normals, list(range(len(points))), {"COLOR_0": channel("VEC4",5121,colors)})]
    name = "visual/Grenelle-roofs"
    scene.node(name, parts, dict(name=name, extras=dict(records=records, role="illustrative roof only")))
