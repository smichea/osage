#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Measure simultaneous legacy/projected SDK readers on the normal two-region S5 visit."""

import argparse
from contextlib import ExitStack
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys

HERE = Path(__file__).resolve().parent
wire = runpy.run_path(str(HERE / "check-tag-wire.py"))
net = wire["NETWORK"]
CELLS = [
    ("ws-ab", "websocket", "ab"),
    ("wt-ba", "webtransport", "ba"),
    ("wt-ab", "webtransport", "ab"),
    ("ws-ba", "websocket", "ba"),
]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ["out", "manifest", "server", "readers"]:
        parser.add_argument("--" + key, type=lambda s: Path(s).resolve(), required=True)
    parser.add_argument("--cell", choices=[k for k, _, _ in CELLS], action="append")
    parser.add_argument("--inside", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if not args.inside:
        args.out.mkdir(exist_ok=True, parents=True)
        failures = []
        for name, _, _ in CELLS:
            if args.cell and name not in args.cell:
                continue
            result = subprocess.run(
                [
                    "unshare",
                    "--user",
                    "--map-root-user",
                    sys.executable,
                    __file__,
                    "--inside",
                    "--out",
                    args.out,
                    "--manifest",
                    args.manifest,
                    "--server",
                    args.server,
                    "--readers",
                    args.readers,
                    "--cell",
                    name,
                ],
                check=False,
            )
            if result.returncode:
                failures.append((name, result.returncode))
        if failures:
            raise SystemExit(f"Failed cells retained: {failures}")
        if not args.cell:
            subprocess.run([sys.executable, HERE / "audit-mirror-s5.py", "--campaign", args.out], check=True)
        return
    if len(args.cell or []) != 1:
        parser.error("one isolated cell per namespace")
    name, transport, order = next(v for v in CELLS if v[0] == args.cell[0])
    directory = args.out / name
    run_cell(args, directory, transport, order)
    subprocess.run([sys.executable, HERE / "audit-mirror-s5.py", directory], check=True)


def run_cell(args, directory, transport, order, reader_args=(), seed=42):
    directory.mkdir()  # Keep every earlier pass or failure.
    clocks = ",osage_action_timing=trace,osage_tag_timing=trace" if os.environ.get("OSAGE_MIRROR_ACTION_CLOCKS") == "1" else ""
    os.environ.update(
        RUST_LOG="info,osage_mirror_queue=trace" + clocks,
        OSAGE_TRACE_MIRROR_SOURCE="paris.tag_display/1",
        NO_COLOR="1",
    )
    net["isolate_network"]()
    net["netem"]([("tcp", (net["WS"], wire["PEER_WS"]), 3), ("udp", (net["WT"], wire["PEER_WT"]), 4)], seed)
    provenance = wire["inputs"](args.manifest, directory, True)
    receipt = dict(
        transport=transport,
        order=order,
        manifest=provenance["manifest"],
        server=wire["digest"](args.server),
        readers=wire["digest"](args.readers),
        before=net["qdiscs"](),
        complete=False,
        reader_args=reader_args,
        netem_seed=seed,
        action_clocks=bool(clocks),
    )
    write = wire["write"]
    write(directory / "cell.json", receipt)
    try:
        with ExitStack() as resources:
            wire["start_regions"](
                resources,
                directory,
                args.server,
                args.manifest,
                "http://127.0.0.1:8765",
                directory / "course.json",
                directory / "score.json",
                True,
                False,
            )
            with (directory / "sdk.log").open("w") as log:
                subprocess.run(
                    [args.readers, directory, transport, order, *reader_args],
                    stdout=log,
                    stderr=subprocess.STDOUT,
                    check=True,
                    timeout=60,
                )
        receipt["complete"] = True
    finally:
        receipt["after"] = net["qdiscs"]()
        write(directory / "cell.json", receipt)


if __name__ == "__main__":
    main()
