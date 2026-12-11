<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Experimental worker-owned browser walker

Append `walk-worker=1` to the shared route after building its worker bundle. The worker opens the sole SDK session, receives its own authoritative replica, predicts the Rapier capsule against the visit's contact mesh, reconciles numbered inputs and sends the ordinary WalkSteps packets through that same WebSocket or WebTransport session. The page retains the identity form, tab journals and optional game UI. It forwards input changes and the initial control grant. The worker also checks its replica's current controller. Losing that grant ends physical production.

The worker runs a 60 Hz deadline timer. Each physical step uses the existing 1/60 s timestep, 1.4 m/s walking command, 24-command retransmit window and 48-command drain. A wakeup can recover at most 100 ms. A result required by the page can reach it only when the page runs. The worker allows one outstanding pose notification and combines subsequent pose updates until the page consumes it. The page renders that last display pose, with the same reconciliation decay. The page informs the worker on visibility or WebGL context changes. It clears held input on loss of focus and discards elapsed hidden time when restarting its clock.

## Reproduce

From the repository with the pinned npm dependencies and the compiled TypeScript SDK, build the ordinary worker and its instrumented test entry. Bundling resolves the browser dependencies in a module worker, where the page import map is unavailable.

```sh
mkdir -p bench/out/walk-worker
for entry in walk-worker check-worker-entry; do
  output=$entry
  if test "$entry" = check-worker-entry; then output=check-worker; fi
  node_modules/.bin/rolldown worlds/ville-paris/visit/route/"$entry".js \
    --platform browser --format esm --file bench/out/walk-worker/"$output".bundle.js
done
```

Run the two cells against the same cooked Grenelle route and fixed-walk server. `binaries` contains `paris-server` and `osage-dev-credential`. The extra window after the measured walk holds a real movement key while the main thread is blocked for 260 ms, then activates another tab and checks the real visibility events. The receipt records physical movement, sends and gateway receipt of the new sequences during that block.

```sh
export RUST_LOG=info,osage_input_timing=trace
route=worlds/ville-paris/visit/route
for trial in control candidate; do
  flag=--worker-checks
  if test "$trial" = candidate; then flag=--walk-worker; fi
  python3 "$route/check-s5.py" --source . --manifest "$manifest" --bin-dir "$binaries" \
    --output "bench/out/walk-worker/$trial" --prediction --fixed-walk --confirmed-idle \
    --walk-start-stop --sustained-recovery --split-content-origin --spatial-interest "$flag"
done
python3 "$route/check-walk-worker.py" bench/out/walk-worker/control bench/out/walk-worker/candidate
```
