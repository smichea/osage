<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Grenelle fixed walk: continuing the last command across empty substeps

**Decision: keep the current empty-step hold.** Continuing the last movement reduced the queue on the frozen trace, but each nonzero horizon advanced the capsule after at least one genuine stop. On the four-step policy the physical pose eventually ended up to 13.99 cm from the intended endpoint. The walking p95 remained 23.19 cm. This was an offline study with the existing physical grid, the ordinary capped browser producer, and no change to published history or production code.

## Experiment

The four region-clock receipts contain eight S5 browser sessions, 9,043 genuine numbered inputs and 7,055 complete ticks for their controlled actors. Both transports and both region clocks are represented. The replay restored the observed accepted FIFO prefix at each original substep. It ran the real Paris `Walk::step` at 1/60 s on the manifest's grid. With zero continuation it reproduced the applied number at **every** substep and the available authoritative snapshot coordinates within 6 μm.

At each empty slot the experimental authority could execute the last confirmed moving command once, up to K outstanding guesses. It assigned an internal provisional sequence and issued no acknowledgement for that guess. When a genuine contiguous prefix arrived, matching provisional inputs were confirmed and never executed a second time. A mismatch invalidated the speculative suffix. All actual commands then took a normal physical step in order, including the stop or turn which contradicted the guess. A prior guessed movement remains visible. A slot executed at most one physical movement, including while confirming a batch. Maximum horizontal distance per slot stayed below 2.334 cm in all four cases. Browser keys in these traces were forward, neutral and a stationary change of heading.

This is favourable to continuation. It holds the actual client inputs, admission times and publication sample times fixed and can match before flushing a new physical step. It does not simulate a different stream of feedback or other actors reacting to speculative motion. Measuring on the original region stamps keeps the physical comparison aligned across policies. Simply executing later numbered inputs again would leave the original FIFO unchanged and add the speculative displacement twice.

## Results

The main walking windows contained 6,445 newly numbered inputs and 3,152 distinct published poses. Fresh movement after the producer resumed numbering supplied 1,101 inputs and 526 poses. It begins after the outage drain, so it excludes the preceding visible pause. Queue measurements end at service or validation of the exact received command. Simultaneous distance compares the recorded local physical sample to the replayed region capsule at the original region stamp.

| Continuation | Guesses / confirmed / invalidated | Guessed before client numbered | End-of-tick queue p50 / p95, walking | Queue wait p50 / p95, ms | Walking error p95, cm | Fresh post-drain error p95, cm |
|---:|---:|---:|---:|---:|---:|---:|
| 0 steps | 0 / 0 / 0 | 0 | 5 / 11 | 99.65 / 199.33 | 32.51 | 20.87 |
| 1 step | 221 / 218 / 3 | 62 | 4 / 10 | 68.30 / 169.29 | 30.18 | 18.52 |
| 2 steps | 584 / 577 / 7 | 132 | 3 / 9 | 66.44 / 165.96 | 27.84 | 16.18 |
| 4 steps | 1,524 / 1,499 / 25 | 415 | 1 / 7 | 33.54 / 133.96 | 23.19 | 11.79 |

All 9,043 actual inputs reached final confirmation in every replay. All 3 / 7 / 25 discarded guesses represented real forward displacements later contradicted by neutral inputs. The worst measured walking error rose from 39.51 cm in the control to 44.33 cm with four-step continuation, despite the gain at p95.

The current predictor restores its capsule to the pose attached to `WalkPose.applied`, then replays every remaining numbered input. Publishing a physical position which already contains provisional movement under the last confirmed number would allow the client to replay that movement again. To measure the discrepancy, we compared each physical endpoint against the exact endpoint of the confirmed sequence on the zero-guess grid. This includes residual movement from invalidated guesses. The table covers tick ends, including ticks which may not have produced a new network state.

| Steps | Tick ends deviating >1 mm from confirmed pose, of 7,055 | Maximum difference, cm | Sessions with final error >1 mm | Maximum final error, cm |
|---:|---:|---:|---:|---:|
| 0 | 0 | 0 | 0 / 8 | 0 |
| 1 | 1,756 | 4.66 | 3 / 8 | 2.33 |
| 2 | 2,016 | 9.33 | 4 / 8 | 4.67 |
| 4 | 3,201 | 18.65 | 6 / 8 | 13.99 |

Sending the exact confirmed historical pose separately can preserve reconciliation semantics. It leaves the speculative movement already seen by other actors and requires expressing which transform is provisional. In a policy that both honours stop/turn commands and prohibits changing published movement, the current server cannot know the next unreceived command.

## The two-second cut

The recorded player kept walking during each cut. Across the eight sessions the policies issued 8 / 16 / 32 guesses during the cut for horizons 1 / 2 / 4. All eventually matched. Last-input confirmation for the original full producer window advanced by 0–30 / 27–97 / 67–98 ms respectively. This measures confirmation on the frozen input timeline. It does not predict when a live client would receive an acknowledgement and begin numbering again.

For each cut and nonzero horizon the replay also changed the next unseen inputs to a stop or a 90-degree turn on their original admission timeline. It verified that the server made **identical decisions** through the entire blind burst under both alternatives. The first contradictory input became available 1.95–2.62 s after the first speculative slot across these cases. On the actual walk grid the displacement error relative to the intended controls was:

| Continuation | Simulated duration | Stop error | 90° turn error |
|---:|---:|---:|---:|
| 1 step | 16.7 ms | 2.33 cm | 3.30 cm |
| 2 steps | 33.3 ms | 4.67 cm | 6.60 cm |
| 4 steps | 66.7 ms | 9.33 cm | 13.20 cm |

These stop and turn branches are counterfactuals. The real stop conflicts in the preceding tables are observed commands. A later correction or a speculative presentation layer would constitute a different contract. There is no live trial of this policy.

## Reproduction

Build the grid-only example and run the analysis with the four frozen directories in the order below. The manifest is Grenelle `c255457cb0728d08563b6dcaf666d93bc765f092bfa600e4e7534dede62ec51c`. The program verifies each recorded pose hash and the grid assets referenced by the manifest. The output includes every session, policy, disagreement and stop/turn witness, plus pooled distributions.

```sh
cargo build --release --locked --offline -p osage-world-paris --example trace_walk_grid
python3 worlds/ville-paris/visit/route/check-walk-continuation.py \
  --grid target/release/examples/trace_walk_grid --manifest "$manifest" \
  "$captures/relative-1" "$captures/absolute-1" "$captures/absolute-2" "$captures/relative-2" > result.json
sha256sum result.json
```

| Frozen input receipt or generated result | SHA-256 |
|---|---|
| Relative 1 | `9334d98ca9c9e11f67a7a7c254cee5a1fc8c6f0b62baa12310d76c3cf99083c0` |
| Absolute 1 | `d7e5d3837e7dd00ee328aa7b08dc33844e970eede576b52081002917a1dfd9fe` |
| Absolute 2 | `5d7900922ffa9d9a4fc4bc0376728341ae2c668de2c11ed1b15556df91223689` |
| Relative 2 | `3fda655cfa3552572aa34fa3019ab7eaff8ecdd58234c7c0164aa2702cd1420b` |
| Generated result | `e75d8be2d8658627947425be68dcc011785ee61f0d08e646ec2df7aefc887580` |
