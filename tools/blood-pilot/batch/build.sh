#!/usr/bin/env bash
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
set -euo pipefail
cd "$(dirname "$0")/../../.."
out="$PWD/bench/out/blood-pilot"
"$out/run" bash -eu <<'BLOOD'
stage="$(mktemp -d /work/batch-check.XXXXXXXX)"
trap 'rm -rf -- "$stage"' EXIT
mkdir "$stage/batch"
cd "$stage/batch"
cp /source/batch/*.blood .
# Share v1 sampling and topology without linking the pilot's C exports.
for file in dice recipe; do
    sed -e 's/^namespace oak$/namespace batch/' "/source/oak/$file.blood" > "$file.blood"
done
blood check --all-errors
blood lint
BLOOD_NO_VERDICT_CACHE=1 blood test --release
blood build batch.main --release -o ../blood-batch
mv ../blood-batch /work/
BLOOD
