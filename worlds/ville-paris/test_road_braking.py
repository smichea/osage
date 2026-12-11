# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Tamper a real road receipt and require its independent verifier to reject each mutation."""

import json
import runpy
import sys
from copy import deepcopy
from pathlib import Path

verify = runpy.run_path(str(Path(__file__).with_name("check-road-braking.py")))[
    "verify"
]


def main():
    case = json.loads(Path(sys.argv[1]).read_bytes())["dry"]
    manifest = Path(sys.argv[2])
    verify(case, manifest, "dry-asphalt")
    for name in [
        "three-wheels",
        "short-hold",
        "no-restart",
        "bad-point",
        "wrong-triangle",
    ]:
        changed = deepcopy(case)
        steps = changed["states"]
        if name == "three-wheels":
            for field in ("wheel_points_m", "wheel_contacts", "support_triangles"):
                steps[8][field].pop()
        elif name == "short-hold":
            del steps[case["stop_tick"] + 40 :]
        elif name == "no-restart":
            parked = steps[case["stop_tick"] + 120]
            for s in steps[case["stop_tick"] + 121 :]:
                s["center_m"], s["velocity_m_s"] = (
                    parked["center_m"],
                    parked["velocity_m_s"],
                )
        elif name == "bad-point":
            steps[0]["wheel_points_m"][0][0] = float("nan")
        else:
            steps[0]["wheel_points_m"][0][1] += 1.0
        try:
            verify(changed, manifest, "dry-asphalt")
        except ValueError as error:
            print(f"{name}: rejected ({error})")
        else:
            raise AssertionError(f"accepted {name}")


if __name__ == "__main__":
    main()
