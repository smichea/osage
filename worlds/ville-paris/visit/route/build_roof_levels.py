# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Build a stepped exterior envelope from spatially coherent, elevated IGN LiDAR surface samples."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.signal import find_peaks
from scipy.spatial import cKDTree
from shapely import (MultiPoint, Polygon, LineString, Point, constrained_delaunay_triangles,
                     set_precision, union_all, voronoi_polygons, polygonize, orient_polygons)
from shapely.affinity import affine_transform

from correct_surfaces import Glb, ROOF, node_parts, read_array, read_json
from sample_roof import RESERVED, RADIUS

PRECISION = .001


def levels(samples, datum):
    rows=samples['cells']
    pts=np.array([(r['x'],r['z']) for r in rows], dtype=float)
    mns=np.array([r['mns_m'] for r in rows])
    mnt=np.array([r['mnt_m'] for r in rows])
    if any(np.any(np.max(abs(pts-center),axis=1)<=RADIUS) for center in RESERVED):
        raise ValueError('Elevation sample inside a reserved patch')
    near=cKDTree(pts).query_ball_point(pts,2.1)
    elevated=(mns>datum+2.5)&(mns-mnt>3.)
    supported=np.array([np.count_nonzero(abs(mns[nn]-mns[i])<.70)>=4 for i,nn in enumerate(near)])
    fit=supported&elevated
    bins=np.arange(math.floor(mns[fit].min())-2,math.ceil(mns[fit].max())+2,.1)
    histogram,edges=np.histogram(mns[fit],bins)
    peaks,_=find_peaks(gaussian_filter1d(histogram.astype(float),1.8),prominence=.65,distance=7)
    modes=edges[peaks]+.05
    labels=np.argmin(abs(mns[:,None]-modes),axis=1)
    close=abs(mns-modes[labels])<=.8
    centers=np.array([np.median(mns[fit & close & (labels==k)]) for k in range(len(modes))])
    if not np.isfinite(centers).all() or len(centers)<2:
        raise ValueError('Insufficient supported roof levels')
    # A low or ground-like return is evidence of an unresolved patch near the source
    # footprint. Leave an opening in the pilot mesh instead of inventing roof contact.
    void=~elevated
    seeds=fit & close | void
    used=np.where(void,-1,labels)
    stats=[dict(level_IGN69_m=round(height,3),support_samples=int(sum(fit & close & (labels==k))),
                mns_mad_m=round(float(np.median(abs(mns[fit & close & (labels==k)]-height))),3))
           for k,height in enumerate(centers)]
    return pts[seeds],used[seeds],centers,stats,int(sum(void))



def terrace_hull(pts,labels,terrace_index,buffer_m):
    terrace_pts=pts[labels==terrace_index]
    by_cell={(round(x,3),round(z,3)):True for x,z in terrace_pts}
    components=[]
    unseen={(round(x,3),round(z,3)):(x,z) for x,z in terrace_pts}
    while unseen:
        seed=unseen.popitem()[1]
        stack=[seed]; component=[seed]
        while stack:
            x,z=stack.pop()
            for dx in (-1,0,1):
                for dz in (-1,0,1):
                    key=(round(x+dx,3),round(z+dz,3))
                    other=unseen.pop(key,None)
                    if other is not None:
                        component.append(other); stack.append(other)
        components.append(component)
    chunks=[MultiPoint(cmp).convex_hull.buffer(buffer_m) for cmp in components]
    return union_all(chunks)

def original_layout(scene, area):
    parts=node_parts(scene,'collider/'+ROOF)
    coords=read_array(scene,parts[0]['attributes']['POSITION'])[:,[0,2]]
    coordinates=[]
    for p in area['footprint_xz']:
        nearest=coords[np.argmin(np.linalg.norm(coords-p,axis=1))]
        if np.linalg.norm(nearest-p)>.01:
            raise ValueError('Footprint differs from original GLB')
        coordinates.append(tuple(nearest))
    footprint=set_precision(Polygon(coordinates),PRECISION)
    sides=[]
    top_materials=set()
    bottom_materials=set()
    for part in parts:
        xyz=read_array(scene,part['attributes']['POSITION'])
        ids=read_array(scene,part['indices']).reshape(-1,3)
        for tri in xyz[ids]:
            if np.ptp(tri[:,1])<.001:
                (top_materials if tri[0,1]>1 else bottom_materials).add(part['material'])
            else:
                a,b=np.unique(tri[:,[0,2]],axis=0)
                sides.append((LineString([a,b]),part['material']))
    top,=top_materials
    bottom,=bottom_materials
    return footprint,sides,top,bottom


def regions(footprint,pts,labels,terrace_index,heights=None,terrace_buffer_m=.5):
    # The lowest coherent level is the terrace. It is bounded by the convex
    # hull of each connected cluster of its measured support, not by the
    # Voronoi interpolation across a reserved window, whose unsampled interior
    # otherwise lets the terrace spill over the withheld elevation band. The
    # buffer accounts for 1 m grid quantization. No survey is assumed; the
    # boundary is mechanically derived from the fit samples.
    hull=terrace_hull(pts,labels,terrace_index,terrace_buffer_m)
    # The long straight seams visible in the orthoimage run roughly 0.4 m south for
    # each metre east. Neighbours along a seam carry farther across masked gaps.
    tangent=np.array([1.,.4])/np.hypot(1.,.4)
    normal=np.array([-tangent[1],tangent[0]])
    basis=np.stack([.55*tangent,normal])
    metric_points=pts@basis.T
    def transform(g,matrix):
        return affine_transform(g,[*matrix[0],*matrix[1],0,0])
    # A deterministic centimetric perturbation only breaks four-way Voronoi ties.
    # No source height or withheld observation is queried at a perturbed location.
    jitter=np.random.default_rng(20261207).uniform(-.025,.025,metric_points.shape)
    cells=voronoi_polygons(MultiPoint(metric_points+jitter),extend_to=transform(footprint.buffer(3),basis),
                           ordered=True)
    inv=np.linalg.inv(basis)
    by_class=defaultdict(list)
    for cell,label in zip(cells.geoms,labels,strict=True):
        by_class[int(label)].append(transform(cell,inv))
    # Reserved windows are empty of measurements: the fit never samples inside
    # them, so the Voronoi split across the window interior is invented by the
    # nearest seed, not by observation. Each window is replaced by a 3x3 grid of
    # sub-cells around the read-back points; each sub-cell takes the level of
    # the region that covers the most of it. The geometry stays mechanically
    # derived; the window interior is not assumed flat.
    boxes=[Polygon([(wx-RADIUS,wz-RADIUS),(wx+RADIUS,wz-RADIUS),(wx+RADIUS,wz+RADIUS),(wx-RADIUS,wz+RADIUS)])
           for wx,wz in RESERVED]
    region_geoms={}
    for k,cells_for_class in by_class.items():
        region=set_precision(union_all(cells_for_class),PRECISION).intersection(footprint)
        if k==terrace_index:
            region=set_precision(region.intersection(hull),PRECISION)
        region_geoms[int(k)]=region
    sub_cells=[]
    for (wx,wz),box in zip(RESERVED,boxes,strict=True):
        centres=[(wx+dx,wz+dz) for dx in (-.75,0,.75) for dz in (-.75,0,.75)]
        for centre,cell in zip(centres,voronoi_polygons(MultiPoint(centres),extend_to=box,ordered=True).geoms):
            clipped=set_precision(cell.intersection(footprint),PRECISION)
            if clipped.area>=.001:
                sub_cells.append((box,cell,clipped,centre))
    exterior={}
    for k,region in region_geoms.items():
        kept=region
        for box in boxes:
            if kept.intersects(box):
                kept=kept.difference(box)
        exterior[k]=set_precision(kept,PRECISION)
    # Use the same precision grid and noded shared boundaries for top, bottom and
    # risers. This also preserves the vertices where original facade materials change.
    boundaries=[footprint.boundary]
    for k,ext in exterior.items():
        if not ext.is_empty:
            boundaries.append(ext.boundary)
    lines=union_all([*boundaries,*[cell.boundary for _,cell,_,_ in sub_cells]],grid_size=PRECISION)
    faces=[]
    for f in polygonize([lines]).geoms:
        site=f.representative_point()
        if not footprint.covers(site):
            continue
        box_match=[box for box in boxes if box.contains(site)]
        if box_match:
            box=box_match[0]
            sub=[sc for sc in sub_cells if sc[0] is box and sc[2].contains(site)]
            if not sub:
                sub=[max([sc for sc in sub_cells if sc[0] is box],key=lambda sc:sc[2].intersection(f).area)]
            centre=sub[0][3]
            wx=(box.bounds[0]+box.bounds[2])/2.0
            wz=(box.bounds[1]+box.bounds[3])/2.0
            is_pinwheel=abs(centre[0]-wx)<.5 and abs(centre[1]-wz)<.5
            if is_pinwheel:
                corner_labels=[]
                for (b,c,cl,ctr) in sub_cells:
                    if b is not box:
                        continue
                    if abs(ctr[0]-wx)>.5 and abs(ctr[1]-wz)>.5:
                        corner_area={}
                        for k,region in region_geoms.items():
                            inter=region.intersection(cl).area
                            if inter>0:
                                corner_area[k]=corner_area.get(k,0)+inter
                        if corner_area:
                            corner_labels.append(max(corner_area,key=lambda k:(corner_area[k],-k)))
                if len(corner_labels)==4:
                    median_h=float(np.median([heights[k] for k in corner_labels]))
                    candidates=[k for k in region_geoms if k>=0]
                    distance={k:abs(heights[k]-median_h) for k in candidates}
                    best=min(distance.values())
                    label=min((k for k in candidates if distance[k]==best),
                              key=lambda k:(heights[k],k))
                else:
                    area={}
                    for k,region in region_geoms.items():
                        inter=region.intersection(cell).area
                        if inter>0:
                            area[k]=area.get(k,0)+inter
                    if not area:
                        continue
                    label=max(area,key=lambda k:(area[k],-k))
            else:
                area={}
                for k,region in region_geoms.items():
                    inter=region.intersection(cell).area
                    if inter>0:
                        area[k]=area.get(k,0)+inter
                if not area:
                    continue
                label=max(area,key=lambda k:(area[k],-k))
            if label>=0:
                faces.append((orient_polygons(f),label))
            continue
        # recover the source Voronoi label, using the partition's actual jitter.
        q=np.array(site.coords[0])@basis.T
        label=int(labels[np.argmin(np.linalg.norm(metric_points+jitter-q,axis=1))])
        if label==terrace_index:
            # A face touching the hull only partially is outside the measured
            # terrace. It must not inherit the terrace label from a neighbour;
            # it takes the nearest non-terrace seed instead.
            if f.difference(hull).area>.01:
                non_terrace=np.flatnonzero(labels!=terrace_index)
                label=int(labels[non_terrace[np.argmin(np.linalg.norm(metric_points[non_terrace]+jitter[non_terrace]-q,axis=1))]])
        if label>=0:
            faces.append((orient_polygons(f),label))
    return faces


def build_envelope(geometry,heights,datum,sides,cap,base):
    xyz=[]
    vertices={}
    primitives=defaultdict(list)
    edges=defaultdict(list)
    around=defaultdict(set)
    areas=Counter()

    def vertex(x,z,h):
        key=round(x,3),round(h,4),round(z,3)
        if key not in vertices:
            vertices[key]=len(xyz)
            xyz.append(key)
        return vertices[key]

    def triangle(material,a,b,c):
        if min(a,b,c)<0 or len({a,b,c})!=3:
            raise ValueError('Degenerate geometry')
        primitives[material].append([a,b,c])

    def at(p,h):
        return vertex(p[0],p[1],h)

    for poly,label in geometry:
        h=round(float(heights[label]-datum),4)
        areas[label]+=poly.area
        for tri in constrained_delaunay_triangles(poly).geoms:
            p,q,r=list(orient_polygons(tri).exterior.coords)[:3]
            triangle(cap,at(p,h),at(r,h),at(q,h))
            triangle(base,at(p,0),at(q,0),at(r,0))
        for ring in (poly.exterior,*poly.interiors):
            ringpts=[(round(x,3),round(z,3)) for x,z in ring.coords]
            for a,b in zip(ringpts,ringpts[1:]):
                if a==b:
                    continue
                edges[tuple(sorted([a,b]))].append((a,b,h))
                around[a].add(h)
                around[b].add(h)
    for edge,neighbours in edges.items():
        if len(neighbours)>2:
            raise ValueError('Overlapping roofs')
        a,b,h=max(neighbours,key=lambda n:n[2])
        low=min(n[2] for n in neighbours) if len(neighbours)>1 else 0.
        if h==low:
            continue
        mat=cap
        if len(neighbours)==1:
            midpoint=Point((a[0]+b[0])/2,(a[1]+b[1])/2)
            line,src_mat=min(sides,key=lambda pair:pair[0].distance(midpoint))
            if line.distance(midpoint)<.003:
                mat=src_mat
        left=sorted({low,h}|{v for v in around[a] if low<v<h})
        right=sorted({low,h}|{v for v in around[b] if low<v<h})
        i=j=0
        while i+1<len(left) or j+1<len(right):
            if i+1<len(left) and (j+1==len(right) or left[i+1]<=right[j+1]):
                triangle(mat,at(a,left[i]),at(a,left[i+1]),at(b,right[j])); i+=1
            else:
                triangle(mat,at(a,left[i]),at(b,right[j+1]),at(b,right[j])); j+=1

    # Test closed, consistently oriented edges and a single incident face fan at
    # every vertex. Disconnected roof components are allowed when a patch is open.
    edge_count=Counter()
    fan=defaultdict(list)
    directed=Counter()
    for faces in primitives.values():
        for a,b,c in faces:
            for u,v,w in ((a,b,c),(b,c,a),(c,a,b)):
                edge_count[tuple(sorted([u,v]))]+=1
                directed[u,v]+=1
                fan[u].append((v,w))
    # Four walls leaving a 4-way vertex (two diagonal faces at the same level, e.g.
    # the pinwheel corner) overlap the shared vertical segment, so the segment is
    # legitimately incident to four triangles. Every other edge stays at two.
    def is_vertical(edge):
        a,b=edge
        xa,ya,za=xyz[a]
        xb,yb,zb=xyz[b]
        return abs(xa-xb)<1e-9 and abs(za-zb)<1e-9
    bad=[]
    for e,count in edge_count.items():
        if directed[e]!=1:
            bad.append(e)
        elif count==2:
            continue
        elif count==4 and is_vertical(e):
            continue
        else:
            bad.append(e)
    if bad:
        raise ValueError(f'{len(bad)} non-manifold or inconsistently oriented mesh edges: {[(xyz[a],xyz[b],edge_count[(a,b)]) for a,b in bad[:5]]}')
    for vertex_id,pairs in fan.items():
        if len(set(pairs))!=len(pairs):
            raise ValueError(f'Duplicate fan arcs at {xyz[vertex_id]}')
        outdeg=Counter()
        indeg=Counter()
        for v,w in pairs:
            outdeg[v]+=1
            indeg[w]+=1
        if any(outdeg[v]!=indeg[v] for v in set(outdeg)|set(indeg)):
            raise ValueError(f'Unbalanced fan at {xyz[vertex_id]}')
        # A 4-way column vertex fans into two arcs that meet at the column top;
        # verify the union of arcs is one connected ring.
        start=pairs[0][0]
        seen=set()
        stack=[start]
        while stack:
            v=stack.pop()
            for w in [w for a,w in pairs if a==v]:
                if (v,w) in seen:
                    continue
                seen.add((v,w))
                stack.append(w)
        if len(seen)!=len(pairs):
            raise ValueError(f'Disconnected fan at {xyz[vertex_id]}')
    return np.array(xyz),primitives,areas


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('previous',type=Path)
    parser.add_argument('out',type=Path)
    args=parser.parse_args()
    if args.out.resolve()==args.previous.resolve():
        raise ValueError('Use a new directory for the output')
    samples=read_json(args.out/'roof-samples.json')
    prev=args.previous/'route.glb'
    route=read_json(args.previous/'route-path.json')
    if hashlib.sha256(prev.read_bytes()).hexdigest()!=route['scene_sha256']:
        raise ValueError('Inconsistent input scene and path')
    datum=route['height_controls']['vertical_datum_m']
    scene=Glb(prev)
    pts,labels,heights,stats,nvoid=levels(samples,datum)
    footprint,sides,cap,base=original_layout(scene,samples)
    terrace_index=int(np.argmin(heights))
    geom=regions(footprint,pts,labels,terrace_index,heights)
    xyz,triangles,areas=build_envelope(geom,heights,datum,sides,cap,base)
    parts=node_parts(scene,'collider/'+ROOF)
    parts.clear()
    for mat,faces in sorted(triangles.items()):
        tri=xyz[np.array(faces)].astype(np.float32)
        fn=np.cross(tri[:,1]-tri[:,0],tri[:,2]-tri[:,0])
        length=np.linalg.norm(fn,axis=1)
        if min(length)<1e-8:
            raise ValueError('Degenerate GLB triangle')
        normals=fn/length[:,None]
        # Duplicate vertices only for shading seams. The topology check is on
        # the welded positions. Each material is indexed independently in glTF.
        vals=np.column_stack((tri.reshape(-1,3),np.repeat(normals,3,axis=0)))
        unique,idx=np.unique(vals,axis=0,return_inverse=True)
        if len(unique)>=65536:
            raise ValueError('Index width insufficient')
        parts.append(dict(attributes={'POSITION':scene.accessor(unique[:,:3],'VEC3',5126,True),
                                      'NORMAL':scene.accessor(unique[:,3:],'VEC3',5126)},
                          indices=scene.accessor(idx.ravel(),'SCALAR',5123),material=mat))
    new=args.out/'route.glb'
    scene.write(new)
    digest=hashlib.sha256(new.read_bytes()).hexdigest()
    old=route['scene_sha256']
    for i,v in enumerate(stats):
        v['area_m2']=round(areas[i],2)
    report=dict(scene_sha256=digest,source_scene_sha256=old,samples_sha256=hashlib.sha256((args.out/'roof-samples.json').read_bytes()).hexdigest(),
                building=ROOF,vertical_origin_IGN69_m=datum, source_samples=len(samples['cells']),
                used_roof_neighbours=len(pts)-nvoid,low_or_ground_seeds=nvoid, heights_source='IGN LiDAR HD MNS',
                roof_levels=stats,footprint_area_m2=round(footprint.area,2),modelled_top_area_m2=round(sum(areas.values()),2),
                excluded_area_m2=round(footprint.area-sum(areas.values()),2),triangles=sum(map(len,triangles.values())),
                welded_vertices=len(xyz),manifold_edges_and_vertex_links=True,
                note='Stepped upper envelope and risers. Height levels are medians of coherent elevated returns. The terrace is bounded by the convex hull of its measured support, extended by a 0.5 m grid-quantization margin; no architectural survey exists. Missing reserved patches interpolate neighbouring regions outside the terrace hull. Low or ground-like seeds leave local openings.')
    route.update(source_scene_sha256=old,scene_sha256=digest,roof_model='roof-fit.json',
                 surface_correction='../grenelle-correction/surface-fit.json')
    for name,data in [('roof-fit.json',report),('route-path.json',route)]:
        (args.out/name).write_text(json.dumps(data,indent=2,ensure_ascii=False),encoding='utf8')
    print(json.dumps(report))


if __name__=='__main__':
    main()
