#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare two published courtyard visits and their fixed-camera and walking recordings."""

import argparse
import hashlib
import json
from pathlib import Path

from PIL import Image, ImageChops

from pilot_scene import read_manifest


def digest(data):
    return hashlib.sha256(data).hexdigest()


def compare(plain, dressed, first, second):
    p, d = read_manifest(plain), read_manifest(dressed)
    views, motions = [], []
    for directory, manifest, doc in [(first, plain, p), (second, dressed, d)]:
        view = json.loads((directory / "views.json").read_bytes())
        motion = json.loads((directory / "motion.json").read_bytes())
        assert view["manifest"] == motion["manifestHash"] == manifest.stem
        assert motion["scene"] == doc["files"]["visual"]["sha256"]
        views.append(view["views"])
        motions.append(motion)
    assert motions[0]["colliders"] == motions[1]["colliders"]
    for key in ["positive", "withoutFloor", "closedEntrance"]:
        assert motions[0][key] == motions[1][key], f"{key} differed during walking"
    assert (
        views[0].keys()
        == views[1].keys()
        == {"street", "passage", "court", "courtyardWall"}
    )
    pictures = {}
    for name, camera in views[0].items():
        frames = []
        for directory, shots in [(first, views[0]), (second, views[1])]:
            path = directory / (name + ".png")
            assert digest(path.read_bytes()) == shots[name]["sha256"]
            assert all(shots[name][k] == camera[k] for k in ("eye", "target"))
            with Image.open(path) as image:
                frames.append(image.convert("RGB"))
        assert frames[0].size == frames[1].size
        difference = ImageChops.difference(*frames)
        channels = difference.split()
        histogram = ImageChops.lighter(
            ImageChops.lighter(channels[0], channels[1]), channels[2]
        ).histogram()
        changed_pixels = sum(histogram[8:])
        total = frames[0].width * frames[0].height
        assert changed_pixels > 0.01 * total, f"no substantial visible change at {name}"
        pictures[name] = {
            "size": frames[0].size,
            "changed_pixels_rgb8": changed_pixels,
            "total": total,
        }
    return {
        "plain": plain.stem,
        "dressed": dressed.stem,
        "shared_colliders": motions[0]["colliders"],
        "positive_steps": motions[0]["positive"]["step"],
        "pictures": pictures,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ["plain_manifest", "dressed_manifest", "plain_views", "dressed_views"]:
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    print(
        json.dumps(
            compare(
                args.plain_manifest,
                args.dressed_manifest,
                args.plain_views,
                args.dressed_views,
            ),
            indent=2,
        )
    )
