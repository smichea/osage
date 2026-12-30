# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

"""Reproduce the fixed local Poly Haven comparison. No network access."""

import argparse
import json
import time
from pathlib import Path
from types import SimpleNamespace

from glb import Glb
from mesh import limits, prepare, read
from mesh_cache import ROOT

# Closed controls from research/33, open regressions from research/37 and the CPU pilot.
CASES = (
    ("old_tyre", 0, 0),
    ("modular_chainlink_fence", 0, 0),
    ("modular_chainlink_fence", 17, 0),
    ("modular_factory_facade", 116, 0),
    ("modular_factory_facade", 117, 0),
    ("rock_07", 0, 0),
    ("concrete_road_barrier_02", 0, 0),
)


def load(root, name, index, part):
    # This fixture reader deliberately accepts only the buffer layout of the seven controls.
    base = root / name
    doc = json.loads((base / (name + "_1k.gltf")).read_bytes())
    if len(doc["buffers"]) != 1 or doc["buffers"][0]["uri"] != name + ".bin":
        raise ValueError(f"{name} buffer layout changed")
    raw = SimpleNamespace(doc=doc, binary=(base / (name + ".bin")).read_bytes())
    p = doc["meshes"][index]["primitives"][part]
    attrs = {k: read(raw, v) for k, v in p["attributes"].items()}
    if "COLOR_0" in attrs:
        a = doc["accessors"][p["attributes"]["COLOR_0"]]
        maximum = {5121: 255, 5123: 65535, 5126: 1}[a["componentType"]]
        attrs["COLOR_0"] = [[round(255 * c / maximum) for c in row] for row in attrs["COLOR_0"]]
    positions = attrs.pop("POSITION")
    ids = [i for (i,) in read(raw, p["indices"])]
    result = Glb(f"{name}-{index}-{part}")
    material = doc["materials"][p["material"]]
    # Only the base colour image is embedded by this comparison.
    material.pop("normalTexture", None)
    pbr = material["pbrMetallicRoughness"]
    pbr.pop("metallicRoughnessTexture", None)
    slot = pbr["baseColorTexture"]
    image = doc["images"][doc["textures"][slot["index"]]["source"]]
    path = (base / image["uri"]).resolve()
    if not path.is_relative_to(base.resolve()):
        raise ValueError("expected local texture")
    slot["index"] = result.texture(name, image["mimeType"], path.read_bytes())
    result.doc["materials"] = [material]
    result.node["mesh"] = result.mesh(name, [result.primitive(positions, ids, attrs, 0)])
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, default=ROOT / "assets/polyhaven")
    parser.add_argument("--cache", type=Path)
    parser.add_argument("--max-m", type=float, default=0.001)
    parser.add_argument("--max-mask", type=float, default=0.01)
    parser.add_argument("--max-rmse", type=float, default=0.05)
    args = parser.parse_args()
    policy = limits(args.max_m, args.max_mask, args.max_rmse)
    totals = dict.fromkeys(["source", "osage", "crater", "meshoptimizer", "auto"], 0)
    started = time.monotonic()
    for case in CASES:
        glb = load(args.assets, *case)
        report, stats = prepare(glb, True, policy, args.cache)
        item = report["primitives"]["high/0"]
        n = item["triangles"]
        totals["source"] += n
        totals["auto"] += item["keptTriangles"]
        for method in ("osage", "crater", "meshoptimizer"):
            totals[method] += min(
                [n]
                + [
                    t["triangles"]
                    for t in item["trials"]
                    if t["method"].split("-")[0] == method and not t["rejection"]
                ]
            )
        print(json.dumps({"case": case, "stats": stats, "limits": policy, "result": item}), flush=True)
    print(json.dumps({"totals": totals, "seconds": time.monotonic() - started}))


if __name__ == "__main__":
    main()
