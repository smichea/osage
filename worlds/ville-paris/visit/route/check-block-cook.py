#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Measure publication and transfer for a Grenelle door edit or an edited ground surface."""

import argparse
from contextlib import nullcontext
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


def native_publication(source, directories, routes):
    # The codec oracle verifies all references, including shared and nested model resources.
    sys.path.insert(0, str(source))
    try:
        inventory = runpy.run_path(str(source / "check-collision-codec.py"))["inventory"]
    finally:
        sys.path.pop(0)
    versions = []
    for directory, route in zip(directories, routes, strict=True):
        index = directory / "index.json"
        doc = json.loads(index.read_bytes())
        if doc["source_sha256"] != digest(route / "route.glb"):
            raise ValueError(f"{index} belongs to a different source scene")
        files = inventory(directory, doc)
        files["index.json"] = (index.stat().st_size, digest(index))
        versions.append(files)
    previous, current = versions
    changed = {name: size for name, (size, sha) in current.items() if previous.get(name) != (size, sha)}
    return dict(previous_files=len(previous), current_files=len(current),
                reused_files=len(current)-len(changed), new_bytes=sum(changed.values()), changed=changed)


def timed(command):
    cpu = resource.getrusage(resource.RUSAGE_CHILDREN)
    start = time.perf_counter_ns()
    result = subprocess.run([sys.executable, *command], check=True, stdout=subprocess.PIPE, text=True)
    wall = (time.perf_counter_ns() - start) / 1e6
    usage = resource.getrusage(resource.RUSAGE_CHILDREN)
    cpu_ms = (usage.ru_utime + usage.ru_stime - cpu.ru_utime - cpu.ru_stime) * 1000
    return result.stdout.strip(), dict(wall_ms=round(wall, 3), cpu_ms=round(cpu_ms, 3))


def cook(cooker, route, folder, site, known):
    before = scan(folder)
    stdout, timing = timed([cooker, route, folder])
    after = scan(folder)
    manifest = Path(stdout)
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
        "manifest": manifest.stem, **timing,
        "written": written, "written_payload_bytes": sum(written.values()),
        "new_paths": added, "transfer": transferred, "http_body_bytes": sum(transferred.values()),
        "active_bundle_bytes": sum(after[name][1] for name in roles.values()),
        "accumulated_store_bytes": sum(size for _, size in after.values()), "role_paths": roles,
    }


def upstream_commands(source, route, raw):
    scripts = source / "visit/route"
    return {
        "assembly": [scripts / "build_route.py", route, raw["facade"], raw["poses"], raw["fixture"],
                     raw["bridge"].parent, raw["heights"]],
        "contact": [scripts / "pack_contact.py", route],
    }


def trace_source_cook(source, scratch, raw, original_door, inventory):
    # A fresh replay keeps Python instrumentation out of the published timing samples.
    route, folder = scratch / "trace-route", scratch / "trace-store"
    stages = upstream_commands(source, route, raw)
    cooker, door = scratch / "visit_bundle.py", scratch / "visit/door.json"
    shutil.copyfile(original_door, door)
    phases = ("initial", "door_edit", "unchanged")
    for phase in phases:
        stages[phase] = [cooker, route, folder]
    trace = {}
    for stage, command in stages.items():
        if stage == "door_edit":
            author_edit(door)
        report = scratch / f"reads-{stage}.json"
        stdout, _ = timed([source / "visit/route/cook_trace.py", report, *command])
        row = json.loads(report.read_bytes())
        if stage in phases:
            assert Path(stdout).stem == inventory[stage]["manifest"]
        for read in row["reads"]:
            path = Path(read["path"])
            read["path"] = str(path.relative_to(scratch)) if path.is_relative_to(scratch) else str(path)
        row["payload_read_bytes"] = sum(r["bytes"] for r in row["reads"])
        trace[stage] = row
    return trace


def run(args):
    source = args.source / "worlds/ville-paris"
    args.output.parent.mkdir(parents=True, exist_ok=True)
    source_files = {"visit_bundle.py": source / "visit_bundle.py", "visit/door.json": source / "visit/door.json"}
    route_inputs = ("route.glb", "contact.json", "route-path.json")
    routes = {name: args.route / name for name in route_inputs} if args.route else {}
    raw = {}
    if args.rebuild_from:
        facade, heights = args.rebuild_from
        raw = {"facade": facade / "facade.glb", "poses": facade / "eval-poses.json",
               "fixture": source / "fixtures/bir-hakeim.glb", "heights": heights,
               "bridge": source / "visit/reference/bridge.geojson", "block": source / "visit/reference/block.geojson"}
    receipt = {"scene": "grenelle-ground", "machine": platform.node(), "kernel": platform.release(),
               "python": platform.python_version(),
               "source_base_commit": subprocess.check_output(["git", "-C", args.source, "rev-parse", "HEAD"], text=True).strip(),
               "input_hashes": {name: digest(path) for name, path in (source_files | routes | raw).items()},
               "edit": {"field": "parts[2].rgb[0]", "from": 39, "to": 99},
               "cache": "Each triplet starts with an empty output and an empty HTTP object cache. OS page cache retained.",
               "timing": "Subprocess wall and CPU time for visit_bundle.py. Already-exported geometry, route and contact inputs.",
               "bytes": "Logical payloads for newly created or inode-replaced files. HTTP GET body bytes exclude headers.",
               "historical_manual_repair_hours": None, "trials": []}
    module = runpy.run_path(str(source / "serve-visit.py"))

    class QuietHandler(module["Handler"]):
        def log_message(self, fmt, *values):
            pass

    if args.rebuild_from:
        receipt["upstream"] = {"inputs": {k: str(p) for k, p in raw.items()}, "trials": []}
        receipt["timing"] = "Subprocess wall and CPU time per stage. Sum the initial three stages for the source cook."
    if args.geometry_variant:
        receipt["edit"] = {"edited_input_hashes": {name: digest(args.geometry_variant / name) for name in route_inputs}}
        receipt["cache"] = "Geometry edit and repeat reuse the initial store and HTTP cache. Fresh control starts empty."
    if args.page_directories:
        receipt["native_pages"] = native_publication(source, args.page_directories,
                                                     (args.route, args.geometry_variant))
    if args.keep_work:
        args.keep_work.mkdir(parents=True, exist_ok=False)
        workspace = nullcontext(args.keep_work)
    else:
        workspace = tempfile.TemporaryDirectory(dir=args.output.parent)
    with workspace as tmp, ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler) as server:
        scratch = Path(tmp)
        route = scratch / "input"
        if routes:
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
                if args.rebuild_from:
                    route = scratch / f"route-{i}"
                    stages = upstream_commands(source, route, raw)
                    receipt["upstream"]["trials"].append({name: timed(command)[1] for name, command in stages.items()})
                    hashes = {name: digest(route / name) for name in route_inputs}
                    if i == 0:
                        receipt["upstream"]["output_hashes"] = hashes
                    assert hashes == receipt["upstream"]["output_hashes"]
                folder = scratch / str(i)
                server.content_dir = folder
                known = set()
                door = scratch / "visit/door.json"
                shutil.copyfile(source_files["visit/door.json"], door)
                rows = {}
                phases = ("initial", "door_edit", "unchanged") if args.rebuild_from else ("initial", "unchanged", "door_edit")
                if args.geometry_variant:
                    phases = ("initial", "geometry_edit", "unchanged", "fresh")
                for phase in phases:
                    if phase == "door_edit":
                        author_edit(door)
                    phase_route = args.geometry_variant if args.geometry_variant and phase != "initial" else route
                    if phase == "fresh":
                        server.content_dir = scratch / f"fresh-{i}"
                        known = set()
                    rows[phase] = cook(scratch / "visit_bundle.py", phase_route, server.content_dir, site, known)
                first, same = rows["initial"], rows["unchanged"]
                changed = rows["geometry_edit" if args.geometry_variant else "door_edit"]
                baseline = changed if args.rebuild_from or args.geometry_variant else first
                assert baseline["role_paths"] == same["role_paths"] and not same["transfer"]
                assert not same["written"]
                different = [k for k, name in changed["role_paths"].items() if first["role_paths"][k] != name]
                assert set(changed["transfer"]) == {changed["role_paths"][k] for k in different}
                assert first["written"] == first["transfer"]
                assert changed["written"] == changed["transfer"]
                assert all((folder / name).is_file() for name in first["role_paths"].values())
                if args.geometry_variant:
                    if args.unchanged_walk_grid:
                        assert set(different) == {"visual", "contact", "route", "manifest"}, different
                    else:
                        assert "walkHeights" in different
                    assert rows["fresh"]["role_paths"] == changed["role_paths"]
                    assert rows["fresh"]["written"] == rows["fresh"]["transfer"]
                else:
                    assert sorted(different) == ["door", "manifest"]
                    a = json.loads((folder / first["role_paths"]["door"]).read_bytes())
                    b = json.loads((folder / changed["role_paths"]["door"]).read_bytes())
                    a["parts"][2]["rgb"][0] = 99
                    assert a == b
                    receipt["edit"]["id"] = b["id"]
                    receipt["edit"]["source_after_sha256"] = digest(door)
                if i == 0:
                    receipt["inventory"] = {key: {k: v for k, v in val.items() if k not in ("wall_ms", "cpu_ms")}
                                            for key, val in rows.items()}
                else:
                    for key, val in rows.items():
                        assert {k: v for k, v in val.items() if k not in ("wall_ms", "cpu_ms")} == receipt["inventory"][key]
                receipt["trials"].append({key: {k: val[k] for k in ("wall_ms", "cpu_ms")} for key, val in rows.items()})
            if args.rebuild_from:
                receipt["upstream"]["trace"] = trace_source_cook(source, scratch, raw, source_files["visit/door.json"],
                                                                  receipt["inventory"])
        finally:
            server.shutdown()
            worker.join()
    receipt["median_wall_ms"] = {k: statistics.median(row[k]["wall_ms"] for row in receipt["trials"])
                                 for k in receipt["trials"][0]}
    if args.rebuild_from:
        paired = zip(receipt["upstream"]["trials"], receipt["trials"], strict=True)
        receipt["upstream"]["median_initial_pipeline_wall_ms"] = round(statistics.median(
            upstream["assembly"]["wall_ms"] + upstream["contact"]["wall_ms"] + bundle["initial"]["wall_ms"]
            for upstream, bundle in paired), 3)
    args.output.write_text(json.dumps(receipt, indent=2) + "\n")
    return receipt


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path("."))
    parser.add_argument("--page-directories", nargs=2, type=Path, metavar=("PREVIOUS", "EDITED"),
                        help="Compare the verified native pages reachable from two geometry revisions")
    parser.add_argument("--unchanged-walk-grid", action="store_true",
                        help="Require a geometry edit to change only the visual, contact, route and manifest")
    inputs = parser.add_mutually_exclusive_group(required=True)
    inputs.add_argument("--route", type=Path, help="already exported route directory")
    parser.add_argument("--geometry-variant", type=Path, help="edited export with a changed walk surface, paired with --route")
    inputs.add_argument("--rebuild-from", type=Path, nargs=2, metavar=("FACADE_DIR", "HEIGHTS_JSON"),
                        help="assemble route and export contact from staged local sources before each initial cook")
    parser.add_argument("--keep-work", type=Path, help="retain all inputs and generations in a new directory")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--trials", type=int, default=5)
    args = parser.parse_args()
    if args.page_directories and not args.geometry_variant:
        parser.error("--page-directories requires --geometry-variant")
    if args.unchanged_walk_grid and not args.geometry_variant:
        parser.error("--unchanged-walk-grid requires --geometry-variant")
    if args.geometry_variant and not args.route:
        parser.error("--geometry-variant requires an original exported --route")
    if args.trials < 1:
        parser.error("supply at least one triplet")
    args.source, args.output = args.source.resolve(), args.output.resolve()
    if args.route:
        args.route = args.route.resolve()
    if args.geometry_variant:
        args.geometry_variant = args.geometry_variant.resolve()
    if args.rebuild_from:
        args.rebuild_from = [p.resolve() for p in args.rebuild_from]
    if args.keep_work:
        args.keep_work = args.keep_work.resolve()
    print(json.dumps(run(args)["median_wall_ms"]))
