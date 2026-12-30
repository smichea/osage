---
type: Algorithm
title: A shared forest atlas for distinct tree profiles
description: Project individual crowns into a paged texture and admit complete or reduced geometry under a global screen-space budget.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/forest.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, procedural, vegetation, geometry]
sources:
  - id: distance
    title: ProcThreeTree distance batches
    resource: https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/forest/distance.js
  - id: views
    title: ProcThreeTree hemispherical views
    resource: https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/impostor.js
  - id: study
    title: A web forest with distinct procedural trees
    resource: https://github.com/smichea/osage/blob/main/research/trees-forest.md
generated: { by: "OpenAI/Codex", at: "2026-12-30T03:20:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A different [tree](tree-assembly.md) at every location has little
geometry in common with its neighbours. Thousands of light models
can exceed the device budget even with instancing within each crown.

# Idea

Bound the number of nearby models across all species.[^distance]
Cache three projections of each individual in a single array texture.
Use the same placement and profile index throughout. Stream the most
prominent real meshes while the distant batch remains drawable.

# Method

1. Place larger crowns first. Sample a world-provided field with
   independent seeds derived from the input ordinal. Use nearby grid
   cells to reject close roots and reward free space. Retain the
   original order and use a single placement across the seasons.
2. In [forest-atlas](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/forest-atlas.mjs)
   project each light triangle onto the XY, negative Z/Y and X/negative
   Z planes with depth tests. Apply instance matrices first. Fit the
   side views to the same vertical interval and use one symmetric
   horizontal span. Resolve four samples per texel to a dominant organ,
   a coverage and a quantised light factor. Reserve zero for background.
3. In [forest-pages](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/forest-pages.mjs)
   unpack the active frames into premultiplied RGBA. Assign tile
   3i + v to profile i and direction v. Each layer holds 16 by 16
   tiles. Generate mipmaps. Limit derivatives to twice the guard
   width to reduce sampling from neighbours.
4. Cull by a bounding sphere and sort visible candidates by projected
   span. Award residents a 12 percent bonus. Try the full level at
   165 pixels and the [reduced level](tree-level.md) at 68. Give a
   visible selection priority. Fill only the caller's two quotas.
5. Process one mesh request at a time. Release results for an obsolete
   epoch, index or level. Remove an instance from the far batch only
   when a replacement is ready. Pack anchors, spans, yaw, index and
   tint into two instance attributes.
6. In the vertex shader choose the overhead tile above about 44
   degrees elevation. Otherwise choose the nearest side about the
   local vertical and reflect the opposite side. Alpha-test the
   filtered coverage and restore the unassociated colour. The
   [continuous option](tree-continuity.md) tilts one card across
   directions, blends the sampled projections and gates the
   replacement by an ordered coverage mask. The worker can add
   [canopy exposure](canopy-light.md) to the mesh colours.

# Invariants

Order, placement and DNA survive admission and eviction. Only the
explicit season changes in a flowering profile. A visible ordinal
uses a single representation after settling. The two representations
use complementary sample masks during a handover.
Models must be upright, indexed and in tree-local coordinates with
identity child transforms. Distances are in metres.

# Cost

Baking visits the light triangles, their instances and the pixels
in each projected bounding box. Store 12,288 bytes per baked state.
For 2,000 profiles the active texture has 24 layers and costs about
32 or 128 MiB with mipmaps. The [packed path](forest-packing.md)
uses 15 layers and 80 MiB. The optional [projection cache](forest-detail.md)
reserves about 48 MiB for the base and up to 256 detailed triples.
The following counts are for uniform pages. Each far instance adds 32 attribute bytes
and two triangles. Blending adds eight attribute bytes. Per frame the scan is linear, followed by a sort
of candidates. A limit on models cannot bound the vertex count of
an arbitrary custom tree.

# Failure modes

A side can flip at a direction boundary. A top view has no stem
parallax or per-pixel depth. Thin organs can vanish, crowns overlap
and models can appear to jump as their geometry arrives. Placement
can fail on a crowded field. The CPU texture copy, worker, shaders
and driver allocations require additional memory.

# Alternatives

A [directional ring](foliage-views.md) samples horizontal motion more
finely. Hemispherical views with depth allow better reprojection.[^views]
A grove of copies can share actual meshes between locations.

# Oracle

Run `node --test --test-isolation=none crates/osage-procedural/web/forest.test.mjs assets/procedural/trees/web/tree-forest.test.mjs tools/asset-studio/forest/coverage.test.mjs`.
Compare the original and projection builders, stale loads, guard
texels, atlas boundaries, coverage masks, placement and budgets.
Reproduce the [forest study](https://github.com/smichea/osage/blob/main/research/trees-forest.md)
to check aggregate counts, memory and elapsed draw times.[^study]

# Reuse

Supply the placement field and elevation to `plantForest`. Call
`forestPlan` after updating the camera matrices. Pass the resulting
target to `forestResidency` and compact `forestBatch` with its active
map. For streamed pages pass a reusable projected span buffer to
the planner and the batch. Draw until the mesh and projection queues
settle. Clear residency before changing the underlying profiles.
Pass an optional shared bounding box to `projectCrown` for direct
comparison of multiple levels in the same frame. The
[example](https://github.com/smichea/osage/tree/main/tools/asset-studio/forest)
supplies a terrain, palette, seasonal lookup and worker. The worker
can reduce [branch rings](branch-rings.md) before tessellation and
pack [affine instance streams](forest-foliage.md) for transmission.

[^distance]: SamG-Coder and contributors, ProcThreeTree 2.31.0, MIT.
[^views]: Sampling additional directions increases storage per tree.
[^study]: Use separate device measurements for hardware claims.
