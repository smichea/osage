# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Exercise failure modes against a recorded 100 m crossing."""

import json
import sys
from pathlib import Path
import runpy

verify = runpy.run_path(str(Path(__file__).with_name("check-road-crossing.py")))["verify"]


def main():
    trace, manifest = map(Path, sys.argv[1:])
    raw = trace.read_bytes()
    verify(json.loads(raw), manifest)
    for name, expected in (
        ("teleport", "displacement inconsistent"),
        ("short-hold", "incomplete trace"),
        ("lost-wheel", "unsupported wheel"),
        ("wrong-model-wheel", "wrong wheel ray"),
        ("outside-triangle", "wheel point outside source triangle"),
        ("reverse-heading", "chassis heading reversed"),
    ):
        sample = json.loads(raw)
        step = sample["states"][350]
        if name == "teleport":
            step["center_m"][0] += 1
        elif name == "lost-wheel":
            step["wheel_contacts"][2] = False
        elif name == "short-hold":
            sample["states"].pop()
        elif name == "wrong-model-wheel":
            for key in ("wheel_points_m", "support_triangles"):
                values = step[key]
                values[0], values[1] = values[1], values[0]
        elif name == "reverse-heading":
            step["rotation_xyzw"] = [0, 0, 0, 1]
        else:
            step["wheel_points_m"][2][1] += 1
        try:
            verify(sample, manifest)
        except ValueError as exc:
            if expected not in str(exc):
                raise
            print(f"{name}: rejected ({exc})")
        else:
            raise AssertionError(f"accepted {name}")


if __name__ == "__main__":
    main()
