# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Produce identical-FOV native frames, separating the camera change from the asset change."""
import argparse
import json
from pathlib import Path
import shutil
import sys

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from camera import perspective_photo
from render import file_hash, native, write_replay


def native_projection(view):
    width,height=view["width"],view["height"]
    f=(height/2)/np.tan(np.deg2rad(view["vfov_deg"])/2)
    forward=np.array(view["target"])-view["eye"]
    forward/=np.linalg.norm(forward)
    level_right=np.cross(forward,[0,1,0])
    level_right/=np.linalg.norm(level_right)
    right=np.cross(forward,view["up"])
    right/=np.linalg.norm(right)
    up=np.cross(right,forward)
    # Map each final (right, down) pixel to level-native sensor axes.
    axes=np.stack([level_right,-np.cross(level_right,forward)])@np.stack([right,-up]).T
    if np.allclose(axes,np.eye(2)):
        return [width,height],view["vfov_deg"],None
    size=(2*np.ceil((np.abs(axes)@[width,height]+4)/2)).astype(int)
    native_fov=np.rad2deg(2*np.arctan((size[1]/2)/f))
    centers=(size-1)/2-axes@((np.array([width,height])-1)/2)
    return size.tolist(),float(native_fov),np.column_stack([axes,centers])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("out", "previous", "binary"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--stages", nargs="+", choices=("before","pose","after"),default=["before","pose","after"])
    args=parser.parse_args()
    out,previous=args.out,args.previous
    cams=out/"cameras"
    priors=json.loads((cams/"initial-poses.json").read_text())
    views=json.loads((cams/"initial-views.json").read_text())
    pose_path=out/"eval-poses.json"
    localized=json.loads(pose_path.read_text()) if pose_path.exists() else {}
    receipt_file=out/"eval-renders.json"
    receipt=json.loads(receipt_file.read_text()) if receipt_file.exists() else {}
    for i in (3,5):
        photo=out/f"s{i}-photo.png"
        if i==3:
            shutil.copyfile(previous/"cameras/station3-view.png",photo)
        else:
            src=cv2.imread(str(cams/f"station{i}.jpg"))
            if not cv2.imwrite(str(photo),perspective_photo(src,priors[i-1],views[i-1])):
                raise OSError(photo)
        row=receipt.setdefault(str(i),{})
        row["photo_sha256"]=file_hash(photo)
        for stage in args.stages:
            scene=(out if stage=="after" else previous)/"facade.glb"
            view=views[i-1] if stage=="before" else localized[str(i)]["localized"]
            replay=out/f"s{i}-{stage}-replay.json"
            image=out/f"s{i}-{stage}.png"
            size,fov,remap=native_projection(view)
            write_replay(replay,size,fov,
                         [view["eye"]]*2,[view["target"]]*2,24)
            if i==3 and stage=="before":
                if view != json.loads((previous/"camera.json").read_text())["heldout"]:
                    raise ValueError("Historical station 3 view changed")
                shutil.copyfile(previous/"heldout-render.png",image)
            else:
                raw=image if remap is None else out/f"s{i}-{stage}-native.png"
                native(args.binary,scene,replay,out/f"s{i}-{stage}.log","--shot",raw)
                if remap is not None:
                    pixels=cv2.imread(str(raw))
                    framed=cv2.warpAffine(pixels,remap,(view["width"],view["height"]),
                                          flags=cv2.WARP_INVERSE_MAP|cv2.INTER_LINEAR)
                    if not cv2.imwrite(str(image),framed):
                        raise OSError(image)
            if cv2.imread(str(image)).shape!=(800,1280,3):
                raise ValueError(image)
            row[stage]=dict(scene_sha256=file_hash(scene),replay_sha256=file_hash(replay),image_sha256=file_hash(image),
                            output_to_native_affine=remap.tolist() if remap is not None else None)
            print(i,stage,flush=True)
    receipt_file.write_text(json.dumps(receipt,indent=2),encoding="utf8")


if __name__=="__main__":
    main()
