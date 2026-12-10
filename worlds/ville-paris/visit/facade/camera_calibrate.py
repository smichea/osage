# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Calibrate from stations 1 and 2 only, freeze poses, and render rectilinear reference views."""

import argparse
import hashlib
import json
from pathlib import Path
import sys
from urllib.request import urlopen

import cv2
import numpy as np
from scipy.optimize import least_squares
sys.path.insert(0, str(Path(__file__).resolve().parent))
from camera import flat_earth, pano_rays, perspective_photo

COLLECTION = '9d9f36f9-f6fd-4411-8806-a3c8900f102e'
STATIONS = ['040436c2-25e4-4294-a769-87a73fa8bb8f', '036454d5-cc24-4880-bbe3-759e2b58f83b',
            'ce15566c-b5b2-4445-8d43-672e21e2edb0']
# u,v pairs marked at a 1200 x 600 equirectangular display, in station 1 then station 2.
SEAM = [[447.75,191.25],[377.75,175.]]
WING = [[412.,199.5],[329.,190.5]]


def unit(x):
    return x / np.maximum(np.linalg.norm(x, axis=-1),1e-10)[...,None]


def match_training(images, poses):
    shape = (1440,2880)
    extractor = cv2.SIFT_create(nfeatures=9000)
    pts, descriptors = [], []
    for im in images:
        small = cv2.resize(cv2.cvtColor(im,cv2.COLOR_BGR2GRAY), shape[::-1], interpolation=cv2.INTER_AREA)
        mask = np.zeros_like(small)
        mask[int(.19*shape[0]):int(.69*shape[0])] = 255
        keypoints, desc = extractor.detectAndCompute(small,mask)
        pts.append(np.float64([key.pt for key in keypoints]))
        descriptors.append(desc)
    candidates = cv2.BFMatcher().knnMatch(*descriptors,k=2)
    pairs = np.array([(m.queryIdx,m.trainIdx) for m,n in candidates if m.distance < .74*n.distance])
    a, b = pts[0][pairs[:,0]], pts[1][pairs[:,1]]
    base = unit(np.array(poses[1]['eye']) - poses[0]['eye'])

    def angular_error(correction):
        bearings = [pano_rays(pixels, dict(pose,heading_deg=pose['heading_deg'] + dh),shape)
                    for pixels, pose, dh in zip((a,b),poses,correction)]
        epipolar_normals = unit(np.cross(base,bearings[0]))
        return np.degrees(np.arcsin(np.clip((epipolar_normals * bearings[1]).sum(axis=1),-1,1)))

    for _ in range(2):
        fit = least_squares(angular_error,[0,0],bounds=(-25,25),loss='soft_l1',f_scale=.25)
        err = angular_error(fit.x)
        keep = abs(err)<.7
        a,b = a[keep], b[keep]
    return fit.x, dict(ratio_matches=len(pairs), inliers=len(a), median_residual_deg=float(np.median(abs(err[keep]))))


def triangulate(poses, pixels):
    u, v = [pano_rays(np.asarray(uv), pose,(600,1200)) for uv,pose in zip(pixels,poses)]
    a,b = [np.asarray(p['eye']) for p in poses[:2]]
    length = np.linalg.lstsq(np.stack([u,-v],axis=1),b-a,rcond=None)[0]
    a,b = a+u*length[0], b+v*length[1]
    return (a+b)/2, float(np.linalg.norm(a-b))


def register(data, poses, image_pair):
    correction, statistics = match_training(image_pair, poses[:2])
    # The third panorama is held out. Extrapolate the mean rig offset only.
    for pose, dh in zip(poses,[*correction,np.mean(correction)]):
        pose['heading_deg'] += dh
    seam, seam_error = triangulate(poses,SEAM)
    wing, wing_error = triangulate(poses,WING)
    rings = {f['id']:(f['geometry']['coordinates'][0][0] if f['geometry']['type']=='MultiPolygon' else f['geometry']['coordinates'][0]) for f in data['features'] if f['properties']['layer']=='batiment'}
    seam_map = flat_earth(*rings['BATIMENT0000000241922974'][10][:2],0)[[0,2]]
    wing_map = flat_earth(*rings['BATIMENT0000000241922970'][0][:2],0)[[0,2]]
    wall = wing_map - seam_map
    chord = (wing-seam)[[0,2]]
    # Register the seam and bearing of the straight wing. Its metal strip is
    # used only for direction, its precise position along the mapped wall is unknown.
    yaw = np.arctan2(wall[0],-wall[1]) - np.arctan2(chord[0],-chord[1])
    c,s = np.cos(yaw), np.sin(yaw)
    rotation = np.array([[c,-s],[s,c]])
    for pose in poses:
        eye = np.asarray(pose['eye'])
        eye[[0,2]] = seam_map + rotation @ (eye[[0,2]] - seam[[0,2]])
        pose['heading_deg'] = (pose['heading_deg'] + np.degrees(yaw)) % 360
        pose['eye'] = eye.tolist()
    return dict(**statistics, yaw_offsets_deg=correction.tolist(), frame_rotation_deg=float(np.degrees(yaw)),
                seam_ray_disagreement_m=seam_error, wing_ray_disagreement_m=wing_error,
                seam_world_xz=seam_map.tolist(),camera_height_m=1.8,
                registration='Mapped seam and assumed tangent of straight glass wing; no surveyed camera control.')


def build_view(pose):
    eye = np.asarray(pose['eye'])
    # Frame all quay-side elevations, including the right seam and curved left wing.
    offsets = np.array([[128.6,y,104.1] for y in (0,25.5)] +
                       [[174.,y,95.3] for y in (0,21.8)])-eye
    bearings = np.unwrap(np.arctan2(offsets[:,0],-offsets[:,2]))
    elevations = np.arctan2(offsets[:,1],np.hypot(offsets[:,0],offsets[:,2]))
    bearing = .5*(np.max(bearings)+np.min(bearings))
    elev = .5*(np.max(elevations)+np.min(elevations))
    direction = np.array([np.sin(bearing)*np.cos(elev),np.sin(elev),-np.cos(bearing)*np.cos(elev)])
    return dict(eye=pose['eye'],target=(eye+direction*30).tolist(),up=[0,1,0],vfov_deg=58.,
                width=1280,height=800)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out',type=Path)
    parser.add_argument('geojson',type=Path)
    parser.add_argument('--download',action='store_true',help='Fetch the three licensed STAC records and HD originals')
    args=parser.parse_args()
    out=args.out.resolve()
    cams=out/'cameras'
    cams.mkdir(parents=True,exist_ok=True)
    poses, sources=[], []
    for i,id_ in enumerate(STATIONS,1):
        record, photo=cams/f'station{i}.json',cams/f'station{i}.jpg'
        url=f'https://api.panoramax.xyz/api/collections/{COLLECTION}/items/{id_}'
        if args.download:
            record.write_bytes(urlopen(url, timeout=40).read())
        f=json.loads(record.read_text(encoding='utf8'))
        if f['properties']['license'] != 'etalab-2.0':
            raise ValueError('Expected Licence Ouverte 2.0')
        if args.download:
            photo.write_bytes(urlopen(f['assets']['hd']['href'], timeout=45).read())
        poses.append(dict(eye=flat_earth(*f['geometry']['coordinates'][:2],1.8).tolist(),
                          heading_deg=f['properties']['view:azimuth'],pitch_deg=0.,roll_deg=0.))
        sources.append(dict(station=i,item=url,author=f['properties']['geovisio:producer'],
                            licence=f['properties']['license'],sha256=hashlib.sha256(photo.read_bytes()).hexdigest(),
                            heading_metadata_deg=poses[-1]['heading_deg'],
                            gps_accuracy_m=f['properties']['quality:horizontal_accuracy']))
    images=[cv2.imread(str(cams/f'station{i}.jpg')) for i in (1,2)]
    stats=register(json.loads(args.geojson.read_text(encoding='utf8')),poses,images)
    views=[build_view(p) for p in poses]
    walk=dict(start=poses[0]['eye'],end=poses[2]['eye'],target=[147.,13.,97.])
    result=dict(stations=views,heldout=views[2],walk=walk,registration=stats,sources=sources)
    (out/'camera.json').write_text(json.dumps(result,indent=2),encoding='utf8')
    (cams/'poses.json').write_text(json.dumps(poses,indent=2),encoding='utf8')
    # Read the third panorama for the first time as an image only after locking camera orientations.
    images.append(cv2.imread(str(cams/'station3.jpg')))
    for i,(pose,view,image) in enumerate(zip(poses,views,images),1):
        if not cv2.imwrite(str(cams/f'station{i}-view.png'),perspective_photo(image,pose,view)):
            raise OSError('Could not write perspective view')
    print(json.dumps(stats))
    print(json.dumps(poses))

if __name__=='__main__':
    main()
