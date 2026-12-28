<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Experimental worker-owned browser walker

Append `walk-worker=1` to the shared route after building its worker bundle. The worker opens the sole SDK session, receives its own authoritative replica, predicts the Rapier capsule against the visit's contact mesh, reconciles numbered inputs and sends the ordinary WalkSteps packets through that same WebSocket or WebTransport session. The page retains the identity form, tab journals and optional game UI. It forwards input changes and the initial control grant. The worker also checks its replica's current controller. Losing that grant ends physical production.

The worker runs a 60 Hz deadline timer. Each physical step uses the existing 1/60 s timestep, 1.4 m/s walking command, 24-command retransmit window and 48-command drain. A wakeup can recover at most 100 ms. A result required by the page can reach it only when the page runs. The worker allows one outstanding pose notification and combines subsequent pose updates until the page consumes it. The page renders that last display pose, with the same reconciliation decay. The page informs the worker on visibility or WebGL context changes. It clears held input on loss of focus and discards elapsed hidden time when restarting its clock.

With `walk-recovery=observed`, the page waits until the animation loop reads a swept display point before sending `poseRead`. Ordinary poses are acknowledged on delivery. The Worker keeps simulating and forwarding envelopes while it waits. Before rendering an unread swept point, the page checks it against its current door replica. If the leaf blocks the movement, the page returns the clipped point with the acknowledgement. The Worker updates the visual offset without changing pending inputs. This limits how much correction can accumulate between images when the browser is slow. The [rendering pause trial](../door-contact.md#reading-one-correction-per-frame) measures the additional time to converge after the door opens. Rebuild the Worker and serve the matching page scripts together. An earlier Worker omits the swept marker and retains immediate acknowledgement.

The optional **Son des pas** control enables local footfalls with an explicit gesture. Each new grounded movement substep contributes its measured horizontal distance to a 0.75 m interval. A wall, standing still or replaying an acknowledged position produces no extra step. Stopping retains the remaining distance. On a negotiated worker visit the page transfers a MessagePort to the granted actor's predictor. The worker sends each crossing, generation, speed and detection time directly to the AudioWorklet. The worklet acknowledges each rendered strike on that port. At most 32 strikes may be awaiting acknowledgement. An older worker continues to walk with its audio control disabled. Changing actor, disconnecting, hiding the tab, losing the graphics context or muting invalidates earlier notifications. Muting closes the audio context. Run `node worlds/ville-paris/visit/route/check-footstep-cadence.mjs` with the compiled SDK to check thresholds, reconciliation and stale worker messages.

An ordinary, authenticated worker visit kept walking while the page's event loop was blocked for 2.400 s. During that interval the independent audio recording contained four new footsteps at 0.520, 1.051, 1.603 and 2.133 s from the start of the interval. The same events left the movement worker at 0.516, 1.049, 1.600 and 2.133 s. On the former path through the page, the first eight deliveries during a scenery load had arrived within 72 ms. Run `check-footstep-page.py` with `--mode worker --stall` to compare worker timestamps with the recorded output during the controlled stall. [Recording and regular walking trials](../footstep-page.md)

The optional `footstepMaterial` string belongs to a collision shape in the visit's contact export. After the capsule moves, the downward ray from its foot axis identifies the supporting collider. At the stride threshold, `paving` selects the paved footfall and `asphalt` selects the original voice. Missing or unknown labels also select the original voice. A step straddling two surfaces takes the final grounded substep's support in either direction. The shared Wasm bollard solver uses the same ray at the accepted new position. A camera correction or a replayed input cannot trigger a crossing. Run `node worlds/ville-paris/visit/route/check-footstep-support.mjs target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm` for the perpendicular crossings, old visits, actor reset and the two bollard placements.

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

## S5 result, 11 December 2026

**Keep the worker experimental.** All eight starts and restarts in the worker cells sent one numbered command in the first packet (14 or 15 payload bytes) 3.0–18.3 ms after the trusted key event reached the page. The ordinary producer sent 2–4 commands (26–51 bytes) after 19.5–65.4 ms. Independent production improved the first submission on both transports. The simultaneous walking error remained above 10 cm in every cell. Regular sends from the browser still compete for two FIFO service slots per region tick under S5 arrival jitter.

The two paired comparisons ran in the order page, worker, worker, page on one shared Linux laptop with Chromium 155 and SwiftShader at 640 × 480. Each campaign ran WebSocket first and WebTransport second. All four used source `bf2e0ef`, server SHA-256 `237c4cd05caf39a94d6f483de5c7041312b32c6173344e277f5c80e79be3e3e9` and manifest `c255457cb0728d08563b6dcaf666d93bc765f092bfa600e4e7534dede62ec51c`. S5 TCP handshake medians were 85.75–86.65 ms. The interruption dropped 22–26 packets on WebSocket and 78–88 on WebTransport over 2.02–2.04 seconds. In the table, slashes separate the initial start and the restart after a confirmed stationary turn. Queue depth is the p95 number of previously admitted commands ahead of the command being measured, after the first half-second of each walk. Errors compare physical feet at the timestamp of each region sample.

| Pair | Producer | Transport | First packet commands | Key → first send (ms) | FIFO depth p95 | Queue → application p95 (ms) | Walking error p95 (cm) | Recovery error p95 (cm) |
|---|---|---|---|---|---|---|---:|---:|
| 1 | Page | WS | 4 / 2 | 65.4 / 20.9 | 5 / 3 | 68 / 36 | 13.9 | 72.0 |
| 1 | Worker | WS | 1 / 1 | 18.3 / 3.0 | 6 / 5 | 101 / 70 | 16.2 | 67.3 |
| 1 | Page | WT | 2 / 4 | 28.5 / 49.0 | 3 / 4 | 35 / 69 | 13.9 | 74.4 |
| 1 | Worker | WT | 1 / 1 | 13.1 / 7.0 | 7 / 3 | 103 / 36 | 18.6 | 76.7 |
| 2 | Page | WS | 2 / 3 | 27.2 / 31.5 | 5 / 5 | 68 / 68 | 13.9 | 64.9 |
| 2 | Worker | WS | 1 / 1 | 14.7 / 7.2 | 5 / 3 | 72 / 36 | 13.9 | 64.9 |
| 2 | Page | WT | 2 / 2 | 19.5 / 47.6 | 6 / 4 | 103 / 67 | 16.3 | 81.3 |
| 2 | Worker | WT | 1 / 1 | 3.8 / 5.1 | 5 / 3 | 70 / 37 | 13.9 | 74.4 |

The local traces contained 3,976 numbered commands across the measured phases. The region logs show each applied exactly once. Both producers preserved the 1.400 m/s simulated horizontal stride, a stationary turn and zero movement during the acknowledged stop. Their measured straight-line speed in elapsed time was 1.357–1.394 m/s. The 48-command drain recovered in every cell. Physical and displayed positions converged within 1 mm of the region after release.

In separate 260 ms main-thread stalls the worker numbered 16–17 moving commands, advanced its actual Rapier body 35.0–37.3 cm and made 15–16 SDK submissions. In each stall the gateway received 12–14 packets containing commands newly produced during the stall. The ordinary producer numbered and sent zero. Moving the tab into the background for 668–732 ms suspended physical steps in both implementations. The check excludes the first 100 ms after the visibility event to allow delivery to the worker. Both resumed at neutral while the physical key was still held. Fresh keyboard or camera changes still depend on the page handling their DOM events.

The four receipt SHA-256 prefixes in run order are `58c1b415ba5d`, `e24b0d7c323c`, `9590ce16ba54` and `8d5452233477`. Run the comparison script for each pair to recover both first packets, per-phase queue distributions, speeds, numbered-command checks and the independent gateway and visibility measurements.

On the recorded service slots, perfect delivery of just the late command advanced zero of the 40 Worker tail commands. The shortest ideal delivery window that reached an earlier region tick extended back 27–135 numbered commands. A receiver-side 60 Hz pacer delayed 223 of 676 steady commands. [Worker FIFO replay and controls](../../../../design/q14-worker-fifo-jitter.md)

## Predicted movement at the mutable courtyard door

The optional `doorAcoustics` visit binds its published door geometry to the same capsule sweep as the region. Both predictors first solve the movement against the existing static scene and bollard. A dedicated instance of the application Wasm module then limits that accepted segment against the door leaf. Each new numbered step records the replicated open flag, revision and owner epoch locally. Reconciliation replays each remaining step with its own original door pose. The server receives ordinary walking inputs and applies the authoritative state when it consumes them.

The Welcome component table enables this constraint only when the region advertises its door store through `paris.door/1`. A region without that type has no panel. On first admission or scope loss in a region with a door, the exact pose may be unknown. For prediction only, the walker tries the open and closed leaf on the same segment and keeps the nearer stop. This lets the player move freely away from both footprints. A subsequent current snapshot restores the exact leaf. The worker consumes its own replica before reconciling a pose from the same packet. A new socket instantiates a fresh worker, replays the verified geometry and reacquires its walking grant. Visits without this recipe retain their ordinary walker.

With the pinned Node dependencies and the application Wasm built, check the rotated real threshold, the mutable bollard and a ten-input replay spanning two revisions:

```sh
bench=bench/out/agent-roadmap
node worlds/ville-paris/visit/route/check-door-motion.mjs \
  "$bench/grenelle-door-acoustics/store/manifests/2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432.json" \
  target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm
```

## Display recovery at the door

The preceding command also checks the optional `walk-recovery=observed` display against the mapped Grenelle leaf. A scripted public pose confirms motion opposite to the local prediction through an initially open door. Close the door between the two positions, lose the snapshot, receive an obsolete opening, restore the closed snapshot and then publish a fresh opening. Repeat in both directions with 22 or 46 opposed steps, 0 or 48 further steps and 30, 60 or 120 Hz display updates. Check equal-sequence position refinements while blocked. Require the physical walker to agree with the unobstructed control, the delayed display to stay clear and the separation to fall below 1 mm after reopening.

Two additional cases close the door on a display already inside the new footprint. Require no deeper penetration and no ejection. The test drives the shared walker and WebAssembly module directly under Node. It uses discrete revisions and synthetic frame times. See [measurements](../../../../design/q15-sporting-network.md#grenelle-door-during-display-recovery).

The [Chromium replication check](../../../../knowledge/oracles/door-recovery.md) runs the page predictor and the walking Worker over WebSocket. Both retain the last accepted door revision across a scope exit. The page keeps the hinge hidden until a valid snapshot for the same entity arrives. The Worker records the current revision even if the scene is still loading. A change of entity starts an independent revision history.

## Courtyard admission cue

The last outward waypoint aims just inside the measured opening, rather than at the courtyard's distant arrival point. The guide holds at `Cour de Grenelle · Franchissez la porte partagée` until the local actor's authoritative walk poses cross the actual door plane from street to courtyard. Admission requires an open replicated door, the same actor in consecutive poses, a step no longer than 1.5 m, and a crossing point inside the clear opening's measured width and height. Reconnection, actor changes, a long relocation, a reverse crossing or another player's pose cannot advance this cue. After admission the guide confirms `Retour vers le pont · Cour rejointe` and points toward the bridge.
