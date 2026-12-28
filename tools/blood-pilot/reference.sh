#!/usr/bin/env bash
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

# Use the existing workspace lock and offline dependency cache. For a warm
# build OSAGE_BEVY_RLIB may point to a compatible release Bevy 3D artifact.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
out="$root/bench/out/blood-pilot/reference"
mkdir -p "$out"
tmp="$(mktemp -d "$out/build.XXXXXXXX")"
trap 'rm -rf -- "$tmp"' EXIT
export TMPDIR="$tmp" CARGO_BUILD_JOBS=2 CARGO_NET_OFFLINE=true

case "${1:-}" in
    test|build|dump|bench|compare|axes) ;;
    *) echo "usage: $0 test | build | dump DIR | bench RUNS | compare RUNS | axes" >&2; exit 2 ;;
esac

build() (
    cd "$root"
    local bevy="${OSAGE_BEVY_RLIB:-}"
    if [[ -z "$bevy" ]]; then
        # Ask Cargo for the actual dependency file rather than guessing its hash.
        cargo build --locked --offline --release -p osage-procedural \
            --target-dir "$out/cargo" --message-format=json-render-diagnostics > "$tmp/build.jsonl"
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
    # Compile the local crates from their current sources. Only the asset's
    # geometry feature is needed. The world history never enters the pilot.
    rustc --edition 2024 -C opt-level=3 --crate-type rlib --crate-name osage_geometry \
        crates/osage-geometry/src/lib.rs -o "$tmp/libosage_geometry.rlib"
    flags+=(--extern "osage_geometry=$tmp/libosage_geometry.rlib")
    rustc "${flags[@]}" --crate-type rlib --crate-name osage_procedural \
        crates/osage-procedural/src/lib.rs -o "$tmp/libosage_procedural.rlib"
    local oak=(--crate-name osage_asset_oak --cfg 'feature="geometry"' \
        --extern "osage_procedural=$tmp/libosage_procedural.rlib" assets/procedural/oak/src/lib.rs)
    if [[ "$1" == test ]]; then
        rustc "${flags[@]}" "${oak[@]}" --test -o "$tmp/oak-tests"
        "$tmp/oak-tests" --nocapture --test-threads=2
        return
    fi
    rustc "${flags[@]}" "${oak[@]}" --crate-type rlib -o "$tmp/libosage_asset_oak.rlib"
    if [[ "$1" == axes ]]; then
        rustc "${flags[@]}" --extern "osage_asset_oak=$tmp/libosage_asset_oak.rlib" \
            -L "native=$out/../build" tools/blood-pilot/axes/check.rs -o "$tmp/axes"
        shift
        LD_LIBRARY_PATH="$out/../build${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" "$tmp/axes" "$@"
        return
    fi
    if [[ "$1" == compare ]]; then
        flags+=(--cfg blood_host -L "native=$out/../build")
    fi
    rustc "${flags[@]}" --extern "osage_asset_oak=$tmp/libosage_asset_oak.rlib" \
        tools/blood-pilot/reference.rs -o "$tmp/reference"
    if [[ "$1" == compare ]]; then
        LD_LIBRARY_PATH="$out/../build${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" "$tmp/reference" compare "$2"
    else
        mv -f "$tmp/reference" "$out/reference"
    fi
)

build "$@"
if [[ "$1" == dump || "$1" == bench ]]; then
    "$out/reference" "$@"
fi
