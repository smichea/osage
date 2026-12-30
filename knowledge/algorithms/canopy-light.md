---
type: Algorithm
title: Directional exposure from canopy insertions
description: Integrate a light-aligned density grid over retained blade and flower origins to tint instanced crowns.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/canopy-light.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, vegetation, lighting, procedural]
sources:
  - id: occlusion
    title: Dynamic Ambient Occlusion and Indirect Lighting
    resource: https://developer.nvidia.com/gpugems/gpugems2/part-ii-shading-lighting-and-shadows/chapter-14-dynamic-ambient-occlusion-and
generated: { by: "OpenAI/Codex", at: "2026-12-29T22:13:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Similar lighting on all sides of a [reduced crown](tree-level.md)
can flatten the appearance of the canopy. Capturing a high-resolution
shadow map for every streamed tree has a separate rendering cost.

# Idea

Approximate occlusion by a local field.[^occlusion] The insertion
points of instanced leaves and flowers are already available when
the worker builds the [tree](tree-assembly.md).

# Method

1. Transform the world sun into local coordinates by inverse yaw.
   Build a perpendicular frame, using an alternate reference axis
   for a vertical sun. Project the retained insertions into the frame.
2. Fit the points into a cubic grid of side n with one border cell.
   Deposit n squared divided by the number of instances at each
   rounded position. Distribute this mass across adjacent rays with
   a separable one-quarter, one-half, one-quarter kernel.
3. Along each ray integrate from the sun towards the canopy interior,
   counting half the current cell. Sample this integrated field
   trilinearly at each original point. Use exp of minus 1.65 times
   this depth as exposure.
4. Multiply the linear tint by 0.45 plus 0.80 times exposure for
   leaves or 0.74 plus 0.36 times exposure for blossoms. Apply once
   to fresh instance colours. Keep the original transform matrices.

# Invariants

The geometry, season, instance order and attachment points remain
unchanged. Empty layers are valid. A zero direction is invalid.

# Cost

For m instances the work is linear in m plus n cubed. Temporary
arrays take 12m plus 4n cubed bytes. The workshop uses n equal to
20. The shader requires no additional texture for this effect.

# Failure modes

This is a directional approximation. It ignores blade area, actual
light transport, neighbours and woody occluders. Repeated application
compounds the tint. A moving sun requires rebuilding from fresh data.

# Alternatives

A shared shadow map responds to moving lights and neighbouring trees.
A simple vertical colour gradient costs less and ignores placement yaw.

# Oracle

Run `node --test crates/osage-procedural/web/forest-transition.test.mjs`.
Reverse the light over a vertical stack. Verify deterministic tint
order and compare the matrices with the original buffer.

# Reuse

Call `canopyLight(group, yaw, sun)` on a fresh tree with direct
instanced children. Pass yaw in radians and the direction toward
the light. Upload the resulting tints with the geometry.

[^occlusion]: Michael Bunnell, GPU Gems 2, chapter 14. The grid here uses one direction.
