# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Verify the selected Poly Haven inputs before converting any member of a set."""

from hashlib import sha256
from pathlib import Path
import tomllib


def verified_inputs(root, paths):
    """Return digest and original bytes for each caller-selected asset path."""
    records = tomllib.loads((root / "assets/manifest.toml").read_text()).get("asset", [])
    selected = {path: [] for path in paths}
    for record in records:
        if record.get("path") in selected:
            selected[record["path"]].append(record)

    inputs = {}
    for path, matches in selected.items():
        relative = Path(path)
        if (relative.parent.parent != Path("assets/polyhaven") or ".." in relative.parts
                or len(matches) != 1):
            raise ValueError(f"unverified Poly Haven input path or record count for {path}")
        record = matches[0]
        author = record.get("author")
        if (record.get("licence") != "CC0-1.0" or not isinstance(author, str) or not author.strip()
                or record.get("source") != f"https://polyhaven.com/a/{relative.parent.name}"):
            raise ValueError(f"unverified Poly Haven provenance for {path}")
        data = (root / path).read_bytes()
        digest = sha256(data).hexdigest()
        if digest != record.get("sha256"):
            raise ValueError(f"unverified Poly Haven digest for {path}")
        inputs[path] = digest, data
    return inputs
