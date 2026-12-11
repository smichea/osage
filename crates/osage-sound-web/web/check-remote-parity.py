#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
"""Replay the production Web Audio worklet's 128-frame stress sequence against the native shared library."""

import argparse
from array import array
import ctypes as C
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory


def audit(native, wasm):
    sound = C.CDLL(str(native.resolve()))
    sound.remote_path.argtypes = [C.c_double] * 6
    sound.remote_strike.argtypes = [C.c_uint32, C.c_float]
    sound.remote_render.restype = C.POINTER(C.c_float * 256)
    sound.remote_reset.restype = None
    sound.remote_reset()
    with TemporaryDirectory() as tmp:
        output = Path(tmp) / "pcm"
        subprocess.run(
            [
                "node",
                Path(__file__).with_name("check-remote-footsteps.mjs"),
                wasm,
                output,
            ],
            check=True,
        )
        receipt = json.loads(output.with_suffix(".json").read_bytes())
        web = array("f")
        web.frombytes(output.read_bytes())
        if sys.byteorder != "little":
            web.byteswap()
    native_pcm = array("f")
    for b in range(receipt["blocks"]):
        for event in (row for row in receipt["ops"] if row["block"] == b):
            if "reset" in event:
                sound.remote_reset()
            elif "path" in event:
                if sound.remote_path(*event["path"]) != 1:
                    raise ValueError(f"native path refused at block {b}")
            else:
                if sound.remote_strike(*event["strike"]) != 1:
                    raise ValueError(f"native strike refused at block {b}")
        native_pcm.frombytes(bytes(sound.remote_render().contents))
    if len(web) != len(native_pcm) or not all(
        abs(a - b) < 1 / 32768 for a, b in zip(native_pcm, web)
    ):
        raise ValueError("native/Wasm stereo PCM diverged")
    receipt.update(
        samples_compared=len(web),
        peak_error=max(abs(a - b) for a, b in zip(native_pcm, web)),
        wasm_sha256=hashlib.sha256(wasm.read_bytes()).hexdigest(),
        native_sha256=hashlib.sha256(native.read_bytes()).hexdigest(),
    )
    return receipt


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("native", "wasm", "output"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    report = audit(args.native, args.wasm)
    args.output.write_text(json.dumps(report, indent=2) + "\n")
    print(
        f"{report['samples_compared']} stereo sample values compared; maximum float error {report['peak_error']:.9g}"
    )
