# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

"""A saved Trame 2.1 graph over the converter's actual in-memory resources."""

import hashlib
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
WORKER = HERE / "mesh-worker/target/release/osage-mesh-worker"
MESHOPT = HERE / "meshopt.mjs"


def encode(value):
    return json.dumps(value, allow_nan=False, sort_keys=True, separators=(",", ":")).encode()


def digest(value):
    return hashlib.sha256(encode(value)).hexdigest()


def tools_digest(worker, automatic):
    files = [worker, Path(__file__), HERE / "mesh.py"]
    runtime = None
    if automatic:
        files += [
            MESHOPT,
            ROOT / "node_modules/meshoptimizer/meshopt_simplifier.js",
            ROOT / "node_modules/meshoptimizer/package.json",
        ]
        runtime = subprocess.check_output(["node", "--version"], text=True).strip()
    return digest([runtime, *[hashlib.sha256(path.read_bytes()).hexdigest() for path in files]])


def plan(cache, packages, changed):
    """Expand dirty resources to consumers. Unexpected output means full validation."""
    if not changed:
        return set(), "unchanged"
    local = ROOT.parent / "trame/target/release/trame"
    exe = os.environ.get("TRAME_EXE") or (local if local.is_file() else shutil.which("trame"))
    full = {k for k in packages if k.startswith("mesh_")}
    if not exe:
        return full, "full (Trame unavailable)"
    try:
        # Private snapshot per invocation. Never execute the Cargo line printed by plan.
        with tempfile.TemporaryDirectory(dir=cache) as tmp:
            graph = Path(tmp) / "graph.json"
            graph.write_bytes(encode({"version": 1, "packages": packages}))
            paths = [f"resources/{name}/data" for name in sorted(changed)]
            run = subprocess.run(
                [exe, "plan", graph, *paths], capture_output=True, timeout=30, check=True, text=True
            )
        words = run.stdout.strip().splitlines()[-1].split()
        if (
            words[:3] == ["cargo", "test", "--frozen"]
            and len(words) % 2 == 1
            and all(flag == "-p" for flag in words[3::2])
        ):
            selected = set(words[4::2])
            if changed <= selected <= packages.keys():
                return full & selected, "trame"
    except (OSError, subprocess.SubprocessError, IndexError, UnicodeError):
        pass
    return full, "full (invalid Trame plan)"


def snapshot(path):
    try:
        doc = json.loads(path.read_bytes())
        payload = doc["data"]
        if (
            digest(payload) == doc["digest"]
            and isinstance(payload, dict)
            and isinstance(payload.get("inputs"), dict)
            and isinstance(payload.get("results"), dict)
        ):
            return payload
    except (OSError, TypeError, KeyError, ValueError):
        pass
    return None


def publish(path, payload):
    fd, name = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(encode({"digest": digest(payload), "data": payload}))
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def evaluate(jobs, cache, scope, tool, execute):
    """Each label denotes one mesh primitive. Jobs sharing a material share a graph edge."""
    path = cache / (digest(scope) + ".json") if cache else None
    old = snapshot(path) if path else None
    inputs = {"tool": tool}
    packages = {}
    consumers = {}
    for label, (geometry, material_slot, appearance, policy) in jobs.items():
        key = digest(label)
        source = "input_" + key
        material = "material_" + digest(material_slot)
        # Rebinding a material also dirties this primitive if both materials already exist.
        inputs[source] = digest([geometry, policy, material])
        texture_key = digest(appearance)
        if inputs.setdefault(material, texture_key) != texture_key:
            raise ValueError("ambiguous material slot in mesh graph")
        name = "mesh_" + key
        consumers[label] = name
        packages[name] = {"directory": f"results/{name}", "dependencies": ["tool", source, material]}
    for name in inputs:
        packages[name] = {"directory": f"resources/{name}", "dependencies": []}
    if old is None:
        selected, mode = set(consumers.values()), "cold" if path else "uncached"
    else:
        changes = {k for k, v in inputs.items() if old["inputs"].get(k) != v}
        selected, mode = plan(cache, packages, changes)
        # Check the plan against content identities, including after a partial cache loss.
        if any(
            changes.intersection(packages[name]["dependencies"]) and name not in selected
            for name in consumers.values()
        ):
            selected, mode = set(consumers.values()), "full (incomplete Trame plan)"
    results = {}
    measured = []
    for label, job in jobs.items():
        if old is None or consumers[label] in selected or label not in old["results"]:
            results[label] = execute(job)
            measured.append(label)
        else:
            results[label] = old["results"][label]
    if path:
        cache.mkdir(parents=True, exist_ok=True)
        if measured or old is None or old["inputs"] != inputs:
            publish(path, {"inputs": inputs, "results": results, "graph": packages})
    return results, {"planner": mode, "validated": measured, "reused": len(jobs) - len(measured)}
