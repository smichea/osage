---
type: Algorithm
title: Visibility of indexed terrain tiles
description: Cull rectangular portions of a static grid and submit the surviving triangles in one index range.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/grid-visibility.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, performance, terrain, visibility]
sources:
  - id: frustum
    title: Three.js camera frustum intersections
    resource: https://threejs.org/docs/#Frustum
  - id: study
    title: Osage forest draw comparison
    resource: https://github.com/smichea/osage/blob/main/research/trees-sparse-draw.md
generated: { by: "OpenAI/Codex", at: "2026-12-30T10:19:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Most of a static landscape can lie behind the camera even when the
bounding sphere of the entire mesh is visible.

# Idea

Reject blocks of indexed cells by their local boxes.[^frustum] Change
only the visible prefix of the index stream when a tile enters or leaves.

# Method

1. Copy the original indices of the grid. For each rectangle include
   every referenced vertex in its box, including boundary vertices.
2. Multiply projection, inverse camera transform and optional grid
   transform. Intersect the resulting planes with the boxes.
3. On a change copy the surviving row segments into the draw buffer.
   Publish one range. When all blocks return restore source order.

# Invariants

No triangle crosses its own tile bounds. The visible set can include
extra triangles. Each selected triangle keeps its three original indices
and winding. Positions, normals and vertex attributes remain immutable.

# Cost

One CPU copy of the indices and a box per tile. Linear setup, one test
per tile per view, one contiguous prefix update on a membership change.
The GPU index capacity and number of draws stay fixed.

# Failure modes

Animated vertices, shader displacement or later edits invalidate bounds.
Use one consumer per draw. Multiple cameras and shadow passes cannot
share a single active prefix without selecting again. Reordering can
change equal-depth ties. Fast motion can trigger repeated uploads.

# Alternatives

Separate meshes allow static indices at the cost of more draws. Whole
mesh culling has no additional bookkeeping.[^study]

# Oracle

Run `node --test crates/osage-procedural/web/grid-visibility.test.mjs`.
Inspect the last partial tile, off-axis positions, warm updates and
restoration. Compare scene triangles in the forest benchmark.

# Reuse

Call `gridVisibility(geometry,columns,rows,edge)` before the first
upload. Use a static, opaque, ungrouped indexed grid of two triangles
per cell in row order. Call the returned selector with an updated
camera and optional model matrix before rendering. Pass null to reset.

[^frustum]: The frustum is expressed in the local frame of the geometry.
[^study]: The study counts landscape and vegetation triangles separately.
