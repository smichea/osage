# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Stage the five licensed Panoramax photographs and freeze their identities and roles."""

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import sys
from urllib.request import urlopen

COLLECTION = "9d9f36f9-f6fd-4411-8806-a3c8900f102e"
ITEMS = [
    ("040436c2-25e4-4294-a769-87a73fa8bb8f", "training",
     "f0e78d9933441ef9af73091bcda73529915a94d91474d3c37486226e883fb593"),
    ("036454d5-cc24-4880-bbe3-759e2b58f83b", "training",
     "a2ca4a5c06411e5dd24711fe0db81c7737b024ebc94be8ffe0cf641f2830d80f"),
    ("ce15566c-b5b2-4445-8d43-672e21e2edb0", "previous-evaluation",
     "38efabd3b04167aecbcb1f5500b00bbb55acda7811201957f932dce34e220110"),
    ("796c06eb-eba6-45a0-b441-4594301f87f1", "training",
     "03fb7f4f175946a2da550ad1a7bb4f78e2b5c13a88d787c00cb8e86f5195e61b"),
    ("66a0db2e-ced1-41bc-b4bb-d6b3634c38ab", "held-out",
     "326907bdf49148317f5d1b0f2f9e43ae2c8eab6f27b1decaa3734f225e50027a"),
]


def stage(target, existing, url, download):
    if target.is_file():
        return
    if existing is not None and existing.is_file():
        shutil.copyfile(existing, target)
    elif download:
        pending = target.with_suffix(target.suffix + ".part")
        with urlopen(url, timeout=90) as response, pending.open("wb") as dest:
            shutil.copyfileobj(response, dest)
        pending.replace(target)
    else:
        raise FileNotFoundError(target)


def initial_views(cameras, previous_cameras, rows):
    """Extend the previous two-station registration from STAC GPS and azimuth alone."""
    import cv2
    import numpy as np
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from camera import flat_earth, perspective_photo
    from camera_calibrate import build_view

    previous = json.loads((previous_cameras.parent / "camera.json").read_text(encoding="utf8"))
    poses = json.loads((previous_cameras / "poses.json").read_text(encoding="utf8"))
    fit = previous["registration"]
    angle = np.deg2rad(fit["frame_rotation_deg"])
    c, s = np.cos(angle), np.sin(angle)
    rotation = np.array([[c, -s], [s, c]])
    rig_heading = np.mean(fit["yaw_offsets_deg"]) + fit["frame_rotation_deg"]
    raw = [flat_earth(*row["lon_lat"], fit["camera_height_m"]) for row in rows]
    translation = np.asarray(poses[0]["eye"])[[0, 2]] - rotation @ raw[0][[0, 2]]
    for row, eye in zip(rows[3:], raw[3:]):
        eye[[0, 2]] = rotation @ eye[[0, 2]] + translation
        poses.append(dict(eye=eye.tolist(), heading_deg=(row["heading_deg"] + rig_heading) % 360,
                          pitch_deg=0., roll_deg=0.))
    views = [build_view(pose) for pose in poses]
    for filename, contents in [("initial-poses.json", poses), ("initial-views.json", views)]:
        (cameras / filename).write_text(json.dumps(contents, indent=2), encoding="utf8")
    for index in (3, 4):
        image = cv2.imread(str(cameras / f"station{index+1}.jpg"))
        preview = perspective_photo(image, poses[index], views[index])
        if not cv2.imwrite(str(cameras / f"station{index+1}-initial-view.jpg"), preview,
                           [cv2.IMWRITE_JPEG_QUALITY, 91]):
            raise OSError("Could not write reference view")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    parser.add_argument("previous_cameras", type=Path)
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--initial-views", action="store_true", help="Propagate the existing registration")
    args = parser.parse_args()
    cameras = args.out / "cameras"
    cameras.mkdir(parents=True, exist_ok=True)
    rows = []
    for station, (item, role, expected_hash) in enumerate(ITEMS, 1):
        url = f"https://api.panoramax.xyz/api/collections/{COLLECTION}/items/{item}"
        record = cameras / f"station{station}.json"
        photo = record.with_suffix(".jpg")
        stage(record, args.previous_cameras / record.name, url, args.download)
        feature = json.loads(record.read_text(encoding="utf8"))
        props = feature["properties"]
        if (feature["id"], feature["collection"], props["license"]) != (item, COLLECTION, "etalab-2.0"):
            raise ValueError(f"Unexpected source or licence for station {station}")
        asset = feature["assets"]["hd"]["href"]
        stage(photo, args.previous_cameras / photo.name, asset, args.download)
        digest = hashlib.sha256(photo.read_bytes()).hexdigest()
        if digest != expected_hash:
            raise ValueError(f"Unexpected photograph digest for station {station}")
        rows.append(dict(
            station=station, role=role, item=item, stac=url, asset=asset,
            author=props["geovisio:producer"], licence=props["license"], datetime=props["datetime"],
            lon_lat=feature["geometry"]["coordinates"][:2], heading_deg=props["view:azimuth"],
            gps_accuracy_m=props.get("quality:horizontal_accuracy"),
            sha256=digest,
        ))
    (args.out / "inputs.json").write_text(json.dumps(rows, indent=2), encoding="utf8")
    if args.initial_views:
        initial_views(cameras, args.previous_cameras, rows)


if __name__ == "__main__":
    main()
