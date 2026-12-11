#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

"""Measure the native walk predictor on both gateway transports in isolated S5 namespaces."""
import argparse
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[4]


def test_binary():
    command = ["cargo", "test", "--locked", "-p", "osage-paris-server", "--test", "walk_prediction",
               "--no-run", "--message-format=json"]
    built = subprocess.run(command, cwd=ROOT, text=True, stdout=subprocess.PIPE, check=True)
    artifacts = [json.loads(line) for line in built.stdout.splitlines()]
    return Path(next(item["executable"] for item in artifacts if item.get("executable")
                     and item.get("target", {}).get("name") == "walk_prediction"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", type=Path, help="use this built walk_prediction test executable")
    parser.add_argument("--inside", choices=("ws", "wt"), help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.inside:
        s5 = runpy.run_path(str(ROOT / "worlds/ville-paris/visit/route/check-s5.py"))
        s5["isolate_network"]()
        s5["netem"]()
        subprocess.run([args.binary.resolve(), "--ignored", "--nocapture"],
                       env={**os.environ, "OSAGE_WALK_TRANSPORT": args.inside}, check=True, timeout=60)
    else:
        binary = (args.binary or test_binary()).resolve()
        for transport in ("ws", "wt"):
            subprocess.run(["unshare", "--user", "--map-root-user", sys.executable, __file__,
                            "--binary", binary, "--inside", transport], check=True)
