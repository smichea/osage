#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Qualify the unmodified server first, then alternate WT rescue phases and admission order."""

import argparse
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys

HERE = Path(__file__).resolve().parent
runner = runpy.run_path(str(HERE / "check-mirror-s5.py"))
audit = HERE / "audit-mirror-rescue-s5.py"
CELLS = {
    "control": ("ab", 0),
    "even-ab": ("ab", 0),
    "odd-ba": ("ba", 1),
    "odd-ab": ("ab", 1),
    "even-ba": ("ba", 0),
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for k in ("out", "manifest", "server", "baseline", "readers"):
        parser.add_argument("--" + k, required=True, type=lambda s: Path(s).resolve())
    parser.add_argument("--inside", choices=CELLS, help=argparse.SUPPRESS)
    parser.add_argument("--control-only", action="store_true")
    parser.add_argument("--seed", type=int, default=42, help="shared netem seed for all five cells")
    parser.add_argument("--record-expiries", action="store_true", help="retain expired shot results in a separate campaign report")
    args = parser.parse_args()
    if not 1 <= args.seed <= 0xffffffff:
        parser.error("netem seed must be a nonzero unsigned 32-bit integer")
    observe = ["--record-expiries"] if args.record_expiries else []
    if args.inside:
        order, phase = CELLS[args.inside]
        if args.inside == "control":
            args.server = args.baseline
        runner["run_cell"](args, args.out / args.inside, "webtransport", order, [str(phase)], args.seed)
        subprocess.run([sys.executable, audit, *observe, args.out / args.inside], check=True)
        return
    args.out.mkdir(exist_ok=True, parents=True)
    if runner["wire"]["digest"](args.baseline) == runner["wire"]["digest"](args.server):
        raise ValueError("experiment needs a distinct patched binary")
    require_control = lambda: subprocess.run([sys.executable, audit, *observe, args.out / "control"], check=True)
    for cell in CELLS:
        if cell == "control" and (args.out / "control").exists():
            require_control()
            receipt = json.loads((args.out / "control/cell.json").read_bytes())
            if receipt.get("netem_seed", 42) != args.seed:
                raise ValueError("wrong control netem seed")
            if bool(receipt.get("action_clocks")) != (os.environ.get("OSAGE_MIRROR_ACTION_CLOCKS") == "1"):
                raise ValueError("wrong control action clock setting")
            if "OSAGE_CAPTURE_MIRROR_WORLDS" in os.environ and len(list((args.out / "control").glob("*.world"))) != 6:
                raise ValueError("control lacks all six SDK message captures")
            for key, path in [
                ("server", args.baseline),
                ("readers", args.readers),
                ("manifest", args.manifest),
            ]:
                if receipt[key] != runner["wire"]["digest"](path):
                    raise ValueError(f"wrong control {key}")
            continue
        if cell != "control" and args.control_only:
            break
        if cell != "control":
            require_control()
        subprocess.run(
            [
                "unshare",
                "--user",
                "--map-root-user",
                sys.executable,
                __file__,
                "--out",
                args.out,
                "--server",
                args.server,
                "--baseline",
                args.baseline,
                "--manifest",
                args.manifest,
                "--readers",
                args.readers,
                "--inside",
                cell,
                "--seed",
                str(args.seed),
                *(["--record-expiries"] if args.record_expiries else []),
            ],
            check=True,
        )

    if not args.control_only:
        mode = "--campaign-with-expiries" if args.record_expiries else "--campaign"
        subprocess.run([sys.executable, audit, mode, args.out], check=True)


if __name__ == "__main__":
    main()
