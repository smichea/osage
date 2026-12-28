---
type: Algorithm
title: Clearing transient foot height after a full acknowledgement
description: Avoid counting local capsule clearance twice when walking prediction resumes.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/prediction.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, prediction]
sources:
  - id: smoothing
    title: Walking display correction and recovery
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/walk-handoff-display.md
generated: { by: "OpenAI/Codex", at: "2026-12-18T21:42:17Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A full acknowledgement replaces local capsule feet with grid feet.
The next sweep restores local clearance. Repeatedly preserving that
same difference in the display offset can accumulate visible height.

# Idea

Keep the ordinary display correction[^smoothing] during a pause and
remove its transient vertical component when a new sweep begins.

# Method

On the experimental Passy walker require a positive acknowledgement,
no pending commands, a measured avenue contact and a vertical change
and total offset each within 30 mm. Exclude handoff, correction caps
and swept recovery. Record the signed change in the display base
height. Multiply that component by the same exponential decay as the
offset. Subtract the remainder once before the next physical sweep,
including an idle support check. Clear it on a relocation reset.

D-637 uses the same timing and exclusions on road contacts. Limit
absolute measured clearance and vertical change to 30 mm and total
offset to 60 mm. If the vertical change reinforces the offset,
retire only the part above 20 mm, capped at the change itself.
The retained part continues to decay. This adds scalar arithmetic
on full corrections without changing the state size.

# Invariants

Physical positions, input history, horizontal offsets and acknowledged
sequences are independent of this component. Zero-time display reads
leave the correction unchanged. A same-sequence adjustment retains its
own contribution.

# Cost

One scalar per predictor, constant work per display sample and sweep.

# Failure modes

A small terrain mismatch may be indistinguishable from contact
clearance. The measured result is specific to the Passy visit.
With pending movement the replay already supplies local contact and
the extra correction is disabled. The checks sample predicted display
coordinates without rendering or packet loss.

# Alternatives

D-635 measured a −12.725 mm local discrepancy plus a −20.719 mm
offset on road at step 3198. D-636 retired the whole small road
correction. This reduced the maximum displayed error to 18.22 mm
but raised the largest error change from 16.42 to 21.29 mm.

Ordinary exponential decay preserves all discrepancies until they
fade. A global change of decay rate would also affect horizontal
motion and unrelated corrections.

# Oracle

The [Passy replay comparison](../oracles/grenelle-route-geometry.md#passy-kerb-crossings)
compares physical traces, display positions and vertical error changes.
The full [chain trial](../modules/paris-street-prediction.md) checks
the display maximum below 30 mm and peak change below 17 mm.
D-637 reduced the former from 33.44 to 26.13 mm. All eight physical
hashes, horizontal display maxima and peak error changes matched
D-635. Summed squared error changes increased 0.134% overall,
up to 0.429% in one schedule. The four delayed trials were unchanged.
This bounds the worst discrepancy without demonstrating smoother
motion overall.
The synthetic plane test covers pauses, refinements and relocations.

# Reuse

Compare against a real grid and local collision mesh before selecting
other surfaces. Recheck display continuity as well as positional error.

[^smoothing]: [Walking display correction](walk-handoff-display.md).
