#!/usr/bin/env bash
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
set -euo pipefail
cd "$(dirname "$0")/../../.."
pilot="$PWD/bench/out/blood-pilot"
"$pilot/run" bash -ec '
    mkdir -p life
    cd life
    cp /source/life/*.blood .
    blood check
    BLOOD_NO_VERDICT_CACHE=1 blood test --release
    blood build life --release --emit cdylib --emit-header ../life.h -o ../liblife.so
'
tmp="$(mktemp -d "$pilot/build/life-rust.XXXXXXXX")"
trap 'rm -rf -- "$tmp"' EXIT
export TMPDIR="$tmp"
flags=(--edition 2024 -C opt-level=2 -L "dependency=$tmp")
rustc "${flags[@]}" --crate-type rlib --crate-name osage_run crates/osage-run/src/lib.rs -o "$tmp/libosage_run.rlib"
flags+=(--extern "osage_run=$tmp/libosage_run.rlib")
oak=(--crate-name osage_asset_oak --cfg 'feature="history"' assets/procedural/oak/src/lib.rs)
rustc "${flags[@]}" "${oak[@]}" --test -o "$tmp/history-tests"
"$tmp/history-tests" --test-threads=1
rustc "${flags[@]}" "${oak[@]}" --crate-type rlib -o "$tmp/libosage_asset_oak.rlib"
rustc "${flags[@]}" --extern "osage_asset_oak=$tmp/libosage_asset_oak.rlib" -L "native=$pilot/build" \
    tools/blood-pilot/life/compare.rs -o "$tmp/compare"
LD_LIBRARY_PATH="$pilot/build${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" "$tmp/compare"
