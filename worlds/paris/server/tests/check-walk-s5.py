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
import tempfile
import time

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
    parser.add_argument("--fixed-walk", action="store_true", help="run the two-substep Paris region and measure post-recovery motion")
    parser.add_argument("--inside", choices=("ws", "wt"), help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.inside:
        s5 = runpy.run_path(str(ROOT / "worlds/ville-paris/visit/route/check-s5.py"))
        s5["isolate_network"]()
        s5["netem"]()
        with tempfile.TemporaryDirectory() as tmp:
            marker = Path(tmp) / "cut"
            env = {**os.environ, "OSAGE_WALK_TRANSPORT": args.inside, "OSAGE_WALK_CUT": str(marker)}
            if args.fixed_walk:
                env["OSAGE_TEST_FIXED_WALK"] = "1"
            with subprocess.Popen([args.binary.resolve(), "--ignored", "--nocapture"], env=env) as test:
                try:
                    deadline = time.monotonic() + 40
                    while not marker.exists():
                        if test.poll() is not None or time.monotonic() >= deadline:
                            raise RuntimeError("walk did not reach the outage trial")
                        time.sleep(0.01)
                    cut = s5["blackout"]()
                    print(json.dumps({"transport": args.inside, "cut": cut}), flush=True)
                    if cut["packets_dropped"] < 1 or test.wait(timeout=30) != 0:
                        raise RuntimeError("walk failed the outage trial")
                finally:
                    if test.poll() is None:
                        test.kill()
    else:
        binary = (args.binary or test_binary()).resolve()
        failed = []
        for transport in ("ws", "wt"):
            result = subprocess.run(["unshare", "--user", "--map-root-user", sys.executable, __file__,
                            "--binary", binary, "--inside", transport, *(["--fixed-walk"] if args.fixed_walk else [])])
            if result.returncode:
                failed.append(transport)
        if failed:
            sys.exit("S5 walking failed on " + ", ".join(failed))
