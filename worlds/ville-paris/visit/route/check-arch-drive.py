# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare the public two-reader pilot with and without the island arch."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile

from visit_bundle import copy_visit_manifest, encoded, immutable


def observe(source, root, binary):
    manifest = copy_visit_manifest(source, root)
    files = manifest["files"]

    def read(role):
        return json.loads((root / files[role]["path"]).read_bytes())

    route, course = read("route"), read("roadVehicle")
    u, v = route["bridge_direction_xz"]
    x, z = route["bridge_end_xz"]
    # Start with a 2.50 metre gap to the outer pier face, facing Passy.
    distance = 122.13 + 10.2 + 2.05 + 2.5
    course["spawn_xz"] = [x - distance*u - 3.25*v, z - distance*v + 3.25*u]
    course["forward_xz"] = [u, v]
    files["roadVehicle"] = immutable(root, "objects", ".json", encoded(course))
    probe = root / immutable(root, "manifests", ".json", encoded(manifest))["path"]
    env = dict(os.environ, OSAGE_ROAD_CONTROL_MANIFEST=str(source), OSAGE_ROAD_VEHICLE_MANIFEST=str(probe))
    result = subprocess.run([binary, "road_vehicle_preserves_the_existing_public_walk", "--nocapture"],
                            env=env, text=True, stdout=subprocess.PIPE, timeout=90)
    if result.returncode:
        raise RuntimeError(result.stdout)
    receipt, = [json.loads(line) for line in result.stdout.splitlines() if line.startswith("{") and '"forward_m"' in line]
    if receipt["manifest_sha256"] != probe.stem or receipt["scope"] != "public":
        raise ValueError("unexpected pilot receipt")
    return receipt


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("island", type=Path)
    cli.add_argument("arch", type=Path)
    cli.add_argument("visit_region_ids", type=Path)
    args = cli.parse_args()
    if (args.island.stem != "6915baf68ce36b35ff1d06dcda2c2688d62348c10e11898b1f68368d23804c25"
            or args.arch.stem != "a58bc4c921999f12e92a20b3c43e2b79934608b69777613d3f02ded293478297"):
        cli.error("expected D-373 and D-377 manifests")
    with tempfile.TemporaryDirectory() as temp:
        trials = {}
        for name, path in (("open", args.island), ("pier", args.arch)):
            trials[name] = observe(path.resolve(), Path(temp) / name, args.visit_region_ids.resolve())
        before, after = trials["open"]["samples"], trials["pier"]["samples"]
        for trial in trials.values():
            if (trial["moving_passers"], trial["compared_passer_poses"], trial["player_steps"]) != (32, 256, 8):
                raise ValueError("incomplete pedestrian comparison")
            if [sample["tick"] for sample in trial["samples"]] != [103, 110, 120, 150, 180, 210, 250, 280]:
                raise ValueError("missing public samples")
        if before[:5] != after[:5] or any(a == b for a, b in zip(before[5:], after[5:])):
            raise ValueError("expected matching approaches and distinct stops")
        if not (trials["open"]["forward_m"] > 3.3 and 2.35 < trials["pier"]["forward_m"] < 2.55):
            raise ValueError("pilot did not distinguish the pier from the open road")
        print(json.dumps(trials))
