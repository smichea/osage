<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Controlled browser walking on the Grenelle bridge

The shared browser uses the controlling identity from Welcome, the SDK's accepted entity components, and the existing Paris WalkSteps and WalkPose descriptors. The first accepted pose or translation places the Rapier capsule at the server spawn. A 60 Hz main-thread timer samples held keys independently of the render callback. By default each send repeats the oldest 24 pending inputs. With the experimental `walk-send=two-packets` query parameter, both the page and the worker also send pending inputs 25 through 48 in a second ordinary packet when present. Both ranges are relative to the latest applied number. The alternative `walk-send=paced-suffix` offers a second packet as soon as either its first or its last sequence changes. While both endpoints remain unchanged, the next retry is eligible after 100 ms on the local monotonic clock. All three modes continue to offer the prefix on every send. At 48 pending the capsule holds its place and continues resending the oldest packet. A full-window acknowledgement releases the next 60 Hz input. On acknowledgement the browser restores the server position and replays the remaining inputs against the scene's contact mesh. Only the view carries a decaying correction. The controller's physical support and the server's sampled grid differ. [Implementation](prediction.js) · [Paris movement contract](../../../paris/world/src/walk_steps.rs)

On the page, `walk-pressure=defer` suppresses a repeated prefix while the WebTransport writer reports backpressure. Adding `walk-resume=24` releases a saturated predictor when at most one packet remains pending. Earlier commands retain their sequence numbers and panel history. Both options leave the default and Worker unchanged. [Saturation comparison](../door-fifo-wait.md#resuming-after-saturation)

With `walk-pressure=defer&walk-send-on-pose=1`, the active page can send the changed prefix immediately after a pose advances a full input window. The next timer skips an identical offer on the same grant. The experiment excludes bounded retries. [Timing comparison](../door-fifo-wait.md#sending-the-changed-prefix-at-reconciliation)

With deferral enabled, `walk-retry=250` allows [one extra write](../door-fifo-wait.md#one-extra-write-during-sustained-pressure) after 250 ms of observed backpressure at 48 pending inputs. The writer must report zero capacity. A changed prefix can still go immediately. Leave this option off for ordinary visits.

The experimental `walk-recovery=observed` query parameter enables [observed recovery](../../../../knowledge/algorithms/walk-handoff-display.md#observed-recovery) on the page and in the rebuilt walking Worker. It uses public poses during the first 48 steps of each prediction. A plausible flat walking discrepancy above 180 mm triggers swept display correction. Matching movement retains full prediction. The option can temporarily separate the view and physical position by over two metres after a long reversal. It does not change the commands sent or require an admission hint.

For a full retained history, `walk-send=paced-full-prefix` experiments with retrying the oldest 24 inputs every 50 ms. The first full prefix, each changed prefix and every partial window are eligible immediately. It uses the same single-packet format and 60 Hz movement steps on the page and in the Worker.

With `walk-send=admitted-prefix`, the page or Worker can use a local fixed region's optional `WalkPose.admitted_through`. When all 48 inputs are pending, it offers up to 24 starting just past the admitted range and sends the ordinary oldest prefix on the following call for that pose. The two offers alternate while the window stays full. The predictor keeps every pending command until its applied pose arrives. An older server, a partial window or a hint outside the known input range uses the ordinary prefix. Recreating the predictor for a new actor clears the advisory. [Controlled and S5 trials](../door-fifo-wait.md#live-fifo-hints-on-the-mapped-courtyard)


## Municipal footfalls on grouped acknowledgements

A local fixed spatial visit can add `--visit-stride-evidence`.
Each updated pose of a controlled walker then includes
`WalkPose.unimpeded_steps` for the same observers. It reports how
many consecutive inputs reached their requested horizontal
position, capped at six. It adds two bytes per encoded pose.
The field is independent of the admission advisory and defaults
to absent. This option is unavailable for regional handoff and
mirrored tag visits.

The municipal client can count footsteps on an out-and-back
movement that leaves the camera in its original place. It uses
the original inputs only when the count covers the acknowledged
group and the endpoint agrees to within 0.1 mm. A shorter count
uses the endpoint distance. Legacy visits keep the restricted
turn reconstruction. Neither path affects movement or timing.

For a local check, use a built SDK, a release Paris server and
the D-706 inventory and visit manifest. From the repository root
run the following with the three paths set.

```sh
python3 worlds/ville-paris/check-city-walker.py --stride-evidence "$SERVER" "$INVENTORY" "$MANIFEST"
OSAGE_CITY_AUDIO=1 python3 worlds/ville-paris/check-city-walker.py --stride-evidence --browser "$SERVER" "$INVENTORY" "$MANIFEST"
```

The first probe groups the 240 inputs into 40 acknowledged
positions after the initial grant. The second uses a silent browser
sink and checks the field after the first 24 straight inputs.
The [regional stride card](../../../../knowledge/algorithms/paris-stride-evidence.md)
records the comparison and its limits.

## Ordinary route on impaired loopback

The Linux runner starts a real region and Chromium with a fresh profile for each transport. It selects the ordinary route, joins with a local player credential and sends a trusted W key to the focused canvas. A second SDK replica independently identifies that player's actor and decodes its transforms and atomic poses. The probe reads the actual Rapier rigid body, projected Three camera and emitted walk intents. All timestamps use one machine. A kernel input filter cuts traffic for two seconds while the key remains held. The probe checks the queue limit, outstanding input replay, recovery and final authority agreement after key release. [Browser probe](check-prediction.mjs) · [S5 runner](check-s5.py)

The shared i5-1335U used Chromium 155.0.8059.84, the runner's 640×480 window, SwiftShader, 40 ± 10 ms per direction, 20 Mbit/s on content, and 2% random loss on QUIC UDP. All rows below used the stepped manifest `c255457cb0728d08563b6dcaf666d93bc765f092bfa600e4e7534dede62ec51c` and release region executable SHA-256 `bb2ead4b692a15d5b275ed62f556924a7909cc26eca8123ae1a783519815849a`. The region used its default tick mode and public replication.

| Original client e41603c | Controlled transforms | Sent walk intents | Capsule travel | Camera travel | Server travel |
| --- | ---: | ---: | ---: | ---: | ---: |
| WebSocket | 467 | 0 | 9.59 m | 9.59 m | 0 m |
| WebTransport | 405 | 0 | 10.64 m | 10.64 m | 0 m |

The following distances are Euclidean. **Same input** compares an acknowledged server position with the saved physical sample at that sequence. **Same time** compares the server position at its timestamp with the most recent local physics step at that instant, during forward walking before the cut. **At reception** compares local feet with the latest received authority before the cut and includes link and event-loop delay. **Recovery** uses same-time samples from link restoration to key release.

| Client and transport | Same input p95 | Same time p95 (samples) | At reception p95 | Recovery p95 | First capsule / draw / matching ack | Region travel |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Timer build before commit, WS | 3.7 mm | 9.3 cm (65) | 37.2 cm | 74.2 cm | 52 / 100 / 221 ms | 6.65 m |
| Timer build before commit, WT | 4.1 mm | 11.6 cm (53) | 30.2 cm | 95.3 cm | 68 / 155 / 196 ms | 6.37 m |
| 5dd8298, WS | 3.4 mm | 6.9 cm (75) | 30.2 cm | 92.9 cm | 25 / 82 / 219 ms | 6.56 m |
| 5dd8298, WT | 3.6 mm | 9.3 cm (73) | 25.6 cm | 102.3 cm | 14 / 82 / 204 ms | 6.35 m |
| 5a82b4b, WS | 4.1 mm | 9.3 cm (69) | 30.2 cm | 83.3 cm | 25 / 97 / 202 ms | 6.77 m |
| 5a82b4b, WT | 3.2 mm | 9.3 cm (73) | 20.9 cm | 76.6 cm | 16 / 77 / 141 ms | 7.21 m |

The cuts stopped real packets in every cell. Repeated local ticks at the cap kept both sequence and physical feet fixed. Acknowledgements later advanced beyond that sequence. The first moving local step preceded its matching acknowledgement in every cell. All runs finished with the stationary capsule and camera within 1 cm of the latest server feet. The probe samples the eye passed to Three and does not measure display scanout. Timer wake-up, rendering and transport callbacks still share one JavaScript thread. A preliminary software-rendered trial produced a local movement before its ack and a draw after it.

The repeated bridge trials include a WebTransport same-time p95 above 10 cm. Recovery errors reach about one metre while a bounded input backlog drains. This dataset covers ordinary forward walking and transport recovery for one player on the bridge. The S5 wall-collision convergence time, other terrain, hardware populations and loaded-region qualification need their own measurements.

## Reproduce

Supply a local stepped manifest, a directory with `paris-server` and `osage-dev-credential`, a configured Chromium installation, and the installed JS dependencies and built TypeScript SDK in each client checkout. The runner starts its own disposable network namespace and records the declared source hashes, actual region binary hash, filter counts, browser receipt and both raw pose traces. Use the same region executable for the original and updated client.

```sh
python3 worlds/ville-paris/visit/route/check-s5.py --source "$original_checkout" \
  --manifest "$manifest" --bin-dir "$bin_dir" --output bench/out/q14-web/reference --prediction-baseline
python3 worlds/ville-paris/visit/route/check-s5.py --source . \
  --manifest "$manifest" --bin-dir "$bin_dir" --output bench/out/q14-web/corrections --prediction
node worlds/ville-paris/visit/route/check-shared.mjs "$paris_descriptor_set"
```

The SDK fixture also delivers control before translation, and a second grant with an atomic pose before its transform. Its predictor checks that an amended pose at the current sequence resets and replays the two remaining inputs. An identical duplicate, an old acknowledgement and an acknowledgement beyond the pending window leave the capsule unchanged.

Local measurement receipts are stored under `bench/out/q14-web/`.

| Receipt | SHA-256 |
| --- | --- |
| `reference/receipt.json` | `9913daa8b3008cbd882724120fd72bd695def24dd336babc6b269f85f5afe11b` |
| `final/receipt.json` | `ad6015ec50125c7d79d4606a8d7ba154fb0ef26cdc0b969eb2995222d19380d2` |
| `committed/receipt.json` | `4508623a1b6683fc431790a28f00184402d3ab1f0510777930f8941821746a01` |
| `corrections/receipt.json` | `ba201d549c592df6b4fcb7703bc9ae700053e3a5054be920cfaa7fb3dbe0d313` |

With the walking schema negotiated, an ordinary browser holds its position and displays `En attente du piéton` until its first controlled actor has an authoritative pose. The S5 browser check delays delivery of the real control grant to the page while the independent SDK replica continues to receive it. Holding the forward arrow for at least 800 ms produced zero metres of movement and zero walk intents over eight rendered frames on WebSocket and seven on WebTransport. After delivery of the grant, the region measured 6.86 m and 6.63 m of actor movement over the full exercise, respectively. This controls for delayed admission messages. The separate capacity test exercises the region's queue when the entrance is occupied.

## A saturated input window on the fixed server clock

The same public manifest, release region executable and S5 profile were exercised with spatial interest, separate page and content origins and two fixed 60 Hz server substeps per region tick. Client `49cf943` immediately produced another step after a partial acknowledgement. Client `fbefb3b` continued to resend pending steps and correct its physical pose, then sampled new movement only after the region acknowledged all 48. The timer discarded its elapsed stopped intervals. In each updated run the first new sequence followed the actual full acknowledgement, including cases with 15 or more partial acknowledgements on the client replica. [Raw trace comparison](check-walk-recovery.py)

**Hold** starts at saturation and ends at the first position more than 1.2 cm away. The camera column uses the first ordinary draw at or after saturation. **Resume** measures from the probe's observed end of the network cut to the first newly numbered step. The final two columns compare server feet at their source timestamp with the most recent local physics step. The full recovery interval runs from restored connectivity to key release. The resumed walking interval starts when the browser numbers its first new step.

| Client | Transport | Physics / camera hold | Resume after restoration | Ordinary p95 before cut | Full recovery p95 | Resumed walking p95 (samples) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Original | WS | 2.04 / 2.02 s | 488 ms | 23.2 cm | 76.7 cm | 76.7 cm (44) |
| Original | WT | 1.52 / 1.50 s | 5 ms | 20.9 cm | 102.3 cm | 102.3 cm (56) |
| Drain 1 | WS | 2.51 / 2.52 s | 980 ms | 23.2 cm | 69.6 cm | 11.6 cm (29) |
| Drain 1 | WT | 2.62 / 2.71 s | 1058 ms | 34.9 cm | 60.5 cm | 11.6 cm (26) |
| Drain 2 | WS | 2.82 / 2.80 s | 1181 ms | 20.9 cm | 69.7 cm | 18.6 cm (22) |
| Drain 2 | WT | 2.65 / 2.65 s | 1188 ms | 23.2 cm | 76.7 cm | 11.6 cm (23) |

The browser accumulated less positional error after it resumed producing inputs. This required a longer hold while the old inputs reached the region. The full-recovery metric also includes that wait. Ordinary fixed-clock walking exceeded 10 cm p95 before the cut in every cell. The shared host, single walking direction and short resumed windows limit comparisons of timing across runs. The comparison verifies hashed raw traces, matching executable, manifest, network configuration and zero new sequence numbers during partial acknowledgement in the updated implementation.

For each client, run the S5 prediction command above with `--fixed-walk --spatial-interest --split-content-origin` and a distinct output directory. Then compare their receipts.

```sh
python3 worlds/ville-paris/visit/route/check-walk-recovery.py "$before_s5" "$after_s5"
```

| Measurement receipt | SHA-256 |
| --- | --- |
| Original fixed input window | `5ce3fd3bf35ec9df331cc6366104dbfc382f683399a1cc17bd24dd55ee5d6d92` |
| Drain 1 | `27466d5bb945547c6bebfd0b776865fa1a02d2cd0353a07a67e9c62a2dd50892` |
| Drain 2 | `3dcf62547a82f6bf43aa30cc13e6cab886dbf5d230d9019d63af4c883cf63dc7` |

A default-clock compatibility run on integrated client `889dd63` used the same executable, public interest and same-origin content. WebSocket and WebTransport both confirmed the complete 48-step window before producing new input. The physical holds were 2.31 and 2.43 s. Ordinary pre-cut same-time p95 was 9.3 and 11.6 cm, and measured 7.0 and 9.3 cm after the new steps began. The local `drain-default/receipt.json` SHA-256 is `3fc31a76bece3719609c09f36d435339dc9a13629e8adefef900abff4e81c3a0`.

### Sustained walking after the last outstanding input

The two-second recovery interval can leave few moving samples after the queue empties. With `--prediction --sustained-recovery`, the browser keeps W held until it receives at least 60 distinct post-restart acknowledgements. In the fixed-clock S5 run at `389f409`, the observed physical holds were 2.74 s on WebSocket and 2.75 s on WebTransport including the link outage. During sustained movement after the hold, p95 capsule distance from the region at the same timestamp was **18.55 cm on WebSocket** (65 samples) and **13.93 cm on WebTransport** (63 samples). Both exceeded the 10 cm goal. The final stationary capsule converged on both transports. Use the same server executable and manifest as the earlier comparison.

### Input submission before the outage

The colocated S5 captures record the local numbered physics step, the first SDK send containing it, the region timestamp on the corresponding authoritative pose and the time the browser receives that pose. The packet carries the interval from the current acknowledgement plus one through its last numbered input. Count each matching sequence once, before the outage, while W is held. The first send timestamp is taken at the SDK call. The interval to the region timestamp includes uplink, scheduling and queued simulation work.

| Region and transport | Matched sequences | Local step to first send, median / p95 (ms) | First send to region stamp, median / p95 (ms) |
|---|---:|---:|---:|
| Ordinary, WebSocket | 74 | 0.2 / 2.1 | 51.5 / 64.0 |
| Ordinary, WebTransport | 74 | 0.1 / 1.7 | 60.2 / 73.4 |
| Two substeps, WebSocket | 75 | 0.2 / 4.4 | 152.0 / 168.2 |
| Two substeps, WebTransport | 73 | 0.2 / 3.4 | 149.0 / 163.3 |

These are the ordinary delayed-grant run and the fixed region before the saturation change, using the same server executable with SHA-256 `bb2ead4b692a15d5b275ed62f556924a7909cc26eca8123ae1a783519815849a`. They ran separately on the shared laptop. The earlier ordinary hosted run had median first-send to region intervals of 66.8 ms on WebSocket and 61.5 ms on WebTransport. Measure ingress and per-input queue residence inside the region to explain the extra interval. Recalculate the counts and percentiles from a saved capture with `node worlds/ville-paris/visit/route/check-prediction.mjs --timing path/to/websocket-poses.json`.

## Numbering input at a confirmed standstill

The [courtyard comparison](../door-fifo-wait.md#standstill-pairs-in-opposite-orders) tests starting again shortly after a turn. In two pairs the confirmed mode reduced the number of unprocessed neutral commands at key-down and reached 16.3 cm at p95 before the network cut. Both modes measured about 28 cm in recovery.

The shared route accepts the experimental query parameter `confirmed-idle=1`. A change to neutral input or a new heading starts a numbered command. The producer continues numbering until the authority acknowledges the first identical neutral and a real Rapier support sweep reports a grounded displacement below 1 mm. Further identical neutral samples consume no sequence numbers. The clock continues retransmitting any remaining numbered commands. A fresh direction, heading, run flag or corrected support wakes the controller. The shared route’s support mesh is static for a given manifest.

The page experiment `single-neutral=1` also requires `confirmed-idle=1` and `walk-pressure=defer` with the ordinary page sender. Once the same grounded support check passes, the first numbered stop remains pending and can be retransmitted until acknowledged. Subsequent identical samples consume no numbers even while that acknowledgement is outstanding. The heading, run, correction and movement checks remain active. See the [matched return trials](../door-fifo-wait.md#one-neutral-command-per-stable-stop).

A matched S5 trial used the same public manifest, spatial interest, split content origin and instrumented release server as the queue experiment. The headless browser walked for 1.8 s, released the key, turned the actor on the spot by 0.08 rad, then walked for 2.6 s before the usual two-second transport cut. Each duration pair below is initial movement / movement after the stop. Application age runs from the first SDK submission to the actual Paris application of the matching input. The steady queue median uses the moving inputs from 0.5 s into each bout.

| Clock | Transport | Browser policy | Inputs ahead at start / restart | First application age (ms) | Steady queue wait p50 (ms) |
|---|---|---|---:|---:|---:|
| Fixed | WS | Continuous neutral | 1 / 3 | 62.8 / 87.6 | 67.1 / 100.8 |
| Fixed | WS | Confirmed standstill | 0 / 0 | 65.0 / 55.0 | 100.5 / 33.6 |
| Fixed | WT | Continuous neutral | 4 / 7 | 101.9 / 148.8 | 95.7 / 134.1 |
| Fixed | WT | Confirmed standstill | 0 / 0 | 65.6 / 56.4 | 36.5 / 33.9 |
| Ordinary | WS | Continuous neutral | 0 / 0 | 67.3 / 48.9 | 33.4 / 0.2 |
| Ordinary | WS | Confirmed standstill | 0 / 0 | 77.5 / 62.4 | 0.1 / 0.1 |
| Ordinary | WT | Continuous neutral | 0 / 0 | 74.5 / 54.1 | 0.1 / 0.1 |
| Ordinary | WT | Confirmed standstill | 0 / 0 | 68.7 / 60.3 | 0.1 / 0.1 |

In the last 500 ms before each start, the four control cells numbered 30–31 neutral inputs and submitted 24–30 packets. The four opt-in cells numbered and submitted zero. They still confirmed the actual stop in 86–182 ms and the stationary turn in 92–197 ms at the client. The independent SDK replica verified the actor’s yaw to 0.001 rad and measured zero authority displacement after the stop acknowledgement and before restart. All four opt-in final sequences reached authority, including those sent before the blackout. The SDK fixture also changes heading during an idle interval, retransmits a partially acknowledged suffix, corrects the stationary capsule to an unsupported height and checks continued vertical motion after an acknowledged horizontal stop.

Repeating the opt-in policy on the final code yielded zero commands ahead on all eight starts. The four fixed first-input queue waits were 0.2–0.7 ms. Fixed WS application ages were 55.8 / 82.3 ms and WT 68.6 / 57.7 ms. Ordinary WS gave 65.8 / 49.1 ms and WT 68.2 / 49.2 ms. All stationary turn, stop and sequence checks passed again. The fixed queue returned to 33.5–68.6 ms median in these moving intervals. The policy remains opt-in. It empties the stationary queue and permits prompt restart, but does not establish the 10 cm prediction target under continuous movement or during recovery. The fixed WS repeat had no matching server sample in the probe's two-second post-restoration interval.

Run the S5 prediction command above with `--walk-start-stop --spatial-interest --split-content-origin` and `RUST_LOG=info,osage_input_timing=trace`. Add `--confirmed-idle` for the opt-in policy and `--fixed-walk` for the two-substep authority. Process each receipt with `python3 worlds/ville-paris/visit/route/check-walk-idle.py OUTPUT`. The initial matched browser source was `4bd62b6` and the repeat was `51207a6`. Both used the pinned server SHA-256 `227a288247929598f1f0c7c605bf331f5f21e8af1a896cba8cabbd4b8558f39c`.

| Receipt | SHA-256 |
|---|---|
| Fixed control | `394259bde85f03f47f642a4d3083e2c62f2d4f1637697c94acbbab4f3d9bd483` |
| Fixed confirmed | `e40e380eda80822c02d70cff498a1e14bb5c196bab00da18ac382d945c79a7a4` |
| Ordinary confirmed | `e3c7576153e12baa947636e15bfe8123450c56bd03a35af4a1c94273f1ce4fb6` |
| Ordinary control | `2724b50e70a1c113e588b2cd29635c7341670d4b812d5769133a8a219fb32c62` |
| Fixed confirmed repeat | `dcebde75f8f7bdaff93b6eff82fb5d8b1b104b18f80c22b7e489251e947da3d2` |
| Ordinary confirmed repeat | `4b06f3b8927f69643e0f91f8969d36e134ef8814fe9ff1cd8fa3298477c81cf9` |

An integration run on clean checkout `0c25c52` combined the confirmed-idle stop and turn with sustained walking after a two-second network cut. Both transports submitted zero packets during each final half-second of rest. WebSocket acknowledged all 506 numbered inputs and WebTransport all 480. The physical holds lasted 2.46 and 2.53 s, including the cut. Across 65 and 61 distinct moving poses after numbering resumed, p95 same-time capsule error was 18.56 cm and 11.61 cm respectively. Both exceed the 10 cm goal. This is one run per transport. The local receipt is `bench/out/agent-roadmap/confirmed-idle-integrated/receipt.json`, SHA-256 `96eb5fbfbb76f31dbfa1c40c922d06d52a2fc0515bcbc066122dccca5e87c455`.

## How much time can the first moving callback inherit?

On the page, `walk-clock=bounded` limits time carried from rest to one 60 Hz interval, including the fractional remainder. It applies when a key press or release turns a neutral movement vector into a nonzero one. The next timer callback samples the keyboard as usual. A late callback can still move several steps. The worker and the default page use the ordinary clock. See the [timed courtyard trials](../door-fifo-wait.md#capping-time-carried-into-a-new-movement) for the displacement and timing checks.

With `walk-clock=wake` the page uses the same limit and immediately tests whether one step is due in the keyboard handler. A partial interval carries forward to the next timer. A full interval goes through the usual movement and send loop once. See the [keyboard dispatch trial](../door-fifo-wait.md#checking-for-a-due-step-in-the-key-handler).

With `walk-clock=deadline` a synchronous first step also schedules one check for the next 60 Hz interval. Both callbacks use the same accumulator. The regular timer cancels the extra check if it consumes the interval first. See the [second-step trials](../door-fifo-wait.md#second-step-deadline-comparison).

With `walk-clock=frame`, the periodic timer shares the second-step check with the existing animation frame callback. The first due check consumes elapsed time once. The [frame trial](../door-fifo-wait.md#frame-boundaries-and-the-second-walking-step) measures entry and exit opportunities on both the street and courtyard departures.

With `walk-clock=partial`, a key handler with insufficient time for one step preserves the fraction and enables a frame check for the first step. The ordinary timer and the frame check share the same elapsed time. The [paired replay](../door-fifo-wait.md#carrying-a-partial-interval-into-the-first-frame-check) verifies the available time at every batch.

## Can regional queue reports slow the page clock?

The experimental page option `walk-clock=paced` removes one 60 Hz interval before numbering when two or more steps are due, the last two samples both request movement and a newly advanced pose reports at least four queued commands. A draining predictor keeps its usual clock. Missing or invalid admission hints turn pacing off for that pose. This can reduce walking speed. The [courtyard comparison](../door-fifo-wait.md#sustained-movement-and-regional-queue-reports) measures travel time and position error together.

With `walk-worker=1&walk-clock=paced` the same queue threshold and movement checks apply to the dedicated worker. It keeps all steps due and defers the next deadline by 1 ms per fresh high report. Use a fixed walk server with `--visit-walk-admission-hint`. Without reports both clocks retain their ordinary cadence. The [live queue comparison](../../../../knowledge/oracles/grenelle-route-geometry.md#worker-queue-pacing-2026-12-17) measures the server backlog and elapsed time on the island ramp.

## Which writes repeat during the first two seconds of a courtyard cut?

Sixteen previously qualified Grenelle visits captured every native write from Hello on one connection. The reducer tracks sequence numbers across the whole connection, then charges the first two seconds after the filter was confirmed active. It re-encodes each charged command from the browser trace with the Paris protobuf descriptor and checks the recorded WalkSteps payload, ClientMessage and API write sizes. An already offered number may still be missing on the server.

| Recorded sender and slot | API bytes offered | Bytes in packets containing only previously offered steps | Newly offered sequence numbers |
|---|---:|---:|---:|
| Single, oldest 24 | 247,160 | 240,468 | 46 |
| Paced suffix, oldest 24 | 251,232 | 239,316 | 60 |
| Paced suffix, second packet | 58,599 | 30,800 | 192 |

Each row aggregates eight visits. In the single-packet trials the four half-second bins accounted for 60,892, 61,308, 62,040 and 62,920 bytes. In the paced trials the individual repeated Stroll fields alone accounted for 51,228 suffix bytes, including the field tag and length. Delivery, retransmissions by TCP or QUIC and transport headers require separate measurements.

Two replays held the observed calls and ACKs fixed. The first offered only the newly extended tail between full suffix refreshes 100 ms apart. It reduced the eight paced traces from 309,831 to 292,584 modeled bytes. The second spaced only the repeated prefix of a stalled 48-input history at 50 ms. On the eight original single-packet traces that kept 134,432 of 247,160 bytes. The page WebTransport histories never qualified for suppression during the measured cut. Across the eight runs, evaluating both ends of the observed decision bracket and browser-to-host alignment changed the modeled total by 308 bytes in one WebSocket cell. These are encoder replays on recorded input schedules. A live sender can change the ACK timing and therefore the future schedule.

Run the following from a built checkout with the archived descriptor set and completed direct matrix. The JSON contains per-slot byte counts, four half-second bins, the two replay policies on their corresponding controls, input hashes and the clock sensitivity for each visit.

```sh
node worlds/ville-paris/check-door-suffix-growth.mjs \
  bench/out/agent-roadmap/grenelle-default-paced \
  bench/out/agent-roadmap/grenelle-pose-duplication/paris.pb
```
