#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Extend a Grenelle manifest with the installed, licensed Quaternius walker assets."""

import argparse
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import tempfile
import tomllib
import zipfile

from visit_bundle import atomic_write, encoded
from walker_skin import validate_bindings, validate_geometry, validate_skin


def build(source, assets, out, *, lod=False):
    def publish(data, ext):
        digest = hashlib.sha256(data).hexdigest()
        path = f"objects/{digest}.{ext}"
        atomic_write(out / path, data)
        return dict(path=path, bytes=len(data), sha256=digest)

    data = source.read_bytes()
    if hashlib.sha256(data).hexdigest() != source.stem:
        raise ValueError("unexpected source manifest digest")
    manifest = json.loads(data)
    files = manifest["files"]
    for item in list(files.values()):
        p = Path(item["path"])
        if p.parent != Path("objects") or p.stem != item["sha256"]:
            raise ValueError("unexpected object path")
        if publish((source.parent.parent / p).read_bytes(), p.suffix[1:]) != item:
            raise ValueError(f"divergent source object {p}")
    entries = {r["path"]: r for r in tomllib.loads((assets / "manifest.toml").read_text())["asset"]}
    extractor = runpy.run_path(str(Path(__file__).resolve().parents[2] / "tools/quaternius.py"))
    aliases = {(folder, alias): original for folder, original, alias in extractor["ALIASES"]}
    bodies = [f"humans/Superhero_{sex}_FullBody.gltf" for sex in ["Male", "Female"]]
    hair = [f"hair/Hair_{style}.gltf" for style in ["Buzzed", "BuzzedFemale", "SimpleParted", "Long", "Buns"]]
    light = ["humans/T_Superhero_Male_Ligh.png", "humans/T_Superhero_Female_Light_BaseColor.png"]
    moves = "moves/UAL1_Standard.glb"
    names = list(bodies + hair + light + [moves])
    objects, sources, archives = {}, {}, {}
    models, skins = {}, {}
    try:
        for name in names:
            if name in objects:
                continue
            path = assets / "quaternius" / name
            raw = path.read_bytes()
            entry = entries["assets/quaternius/" + name]
            origin = entry["made_from"]
            if origin not in archives:
                archive = assets.parent / origin
                sha = hashlib.sha256(archive.read_bytes()).hexdigest()
                if sha != entries[origin]["sha256"]:
                    raise ValueError(f"unverified archive {origin}")
                archives[origin] = zipfile.ZipFile(archive)
                sources[origin] = dict(sha256=sha, author=entry["author"], source=entry["source"], licence=entry["licence"])
            z = archives[origin]
            source_name = aliases.get((path.parent.name, path.name), path.name)
            if not any(z.read(n) == raw for n in z.namelist() if n.endswith("/" + source_name)):
                raise ValueError(f"{name} differs from its source archive")
            if path.suffix == ".gltf":
                doc = json.loads(raw)
                for item in doc.get("buffers", []) + doc.get("images", []):
                    uri = item["uri"]
                    if Path(uri).name != uri:
                        raise ValueError(f"unexpected external resource {uri}")
                    names.append(str(Path(name).parent / uri))
                buffer, = doc["buffers"]
                models.setdefault(str(Path(name).parent / buffer["uri"]), []).append((name, doc))
            for model, doc in models.get(name, []):
                try:
                    skins[model] = validate_skin(doc, raw)
                    validate_geometry(doc, raw, hair=model in hair)
                except (KeyError, TypeError, ValueError) as error:
                    raise ValueError(f"invalid district skin {model}: {error}") from error
            key = "district/" + name
            files[key] = publish(raw, {".gltf":"json", ".glb":"glb"}.get(path.suffix, "bin"))
            objects[name] = key
    finally:
        for z in archives.values():
            z.close()
    validate_bindings(skins, bodies, hair)
    catalog = dict(version=1,bodies=bodies,hair=hair,light=light,moves=moves,objects=objects,sources=sources)
    if lod:
        with tempfile.TemporaryDirectory() as scratch:
            names = bodies + hair
            script = Path(__file__).with_name("cluster-walker-lod.mjs")
            audit = json.loads(subprocess.check_output(["node", script, assets, scratch, *names]))
            for name, digest in audit["inputs"].items():
                if digest != files[objects[name]]["sha256"]:
                    raise ValueError(f"LOD cook read a different source object: {name}")
            models = {}
            for name in names:
                model = audit["models"][name]
                role = "district/lod/" + name
                data = (Path(scratch) / model["basename"]).read_bytes()
                files[role] = publish(data, "bin")
                primitives = [{k: row[k] for k in ("mesh", "primitive", "start", "count", "vertices")}
                              for row in model["primitives"]]
                if sum(p["count"] for p in primitives) * 4 != len(data):
                    raise ValueError(f"LOD index buffer length mismatch: {name}")
                models[name] = dict(indices=role, primitives=primitives)
            catalog["lod"] = dict(version=1, errorM=audit["errorM"], models=models,
                                  proof="district/lod/proof")
            files["district/lod/proof"] = publish(encoded(audit), "json")
    files["districtWalkers"] = publish(encoded(catalog), "json")
    raw = encoded(manifest)
    path = out / "manifests" / (hashlib.sha256(raw).hexdigest() + ".json")
    atomic_write(path, raw)
    return path


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for label in ("source_manifest", "assets", "output"):
        parser.add_argument(label, type=Path)
    parser.add_argument("--lod", action="store_true", help="cook optional skinned geometry for far views")
    args = parser.parse_args()
    print(build(args.source_manifest, args.assets, args.output, lod=args.lod))
