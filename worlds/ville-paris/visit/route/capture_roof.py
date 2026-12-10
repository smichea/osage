# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Render comparable oblique roof views using a specified scene revision."""
import argparse
import json
from pathlib import Path
import sys

import cv2

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "facade"))
from render import file_hash, native, save_json, write_replay


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("scene_dir", type=Path)
    args.add_argument("out", type=Path)
    args.add_argument("binary", type=Path)
    args.add_argument("stage", choices=["original", "before", "after"])
    options = args.parse_args()
    out = options.out
    out.mkdir(parents=True, exist_ok=True)
    replay = out / "roof-view.json"
    # Look from the quay across the photographic frontage and onto the roof.
    eye, target = [112, 65, 101], [164, 20.5, 110]
    write_replay(replay, [1000, 600], 43, [eye] * 2, [target] * 2, 24)
    base = options.scene_dir
    scene = base / "route.glb"
    raw = out / f"roof-{options.stage}.png"
    native(options.binary, scene, replay, raw.with_suffix(".log"), "--shot", raw)
    image = cv2.imread(str(raw))
    if image is None or image.shape[:2] != (600, 1000):
        raise ValueError(raw)
    jpeg = raw.with_suffix(".jpg")
    if not cv2.imwrite(str(jpeg), image, [cv2.IMWRITE_JPEG_QUALITY, 94]):
        raise OSError(jpeg)
    if file_hash(scene) != json.loads((base / "route-path.json").read_text())["scene_sha256"]:
        raise ValueError("The rendered model differs from its route")
    save_json(out / f"roof-view-{options.stage}.json", dict(
        view_sha256=file_hash(replay), scene_sha256=file_hash(scene), image_sha256=file_hash(jpeg)))


if __name__ == "__main__":
    main()
