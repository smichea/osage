#!/usr/bin/env bash
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

# Run the same compiled v1 SDK against both encoders. The candidate is expected
# to fail the first-snapshot checks. Keep the source archive and all receipts.
set -euo pipefail
if [[ $# -lt 2 || $# -gt 3 ]]; then
    echo "Usage: $0 NEW_OUTPUT_DIRECTORY GRENELLE_MANIFEST [HARNESS_REVISION]" >&2
    exit 2
fi
out=$(realpath -m "$1")
export OSAGE_ID_TEST_MANIFEST
OSAGE_ID_TEST_MANIFEST=$(realpath -e "$2")
repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
revision=$(git -C "$repo" rev-parse --verify "${3:-HEAD}^{commit}")
server_revision=027be88884116b669041341843de4538baa28d28
mkdir "$out"
mkdir "$out/source"
git -C "$repo" archive "$server_revision" | tar -xC "$out/source"
tests=worlds/paris/server/tests
for file in support/tag_regional_display.rs support/tag_regional_load.rs; do
    git -C "$repo" show "$revision:$tests/$file" > "$out/source/$tests/$file"
done
git -C "$repo" show "$revision:$tests/experiments/rotation-reuse.patch" > "$out/reuse.patch"
mkdir -p "$out/source/$tests/experiments"
cut_test="$tests/experiments/legacy-rotation-cut.mjs"
git -C "$repo" show "$revision:$cut_test" > "$out/source/$cut_test"
ln -s "$repo/node_modules" "$out/source/node_modules"
node "$out/source/$cut_test" > "$out/legacy-camera.jsonl"
git -C "$out/source" init --quiet
printf 'server=%s\nharness=%s\n' "$server_revision" "$revision" > "$out/revision"
sha256sum "$OSAGE_ID_TEST_MANIFEST" > "$out/manifest.sha256"
export CARGO_TARGET_DIR="$out/target" CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}"
export CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_INCREMENTAL=0
workspace="$out/source/Cargo.toml"
cd "$out"

cargo test --manifest-path "$workspace" --locked --offline -p osage-paris-server --test visit_region_ids \
    --no-run --message-format=json > sdk-build.jsonl
test_exe=$(python3 -c 'import json,sys
bins = [j["executable"] for line in sys.stdin if (j:=json.loads(line)).get("target",{}).get("name")=="visit_region_ids" and j.get("executable")]
assert len(bins)==1, bins
print(bins[0])' < sdk-build.jsonl)
cp "$test_exe" v1-sdk
sha256sum v1-sdk > sdk.sha256

for label in reference candidate; do
    if [[ $label == candidate ]]; then
        git -C source apply "$out/reuse.patch"
        cargo build --manifest-path "$workspace" --locked --offline -p osage-paris-server --bin paris-server
    fi
    cp "$CARGO_TARGET_DIR/debug/paris-server" "$label-server"
    sha256sum "$label-server" > "$label.sha256"
    for turns in 0 1; do
        for run in 1 2; do
            prefix="$label-turns$turns-$run"
            OSAGE_REGIONAL_LOAD_TURNS=$turns OSAGE_REGIONAL_LOAD_REPORT="$out/$prefix.json" \
                ./v1-sdk regional_tag::load --ignored --nocapture --test-threads=1 > "$prefix.log" 2>&1
        done
    done
    for test_name in a_new_reader_gets_the_absolute_turn nearby_shadows_exit_and_reenter; do
        log="$label-$test_name.log"
        if ./v1-sdk "$test_name" --nocapture > "$log" 2>&1; then
            [[ $label == reference ]] || { echo "Candidate unexpectedly passed $test_name" >&2; exit 1; }
        else
            [[ $label == candidate ]] || { cat "$log" >&2; exit 1; }
            grep -Eq 'first snapshots before and after handoff need absolute quaternions|re-entered body retains the exact reference orientation' "$log"
        fi
    done
    cmp "$CARGO_TARGET_DIR/debug/paris-server" "$label-server"
done
