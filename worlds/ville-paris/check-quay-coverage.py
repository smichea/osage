#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Measure local source and cooked support coverage along the two named Grenelle bank axes."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import runpy
import struct

junction = runpy.run_path(str(Path(__file__).with_name('check-junction.py')))
# Order each axis away from the bridge on the left bank. Names are carried by the BD TOPO features.
axes = {
    'upper_quai_de_grenelle': [('TRONROUT0000000000194810', False), ('TRONROUT0000000000194811', False)],
    'lower_port_de_grenelle': [('TRONROUT0000000230101731', True)],
    'port_de_suffren_north_control': [('TRONROUT0000002341415441', True)],
    'bir_hakeim_road_deck_control': [('TRONROUT0000002005284711', False)],
}
cache_dirs = ['grenelle-route/altimetry', 'grenelle-correction/altimetry', 'grenelle-niveaux/reserved-altimetry',
              'grenelle-niveaux/mns-samples']


def check(manifest_path, cache):
    def sha(raw):
        return hashlib.sha256(raw).hexdigest()

    raw = manifest_path.read_bytes()
    assert sha(raw) == manifest_path.stem
    manifest = json.loads(raw)
    assert manifest['scene'] == 'grenelle-ground'
    frame = manifest['frame']
    assert frame['horizontal']=='WGS84-local-tangent' and frame['axes']==['east','up','south']
    def read(role):
        obj = manifest['files'][role]
        data = (manifest_path.parent.parent / obj['path']).read_bytes()
        assert sha(data) == obj['sha256'] and len(data)==obj['bytes']
        return data

    route, contact, grid = (json.loads(read(r)) for r in ('route','contact','walkHeader'))
    assert route['scene_sha256'] == contact['scene_sha256'] == manifest['files']['visual']['sha256']
    heights = [h[0] for h in struct.iter_unpack('<f', read('walkHeights'))]
    assert len(heights)==grid['columns']*grid['rows']
    surfaces = {s:junction['triangles'](contact,{'collider/'+s}) for s in ('quay','road')}
    block_raw = junction['REFERENCE'].read_bytes()
    block = json.loads(block_raw)
    roads = {f['id']:f for f in block['features'] if f['geometry']['type']=='LineString'}
    directories = [cache / rel for rel in cache_dirs]
    # Check whether the upper-surface queries supply any additional geographic coverage.
    observed = {'MNT':set(), 'MNS':set()}
    for directory in directories:
        for path in directory.glob('*.json'):
            for row in json.loads(path.read_text()).get('elevations', []):
                for m in row.get('measures', []):
                    for kind in observed:
                        if ' - '+kind+' - ' in m['title'] and m['z']>-9999:
                            observed[kind].add((row['lon'],row['lat']))
    if not all(observed.values()):
        raise ValueError('No cached IGN terrain or surface samples')
    terrain_x,terrain_z=zip(*(junction['project'](ll,frame) for ll in observed['MNT']))
    ortho_path = cache/'grenelle-niveaux/roof-ortho.json'
    ortho_raw = ortho_path.read_bytes()
    ortho = json.loads(ortho_raw)
    west,north,east,south = ortho['local_extent_west_north_east_south_m']
    sources = {}
    source_counts = {}
    results = {}
    for name, segments in axes.items():
        points = []
        for key, reverse in segments:
            coords = roads[key]['geometry']['coordinates']
            assert all(len(p)==2 for p in coords)
            line = [junction['project'](p,frame) for p in (reversed(coords) if reverse else coords)]
            if points:
                assert points[-1]==line[0]
            points.extend(line[1:] if points else line)
        length = 0.
        nodes = [dict(distance_m=0.,xz=points[0])]
        for a,b in zip(points,points[1:]):
            length += math.dist(a,b)
            nodes.append(dict(distance_m=length,xz=b))
        assert length>=100
        stations = [*range(math.ceil(length)),length]
        coords = {s:junction['route_point'](nodes,s) for s in stations}
        coverage = junction['height_coverage'](directories,frame,coords)
        sources.update({str(Path(key).relative_to(cache)):digest for key,digest in coverage['sources'].items()})
        source_counts={k:v['distinct_locations'] for k,v in coverage['nodes'][0].items()}
        rows = []
        for s,p in coords.items():
            obs = coverage['nodes'][s]
            col,row = [math.floor((v-o)/grid['cell']) for v,o in zip(p,grid['origin'])]
            in_grid = 0<=col<grid['columns'] and 0<=row<grid['rows'] and math.isfinite(heights[row*grid['columns']+col])
            rows.append(dict(station_m=round(s,3), xz_m=[round(x,3) for x in p], walk_grid=in_grid,
                             roof_ortho=west<=p[0]<=east and north<=p[1]<=south,
                             **{k:junction['mesh_at'](p,faces) for k,faces in surfaces.items()},
                             **{k:round(r['nearest_distance_m'],3) for k,r in obs.items()}))
        def summary(selected):
            return dict(stations=len(selected),
                        surface_counts={k:sum(r[k] for r in selected) for k in ('quay','road','walk_grid','roof_ortho')},
                        nearest_distance_range_m={k:[min(r[k] for r in selected),max(r[k] for r in selected)]
                                                  for k in ('terrain','city_level','road_axis')},
                        stations_with_terrain_within_5m=sum(r['terrain']<=5 for r in selected),
                        stations_with_terrain_within_10m=sum(r['terrain']<=10 for r in selected))
        results[name] = dict(segments=segments,length_m=round(length,3),first_100m=summary(rows[:101]),
                             entire_axis=summary(rows), checkpoints=[r for r in rows if r['station_m'] in (0,25,50,75,100)])
    upper_end = route['route'][-1]['distance_m']
    return dict(manifest=manifest_path.stem, frame=frame, block_sha256=sha(block_raw), block_request_bounds=block['bounds'],
                block_source_date=block['retrieved'], input_sha256=sources, ortho_metadata_sha256=sha(ortho_raw),
                ortho_xz_extent=[west,north,east,south], source_counts=source_counts,
                terrain_xz_bbox=[min(terrain_x),min(terrain_z),max(terrain_x),max(terrain_z)],
                mns_additional_xy=len(observed['MNS']-observed['MNT']), mnt_without_mns_xy=len(observed['MNT']-observed['MNS']),
                route_m=upper_end, distance_after_handoff_m=upper_end-route['handoff_m'], authored_width_m=route['width_m'],
                axes=results)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('manifest',type=Path)
    parser.add_argument('cache',type=Path,help='Root of the existing bench/out survey caches')
    args=parser.parse_args()
    print(json.dumps(check(args.manifest,args.cache), indent=2, allow_nan=False))
