# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Extend a pinned Grenelle visit with a 1K road finish for the browser."""

import argparse
import hashlib
from pathlib import Path
from platform import machine
import subprocess
import sys

from city_polyhaven import verified_inputs
from visit_bundle import (copy_visit_manifest, encoded, immutable, read_record,
                          valid_digest, verified_size, write_record)


def cook(source, output, *, passy=False):
    manifest = copy_visit_manifest(source, output)
    manifest["files"].update(cook_finishes(output, passy=passy))
    return output / immutable(output, "manifests", ".json", encoded(manifest))["path"]


def cook_finishes(output, *, passy=False, albedo_q=3, cache=False):
    if type(albedo_q) is not int or not 2 <= albedo_q <= 31:
        raise ValueError("expected an albedo quantizer from 2 to 31")
    finishes = {"road": "asphalt_02"}
    if passy:
        finishes["walk"] = "concrete_floor_02"
    channels = (("Albedo", "diff"), ("Normal", "nor_gl"), ("Arm", "arm"))
    paths = {prefix + channel: f"assets/polyhaven/{material}/{material}_{suffix}_2k.jpg"
             for prefix, material in finishes.items() for channel, suffix in channels}
    inputs = verified_inputs(Path(__file__).resolve().parents[2], paths.values())
    encoder = None
    if cache:
        version = subprocess.check_output(["ffmpeg", "-version"])
        encoder = [sys.platform, machine(), hashlib.sha256(version).hexdigest()]
    files = {}
    for role, path in paths.items():
        digest_in, data = inputs[path]
        # Keep independent colour channels for normals and packed material data.
        quantizer = albedo_q if role == "roadAlbedo" else 3
        command = [
            "ffmpeg", "-v", "error", "-i", "pipe:0", "-frames:v", "1",
            "-vf", "scale=1024:1024:flags=area", "-pix_fmt", "yuvj444p",
            "-threads", "1", "-q:v", str(quantizer), "-f", "mjpeg", "pipe:1",
        ]
        if encoder:
            key = hashlib.sha256(encoded([encoder, command, role, digest_in])).hexdigest()
            store = output.resolve()
            index = store.parent / f".{store.name}-finish-cache" / (key+".json")
            digest = read_record(index, key).get("output")
            if valid_digest(digest):
                rel = f"objects/{digest}.bin"
                size = verified_size(output / rel, digest)
                if size is not None:
                    files[role] = dict(path=rel, sha256=digest, bytes=size)
                    continue
        tile = subprocess.run(command, input=data, stdout=subprocess.PIPE, check=True).stdout
        if not tile.startswith(b"\xff\xd8") or not tile.endswith(b"\xff\xd9"):
            raise ValueError(f"missing JPEG for {role}")
        entry = immutable(output, "objects", ".bin", tile)
        files[role] = entry
        if encoder:
            write_record(index, dict(key=key, output=entry["sha256"]))
    return files


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--passy", action="store_true", help="add the Passy sidewalk maps and enable avenue finishes")
    args = parser.parse_args()
    print(cook(args.source, args.output, passy=args.passy))
