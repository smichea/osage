# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

"""Add a bounded index-only level to the local S6 geometry comparison."""

import hashlib
import json
from pathlib import Path
import struct
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT / "tools/object-convert"))
from lod_error import deviation


def prepare(directory):
    meta = json.loads((directory / "metadata.json").read_bytes())
    if meta["visual"] != "087e8ab4d14c278a5e7e06105fb2e267a8601ba03bc68c4d3b1c47c40979780b":
        raise ValueError("This level requires the graded S6 tree")

    def read(name):
        data = (directory / (name + ".bin")).read_bytes()
        if hashlib.sha256(data).hexdigest() != meta["files"][name]["sha256"]:
            raise ValueError("Changed input " + name)
        return data

    raw = read("positions")
    vertices = list(struct.iter_unpack("<3f", raw))
    colours = list(struct.iter_unpack("<3f", read("colors")))
    high = struct.unpack("<60429I", read("indices"))
    if len(vertices) != 18415 or len(colours) != len(vertices) or max(high) >= len(vertices):
        raise ValueError("Unexpected vertex table")
    for i, index in enumerate(high):
        red, green, _ = colours[index]
        if (red > green) != (i < 1795 * 3 or i >= (1795 + 13476) * 3):
            raise ValueError("Unexpected wood and leaf order")

    script = ROOT / "worlds/ville-paris/visit/route/canopy-indices.mjs"
    data = raw + struct.pack("<60429H", *high)
    reduced = json.loads(subprocess.check_output(["node", str(script), str(len(vertices))], input=data))
    low = reduced["indices"]
    if len(low) != 19500 or tuple(low[:1795 * 3]) != high[:1795 * 3]:
        raise ValueError("Unexpected reduced tree")

    def triples(indices):
        it = iter(indices)
        return zip(it, it, it, strict=True)

    source = triples(high)
    for tri in triples(low):
        if tri not in source:
            raise ValueError("The reduced tree must be a subsequence of source faces")

    def faces(indices):
        return [tuple(vertices[i] for i in tri) for tri in triples(indices)]

    report = deviation(faces(high), faces(low), 0.01)
    if not report["gapReached"]:
        raise ValueError(report)
    payload = struct.pack("<f19500I", report["upperM"], *low)
    (directory / "level.bin").write_bytes(payload)
    print(json.dumps({**report, "method": reduced["method"], "sha256": hashlib.sha256(payload).hexdigest()}))


if __name__ == "__main__":
    prepare(Path(sys.argv[1]))
