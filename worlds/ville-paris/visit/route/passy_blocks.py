# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Optional illustrative block fronts behind the Passy avenue."""
import argparse
from itertools import pairwise
import math
from pathlib import Path

from passy import COOK, axis, cook, dress, profile

STREET = "e79ba0b09609934ac720a8a48ff65301c66c51dd4dfe35d306c53215cb8db206"
STONE = (188,170,140)
ZINC = (48,57,66)
IRON = (13,18,22)
GLASS = [(27,43,54), (17,26,34), (45,60,67), (69,77,79)]
PLASTER = [(160,139,112), (191,177,150), (142,124,104), (183,158,121)]
AWNING = [(19,52,43), (92,25,20), (26,39,62), (91,63,38)]


def blocks(scene, frame):
    points,junction = axis(frame)
    distances,point = profile(points)
    positions,normals,colors,indices,lots = [],[],[],[],[]

    def building(a,b,seed,corner_side):
        width = math.dist(a,b)
        dx,dz = (b[0]-a[0])/width,(b[1]-a[1])/width
        rows = (6,5,6,7,5)[seed%5]
        cols = round(width/3.05)
        height = rows*3.2
        step = width/cols
        plaster = PLASTER[seed%4]
        lot = dict(start=a,end=b,rows=rows,columns=cols,first=len(indices)//3,glass=[])
        lots.append(lot)

        turn = 0

        def face(color,*corners):
            first = len(positions)
            for x,y,z in corners:
                if turn>0:
                    x,z = width+z,-x
                elif turn<0:
                    x,z = -z,x-14
                positions.append((a[0]+x*dx-z*dz,y-.82,a[1]+x*dz+z*dx))
            p,q,_,r = positions[-4:]
            x,y,z = (j-i for i,j in zip(p,q))
            u,v,w = (j-i for i,j in zip(p,r))
            n = y*w-z*v,z*u-x*w,x*v-y*u
            length = math.hypot(*n)
            normals.extend([tuple(t/length for t in n)]*4)
            colors.extend([(*color,255)]*4)
            indices.extend(first+k for k in (0,1,2,0,2,3))

        def panel(color,l,r,y,h,z):
            face(color,(l,y,z),(r,y,z),(r,h,z),(l,h,z))

        def surround(color,l,r,y,h,near,far):
            # Viewed from the avenue the four strips face into the opening.
            face(color,(l,y,near),(l,y,far),(l,h,far),(l,h,near))
            face(color,(r,y,far),(r,y,near),(r,h,near),(r,h,far))
            face(color,(l,y,far),(l,y,near),(r,y,near),(r,y,far))
            face(color,(l,h,near),(l,h,far),(r,h,far),(r,h,near))

        def ledge(color,l,r,y,h,z):
            panel(color,l,r,y,h,z)
            surround(color,l,r,y,h,0,z)

        panel(plaster,width,0,0,height,-14)
        for x,front,back in ((0,-14,0),(width,0,-14)):
            if corner_side and x==(width if corner_side>0 else 0):
                turn = corner_side
                for floor in range(rows):
                    y = floor*3.2
                    for col in range(4):
                        l = 3.5*col
                        lo,hi = l+.92,l+2.58
                        panel(plaster,l,lo,y,y+3.2,0)
                        panel(plaster,hi,l+3.5,y,y+3.2,0)
                        panel(plaster,lo,hi,y,y+.7,0)
                        panel(plaster,lo,hi,y+2.72,y+3.2,0)
                        surround(STONE,lo,hi,y+.7,y+2.72,0,-.18)
                        panel(GLASS[(col+floor+seed)%4],lo,hi,y+.7,y+2.72,-.18)
                        panel(STONE,l+1.71,l+1.79,y+.7,y+2.72,-.11)
                        panel(STONE,lo,hi,y+2.2,y+2.28,-.12)
                    ledge(STONE,0,14,y+3.06,y+3.2,.08)
                turn = 0
                continue
            face(plaster,(x,0,front),(x,0,back),(x,height,back),(x,height,front))
        # Match the back edge of the avenue walk at y = -0.50.
        face((112,102,88),(0,.32,1.4),(width,.32,1.4),(width,.32,0),(0,.32,0))
        for x,near,far in ((0,0,1.4),(width,1.4,0)):
            face(STONE,(x,0,near),(x,0,far),(x,.32,far),(x,.32,near))
        for floor in range(rows):
            y = floor*3.2
            wall = STONE if floor==0 else plaster
            balcony = floor in (2,rows-1)
            for col in range(cols):
                middle = (col+.5)*step
                half = step*(.40 if not floor else .26)
                lo,hi = middle-half,middle+half
                sill = y+(.32 if not floor else .24 if balcony else .69)
                head = y+2.72
                panel(wall,col*step,lo,y,y+3.2,0)
                panel(wall,hi,(col+1)*step,y,y+3.2,0)
                panel(wall,lo,hi,y,sill,0)
                panel(wall,lo,hi,head,y+3.2,0)
                surround(STONE,lo,hi,sill,head,0,-.18)
                lot["glass"].append(len(positions))
                panel(GLASS[(seed+col*3+floor+col*floor)%4],lo,hi,sill,head,-.18)
                trim = IRON if not floor else STONE
                panel(trim,middle-.036,middle+.036,sill,head,-.11)
                panel(trim,lo,hi,head-.53,head-.45,-.12)
                if floor:
                    ledge(STONE,lo-.12,hi+.12,sill-.11,sill,.14)
                    if (col+seed+floor*3)%7==1:
                        panel(plaster,lo,hi,head-.82,head,-.06)
                elif col==0:
                    panel((43,25,14),lo,hi,sill,head,-.04)
                    panel(IRON,middle-.02,middle+.02,sill,head,-.03)
                else:
                    cloth = AWNING[seed%4]
                    face(cloth,(lo,2.38,.88),(hi,2.38,.88),(hi,2.83,0),(lo,2.83,0))
                    panel(cloth,lo,hi,2.20,2.38,.88)
                if balcony:
                    for k in range(8):
                        x = (col+k/8)*step
                        panel(IRON,x,x+.042,y+.06,y+.98,.70)
            if floor:
                ledge(STONE,0,width,y-.10,y+.07,.75 if balcony else .16)
            if balcony:
                for h in (.18,.94):
                    panel(IRON,0,width,y+h,y+h+.065,.71)
        ledge(STONE,0,width,height-.25,height,.42)
        # Each successive rectangular ring slopes towards the ridge.
        def ring(inset,rise):
            return [(x,height+rise,z) for x,z in (
                (inset,-inset),(width-inset,-inset),
                (width-inset,inset-14),(inset,inset-14))]
        rings = [ring(0,0),ring(1.25,2.65),ring(3.8,3.55)]
        for lower,upper in pairwise(rings):
            for i in range(4):
                face(ZINC,lower[i-1],lower[i],upper[i],upper[i-1])
        face(ZINC,*rings[-1])
        for col in range(cols):
            x = (col+.5)*step
            panel(STONE,x-.61,x+.61,height+.14,height+2.12,-.035)
            panel(IRON,x-.47,x+.47,height+.32,height+1.95,-.02)
            panel(STONE,x-.04,x+.04,height+.32,height+1.95,0)
            face(ZINC,(x-.7,height+2.12,0),(x+.7,height+2.12,0),
                 (x+.7,height+2.12,-1.03),(x-.7,height+2.12,-1.03))
            for u,v in ((x-.61,-1),(x+.61,1)):
                near,far = (0,-1.02) if v>0 else (-1.02,0)
                face(ZINC,(u,height,near),(u,height,far),
                     (u,height+2.12,far),(u,height+2.12,near))

    for i,(start,end) in enumerate(pairwise(distances)):
        start += 6 if i==junction else .65
        end -= 6 if i+1==junction else .65
        count = max(1,round((end-start)/21))
        for j in range(count):
            def corner(f):
                return point(start+(end-start)*f,8,0)[::2]
            side = 1 if i+1==junction and j==count-1 else -1 if i==junction and j==0 else 0
            building(corner(j/count),corner((j+1)/count),len(lots),side)

    material = len(scene.doc["materials"])
    scene.doc["materials"].append(dict(name="Passy frontage",pbrMetallicRoughness=dict(
        metallicFactor=0,roughnessFactor=.81)))
    parts = [(material,positions,normals,indices,{"COLOR_0":COOK["Channel"]("VEC4",5121,colors)})]
    name = "visual/Passy-blocks"
    scene.node(name,parts,dict(name=name,extras=dict(role="illustrative only",lots=lots)))


def junction(scene,frame,*,approach=None):
    dress(scene,frame,branch=True,approach=approach)
    blocks(scene,frame)


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source",type=Path)
    cli.add_argument("output",type=Path)
    cli.add_argument("--junction",action="store_true",help="build both streets and blocks from the access manifest")
    args = cli.parse_args()
    if args.junction:
        print(cook(args.source,args.output,append=junction))
    else:
        print(cook(args.source,args.output,expected=STREET,append=blocks))
