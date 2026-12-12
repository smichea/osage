#!/usr/bin/env bash
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
# DRIVER compiled with Cargo's BAKED_SERVER path, selected SERVER, manifest, new output dir, test name.
set -euo pipefail
if (( $# != 6 && $# != 9 )); then
    echo 'usage: run-walker-fold.sh DRIVER BAKED_SERVER SERVER MANIFEST NEW_DIR TEST [ordinary|folded STOP_TICK BACKLOG]' >&2
    exit 2
fi
if [[ $6 == selected_backlog_and_suspension ]]; then
    [[ $# == 9 && ( $7 == ordinary || $7 == folded ) ]] || exit 2
    export OSAGE_FOLD_TRIAL_MODE=$7 OSAGE_FOLD_STOP_TICK=$8 OSAGE_FOLD_BACKLOG=$9
elif (( $# != 6 )); then
    exit 2
fi
driver=$(realpath "$1")
baked=$(realpath "$2")
if [[ -n ${LEGACY_SERVER:-} ]]; then
    [[ $6 == dead_peers_offered_receipt_cannot_advance_home_until_replacement ]] || {
        echo 'LEGACY_SERVER selects the replacement in the lost-offer trial only' >&2
        exit 2
    }
    export LEGACY_SERVER=$(realpath "$LEGACY_SERVER")
fi
export REPLAY_PARIS=$(realpath "$3")
export OSAGE_ID_TEST_MANIFEST=$(realpath "$4")
mkdir "$5"
export REPLAY_CELL=$(realpath "$5")
if [[ $6 == selected_backlog_and_suspension ]]; then
    export OSAGE_FOLD_STOP_SNAPSHOT="$REPLAY_CELL/stopped.checkpoint"
fi
mkdir "$REPLAY_CELL/tmp"
export TMPDIR=$REPLAY_CELL/tmp
sha256sum "$driver" "$REPLAY_PARIS" "$OSAGE_ID_TEST_MANIFEST" > "$REPLAY_CELL/inputs.sha256"
cat > "$REPLAY_CELL/region-wrapper" <<'WRAPPER'
#!/usr/bin/env bash
set -eu
export RUST_LOG=info,osage_walker_io=debug,osage_walker_peer=debug
if [[ ${1:-} == --visit-manifest ]]; then
    region=control
    args=("$@")
    for ((i=0;i+1<${#args[@]};i++)); do
        if [[ ${args[i]} == --visit-walker-region ]]; then region=${args[i+1]}; fi
    done
    # Only the first B in the lost-offer trial carries the armed write hook.
    if [[ -n ${LEGACY_SERVER:-} && "$region" == B && -z ${OSAGE_STOP_ON_WALKER_OFFER:-} ]]; then
        legacy=()
        for arg in "$@"; do
            if [[ $arg != --visit-walker-fold-confirmations ]]; then legacy+=("$arg"); fi
        done
        sha256sum "$LEGACY_SERVER" > "$REPLAY_CELL/replacement.sha256"
        exec "$LEGACY_SERVER" "${legacy[@]}" > >(tee -a "$REPLAY_CELL/$region.log")
    fi
    exec "$REPLAY_PARIS" "$@" > >(tee -a "$REPLAY_CELL/$region.log")
fi
exec "$REPLAY_PARIS" "$@"
WRAPPER
chmod +x "$REPLAY_CELL/region-wrapper"
# Mount only in this child's private namespace. The real executable must be a separate inode.
if [[ "$baked" -ef "$REPLAY_PARIS" ]]; then
    echo 'pin a separate copy/reflink of SERVER first' >&2
    exit 2
fi
exec unshare --user --map-root-user --mount --net bash -euc '
    mount --make-rprivate /
    mount --bind "$REPLAY_CELL/region-wrapper" "$1"
    ip link set lo up
    exec "$2" --include-ignored --test-threads=1 --exact "walker_handoff::backlog::$3" --nocapture
' _ "$baked" "$driver" "$6" > "$REPLAY_CELL/sdk.log" 2>&1
