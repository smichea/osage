---
type: Algorithm
title: Seeded colour variation for long masonry walls
description: Vary the colours of individual stones across repeats while preserving the original joints and the distribution of face tints.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-masonry.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, procedural, textures, rendering, masonry]
sources:
  - id: design
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1068--vary-masonry-colours-across-repeats-of-a-seeded-finish
    title: Vary masonry colours across repeats of a seeded finish
  - id: brick
    resource: https://github.com/blender/blender/blob/main/source/blender/nodes/shader/nodes/node_shader_tex_brick.cc
    title: Blender brick texture
  - id: filter
    resource: https://developer.nvidia.com/gpugems/gpugems/part-iv-image-processing/chapter-25-fast-filter-width-estimates-texture-maps
    title: Fast filter-width estimates with texture maps
  - id: tiles
    resource: https://graphics.uni-konstanz.de/publikationen/Cohen2003WangTilesImage/index.html
    title: Wang tiles for image and texture generation
  - id: hex
    resource: https://jcgt.org/published/0011/03/05/
    title: Practical real-time hex-tiling
generated: { by: "OpenAI/Codex", at: "2026-12-22T04:09:22Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A seeded [limestone texture](surface-pyramid.md) repeats the
same light and dark stones every eight courses and eight columns.
A slow tint across the wall leaves that pattern visible. Moving
the joints independently of the height map creates false edges.

# Idea

Separate the tint of a stone from the mortar[^brick]. Retain the
baked colour variation within each stone. Give each group of 64
blocks its own permutation of the original palette[^design].

# Method

Use the original room and surface key. Pack the three possible
vertical joint displacements in two bits each, in row order.
Multiply the unwrapped map coordinates by eight. Measure their
screen footprint[^filter] before rounding or staggering. Shift
odd courses by half a block. Read the offsets at the left and
right of the nominal block. Correct its column if it lies beyond
a displaced joint. A shift is at most an eighth of a block, so
the crossed joint remains the nearest in that case.

Index the original stone by the low three bits of each corrected
coordinate. Use signed floor division by eight to locate its
group. Mix that pair with the recipe key and a constant offset
in the integer lattice. The default `classic` palette uses this
word to select three operations on
the six-bit index in the group. XOR with a mask, multiply by an
odd integer and add a translation modulo 64. Each operation is
invertible, so each source index contributes exactly once.

For `cross`, translate both coordinates modulo eight using the
first six bits of the same word. Mix the translated row with
a table entry for the translated column using XOR. Mix the
column with a second table entry for the row in parallel.
Finally, apply an odd multiplier and an offset modulo eight
to each coordinate separately. Each row or column samples
all eight source rows and all eight source columns. Test all
64 input pairs for uniqueness before accepting the two tables.
Translation and the final relabelling preserve this bijection.

Select the tables without using colour measurements. Fix the
first entry of each permutation at zero by a constant output
XOR. Check every input translation on wrapped diagonals,
including the half-block stagger of the courses. Require at
least four different source coordinates on each axis along
each line. Among compatible pairs, maximise the weaker
staggered count, then the sum of all diagonal counts.

Take the new minus the original tone and blue offset. Apply the
same linear colour coefficients as the recipe. Multiply by the
material colour and add after texture decoding and before vertex
modulation. Leave the roughness and height samples alone.

Ease the correction from zero at each joint centre to full
strength over the larger of one pixel and 4/128 of a nominal
block in U or 6/128 in V. Fade back to the existing texture as
the greater of the two screen widths rises from 1/8 to 1/2
block per pixel. Neither threshold depends on the resident mip.

# Invariants

Continuous UVs, the same palette and key give the same block identity
on adjacent wall pieces. A stone straddling a tile boundary
belongs to one group. Negative coordinates use the same stagger
and the same periodic joint positions as the worker. The palette
counts hold for complete groups. Unequal stone areas, lighting,
clipping and edge filtering can change the image average.

# Cost

One unsigned seed and four joint words add 20 bytes of uniform
values per source finish. A resolved fragment evaluates three
integer lattice values and a two-axis mask. No extra texture
read, mip, vertex, draw or texture upload is required.
The crossed palette adds integer operations for two shifts
of packed constants and independent relabelling. Its shader
key differs from the original and is shared across seeds.

# Failure modes

The course layout, relief, pores and roughness still repeat.
Some blocks can keep their previous tint. A very large absolute
UV can lose sub-block precision. Keep coordinates local to the
connected wall and supply a common origin across mesh cuts.
The fade can expose the original pattern on an oblique view.
Line diversity holds inside a wrapped group. Neighbouring groups
can still repeat, even completely. Colours also contain other
contributions. Local correlation increased on some test walls.

# Alternatives

A set of edge-compatible Wang tiles[^tiles] can vary bond geometry
as well. Blending shifted samples[^hex] suits the fine grain but
could superimpose different mortar lines.

# Oracle

Use [surface budgets](../oracles/surface-budgets.md#long-walls)
for the correlation, contrast, drift, edge profiles, mesh cuts,
distance and timing checks. See the [wall comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#stone-colour-across-long-walls-d-1068)
for the measurements.
Run `node crates/osage-procedural/web/bench-masonry-palette.mjs`
to reproduce the position search and 256-room holdout.

# Reuse

Call `useMasonryColour(material, recipe)` on an opaque standard
material with a limestone map of either version. Both use the same
joint words, stone positions and colours. To opt in to the
crossed palette, pass `{palette:'cross'}` as the third argument.
Treat the choice as part of the authored finish. Use the same recipe
for the [packed decoder](surface-plane.md) if present. Install
before creating lighting variants. Detach in reverse order.
On a static wall pass `{geometry, bounds}` as the third
argument to [skip the tint on unresolved draws](projected-cell.md).
The [switching budget](material-switch.md) defaults to
16,384 projected pixels across consecutive eligible draws.
Set `switchPixels` to zero for immediate switching.
The original derivative fade still governs partially resolved
walls and any view outside the supported projection.

[^design]: [D-1068](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1068--vary-masonry-colours-across-repeats-of-a-seeded-finish).
[^brick]: [Blender brick texture](https://github.com/blender/blender/blob/main/source/blender/nodes/shader/nodes/node_shader_tex_brick.cc).
[^filter]: [Pharr on filter width](https://developer.nvidia.com/gpugems/gpugems/part-iv-image-processing/chapter-25-fast-filter-width-estimates-texture-maps).
[^tiles]: [Cohen et al. on Wang tiles](https://graphics.uni-konstanz.de/publikationen/Cohen2003WangTilesImage/index.html).
[^hex]: [Mikkelsen on hex-tiling](https://jcgt.org/published/0011/03/05/).
