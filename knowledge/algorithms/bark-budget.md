---
type: Algorithm
title: Bark resolution for a static cell
description: Allocate complete rectangular bark mip chains by projected demand before generating any tree.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/bark-budget.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, rendering, procedural, textures, lod]
sources:
  - id: pool
    title: Open 3D Engine streaming image pool
    resource: https://docs.o3de.org/docs/api/gems/atom/class_a_z_1_1_r_p_i_1_1_streaming_image_pool
  - id: storage
    title: Three.js r187 WebGL texture storage and level counts
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLTextures.js
  - id: projection
    title: Osage projected surface density
    resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-view.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-27T05:38:43Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A common mip blurs a nearby stem while paying for unnecessary
resolution on a distant one. Taller trees cost more at the same
mip. Counting only the uploaded arrays misses the rest of each
texture created by the renderer[^storage].

# Idea

Set a single pool limit[^pool] for the visible set supplied by the
caller. Admit all trees at minimum detail together. Refine in order
of decreasing screen pixels per texel, using the actual incremental
cost of each [dated chart and branch tile](bark-mip.md).

# Method

1. Read the initial seeded dimensions without branching. Bound
   the whole leader including lean, foot flare and radial relief.
   Cover its cylinder by eight spheres centred on the vertical
   axis. Each radius is the hypotenuse of the cylinder radius and
   half a slice height. Use the maximum projected density over
   visible spheres[^projection]. The projection includes the
   current drawing buffer, camera zoom and off-axis magnification.
2. Compute the original row count once with the same ceiling and
   clamp as the generator. At each candidate mip k from 3 to 0
   floor-divide width and row count by 2^k. For both the rectangular
   chart and the square tile, count 12 bytes per texel down through
   the 1 by 1 level. Halve dimensions independently, rounding down
   with a minimum of one.
3. At width W and row count R the nominal metres per texel are
   the largest of the foot circumference divided by W, leader
   height divided by R and one metre divided by W. Multiply by
   projected pixels per metre. Queue only promotions from scores
   above one that respect the dimension ceiling.
4. Sort by descending score, then smaller incremental byte cost
   and finally ascending id. Admit a step if its predecessor is
   present and its cost fits. A rejected step leaves the remaining
   bytes available to other trees. Return levels sorted by id.

# Invariants

Every step for a tree decreases its score. To reach a given worst
score S of at least one, every step above S is compulsory. If the
first such step that fails cannot fit, no other allocation reaches
S under both ceilings. Thus the maximum of one and all final scores
is minimal for this estimate. A full-resolution or size-limited tree
can still have a score above one. The order of input instances,
the completion order of generation, and the number of repeated
seeds have no bearing on the tie break.

# Cost

For N stems, at most 3N promotions, O(N log N) time and O(N)
temporary storage. The plan allocates no tree meshes or textures.
The byte ceiling covers nominal static texture storage. Reserve
room separately for driver padding, CPU arrays, geometry, other
materials and cells awaiting disposal.

# Failure modes

An insufficient budget returns both minimum requirements, no
levels and zero allocated bytes. The caller can partition the set
or choose another representation. A near-plane intersection asks
for maximum priority. The leader is a proxy for branches. Lean,
local relief, occlusion and material contrast can change the image
error. A larger budget can redistribute detail between trees. Keep
the plan fixed during the lifetime of the cell.

# Alternatives

A uniform mip is simple and does not depend on camera pose.
The [surface allocator](surface-budget.md) also handles overlapping
replacement and moving views of square tiles. Its retention rules
serve a different lifetime.

# Oracle

Run `node --test crates/osage-procedural/web/bark-budget.test.mjs assets/procedural/trees/web/tree-budget.test.mjs`.
Compare small plans exhaustively, then check WebGL storage requests,
whole-tree and bare-wood images with `measureBudget` as described
in the [D-1269 review](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md).

# Reuse

Call `planTreeCell(entries, camera, {width, height, maxBytes, maxTextureSize})`
from the [asset](https://github.com/smichea/osage/blob/main/assets/procedural/trees/web/tree.mjs).
Use upright metre-scale placements with unique string id, species,
seed and position [x,y,z]. Update the projection before planning.
On success join each level by id and pass its `textureMip` in the
band of [treeLevel](tree-level.md) with the original history and year.
Other assets can call `budgetBark` with their own metric dimensions
and projected densities.

[^pool]: Shared resource budget for streamed images.
[^storage]: Immutable storage with the full generated mip chain.
[^projection]: Per-sphere frustum and perspective density estimate.
