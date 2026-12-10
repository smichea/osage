# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Place the fixture viaduct on the mapped crossing and build a path onto the quay."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import sys

import numpy as np
from scipy.spatial.transform import Rotation

VISIT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(VISIT / "facade"))
from build_facade import Glb
from camera import flat_earth
from render import file_hash, save_json


def local(lonlat):
    return flat_earth(*lonlat[:2], 0)[[0, 2]]


def add_mesh(scene, name, parts, extras=None):
    primitives = []
    for material, (xyz, normal, indices) in parts.items():
        primitives.append(dict(attributes={
            'POSITION': scene.accessor(xyz, 'VEC3', 5126, True),
            'NORMAL': scene.accessor(normal, 'VEC3', 5126)
        }, indices=scene.accessor(indices, 'SCALAR', 5123), material=material))
    d = scene.doc
    mesh = len(d['meshes'])
    d['meshes'].append(dict(name=name, primitives=primitives))
    d['scenes'][0]['nodes'].append(len(d['nodes']))
    d['nodes'].append(dict(name=name, mesh=mesh, extras=extras or {}))


def ribbon(scene, name, points, width, top, material, extras=None):
    # Shared corners at bends prevent holes or coincident seams within the strip.
    xy = np.asarray(points)
    tangents = np.diff(xy, axis=0)
    tangents /= np.linalg.norm(tangents, axis=1)[:, None]
    sides = np.column_stack((tangents[:,1], -tangents[:,0]))
    offsets = [sides[0]]
    for previous, following in zip(sides, sides[1:]):
        mean = previous + following
        offsets.append(mean / max(np.dot(mean, following), .3))
    offsets.append(sides[-1])
    disp = np.asarray(offsets) * width / 2
    xy2 = np.stack((xy - disp, xy + disp), axis=1).reshape(-1, 2)
    heights = top(xy2) if callable(top) else np.broadcast_to(top, len(xy2))
    pos = np.column_stack((xy2[:,0], heights, xy2[:,1]))
    idx = np.concatenate([np.array([0,2,1,1,2,3])+n*2 for n in range(len(xy)-1)])
    add_mesh(scene, name, {material:(pos, np.tile([0,1,0], (len(pos),1)), idx)}, extras)


def copy_bridge(scene, fixture, footprint, patches, datum, road_extension):
    # Orient the existing box instances along the line between the centres of the
    # opposite ends of the public plan. Preserve cross-section and upright scale.
    corners = np.array([local(p) for p in footprint['geometry']['coordinates'][0][:-1]])
    start, end = (corners[0]+corners[3])/2, (corners[1]+corners[2])/2
    delta = end-start
    length = np.linalg.norm(delta)
    forward = delta/length
    across = np.array([-forward[1], forward[0]])
    cent = (start+end)/2
    transform = np.array([[delta[0]/237.16,0,across[0]], [0,1,0], [delta[1]/237.16,0,across[1]]])
    off = np.array([cent[0], -8, cent[1]])
    def controls(prefix):
        items = [v for key,v in patches.items() if key.startswith(prefix)]
        pairs = [(local(v['lon_lat']) @ forward, v['MNS']['median_m']-datum) for v in items]
        if prefix=='road-':
            pairs.extend((point @ forward,height-datum) for point,height in road_extension)
        keys, values=np.asarray(sorted(pairs)).T
        return keys, values
    rd,ry=controls('road-')
    mt,my=controls('metro-')
    def road_y(xz):
        return np.interp(xz@forward,rd,ry)
    def rail_y(xz):
        return np.interp(xz@forward,mt,my)
    def warp(vertices):
        p=vertices.copy()
        base=road_y(p[:,[0,2]])
        upper=rail_y(p[:,[0,2]])
        # Translate piers and the underside with the road. Compress columns only
        # between road and upper deck; keep the actual deck thickness at 1.5 m.
        h=p[:,1].copy()
        blend=np.clip(h/(8-1.5),0,1)
        p[:,1]=base+h+blend*(upper-base-8)
        return p
    d = fixture.doc
    names = [n.get('name') for n in d['nodes']]
    start_node = names.index('support/road')
    mats = len(scene.doc['materials'])
    scene.doc['materials'].extend(d['materials'])
    parts = defaultdict(lambda:defaultdict(lambda:([], [], [])))

    def array(index):
        a = d['accessors'][index]
        v = d['bufferViews'][a['bufferView']]
        dims = {'VEC3':3, 'SCALAR':1}[a['type']]
        ty = {5126:'<f4',5123:'<u2'}[a['componentType']]
        return np.frombuffer(fixture.bin, dtype=ty, count=dims*a['count'],
                             offset=v.get('byteOffset',0)+a.get('byteOffset',0)).reshape(-1,dims)

    for n in d['nodes'][start_node:]:
        mesh = d['meshes'][n['mesh']]
        if mesh['name'] not in ('tarmac','iron','edge','quay','mark'):
            break  # first city instance after the complete bridge assembly
        node_name = n.get('name', '').replace('support/', 'collider/') or 'visual/viaduct'
        linear = transform @ Rotation.from_quat(n.get('rotation',[0,0,0,1])).as_matrix() @ np.diag(n['scale'])
        centre = transform @ n['translation'] + off
        for p in mesh['primitives']:
            cube = array(p['attributes']['POSITION'])
            indices=array(p['indices']).ravel().astype(int)
            pos, normal, ind = parts[node_name][mats+p['material']]
            # Long boxes must have vertices at the measured cross-sections to
            # follow the surface between samples. Merge coplanar slab interiors
            # by omitting the caps shared by neighbouring slices.
            cuts = [-.5,.5]
            if n['scale'][0]>100:
                mid = centre[[0,2]] @ forward
                metres = linear[[0,2],0] @ forward
                candidates=sorted(float(t) for t in (np.r_[rd,mt]-mid)/metres if -.5<t<.5)
                cuts=[-.5]
                for t in candidates:
                    if (t-cuts[-1])*metres>.02 and (.5-t)*metres>.02: cuts.append(t)
                cuts.append(.5)
            for j,(lo,hi) in enumerate(zip(cuts,cuts[1:])):
                vertices=cube.copy().astype(float)
                vertices[:,0]=lo+(cube[:,0]+.5)*(hi-lo)
                positions=warp(vertices@linear.T+centre)
                faces=indices.reshape(-1,3)
                if j: faces=faces[~np.all(cube[faces,0]==-.5,axis=1)]
                if j<len(cuts)-2: faces=faces[~np.all(cube[faces,0]==.5,axis=1)]
                # Original boxes duplicate corners by face, so each normal is
                # shared only by triangles of the same side of the box.
                norms=np.zeros_like(positions)
                for face in faces:
                    a,b,c=positions[face]
                    norms[face]+=np.cross(b-a,c-a)
                mag=np.linalg.norm(norms,axis=1)
                norms[mag>1e-10]/=mag[mag>1e-10,None]
                norms[mag<=1e-10]=[0,1,0]
                ind.extend((faces.flatten()+len(pos)).tolist())
                pos.extend(positions); normal.extend(norms)
    for name, primitives in parts.items():
        add_mesh(scene, name, primitives, dict(source='Osage metric bridge fixture on mapped crossing',
                                             vertical_reference='IGN LiDAR HD surface profiles, local datum at station 5'))
    return forward, end, mats, d['materials'], road_y


def run(out, scene_path, poses_path, fixture_path, reference, heights_path):
    out.mkdir(parents=True, exist_ok=True)
    bridge = json.loads((reference/'bridge.geojson').read_text())
    block = json.loads((reference/'block.geojson').read_text())
    roads = {f['id']:f for f in block['features'] if f['geometry']['type']=='LineString'}
    scene = Glb(scene_path)
    roots = scene.doc['scenes'][0]['nodes']
    roots.remove(next(i for i,n in enumerate(scene.doc['nodes']) if n['name']=='footprint/'+bridge['id']))
    measurements=json.loads(heights_path.read_text())
    patches=measurements['patches']
    datum=patches['street-s5']['MNS']['median_m']
    route_controls=[]
    for i in range(9):
        row=patches[f'wp-{i}']
        route_controls.append(dict(xz=local(row['lon_lat']).tolist(),surface_m=row['MNS']['median_m'],on_bridge=i<3))

    extra = [(np.asarray(row['xz']),row['surface_m']) for row in route_controls if row['on_bridge']]
    forward, end, mats, materials, road_y = copy_bridge(scene,Glb(fixture_path),bridge,patches,datum,extra)
    mat = {m['name']:mats+i for i,m in enumerate(materials)}
    # Road and pavement heights share the mapped district's ground datum.
    # Lower the river backdrop and restrict the ground between these banks to
    # the appropriate bank. The coastline in the input water mesh is retained.
    for n in scene.doc['nodes']:
        if n['name']=='reference-ground' or n['name'].startswith('water/'):
            n['translation']=[0,-6,0]
    across = np.array([forward[1], -forward[0]])
    road_id='TRONROUT0000002005284711'
    a,b = [local(q) for q in roads[road_id]['geometry']['coordinates']]
    a = .3*a+.7*b # last portion of the road deck
    approach_id='TRONROUT0000002223126441'
    # Extend this bridge lane to intersect the end of the visual/physical box.
    edge = a + (b-a) * (np.dot(end-a,forward) / np.dot(b-a,forward))
    approach = np.array([local(q) for q in roads[approach_id]['geometry']['coordinates']])
    # The mapped corner can turn back over the geometric end of the bridge.
    # Start outside its end cap and head along the surveyed connector towards S5.
    exit_pt = edge + forward*2
    poses = json.loads(poses_path.read_text())
    cams = [np.array(poses[i]['localized']['eye']) for i in ('5','3')]
    p85=local(patches['road-85']['lon_lat'])
    path = [a,p85,b,edge,exit_pt]
    edge_index=3
    for p in approach[2:-1]:
        if np.linalg.norm(p-path[-1])>1 and np.dot(p-exit_pt,across)>1:
            path.append(p)
    path.extend([p[[0,2]] for p in cams])
    # A single connected support begins just inside the end cap. Offset its top
    # by one millimetre so there is no flickering at the narrow handoff.
    entry = edge-forward*0.35
    quay = [entry,*path[edge_index+1:],path[-1]+(path[-1]-path[-2])/np.linalg.norm(path[-1]-path[-2])*12]
    # Interpolate between actual samples on the walkway. Each cross-section is
    # level across the 4.8 m modelled width. Unmeasured transverse camber is unspecified.
    heights=[road_y(point) for point in path[:edge_index+1]]
    for pt in path[edge_index+1:]:
        row=min(route_controls,key=lambda v:np.linalg.norm(np.asarray(v['xz'])-pt))
        if np.linalg.norm(np.asarray(row['xz'])-pt)>.25:
            raise ValueError(f'Missing walkway observation at {pt}')
        heights.append(row['surface_m']-datum)
    qheight=np.array([road_y(entry),*heights[edge_index+1:],heights[-1]])+.001
    local_qtops=np.repeat(qheight,2)
    # The approach immediately at the deck has its own sampled longitudinal
    # gradient. This wider backdrop approximates the bank, below the walking mesh.
    offset=[(pt-end)@across for pt in path[edge_index:]]
    keep=np.r_[True,np.diff(offset)>.05]
    bank_s=np.asarray(offset)[keep]; bank_y=np.asarray(heights[edge_index:])[keep]
    def bank_height(xz):
        return np.interp((xz-end)@across,bank_s,bank_y)-.16
    land_s=np.r_[-1000,bank_s,1000]
    bank_line=[end+500*forward+s*across for s in land_s]
    ribbon(scene,'visual/Grenelle-bank',bank_line,1000.6,bank_height,mat['ground'])
    for key,f in roads.items():
        props=f['properties']; name=props.get('nom_voie_ban_gauche','')
        if name in ['Quai Jacques Chirac','Quai de Grenelle','Boulevard de Grenelle','Rue de la Fédération']:
            coords=[local(p) for p in f['geometry']['coordinates']]
            ribbon(scene,'visual/'+key,coords,8,lambda xz:bank_height(xz)+.02,mat['tarmac'],
                   dict(sourceId=key,width='display assumption'))
    ribbon(scene,'collider/quay',quay,4.8,local_qtops,mat['path'],dict(sourceId=approach_id,width='pedestrian strip assumption'))
    # Continue the bridge carriageway visually through the turn to the quay.
    road = [edge-forward*.4,approach[0],local(roads['TRONROUT0000002203983064']['geometry']['coordinates'][0])]
    ribbon(scene,'visual/bridge-exit',road,16,lambda xz:bank_height(xz)+.04,mat['tarmac'])
    scene.write(out/'route.glb')
    dist = np.r_[0,np.cumsum(np.linalg.norm(np.diff(path,axis=0),axis=1))]
    save_json(out/'route-path.json',dict(
        scene_sha256=file_hash(out/'route.glb'), facade_sha256=file_hash(scene_path),
        fixture_sha256=file_hash(fixture_path),sources=[road_id,approach_id,bridge['id']],
        bridge_end_xz=end.tolist(),bridge_direction_xz=forward.tolist(), handoff_m=float(dist[edge_index]),
        route=[dict(xz=p.tolist(),distance_m=float(d),y=float(y)) for p,d,y in zip(path,dist,heights)],
        stops={i:dict(distance_m=float(d),view=poses[i]['localized'],pose=poses[i]['pose'])
               for i,d in zip(('5','3'),dist[-2:])},
        approximate_cross_section=True, datum=f'Local quay y=0 at S5, {datum:.2f} m IGN69',
        height_controls=dict(source='IGN LiDAR HD MNS',vertical_datum_m=datum,
                             control_points=route_controls,
                             method='Linear interpolation along samples, nearest control held beyond observations; cross slopes not surveyed.'),
        heights_file=heights_path.name,
        support_ids=['road','quay'],width_m=4.8))
    print('route',[(p.round(1).tolist(),round(d,1)) for p,d in zip(path,dist)],flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ('out','facade','poses','fixture','reference','heights'):
        parser.add_argument(name,type=Path)
    args=parser.parse_args()
    run(args.out,args.facade,args.poses,args.fixture,args.reference,args.heights)
