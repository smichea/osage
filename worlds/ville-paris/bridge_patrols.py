# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare the concentrated Grenelle control with a two-sided bridge population."""
import argparse
import json
from pathlib import Path
import runpy
import subprocess
import sys

from visit_bundle import copy_visit_manifest, encoded, immutable

SOURCE = "0ba22c8d50fb1e5ed267ded71a520b6917f977ea976b2f844d9ae5d23ac06c84"
JUNCTION = runpy.run_path(str(Path(__file__).with_name("check-junction.py")))


def distribute(route, contact, patrols):
    ox, oz = route["bridge_end_xz"]
    u, v = route["bridge_direction_xz"]
    faces = JUNCTION["triangles"](contact, {"collider/road"})

    def point(distance, side):
        return [ox + side*v - distance*u, oz - side*u - distance*v]

    # Separation along the unit deck axis lower-bounds Euclidean clearance.
    arrival = [JUNCTION["route_point"](route["route"], d) for d in (0, 2)]
    stations = [(ox-x)*u + (oz-z)*v for x, z in arrival]
    clearance = float("inf")
    result = patrols.copy()
    probes = 0
    for lane, side in enumerate((8.4, -8.4, 9.6, -9.6)):
        for section in range(4):
            slot = 2*(4*lane + section)
            radius = patrols[slot]["collision_radius_m"]
            start = (2, 25, 58, 84)[section] + .4*lane
            end = start + 22
            clearance = min(clearance, max(min(stations)-end, start-max(stations)))
            if clearance < 2.5:
                raise ValueError("occupied arrival corridor")
            for i in range(221):
                for offset in (-radius, 0, radius):
                    sample = point(start + i/10, side + offset)
                    if not JUNCTION["mesh_at"](sample, faces):
                        raise ValueError(f"unsupported deck at {sample}")
                    probes += 1
            ends = [point(start, side), point(end, side)]
            if (section + lane//2) % 2:
                ends.reverse()
            result[slot] = dict(patrols[slot], ends=ends)
    return result, probes, clearance


def cook(source, output, executable):
    if source.stem != SOURCE:
        raise ValueError("expected the D-660 island and terminal visit")
    manifest = copy_visit_manifest(source, output)
    files = manifest["files"]

    def read(role):
        return json.loads((output/files[role]["path"]).read_bytes())

    route, header = read("route"), read("walkHeader")
    patrols, probes, clearance = distribute(route, read("contact"), header["patrols"])

    gate = [(a+b)/2 for a, b in zip(*patrols[2]["ends"], strict=True)]

    def simulate(grid):
        request = dict(header=grid, heights=str((output/files["walkHeights"]["path"]).resolve()),
                       gate=gate, forward=route["bridge_direction_xz"], ticks=1800)
        return json.loads(subprocess.check_output([executable], input=encoded(request)))

    trial = dict(header, patrols=patrols)
    control, spread = simulate(header), simulate(trial)
    print(json.dumps(dict(control=control, spread=spread, probes=probes, clearance_m=clearance)), file=sys.stderr)
    if control["admitted"] != 32 or control["crossed"]:
        raise ValueError("unexpected control population or overlapping gate")
    if spread["admitted"] != 32 or spread["actors_paused_at_least_5s"] or spread["crossed"] < 2:
        raise ValueError("bridge population did not sustain 32 walkers")
    files["walkHeader"] = immutable(output, "objects", ".json", encoded(trial))
    return output/immutable(output, "manifests", ".json", encoded(manifest))["path"]


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("executable", type=Path)
    args = cli.parse_args()
    print(cook(args.source, args.output, args.executable))
