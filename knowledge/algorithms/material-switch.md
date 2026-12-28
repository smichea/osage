---
type: Algorithm
title: Projected area and material program changes
description: Accumulate projected area across consecutive unresolved draws to avoid repeatedly switching shader programs for a small view.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-masonry.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, procedural, textures, rendering, lod]
sources:
  - id: design
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1070--account-for-projected-area-before-changing-a-material-program
    title: Account for projected area before changing a material program
  - id: coverage
    resource: https://doc.babylonjs.com/features/featuresDeepDive/mesh/LOD/
    title: Babylon.js levels of detail
  - id: bounds
    resource: https://zeux.io/2023/01/12/approximate-projected-bounds/
    title: Approximate projected bounds
  - id: groups
    resource: https://meshoptimizer.org/
    title: meshoptimizer cluster bounds
  - id: queries
    resource: https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/beginQuery
    title: WebGL 2 queries
generated: { by: "OpenAI/Codex", at: "2026-12-21T16:13:34Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A small target and a large display can use the same material
in succession. Even when the [projected cell](projected-cell.md)
test allows a cheaper shader, repeatedly changing the program
can cost more than shading a few pixels in the small target.

# Idea

Estimate how much of a view is occupied by a surface[^coverage].
Use absolute pixels to account for the resolution of the target.
Count only consecutive draws that could safely omit the detail.
Keep the detailed program until the total warrants a change[^design].

# Method

During the static grid scan, take successive groups of triangles
in index order. Use the larger of 32 and the triangle count
divided by 64 rounded up. Record a local box, enclosing radius
and sum of triangle areas for each group[^groups]. Keep the
original quality bounds and geometry.

For a perspective view reject a group outside the frustum
using its transformed sphere. Take the nearest depth of the
box by subtracting the dot product of its half extents and
the absolute depth row of the model-view linear transform
from its centre depth. A box can give a much tighter depth
than its sphere for a long thin surface[^bounds]. If that
depth reaches the near plane, charge the full viewport.

Bound radial slope with the sphere's centre and radius at
that depth. Multiply local area by the square of the maximum
stretch bound. The cross product of the two screen gradients
contributes the product of the focal lengths in pixels, times
the square root of one plus slope squared, divided by depth
squared. Sum over visible groups. Orthographic views use
only the focal lengths, stretch and total area. Cap the result
at the active viewport area.

Track eligibility per camera. Accumulate estimated pixels on
the shared material. Reset the sum whenever detail might be
visible, including an unsupported submission. Switch as soon
as the accumulated estimate reaches the budget. Retain the
cheaper program while eligible. Restore the original on the
first draw that needs it.

# Invariants

Only the independent cell test can establish that omitting
the effect is safe. A poor area estimate affects cost. A
reflection never delays the return to detail in a close view.
Changing the budget leaves the texture pyramid, shadow passes
and geometry alone.

# Cost

The static scan adds one cross product and three box updates
per triangle. Each group uses eight doubles. Up to 64 groups
occupy 4,096 bytes per prepared wall. Perspective estimation
visits those groups only while considering a switch to the
cheaper shader. Orthographic estimation has constant cost.
There is no GPU readback or additional render pass at runtime.

# Failure modes

Occlusion, back faces, clipping and poorly ordered triangles
can inflate the estimate. The viewport cap can understate
work with overdraw or multisampling. Pixel counts are proxies
for cost. A large reflection alternating with a close view
can still trigger two program changes per frame. The threshold
requires calibration for other hardware and shading costs.

# Alternatives

Using only target size misses a small object on a large display.
One magnification for the whole wall overcharges long surfaces.
A permanent area cutoff also excludes stationary small views.
WebGL 2 visibility queries[^queries] answer whether any samples
passed, which cannot directly provide an area.

# Oracle

Use the [long wall checks](../oracles/surface-budgets.md#long-walls)
for program choices, warm lookups, transitions, masked coverage
and timing. See the [comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#switching-cost-on-small-surfaces-d-1070).

# Reuse

Pass `{geometry, bounds, switchPixels}` to
`useMasonryColour` on a static wall. The initial setting is
16,384. Zero selects immediate switching. To estimate work in
another static grid consumer, supply a reusable object as
the fourth argument to the function from `surfaceCellView`.
Read `area` after the call. Set `maxStep` to skip area work
when the projected step exceeds the application's threshold.

[^design]: [D-1070](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1070--account-for-projected-area-before-changing-a-material-program).
[^coverage]: [Babylon.js screen coverage](https://doc.babylonjs.com/features/featuresDeepDive/mesh/LOD/).
[^bounds]: [Kapoulkine on projected bounds](https://zeux.io/2023/01/12/approximate-projected-bounds/).
[^groups]: [meshoptimizer](https://meshoptimizer.org/).
[^queries]: [WebGL 2 queries](https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/beginQuery).
