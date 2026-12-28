# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Audit the archived MCJP roof observations and test RGB guidance outside the reserved squares."""
import argparse
from collections import Counter
import hashlib
import itertools
import json
import math
from pathlib import Path
from statistics import median

import numpy as np
from PIL import Image, ImageStat
from shapely import Point

import build_roof_levels as builder

from check_correction import edge_distance, within_ring, xy
from check_levels import CENTRES, MASK_HALF_WIDTH, OFFSETS, check_training


def read(path):
    return json.loads(path.read_bytes())


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def masked(point, centres):
    return any(max(abs(a - b) for a, b in zip(point, centre)) <= MASK_HALF_WIDTH for centre in centres)


def point_cloud(folder, pattern, footprint):
    """Read location before elevation. Discard masked archived returns, including partial old windows."""
    eligible = {}
    blocked = 0
    files = {}
    for path in sorted(folder.glob(pattern)):
        files[path.name] = digest(path)
        for row in read(path)['elevations']:
            # The cached request rounds longitude and latitude to 9 places.
            point = tuple(round(x, 3) for x in xy((row['lon'], row['lat'])))
            if not within_ring(*point, footprint):
                continue
            if masked(point, CENTRES):
                blocked += 1
                continue
            heights = [m['z'] for m in row['measures'] if ' - MNS - France Métropolitaine' in m['title']]
            if len(heights) != 1:
                raise ValueError(f'Missing unique MNS at {point}')
            if eligible.setdefault(point, heights[0]) != heights[0]:
                raise ValueError(f'Conflicting returns at {point}')
    return eligible, blocked, files


def patch_colors(image, extent):
    west, north, east, south = extent
    def rgb(point):
        x, z = point
        u = math.floor((x - west) * image.width / (east - west))
        v = math.floor((z - north) * image.height / (south - north))
        return tuple(ImageStat.Stat(image.crop((u - 2, v - 2, u + 3, v + 3))).mean)
    return rgb


def optical_control(grid, historic, windows, rgb):
    # Translate the same missing square to each older window, leaving true masks intact.
    # Scores use separate historical probes only after predicting from the exterior grid.
    colors = {p: rgb(p) for p in grid}
    deltas = [math.dist(colors[p], colors[q]) for p in grid
              for q in ((p[0] + 1, p[1]), (p[0], p[1] + 1)) if q in grid]
    scale = median(deltas)
    if scale <= 0:
        raise ValueError('No measurable colour variation')
    records = []
    for centre in windows:
        available = [p for p in grid if not masked(p, [centre])]
        for dx, dz in itertools.product(OFFSETS, repeat=2):
            p = (centre[0] + dx, centre[1] + dz)
            if p not in historic:
                continue
            neighbors = [q for q in available if math.dist(p, q) <= 8.]
            if len(neighbors) < 5:
                raise ValueError(f'Insufficient unmasked observations around old control {p}')
            target = rgb(p)
            def geom(q):
                return math.dist(p, q)
            def guided(q):
                return math.hypot(geom(q), math.dist(target, colors[q]) / scale)
            row = {}
            for name, metric in [('spatial', geom), ('spatial_rgb', guided)]:
                nearest = sorted(neighbors, key=lambda q: (metric(q), q))[:5]
                row[name] = abs(median(grid[q] for q in nearest) - historic[p])
            records.append(row)
    scores = {name: dict(within_50cm=sum(r[name] <= .5 for r in records),
                         median_abs_m=round(median(r[name] for r in records), 3))
              for name in ('spatial', 'spatial_rgb')}
    return dict(eligible_probes=len(records), historic_windows=len(windows),
                within_50cm_gained=sum(r['spatial'] > .5 >= r['spatial_rgb'] for r in records),
                within_50cm_lost=sum(r['spatial_rgb'] > .5 >= r['spatial'] for r in records),
                neighbor_rgb_distance_median=round(scale, 3), scores=scores)


def augmented_geometry(samples, previous, old):
    """Use older, eligible returns only to locate already measured coherent surfaces."""
    datum = read(previous / 'route-path.json')['height_controls']['vertical_datum_m']
    pts, labels, heights, _, _ = builder.levels(samples, datum)
    original = {(r['x'], r['z']) for r in samples['cells']}
    extra = []
    extra_labels = []
    for point, h in sorted(old.items()):
        if point in original:
            continue
        level = int(np.argmin(abs(heights - h)))
        # Freeze the five heights. Only extend a known local label within the
        # builder's existing 2.1 m coherence radius and 0.50 m score tolerance.
        if abs(h - heights[level]) <= .5 and np.any(
                (labels == level) & (np.linalg.norm(pts - point, axis=1) <= 2.1)):
            extra.append(point)
            extra_labels.append(level)
    footprint, sides, cap, base = builder.original_layout(builder.Glb(previous / 'route.glb'), samples)
    result = {}
    for name, seeds, classes in [('retained', pts, labels),
                                 ('augmented', np.vstack([pts, extra]), np.r_[labels, extra_labels])]:
        faces = builder.regions(footprint, seeds, classes, int(np.argmin(heights)), heights)
        # A polygon covers at most a few query points. Include both sides of a shared edge
        # and keep the upper one, as for a downward ray at the matching position.
        predictions = {}
        for x, z in CENTRES:
            for dx, dz in itertools.product(OFFSETS, repeat=2):
                point = Point(x + dx, z + dz)
                hits = [float(heights[k]) for poly, k in faces if poly.covers(point)]
                predictions[(x + dx, z + dz)] = max(hits, default=None)
        try:
            xyz, triangles, _, four_way = builder.build_envelope(faces, heights, datum, sides, cap, base)
            integrity = dict(vertices=len(xyz), triangles=sum(map(len, triangles.values())),
                             four_way_vertical_edges=four_way)
        except ValueError as e:
            integrity = dict(error=str(e))
        result[name] = (predictions, integrity)
    return result, dict(eligible_extra_seeds=len(extra), counts_by_level_m=dict(
        Counter(str(float(heights[k])) for k in extra_labels)))


def geometry_scores(geometry, checks):
    scores = {}
    for name, (predictions, integrity) in geometry.items():
        centres = pixels = 0
        per_window = {}
        for x, z in CENTRES:
            key = f'roof-level-{x}-{z}'
            row = checks['observations'][key]
            centre = predictions[(x, z)]
            good = centre is not None and abs(centre - row['reference_NGF_IGN69_m']) <= .5
            centres += good
            window_pixels = 0
            for i, (dx, dz) in enumerate(itertools.product(OFFSETS, repeat=2)):
                h = predictions[(x + dx, z + dz)]
                probe = checks['observations'][f'{key}-sample-{i}']
                if name == 'retained' and (h is None or abs(
                        h - checks['shared_vertical_datum_m'] - probe['after']['local_y_m']) > .001):
                    raise ValueError(f'Reconstructed upper surface differs from retained GLB at {key}-{i}')
                window_pixels += h is not None and abs(h - probe['reference_NGF_IGN69_m']) <= .5
            pixels += window_pixels
            per_window[key] = dict(centre_m=centre, within_50cm=good, pixels_within_50cm=window_pixels)
        scores[name] = dict(centre_count=centres, pixel_count=pixels, topology=integrity, windows=per_window)
    reference = geometry['retained'][0]
    candidate = geometry['augmented'][0]
    scores['changed_probe_predictions'] = sum(h != reference[p] for p, h in candidate.items())
    return scores


def run(root):
    route = root / 'grenelle-route' / 'altimetry'
    historical = root / 'grenelle-correction'
    inputs = root / 'grenelle-niveaux'
    corrected = root / 'agent-roadmap' / 'roof-coverage' / 'corrected'
    samples = read(inputs / 'roof-samples.json')
    verified = check_training(inputs, samples)
    grid = {(r['x'], r['z']): r['mns_m'] for r in samples['cells']}
    ring = samples['footprint_xz']
    old, blocked, old_files = point_cloud(historical / 'altimetry', 'roof-check-*.json', ring)
    route_returns, route_blocked, route_files = point_cloud(route, 'samples-*.json', ring)
    historic_windows = read(historical / 'control-sites.json')['roof_test_xz_m']
    ortho = read(inputs / 'roof-ortho.json')
    photo = inputs / 'roof-ortho.jpg'
    if ortho['sha256'] != digest(photo):
        raise ValueError('Orthophoto checksum mismatch')
    with Image.open(photo) as image:
        if list(image.size) != ortho['size']:
            raise ValueError('Orthophoto size mismatch')
        rgb = patch_colors(image.convert('RGB'), ortho['local_extent_west_north_east_south_m'])
        optical = optical_control(grid, old, historic_windows.values(), rgb)

    source = read(route / 'roof-footprint.json')['features'][0]
    outline = source['geometry']['coordinates'][0][0]
    lidar = read(route / 'lidar-tile.json')['features'][0]['properties']
    facade = read(root / 'mcjp-recalage' / 'fit-report.json')['profile_x_y_z']
    facade_xz = [(x, z) for x, _, z in facade]

    extra_points = dict(old)
    for point, h in route_returns.items():
        if extra_points.setdefault(point, h) != h:
            raise ValueError(f'Different archived returns at {point}')
    geometry, extra_stats = augmented_geometry(samples, historical, extra_points)
    # Only the reporting stage reads the held-out elevations and evaluated geometry.
    profile = read(corrected / 'roof-fit.json')
    checks = read(corrected / 'surface-check.json')
    levels = [r['level_IGN69_m'] for r in profile['roof_levels']]
    scene = digest(corrected / 'route.glb')
    if scene != checks['scene_sha256']['after'] or scene != profile['scene_sha256']:
        raise ValueError('Profile/check differs from retained route GLB')
    publication = read(corrected.parent / 'publication-verified.json')['edit']['edited_input_hashes']
    for name, expected in publication.items():
        if digest(corrected / name) != expected:
            raise ValueError(f'Published input mismatch: {name}')

    windows = {}
    for x, z in CENTRES:
        key = f'roof-level-{x}-{z}'
        reference = checks['observations'][key]
        perimeter = [h for (a, b), h in grid.items() if max(abs(x-a), abs(z-b)) == 3]
        classes = Counter(next((str(i) for i in levels if abs(h - i) <= .5), 'other') for h in perimeter)
        central = checks['observations'][f'{key}-sample-4']
        if reference['elevations_m'][4] != central['reference_NGF_IGN69_m']:
            raise ValueError('Unexpected ordering of centre pixel')
        windows[key] = dict(
            ring_samples=len(perimeter), ring_levels_within_50cm=dict(sorted(classes.items())),
            nearest_old_eligible_m=round(min(math.dist((x,z), p) for p in old), 3),
            nearest_facade_profile_segment_m=round(min(edge_distance((x,z), a, b)
                                                      for a,b in zip(facade_xz, facade_xz[1:])), 3),
            model_centre_m=round(reference['after']['local_y_m'] + checks['shared_vertical_datum_m'], 3),
            single_centre_return_m=central['reference_NGF_IGN69_m'],
            window_median_m=reference['reference_NGF_IGN69_m'], window_range_m=reference['MNS']['spread_m'],
            pixels_within_50cm=sum(abs(checks['observations'][f'{key}-sample-{i}']['after']['error_m']) <= .5
                                   for i in range(9)))
    return dict(
        source_grid=verified, training_sha256=digest(inputs/'roof-samples.json'),
        historic_grid=dict(eligible=len(old), excluded=blocked, already_on_grid=len(old.keys() & grid.keys()),
                           raw_files=old_files),
        historic_route=dict(eligible=len(route_returns), excluded=route_blocked, raw_files=route_files),
        supplementary_seeds=extra_stats, geometry_controls=geometry_scores(geometry, checks),
        optical_control=optical, orthophoto_sha256=ortho['sha256'],
        footprint=dict(identifier=source['properties']['cleabs'], vertices_excluding_close=len(outline)-1,
                       altitudes_m=sorted({p[2] for p in outline}),
                       accuracy_horizontal_m=source['properties']['precision_planimetrique'],
                       accuracy_vertical_m=source['properties']['precision_altimetrique']),
        source_tile=dict(mission=lidar['code_mission'], date=lidar['date_debut_acquisition'],
                         crs=lidar['systeme_planimetrique'], datum=lidar['systeme_altimetrique'],
                         point_cloud_file=lidar['url_npl'].rsplit('/', 1)[-1]),
        verified_publication_inputs=publication, windows=windows,
        retained_centres_within_50cm=sum(abs(v['model_centre_m']-v['window_median_m']) <= .5
                                         for v in windows.values()),
        retained_pixels_within_50cm=sum(v['pixels_within_50cm'] for v in windows.values()),
        retained_five_level_ceiling=checks['level_limits'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bench_out', type=Path)
    args = parser.parse_args()
    print(json.dumps(run(args.bench_out), indent=2, sort_keys=True))
