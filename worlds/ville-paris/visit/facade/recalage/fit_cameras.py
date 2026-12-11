# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Solve upright direction, training-pair bearings and the third training camera's 6D pose."""
import argparse
import json
from pathlib import Path
import sys

import cv2
import numpy as np
from scipy.optimize import least_squares

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from build_facade import FRAME, TIES, triangulate
from camera import pano_rays
from camera_calibrate import unit

TRAIN = (1, 2, 4)
# Exclude the entire glass frontage from pose correspondences, in panorama coordinates.
FRONT_X = {1:(263,461), 2:(219,399), 4:(128,218)}
DEG = 180 / np.pi


def features(im, station):
    gray = cv2.resize(cv2.cvtColor(im,cv2.COLOR_BGR2GRAY),(3000,1500),interpolation=cv2.INTER_AREA)
    mask = np.zeros_like(gray)
    mask[435:1010] = 255
    a,b = FRONT_X[station]
    mask[:,int(a*2.5):int(b*2.5)] = 0
    keypoints, desc = cv2.SIFT_create(nfeatures=9000).detectAndCompute(gray,mask)
    xy = (np.array([k.pt for k in keypoints])+.5)/2.5-.5
    return xy,desc


def matches(d1,d2,ratio=.76):
    matcher = cv2.BFMatcher()
    rev = {m.queryIdx:m.trainIdx for m in matcher.match(d2,d1)}
    return np.array([(m.queryIdx,m.trainIdx) for m,n in matcher.knnMatch(d1,d2,k=2)
                     if m.distance<ratio*n.distance and rev.get(m.trainIdx)==m.queryIdx],dtype=int)


def vertical(im):
    gray = cv2.resize(cv2.cvtColor(im,cv2.COLOR_BGR2GRAY),(2400,1200),interpolation=cv2.INTER_AREA)
    seg = cv2.createLineSegmentDetector().detect(gray)[0].reshape(-1,4)
    diff = seg[:,2:]-seg[:,:2]
    seg = seg[(abs(diff[:,1])>27)&(abs(diff[:,0])<.43*abs(diff[:,1]))&
              (seg[:,1]>240)&(seg[:,1]<800)&(seg[:,3]>240)&(seg[:,3]<800)]
    zero = dict(heading_deg=0.,pitch_deg=0.,roll_deg=0.)
    normals = unit(np.cross(pano_rays(seg[:,:2],zero,gray.shape),pano_rays(seg[:,2:],zero,gray.shape)))
    def residual(angles):
        pose = dict(zero,pitch_deg=angles[0],roll_deg=angles[1])
        up = pano_rays(np.array([[599.5,299.5],[899.5,299.5],[599.5,-.5]]),pose,FRAME)[:,1]
        # At zero yaw the three local rays above are -Z, +X, +Y in world space.
        return DEG*(normals@np.array([up[1],up[2],-up[0]]))
    best = np.zeros(2)
    keep = np.ones(len(seg),bool)
    for limit in [3.,1.2,.8]:
        best = least_squares(lambda v:residual(v)[keep],best,loss='cauchy',f_scale=.6,
                             bounds=(-15,15)).x
        keep = abs(residual(best))<limit
    return best,dict(segments=len(seg),inliers=int(sum(keep)),median_deg=float(np.median(abs(residual(best)[keep]))))


def fit(out):
    cams = out/'cameras'
    loaded = json.loads((cams/'initial-poses.json').read_text())
    initial = [loaded[i-1] for i in TRAIN]
    levels,poses,coords,descs,level_stats = [],[],[],[],{}
    for i,p in zip(TRAIN,initial):
        image = cv2.imread(str(cams/f'station{i}.jpg'))
        xy,desc = features(image,i)
        coords.append(xy)
        descs.append(desc)
        tilt,stats = vertical(image)
        levels.append(tilt)
        level_stats[str(i)] = dict(**stats,pitch_roll_deg=tilt.tolist())
        poses.append(dict(p,pitch_deg=tilt[0],roll_deg=tilt[1]))
    ij = matches(*descs[:2])
    uv = np.column_stack([coords[0][ij[:,0]],coords[1][ij[:,1]]])
    base = unit(np.array(poses[1]['eye'])-poses[0]['eye'])
    def unpack(v):
        return [dict(p,heading_deg=p['heading_deg']+v[i*3],pitch_deg=p['pitch_deg']+v[i*3+1],
                     roll_deg=p['roll_deg']+v[i*3+2]) for i,p in enumerate(poses[:2])]
    def epi(v):
        p,q = unpack(v)
        a,b = pano_rays(uv[:,:2],p,FRAME),pano_rays(uv[:,2:],q,FRAME)
        return DEG*(unit(np.cross(base,a))*b).sum(1)
    keep = np.ones(len(ij),bool)
    v = np.zeros(6)
    for limit in (1.2,.6,.35):
        # The upright observations fix the rotation gauge about the camera baseline.
        v = least_squares(lambda t:np.r_[epi(t)[keep],5*t[[1,2,4,5]]],v,loss='soft_l1',f_scale=.18,
                          bounds=(-20,20)).x
        keep = abs(epi(v)) < limit
    old_seam,_ = triangulate(TIES,initial[:2])
    epi_median = float(np.median(abs(epi(v)[keep])))
    poses[:2] = unpack(v)
    xyz,gap = triangulate(uv,poses[:2])
    eye1,eye2 = (np.asarray(p['eye']) for p in poses[:2])
    a = pano_rays(uv[:,:2],poses[0],FRAME)
    b = pano_rays(uv[:,2:],poses[1],FRAME)
    disparity = np.arccos(np.clip((a*b).sum(1),-1,1))*DEG
    keep &= (gap<.55)&(disparity>1.5)&(((xyz-eye1)*a).sum(1)>0)&(((xyz-eye2)*b).sum(1)>0)
    by_feature = [{f:idx for idx,f in enumerate(ij[:,i]) if keep[idx]} for i in (0,1)]
    tracks = {}
    for i in (0,1):
        for f,g in matches(descs[i],descs[2]):
            if f in by_feature[i]:
                tracks.setdefault(g,set()).add(by_feature[i][f])
    pairs = [(g,list(ids)[0]) for g,ids in tracks.items() if len(ids)==1]
    if len(pairs)<15:
        raise ValueError(f'Only {len(pairs)} three-station tracks')
    g,ids = np.array(pairs).T
    target,px = xyz[ids],coords[2][g]
    seed = poses[2]
    def fourth(w):
        return dict(seed,eye=(np.array(seed['eye'])+w[:3]).tolist(),
                    heading_deg=seed['heading_deg']+w[3],pitch_deg=seed['pitch_deg']+w[4],roll_deg=seed['roll_deg']+w[5])
    def error(w):
        p = fourth(w)
        return DEG*(unit(target-p['eye'])-pano_rays(px,p,FRAME))
    ok = np.ones(len(g),bool)
    w = np.zeros(6)
    for limit in (4,1.5,.7):
        w = least_squares(lambda t:np.r_[error(t)[ok].ravel(),2*t[4:]],w,loss='soft_l1',f_scale=.28,
                          bounds=(-20,20)).x
        ok = np.linalg.norm(error(w),axis=1)<limit
    if sum(ok)<12:
        raise ValueError(f'Only {sum(ok)} resection inliers')
    poses[2] = fourth(w)
    # Reapply the historical map constraint using the stone seam and the tangent of the straight wing.
    new_seam,_ = triangulate(TIES,poses[:2])
    def angle(points):
        direction = points[-2,[0,2]]-points[-1,[0,2]]
        return np.arctan2(direction[0],-direction[1])
    yaw = angle(old_seam)-angle(new_seam)
    rot = np.array([[np.cos(yaw),-np.sin(yaw)],[np.sin(yaw),np.cos(yaw)]])
    for p in poses:
        eye = np.asarray(p['eye'])
        eye[[0,2]] = old_seam[-1,[0,2]]+rot@(eye[[0,2]]-new_seam[-1,[0,2]])
        p.update(eye=eye.tolist(),heading_deg=(p['heading_deg']+DEG*yaw)%360)
    xyz[:,[0,2]] = old_seam[-1,[0,2]] + (xyz[:,[0,2]]-new_seam[-1,[0,2]])@rot.T
    fourth_observations = {int(idx):pixel.tolist() for idx,pixel in zip(ids[ok],px[ok])}
    landmarks = [dict(xyz=xyz[n].tolist(), station1=uv[n,:2].tolist(),
                      station2=uv[n,2:].tolist(), station4=fourth_observations.get(int(n)))
                 for n in np.flatnonzero(keep)]
    (out/'training-landmarks.json').write_text(json.dumps(dict(frame_1200x600=landmarks)))
    report = dict(training_stations=TRAIN,level=level_stats,exclusion_x_1200=FRONT_X,
                  fit_pair_matches=len(ij),fit_pair_geometric_inliers=int(sum(keep)),pair_epipolar_median_deg=epi_median,
                  station4_tracks=len(g),station4_inliers=int(sum(ok)),
                  station4_median_deg=float(np.median(np.linalg.norm(error(w)[ok],axis=1))),map_yaw_deg=DEG*yaw)
    (out/'training-poses.json').write_text(json.dumps(dict(zip(TRAIN,poses)),indent=2))
    (out/'training-pose-fit.json').write_text(json.dumps(report,indent=2))
    print(json.dumps(report))


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('out',type=Path)
    fit(ap.parse_args().out)
