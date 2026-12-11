# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

"""Capture the held-out camera and a pedestrian-height track in native Ville-Paris."""

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

import cv2


def save_json(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def file_hash(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def write_replay(path, viewport, vfov, eyes, aims, rate):
    # Keep the physics actor outside the photographed district and camera frusta.
    # Only the camera keys change along this visualization route.
    keys = [dict(tick=i, eye=eye, aim=aim) for i, (eye, aim) in enumerate(zip(eyes, aims, strict=True))]
    save_json(path, {
        "version": 1, "tick_hz": rate, "gravity_m_s2": 9.81, "terminal_m_s": 55,
        "viewport": viewport, "vertical_fov_deg": vfov, "routes": [{
            "id": "quai", "ticks": len(keys) - 1, "start_m": [0, -100, 0],
            "velocity_m_s": [0, 0, 0], "expected_support": "BATIMENT0000000241922974", "camera": keys,
        }],
    })


def walk_keys(walk, frames):
    start, end, aim = walk["start"], walk["end"], walk["target"]
    eyes, aims = [], []
    for frame in range(frames):
        u = frame / (frames - 1)
        eye = [a + u * (b - a) for a, b in zip(start, end, strict=True)]
        eyes.append(eye)
        aims.append(aim)
    return eyes, aims


def native(binary, scene, replay, log_file, *output):
    args = [binary, "--scene", scene, "--replay", replay, "--actor", "capsule",
            "--physics", "rapier", "--mute", "--full-detail", *output]
    with log_file.open("w", encoding="utf-8") as log:
        subprocess.run(args, check=True, stdout=log, stderr=subprocess.STDOUT)


def encode(frames, path, viewport, rate):
    # The frame filenames contain fixed-tick indices, independent of machine frame time.
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        candidate = Path(tmp) / path.name
        writer = cv2.VideoWriter(str(candidate), cv2.CAP_FFMPEG, cv2.VideoWriter_fourcc(*"VP90"),
                                 rate, tuple(viewport))
        if not writer.isOpened():
            raise RuntimeError("The OpenCV FFmpeg backend needs a VP9 encoder")
        try:
            for i, frame in enumerate(frames):
                if frame.name != f"frame-{i:06}.png":
                    raise ValueError(f"Missing native frame {i}")
                pixels = cv2.imread(str(frame))
                if pixels is None or list(pixels.shape[1::-1]) != viewport:
                    raise ValueError(f"Unexpected dimensions in {frame}")
                writer.write(pixels)
        finally:
            writer.release()
        video = cv2.VideoCapture(str(candidate))
        try:
            count = round(video.get(cv2.CAP_PROP_FRAME_COUNT))
            actual_rate = video.get(cv2.CAP_PROP_FPS)
            if not video.isOpened() or count != len(frames) or not math.isclose(actual_rate, rate, abs_tol=.01):
                raise ValueError(f"Encoded clip has {count} frames at {actual_rate} frames/s")
        finally:
            video.release()
        os.replace(candidate, path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", required=True, type=Path)
    parser.add_argument("--camera", required=True, type=Path)
    parser.add_argument("--scene", required=True, type=Path)
    parser.add_argument("--baseline", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--fps", type=int, default=24)
    parser.add_argument("--seconds", type=int, default=15)
    parser.add_argument("--defer-benchmark", action="store_true", help="Collect the frame benchmark separately")
    args = parser.parse_args()
    if not 1 <= args.fps <= 240 or not 2 <= args.fps * args.seconds <= 100001:
        parser.error("The walk must fit the replay clock and contain at least two frames")
    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    cameras = json.loads(args.camera.read_text(encoding="utf-8"))
    heldout, walk = cameras["heldout"], cameras["walk"]
    if heldout.get("up", [0, 1, 0]) != [0, 1, 0]:
        raise ValueError("Use an upright rectilinear reference for the native replay camera")
    replay = out / "heldout-replay.json"
    held_size = [heldout["width"], heldout["height"]]
    write_replay(replay, held_size, heldout["vfov_deg"], [heldout["eye"]] * 2, [heldout["target"]] * 2, 24)
    for label, scene in [("heldout-baseline", args.baseline), ("heldout-render", args.scene)]:
        native(args.binary, scene, replay, out / (label + ".log"), "--shot", out / (label + ".png"))
    viewport = [walk.get("width", 1280), walk.get("height", 720)]
    if any(n % 2 for n in viewport):
        raise ValueError("VP9 walk dimensions must be even")
    replay = out / "walk-replay.json"
    count = args.fps * args.seconds
    eyes, aims = walk_keys(walk, count)
    write_replay(replay, viewport, walk.get("vfov_deg", 55), eyes, aims, args.fps)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        native(args.binary, args.scene, replay, out / "walk.log", "--film", Path(tmp))
        frames = sorted(Path(tmp).glob("frame-*.png"))
        if len(frames) != count:
            raise RuntimeError(f"Native renderer returned {len(frames)} frames out of {count}")
        encode(frames, out / "walk.webm", viewport, args.fps)
        for key, i in (("walk-start", 0), ("walk-middle", count // 2), ("walk-end", count-1)):
            shutil.copyfile(frames[i], out / (key + ".png"))
    if not args.defer_benchmark:
        native(args.binary, args.scene, replay, out / "walk-bench.log", "--render-bench", out / "walk-bench.json")
        native(args.binary, args.baseline, replay, out / "baseline-bench.log", "--render-bench", out / "baseline-bench.json")
    save_json(out / "render-receipt.json", {
        "native_client": file_hash(args.binary), "scene": file_hash(args.scene),
        "baseline": file_hash(args.baseline), "camera": file_hash(args.camera),
        "walk_replay": file_hash(replay), "heldout_replay": file_hash(out / "heldout-replay.json"),
        "walk_webm": file_hash(out / "walk.webm"), "codec": "VP9", "frames": count,
        "fps": args.fps, "viewport": viewport, "distance_m": math.dist(eyes[0], eyes[-1]),
        "clip_duration_s": count/args.fps,
        "frame_timing": "Separate warmed and fenced native render-bench traversal with one sample every six ticks.",
    })


if __name__ == "__main__":
    main()
