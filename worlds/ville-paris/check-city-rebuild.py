# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare Passy material edits with fresh public stores and an archived two-sky inventory."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def snapshot(store):
    files = {}
    for path in store.rglob("*"):
        if path.is_symlink():
            raise ValueError(f"unexpected link {path}")
        if path.is_dir():
            continue
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        if path.stem != digest:
            raise ValueError(f"incorrect digest for {path}")
        stat = path.stat()
        files[path.relative_to(store)] = (stat.st_ino, stat.st_mtime_ns, stat.st_size)
    return files


def cook(visit, store, seed, *flags):
    command = [sys.executable, Path(__file__).with_name("city_inventory.py"), visit, store, *flags]
    report = json.loads(subprocess.check_output(command, env=dict(os.environ, PYTHONHASHSEED=str(seed))))
    path = Path(report["path"])
    if path.parent != store or path.suffix != ".json" or not path.is_file():
        raise ValueError(f"unexpected output {path}")
    return path


def check(visit, archive, root):
    states = [(3, False), (3, True), (5, True), (5, False)]
    references = {}
    receipt = {}
    common = ["--passy-shore", "--passy-walk", "--skyline-cells", "--asphalt"]
    for number, (quality, clouds) in enumerate(states):
        store = root/f"cold-{number}"
        sky = "--overcast" if clouds else "--daylight"
        path = cook(visit, store, number+1, *common, "--albedo-q", str(quality), sky)
        files = snapshot(store)
        if number == 1:
            if path.name != archive.name or path.read_bytes() != archive.read_bytes():
                raise ValueError("two-sky inventory differs from pinned archive")
            for name in files:
                if (archive.parent/name).read_bytes() != (store/name).read_bytes():
                    raise ValueError(f"archived file differs at {name}")
        references[number] = path, set(files)
        receipt[f"q{quality}_{sky[2:]}"] = dict(inventory=path.stem, files=len(files),
                                           bytes=sum(row[2] for row in files.values()))
    if len({path.name for path, _ in references.values()}) != len(states):
        raise ValueError("missing material variant")

    for order, sequence in enumerate(((1, 2, 3, 0), (3, 2, 1, 0))):
        current = 0
        reference, expected = references[current]
        store = root/f"edit-{order}"
        path = cook(visit, store, 10+order, *common, "--daylight")
        before = snapshot(store)
        if path.name != reference.name or before.keys() != expected:
            raise ValueError("clear store differs before editing")
        added = []
        for step, target in enumerate(sequence):
            quality, clouds = states[target]
            if states[current][0] == quality:
                flags = ["--refresh-daylight", path, "--overcast" if clouds else "--daylight"]
            else:
                flags = ["--refresh-asphalt", path, "--albedo-q", str(quality)]
            path = cook(visit, store, 100+10*order+step, *flags)
            reference, names = references[target]
            expected = expected | names
            actual = snapshot(store)
            if path.name != reference.name or actual.keys() != expected:
                raise ValueError(f"wrong inventory or files after {current} to {target}: "
                                 f"{path.name}, {actual.keys() ^ expected}")
            for name, metadata in before.items():
                if actual[name] != metadata:
                    raise ValueError(f"rewrote {name}")
            added.append(len(actual)-len(before))
            before, current = actual, target
        if added != [2, 2, 1, 0]:
            raise ValueError(f"unexpected file counts {added}")
        receipt["sky_first" if order == 0 else "road_first"] = dict(
            added=added, retained=len(before), restored=path.stem)
    return receipt


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("visit", type=Path)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        print(json.dumps(check(args.visit, args.archive, Path(tmp)), indent=2))
