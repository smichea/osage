# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Sample the measured child's i915 render-engine time on Linux."""

import json
import time
from pathlib import Path


def sample_children(parent_pid, output, stop):
    parent = Path("/proc") / str(parent_pid)
    children = parent / "task" / str(parent_pid) / "children"
    with output.open("x", buffering=1) as stream:
        while parent.is_dir() and not stop.is_set():
            try:
                for pid in children.read_text().split():
                    proc = Path("/proc") / pid
                    args = proc.joinpath("cmdline").read_bytes().decode().split("\0")
                    if "--gpu-trace" not in args:
                        continue
                    trace = Path(args[args.index("--gpu-trace") + 1])
                    clocks = {}
                    for info in proc.joinpath("fdinfo").glob("*"):
                        fields = dict(
                            line.split(":", 1)
                            for line in info.read_text().splitlines()
                            if ":" in line
                        )
                        if (
                            fields.get("drm-driver", "").strip() == "i915"
                            and "drm-engine-render" in fields
                        ):
                            clocks[fields["drm-client-id"].strip()] = int(
                                fields["drm-engine-render"].split()[0]
                            )
                    if clocks:
                        row = [trace.name, time.monotonic_ns(), sum(clocks.values())]
                        stream.write(json.dumps(row) + "\n")
            except (FileNotFoundError, ProcessLookupError, PermissionError):
                # A file descriptor or process can disappear between its listing and read.
                pass
            stop.wait(0.25)


def busy_percentages(folder, routes, widths, rounds):
    from collections import defaultdict

    data = defaultdict(list)
    with (folder / "i915.jsonl").open() as stream:
        for line in stream:
            name, when, engine = json.loads(line)
            data[name].append((when, engine))
    complete = []
    for rnd in rounds:
        current = {}
        for width in widths:
            for route in routes:
                label = f"{rnd}-{width}-{route}"
                samples = data[label + ".gpu.json"]
                stats = json.loads((folder / (label + ".stats.json")).read_bytes())
                if len(samples) < 4:
                    continue
                duration = samples[-1][0] - samples[0][0]
                if duration / 1e9 < 0.85 * stats["cpu"]["wall_s"]:
                    continue
                # Exclude the first and last quarters of observed process time.
                middle = [
                    s
                    for s in samples
                    if 0.25 <= (s[0] - samples[0][0]) / duration <= 0.75
                ]
                if len(middle) < 2:
                    continue
                dt = middle[-1][0] - middle[0][0]
                active = middle[-1][1] - middle[0][1]
                if 0 <= active <= dt:
                    current[label] = round(100 * active / dt, 3)
        if len(current) == len(widths) * len(routes):
            complete.append({"round": rnd, "busy_pct": current})
    return complete
