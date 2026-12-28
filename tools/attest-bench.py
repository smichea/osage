#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

"""Attester of the render bench (knowledge/oracles/render-bench.md).

    python3 tools/attest-bench.py bench/out/<run>/report.json [--tier T2] [--allow-dirty]

    python3 tools/attest-bench.py --compare-frames BEFORE/report.json AFTER/report.json

The paired mode checks exact repeatability only. The default mode
reads the receipt a bench run wrote and answers pass or fail: the receipt
must come from the sanctioned bench, for the claimed tier, with nothing left
out, from a committed state of the code, and its mean frame time must be
within the tier's budget. Deterministic; standard library only.
"""

import json
from pathlib import Path
import re
import sys

SANCTIONED = "kart-lap/3"
FEWEST_FRAMES = 2000


def attest(report: dict, tier: str | None, allow_dirty: bool) -> tuple[bool, list[str]]:
    reasons = []
    if report.get("bench") != SANCTIONED:
        reasons.append(f"not the sanctioned bench: {report.get('bench')!r}, expected {SANCTIONED!r}")
    if tier is not None and report.get("tier") != tier:
        reasons.append(f"run for tier {report.get('tier')}, not {tier}")
    if report.get("camera", "race") != "race":
        reasons.append("the camera was held at a place, not following the race")
    if report.get("without"):
        reasons.append(f"techniques left out: {', '.join(report['without'])}")
    timed = report.get("frames", {}).get("timed", 0)
    if timed < FEWEST_FRAMES:
        reasons.append(f"only {timed} frames timed, at least {FEWEST_FRAMES} needed")
    commit = str(report.get("commit", "unknown"))
    if not allow_dirty and (commit == "unknown" or commit.endswith("-dirty")):
        reasons.append(f"not run from a committed state of the code: {commit}")
    mean, budget = report.get("frame_ms", {}).get("mean"), report.get("budget_ms")
    if mean is None or budget is None:
        reasons.append("the receipt has no mean frame time or no budget")
    elif mean > budget:
        reasons.append(f"mean frame time {mean} ms is over the budget of {budget} ms")
    return not reasons, reasons


def compare_frames(before: Path, after: Path) -> list[str]:
    """Compare two standard four-shot runs independently of their timing budgets."""
    a, b = (json.loads(path.read_bytes()) for path in (before, after))
    reasons = []
    if not isinstance(a, dict) or not isinstance(b, dict):
        return ["expected two report objects"]
    if a.get("bench") != SANCTIONED or b.get("bench") != SANCTIONED:
        reasons.append(f"expected {SANCTIONED} runs")
    for field in ("tier", "camera", "track", "sky", "without", "resolution", "rendered", "assets", "grid_steps"):
        if a.get(field) is None or a.get(field) != b.get(field):
            reasons.append(f"missing or different {field}")
    for field in ("race", "camera_path"):
        value = a.get(field)
        if not isinstance(value, str) or not re.fullmatch("[0-9a-f]{16}", value) or value != b.get(field):
            reasons.append(f"missing or different {field}")
    frames = [r.get("frames") for r in (a, b)]
    if not all(isinstance(f, dict) and type(f.get("total")) is int and f["total"] >= 8 for f in frames):
        return reasons + ["invalid frame counts"]
    total = frames[0]["total"]
    if total != frames[1]["total"]:
        return reasons + ["different frame counts"]
    # Derive safe names from the benchmark schedule, never follow receipt paths.
    shots = [f"shot-{total * i // 8:05}.png" for i in (1, 3, 5, 7)]
    if any(r.get("screenshots") != shots for r in (a, b)):
        return reasons + ["expected four scheduled screenshots"]
    for shot in shots:
        left, right = before.parent / shot, after.parent / shot
        if any(p.is_symlink() or not p.is_file() for p in (left, right)):
            reasons.append(f"missing or linked {shot}")
            continue
        data = left.read_bytes()
        if not data.startswith(b"\x89PNG\r\n\x1a\n") or data != right.read_bytes():
            reasons.append(f"invalid PNG signature or different bytes in {shot}")
    return reasons


def main() -> int:
    args = sys.argv[1:]
    if "--compare-frames" in args:
        if len(args) != 3 or args[0] != "--compare-frames":
            print(__doc__)
            return 2
        try:
            reasons = compare_frames(Path(args[1]), Path(args[2]))
        except (OSError, ValueError) as error:
            reasons = [str(error)]
        print(json.dumps({"frames_match": not reasons, "reasons": reasons}, indent=2))
        return 1 if reasons else 0
    allow_dirty = "--allow-dirty" in args
    tier = args[args.index("--tier") + 1] if "--tier" in args else None
    paths = [a for i, a in enumerate(args) if not a.startswith("--") and (i == 0 or args[i - 1] != "--tier")]
    if len(paths) != 1:
        print(__doc__)
        return 2
    with open(paths[0]) as file:
        report = json.load(file)
    passed, reasons = attest(report, tier, allow_dirty)
    verdict = {
        "verdict": "pass" if passed else "fail",
        "reasons": reasons,
        "tier": report.get("tier"),
        "machine": report.get("machine", {}).get("gpu"),
        "commit": report.get("commit"),
        "mean_ms": report.get("frame_ms", {}).get("mean"),
        "budget_ms": report.get("budget_ms"),
        "over_budget_percent": report.get("over_budget_percent"),
    }
    print(json.dumps(verdict, indent=2))
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
