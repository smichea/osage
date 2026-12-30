---
type: Algorithm
title: Continuous handover between tree cards and streamed meshes
description: Tilt a shared card across view boundaries and use complementary pixel masks to admit or retire real geometry within a fixed resident count.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/forest-transition.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, rendering, geometry, performance]
sources:
  - id: transitions
    title: ProcThreeTree impostor coverage controls
    resource: https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/impostor.js
  - id: hash
    title: Three.js material coverage
    resource: https://threejs.org/docs/pages/Material.html#alphaHash
  - id: study
    title: Distinguishing and switching trees in a fixed stand
    resource: https://github.com/smichea/osage/blob/main/research/trees-continuity.md
generated: { by: "OpenAI/Codex", at: "2026-12-29T22:13:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A [forest projection](tree-forest.md) has neither shoot addresses
nor compatible triangles for [branch transitions](tree-transition.md).
A change of camera can move between two projections or replace a
projection with a newly streamed tree.

# Idea

Blend the three views on one plane. For switching geometry, split
screen samples between the projection and the whole mesh.[^transitions]
Use an ordered, stable coverage test.[^hash] The projection remains
available between two successive mesh levels.

# Method

1. Subtract the tree centre from the eye. Use the normalised vertical
   component to form a smooth cubic weight from 0.60 to 0.79.
   Below the interval use the upright plane facing the camera. Above
   it use the horizontal crown plane rotated by the placement yaw.
2. Within the interval rotate the plane's up axis toward the
   horizontal, interpolating the vertical extent toward the diameter.
   Expand the geometry to span a square diagonal. Express the top UV
   in the tree's local frame. Clear samples outside each footprint.
   Blend the two premultiplied side colours near their directional
   boundary and blend that result with the overhead sample.
3. For each desired resident increase its mesh fraction by elapsed
   milliseconds divided by 240, capped at one quarter per draw.
   Decrease by the same rule for a retiring resident. Immediately
   release invisible records. Reverse an incomplete retirement when
   the same level is requested again.
4. While a retirement is visible, retain existing records and
   postpone new loads. Once free, let the single-flight loader
   process the latest requested levels. A replacement passes through
   the projection, avoiding a second mesh for that tree.
5. In both shaders extract three low bit pairs of the integer pixel
   coordinates. For each pair x,y append the base-four digit
   2 times their exclusive-or plus y. Add one half and divide by 64.
   Keep the mesh below its fraction and the card at or above it.
   Use the same threshold for every material of that tree.

# Invariants

An ordinal has at most one resident mesh. At coincident samples each
screen location belongs to one of the two representations, even
with opaque depth writes. After settling, each visible ordinal
uses one representation. No permanent second plane is required.

# Cost

The uniform version uses two extra float components per placement, one to three texture
samples per card fragment, and a larger quad near the horizon of the
top view. Each fading mesh submits one extra card. Geometry upload
and additional frames can increase latency. [Mixed-resolution pages](forest-packing.md)
add a bound on the tilted span and split out pure projections.

# Failure modes

Mismatched silhouettes can expose the background. The ordered mask
can be visible during a slow swap. Strongly asymmetric trees may
show a double contour. A busy renderer can take longer than the
nominal duration. A complete season or style rebuild resets the pool.

# Alternatives

A denser [view ring](foliage-views.md) improves horizontal parallax.
Keeping two mesh levels would permit a direct transition at a
higher peak allocation. Economy mode selects the closest view.

# Oracle

Run `node --test --test-isolation=none crates/osage-procedural/web/forest-transition.test.mjs`.
Check reversals and the maximum transfer on an eight by eight
block. Compare fixed-camera browser readbacks separately.[^study]

# Reuse

Wrap `forestResidency` in `forestTransition`. Supply the current target,
visible indices and timestamp on each update. Redraw while moving.
Share a coverage uniform between every material on the resident.
Pass the eye to the blended batch. Clear the wrapper on season change.
Use instant admission for settled benchmarks or reduced motion.

[^transitions]: SamG-Coder and contributors, MIT, version 2.31.0.
[^hash]: Three.js documents the trade between coverage and grain.
[^study]: Matched camera and fixed placement tests for the forest.

## Optional longer handover

The forest adapter accepts a third argument to bound the coverage
advance per frame by the reciprocal of a step count. The sparse
renderer selects eight steps and translates each 8 by 8 mask by
a deterministic integer offset in both shaders. The rank set in
each tile stays unchanged. The close mesh can integrate canopy
light on a 32-cubed grid. See [screen demand](forest-detail.md).
