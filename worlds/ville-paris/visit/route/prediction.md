<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Controlled browser walking on the Grenelle bridge

The shared browser uses the controlling identity from Welcome, the SDK's accepted entity components, and the existing Paris WalkSteps and WalkPose descriptors. The first accepted pose or translation places the Rapier capsule at the server spawn. A 60 Hz main-thread timer samples held keys independently of the render callback. A packet repeats the oldest 24 pending inputs. At 48 pending the capsule holds its place and continues resending the oldest packet. A full-window acknowledgement releases the next 60 Hz input. On acknowledgement the browser restores the server position and replays the remaining inputs against the scene's contact mesh. Only the view carries a decaying correction. The controller's physical support and the server's sampled grid differ. [Implementation](prediction.js) · [Paris movement contract](../../../paris/world/src/walk_steps.rs)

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
