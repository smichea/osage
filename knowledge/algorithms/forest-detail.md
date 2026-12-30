---
type: Algorithm
title: Screen demand for forest projections
description: Keep a base for every visible crown and replace whole triples of higher-resolution views under a fixed layer and upload budget.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/forest-detail.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, rendering, performance, lod]
sources:
  - id: distance
    title: ProcThreeTree distance batches
    resource: https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/forest/distance.js
  - id: array
    title: Three.js r187 WebGL array layer updates
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLTextures.js
  - id: webgl
    title: WebGL 2 specification
    resource: https://registry.khronos.org/webgl/specs/latest/2.0/
generated: { by: "OpenAI/Codex", at: "2026-12-30T03:20:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A short tree in the foreground may get only a [small tile](forest-packing.md)
when a stand uses physical height to allocate resolution. Making every
card sharp costs 128 MiB at 2,000 distinct trees.

# Idea

Use the [forest planner](tree-forest.md) to estimate the benefit of
retaining each full-resolution triple.[^distance] Make the cheaper
image permanent. Keep a second array with one layer per refined
tree and a separate limit on replacements per draw.[^array]

# Method

1. Give each tree three 32-pixel views in the immutable base. Give
   the cache 256 layers. Stack two side views and one overhead view
   in a 64 by 192 strip per tree.[^webgl] Use a full uniform atlas
   when it costs no more than both arrays.
2. Record the larger of height and diameter times the focal length
   in pixels, divided by depth at the centre. Use a divisor of one
   for an orthographic plan. Apply the final visibility cut. Exclude
   a card whose replacement mesh has reached complete coverage.
3. Give visible focus first priority, then descending projected span
   with a factor of 1.125 for the previous request set. Break ties
   by input ordinal. Select up to 256 scores above 30, the width
   inside the base guard. Reset the draw addresses to the base.
4. Refresh every selected cache hit before assigning a miss. Keep
   a map in last-use order. Write each missing triple into a free
   layer or the oldest remaining layer. Publish the layer index
   only after writing the triple. After 32 writes, leave pending
   cards on the base. Recompute the request set on the next draw.
5. The [page renderer](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/forest-pages.mjs)
   submits the refined cards as one extra batch. Divide the sum of
   view index and local vertical coordinate by three. Measure
   derivatives in physical texels on both axes. Limit filtering to
   four source pixels as in the mixed atlas. Reuse the roof support
   and [handover mask](tree-continuity.md).

# Invariants

At most one card is drawn per placement. Every selected hit survives
the refill because the number of hits plus misses never exceeds the
number of layers. A stale warm address cannot become a draw address
unless the same profile is requested again. Discard both arrays on
a season or library change. A fixed request set settles after at most
eight draws at 32 writes per draw. At rest there are no layer writes.

# Cost

For N profiles and K candidates, O(N + K log K) time per selection
and O(N) storage plus the textures. Six 1,024-square base layers and
256 strips cost 50,331,640 nominal RGBA bytes including mipmaps.
Each replacement writes 49,152 bytes at level zero. Automatic mip
generation touches the refinement array even for a single change.
Count at most three card draws with the split base. CPU copies,
compressed inputs, geometry and driver overhead are separate.

# Failure modes

A camera cut can show coarse projections while the budget refills.
The size estimate ignores occlusion, foreshortening and contrast.
A view with many large trees can exceed the cap. A texture change
can show a sharper edge abruptly. The two side views still lack
parallax. An extra draw or a mipmap update can cost more time.

# Alternatives

Static [mixed pages](forest-packing.md) avoid camera-dependent uploads.
The [surface allocator](surface-budget.md) handles variable byte costs
and overlapping replacements when each finish has its own texture.

# Oracle

Run `node --test --test-isolation=none crates/osage-procedural/web/forest-detail.test.mjs`.
Check eviction, focus, camera projections, row identity, handover,
layer writes, accounting and disposal. See the [experiment](https://github.com/smichea/osage/blob/main/research/trees-projection-cache.md)
for seasonal row comparisons, camera paths and image differences.

# Reuse

Pass `'streamed'` to `forestPages`. Keep a Float32Array named
`projected` in profile order. Supply it to `forestPlan` and pass
`{projected,focus,limit}` as the fourth argument of `batch.select`.
Read only visible ordinals. Keep drawing while `batch.updates.pending`
is positive. The limit is a positive integer. Call `batch.dispose()`
when replacing the stand.

[^distance]: SamG-Coder and contributors, ProcThreeTree 2.31.0, MIT.
[^array]: Dirty layer uploads and mipmap generation have different costs.
[^webgl]: Each view is aligned at the three sampled mip levels.

## Optional sparse draws

With `'sparse'` use the same scheduler and two arrays. Apply
[single-view selection](forest-packing.md) to both arrays. Bound
the occupied area of each pure view by the centres of its occupied
four-pixel blocks plus one block of bilinear support. Mirror this
rectangle when the viewer sees the reverse side. Preserve the
original UV derivatives by changing the plane and UV together.
A crossing of view directions or a handover keeps the entire blend
plane. This path uses up to four card draws. Its additional CPU
support table holds twelve floats per profile. See the
[draw study](https://github.com/smichea/osage/blob/main/research/trees-sparse-draw.md).
