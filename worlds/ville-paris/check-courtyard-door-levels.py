#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Measure the closed/open level change from the stereo recordings of the mapped doorway."""

import argparse
import hashlib
import json
import math
import runpy
from pathlib import Path

from paging_checks import require
from pilot_scene import read_manifest

AUDIO = runpy.run_path(str(Path(__file__).with_name("check-room-audio.py")))
RATE = AUDIO["RATE"]
BANDS = AUDIO["BANDS"]
START, END = RATE // 2, 3 * RATE // 2


def tone_level(channels, hz):
    """Measure stereo RMS and the proportion of energy at the labelled frequency."""
    period = RATE // hz
    length = END - START
    require(
        period * hz == RATE and length % period == 0, "window needs complete cycles"
    )
    total, fundamental = 0, 0.0
    for channel in channels:
        require(len(channel) >= END, "short recording")
        samples = channel[START:END]
        require(min(samples) > -32768 and max(samples) < 32767, "clipped tone")
        total += sum(v * v for v in samples)
        # Sum repeated periods first; the two projections are phase independent.
        folded = [sum(samples[i::period]) for i in range(period)]
        cosine = sum(v * math.cos(math.tau * i / period) for i, v in enumerate(folded))
        sine = sum(v * math.sin(math.tau * i / period) for i, v in enumerate(folded))
        fundamental += 2 * (cosine * cosine + sine * sine) / length
    require(
        total > 0 and fundamental / total > 0.99, f"missing or incorrect {hz} Hz tone"
    )
    return math.sqrt(total / (2 * length)) / 32768


def audit(manifest, wav):
    record = read_manifest(manifest)["files"]["doorAcoustics"]
    path = Path(record["path"])
    require(
        path == Path("objects") / (record["sha256"] + ".json"), "invalid recipe path"
    )
    data = (manifest.parents[1] / path).read_bytes()
    require(
        len(data) == record["bytes"] and hashlib.sha256(data).hexdigest() == path.stem,
        "recipe differs",
    )
    recipe = json.loads(data)
    material = recipe["material"]
    require(tuple(material["bands_hz"]) == BANDS, "unexpected authored bands")
    results = []
    for hz, energy in zip(BANDS, material["transmission"], strict=True):
        require(0 < energy < 1, "expected finite attenuation for the closed leaf")
        levels, hashes = {}, {}
        for state in ("open", "closed", "reclosed", "disconnected"):
            recording = wav / f"{state}-{hz}.wav"
            channels = AUDIO["ears"](recording)
            hashes[state] = AUDIO["digest"](recording)
            if state == "disconnected":
                require(
                    len(channels[0]) >= END and not any(map(any, channels)),
                    "disconnected control is audible",
                )
            else:
                levels[state] = tone_level(channels, hz)
        require(
            hashes["reclosed"] == hashes["closed"],
            "closing the door again changed the recording",
        )
        target = 10 * math.log10(energy)
        observed = 20 * math.log10(levels["closed"] / levels["open"])
        require(
            abs(observed - target) <= 3,
            f"{hz} Hz: {observed:.2f} dB versus target {target:.2f} dB",
        )
        results.append(
            {
                "hz": hz,
                "target_db": target,
                "observed_db": observed,
                "error_db": observed - target,
                "rms_full_scale": levels,
                "wav_sha256": hashes,
            }
        )
    return {
        "manifest_sha256": manifest.stem,
        "recipe_sha256": path.stem,
        "rate_hz": RATE,
        "frame_window": [START, END],
        "tolerance_db": 3,
        "bands": results,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument(
        "wav", type=Path, help="directory containing the twelve stereo WAVs"
    )
    args = parser.parse_args()
    print(json.dumps(audit(args.manifest, args.wav), indent=2, allow_nan=False))
