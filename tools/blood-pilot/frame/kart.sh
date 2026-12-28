#!/usr/bin/env bash
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

# Use compatible cached release libraries only. No Cargo resolution or GPU.
set -euo pipefail
cd "$(dirname "$0")/../../.."
deps="$PWD/target/release/deps"
out="$PWD/bench/out/blood-pilot/build"
mkdir -p "$out"
tmp="$(mktemp -d "$out/.kart.XXXXXXXX")"
trap 'rm -rf -- "$tmp"' EXIT
export TMPDIR="$tmp"
shopt -s nullglob
kart=("$deps"/libosage_kart_model-*.rlib)
bevy=()
for file in "$deps"/libbevy-*.rlib; do
    hash="${file##*/libbevy-}"
    if grep -Fq '"features":"[\"3d\"' "$deps/../.fingerprint/bevy-${hash%.rlib}/lib-bevy.json"; then
        bevy+=("$file")
    fi
done
if [[ -n "${OSAGE_BEVY_RLIB:-}" ]]; then bevy=("$OSAGE_BEVY_RLIB"); fi
if [[ -n "${OSAGE_KART_RLIB:-}" ]]; then kart=("$OSAGE_KART_RLIB"); fi
if [[ ${#kart[@]} != 1 || ${#bevy[@]} != 1 ]]; then
    echo "Select compatible release libraries with OSAGE_KART_RLIB and OSAGE_BEVY_RLIB" >&2
    exit 1
fi
rustc --edition 2024 -C opt-level=3 -C link-arg=-Wl,--threads=2 -L "dependency=$deps" \
    --extern "bevy=${bevy[0]}" --extern "osage_kart_model=${kart[0]}" \
    tools/blood-pilot/frame/kart.rs -o "$tmp/export"
"$tmp/export" "$tmp/kart.bin"
mv -f "$tmp/kart.bin" "$out/kart.bin"
