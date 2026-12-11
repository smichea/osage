# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Trace full-file content reads and grid builds in a separate replay of a cook stage."""

import hashlib
import json
import runpy
import sys
from pathlib import Path
from unittest.mock import patch


def main():
    output, script = map(Path, sys.argv[1:3])
    sys.argv = sys.argv[2:]
    sys.path.insert(0, str(script.parent))
    # Imports can also use pathlib. Keep only the content formats used by these stages.
    reads = []
    grid_calls = 0
    binary, text, file_digest = Path.read_bytes, Path.read_text, hashlib.file_digest

    def record(path, method, size):
        path = Path(path)
        if path.suffix.lower() in {".bin", ".glb", ".json", ".geojson"}:
            reads.append(dict(path=str(path.resolve()), method=method, bytes=size))

    def read_bytes(path, *args, **kwargs):
        data = binary(path, *args, **kwargs)
        record(path, "read_bytes", len(data))
        return data

    def read_text(path, *args, **kwargs):
        data = text(path, *args, **kwargs)
        # read_text consumes the complete regular file, including any CRLF on disk.
        record(path, "read_text", path.stat().st_size)
        return data

    def digest(stream, *args, **kwargs):
        start = stream.tell()
        result = file_digest(stream, *args, **kwargs)
        record(stream.name, "file_digest", stream.tell() - start)
        return result

    def profile(frame, event, arg):
        nonlocal grid_calls
        if event == "call" and frame.f_code.co_name == "walk_grid" and frame.f_code.co_filename == str(script):
            grid_calls += 1

    with patch.object(Path, "read_bytes", read_bytes), patch.object(Path, "read_text", read_text), \
            patch.object(hashlib, "file_digest", digest):
        if script.name == "visit_bundle.py":
            sys.setprofile(profile)
        try:
            runpy.run_path(str(script), run_name="__main__")
        finally:
            sys.setprofile(None)
    output.write_text(json.dumps(dict(reads=reads, walk_grid_calls=grid_calls), indent=2) + "\n")


if __name__ == "__main__":
    main()
