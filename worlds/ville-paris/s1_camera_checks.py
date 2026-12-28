# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Shared input and pixel checks for the frozen mapped S1 cameras."""

import hashlib
import json
import math
import subprocess

from paging_checks import require

MANIFEST = "c255457cb0728d08563b6dcaf666d93bc765f092bfa600e4e7534dede62ec51c"
BASE_REPLAY = "40b5ec6fa502c6a077d6a2a7fda42790135ceff0ee4dafb26bad96771e5d137f"
PAGE_INDEX = "98bcdae5775391c625176b969883716861b9f89df9376930915ab9fbd62e25af"


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def save(path, value):
    path.write_text(json.dumps(value, indent=2, allow_nan=False) + "\n")


def run(args, log):
    with log.open("wb") as f:
        subprocess.run(args, check=True, stdout=f, stderr=subprocess.STDOUT, timeout=180)


def image(path, size):
    raw = subprocess.check_output(
        [
            "ffmpeg",
            "-loglevel",
            "error",
            "-i",
            path,
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-threads",
            "1",
            "-",
        ]
    )
    require(len(raw) == math.prod(size) * 3, f"wrong size for {path}")
    return raw


def changed(left, right):
    # One changed channel over 12/255 counts as one pixel.
    diffs = (abs(a - b) for a, b in zip(left, right, strict=True))
    return sum(max(rgb) > 12 for rgb in zip(diffs, diffs, diffs, strict=True))


def verify_sources(args):
    index = args.pages / "index.json"
    require(
        digest(args.manifest) == MANIFEST
        and digest(args.replay) == BASE_REPLAY
        and digest(index) == PAGE_INDEX,
        "expected the frozen local S1 inputs",
    )
    manifest = read(args.manifest)
    obj = manifest["files"]["visual"]
    scene = args.manifest.parent.parent / obj["path"]
    scene_sha = digest(scene)
    require(
        scene_sha == obj["sha256"] == read(index)["source_sha256"],
        "scene and cooked pages differ",
    )
    return scene, scene_sha
