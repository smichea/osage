#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare a new Grenelle bundle, an unchanged rebuild and a single visible door edit."""

import argparse
import hashlib
import json
from pathlib import Path
import platform
import resource
import runpy
import shutil
import statistics
import subprocess
import sys
import tempfile
from http.server import ThreadingHTTPServer
from threading import Thread
import time
from urllib.request import urlopen


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def author_edit(path):
    # Change one channel of the first moving panel; retain the original source formatting.
    raw = path.read_bytes()
    old = b'"rgb": [39, 102, 93]'
    new = b'"rgb": [99, 102, 93]'
    if raw.count(old) != 1:
        raise ValueError("The source door no longer has the reference panel colour")
    edited = raw.replace(old, new)
    original, variant = json.loads(raw), json.loads(edited)
    assert original["parts"][2]["leaf"]
    original["parts"][2]["rgb"][0] = 99
    assert original == variant
    path.write_bytes(edited)


def scan(folder):
    return {p.relative_to(folder).as_posix(): (p.stat().st_ino, p.stat().st_size)
            for p in sorted(folder.rglob("*")) if p.is_file()}


def transfer(site, folder, manifest, known):
    paths = [manifest.relative_to(folder).as_posix()]
    doc = json.loads(manifest.read_bytes())
    paths.extend(entry["path"] for entry in doc["files"].values())
    result = {}
    for name in paths:
        if name in known:
            continue
        with urlopen(site + "/" + name, timeout=5) as reply:
            payload = reply.read()
        assert hashlib.sha256(payload).hexdigest() == Path(name).stem
        result[name] = len(payload)
        known.add(name)
    return result


def cook(cooker, route, folder, site, known):
    before = scan(folder)
    cpu = resource.getrusage(resource.RUSAGE_CHILDREN)
    start = time.perf_counter_ns()
    command = subprocess.run([sys.executable, cooker, route, folder], check=True, text=True, capture_output=True)
    wall = (time.perf_counter_ns() - start) / 1e6
    usage = resource.getrusage(resource.RUSAGE_CHILDREN)
    cpu_ms = (usage.ru_utime + usage.ru_stime - cpu.ru_utime - cpu.ru_stime) * 1000
    after = scan(folder)
    manifest = Path(command.stdout.strip())
    assert manifest.stem == digest(manifest)
    roles = {role: entry["path"] for role, entry in json.loads(manifest.read_bytes())["files"].items()}
    roles["manifest"] = manifest.relative_to(folder).as_posix()
    for name in roles.values():
        assert digest(folder / name) == Path(name).stem
    written = {name: size for name, (ino, size) in after.items()
               if name not in before or before[name][0] != ino}
    added = {name: size for name, (_, size) in after.items() if name not in before}
    transferred = transfer(site, folder, manifest, known)
    return {
        "manifest": manifest.stem, "wall_ms": round(wall, 3), "cpu_ms": round(cpu_ms, 3),
        "written": written, "written_payload_bytes": sum(written.values()),
        "new_paths": added, "transfer": transferred, "http_body_bytes": sum(transferred.values()),
        "active_bundle_bytes": sum(after[name][1] for name in roles.values()),
        "accumulated_store_bytes": sum(size for _, size in after.values()), "role_paths": roles,
    }


def run(args):
    source = args.source / "worlds/ville-paris"
    args.output.parent.mkdir(parents=True, exist_ok=True)
    source_files = {"visit_bundle.py": source / "visit_bundle.py", "visit/door.json": source / "visit/door.json"}
    routes = {name: args.route / name for name in ("route.glb", "contact.json", "route-path.json")}
    receipt = {"scene": "grenelle-ground", "machine": platform.node(), "kernel": platform.release(),
               "python": platform.python_version(),
               "source_base_commit": subprocess.check_output(["git", "-C", args.source, "rev-parse", "HEAD"], text=True).strip(),
               "input_hashes": {name: digest(path) for name, path in (source_files | routes).items()},
               "edit": {"field": "parts[2].rgb[0]", "from": 39, "to": 99},
               "cache": "Each triplet starts with an empty output and an empty HTTP object cache. OS page cache retained.",
               "timing": "Subprocess wall and CPU time for visit_bundle.py. Already-exported geometry, route and contact inputs.",
               "bytes": "Logical payloads for newly created or inode-replaced files. HTTP GET body bytes exclude headers.",
               "historical_manual_repair_hours": None, "trials": []}
    module = runpy.run_path(str(source / "serve-visit.py"))

    class QuietHandler(module["Handler"]):
        def log_message(self, fmt, *values):
            pass

    with tempfile.TemporaryDirectory(dir=args.output.parent) as tmp, ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler) as server:
        scratch = Path(tmp)
        route = scratch / "input"
        route.mkdir()
        for name, path in routes.items():
            shutil.copyfile(path, route / name)
        (scratch / "visit").mkdir()
        for name, path in source_files.items():
            shutil.copyfile(path, scratch / name)
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        site = f"http://127.0.0.1:{server.server_port}"
        try:
            for i in range(args.trials):
                folder = scratch / str(i)
                server.content_dir = folder
                known = set()
                door = scratch / "visit/door.json"
                shutil.copyfile(source_files["visit/door.json"], door)
                rows = {}
                for phase in ("initial", "unchanged", "door_edit"):
                    if phase == "door_edit":
                        author_edit(door)
                    rows[phase] = cook(scratch / "visit_bundle.py", route, folder, site, known)
                first, same, changed = (rows[k] for k in ("initial", "unchanged", "door_edit"))
                assert first["role_paths"] == same["role_paths"] and not same["transfer"]
                different = [k for k, name in changed["role_paths"].items() if first["role_paths"][k] != name]
                assert sorted(different) == ["door", "manifest"]
                assert set(changed["transfer"]) == {changed["role_paths"][k] for k in different}
                assert all((folder / name).is_file() for name in first["role_paths"].values())
                a = json.loads((folder / first["role_paths"]["door"]).read_bytes())
                b = json.loads((folder / changed["role_paths"]["door"]).read_bytes())
                a["parts"][2]["rgb"][0] = 99
                assert a == b
                if i == 0:
                    receipt["inventory"] = {key: {k: v for k, v in val.items() if k not in ("wall_ms", "cpu_ms")}
                                            for key, val in rows.items()}
                else:
                    for key, val in rows.items():
                        assert {k: v for k, v in val.items() if k not in ("wall_ms", "cpu_ms")} == receipt["inventory"][key]
                receipt["trials"].append({key: {k: val[k] for k in ("wall_ms", "cpu_ms")} for key, val in rows.items()})
        finally:
            server.shutdown()
            worker.join()
    receipt["median_wall_ms"] = {k: statistics.median(row[k]["wall_ms"] for row in receipt["trials"])
                                 for k in ("initial", "unchanged", "door_edit")}
    args.output.write_text(json.dumps(receipt, indent=2) + "\n")
    return receipt


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path("."))
    parser.add_argument("--route", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--trials", type=int, default=5)
    args = parser.parse_args()
    if args.trials < 1:
        parser.error("supply at least one triplet")
    args.source, args.route, args.output = args.source.resolve(), args.route.resolve(), args.output.resolve()
    print(json.dumps(run(args)["median_wall_ms"]))
