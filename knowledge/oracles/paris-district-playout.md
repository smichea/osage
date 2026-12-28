---
type: Attested Computation
title: Native playout of a crowded Paris visit
description: Compare fixed and adaptive presentation time for 4032 directed pairs with recorded arrivals and repeatable packet loss.
status: draft
tags: [oracle, paris, replication, timing]
runtime: shell
parameters:
  - { name: OSAGE_Q20_SPLIT_CLOCK, type: string, required: false }
  - { name: OSAGE_Q20_BRAKE, type: string, required: false }
  - { name: OSAGE_Q20_ENTRIES, type: string, required: false }
  - { name: OSAGE_Q20_WARM, type: string, required: false }
  - { name: OSAGE_Q20_POSES, type: string, required: false }
  - { name: OSAGE_Q20_COMPARE, type: string, required: false }
  - { name: OSAGE_Q20_REPLAY, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/paris/native/src/remote_motion/replay/district.rs
  receipt: [entries, slow, start_tick, warm_dropped, impaired, dropped, adaptive, strategy, steps_over_10cm, frames, moving, frozen, held_pct, delay_ms_p95, presentation_cm_p95, current_cm_p95]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-district-load.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T12:15:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Use a fresh [district load receipt](paris-district-load.md) containing packed_frames. No display is needed.

```sh
export OSAGE_Q20_REPLAY="$OSAGE_Q20_RECEIPT"
python3 worlds/ville-paris/check-district-load.py "$OSAGE_Q20_REPLAY" --require-budgets
cargo test --offline -p osage-paris-native --bin paris packed_walker_playout -- --ignored --nocapture --test-threads=1
```

D-519 records each observer's packets on hub ticks 211 through 359. Times are SDK arrival microseconds since the run epoch and server publication microseconds since the Unix epoch. Use the same epoch for comparison. Check 149 consecutive frames per observer, identical server timestamps, a complete stream of self positions and exact agreement of remote samples with those positions. The Python checker also compares arrivals with the original traffic trace and stamps with the hub update windows. It checks the input evidence. The Rust test computes the playout metrics.

Feed the [native buffer](../modules/paris-native.md) on a 60 Hz clock from seven seconds. Start a fresh history for the stable interval. Use both actual arrivals and a deterministic impairment schedule. For each observer seed a 32-bit linear congruential generator with 0x5190000 plus the observer index. Multiply by 1664525 and add 1013904223 modulo 2³². Use one draw for 2% loss and a second for 20–60 ms extra transit. Drop or delay a whole State together, then restore arrival order. Apply all three delay strategies to the same arrivals and reference stream. The native path calls the [current presentation function](../algorithms/remote-root-correction.md). The fixed control queries its history at a 100 ms delay. The previous adaptive control independently updates the five-gap median plus 15 ms for each accepted sample and queries the same history without display corrections.

Score frames from 8 to 11.8 seconds, end excluded. All 64 observers must have all 63 remote walkers on each of 228 frames. Interpolate reference roots at the intended delayed time and at current time separately. Count a frozen moving frame when reference speed exceeds 0.2 m/s and the displayed root moves less than 10 micrometres from the previous frame. Report this fraction, the p95 delay and both p95 Euclidean errors over all samples. Configured delay excludes transport and frame scheduling.

# Limits

The reference is the 30 Hz local Transform received by each sender. It cannot resolve sub-tick motion or establish physical accuracy. The impairment schedule acts on recorded WebSocket State boundaries and does not model QUIC fragmentation, retransmissions, connection startup, rendering or a full S5 run. A larger delay can reduce visible pauses while increasing distance from current authority. Compare both errors.

# Local evidence

On 2026-12-18 both optimized D-519 captures passed the independent
district checks. The archived Grenelle bridge and flat fixture used
the D-518 settings. The highest worker p99 step was 20.16 ms on
Grenelle and 29.38 ms on flat across their respective phases. State
traffic peaked at 112656 and 113920 bit/s respectively. Separate copies
of the Grenelle trace with a changed arrival, tick, publication time
or remote coordinate each failed the checker.

The native motion module was compiled directly as a Rust test with
cached Bevy and serde_json libraries. This avoided linking the complete
graphics client. Each result includes 919296 observer, actor and frame
combinations. The added impairment removed 185 of 9536 packets (1.94%).
Cells show fixed 100 ms followed by the original D-519 adaptive controller.

| Map and arrivals | Frozen moving frames (%) | Presentation error p95 (cm) | Current error p95 (cm) | Adaptive delay p95 (ms) |
| --- | ---: | ---: | ---: | ---: |
| Grenelle recorded | 9.47 → 1.34 | 10.90 → 7.20 | 22.63 → 28.87 | 249.38 |
| Grenelle impaired | 15.72 → 2.37 | 14.95 → 7.93 | 29.40 → 32.42 | 249.42 |
| Flat recorded | 1.36 → 1.24 | 6.61 → 5.26 | 16.26 → 25.03 | 215.37 |
| Flat impaired | 4.46 → 1.96 | 8.53 → 5.70 | 23.18 → 28.39 | 215.81 |

The adaptive controller reduces both presentation error and held
motion in these captures, while increasing distance to current
authority. The flat recorded case gains only 0.12 percentage points
of moving frames at an extra 8.77 cm of current error. This gives
a control case for future delay changes. Each map has one capture
and the replay uses one deterministic impairment sequence.

## Shorter delay with bounded corrections

D-520 through D-522 compare the [current controller](../algorithms/remote-root-correction.md) with the D-519 adaptive controller. Set `OSAGE_Q20_COMPARE=1` for the pinned crowd comparison. Require at least 10% lower current p95 error, allowing at most 1 cm more presentation p95 error, 0.5 percentage points more frozen motion and 0.1 percentage points more root steps over 10 cm. Count large steps over all 919296 samples. The two original plus two fresh captures all passed both the input checker and these criteria on 2026-12-18.

Advancing presentation by 40 ms alone raised large steps on the first impaired flat trace from 1173 to 5011. Spreading the entire correction over 100 ms raised holds to 2.58% from 1.96% and failed the current-error target. The selected correction takes 5.5 cm immediately and fades the remainder over 50 ms for corrections up to 50 cm. The table shows the original adaptive control followed by the final native result. The fixed control remains in the output.

| Capture | Holds (%) | Current p95 (cm) | Presentation p95 (cm) | Steps over 10 cm |
| --- | ---: | ---: | ---: | ---: |
| Grenelle 1 | 1.34 → 1.33 | 28.87 → 24.49 | 7.20 → 7.15 | 552 → 0 |
| Grenelle 1 impaired | 2.37 → 2.65 | 32.42 → 28.55 | 7.93 → 8.21 | 2002 → 858 |
| Flat 1 | 1.24 → 1.22 | 25.03 → 20.70 | 5.26 → 5.29 | 0 → 0 |
| Flat 1 impaired | 1.96 → 2.32 | 28.39 → 24.37 | 5.70 → 6.14 | 1173 → 528 |
| Grenelle 2 | 1.28 → 1.28 | 28.91 → 24.57 | 7.20 → 7.14 | 730 → 0 |
| Grenelle 2 impaired | 2.39 → 2.67 | 32.35 → 28.62 | 8.00 → 8.32 | 2187 → 953 |
| Flat 2 | 1.31 → 1.30 | 24.94 → 20.60 | 5.22 → 5.27 | 0 → 0 |
| Flat 2 impaired | 2.02 → 2.40 | 28.36 → 24.29 | 5.70 → 6.15 | 1178 → 562 |

## Separate corridor check

Use the [corridor driver](../algorithms/spatial-membership.md) with OSAGE_PASSER_TRACE=1, 31 players plus one observer, spatial policy, WebTransport and the isolated S5 profile. Run the native corridor_pose_replay test with OSAGE_PASSER_REPLAY pointing at the resulting poses.json file and OSAGE_PASSER_HZ set to 30, 60 or 120. PASSER_CONTROL reports the old adaptive buffer on the same samples. The original gate still requires fewer than half the fixed controller's holds and no worse presentation p95 error wherever fixed holds exceed 10%.

One 20-second-per-phase capture terminated during trace writing and was discarded. Two complete captures used eight seconds per phase and 32 patrollers. On the earlier sender build (digest prefix e6ebd2efd), movement transit reached 333 ms p95. At 60 Hz the fixed control held 65.51% of moving frames, the original adaptive controller 34.56% and the shorter buffer without reserve 36.50%. Both adaptive variants failed the gate. With the D-522 reserve the result was 30.94%, with 0.60 m presentation p95 error and 1.14 m current p95 error. The severe stall remains visible.

The rebuilt sender (2d11e45c5) used fixed walking and OSAGE_CORRIDOR_IDENTITY_DEFAULTS=1. At 60 Hz movement holds were 5.16% fixed, 1.10% original adaptive and 1.39% final. The final controller reduced current p95 error from 39.45 to 33.88 cm against the original adaptive control. On the plateau holds rose from 0.78% to 1.59%. These runs change several conditions and cannot isolate a sender improvement. The final buffer passed the existing corridor gate on both captures at all three frame rates. These are root position checks without a rendered scene.

## Supplemental translations (D-535 and D-536)

Use a fresh D-536 [district capture](paris-district-load.md) with
`OSAGE_Q20_RESIDENTS=async`. Run the original cold check and then
the following comparison on each independently verified receipt.

```sh
OSAGE_Q20_POSES=1 OSAGE_Q20_WARM=1 cargo test --offline -p osage-paris-native --bin paris packed_walker_playout -- --ignored --nocapture --test-threads=1
```

With OSAGE_Q20_POSES set, add a fourth track per pair. Feed it full
transforms first, then the actual public WalkPose translation when
its applied sequence advances beyond zero and the last observed value.
The track rejects duplicate and older ticks. No sender reference enters
the estimator. The trial measures only translation. It has no evidence
about interpolated heading or movement through a changed obstacle.

The warm option adds ticks 190 through 210 before the original window
and schedules them with the same generator seeded at observer index
plus 64. Merge the two schedules by arrival. Keep the same 228 scored
frames, 4,032 directed pairs and original packet loss schedule. Missing
the first sample for any pair fails the run. Without the warm option
the comparison still begins with an empty history at seven seconds.
Compare with the native track separately on both schedules. Require
a quarter fewer held moving frames, at most 1 cm extra p95 error in
either measure and at most 0.1 percentage points more steps over 10 cm.

On two D-535 receipts all 52,349 public translations matched the
sender references. Cold replay on recorded arrivals reduced holds
from 14.72 to 11.26 percent and from 15.26 to 11.30 percent. The first
missed the hold target. With loss both cold runs failed at frame 479
because one pair lacked a starting sample. These failures remain part
of the evidence.

## Sparse stops and entry history (D-537 and D-538)

With 21 extra packets per reader, D-535 supplemental translations
increased recorded holds from 9.33 to 9.75 percent and 9.88 to 10.09
percent. They remain a replay experiment. A separate comparison
uses transforms alone. OSAGE_Q20_BRAKE selects the D-522 baseline
and the native deceleration trial. The trial must satisfy the same
four motion gates and reduce the fraction of moving references shown
at less than 0.2 m/s. The latter counts slow travel even when a root
moves too far to count as a freeze. Run one comparison at a time.

```sh
OSAGE_Q20_WARM=1 OSAGE_Q20_ENTRIES=1 OSAGE_Q20_BRAKE=1 cargo test --offline -p osage-paris-native --bin paris packed_walker_playout -- --ignored --nocapture --test-threads=1
```

With OSAGE_Q20_ENTRIES set, initialize the controls and trial through
the native entry path with each observer's reliable snapshot tick and
position. Require warm history and a verified D-538 capture. Preserve
all 185 original simulated losses and 18 additional warm losses.
Earlier movement before tick 190 is absent from this replay. The first
velocity estimate can span a longer interval than in a running client.

Without reliable entries the first warm receipt lacked a transform
at frame 479 for observer 8 and actor 1149 under loss. The schedule
removed ticks 205, 223 and 232. The next update arrived at tick 243.
On recorded arrivals braking reduced holds from 9.33 to 4.82 percent.
On the other receipt it reduced holds from 9.88 to 4.98 percent and
from 12.09 to 6.80 percent with losses. The four pinned D-520 checks
and both corridor runs at all three frame rates passed.

Two fresh D-538 receipts had 4,096 reliable entries each and all
9,536 packed slots. Both passed structural verification. Both failed
the strict district convergence step budget on worker 0 at 50.49 and
52.44 ms p99 respectively. The comparison below concerns presentation
of the observed streams. It does not certify server capacity.

Each cell compares D-522 with D-537 over 919,296 samples.

| Capture | Holds (%) | Slow frames | Current p95 (cm) | Presentation p95 (cm) | Steps over 10 cm |
| --- | ---: | ---: | ---: | ---: | ---: |
| A | 9.00 → 4.62 | 123977 → 107894 | 47.56 → 47.44 | 19.75 → 19.54 | 6101 → 6007 |
| A with loss | 11.93 → 7.09 | 151373 → 132868 | 53.97 → 53.67 | 22.88 → 22.71 | 7808 → 7741 |
| B | 9.03 → 4.59 | 124789 → 107462 | 47.65 → 47.56 | 19.69 → 19.45 | 5737 → 5663 |
| B with loss | 12.06 → 6.89 | 151358 → 132289 | 54.02 → 53.72 | 22.64 → 22.44 | 7846 → 7792 |

Each case passed all five motion checks. Delay p95 remained 340 ms.
The test exercised the native motion module directly with cached Bevy
and serde_json libraries. No rendered image or foot contact was scored.

## WebSocket comparison (D-541)

Replaying the four [socket comparison captures](paris-district-load.md#websocket-send-timing-d-541)
with entries, warm history and braking passed all five D-537 motion
checks in each run. Each pair below lists ordinary then immediate sends.

| Pair | Recorded holds (%) | Impaired holds (%) | Recorded current p95 (cm) | Impaired current p95 (cm) |
| --- | ---: | ---: | ---: | ---: |
| 1 | 4.58 → 4.46 | 6.98 → 6.66 | 47.81 → 47.51 | 54.20 → 53.49 |
| 2 | 4.36 → 4.23 | 6.51 → 6.66 | 47.52 → 46.91 | 53.71 → 53.44 |

The socket change provided a larger timing margin. The effect on
recorded holds was small and impaired holds moved in opposite
directions across the two pairs. The 340 ms p95 presentation delay
persisted. Improving the cadence of remote samples remains open.

## Separate clock replay

Use the verified D-541 receipt in OSAGE_Q20_REPLAY. Start with the
other optional comparison variables unset. The combined trial runs as
follows.

```sh
OSAGE_Q20_WARM=1 OSAGE_Q20_ENTRIES=1 OSAGE_Q20_POSES=1 OSAGE_Q20_SPLIT_CLOCK=brake cargo test --offline -p osage-paris-native --bin paris packed_walker_playout -- --ignored --nocapture --test-threads=1
```

D-543 uses `OSAGE_Q20_SPLIT_CLOCK=1` with the same flags. D-545 uses
`OSAGE_Q20_SPLIT_CLOCK=transform` with OSAGE_Q20_POSES **unset**.
Each compares with D-537. The augmented track uses only delivered
positions. After each insertion restore the full transform track's
delay history, including any late packet reserve. Slewing leaves the
instantaneous delay unchanged on insertion. Check equal delays on
every rendered sample. D-544 and D-545 extend the finite D-537 stop
to short extrapolated segments. No bytes are added to the capture.

The following percentages count moving frames with displacement below
0.01 mm. Each row covers 919,296 observations per strategy. Error and
step columns compare D-537 with D-544. Impaired runs drop 185 packed
and 18 warm packets before adding jitter.

| Run | D-537 | D-543 | D-544 | D-545 | Current p95 (cm) | Presentation p95 (cm) | Steps over 10 cm |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A1 | 4.58 | 4.98 | 3.04 | 4.08 | 47.81 → 40.23 | 19.95 → 15.25 | 5874 → 2673 |
| A1 impaired | 6.98 | 6.61 | 4.11 | 6.15 | 54.20 → 45.17 | 22.92 → 16.83 | 7664 → 3712 |
| B1 | 4.46 | 5.09 | 3.00 | 3.96 | 47.51 → 40.15 | 19.70 → 15.22 | 5984 → 2555 |
| B1 impaired | 6.66 | 6.81 | 4.03 | 5.83 | 53.49 → 44.87 | 22.36 → 16.67 | 8061 → 3808 |
| B2 | 4.23 | 4.61 | 2.70 | 3.78 | 46.91 → 39.80 | 19.31 → 14.89 | 5503 → 2506 |
| B2 impaired | 6.66 | 6.34 | 3.73 | 5.86 | 53.44 → 44.77 | 22.38 → 16.46 | 7686 → 3764 |
| A2 | 4.36 | 4.92 | 2.92 | 3.98 | 47.52 → 40.08 | 19.75 → 15.29 | 5833 → 2682 |
| A2 impaired | 6.51 | 6.52 | 3.88 | 5.74 | 53.71 → 44.93 | 22.40 → 16.75 | 7478 → 3925 |

D-543 and D-545 missed only the 25 percent hold reduction on every
schedule. D-544 passed all five checks including the slow-frame test.
Delay p95 remained 340 ms. This comparison doubles track storage and
copies up to five intervals per insertion. The same recordings informed
the follow-up trials. Independent traces, full heading coverage and
a freshness guarantee for live WalkPose data remain outstanding.

### Earlier captures held out from D-543 through D-545

Run the unchanged D-544 trial against six preceding async captures
with the same fixture. Require structural validation before replay.
Runs 16 and 17 failed packed frame count and were excluded. Runs 13
and 14 missed the worker 0 convergence step budget. Run 15 missed
the packed worker 0 and dispersing worker 3 step budgets. Only run
18 passed the full load check. All four complete captures passed
the five motion checks on both schedules.

| Run | Recorded holds (%) | Impaired holds (%) | Recorded current p95 (cm) | Impaired current p95 (cm) |
| --- | ---: | ---: | ---: | ---: |
| 13 | 4.62 → 3.07 | 7.09 → 4.22 | 47.44 → 40.07 | 53.67 → 44.85 |
| 14 | 4.59 → 2.98 | 6.89 → 4.00 | 47.56 → 40.22 | 53.72 → 44.96 |
| 15 | 4.80 → 3.20 | 7.01 → 4.17 | 48.28 → 40.57 | 53.91 → 44.96 |
| 18 | 5.01 → 3.14 | 7.34 → 4.23 | 48.66 → 40.25 | 54.66 → 45.12 |

These recordings still share the same scripted input patterns.
In the [numbered walker](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/lib.rs),
an idle fixed step can update the transform on the support grid while
the last applied sequence and acknowledgement stay unchanged. A reader
seeing that sequence for the first time cannot infer freshness from
sequence progression alone.

## Certified native playback (D-547)

Use a validated [D-546 capture](paris-district-load.md#remote-translation-certification-d-546)
with publication enabled. The native path consumes only flagged
coordinates from the actual receipt. All other comparison settings
match D-544.

```sh
OSAGE_Q20_WARM=1 OSAGE_Q20_ENTRIES=1 OSAGE_Q20_POSES=1 OSAGE_Q20_SPLIT_CLOCK=certified cargo test --offline -p osage-paris-native --bin paris packed_walker_playout -- --ignored --nocapture --test-threads=1
```

The first enabled release capture passed all five playback checks on
both schedules. The native result matched D-544 over 919,296 samples
per schedule. Delay p95 remained 340 ms. The server missed convergence
and packed step limits. These are playback measurements only.

| Schedule | Holds (%) | Slow frames | Current p95 (cm) | Presentation p95 (cm) | Steps over 10 cm |
| --- | ---: | ---: | ---: | ---: | ---: |
| Recorded | 4.56 → 3.04 | 109052 → 73342 | 47.96 → 40.77 | 19.78 → 15.36 | 6467 → 3321 |
| Impaired | 6.64 → 4.11 | 131080 → 86539 | 53.53 → 45.29 | 22.42 → 16.85 | 8324 → 4587 |

The second enabled capture passed the server budgets and all five
motion checks. The recorded schedule reduced holds from 5.01 to
3.16 percent, current p95 error from 49.20 to 41.24 cm and steps
over 10 cm from 6,999 to 3,358. With impairments the corresponding
results were 7.05 to 4.07 percent, 54.75 to 45.86 cm and 8,570 to
4,455 steps. Delay p95 remained 340 ms. The headless Bevy replica
test also exercised a pose followed by a same-packet full transform,
an unmarked stale point and reliable re-entry.
