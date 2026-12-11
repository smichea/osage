#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Run the public SDK census on Grenelle and its previously qualified bridge-to-quay control."""

import argparse
import hashlib
import json
from pathlib import Path
import runpy
import struct
import subprocess
import tempfile
import tomllib
import zipfile


def sha(data):
    return hashlib.sha256(data).hexdigest()


def check(condition, message):
    if not condition:
        raise ValueError(message)


def read_gltf(data, suffix):
    if suffix == ".glb":
        magic, version, length, size, kind = struct.unpack_from("<4sIII4s", data)
        check((magic, version, length, kind) == (b"glTF", 2, len(data), b"JSON"), "invalid GLB")
        data = data[20:20 + size]
    return json.loads(data)


def native_models(assets):
    entries = {e["path"]: e for e in tomllib.loads((assets / "manifest.toml").read_text())["asset"]}
    extractor = runpy.run_path(str(Path(__file__).resolve().parents[2] / "tools/quaternius.py"))
    aliases = {(group, alias): origin for group, origin, alias in extractor["ALIASES"]}
    models = []
    for group, names in [("humans", ["Superhero_Female_FullBody.gltf", "Superhero_Male_FullBody.gltf"]),
                         ("moves", ["UAL1_Standard.glb"])]:
        rel = Path("quaternius", group)
        entry = entries[str(Path("assets", rel, names[0]))]
        archive = assets.parent / entry["made_from"]
        digest = sha(archive.read_bytes())
        check(digest == entries[entry["made_from"]]["sha256"], f"archive differs: {archive}")
        with zipfile.ZipFile(archive) as z:
            for name in names:
                path = assets / rel / name
                data = path.read_bytes()
                matched = [n for n in z.namelist() if n.endswith("/" + name) and z.read(n) == data]
                check(len(matched) == 1, f"model differs from source archive: {name}")
                gltf = read_gltf(data, path.suffix)
                bound = [n for n in gltf["nodes"] if "mesh" in n and "skin" in n]
                check(bound and gltf["skins"] and gltf["meshes"], f"no skinned models in {name}")
                dependencies = {}
                for item in gltf.get("buffers", []) + gltf.get("images", []):
                    uri = item.get("uri")
                    if uri is None:
                        continue
                    check(Path(uri).name == uri, f"unexpected asset path in {name}: {uri}")
                    raw = (path.parent / uri).read_bytes()
                    source_name = aliases.get((group, uri), uri)
                    check(any(z.read(n) == raw for n in z.namelist() if n.endswith("/" + source_name)),
                          f"external glTF content differs from archive: {uri}")
                    dependencies[uri] = sha(raw)
                clips = [c["name"] for c in gltf.get("animations", [])]
                if group == "moves":
                    check({"Walk_Loop", "Jog_Fwd_Loop"}.issubset(clips), "missing locomotion clips")
                models.append(dict(path=str(rel / name), sha256=sha(data), source_archive_sha256=digest,
                                   licence=entry["licence"], meshes=len(gltf["meshes"]), skins=len(gltf["skins"]),
                                   animations=len(clips), skinned_nodes=len(bound), dependencies=dependencies))
    return models


def census(executable, path, count):
    report = json.loads(subprocess.check_output([executable, path], timeout=75))
    actors = report["moving_pedestrians"]
    check(report["manifest_sha256"] == path.stem and report["declared_patrols"] == len(actors) == count,
          f"unexpected population for {path}")
    check(len({a["actor"] for a in actors}) == count and len({a["look"] for a in actors}) == count,
          "duplicate walker ID or appearance seed")
    check(all(a["content_uri"] == "osage:builtin/avatar" and a["content_kind"] == 1 and not a["content_sha256"]
              for a in actors), "walker content binding changed; inspect the new models")
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ["executable", "sport_manifest", "control_source_manifest", "junction_receipt", "assets"]:
        parser.add_argument(name, type=Path)
    a = parser.parse_args()
    build = runpy.run_path(str(Path(__file__).with_name("check-replication.py")))["populated_visit"]
    with tempfile.TemporaryDirectory() as tmp:
        quay, _, provenance = build(a.control_source_manifest, a.junction_receipt, Path(tmp))
        sport_census = census(a.executable.resolve(), a.sport_manifest, 0)
        quay_census = census(a.executable.resolve(), quay, 32)
    control = json.loads(a.junction_receipt.read_bytes())
    print(json.dumps(dict(sport=sport_census, quay=quay_census, control=provenance,
                          junction_admitted=control["junction_attempt"]["admitted"],
                          native_assets=native_models(a.assets.resolve())), indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
