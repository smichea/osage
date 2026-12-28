# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""A distance model of the Eiffel Tower for the Bir-Hakeim view."""
import math
from itertools import pairwise, product

# Wikidata Q243, retrieved 2026-12-16. The y ordinate is illustrative.
CENTRE = (2 + 17/60 + 40.12/3600, 48 + 51/60 + 29.87/3600)
IRON = (47, 31, 24, 255)
BRACE = (65, 45, 33, 255)
DARK = (24, 19, 17, 255)
STONE = (130, 113, 90, 255)


def cross(a, b):
    x, y, z = a
    u, v, w = b
    return y*w-z*v, z*u-x*w, x*v-y*u


def unit(a):
    length = math.hypot(*a)
    return tuple(x/length for x in a)


def delta(a, b):
    return tuple(y-x for x,y in zip(a,b))


def build(scene, channel, frame, ring, local, world, end):
    cx, cz = frame.geographic_to_scene(*CENTRE)
    datum = -.7
    points, normals, indices, colors = [], [], [], []
    material = len(scene.doc["materials"])
    scene.doc["materials"].append(dict(name="Eiffel distance study", doubleSided=True,
        pbrMetallicRoughness=dict(metallicFactor=.15, roughnessFactor=.73)))

    def face(a, b, c, d, colour):
        first = len(points)
        points.extend((a,b,c,d))
        normal = unit(cross(delta(a,b), delta(a,d)))
        normals.extend([normal]*4)
        indices.extend(first+i for i in (0,1,2,0,2,3))
        colors.extend([colour]*4)

    def beam(a, b, width, colour=IRON):
        axis = unit(delta(a,b))
        u = unit(cross(axis, (0,1,0) if abs(axis[1]) < .9 else (1,0,0)))
        v = cross(axis,u)
        def section(p):
            return [tuple(x+width*.5*(i*s+j*t) for x,s,t in zip(p,u,v))
                    for i,j in ((-1,-1),(1,-1),(1,1),(-1,1))]
        lo, hi = section(a), section(b)
        for i in range(4):
            face(lo[i-1],lo[i],hi[i],hi[i-1],colour)

    def corners(x,y,z,side):
        return [(x+i*side*.5,y,z+j*side*.5) for i,j in ((-1,-1),(1,-1),(1,1),(-1,1))]

    def block(x,z,base,top,side,colour):
        lo, hi = [corners(x,y,z,side) for y in (base,top)]
        for i in range(4):
            face(lo[i],lo[i-1],hi[i-1],hi[i],colour)
        face(*lo,colour)
        face(*reversed(hi),colour)

    def lattice(sections, chord, tie):
        for lo,hi in pairwise(sections):
            for i in range(4):
                beam(lo[i],hi[i],chord)
                beam(lo[i-1],lo[i],tie)
                beam(lo[i-1],hi[i],tie,BRACE)
                beam(lo[i],hi[i-1],tie,BRACE)

    # Height, leg centre spacing, leg breadth. The four lower cages
    # converge into a single square shaft above the second platform.
    levels = [(5,100,21),(15,93,19),(25,86.5,17),(36,79,15),(46,72,13),
              (57,65.84,12),(69,59,11),(81,52.7,10),(93,47,9.5),
              (104,42,9),(115,37.49,8),(128,32,8),(141,27,8),
              (154,22,8),(167,17,8),(180,12,8),(190,8,8)]
    for i,j in product((-1,1),repeat=2):
        block(i*50,j*50,0,5,25,STONE)
        lattice([corners(i*s*.5,y,j*s*.5,w) for y,s,w in levels],1.28,.61)
    lattice([corners(0,y,0,w) for y,w in [(190,16),(201,15.2),(212,14.4),
             (223,13.7),(234,13),(245,12.5),(256,12),(266,11.6),(276,11.2)]],1.1,.55)
    # The legs frame a central lift core and tie together above level two.
    block(0,0,115,276,3.8,DARK)
    for (y,span,_),(h,next_span,_) in pairwise(levels[10:-1]):
        bottom, top = corners(0,y,0,span), corners(0,h,0,next_span)
        for i in range(4):
            beam(bottom[i],bottom[i-1],1.2)
            beam(bottom[i],top[i-1],.86)
            beam(bottom[i-1],top[i],.86)
    for y,width in ((57,74),(115,43),(276,18)):
        block(0,0,y-3.4,y-1,width-1,IRON)
        block(0,0,y-1,y,width,DARK)
        block(0,0,y,y+2.6,width-5,DARK)
        block(0,0,y+2.6,y+3.3,width-2,BRACE)
    # Four curved aprons, with spandrel struts under the first floor.
    for side in range(4):
        def arch(x,y):
            z = 34+(57-y)*.34
            return ((x,y,z),(-z,y,x),(-x,y,-z),(z,y,-x))[side]
        curve = [arch(39*math.sin(t*math.pi/48),9+35*math.cos(t*math.pi/48))
                 for t in range(-24,25)]
        for a,b in pairwise(curve):
            beam(a,b,1.8)
        for j in range(-12,13):
            x = j*2.7
            beam(arch(x,9+35*math.sqrt(1-(x/39)**2)),arch(x,54),.63,BRACE)
    block(0,0,279.3,287,12,IRON)
    block(0,0,287,291,8,DARK)
    block(0,0,291,301,4,IRON)
    block(0,0,301,314,2.4,BRACE)
    block(0,0,314,330,1.3,IRON)

    def publish(name, extras, **transform):
        parts = [(material,points,normals,indices,{"COLOR_0":channel("VEC4",5121,colors)})]
        scene.node(name,parts,dict(name=name,extras=extras,**transform))

    publish("visual/Eiffel",dict(sourceId="Q243",centreLonLat=list(CENTRE),
            role="illustrative skyline only",platformsM=[57,115,276]),
            translation=[cx,datum,cz],rotation=[0,-math.sin(math.pi/8),0,math.cos(math.pi/8)])
    points, normals, indices, colors = [], [], [], []
    # Carry the left bank north from the authored quay along the original
    # water polygon. Keep the land below the existing Grenelle ground.
    shore = [local(*frame.geographic_to_scene(*p[:2])) for p in ring[-15:-1]+ring[:11]]
    shore.append((80, end))
    for (s,t),(u,v) in pairwise(shore):
        if not s > u:
            raise ValueError("unexpected upstream bank order")
        face(world(s,t,datum),world(u,v,datum),world(u,0,datum),world(s,0,datum),(74,91,54,255))
        face(world(s,t,-6.2),world(u,v,-6.2),world(u,v,datum),world(s,t,datum),STONE)
    face(world(80,end,-6.2),world(80,end,datum),world(80,0,datum),world(80,0,-6.2),STONE)
    publish("visual/Eiffel-bank",dict(role="illustrative terrain",waterSource="SURF_EAU0000000000144775"))
