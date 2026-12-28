#!/usr/bin/env bash
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
# Optional independent comparator. No Cargo resolution or runtime dependency.
set -euo pipefail
cd "$(dirname "$0")/../../.."
out="$PWD/bench/out/blood-pilot/build"
mkdir -p "$out"
rustc --edition 2024 -C opt-level=3 -C target-cpu=x86-64-v3 -C overflow-checks=yes \
    tools/blood-pilot/batch/rust.rs -o "$out/rust-batch"
