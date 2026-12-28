# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Illustrative relief for exposed vertical walls on the Grenelle pilot."""
import math


def walls(doc, meshes):
    for node in doc["nodes"]:
        data = node.get("extras", {})
        if data.get("layer") != "batiment":
            continue
        for part in meshes[node["mesh"]]:
            for i in range(0, len(part.indices)-5, 3):
                a, b, c, u, d, v = part.indices[i:i+6]
                if (b, c) != (u, v) or abs(part.normals[a][1]) > .001:
                    continue
                start, end, top, far = [part.positions[j] for j in (a, b, c, d)]
                if start[::2] != top[::2] or end[::2] != far[::2]:
                    continue
                yield start[::2], end[::2], top[1], data, part.material


def exposed(start, end, edges):
    # Reject shared walls and buried bays by tracing outward in plan.
    dx, dz = end[0]-start[0], end[1]-start[1]
    length = math.hypot(dx, dz)
    for f in (.15, .5, .85):
        x, z = start[0]+dx*f, start[1]+dz*f
        for a, b, height, _, _ in edges:
            if height < 3 or (a == start and b == end):
                continue
            def offset(p):
                return ((p[0]-x)*dx+(p[1]-z)*dz)/length, ((p[1]-z)*dx-(p[0]-x)*dz)/length
            u, h = offset(a)
            v, k = offset(b)
            if u*v <= 0 and u != v and -.02 <= h + (k-h)*u/(u-v) < 1:
                return False
    return True


def frontages(scene, meshes, channel, *, exclude=None):
    edges = list(walls(scene.doc, meshes))
    curtain = next(n for n in scene.doc["nodes"] if n["name"] == "visual/MCJP-curtain")
    glass = meshes[curtain["mesh"]][0].positions
    west, east = min(p[0] for p in glass), max(p[0] for p in glass)
    south = max(p[2] for p in glass)
    points, normals, colors, indices, panels = [], [], [], [], []
    stone = (.72, .66, .55)
    iron = (.034, .048, .052)
    zinc = (.14, .17, .20)
    for a, b, height, data, mat in edges:
        width = math.dist(a, b)
        if mat != 1 or width < 2.1 or height < 8:
            continue
        dx, dz = (b[0]-a[0])/width, (b[1]-a[1])/width
        if min(math.dist((58.6, 30), p) for p in (a, b)) > 200:
            continue
        if (30-a[1])*dx-(58.6-a[0])*dz < 1 or not exposed(a, b, edges):
            continue
        # The photographed Maison de la culture frontage spans this strip.
        if min(a[0], b[0]) < east and max(a[0], b[0]) > west and min(a[1], b[1]) < south:
            continue
        ident = data["sourceId"]
        if ident == exclude:
            continue
        seed = int(ident[-6:])
        shops = data["usage_1"] == "Commercial et services"
        plaster = ((.56, .47, .37), (.71, .66, .56), (.48, .33, .24),
                   (.58, .54, .48), (.66, .57, .43))[seed % 5]
        cols = max(1, round(width/(3.8 if shops else 3.05)))
        rows = max(2, round(height/(3.6 if shops else 3.2)))
        panels.append(dict(sourceId=ident, start=a, end=b, height=height, rows=rows,
                           columns=cols, first=len(indices)//3))

        def face(vertices, normal, color):
            base = len(points)
            u, v, w = normal
            for x, y, depth in vertices:
                points.append((a[0]+dx*x-dz*depth, y, a[1]+dz*x+dx*depth))
                normals.append((u*dx-w*dz, v, u*dz+w*dx))
                colors.append(tuple(round(255*c) for c in color) + (255,))
            indices.extend(base+i for i in (0, 1, 2, 0, 2, 3))

        def panel(l, r, y, h, depth, color):
            face([(l,y,depth),(r,y,depth),(r,h,depth),(l,h,depth)], (0,0,1), color)

        def course(y, h, depth, color):
            panel(0, width, y, h, depth, color)
            for level, sign, near, far in [(y,-1,.04,depth), (h,1,depth,.04)]:
                face([(0,level,near),(width,level,near),(width,level,far),(0,level,far)],
                     (0,sign,0), color)

        step = width/cols
        pitch = height/rows
        panel(0, width, 0, height, .04, plaster)
        course(.02, .38, .16, zinc)
        if not shops and rows >= 5:
            panel(0, width, height-pitch, height-.24, .065, zinc)
            course(height-pitch-.18, height-pitch+.12, .36, stone)
        course(height-.48, height-.24, .32, stone)
        course(height-.24, height, .39, zinc)
        for floor in range(rows):
            y = floor*pitch
            balcony = not shops and floor in (2, rows-2) and width > 6
            if floor and (shops or rows < 5 or floor != rows-1):
                course(y-.12, y+.06, .72 if balcony else .17, stone)
            if balcony:
                panel(0, width, y+.90, y+1, .71, iron)
                panel(0, width, y+.24, y+.30, .71, iron)
            for col in range(cols):
                middle = (col+.5)*step
                broad = shops or floor == 0
                half = step*(.395 if broad else .27)
                lo, hi = middle-half, middle+half
                sill = y+(.41 if broad or balcony else .69)
                head = y+pitch-(.68 if floor == rows-1 else .4)
                pane = ((.061,.097,.132),(.11,.16,.19),(.17,.21,.23),(.045,.058,.068))[
                    (seed + col*7 + floor*3 + col*floor*5) % 4]
                trim = (.47, .44, .39) if shops else stone
                panel(lo-.11, hi+.11, sill-.12, head+.1, .085, trim)
                panel(lo, hi, sill, head, .115, iron)
                panel(lo+.075, hi-.075, sill+.075, head-.075, .14, pane)
                panel(middle-.035, middle+.035, sill, head, .16, trim)
                panel(lo, hi, head-.5, head-.44, .16, trim)
                panel(lo-.15, hi+.15, sill-.15, sill-.045, .235, stone)
                if (seed + 11*floor + col*3) % 7 < 2:
                    panel(lo+.04, hi-.04, head-.65, head-.04, .18, plaster)
                if balcony:
                    for k in range(8):
                        x = (col+k/8)*step
                        panel(x, x+.046, y+.06, y+.94, .7, iron)
    if not panels:
        raise ValueError("no exposed elevations")
    material = len(scene.doc["materials"])
    scene.doc["materials"].append(dict(name="Grenelle frontage kit", pbrMetallicRoughness=dict(
        metallicFactor=0, roughnessFactor=.79)))
    parts = [(material, points, normals, indices, {"COLOR_0": channel("VEC4", 5121, colors)})]
    name = "visual/Grenelle-frontages"
    scene.node(name, parts, dict(name=name, extras=dict(panels=panels, role="illustrative relief only")))
