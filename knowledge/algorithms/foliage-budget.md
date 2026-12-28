---
type: Algorithm
title: Foliage atlas budgets
description: Share a texture and worker allowance while protecting the remaining models of a known serial list.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/foliage-layout.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, geometry, foliage, lod, memory]
sources:
  - id: pool
    resource: https://docs.o3de.org/docs/api/gems/atom/class_a_z_1_1_r_p_i_1_1_streaming_image_pool
    title: Open 3D Engine streaming image pool
  - id: array
    resource: https://threejs.org/docs/pages/DataArrayTexture.html
    title: Three.js DataArrayTexture
  - id: filter
    resource: https://www.pbr-book.org/4ed/Textures_and_Materials/Image_Texture
    title: Physically Based Rendering 4e, Image Texture
  - id: batch
    resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/foliage-views.mjs
    title: Directional foliage worker and batch lifetime
  - id: check
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-foliage-budget.mjs
    title: Foliage budget browser checks
generated: { by: "OpenAI/Codex", at: "2026-12-22T00:09:03Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A full [directional atlas](foliage-views.md) consumes nearly
1 MiB regardless of the number of placements. An early full grant
can exclude three later models. The worker's peak CPU payload
also depends on the source mesh.

# Idea

Share an allowance across models[^pool]. As in the
[surface allocator](surface-budget.md), protect bases before
refinements. Choose a fixed array at admission. Keep twelve
headings, the same quad and the original caster. Reduce the
spatial resolution first. Preserve the existing source when
a preparation cannot proceed.

# Method

Every layer of an RGBA8 array[^array] has a complete mip pyramid.
For a power-of-two side S and L layers charge 4 L (4 S² − 1) / 3
device bytes. The base retained for context restoration costs
4 L S² CPU bytes. The worker[^batch] also holds three private
input slices, one projected Float32 XYZ per vertex and a raster
with Float32 depth and RGB. Only one raster is live across
directions. Try the following layouts in order.

| Side and projection | Device bytes | CPU base | Raster and filter scratch |
| --- | ---: | ---: | ---: |
| 128 direct | 1,048,560 | 786,432 | 1,048,576 |
| 64 box | 262,128 | 196,608 | 1,114,112 |
| 64 direct | 262,128 | 196,608 | 262,144 |

For the box filter, render one 128-square layer with four
samples per texel and average its associated RGBA8 texels in
2 × 2 blocks[^filter]. Round halves up. Reuse 65,536 bytes for
that layer. Direct projection at either size uses four samples
per output texel. Keep a guard of 1/64 of the width per side.

For a serial list, first simulate direct 64 grants in caller
order. Skip inputs that cannot fit. Accumulate the retained
bases and texture chains of accepted requests. Then walk
backwards over these requests starting from zero. Save the
current pair of minima for each job's successors. The device
minimum grows by one small chain. The CPU minimum grows to
one small base plus the larger of the current direct scratch
(including input and projection) and the next CPU minimum.
The worker releases its scratch before the next job.

At reservation check both immediate ceilings. Grant 128 only
if its retained costs also leave the successors' minima free.
Both 64 layouts retain the same amounts. The forward selection
therefore preserves all the feasible bases under the stated
ordering. A plan alone holds no bytes.

# Invariants

Reserve before copying. Charge all active jobs against the
same pool. On worker completion retain just the base and
texture. The batch owns both through context loss. Return
both once on refusal, failure or disposal. Await an asynchronous
installer before handing off ownership. An abort before
acceptance declines the batch. The caller owns an accepted
batch until disposal.

# Cost

Planning takes linear time and one pair per input. Each grant
checks at most three layouts. The accounting covers typed
array payloads and nominal texture storage. Source assets,
geometry, runtime, driver overhead and transient upload copies
need separate budgets.

# Failure modes

The serial guarantee assumes fixed inputs, no competing grants
and one job at a time. A plan is a snapshot. If a failed job or
an early release frees space, replan the remaining suffix to
protect newly feasible jobs. Overlap still respects the ceilings.
A pending installer holds its allowance until settlement.
Falling back to the source may increase drawing cost. At high
resolution a reduced silhouette can visibly change individual
pixels. Box filtering retains the expensive fine raster step.

# Alternatives

Equal shares can strand spare bytes after a refusal. A global
maximum scratch added to every retained base overcharges large
early jobs. Eight directions save memory but miss the measured
overlap target. Dynamic texture replacement would require
tracking overlapping copies and a transition policy.

# Oracle

```sh
node --test crates/osage-hologram/web/foliage-views.test.mjs
python3 worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-foliage-budget "$LIVE/receipt.json"
```

Compare serial choices with exhaustive forward schedules at
their byte boundaries. Check simultaneous reservations, failed
workers, refusals, asynchronous errors and repeated disposal.
The browser[^check] checks the actual worker bytes, shader
headings, pass counts, shadow reuse, four retained models
and the [image comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#foliage-atlas-budgets-d-1088-to-d-1094).

# Reuse

Create one `foliageBudget({maxTextureBytes,maxCpuBytes})` per
shared allowance. Omitted limits default to infinity. For
known inputs compute `later = budget.plan(inputs)`. In caller
order await `prepareFoliageBatch(input, placements, signal,
budget, install, {later: later[i]})`. Omit the plan for
independent requests. An installer returns false to decline
and otherwise takes responsibility for `batch.dispose()` on
acceptance. If it acquires other resources, close those handles
on failure. Observe current charges with `budget.usage()`.

[^pool]: [O3DE streaming image pool](https://docs.o3de.org/docs/api/gems/atom/class_a_z_1_1_r_p_i_1_1_streaming_image_pool).
[^array]: [Three.js DataArrayTexture](https://threejs.org/docs/pages/DataArrayTexture.html).
[^filter]: [Image Texture](https://www.pbr-book.org/4ed/Textures_and_Materials/Image_Texture).
[^batch]: [Worker and batch](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/foliage-views.mjs).
[^check]: [Browser test](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-foliage-budget.mjs).
