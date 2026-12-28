#!/usr/bin/env bash
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
set -euo pipefail
cd "$(dirname "$0")/../../.."
dir=tools/blood-pilot/frame
bash "$dir/track.sh"
bash "$dir/kart.sh"
bench/out/blood-pilot/run bash -eu <<'BLOOD'
stage="$(mktemp -d /work/frame-check.XXXXXXXX)"
trap 'rm -rf -- "$stage"' EXIT
mkdir "$stage/frame"
cd "$stage/frame"
cp /source/frame/*.blood .
blood check
BLOOD_NO_VERDICT_CACHE=1 blood test --release
blood build frame --release --emit cdylib --emit-header ../frame.h -o ../libframe.so
mv ../frame.h ../libframe.so /work/
BLOOD
