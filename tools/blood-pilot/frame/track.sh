#!/usr/bin/env bash
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
set -euo pipefail
cd "$(dirname "$0")/../../.."
out="$PWD/bench/out/blood-pilot/build"
mkdir -p "$out"
tmp="$(mktemp -d "$out/track.XXXXXXXX")"
trap 'rm -rf -- "$tmp"' EXIT
export TMPDIR="$tmp"

# Rebuild the three local crates from source against the offline dependency cache.
deps="${CARGO_TARGET_DIR:-target}/release/deps"
bevy=("$deps"/libbevy-*.rlib)
libm=("$deps"/liblibm-*.rlib)
flags=(--edition 2024 -C opt-level=2 -L "dependency=$tmp" -L "dependency=$deps")
flags+=(--extern "libm=${OSAGE_LIBM_RLIB:-${libm[0]}}" --extern "bevy=${OSAGE_BEVY_RLIB:-${bevy[0]}}")
for crate in physics tracks land; do
    src="worlds/kart/components/$crate"
    if [[ "$crate" == physics ]]; then src="worlds/kart/physics"; fi
    name="osage_kart_$crate"
    CARGO_MANIFEST_DIR="$PWD/$src" rustc "${flags[@]}" --crate-type rlib --crate-name "$name" \
        "$src/src/lib.rs" -o "$tmp/lib$name.rlib"
    flags+=(--extern "$name=$tmp/lib$name.rlib")
done
rustc "${flags[@]}" tools/blood-pilot/frame/track.rs -o "$tmp/export"
"$tmp/export" > "$tmp/track.bin"
mv "$tmp/track.bin" "$out/track.bin"
