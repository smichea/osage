---
type: Algorithm
title: Periodic bark on generated branches
description: Rebuild one square metre of seed-dependent colour, normal and roughness at three resolutions.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/bark.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, materials, procedural, textures]
sources:
  - id: study
    title: Open tools, birch pattern and local controls
    resource: https://github.com/smichea/osage/blob/main/research/trees-bark.md
  - id: recipes
    title: Five tree recipes
    resource: https://github.com/smichea/osage/blob/main/assets/procedural/trees/web/bark.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-27T05:28:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Vertical wood grain misses the horizontal pores of birch. Selecting
a smaller tile should retain the same marks on a generated trunk.

# Idea

Use the seed to place features in metres. Compute colour, roughness
and height from the same fields. Keep individual damage outside
the repeating background.[^study]

# Method

1. Prepare periodic lattices with signed values and smooth cubic
   interpolation. Seed jittered points in the middle 60% of each
   cell. Subtract the nearest distance from the second nearest for
   a field that vanishes on the boundaries. Cap distances at 1.2
   cells so nine neighbouring sites suffice.
2. Warp these fields with noise at several scales. The tree asset
   chooses the plate proportions, furrow depth and palette.[^recipes]
3. Lay tapered cuts across U. Perturb each centreline and width.
   At each sampled column intersect the cut with each texel's V
   interval. Repeat with a wider radius for the raised lip. Wrap
   row and column indices across both borders.
4. Sample at texel centres. For a side of n pixels, multiply
   opposite height differences in millimetres by n/2000. Encode
   the unit vector along `(-dH/dU, -dH/dV, 1)` in RGB.

# Invariants

Rows follow increasing V towards the crown. The three RGBA8 planes
have opaque alpha. Only colour uses sRGB. Roughness repeats one
linear value in RGB. Changing size leaves all feature seeds intact.

# Cost

Returned storage is 12 bytes per texel plus temporary storage during
generation. The height plane uses four more bytes per texel. Recipes
with cuts add eight for the two coverage planes. Lattices cost extra.
Budget the synchronous build outside the display loop.

# Failure modes

A non-metric UV layout stretches the pores and changes apparent slopes.
Different levels have different filtered detail. A tile repeats every
metre and changes shading only. Seeds can collide.

# Alternatives

[Cygnes bark](cygnes-bark.md) projects world grain without UVs.
[Material pyramids](surface-pyramid.md) preserve parent bytes exactly.
Here each recipe can build one requested size directly.
For reduced maps derived from an existing tile, [filter the chart](bark-mip.md)
after projecting the history at its original resolution.

# Oracle

Run [the bark tests](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/bark.test.mjs)
with `node --test crates/osage-procedural/web/bark.test.mjs`.
The [comparison](https://github.com/smichea/osage/blob/main/research/trees-bark.md)
reports build times, seam checks and coarse errors. With seed 1253,
birch at 256² gave a V to U change ratio of 2.56 against 1.59 with
the cut masks disabled. No walking or frame pacing claim follows.

# Reuse

Use `bark(species, seed, size)` for oak, fir, beech, birch or willow.
Request 256, 512 or 1024. The default is 512. Bind the three data
textures with repeat wrapping and no vertical flip. Use `barkTile`
with another trusted recipe to vary the surface rules.

[^study]: [Bark methods and acceptance criteria](https://github.com/smichea/osage/blob/main/research/trees-bark.md).
[^recipes]: [Species parameters](https://github.com/smichea/osage/blob/main/assets/procedural/trees/web/bark.mjs).
