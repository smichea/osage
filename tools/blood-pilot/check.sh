#!/usr/bin/env bash
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

# Run the four oak controls offline. The last comparison is deliberately
# strict even when every discrepancy can be traced to trigonometry.
set -euo pipefail
cd "$(dirname "$0")/../.."
pilot="$PWD/tools/blood-pilot"
out="$PWD/bench/out/blood-pilot"
build="$out/build"
export CARGO_NET_OFFLINE=true
if [[ ! -x "$out/run" ]]; then
    echo "Install the local runner first. See tools/blood-pilot/README.md." >&2
    exit 2
fi

# A fresh package directory avoids picking up renamed or removed sources
# from a previous build. Keep only the libraries, headers and Wasm modules.
"$out/run" bash -eu <<'BLOOD'
export BLOOD_NO_VERDICT_CACHE=1
stage="$(mktemp -d /work/oak-check.XXXXXXXX)"
trap 'rm -rf -- "$stage"' EXIT
blood -V
for package in oak bark axes; do
    mkdir "$stage/$package"
    cd "$stage/$package"
    cp "/source/$package/"*.blood .
    if [[ "$package" == axes ]]; then
        sed 's/^namespace oak$/namespace axes/; /^@export/d' /source/oak/lineage.blood > lineage.blood
        sed 's/^namespace oak$/namespace axes/' /source/oak/dice.blood > dice.blood
    fi
    blood check
    blood test
    if [[ "$package" == bark ]]; then
        blood lint
    fi
    if [[ "$package" != bark ]]; then
        blood build "$package" --release --emit cdylib \
            --emit-header "../$package.h" -o "../lib$package.so"
        mv "../$package.h" "../lib$package.so" /work/
    fi
    if [[ "$package" != axes ]]; then
        blood build "$package" --release --emit cdylib \
            --target wasm32-unknown-unknown -o "../$package.wasm"
        mv "../$package.wasm" /work/
    fi
done
BLOOD

echo 'Oak leaf geometry and native Bevy layouts'
bash "$pilot/reference.sh" test
bash "$pilot/reference.sh" dump "$out/rust-data"
"$out/reference/reference" bench 9
python3 "$pilot/native.py" "$build/liboak.so" "$out/rust-data" --runs 9
node "$pilot/wasm.mjs" "$build/oak.wasm" "$out/rust-data" 9
bash "$pilot/reference.sh" compare 30

echo 'Oak bark against the web asset'
node "$pilot/bark/verify.mjs" "$build/bark.wasm"

echo 'Oak history against the Rust model'
bash "$pilot/life/compare.sh"

echo 'Oak axes with shared trigonometry'
bash "$pilot/reference.sh" axes --shared-trig
echo 'Oak axes with independent trigonometry (strict, exits 1 on any differing centre)'
exec bash "$pilot/reference.sh" axes
