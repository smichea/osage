#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Publish the native mapped district under immutable filenames for browser readers."""

import argparse
import hashlib
import json
import re
from pathlib import Path

from paging_coarse import pack_coarse, unpack_coarse
from visit_bundle import immutable


def references(value):
    if isinstance(value, dict):
        if "file" in value:
            yield value
        for child in value.values():
            yield from references(child)
    elif isinstance(value, list):
        for child in value:
            yield from references(child)


def publish(source, output):
    original = (source / "index.json").read_bytes()
    index = json.loads(original)
    if index["format"] != "ville-paris/pages/4":
        raise ValueError("expected a native v4 page index")
    parent = index["parent"]
    wire = original
    for ref in references(index):
        name, digest, size = ref["file"], ref["sha256"], ref["bytes"]
        if not re.fullmatch(r"[0-9a-f]{64}\.[a-z0-9]+", name) or not name.startswith(
            digest + "."
        ):
            raise ValueError(f"malformed content address {name}")
        data = (source / name).read_bytes()
        if len(data) != size or hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f"content mismatch for {name}")
        if ref is parent and data[:4] in (b"OVC2", b"OVCU"):
            data = pack_coarse(unpack_coarse(data), "ovc1")
            digest = hashlib.sha256(data).hexdigest()
            parent.update(file=digest + ".coarse", sha256=digest, bytes=len(data))
            wire = json.dumps(index, separators=(",", ":"), allow_nan=False).encode()
        result = immutable(output.parent, output.name, Path(name).suffix, data)
        assert result["sha256"] == digest
    pin = immutable(output.parent, output.name, ".json", wire)
    return {
        "index": Path(pin["path"]).name,
        "bytes": len(wire),
        "source_sha256": index["source_sha256"],
        "native_index_sha256": hashlib.sha256(original).hexdigest(),
        "tiles": len(index["tiles"]),
    }


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("pages", type=Path)
    cli.add_argument("output", type=Path)
    args = cli.parse_args()
    print(json.dumps(publish(args.pages.resolve(), args.output.resolve()), indent=2))
