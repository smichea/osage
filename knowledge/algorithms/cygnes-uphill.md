---
type: Algorithm
title: Cygnes uphill prediction
description: Recover horizontal progress on an incline with a second grounded capsule sweep.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walker.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, prediction]
sources:
  - id: rapier
    resource: https://rapier.rs/docs/user_guides/javascript/character_controller/
    title: Rapier character controller
generated: { by: "OpenAI/Codex", at: "2026-12-16T23:48:25Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The Paris server spends a walking stride in the horizontal plane and samples the destination height. Projecting a downward request onto a rising surface in the local controller loses horizontal distance on every step.

# Idea

Ask Rapier[^rapier] to sweep along the floor with a small downward bias. Keep the original sweep available if the capsule loses contact.

# Method

After the usual sweep and stall recovery, check for a missing ground contact or whether the displacement fell short along the requested horizontal vector d by a dot product above 0.000001 square metres. Cast down the capsule axis, excluding the walker, to 30 mm below its feet. Require a climbable Cygnes face. Compute the rise from its normal as −(dx nx + dz nz) / ny. For positive rise, sweep the same capsule with the original horizontal vector and that rise minus half the controller offset. If still airborne, try four times the offset downward. If grounded progress is below half a stride, try a tangent sweep. Among grounded sweeps keep the one making the most progress along d. Keep the original sweep if none is grounded.

# Invariants

Commit once per substep. Keep obstacles in every sweep. Leave server commands, clocks and the authority unchanged.

# Cost

One shape scan at creation, then at most one extra ray and up to three extra controller sweeps per affected step. No frame time measurement.

# Failure modes

A centre ray can miss a ledge or sample a different face from the capsule near a seam. The 4 mm bias depends on this controller and stride. A purely tangent retry lost contact in the trial.

# Alternatives

Keeping constant speed along the surface still shortens the horizontal stride. Snapping directly to the predicted destination would bypass obstacle checks.

# Oracle

The [uphill trial](../oracles/grenelle-route-geometry.md#cygnes-uphill-prediction-trial-2026-12-17) compares prediction at acknowledgements and tests a wall and low ceiling. The [delayed replay](../oracles/grenelle-route-geometry.md#delayed-uphill-confirmations-2026-12-17) also tests the smoothed position with up to 36 pending commands.

# Reuse

Limited to collider/cygnes. Recheck bias, step rate, support attribution and the authority's movement convention before extending to another surface.

[^rapier]: Rapier [character controller guide](https://rapier.rs/docs/user_guides/javascript/character_controller/).
