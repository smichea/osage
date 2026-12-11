# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Raise the covered road strip and correct one flat roof in the measured Grenelle GLB."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import sys

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'facade'))
from build_facade import Glb
from height_controls import EAST, NORTH, ORIGIN, ROOF

# Reserve the complete middle municipal cross-section for evaluation.
ROAD_FIT = ('1099370', '1098409', '1099367', '1098918')
ROAD_CHECK = ('1098406', '1098407')
INNER_HALF_WIDTH = 2.5
OUTER_HALF_WIDTH = 6.0
TAPER_LENGTH = 15.0


def read_json(path):
    return json.loads(path.read_text(encoding='utf8'))


def read_array(scene, accessor):
    desc = scene.doc['accessors'][accessor]
    view = scene.doc['bufferViews'][desc['bufferView']]
    kind = {5126: '<f4', 5123: '<u2', 5125: '<u4'}[desc['componentType']]
    dim = {'VEC3': 3, 'SCALAR': 1}[desc['type']]
    if view.get('byteStride', np.dtype(kind).itemsize * dim) != np.dtype(kind).itemsize * dim:
        raise ValueError('Expected tightly packed district geometry')
    return np.frombuffer(scene.bin, dtype=kind, count=desc['count'] * dim,
                         offset=view.get('byteOffset', 0) + desc.get('byteOffset', 0)).reshape(-1, dim).copy()


def local(lonlat):
    return np.array([(lonlat[0] - ORIGIN[0]) * EAST, (ORIGIN[1] - lonlat[1]) * NORTH])


def node_parts(scene, name):
    nodes = scene.doc['nodes']
    selected = [nodes[i] for i in scene.doc['scenes'][scene.doc.get('scene', 0)]['nodes'] if nodes[i].get('name') == name]
    if len(selected) != 1:
        raise ValueError(f'Expected one active node {name}')
    node = selected[0]
    if any(key in node for key in ('translation', 'matrix', 'scale', 'rotation')) or sum(
            other.get('mesh') == node['mesh'] for other in nodes) != 1:
        raise ValueError(f'Expected a unique mesh in local coordinates for {name}')
    return scene.doc['meshes'][node['mesh']]['primitives']


def split(poly, axis, cut):
    """Split a convex polygon in along/cross/height coordinates at a profile knot."""
    ds = np.asarray(poly)[:, axis] - cut
    if min(ds) >= -1e-8 or max(ds) <= 1e-8:
        return [poly]
    low, high = [], []
    for i, a in enumerate(poly):
        b = poly[(i + 1) % len(poly)]
        x, y = ds[i], ds[(i + 1) % len(poly)]
        if x <= 1e-8:
            low.append(a)
        if x >= -1e-8:
            high.append(a)
        if (x < -1e-8 and y > 1e-8) or (x > 1e-8 and y < -1e-8):
            hit = a + x / (x - y) * (b - a)
            low.append(hit)
            high.append(hit)
    return [low, high]


def crown_road(scene, frame, origin, where, delta):
    parts = node_parts(scene, 'collider/road')
    if len(parts) != 1 or set(parts[0]['attributes']) != {'POSITION', 'NORMAL'}:
        raise ValueError('Unexpected bridge road primitive')
    part = parts[0]
    verts = read_array(scene, part['attributes']['POSITION']).astype(float)
    faces = read_array(scene, part['indices']).reshape(-1, 3)
    along = [min(where) - TAPER_LENGTH, min(where), max(where), max(where) + TAPER_LENGTH]
    across = [-OUTER_HALF_WIDTH, -INNER_HALF_WIDTH, INNER_HALF_WIDTH, OUTER_HALF_WIDTH]
    profile = np.column_stack(((verts[:, [0, 2]] - origin) @ frame.T, verts[:, 1]))
    positions, normals, indices = [], [], []
    for ids in faces:
        original = verts[ids]
        old_normal = np.cross(original[1] - original[0], original[2] - original[0])
        # Keep the underside and the sidewalls, since the camber vanishes at every outside edge.
        is_top = old_normal[1] > 0.7 * np.linalg.norm(old_normal)
        triangles = [original]
        if is_top:
            polys = [list(profile[ids])]
            for axis, knots in enumerate((along, across)):
                for cut in knots:
                    polys = [piece for poly in polys for piece in split(poly, axis, cut)]
            triangles = []
            for poly in polys:
                q = np.array(poly)
                gain = np.interp(q[:, 0], along, [0, 1, 1, 0])
                gain *= np.interp(q[:, 1], across, [0, 1, 1, 0])
                xz = q[:, :2] @ frame + origin
                surface = np.column_stack((xz[:, 0], q[:, 2] + gain * delta, xz[:, 1]))
                triangles.extend(surface[[0, i, i + 1]] for i in range(1, len(poly) - 1))
        for tri in triangles:
            # Compute the face normal after rounding the positions to actual GLB precision.
            tri = tri.astype('<f4').astype(float)
            normal = np.cross(tri[1] - tri[0], tri[2] - tri[0])
            magnitude = np.linalg.norm(normal)
            if magnitude < 1e-8:
                continue
            pos_id = len(positions)
            positions.extend(tri.tolist())
            normals.extend([normal / magnitude] * 3)
            indices.extend([pos_id, pos_id + 1, pos_id + 2])
    part['attributes'] = {'POSITION': scene.accessor(positions, 'VEC3', 5126, True),
                          'NORMAL': scene.accessor(normals, 'VEC3', 5126)}
    part['indices'] = scene.accessor(indices, 'SCALAR', 5123)
    return {'amplitude_m': delta, 'along_profile_m': along, 'cross_profile_m': across,
            'source_triangles': len(faces), 'output_triangles': len(indices) // 3}


def set_roof(scene, height):
    parts = node_parts(scene, 'collider/' + ROOF)
    sources = {part['attributes']['POSITION'] for part in parts}
    if len(sources) != 1:
        raise ValueError('The split materials should share the extruded footprint geometry')
    positions = read_array(scene, sources.pop())
    base, old_top = float(min(positions[:, 1])), float(max(positions[:, 1]))
    top = np.isclose(positions[:, 1], old_top, atol=1e-5, rtol=0)
    if not base < height < old_top or not np.all(top | np.isclose(positions[:, 1], base, atol=1e-5, rtol=0)):
        raise ValueError('Expected an extruded building with an overestimated roof height')
    positions[top, 1] = height
    accessor = scene.accessor(positions, 'VEC3', 5126, True)
    for part in parts:
        part['attributes']['POSITION'] = accessor
    return {'building': ROOF, 'top_before_local_m': old_top, 'top_after_local_m': height,
            'roof_and_wall_top_vertices': int(np.count_nonzero(top))}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('previous', type=Path)
    parser.add_argument('out', type=Path)
    args = parser.parse_args()
    if args.previous.resolve() == args.out.resolve():
        raise ValueError('Use a new output directory')
    args.out.mkdir(parents=True, exist_ok=True)
    route = read_json(args.previous / 'route-path.json')
    source = args.previous / 'route.glb'
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    surveyed = read_json(args.previous / 'heights.json')
    city = read_json(args.previous / 'independent-heights.json')
    for receipt in (surveyed, city):
        if receipt['collider_check']['scene_sha256'] != digest or route['scene_sha256'] != digest:
            raise ValueError('Mismatched baseline scene and elevation receipts')
    scene = Glb(source)
    datum = route['height_controls']['vertical_datum_m']
    forward = route['bridge_direction_xz']
    frame = np.array([forward, [forward[1], -forward[0]]])
    origin = np.array(route['bridge_end_xz'])
    # Only the four fitting observations enter the height and the longitudinal extent.
    residuals, station, observations = [], [], []
    for key in ROAD_FIT:
        row = city['points'][key]
        previous_y = city['collider_check']['results']['road-city-' + key]['glb_y_m']
        s, t = frame @ (local(row['lon_lat']) - origin)
        if abs(t) > INNER_HALF_WIDTH:
            raise ValueError('Fitting mark falls outside the central raised strip')
        dy = row['municipal_level_m'] - (datum + previous_y)
        residuals.append(dy)
        station.append(s)
        observations.append({'id': key, 'along_m': s, 'cross_m': t, 'required_lift_m': dy})
    road = crown_road(scene, frame, origin, station, float(np.median(residuals)))
    road['municipal_fit_marks'] = observations
    road['reserved_municipal_ids'] = ROAD_CHECK
    road['source'] = city['dataset']
    road['licence'] = city['licence_by_source']['city']
    road['construction'] = 'Central camber with a 5 m wide plateau, linear side ramps, 15 m longitudinal tapers. Kerb shape and exact breaklines are unmeasured.'
    # No camera-path point passes through the correction, so its source elevations still apply.
    on_bridge = np.array([p['xz'] for p in route['route'] if p['distance_m'] <= route['handoff_m']])
    if min((on_bridge - origin) @ frame[1]) <= OUTER_HALF_WIDTH:
        raise ValueError('Corrected strip intersects the filmed path: resample the path elevations')
    roof_m = surveyed['patches']['roof-drop']['MNS']['median_m']
    roof = set_roof(scene, roof_m - datum)
    roof.update(fit_point='roof-drop', observed_IGN69_m=roof_m, method='Uniform top fitted from the median of nine cells around the prior drop.')
    dest = args.out / 'route.glb'
    scene.write(dest)
    result_hash = hashlib.sha256(dest.read_bytes()).hexdigest()
    report = {'source_scene_sha256': digest, 'scene_sha256': result_hash, 'vertical_datum_m': datum,
              'road': road, 'roof': roof, 'origin_xz_m': origin.tolist(), 'along_xz': forward,
              'sources': {'road': 'Ville de Paris, Plan de voirie, points de nivellement, ODbL 1.0',
                          'roof': 'IGN LiDAR HD MNS, Licence Ouverte 2.0'}}
    heights_file = Path(os.path.relpath(args.previous / 'heights.json', args.out)).as_posix()
    route.update(scene_sha256=result_hash, source_scene_sha256=digest,
                 surface_correction='surface-fit.json', heights_file=heights_file)
    for name, doc in [('route-path.json', route), ('surface-fit.json', report)]:
        (args.out / name).write_text(json.dumps(doc, indent=2, ensure_ascii=False), encoding='utf8')
    print(json.dumps(report, ensure_ascii=True))


if __name__ == '__main__':
    main()
