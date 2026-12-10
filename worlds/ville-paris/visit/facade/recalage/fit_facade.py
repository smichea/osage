# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Reconstruct the quay frontage from stations 1, 2 and 4 of the bicycle pass."""
import argparse
import hashlib
import json
from pathlib import Path
import sys

import cv2
import numpy as np
from scipy.optimize import brentq, least_squares

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from build_facade import (FRAME, TOP, TIES, DENSITY, Glb, add_front, bake, curve,
                          gather_matches, in_glass, mask_replaced_faces, triangulate)
from camera import pano_rays, pano_uv
from fit_cameras import TRAIN, matches

# Fourth panorama observations in the same 1200 x 600 frame as the original traces.
ROOF4 = [(132,243),(133,234),(136,226),(140,218),(146,210),(153,203),(164.6,194.2),
         (165.3,188.5),(174,186.5),(182,184.8),(191,181.3),(200,177.6)]
# Left side of the curtain is tangent to the line of sight. Use only the broad glass
# above pedestrians on this station for texture. Keep the entrance unobserved.
SAFE4 = np.array([(137,248),(146,229),(162,215),(170,208),(193,193),(199,192),
                  (206,297),(173,304),(140,306)],dtype=np.float32)
LANDMARKS = {
    'stone_joint_roof': [[447.75,191.25],[377.75,175],[200,177.6]],
    'right_mullion_arch': [[411.75,199.5],[329,190.5],[166.1,206.4]],
    'sign_upper_left': [[348.75,233.75],[266.75,241],[139,259.3]],
    'sign_upper_right': [[388,224.5],[304,224.25],[152.75,243.75]],
    'sign_lower_right': [[396.5,265],[313.75,270.75],[157.5,284.25]],
    'sign_lower_left': [[356.5,273.25],[274.5,283.75],[141.75,294]],
}


def intersect(poses,observations):
    rays = np.array([pano_rays(np.asarray(pixel),p,FRAME) for p,pixel in zip(poses,observations)])
    eyes = np.array([p['eye'] for p in poses])
    normal = np.eye(3)[None,:,:]-rays[:,:,None]*rays[:,None,:]
    pt = np.linalg.solve(normal.sum(0),np.einsum('ijk,ik->j',normal,eyes))
    distances = np.linalg.norm(np.cross(pt-eyes,rays),axis=1)
    return pt,distances


def fourth_pairs(images):
    uv,descs = [],[]
    for i,im in enumerate(images):
        coords = ((265,465,175,306),(215,397,155,321),(126,218,174,321))[i]
        x0,x1,y0,y1 = coords
        scale = im.shape[1]/1200
        xa,xb,ya,yb = [int(round(c*scale)) for c in coords]
        gray = cv2.cvtColor(im[ya:yb,xa:xb],cv2.COLOR_BGR2GRAY)
        kp,des = cv2.SIFT_create(nfeatures=5000,contrastThreshold=.01).detectAndCompute(gray,None)
        pts = (np.array([p.pt for p in kp])+[xa+.5,ya+.5])/scale-.5
        if i<2:
            valid = in_glass(*pts.T,i,-.65)
        else:
            valid = np.array([cv2.pointPolygonTest(SAFE4,tuple(map(float,p)),False)>=0 for p in pts])
        uv.append(pts[valid])
        descs.append(des[valid])
    output = []
    for i in (0,1):
        ij = matches(descs[i],descs[2])
        output.append(np.column_stack((uv[i][ij[:,0]],uv[2][ij[:,1]])))
    return output


def fit_profile(poses,images):
    seeds,_ = triangulate(TIES,poses[:2])
    landmarks = {}
    for name,uv in LANDMARKS.items():
        pt,dist = intersect(poses,uv)
        landmarks[name] = dict(xyz=pt.tolist(),ray_gap_rms_m=float(np.sqrt(np.mean(dist**2))),
                               observations_1200x600=uv)
    anchors = np.vstack((seeds,[v['xyz'] for v in landmarks.values()]))
    eye = np.asarray(poses[0]['eye'])
    axis = np.arctan2(seeds[1,0]-eye[0],eye[2]-seeds[1,2])
    def chart(pts):
        v = pts[:,[0,2]]-eye[[0,2]]
        a = (np.arctan2(v[:,0],-v[:,1])-axis+np.pi)%(2*np.pi)-np.pi
        return a,np.linalg.norm(v,axis=1)
    xa,da = chart(anchors)
    knots = np.unique(np.r_[np.linspace(xa[0],xa[3],25),xa[:4]])
    prior = np.interp(knots,xa[:4],da[:4])
    x,d,w = [],[],[]
    stats = {}
    for (i,j),uv in zip([(0,1),(0,2),(1,2)],[gather_matches(images[:2]),*fourth_pairs(images)]):
        pts,gap = triangulate(uv,[poses[i],poses[j]])
        xx,dd = chart(pts)
        rad = np.interp(xx,knots,prior)
        use = ((gap<.35)&(xx>=knots[0])&(xx<=knots[-1])&(abs(dd-rad)<2.3)&(pts[:,1]>2))
        w.extend(np.full(sum(use),1.))
        x.extend(xx[use]); d.extend(dd[use])
        stats[f'{TRAIN[i]}-{TRAIN[j]}'] = dict(matches=len(uv),used=int(sum(use)),
            median_ray_gap_m=float(np.median(gap[use])) if use.any() else None)
    if len(d)<30 or stats['1-4']['used']+stats['2-4']['used']<5:
        raise ValueError(f'Insufficient independent facade rays: {stats}')
    order = np.argsort(xa)
    def residual(r):
        gradients = np.diff(r)/np.diff(knots)
        return np.r_[np.asarray(w)*(np.interp(x,knots,r)-d),3*(np.interp(xa[order],knots,r)-da[order]),
                     .075*np.diff(gradients),.12*(r-prior)]
    sol = least_squares(residual,prior,loss='soft_l1',f_scale=.12).x
    angle = knots+axis
    xz = eye[[0,2]]+np.column_stack((np.sin(angle),-np.cos(angle)))*sol[:,None]
    # Each station independently constrains the height of a vertical strip. The fourth sees
    # some of the left wing edge-on. Exclude its tangent and the step in its apparent rim.
    heights = []
    for xx,zz in xz:
        permitted = []
        for i,p in enumerate(poses):
            trace = (TOP[0],TOP[1],ROOF4)[i]
            def edge(y):
                u,v = pano_uv(np.array([xx,y,zz]),p,FRAME)
                return v-curve(u,trace)
            roof = brentq(edge,1,60)
            u,_ = pano_uv(np.array([xx,roof,zz]),p,FRAME)
            if i==0 or (trace[0][0]+1<=u<=trace[-1][0]+.5 and (i!=2 or (u>143 and abs(u-165)>2))):
                permitted.append(roof)
        heights.append(float(np.median(permitted)))
    return xz,np.array(heights),dict(pairs=stats,landmarks=landmarks,
               radial_median_m=float(np.median(abs(np.interp(x,knots,sol)-d))))


def fill_fourth(atlas,lengths,height,xz,tops,image,pose):
    h,w = atlas.shape[:2]
    s = (np.arange(w)+.5)*lengths[-1]/w
    y = (1-(np.arange(h)+.5)/h)*height
    points = np.empty((h,w,3))
    points[:,:,0] = np.interp(s,lengths,xz[:,0]); points[:,:,2] = np.interp(s,lengths,xz[:,1])
    points[:,:,1] = y[:,None]
    u,v = pano_uv(points,pose,image.shape)
    # Keep the two frontal exposures and use #4 in previously unsampled texels.
    mask = np.zeros(image.shape[:2],np.uint8)
    scale = image.shape[1]/1200
    cv2.fillPoly(mask,[np.int32(np.round((SAFE4+.5)*scale-.5))],255)
    x,yuv = u.astype('float32'),v.astype('float32')
    valid = cv2.remap(mask,x,yuv,cv2.INTER_NEAREST)>0
    uy,ux = np.gradient(u); vy,vx = np.gradient(v)
    tr = ux**2+uy**2+vx**2+vy**2
    low = np.sqrt(np.maximum(0,(tr-np.sqrt(np.maximum(0,tr**2-4*(ux*vy-uy*vx)**2)))/2))
    # Base generator's neutral RGB denotes missing texture; an exact neutral source pixel
    # can share that colour. Restrict fallback to contiguous patches of at least 9 pixels.
    blank = np.uint8(np.all(atlas==[58,56,52],axis=2))
    blank = cv2.morphologyEx(blank,cv2.MORPH_OPEN,np.ones((3,3),np.uint8)).astype(bool)
    wall = y[:,None]<=np.interp(s,lengths,tops)
    keep = blank & valid & wall & (low*DENSITY>=8)
    sampled = cv2.remap(image,x,yuv,cv2.INTER_LINEAR)
    atlas[keep] = sampled[keep]
    return int(keep.sum()),int(wall.sum())


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('out',type=Path)
    ap.add_argument('--block',type=Path)
    args = ap.parse_args()
    out = args.out
    block = args.block or out.parent/'bir-hakeim-visit/native-block/grenelle.glb'
    loaded = json.loads((out/'training-poses.json').read_text())
    poses = [loaded[str(i)] for i in TRAIN]
    images = [cv2.imread(str(out/f'cameras/station{i}.jpg')) for i in TRAIN]
    xz,tops,stats = fit_profile(poses,images)
    atlas,lengths,height,atlas_stats = bake(xz,tops,images[:2],poses[:2])
    added,wall = fill_fourth(atlas,lengths,height,xz,tops,images[2],poses[2])
    atlas_stats['train4_fallback_texels'] = added
    atlas_stats['all_station_coverage'] = atlas_stats['wall_area_sampled_fraction']+added/wall
    glb = Glb(block)
    masked = mask_replaced_faces(glb,xz,tops,poses)
    faces = add_front(glb,xz,tops,lengths,atlas,height,poses[0]['eye'])
    rows = json.loads((out/'inputs.json').read_text())
    glb.doc['nodes'][-1]['extras']['sourcePhotos'] = [rows[i-1]['item'] for i in TRAIN]
    target = out/'facade.glb'
    glb.write(target)
    cv2.imwrite(str(out/'atlas.jpg'),atlas)
    report = dict(training_stations=TRAIN,source_sha256=[rows[i-1]['sha256'] for i in TRAIN],
        base_sha256=hashlib.sha256(block.read_bytes()).hexdigest(),output_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
        byte_length=target.stat().st_size,triangles=faces,length_m=float(lengths[-1]),max_height_m=height,
        profile_x_y_z=np.column_stack((xz[:,0],tops,xz[:,1])).tolist(),masked_faces=masked,**atlas_stats,**stats)
    (out/'fit-report.json').write_text(json.dumps(report,indent=2))
    print(json.dumps({k:v for k,v in report.items() if k not in ('profile_x_y_z','source_sha256')}))


if __name__ == '__main__':
    main()
