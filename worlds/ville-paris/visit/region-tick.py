#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Release ticks to local region processes reading --region-tick-file."""
import argparse
import fcntl
import os
from pathlib import Path
import tempfile


def tick(value):
    if not value.isascii() or not value.isdecimal() or len(value) > 20 or int(value) >= 2**64:
        raise ValueError(f"invalid unsigned 64-bit tick {value!r}")
    return int(value)


def publish(path, expected, release):
    # All operator processes serialize on the same inode, including across clock replacements.
    with path.with_name(path.name + ".writer.lock").open("a+b") as guard:
        fcntl.flock(guard, fcntl.LOCK_EX)
        if path.is_symlink():
            raise ValueError("clock path is a symbolic link")
        if expected is None:
            if path.exists():
                raise ValueError("clock already exists")
        else:
            current = tick(path.read_text(encoding="ascii").removesuffix("\n"))
            if current != expected or release <= current:
                raise ValueError(f"clock at {current}, requested {expected} -> {release}")
        with tempfile.NamedTemporaryFile(dir=path.parent, prefix=path.name + ".", delete=False) as staged:
            try:
                staged.write(f"{release}\n".encode("ascii"))
                staged.flush()
                os.fsync(staged.fileno())
                os.replace(staged.name, path)
                directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
                try:
                    os.fsync(directory)
                finally:
                    os.close(directory)
            finally:
                Path(staged.name).unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    parser.add_argument("expected", help="previous tick, or 'new' to create the clock")
    parser.add_argument("release", type=tick, help="last tick the regions may execute")
    args = parser.parse_args()
    try:
        publish(args.path, None if args.expected == "new" else tick(args.expected), args.release)
    except (ValueError, OSError) as error:
        parser.exit(1, f"{error}\n")
    print(args.release)
