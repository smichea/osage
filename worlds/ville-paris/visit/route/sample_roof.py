# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Sample a 1 m local grid of IGN surface/terrain returns, excluding the reserved squares."""
import argparse
import hashlib
import json
from pathlib import Path
import time
from urllib.parse import urlencode
from urllib.request import urlopen

from height_controls import ALTI, EAST, NORTH, ORIGIN, PRODUCT, map_point

RESERVED = [(141,105),(147,111),(153,105),(159,111),(165,105),(165,117),
            (171,111),(177,105),(177,117),(183,111),(189,105)]
RADIUS = 2.5


def contains(x, z, ring):
    inside = False
    for a, b in zip(ring, ring[1:]):
        if (a[1] > z) != (b[1] > z):
            inside ^= x < a[0] + (z - a[1]) * (b[0] - a[0]) / (b[1] - a[1])
    return inside


def elevations_at(response, lon, lat):
    if max(abs(response['lon']-lon), abs(response['lat']-lat)) > 1e-6:
        raise ValueError('Unexpected elevation response coordinates')
    result = {}
    for product, field in (('MNS', 'mns_m'), ('MNT', 'mnt_m')):
        heights = [m['z'] for m in response['measures']
                   if f' - {product} - France Métropolitaine' in m['title']]
        if len(heights) != 1 or not 0 < heights[0] < 150:
            raise ValueError(f'Unavailable {product} at {lon}, {lat}')
        result[field] = heights[0]
    return result


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('footprint', type=Path)
    p.add_argument('out', type=Path)
    p.add_argument('--fetch', action='store_true')
    args = p.parse_args()
    data = json.loads(args.footprint.read_text())
    feature, = data['features']
    rings, = feature['geometry']['coordinates']
    lonlat, = rings
    ring = [((lon - ORIGIN[0]) * EAST, (ORIGIN[1] - lat) * NORTH) for lon,lat,*_ in lonlat]
    locations = [(x,z) for z in range(int(min(p[1] for p in ring)), int(max(p[1] for p in ring))+1)
                 for x in range(int(min(p[0] for p in ring)), int(max(p[0] for p in ring))+1)
                 if contains(x,z,ring) and not any(abs(x-a)<=RADIUS and abs(z-b)<=RADIUS for a,b in RESERVED)]
    raw = args.out / 'mns-samples'
    raw.mkdir(parents=True,exist_ok=True)
    sources, rows = [], []
    for i in range(0,len(locations),60):
        coords = locations[i:i+60]
        geo = [map_point(x,z) for x,z in coords]
        url=ALTI+urlencode(dict(resource=PRODUCT,lon='|'.join(f'{lon:.9f}' for lon,lat in geo),
                               lat='|'.join(f'{lat:.9f}' for lon,lat in geo),measures='true',zonly='false'))
        path = raw / ('batch-' + hashlib.sha256(url.encode()).hexdigest()[:12] + '.json')
        if not path.exists() and args.fetch:
            for attempt in range(4):
                try:
                    with urlopen(url, timeout=45) as req:
                        buf = req.read()
                    assert len(json.loads(buf)['elevations']) == len(coords)
                    path.write_bytes(buf)
                    break
                except OSError:
                    if attempt == 3:
                        raise
                    time.sleep(2 ** attempt)
        buf = path.read_bytes()
        sources.append(dict(url=url,file=path.name,sha256=hashlib.sha256(buf).hexdigest()))
        for (x,z), (lon,lat), r in zip(coords,geo,json.loads(buf)['elevations'],strict=True):
            rows.append(dict(x=x, z=z, **elevations_at(r, lon, lat)))
    receipt=dict(building=feature['properties']['cleabs'],footprint_xz=ring,source='IGN LiDAR HD, 2023-03-03, 0.5 m surface and terrain grids',
                 licence='etalab-2.0',vertical='IGN69',source_urls=sources,cells=rows,reserved_centres_xz=RESERVED,
                 exclusion_half_width_m=RADIUS,method='Integer 1 m grid inside footprint, no samples in closed reserved squares.')
    (args.out/'roof-samples.json').write_text(json.dumps(receipt,indent=2),encoding='utf8')
    print(f'{len(rows)} observations from {len(sources)} requests',flush=True)


if __name__=='__main__':
    main()
