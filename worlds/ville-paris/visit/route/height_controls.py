# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Extract repeatable IGN69 surface checks at the route, rail axis and roof replay."""
import argparse
from collections import defaultdict
import hashlib
import json
import math
from pathlib import Path
from statistics import median
from urllib.parse import urlencode
from urllib.request import urlopen


ORIGIN = (2.28755943222, 48.8557191467)
LAT = math.radians(ORIGIN[1])
E2 = 6.6943799901413165e-3
N = math.sqrt(1 - E2 * math.sin(LAT) ** 2)
EAST = math.radians(1) * 6378137 / N * math.cos(LAT)
NORTH = math.radians(1) * 6378137 * (1 - E2) / N ** 3
WFS = 'https://data.geopf.fr/wfs/ows?'
ALTI = 'https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json?'
PRODUCT = 'ign_lidar_hd_mnx_multi_wld'
ROAD = 'TRONROUT0000002005284711'
RAIL = 'TRONFERR0000000000143871'
ROOF = 'BATIMENT0000000241922974'
# Frozen observation sites from the first mapped pedestrian replay. Later replays
# can add vertices on the slope without changing these survey checkpoints.
WAYPOINTS = (
    (52.638060536218006, 66.06311759087448, 0.0),
    (70.24929904444993, 92.54827403108388, 31.805962231257777),
    (81.94958290129838, 110.14407504182147, 52.93671838290324),
    (83.03348825792102, 111.82489305037706, 54.936718382903244),
    (92.47624935407305, 106.25008131665493, 65.90231289416656),
    (95.86507224455715, 105.0201325417158, 69.50743349853519),
    (100.24456445123668, 102.68033848852923, 74.472772177789),
    (102.4296758435481, 98.1216583835939, 79.52809373986022),
    (112.22853686060839, 88.22033445244128, 93.45841652223965),
)


def map_point(x, south):
    return ORIGIN[0] + x / EAST, ORIGIN[1] - south / NORTH


def lerp(a, b, t):
    return tuple((1 - t) * x + t * y for x, y in zip(a, b))


def attributes(feature):
    props = feature['properties']
    return {key: props[key] for key in ('cleabs', 'precision_planimetrique', 'precision_altimetrique',
            'methode_d_acquisition_altimetrique', 'hauteur', 'altitude_minimale_toit', 'altitude_minimale_sol')
            if key in props}


def check_model(directory, patches, receipt):
    """Intersect the declared collider triangles with vertical lines at each patch centre."""
    import struct

    scene = directory.parent/'route.glb'
    data = scene.read_bytes()
    if data[:4] != b'glTF':
        raise ValueError(scene)
    json_len = struct.unpack_from('<I',data,12)[0]
    gltf = json.loads(data[20:20+json_len])
    binary = memoryview(data)[28+json_len:]

    def unpack(index):
        a = gltf['accessors'][index]
        view = gltf['bufferViews'][a['bufferView']]
        fmt = '<' + {'VEC3':'3','SCALAR':'1'}[a['type']] + {5126:'f',5123:'H',5125:'I'}[a['componentType']]
        unpacker = struct.Struct(fmt)
        off = view.get('byteOffset',0)+a.get('byteOffset',0)
        step = view.get('byteStride',unpacker.size)
        return [unpacker.unpack_from(binary,off+n*step) for n in range(a['count'])]

    wanted = {'road','quay','rail',ROOF}
    surfaces = {}
    for n in gltf['scenes'][gltf.get('scene',0)]['nodes']:
        node = gltf['nodes'][n]
        name = node.get('name','')
        if not name.startswith('collider/') or name[9:] not in wanted:
            continue
        assert not set(node).intersection({'matrix','rotation','scale','children'})
        translation = node.get('translation',[0,0,0])
        triangles = []
        for primitive in gltf['meshes'][node['mesh']]['primitives']:
            vertices = [tuple(v+t for v,t in zip(point,translation))
                        for point in unpack(primitive['attributes']['POSITION'])]
            indices = [v[0] for v in unpack(primitive['indices'])]
            triangles.extend([vertices[t] for t in indices[k:k+3]] for k in range(0,len(indices),3))
        surfaces[name[9:]]=triangles

    def top(key, lonlat):
        x,z = (lonlat[0]-ORIGIN[0])*EAST,(ORIGIN[1]-lonlat[1])*NORTH
        hits=[]
        for (ax,ay,az),(bx,by,bz),(cx,cy,cz) in surfaces[key]:
            det = (bx-ax)*(cz-az)-(bz-az)*(cx-ax)
            if abs(det)<1e-10:
                continue
            u = ((x-ax)*(cz-az)-(z-az)*(cx-ax))/det
            v = ((bx-ax)*(z-az)-(bz-az)*(x-ax))/det
            if u>=-1e-7 and v>=-1e-7 and (u+v)<=1+1e-7:
                hits.append(ay+(by-ay)*u+(cy-ay)*v)
        return max(hits) if hits else None

    # Use the calibrated scene's published vertical datum. The earlier fixture
    # lacked a vertical tie, so its baseline was anchored to the road at the start.
    anchor = patches['road-70']
    anchor_local = top('road',anchor['lon_lat'])
    if anchor_local is None:
        raise ValueError('Road anchor missed the route geometry')
    digest = hashlib.sha256(data).hexdigest()
    route = json.loads((directory.parent/'route-path.json').read_text())
    if route['scene_sha256'] != digest:
        raise ValueError('The route receipt belongs to another scene')
    has_datum = 'height_controls' in route
    origin_height = (route['height_controls']['vertical_datum_m'] if has_datum
                     else anchor['MNS']['median_m']-anchor_local)
    compared = {}
    for k,p in patches.items():
        tag = k.split('-')[0]
        if tag == 'wp':
            support = 'road' if top('road',p['lon_lat']) is not None else 'quay'
        else:
            support = {'road':'road','metro':'rail','street':'quay','roof':ROOF}[tag]
        y = top(support,p['lon_lat'])
        compared[k] = dict(support=support, glb_y_m=y,
                           model_minus_mns_m=round(origin_height+y-p['MNS']['median_m'],3) if y is not None else None)
    receipt['collider_check']=dict(scene_sha256=digest,anchor='street-s5' if has_datum else 'road-70',
          anchor_datum_IGN69_m=round(origin_height,3),results=compared,
          caveat='One-point local datum, for diagnostics. The anchoring point cannot validate itself. A null height means that the vertical ray at the observed position missed the named collider. The top visible railway pixels are a proxy for the running surface. See the separate Paris street levelling control for paired observations at identical XY.')


def read_source(directory, sources, fetch, key, url):
    path = directory / (key + '.json')
    if not path.exists() and fetch:
        with urlopen(url, timeout=60) as response:
            data = response.read()
        json.loads(data)
        path.write_bytes(data)
    data = path.read_bytes()
    sources[key] = dict(url=url, sha256=hashlib.sha256(data).hexdigest(), bytes=len(data))
    return json.loads(data)


def survey(directory, fetch):
    directory.mkdir(exist_ok=True, parents=True)
    sources = {}

    def get(key,url):
        return read_source(directory,sources,fetch,key,url)

    def feature(key, layer, ident):
        url = WFS + urlencode(dict(SERVICE='WFS', VERSION='2.0.0', REQUEST='GetFeature', TYPENAMES=layer,
                SRSNAME='CRS:84', CQL_FILTER=f"cleabs='{ident}'", COUNT=2, OUTPUTFORMAT='application/json'))
        rows = get(key, url)['features']
        if len(rows) != 1 or rows[0]['properties']['cleabs'] != ident:
            raise ValueError(f'Expected one source feature with ID {ident}')
        return rows[0]

    road = feature('road-axis', 'BDTOPO_V3:troncon_de_route', ROAD)
    rail = feature('rail-axis', 'BDTOPO_V3:troncon_de_voie_ferree', RAIL)
    roof = feature('roof-footprint', 'BDTOPO_V3:batiment', ROOF)
    tile_query = WFS + urlencode(dict(SERVICE='WFS', VERSION='2.0.0', REQUEST='GetFeature',
            TYPENAMES='IGNF_LIDAR-HD_METADONNEE:metadata', SRSNAME='CRS:84',
            BBOX='2.2881,48.8547,2.2883,48.8552,CRS:84', COUNT=4, OUTPUTFORMAT='application/json'))
    tiles = get('lidar-tile', tile_query)['features']
    assert len(tiles) == 1
    metadata = {key: tiles[0]['properties'][key] for key in
                ('coordonnees_nw','date_debut_acquisition','date_fin_acquisition','date_edition',
                 'systeme_altimetrique','systeme_planimetrique','url_mns','url_mnt','capteur','code_mission')}
    parent = directory.parent.parent
    replay = json.loads((parent/'bir-hakeim-visit/native-block/grenelle-replay.json').read_text())
    roof_x, _, roof_s = replay['routes'][0]['start_m']
    poses = json.loads((parent/'mcjp-recalage/eval-poses.json').read_text())
    controls = {}
    sections = {}
    road_a, road_b = road['geometry']['coordinates']
    # First railway vertex lies on the Grenelle side, its neighbour towards the island.
    rail_b, rail_a = rail['geometry']['coordinates'][:2]
    for station in (30, 55, 70, 85):
        # Project each road station onto the adjacent railway axis in local XY.
        r = lerp(road_a, road_b, station/100)
        dx = (rail_b[0]-rail_a[0])*EAST
        dy = (rail_b[1]-rail_a[1])*NORTH
        t = ((r[0]-rail_a[0])*EAST*dx+(r[1]-rail_a[1])*NORTH*dy)/(dx*dx+dy*dy)
        s = lerp(rail_a, rail_b, t)
        road_id, rail_id = f'road-{station}', f'metro-{station}'
        controls[road_id] = r[:2]
        controls[rail_id] = s[:2]
        sections[str(station)] = dict(road=road_id, upper=rail_id,
                horizontal_offset_m=round(math.hypot((r[0]-s[0])*EAST,(r[1]-s[1])*NORTH),2),
                vector_interpolated_m=dict(road=round(r[2],2), upper=round(s[2],2)))
    controls['roof-drop'] = map_point(roof_x, roof_s)
    for i in ('5', '3'):
        x, _, south = poses[i]['pose']['eye']
        controls['street-s'+i] = map_point(x, south)
    stations = {f'wp-{i}':dict(xz=[x,z],distance_m=d) for i,(x,z,d) in enumerate(WAYPOINTS)}
    controls.update({key:map_point(*pt['xz']) for key,pt in stations.items()})
    offsets = [(x,y) for y in (-.75,0,.75) for x in (-.75,0,.75)]
    samples = [(key, (round(lon+x/EAST,9),round(lat+y/NORTH,9)))
               for key,(lon,lat) in controls.items() for x,y in offsets]
    groups=defaultdict(list)
    for start in range(0, len(samples), 27):
        part = samples[start:start+27]
        url = ALTI + urlencode(dict(resource=PRODUCT, lon='|'.join(str(q[0]) for _,q in part),
                lat='|'.join(str(q[1]) for _,q in part), measures='true', zonly='false'))
        rows = get('samples-'+hashlib.sha256(url.encode()).hexdigest()[:12], url)['elevations']
        for (key,point), row in zip(part,rows,strict=True):
            assert max(abs(row['lon']-point[0]),abs(row['lat']-point[1]))<1e-6
            values={}
            for kind in ('MNS','MNT'):
                hits=[m for m in row['measures'] if f' - {kind} - France Métropolitaine' in m['title']]
                if len(hits)!=1 or hits[0]['z'] < -1000:
                    raise ValueError(f'{key}: missing {kind}')
                values[kind]=hits[0]['z']
            groups[key].append(values)
    patches={}
    for key,rows in groups.items():
        out={'lon_lat':controls[key], 'n':len(rows)}
        for kind in ('MNS','MNT'):
            z=[row[kind] for row in rows]
            out[kind]=dict(center_m=z[4],median_m=median(z),min_m=min(z),max_m=max(z))
        patches[key]=out
    for key,p in patches.items():
        lon,lat=p['lon_lat']
        p['local_xz_m']=[round((lon-ORIGIN[0])*EAST,5),round((ORIGIN[1]-lat)*NORTH,5)]
        if key in stations:
            p['route_distance_m']=stations[key]['distance_m']
    for section in sections.values():
        section['signed_upper_minus_road_surfaces_m']=round(
                patches[section['upper']]['MNS']['median_m']-patches[section['road']]['MNS']['median_m'],2)
    receipt=dict(horizontal_input='WGS84; recipe uses the same local XY conversion as export-block.mjs',
            vertical_system=metadata['systeme_altimetrique'],product=PRODUCT, acquisition=metadata,
            licence='etalab-2.0', author='IGN', patch_offsets_east_north_m=offsets,
            references={k:dict(**attributes(f),coords=f['geometry']['coordinates'])
                        for k,f in [('road',road),('rail',rail),('roof',roof)]},
            sections=sections, patches=patches, sources=sources,
            method='Median of nine nearest-cell MNS or MNT values on a grid at 0.75 m spacing. MNS records the visible upper surface. A railway axis may intersect ties or ballast. A transverse road sample is on the exposed side lane. The road vertically underneath the viaduct and structural clearances cannot be read from this airborne product alone. MNT under a building or bridge can be interpolated and must not be interpreted as a walking surface. Raster cell spacing is 0.5 m and is not an accuracy bound.')
    if (directory.parent/'route.glb').exists():
        check_model(directory, patches, receipt)
    (directory.parent/'heights.json').write_text(json.dumps(receipt,indent=2,ensure_ascii=False),encoding='utf8')
    return receipt


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path,help='cache directory under bench/out/grenelle-route')
    parser.add_argument('--fetch',action='store_true',help='retrieve missing IGN responses')
    args = parser.parse_args()
    result = survey(args.directory,args.fetch)
    print(json.dumps({k:(v['MNS'],v['MNT']) for k,v in result['patches'].items()}))
