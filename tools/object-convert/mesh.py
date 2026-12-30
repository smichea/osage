# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

"""Static visual preparation for tools/object-convert. Leaves non-visual meshes alone."""

import base64
import json
import math
import os
import struct
import subprocess
import time
from pathlib import Path

from lod_error import _ceil_f32
from mesh_cache import MESHOPT, ROOT, WORKER, encode, evaluate, tools_digest


def options(parser):
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--mesh-check", action="store_true", help="diagnose static visual primitives and authored levels"
    )
    mode.add_argument(
        "--auto-lod", action="store_true", help="check visuals and prepare a low level when none was authored"
    )
    parser.add_argument("--mesh-max-m", type=float, default=0.001, help="upper surface limit in local metres")
    parser.add_argument(
        "--mesh-max-mask", type=float, default=0.01, help="maximum silhouette mismatch fraction"
    )
    parser.add_argument("--mesh-max-rmse", type=float, default=0.05, help="maximum linear RGB RMSE")
    cache = parser.add_mutually_exclusive_group()
    cache.add_argument("--mesh-cache", type=Path, default=ROOT / "target/mesh-validation")
    cache.add_argument("--no-mesh-cache", action="store_const", const=None, dest="mesh_cache")


def limits(max_m, max_mask, max_rmse):
    if not (math.isfinite(max_m) and max_m > 0 and 0 <= max_mask <= 1 and 0 <= max_rmse <= 1):
        raise ValueError("mesh limits require finite positive metres and image fractions in [0,1]")
    return {"max_m": max_m, "max_mask": max_mask, "max_rmse": max_rmse}


def read(glb, index):
    a = glb.doc["accessors"][index]
    v = glb.doc["bufferViews"][a["bufferView"]]
    width = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[a["type"]]
    scalar = {5121: "B", 5123: "H", 5125: "I", 5126: "f"}[a["componentType"]]
    row = struct.Struct(f"<{width}{scalar}")
    start = v.get("byteOffset", 0) + a.get("byteOffset", 0)
    stride = v.get("byteStride", row.size)
    return [row.unpack_from(glb.binary, start + i * stride) for i in range(a["count"])]


def geometry(glb, primitive):
    attrs = {k: read(glb, v) for k, v in primitive["attributes"].items()}
    return {
        "positions": attrs.pop("POSITION"),
        "attrs": attrs,
        "indices": [i for (i,) in read(glb, primitive["indices"])],
    }


class UnsupportedMaterial(ValueError):
    """Geometry can be checked but this renderer cannot score the material."""


def appearance(material, load_texture):
    pbr = material.get("pbrMetallicRoughness", {})
    texture = pbr.get("baseColorTexture")
    mode = material.get("alphaMode", "OPAQUE")
    if mode not in ("OPAQUE", "MASK"):
        raise UnsupportedMaterial("automatic visual comparison requires opaque or alpha-tested geometry")
    return {
        "uv": "TEXCOORD_" + str(texture.get("texCoord", 0) if texture else 0),
        "factor": pbr.get("baseColorFactor", [1, 1, 1, 1]),
        "double_sided": material.get("doubleSided", False),
        "cutoff": material.get("alphaCutoff", 0.5) if mode == "MASK" else None,
        "texture": base64.b64encode(load_texture(texture["index"])).decode() if texture else None,
    }


def invoke(command, request):
    result = subprocess.run(command, input=encode(request), capture_output=True, timeout=600, check=False)
    if result.returncode:
        raise ValueError(f"{Path(command[0]).name} failed: {result.stderr.decode(errors='replace')[:1000]}")
    return json.loads(result.stdout)


def run(jobs, cache, scope):
    worker = Path(os.environ.get("OSAGE_MESH_WORKER", WORKER)).resolve()
    if not worker.is_file():
        raise ValueError(f"build the offline mesh worker first (missing {worker})")
    automatic = any(job[3] for job in jobs.values())
    start = time.monotonic()
    tool = tools_digest(worker, automatic)

    def execute(job):
        data, _, material, policy = job
        request = dict(data)
        if policy:
            count = len(data["source"]["indices"]) // 3
            targets = sorted(
                {n for n in (9 * count // 10, 3 * count // 4, count // 2, count // 5) if n > 0}, reverse=True
            )
            request["policy"] = dict(policy, targets=targets)
            request["appearance"] = material
            if targets:
                request["meshopt"] = invoke(["node", MESHOPT], {"source": data["source"], "targets": targets})
        result = invoke([worker], request)
        for t in result["trials"]:
            t.pop("elapsed_us")
        # A cache hit must generate the same JSON and GLB as a fresh conversion.
        return json.loads(encode(result))

    results, stats = evaluate(jobs, cache, scope, tool, execute)
    stats["elapsedSeconds"] = round(time.monotonic() - start, 6)
    return results, stats


def join(parts):
    """Check all material islands together using the same provenance as the selected lists."""
    source = {"positions": [], "indices": [], "attrs": {"NORMAL": []}}
    candidate = {"positions": [], "indices": [], "attrs": {"NORMAL": []}}
    origin = []
    for g, selected in parts:
        new = (selected and selected["vertices"]) or g
        ids = selected["indices"] if selected else g["indices"]
        mapping = (selected and selected["origin"]) or range(len(g["positions"]))
        origin.extend(len(source["positions"]) + i for i in mapping)
        for dest, part, indices in ((source, g, g["indices"]), (candidate, new, ids)):
            dest["indices"].extend(len(dest["positions"]) + i for i in indices)
            dest["positions"].extend(part["positions"])
            dest["attrs"]["NORMAL"].extend(part["attrs"]["NORMAL"])
    return {"source": source, "assembly": {"candidate": candidate, "origin": origin}}


def append_primitive(glb, prim, choice):
    if not choice:
        return prim.copy()
    result = prim.copy()
    if vertices := choice["vertices"]:
        attrs = {"POSITION": glb.accessor(vertices["positions"], "f", 3, bounds=True)}
        for name, rows in vertices["attrs"].items():
            byte = glb.doc["accessors"][prim["attributes"][name]]["componentType"] == 5121
            if byte:
                rows = [list(map(int, r)) for r in rows]
            attrs[name] = glb.accessor(rows, "B" if byte else "f", len(rows[0]))
        result["attributes"] = attrs
    result["indices"] = glb.accessor([(i,) for i in choice["indices"]], "I", 1, indices=True)
    return result


def prepare(glb, auto, policy, cache):
    node = glb.node
    authored = glb.node_meta.get("visualLods", [])
    generate = auto and not authored

    def load_texture(index):
        texture = glb.doc["textures"][index]
        if "source" not in texture:
            raise UnsupportedMaterial("automatic comparison requires a PNG/JPEG texture source")
        image = glb.doc["images"][texture["source"]]
        view = glb.doc["bufferViews"][image["bufferView"]]
        start = view.get("byteOffset", 0)
        return glb.binary[start : start + view["byteLength"]]

    levels = [("high", node["mesh"])] + [(lod["level"], lod["mesh"]) for lod in authored]
    jobs, groups, skipped = {}, {}, {}
    for level, index in levels:
        groups[level] = []
        for i, prim in enumerate(glb.doc["meshes"][index]["primitives"]):
            key = f"{level}/{i}"
            slot = prim.get("material")
            material = glb.doc["materials"][slot] if slot is not None else {}
            try:
                look = appearance(material, load_texture) if generate else None
            except UnsupportedMaterial as error:
                look = None
                skipped[key] = str(error)
            jobs[key] = ({"source": geometry(glb, prim)}, slot, look, policy if look else None)
            groups[level].append(key)
    scope = ["visual", glb.node_meta["id"]]
    results, stats = run(jobs, cache, scope)
    combined = {}
    for level, keys in groups.items():
        if len(keys) > 1:
            parts = [(jobs[k][0]["source"], results[k]["selected"]) for k in keys]
            combined[level] = (join(parts), None, None, None)
    refused = None
    if combined:
        checked, stats["assemblies"] = run(combined, cache, ["assembly", scope])
        refused = checked["high"]["assembly_rejection"] if "high" in checked else None
    choices = [results[k]["selected"] for k in groups["high"]]
    action = "authored" if authored else "source"
    if refused:
        action = "source"
    elif any(choices):
        source = glb.doc["meshes"][node["mesh"]]
        prims = [append_primitive(glb, p, c) for p, c in zip(source["primitives"], choices, strict=True)]
        mesh = glb.mesh(source["name"] + "/auto-low", prims)
        upper = max(c["upper_m"] for c in choices if c)
        glb.node_meta["visualLods"] = [{"mesh": mesh, "level": "low", "maxDeviationM": _ceil_f32(upper)}]
        action = "generated"
    for key, r in results.items():
        if key in skipped:
            r["skipped"] = skipped[key]
        selected = r.pop("selected")
        r["choice"] = selected["method"] if selected and not refused else "source"
        r["keptTriangles"] = len(selected["indices"]) // 3 if selected and not refused else r["triangles"]
    return {
        "action": action,
        "assemblyRejection": refused,
        "limits": policy if generate else None,
        "primitives": results,
    }, stats
