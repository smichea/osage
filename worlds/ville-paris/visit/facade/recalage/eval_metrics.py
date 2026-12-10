# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Measure landmarks at fixed screen coordinates in native frames and the original withheld photos."""
import argparse
import json
from pathlib import Path
import sys

import cv2
import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from evaluate import GLASS, photometry, sign, first_skyline_edges
from render import file_hash

# Probe columns, rows and masks measured on the two reference photos.
TARGETS = {
    3: dict(mask=GLASS,sky_x=[500,550,595],seam_y=[300,550],sill_x=[540,590]),
    5: dict(mask=[[546,414],[551,368],[567,317],[587,282],[611,260],[623,240],[696,197],
                  [708,366],[631,375],[631,634],[548,643]],
            sky_x=[564,583,605],seam_y=[300,550],sill_x=[582,607])
}


# Reference values are read on the original frames at the glass-facing edge of
# the stone surround and the visible metal sill above the entrance. The actual
# pavement contact is obscured and is not measured. Native hint bands were
# identified on each render; they delimit an observable border without moving
# the image. The lower texture edge is only a proxy for the metal sill.
REFERENCE = {3:dict(junction=[826,872],sill=[631,627]),
             5:dict(junction=[710,733],sill=[645,643])}
NATIVE_HINTS = {
    3:{"before":([894,922],[637,629]),"pose":([829,877],[641,625]),
       "after":([825,871],[637,630])},
    5:{"before":([787,801],[605,600]),"pose":([725,750],[660,650]),
       "after":([725,751],[652,646])}
}


def local_edge(line,hint):
    # Subselect the strongest adjacent-band colour step within the annotated
    # interval. The search never scans unrelated trees, windows or pedestrians.
    candidates=np.arange(hint-4,hint+5)
    score=[np.linalg.norm(line[i-4:i].mean(0)-line[i:i+4].mean(0)) for i in candidates]
    return int(candidates[np.argmax(score)])


def skyline(image, station):
    if station==3:
        return first_skyline_edges(image)
    gray=cv2.cvtColor(image,cv2.COLOR_BGR2GRAY).astype(float)
    result=[]
    for x in TARGETS[station]['sky_x']:
        profile=gray[:,x-2:x+3].mean(axis=1)
        contrast=abs(profile[6:]-profile[:-6])
        result.append(next((y+3 for y in range(110,400)
                     if contrast[y]>16 and contrast[y]>=max(contrast[y-4:y+5])),None))
    return result


def features(image,station,stage):
    if stage=="photo":
        seams=REFERENCE[station]["junction"]
        sill=REFERENCE[station]["sill"]
    else:
        seam_hints,sill_hints=NATIVE_HINTS[station][stage]
        seams=[local_edge(np.median(image[y-2:y+3],axis=0),hint)
               for y,hint in zip(TARGETS[station]["seam_y"],seam_hints,strict=True)]
        sill=[local_edge(np.median(image[:,x-2:x+3],axis=1),hint)
              for x,hint in zip(TARGETS[station]["sill_x"],sill_hints,strict=True)]
    return dict(skyline_y=skyline(image,station),junction_x=seams,sill_y=sill,sign=sign(image))


def mae(a,b):
    if None in a or None in b:
        return None
    return round(float(np.abs(np.array(a)-b).mean()),2)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out",type=Path)
    parser.add_argument("--stages",nargs="+",choices=("before","pose","after"),default=["before","pose","after"])
    args=parser.parse_args()
    report={}
    for i,t in TARGETS.items():
        im_path=args.out/f"s{i}-photo.png"
        ref=cv2.imread(str(im_path))
        mask=np.zeros(ref.shape[:2],np.uint8)
        cv2.fillPoly(mask,[np.array(t['mask'],np.int32)],1)
        p=features(ref,i,"photo")
        row=dict(photo=p,photo_sha256=file_hash(im_path),photo_roi=t['mask'],skyline_x=t['sky_x'],
                 junction_y=t['seam_y'],sill_x=t['sill_x'],candidates={})
        for stage in args.stages:
            path=args.out/f"s{i}-{stage}.png"
            img=cv2.imread(str(path))
            m=features(img,i,stage)
            sd=None
            if p["sign"] and m["sign"]:
                sd=np.array(m['sign']['centroid_px'])-p['sign']['centroid_px']
            row['candidates'][stage]=dict(**m,**photometry(img,ref,mask!=0),sha256=file_hash(path),
                sign_distance_px=round(float(np.linalg.norm(sd)),2) if sd is not None else None,
                sign_delta_xy_px=sd.round(2).tolist() if sd is not None else None,
                skyline_mae_px=mae(m['skyline_y'],p['skyline_y']),
                junction_mae_px=mae(m['junction_x'],p['junction_x']),
                sill_mae_px=mae(m['sill_y'],p['sill_y']))
        report[str(i)]=row
        print(i,{k:{n:v for n,v in d.items() if n.endswith('_px') or n.endswith('_x') or n.endswith('_y')}
                 for k,d in row['candidates'].items()}, 'photo=',p,flush=True)
    (args.out/'eval.json').write_text(json.dumps(dict(size=[1280,800],stations=report,
        landmark_method="Sign = crimson envelope; roof = first contrast edge at preselected columns; stone junction and sill = visually labelled scanlines. Lower native texture edge is a proxy for the sill. Ground contact obscured. Several pixels of picking uncertainty."),indent=2),encoding="utf8")


if __name__=="__main__":
    main()
