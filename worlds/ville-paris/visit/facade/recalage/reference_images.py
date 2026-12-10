# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Rebuild the two photographic references used by compare.py.

From the repository root, with NumPy, SciPy, OpenCV and Pillow installed:

    python worlds/ville-paris/visit/facade/recalage/inputs.py bench/out/mcjp-recalage bench/out/mcjp-facade/cameras --initial-views
    python worlds/ville-paris/visit/facade/recalage/reference_images.py bench/out/mcjp-recalage

Use --download on each command to fetch missing sources with the operator's consent.
The second command reads the July 17 STAC record and SD panorama from other-pass/
and writes the two JPEGs and the July 17 attribution record. Pass --dest to verify
a replay in a fresh directory. It checks each JPEG against the published preview.
The byte-identical Windows replay used NumPy 2.5.5, OpenCV 5.1.0 and Pillow 13.0.0.
"""

import argparse
import hashlib
import io
import json
from pathlib import Path
import sys

import cv2
import numpy as np
from PIL import Image, ImageDraw

from inputs import ITEMS, stage
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from camera import perspective_photo

JULY17_COLLECTION = "4d71f9a3-c294-4017-bb2a-325f6b597cbe"
JULY17_ITEM = "9144e08a-e0f5-4ec3-b4e0-d793d97c7f48"
JULY17_URL = f"https://api.panoramax.xyz/api/collections/{JULY17_COLLECTION}/items/{JULY17_ITEM}"
JULY17_SOURCE_HASH = "500564ea68a905228c9b5c4bb4d21f04a0dc06e427c7c8fb5f9128b739ecb8ac"
JULY17_PREVIEW_HASH = "ee584b8405d9a4473fbc6f7bc3cd840fdef8ddf99ea612d0830402ee42a4bff0"
STATION4_PREVIEW_HASH = "ff073ec9c9cc4cdc258df3b4fe430fb23e5e90f99939abb5b68178dc64f35f18"


def verify(data, expected, filename):
    digest = hashlib.sha256(data).hexdigest()
    if digest != expected:
        raise ValueError(f"{filename} SHA-256 {digest}, expected {expected}")
    return digest


def station_four(cameras, dest):
    photo = cameras / "station4.jpg"
    verify(photo.read_bytes(), ITEMS[3][2], photo)
    poses = json.loads((cameras / "initial-poses.json").read_text(encoding="utf8"))
    views = json.loads((cameras / "initial-views.json").read_text(encoding="utf8"))
    preview = perspective_photo(cv2.imread(str(photo)), poses[3], views[3])
    image = Image.fromarray(cv2.cvtColor(preview, cv2.COLOR_BGR2RGB))
    image.thumbnail((640, 400))
    sheet = Image.new("RGB", (640, 426), "#f3f1e7")
    sheet.paste(image, (0, 0))
    ImageDraw.Draw(sheet).text((10, 403), "4 | Panoramax | benoît c mdp | Licence Ouverte 2.0", fill="black")
    encoded = io.BytesIO()
    sheet.save(encoded, format="JPEG", quality=87)
    data = encoded.getvalue()
    name = dest / "station4-reference.jpg"
    verify(data, STATION4_PREVIEW_HASH, name)
    name.write_bytes(data)


def july_seventeen(cache, dest, download):
    cache.mkdir(exist_ok=True)
    record = cache / "july17.json"
    stage(record, None, JULY17_URL, download)
    feature = json.loads(record.read_text(encoding="utf8"))
    props = feature["properties"]
    identity = feature["collection"], feature["id"], props["license"]
    if identity != (JULY17_COLLECTION, JULY17_ITEM, "CC-BY-SA-4.0"):
        raise ValueError(f"Unexpected July 17 record: {identity}")
    photo = cache / "july17.jpg"
    asset = feature["assets"]["sd"]["href"]
    stage(photo, None, asset, download)
    verify(photo.read_bytes(), JULY17_SOURCE_HASH, photo)

    lon, lat = feature["geometry"]["coordinates"][:2]
    yaw = np.arctan2((2.28944 - lon) * 73000, (48.85474 - lat) * 111200)
    pitch = np.radians(16)
    eye = [0., 0., 0.]
    target = [np.sin(yaw)*np.cos(pitch), np.sin(pitch), -np.cos(yaw)*np.cos(pitch)]
    pose = dict(eye=eye, heading_deg=props["view:azimuth"], pitch_deg=0., roll_deg=0.)
    view = dict(eye=eye, target=target, up=[0, 1, 0], height=440, width=820, vfov_deg=72)
    preview = perspective_photo(cv2.imread(str(photo)), pose, view)
    ok, encoded = cv2.imencode(".jpg", preview)
    if not ok:
        raise OSError("Could not encode July 17 preview")
    name = dest / "independent-july17.jpg"
    data = encoded.tobytes()
    digest = verify(data, JULY17_PREVIEW_HASH, name)
    name.write_bytes(data)
    author = next(p["name"] for p in feature["providers"] if "producer" in p["roles"])
    receipt = dict(
        role="qualitative-cross-date-reference", station=props["datetime"],
        author=author, licence=props["license"], licence_url="https://creativecommons.org/licenses/by-sa/4.0/",
        item=JULY17_URL, asset=asset, source_sha256=JULY17_SOURCE_HASH, lon_lat=[lon, lat],
        azimuth_deg=pose["heading_deg"],
        transform="Perspective extraction from the SD panorama to 820x440, 72 degree vertical field of view, pitch 16 degrees. Horizontal bearing from camera GPS to 2.28944 E, 48.85474 N.",
        file=name.name, preview_sha256=digest,
        observation="Sign and vertical glass/stone junction visible. White car and pedestrians hide parts of the facade foot. Reflections and illumination differ from the July 29 pass.",
        included_in_training=False, included_in_scoring=False,
    )
    (dest / "independent-july17.json").write_bytes((json.dumps(receipt, indent=2) + "\n").encode("utf8"))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("out", type=Path)
    parser.add_argument("--dest", type=Path, help="Output directory, defaults to the input directory")
    parser.add_argument("--download", action="store_true", help="Fetch missing July 17 inputs")
    args = parser.parse_args()
    dest = args.dest or args.out
    dest.mkdir(parents=True, exist_ok=True)
    station_four(args.out / "cameras", dest)
    july_seventeen(args.out / "other-pass", dest, args.download)


if __name__ == "__main__":
    main()
