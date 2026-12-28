#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Build the shared Paris visit's optional browser dependency module from local packages."""

import argparse
import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

# Include the SDK hooks used by the route's live protocol probes. They must share
# Session and World constructors with the real visitor that those probes observe.
SDK_EXPORTS = (
    "components", "connect", "DELEGATE_AGENT", "frame", "FrameReader", "hello",
    "RefusedError", "Session", "types", "v0", "withIdentity", "World",
)
PROTOBUF_EXPORTS = ("create", "createFileRegistry", "fromBinary", "toBinary")


def build(built, output):
    packages = (
        (SDK_EXPORTS, built / "packages/sdk-ts/dist/index.js"),
        (PROTOBUF_EXPORTS, built / "node_modules/@bufbuild/protobuf/dist/esm/index.js"),
    )
    bundler = built / "node_modules/.bin/rolldown"
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as temp:
        stage = Path(temp)
        entry = stage / "entry.mjs"
        entry.write_text("".join(
            f"export {{ {', '.join(names)} }} from {json.dumps(str(path.resolve(strict=True)))};\n"
            for names, path in packages
        ))
        bundle = stage / "visit-dependencies.mjs"
        subprocess.run([bundler, entry, "--platform", "browser", "--format", "esm",
                        "--file", bundle], cwd=built, check=True)
        # A data: URL has no base for additional imports. This also catches a
        # misconfigured resolver leaving a package or other external URL behind.
        check = """import {readFileSync} from 'node:fs';
const [file, names] = process.argv.slice(1);
const module = await import('data:text/javascript;base64,' + readFileSync(file).toString('base64'));
for (const name of JSON.parse(names)) {
    if (module[name] === undefined) throw Error('missing route export ' + name);
}"""
        subprocess.run(["node", "--input-type=module", "-e", check, bundle,
                        json.dumps(SDK_EXPORTS + PROTOBUF_EXPORTS)], check=True)
        bundle.replace(output)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("built_root", type=Path)
    cli.add_argument("output", type=Path)
    args = cli.parse_args()
    build(args.built_root.resolve(), args.output.resolve())
