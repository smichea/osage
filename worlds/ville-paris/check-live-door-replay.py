#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare live browser footsteps to independent native room queries at the recorded ear poses."""

import argparse
import hashlib
import json
import math
import runpy
import struct
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from paging_checks import require
from pilot_scene import read_manifest
from visit_bundle import verified_size

HERE = Path(__file__).resolve().parent
ROOM = runpy.run_path(str(HERE / "check-room-audio.py"))
DRY = runpy.run_path(
    str(HERE.parents[1] / "tools/paris-soundscape/web/check-footstep-pcm.py")
)
FRAMES = 16_384  # 341 ms covers the heel and sole of a single strike
RATE = 48_000


def samples(path):
    """Read stereo float32 RIFF data from the independent worklet tap."""
    data = path.read_bytes()
    require(
        data[:4] == b"RIFF"
        and data[8:12] == b"WAVE"
        and len(data) == 8 + struct.unpack_from("<I", data, 4)[0],
        "invalid recording header",
    )
    cursor = 12
    chunks = {}
    while cursor < len(data):
        name, length = struct.unpack_from("<4sI", data, cursor)
        start = cursor + 8
        require(
            name not in chunks and start + length <= len(data),
            "invalid recording chunk",
        )
        chunks[name] = memoryview(data)[start : start + length]
        cursor = start + length + length % 2
    require(
        struct.unpack_from("<HHIIHH", chunks[b"fmt "]) == (3, 2, RATE, RATE * 8, 8, 32),
        "expected float32 stereo 48 kHz",
    )
    return chunks[b"data"]


def verified(root, record):
    path = root / record["path"]
    require(
        path.parent == root / "objects"
        and path.stem == record["sha256"]
        and verified_size(path, record["sha256"], record["bytes"]) is not None,
        "incorrect immutable role",
    )
    return path


def compare(native, ear, yaw, source, audio):
    # Native CLI uses a fixed head facing -Z. Undo its equal-power pan, then pan
    # for the observed camera heading. Both stereo channels are compared in full.
    dx, dy, dz = (s - e for s, e in zip(source, ear, strict=True))
    distance = math.hypot(dx, dy, dz)
    across = (dx * math.cos(yaw) - dz * math.sin(yaw)) / distance if distance else 0
    angle = (1 + max(-1, min(1, across))) * math.pi / 4
    gains = (math.cos(angle), math.sin(angle))
    signal = residual = received = 0.0
    peak = 0.0
    for left, right in audio:
        lx, rx = next(native)
        mono = math.copysign(math.hypot(lx, rx), lx + rx)
        ex, ey = left - mono * gains[0], right - mono * gains[1]
        peak = max(peak, abs(ex), abs(ey))
        signal += mono * mono
        received += left * left + right * right
        residual += ex * ex + ey * ey
    require(signal > 0 and received > 0, "empty comparison")
    return math.sqrt(residual / signal), 10 * math.log10(received / signal), peak


def audit(binary, library, manifest, trial):
    root = manifest.parents[1]
    files = read_manifest(manifest)["files"]
    recipe = json.loads(verified(root, files["doorAcoustics"]).read_bytes())
    evidence = json.loads((trial / "live-audio.json").read_bytes())
    require(evidence["manifest_sha256"] == manifest.stem, "wrong live manifest")
    track = evidence["tracks"]["remote"]
    require(track["rate"] == RATE, "wrong live sample rate")
    tape = samples(trial / "live-remote.wav")
    wav_digest = hashlib.sha256(tape.obj).hexdigest()
    require(
        wav_digest == track["wav_sha256"], "live WAV differs from its browser receipt"
    )
    results = []
    with TemporaryDirectory() as stage:
        stage = Path(stage)
        for phase in evidence["phases"]:
            name, revision = phase["name"], int(phase["revision"])
            if name not in ("closed", "open", "reclosed", "same-side"):
                continue
            state = phase["state"]
            require(
                state["id"] == recipe["door_id"]
                and int(state["revision"]) == revision
                and state["open"] is (name == "open"),
                f"{name}: inconsistent regional door observation",
            )
            source = recipe["source_m"]
            ear = phase["ear_m"]
            profile = verified(
                root, files[recipe["profiles"]["open" if state["open"] else "closed"]]
            )
            require(phase["events"], f"{name}: no stationary strikes")
            for event in phase["events"]:
                require(
                    int(event["revision"]) == revision,
                    "strike uses a different door revision",
                )
                require(
                    phase["startFrame"] <= event["frame"] <= phase["endFrame"] - FRAMES,
                    f"{name}: incomplete stationary strike",
                )
                dry, _ = DRY["render_native"](
                    library,
                    FRAMES // 128 + 4,
                    {0: {"id": event["id"], "speed": event["speed"], "material": 1}},
                )
                cue, reference = stage / "cue.wav", stage / "native.wav"
                ROOM["float_wave"](cue, dry)
                args = ROOM["commands"](
                    binary, profile, cue, source, ear, reference, emit=0
                )
                report = json.loads(subprocess.check_output([*args, "--float"]))
                route = report["roomPath"]
                require(
                    route["search_complete"] and route["status"] == "connected",
                    f"{name}: native route unavailable",
                )
                require(
                    len(route["portals"]) == (0 if name == "same-side" else 1),
                    f"{name}: wrong room path",
                )
                crossings = [
                    hit
                    for leg in report["path_sound"]["leg_transmission"]
                    for hit in leg["crossings"]
                ]
                require(
                    len(crossings) == (1 if name in ("closed", "reclosed") else 0),
                    f"{name}: wrong panel crossings",
                )
                left, right = ROOM["float_ears"](reference)
                offset = event["frame"] - track["firstFrame"]
                require(
                    offset >= 0 and (offset + FRAMES) * 8 <= len(tape),
                    "strike outside captured audio",
                )
                live = struct.iter_unpack(
                    "<ff", tape[offset * 8 : (offset + FRAMES) * 8]
                )
                error, gain, peak = compare(
                    zip(left, right, strict=True), ear, phase["yaw_rad"], source, live
                )
                require(
                    error < 0.025 and abs(gain) < 0.15,
                    f"{name} strike {event['id']}: relative stereo error {error:.5f}, level error {gain:.4f} dB",
                )
                results.append(
                    {
                        "phase": name,
                        "id": event["id"],
                        "ear_m": ear,
                        "yaw_rad": phase["yaw_rad"],
                        "arrival_frames": report["arrival_frame"],
                        "portal": route["portals"],
                        "panel_crossings": len(crossings),
                        "relative_stereo_error": error,
                        "level_error_db": gain,
                        "peak_error": peak,
                    }
                )
    require(
        sorted({r["phase"] for r in results})
        == ["closed", "open", "reclosed", "same-side"],
        "missing phases",
    )
    return {
        "manifest_sha256": manifest.stem,
        "phase_frames": FRAMES,
        "results": results,
        "live_wav_sha256": wav_digest,
        "native_renderer_sha256": ROOM["digest"](binary),
        "native_dry_voice_sha256": ROOM["digest"](library),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("binary", "library", "manifest", "trial"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    print(
        json.dumps(
            audit(args.binary, args.library, args.manifest, args.trial),
            indent=2,
            allow_nan=False,
        )
    )
