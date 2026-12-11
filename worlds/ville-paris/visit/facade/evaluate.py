# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare exact 1280×800 camera frames without image registration or exposure adjustment."""

import argparse
import json
import hashlib
from pathlib import Path

import cv2
import numpy as np


# Defined on the photograph before measuring candidate pixels. The central glass
# elevations exclude the sky, stone neighbour, pedestrians, cars and ground.
GLASS = [[417,418],[433,343],[462,286],[519,230],[578,185],[635,149],
         [640,128],[701,111],[773,79],[842,570],[700,606],[418,633]]
RED_SEARCH = (380, 285, 760, 621)


def sign(image):
    x0,y0,x1,y1 = RED_SEARCH
    h,s,v=cv2.split(cv2.cvtColor(image[y0:y1,x0:x1],cv2.COLOR_BGR2HSV))
    # Crimson sign under blue glass, allowing for different brightness in PBR.
    mask=np.uint8((h>=162)&(s>=38)&(v>=8))
    _, labels, stats, _=cv2.connectedComponentsWithStats(mask)
    components=np.flatnonzero(stats[1:,cv2.CC_STAT_AREA]>=24)+1
    if not len(components):
        return None
    y,x=np.where(np.isin(labels,components))
    if len(x)<1200:
        return None
    # Glazing bars split the coloured panel into islands. Use their convex
    # envelope to describe the sign. The search window contains a single sign.
    contour=cv2.convexHull(np.column_stack((x,y)).astype(np.int32))
    filled=np.zeros(mask.shape,np.uint8)
    cv2.drawContours(filled,[contour],-1,255,-1)
    y,x=np.where(filled!=0)
    corners=cv2.approxPolyDP(contour,.026*cv2.arcLength(contour,True),True).reshape(-1,2)+[x0,y0]
    return dict(centroid_px=[float(x.mean()+x0),float(y.mean()+y0)],area_px=int(x.size),
                outline=corners.tolist())


def photometry(image, reference, mask):
    rgb=image[mask].astype(float)
    ref=reference[mask].astype(float)
    mse=np.square(rgb-ref).mean()
    return dict(rgb_psnr_db=round(float(10*np.log10(255**2/mse)),3) if mse>0 else None,
                srgb_mean_abs_error=round(float(np.abs(rgb-ref).mean()),3),
                mean_gray_8bit=round(float(cv2.cvtColor(image,cv2.COLOR_BGR2GRAY)[mask].mean()),3))


def first_skyline_edges(image):
    # The selected columns cross the curved top of the glass wing in the photo.
    # Find the first strong vertical contrast transition from sky to roof.
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY).astype(float)
    rows = []
    for x in (500,550,595):
        profile = gray[:,x-2:x+3].mean(axis=1)
        contrast = np.abs(profile[:-6] - profile[6:])
        row = next((i + 3 for i in range(35,423)
                    if contrast[i] > 20 and contrast[i] >= max(contrast[i-4:i+5])), None)
        rows.append(row)
    return rows


def main():
    args=argparse.ArgumentParser(description=__doc__)
    args.add_argument('out',type=Path)
    args.add_argument('candidates',type=Path,nargs='+')
    cmd=args.parse_args()
    root=cmd.out
    ref=cv2.imread(str(root/'cameras/station3-view.png'))
    if ref is None or ref.shape != (800,1280,3):
        raise ValueError('Expected held-out photograph at 1280 x 800')
    polygon=np.array(GLASS,np.int32)
    mask=np.zeros(ref.shape[:2],np.uint8)
    cv2.fillPoly(mask,[polygon],1)
    mask=mask!=0
    cv2.imwrite(str(root/'cameras/station3-detail.png'),ref[285:621,395:775])
    cv2.imwrite(str(root/'glass-mask.png'),mask.astype(np.uint8)*255)
    sign_ref=sign(ref)
    result=dict(size=[1280,800],photo_roi=GLASS,
                photo_sha256=hashlib.sha256((root/'cameras/station3-view.png').read_bytes()).hexdigest(),
                pixels=int(np.count_nonzero(mask)),
                photo_sign=sign_ref,skyline_x=[500,550,595],photo_skyline_y=first_skyline_edges(ref),photo_gray=float(cv2.cvtColor(ref,cv2.COLOR_BGR2GRAY)[mask].mean()),
                candidates={})
    for path in cmd.candidates:
        image=cv2.imread(str(path))
        if image is None or image.shape!=ref.shape:
            raise ValueError(f'Expected {path} at reference dimensions')
        measured=photometry(image,ref,mask)
        measured['sha256']=hashlib.sha256(path.read_bytes()).hexdigest()
        measured['first_contrast_y']=first_skyline_edges(image)
        cv2.imwrite(str(root/(path.stem+'-detail.png')),image[285:621,395:775])
        feature=sign(image)
        if feature and sign_ref:
            diff=np.array(feature['centroid_px'])-sign_ref['centroid_px']
            measured['sign_delta_xy_px']=np.round(diff,2).tolist()
            measured['sign_distance_px']=round(float(np.linalg.norm(diff)),2)
        measured['sign']=feature
        result['candidates'][path.stem]=measured
    (root/'evaluation.json').write_text(json.dumps(result,indent=2),encoding='utf8')
    print(json.dumps(result['candidates']))

if __name__=='__main__':
    main()
