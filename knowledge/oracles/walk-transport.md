---
type: Attested Computation
title: Walking through an interrupted simulated transport
description: Drive the browser predictor and Rust input queue together with independent offers, split state receipts and door updates.
status: draft
tags: [oracle, walking, replication, timing]
runtime: shell
parameters:
  - { name: OSAGE_CREDIT_RUNS, type: string, required: true }
  - { name: OSAGE_WALK_MANIFEST, type: string, required: true }
  - { name: OSAGE_WALK_WASM, type: string, required: true }
  - { name: OSAGE_WALK_TURNS, type: string, required: false }
  - { name: OSAGE_WALK_LOSS_SWEEP, type: string, required: false }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/walk_steps/credit/transport.rs
  receipt: [turn, arm, guard, paired, posePart, latency_ms, commands, offer_sha256, split, partialAcks, before_m, recovery_m, ageSweep, comparison, scenario, results, regular, recorded, times, held, all_windows, visits, gaps, opportunities]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-walk-transport.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-13T17:37:22Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

For the [uninterrupted paths](../algorithms/walk-turn-prefix.md), set `OSAGE_WALK_TURNS=1` and leave `OSAGE_WALK_LOSS_SWEEP` unset. Check the same manifest, Wasm and trace hashes. Each of 54 paths has one packet digest across all presentation variants. Compare approach and return error separately, then measure contact, reversal and settlement on the same virtual draws.

Set `OSAGE_WALK_TURNS=recorded` for six shifted starts and four windows of measured draw intervals per path. Keep a single sender and service history. Compare regular, recorded and gap-filled schedules. The [summary](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/replay-walk-turns.mjs) checks path uniqueness, preservation of original timestamps and gap bounds. Report per-window passes separately from paths passing every window. The inserted draws assume free presentation work.

Set `OSAGE_WALK_TURNS=timers` to replace fixed gap controls with [observed timer completions](../algorithms/walk-frame-gaps.md). Require a single page realm and keep the original trace digest with each visit. The recorded and regular controls use the same presentation variants as the fixed gap experiment.

Use the [transport matrix](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#walking-with-independent-simulated-delivery) after the [authority replay](walk-authority-credit.md). Check the manifest, contact assets, Wasm and browser trace hashes. Keep only the initial foot, direction, door geometry and physical controls from each capture. Start with empty queues and drive the production sender at 60 Hz. Each offer has its own delivery decision. The Rust test returns every applied sequence, time and foot along with the admitted tail. Compare paired steps with [elapsed credit](../algorithms/walk-service-credit.md) on the same virtual clock.

Each [split datagram](https://github.com/smichea/osage/blob/main/crates/osage-server/src/webtransport.rs) contains complete components. Exercise both placements of the walking pose. Only its own receipt can acknowledge a command. Count complete, partial and unseen ticks separately and deliver the reliable door change independently. Require saturation, drain release, agreement after release, and crossing only after restoration. Check travel against both the first near-contact step and the final closed position.

Sample simultaneous horizontal error every millisecond. During drain after an observed opening, use a second browser capsule to compare holding the last pose, applying all outstanding inputs and replaying at most the admitted prefix according to pose age. Use the [same view as the frame replay](../algorithms/walk-drain-view.md) for the latter. Advance one step per full 1/60 s since preparation and fall back to ordinary prediction for negative ages. Recompute at receipt and client step times. Perturb age independently of delivery. These alternatives leave input history and acknowledgements unchanged.

Synthetic delays, a writable sender, an idealized level support grid, and the known preparation clock limit transfer to live visits. The actual browser and server still need a separate measurement of timing and visible motion.

After full drain release, evaluate the [bounded restart](../algorithms/walk-restart-view.md) at the sampled command and acknowledgement times. Keep the original result, the restarted interval and the combined recovery interval separate. Verify that the final projected position still agrees at the original acknowledgement.

The same command writes the [queued delivery comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#serving-the-walker-before-other-components) separately in `transport-queue.json`. At 40 and 80 ms, compare arrival order, [pose priority](../algorithms/walk-split-queue.md), priority with original component losses, and priority with an eight-slot age limit. Use the same available slots in each group and recompute sender feedback. Count bytes offered and lost for both classes. Preserve all pre-cut measurements. Report the first accepted pose with a post-restoration step on the observed open panel, drain release and final agreement.

Sample the combined projection at 60 Hz. From the last pre-restoration point, limit horizontal displacement to two walking steps per draw through the end of the run. Check the last point against the authority and compare recovery p95 with and without the cap. This control assumes straight level movement.

For the [early loss sweep](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#moving-one-pose-loss-across-restoration), set `OSAGE_WALK_LOSS_SWEEP=1` for strict and bounded priority or `latest` for replacement of queued cumulative poses. Use paired service. Separate input transit, service, publication, waiting for a replacement tick, outbound queue, return transit and the next draw. Replay each start and pose placement independently. Count misses before the first moving receipt, during the remaining drain and after sampling resumes. Starting at the last fixed foot before receipt, subtract two walking steps of reach per eligible draw from the horizontal distance to the region, clamping at zero. This bounds what any later display correction can achieve with the same cap.

The [comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-walk-loss.mjs) consumes all three runs. Check phase sums, the nearest-rank threshold over 90 draws, matching fixed-loss controls and completeness of the matrix. Retain the range over the twelve starts and placements per cell.

In replacement runs, compare [restart reserves](../algorithms/walk-restart-view.md) of one through four steps on the same receipts. Check first movement identity, the unchanged error floor before sampling resumes, and final travel by the original acknowledgement. Report the first draw within one millimetre of the final foot after release. These alternatives assume the original sampled commands, regardless of what a user might do in response to slower initial motion.

For the [repeat experiment](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#reusing-a-superseded-pose), use `OSAGE_WALK_LOSS_SWEEP=single`, `repeat`, `align` and `jitter`. Place losses on transmission slots. Compare no loss, each single loss and each adjacent pair over six slots. In the aligned run restore the original slot order and account for the additional superseded pose. In the last run drop the original moving pose and vary only the copy delay at 80 ms. The [comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-walk-repeat.mjs) checks the occupied slots shared by each pair, the extra tail, lost and delayed siblings, duplicate suppression, sender feedback, pose age and the four restart reserves. Distinguish the repeated transmission that first delivers a pose from one that reaches an already reconciled predictor.
