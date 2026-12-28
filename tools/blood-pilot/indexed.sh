#!/usr/bin/env bash
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

# Read an existing reference.sh dump. Never regenerate the baseline here.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
out="$root/bench/out/blood-pilot/indexed"
case "${1:-}:$#" in
    build:1|check:2|bench:3) ;;
    *) echo "usage: $0 build | check FROZEN_DIR | bench FROZEN_DIR RUNS" >&2; exit 2 ;;
esac
mkdir -p "$out"
tmp="$(mktemp -d "$out/build.XXXXXXXX")"
trap 'rm -rf -- "$tmp"' EXIT
export TMPDIR="$tmp" CARGO_BUILD_JOBS=2 CARGO_NET_OFFLINE=true

build() (
    cd "$root"
    local bevy="${OSAGE_BEVY_RLIB:-}"
    if [[ -z "$bevy" ]]; then
        # Match reference.sh's offline Bevy build and reuse its Cargo cache.
        cargo build --locked --offline --release -p osage-procedural \
            --target-dir "$out/../reference/cargo" --message-format=json-render-diagnostics > "$tmp/build.jsonl"
        bevy="$(python3 - "$tmp/build.jsonl" <<'PY'
import json, sys
with open(sys.argv[1]) as log:
    for row in map(json.loads, log):
        if row.get('reason') == 'compiler-artifact' and row['target']['name'] == 'bevy':
            print(next(path for path in row['filenames'] if path.endswith('.rlib')))
            break
    else:
        raise SystemExit('Missing Bevy library')
PY
)"
    fi
    local flags=(--edition 2024 -C opt-level=3 -L "dependency=$(dirname "$bevy")" -L "dependency=$tmp"
        --extern "bevy=$bevy")
    rustc --edition 2024 -C opt-level=3 --crate-type rlib --crate-name osage_geometry \
        crates/osage-geometry/src/lib.rs -o "$tmp/libosage_geometry.rlib"
    flags+=(--extern "osage_geometry=$tmp/libosage_geometry.rlib")
    rustc "${flags[@]}" --crate-type rlib --crate-name osage_procedural \
        crates/osage-procedural/src/lib.rs -o "$tmp/libosage_procedural.rlib"
    flags+=(--extern "osage_procedural=$tmp/libosage_procedural.rlib")
    rustc "${flags[@]}" --crate-type rlib --crate-name osage_asset_oak --cfg 'feature="geometry"' \
        assets/procedural/oak/src/lib.rs -o "$tmp/libosage_asset_oak.rlib"
    rustc "${flags[@]}" --extern "osage_asset_oak=$tmp/libosage_asset_oak.rlib" \
        tools/blood-pilot/indexed.rs -o "$tmp/indexed"
    mv -f "$tmp/indexed" "$out/indexed"
)

build
if [[ "$1" != build ]]; then
    "$out/indexed" "$@"
fi
