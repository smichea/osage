#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Observe two non-mutating Rapier rays inside the actual browser prediction worker after each placement."""

import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("built_root", "server", "manifest", "output"):
        parser.add_argument(name, type=lambda p: Path(p).resolve())
    args = parser.parse_args()
    manifest = json.loads(args.manifest.read_bytes())
    spec = json.loads(
        (args.manifest.parents[1] / manifest["files"]["bollard"]["path"]).read_bytes()
    )
    relative = Path("bench/out/walk-worker/walk-worker.bundle.js")
    bundle = (args.built_root / relative).read_text()
    start = bundle.index("function movableMesh(")
    end = bundle.index("hide() {", start)
    pattern = r"const desc = (\w+)\.ColliderDesc\.trimesh\("
    symbol = re.search(pattern, bundle[start:end])[1]
    needle = "world.updateSceneQueries();"
    block = bundle[start:end]
    if block.count(needle) != 1:
        raise ValueError("the worker placement no longer contains one query refresh")
    anchor = json.dumps(spec["anchor_m"], allow_nan=False)
    observation = f"""
      const [ax, ay, az] = {anchor};
      const hits = [[0,.85],[.7,.06]].map(([dx,dy]) => {{
        const ray = new {symbol}.Ray({{x:ax+dx,y:ay+dy,z:az-1}},{{x:0,y:0,z:1}});
        const hit = world.castRay(ray,2,true,undefined,undefined,undefined,undefined,
                                  candidate => candidate.handle === collider.handle);
        return hit ? hit.toi.toFixed(6) : "miss";
      }});
      fetch("/route.html?workerBollard="+hits.join(",")+"&zRotation="+rotation.z,{{cache:"no-store"}});
    """
    measured = (
        bundle[:start] + block.replace(needle, needle + observation) + bundle[end:]
    )
    with TemporaryDirectory() as staging:
        root = Path(staging)
        for entry in ("node_modules", "packages", "target"):
            (root / entry).symlink_to(args.built_root / entry, target_is_directory=True)
        (root / relative).parent.mkdir(parents=True)
        (root / relative).write_text(measured)
        subprocess.run(
            [
                sys.executable,
                Path(__file__).with_name("check-bollard-page.py"),
                root,
                args.server,
                args.manifest,
                args.output,
                "--walk-worker",
            ],
            check=True,
        )
    logs = (args.output / "site.log").read_text()
    rays = [
        {"upper": a, "lower": b, "qz": float(q)}
        for a, b, q in re.findall(
            r"GET /route.html\?workerBollard=([.\d]+|miss),([.\d]+|miss)&zRotation=([.\d-]+) ",
            logs,
        )
    ]
    # One new worker on page reload. The anchored query must precede both detached ones.
    if (
        len(rays) != 3
        or rays[0]["qz"] != 0
        or rays[0]["lower"] != "miss"
        or not 0.90 < float(rays[0]["upper"]) < 1
    ):
        raise ValueError(f"missing anchored worker collision: {rays}")
    for r in rays[1:]:
        if (
            r["upper"] != "miss"
            or not 0.90 < float(r["lower"]) < 1
            or abs(r["qz"] + 2**-0.5) > 1e-5
        ):
            raise ValueError(f"unexpected detached worker collision: {r}")
    if rays[1] != rays[2]:
        raise ValueError("worker re-entry changed a ray hit")
    sha = lambda text: hashlib.sha256(text.encode()).hexdigest()
    receipt = {
        "manifest": args.manifest.stem,
        "production_sha256": sha(bundle),
        "observed_sha256": sha(measured),
        "rays": rays,
    }
    (args.output / "worker-rays.json").write_text(json.dumps(receipt, indent=2) + "\n")
    print(rays)


if __name__ == "__main__":
    main()
