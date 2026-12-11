# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Localize withheld cameras from the off-building background, preserving the frozen photo crop."""
import argparse
from itertools import combinations
import json
from pathlib import Path
import sys

import cv2
import numpy as np
from scipy.optimize import least_squares

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from camera import pano_rays, pose_basis

TRAIN = (1, 2, 4)
HELD = (3, 5)
SHAPE = (1500, 3000)


def features(cameras, number, pose, view):
    cache = cameras / f"background-sift-v2-s{number}.npz"
    if cache.exists():
        with np.load(cache) as data:
            return data["xy"], data["desc"]
    image = cv2.imread(str(cameras / f"station{number}.jpg"), cv2.IMREAD_GRAYSCALE)
    image = cv2.resize(image, SHAPE[::-1], interpolation=cv2.INTER_AREA)
    rows, cols = SHAPE
    # Mask the entire eastern/southeastern angular sector containing the MCJP,
    # adjacent elevations, road occluders and a margin, before detecting descriptors.
    azimuth = (pose["heading_deg"] + (np.arange(cols) / cols - .5) * 360) % 360
    elev = (.5 - np.arange(rows) / rows) * 180
    forward=np.array(view["target"])-view["eye"]
    center=np.rad2deg(np.arctan2(forward[0],-forward[2]))
    delta=(azimuth-center+180)%360-180
    keep = (np.abs(delta)>55)[None,:] & ((elev < 48) & (elev > -24))[:, None]
    detector = cv2.SIFT_create(nfeatures=0, contrastThreshold=.016)
    keys, desc = detector.detectAndCompute(image, keep.astype("uint8") * 255)
    keep_key = np.array([k.size < 95 for k in keys])
    xy = np.float32([k.pt for k in keys])[keep_key]
    desc = desc[keep_key]
    np.savez_compressed(cache, xy=xy, desc=desc)
    return xy, desc


def matches(a, b):
    matcher = cv2.FlannBasedMatcher(dict(algorithm=1, trees=5), dict(checks=96))
    def ratio(left, right):
        return {m.queryIdx: m.trainIdx for m,n in matcher.knnMatch(left, right, k=2)
                if m.distance < .83*n.distance}
    forward, reverse = ratio(a,b), ratio(b,a)
    return {i:j for i,j in forward.items() if reverse.get(j) == i}


def triangulate(a, b, pa, pb):
    origin = np.array(pa["eye"])
    offset = np.array(pb["eye"]) - origin
    v = pano_rays(a, pa, SHAPE)
    w = pano_rays(b, pb, SHAPE)
    dot = (v*w).sum(1)
    dv, dw = v@offset, w@offset
    dist = (dv-dot*dw) / np.maximum(1-dot**2, 1e-10)
    dist_b = dist*dot-dw
    x1, x2 = origin+dist[:,None]*v, origin+offset+dist_b[:,None]*w
    sep = np.linalg.norm(x1-x2, axis=1)
    quality = sep / np.maximum(np.minimum(dist,dist_b), 1)
    keep = ((dist>3)&(dist_b>3)&(dist<450)&(dot<np.cos(np.deg2rad(1.5)))&
            (quality<np.deg2rad(1.0)))
    return (x1+x2)/2, keep, quality


def solve(points, xy, initial):
    rays = pano_rays(xy, initial, SHAPE)
    eye0 = np.array(initial["eye"])
    def residual(param):
        vec = points-eye0-param[:3]
        vec /= np.linalg.norm(vec, axis=1)[:,None]
        angles=np.rad2deg(param[3:])
        orientation=dict(initial,heading_deg=initial["heading_deg"]+angles[0],
                         pitch_deg=initial["pitch_deg"]+angles[1],roll_deg=initial["roll_deg"]+angles[2])
        pred = rays @ (pose_basis(orientation)@pose_basis(initial).T).T
        return vec-pred
    def fit(initial_param, idx, loss="linear"):
        return least_squares(lambda p: residual(p)[idx].ravel(),initial_param,
                             loss=loss, f_scale=.011, max_nfev=55).x
    rng = np.random.default_rng(31)
    all_idx = np.arange(len(points))
    if len(points) < 10:
        raise ValueError(f"Only {len(points)} matched background landmarks")
    # Reserve a fifth of the tracks for an independent pose-residual report.
    unused = rng.permutation(all_idx)[:max(2,len(points)//5)]
    used = np.setdiff1d(all_idx, unused)
    sample = [fit(np.zeros(6),used,"soft_l1")]
    sample.extend(fit(np.zeros(6),rng.choice(used,5,replace=False))
                  for _ in range(80))
    def angular(p):
        return np.rad2deg(2*np.arcsin(np.clip(np.linalg.norm(residual(p),axis=1)/2,0,1)))
    def cost(p):
        return np.minimum(angular(p)[used],1.3).sum()
    best = min(sample,key=cost)
    for tolerance in [2.,1.25,1.0]:
        inliers = used[angular(best)[used]<tolerance]
        if len(inliers)<7:
            raise ValueError(f"Only {len(inliers)} camera inliers")
        best = fit(best,inliers,"soft_l1")
    errors = angular(best)
    angles=np.rad2deg(best[3:])
    pose = dict(initial,eye=(eye0+best[:3]).tolist(),heading_deg=initial["heading_deg"]+angles[0],
                pitch_deg=initial["pitch_deg"]+angles[1],roll_deg=initial["roll_deg"]+angles[2])
    def summary(idx):
        return dict(count=len(idx),median_deg=round(float(np.median(errors[idx])),3),
                    within_1deg=int(np.sum(errors[idx]<1.0)))
    return pose, dict(translation_m=best[:3].round(3).tolist(),yaw_deg=round(float(np.rad2deg(best[3])),3),
                      tracks=len(xy),fit_inliers=summary(inliers),reserved_tracks=summary(unused))


def main():
    arg=argparse.ArgumentParser(description=__doc__)
    arg.add_argument("out",type=Path)
    arg.add_argument("training",type=Path, help="JSON object keyed by training station")
    args=arg.parse_args()
    cv2.setRNGSeed(19)
    cams=args.out/"cameras"
    prior=json.loads((cams/"initial-poses.json").read_text())
    views=json.loads((cams/"initial-views.json").read_text())
    training=json.loads(args.training.read_text())
    training={i:training[str(i)] if isinstance(training,dict) else training[i-1] for i in TRAIN}
    xy, desc = {}, {}
    for i in (*TRAIN,*HELD):
        xy[i],desc[i]=features(cams,i,prior[i-1],views[i-1])
    pairs = {}
    def pair(i,j):
        if (i,j) not in pairs:
            pairs[i,j]=matches(desc[i],desc[j])
        return pairs[i,j]
    report={}
    for h in HELD:
        tracks={}
        for a,b in combinations(TRAIN,2):
            ab,ah,bh=pair(a,b),pair(a,h),pair(b,h)
            ids = [(ia,ib,ah[ia] if ia in ah else bh[ib]) for ia,ib in ab.items()
                   if (ia in ah or ib in bh) and not (ia in ah and ib in bh and ah[ia]!=bh[ib])]
            print(h,a,b,len(ids),flush=True)
            if not ids:
                continue
            ia,ib,ih=np.array(ids).T
            pt,ok,quality=triangulate(xy[a][ia],xy[b][ib],training[a],training[b])
            for key,p,q in zip(ih[ok],pt[ok],quality[ok],strict=True):
                if key not in tracks or q < tracks[key][0]:
                    tracks[key]=(q,p)
        keys=list(tracks)
        pose,stats=solve(np.array([tracks[k][1] for k in keys]),xy[h][keys],prior[h-1])
        v=views[h-1]
        # Transfer the frozen photo crop, including roll, into the localized world frame.
        turn=pose_basis(pose)@pose_basis(prior[h-1]).T
        eye=np.array(pose['eye'])
        view=dict(v,eye=pose['eye'],target=(eye+turn@(np.array(v['target'])-v['eye'])).tolist(),
                  up=(turn@v['up']).tolist())
        report[str(h)]=dict(pose=pose,metrics=stats,before=v,localized=view)
        print(h,stats,flush=True)
    (args.out/"eval-poses.json").write_text(json.dumps(report,indent=2),encoding="utf8")


if __name__=="__main__":
    main()
