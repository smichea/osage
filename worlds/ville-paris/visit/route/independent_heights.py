# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check the covered roadway against independent Paris levelling marks and the IGN surface."""
import argparse
import hashlib
import json
import math
from pathlib import Path
from urllib.parse import urlencode

from height_controls import ALTI, EAST, NORTH, PRODUCT, check_model, lerp, read_source


CITY = 'https://opendata.paris.fr/api/explore/v2.1/catalog/datasets/plan-de-voirie-points-de-nivellement-'


def run(directory, fetch):
    out = directory.parent
    sources = {}
    base = json.loads((out/'heights.json').read_text())
    road = base['references']['road']['coords'][:2]
    rail = base['references']['rail']['coords'][:2][::-1]
    controls = {}
    for group in ['55','70']:
        p = base['patches']['metro-'+group]['lon_lat']
        query = urlencode(dict(where=f"within_distance(geo_point_2d,geom'POINT({p[0]} {p[1]})',7m)",limit=100))
        for name in ['etiquettes','reperes']:
            rows = read_source(directory,sources,fetch,'municipal-'+name+'-'+group,CITY+name+'/records?'+query)
            if rows['total_count'] != len(rows['results']):
                raise ValueError(f'Truncated Paris {name} response')
            if name=='etiquettes':
                labels = rows['results']
            else:
                marks = rows['results']
        for label in labels:
            pos = label['geo_point_2d']
            # Paris supplies the mark and the altitude labels in separate datasets.
            offset = min(math.hypot((m['geo_point_2d']['lon']-pos['lon'])*EAST,
                                    (m['geo_point_2d']['lat']-pos['lat'])*NORTH) for m in marks)
            if offset > .05:
                raise ValueError(f"Cannot match mark to label {label['id']}")
            controls[str(label['id'])] = dict(lon_lat=[pos['lon'],pos['lat']],municipal_level_m=label['altitude_en_metre'],
                    mark_match_distance_m=round(offset,4), sheet=label['pave'])

    # These positions were reserved from the route elevation fit. At each
    # station compare the adjacent axes on the same cross-section.
    extra={}
    dx=(rail[1][0]-rail[0][0])*EAST
    dy=(rail[1][1]-rail[0][1])*NORTH
    for frac in (43,77,93):
        p = lerp(*road,frac/100)
        t = ((p[0]-rail[0][0])*EAST*dx+(p[1]-rail[0][1])*NORTH*dy)/(dx*dx+dy*dy)
        extra['road-extra-'+str(frac)]=p[:2]
        extra['metro-extra-'+str(frac)]=lerp(*rail,t)[:2]
    locations={k:c['lon_lat'] for k,c in controls.items()} | extra
    readings={}
    for start in range(0,len(locations),30):
        batch=list(locations.items())[start:start+30]
        url=ALTI+urlencode(dict(resource=PRODUCT,lon='|'.join(str(p[0]) for _,p in batch),
                lat='|'.join(str(p[1]) for _,p in batch),measures='true',zonly='false'))
        key='independent-mns-'+hashlib.sha256(url.encode()).hexdigest()[:12]
        rows=read_source(directory,sources,fetch,key,url)['elevations']
        for (k,p),row in zip(batch,rows,strict=True):
            z=next(m['z'] for m in row['measures'] if ' - MNS - France Métropolitaine' in m['title'])
            if not (20<z<70) or max(abs(p[0]-row['lon']),abs(p[1]-row['lat']))>1e-6:
                raise ValueError(f'Unexpected MNS measurement {k}')
            readings[k]=z
    check=dict()
    observations={'road-70':base['patches']['road-70']}
    for k,c in controls.items():
        z=readings[k]
        c.update(mns_surface_m=z,surface_minus_city_mark_m=round(z-c['municipal_level_m'],2))
        # Keep all labels, including the uncovered road. The interval selects
        # elevated surface pixels, independently of the model's predictions.
        c['upper_surface_in_lidar']=40<z<45
        if c['upper_surface_in_lidar']:
            for tag,ref in [('road',c['municipal_level_m']),('metro',z)]:
                observations[f'{tag}-city-{k}']=dict(lon_lat=c['lon_lat'], MNS=dict(median_m=ref))
    for k,p in extra.items():
        observations[k]=dict(lon_lat=p,MNS=dict(median_m=readings[k]))
    if (out/'route.glb').exists():
        check_model(directory,observations,check)
        for k,res in check['collider_check']['results'].items():
            res['model_minus_reference_m']=res.pop('model_minus_mns_m')
    matched=[p for p in controls.values() if p['upper_surface_in_lidar']]
    report=dict(licence_by_source={'city':'Ville de Paris, Open Database License (ODbL) 1.0',
                  'mns':'IGN, Licence Ouverte / Etalab 2.0'},
        dataset='https://opendata.paris.fr/explore/dataset/plan-de-voirie-points-de-nivellement-etiquettes/',
        paired_mark_dataset='https://opendata.paris.fr/explore/dataset/plan-de-voirie-points-de-nivellement-reperes/',
        notes='The city identifies point heights on the ground. Multiple labels may distinguish a kerb from its gutter; historical observation date and vertical datum are not identified per mark. Paris states updates use NGF-IGN69 and cautions that its published map has undergone successive reprojections. Labels are paired with pavement marks at their coordinates. The LiDAR MNS samples the uppermost surface at the same XY (0.5 m grid, 2023). The difference is not an underdeck clearance, nor a surveyed top-of-rail height. Additional sections use individual cells, not neighbourhood medians.',
        queried_labels=len(controls),coincident_upper_surface_labels=len(matched),points=controls,
        collocated_surface_difference_m=[min(p['surface_minus_city_mark_m'] for p in matched),
              max(p['surface_minus_city_mark_m'] for p in matched)],
        additional_surfaces={k:dict(lon_lat=p,mns_m=readings[k]) for k,p in extra.items()},
        sources=sources, **check)
    (out/'independent-heights.json').write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8')
    print('labels',len(controls),'covered',len(matched),report['collocated_surface_difference_m'])
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path,help='cache directory under bench/out/grenelle-route')
    parser.add_argument('--fetch',action='store_true')
    args=parser.parse_args()
    run(args.directory,args.fetch)
