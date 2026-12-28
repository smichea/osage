---
type: Algorithm
title: Filtered cutout coverage
description: Calibrate lower alpha levels against the visible fraction of each linearly filtered picture.
resource: https://github.com/smichea/osage/blob/main/crates/osage-props/src/coverage.rs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, mipmaps, filtering, coverage]
sources:
  - id: coverage
    title: Ignacio Castaño, Computing Alpha Mipmaps
    resource: https://www.ludicon.com/castano/blog/articles/computing-alpha-mipmaps/
  - id: grid
    title: Microsoft DirectXTex, filtered coverage and alpha scale
    resource: https://github.com/microsoft/DirectXTex/blob/main/DirectXTex/DirectXTexMipmaps.cpp
  - id: lines
    title: RunDev, Thresholding with anti-aliasing
    resource: https://rundev.me/blog/thresholding-with-anti-aliasing/
  - id: study
    title: Silhouettes under filtered alpha tests, D-1284
    resource: https://github.com/smichea/osage/blob/main/research/31-filtered-masks.md
generated: { by: "OpenAI/Codex", at: "2026-12-28T19:46:38Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A thin object can shrink, grow or disappear as the camera moves
away. The sampled alpha at the edge depends on its neighbours.
Matching the number of passing texel centres over the whole image
can still leave individual pictures empty.

# Idea

Estimate how much of each picture passes the half-opacity test
after bilinear filtering.[^coverage] Reduce the original mask
independently of any correction. Adjust one scale per picture
at each level. Spend more work per texel at the smaller sizes.

# Method

1. Require a tightly packed 2D RGBA8 image with a complete view
   of its stored levels. Check the tile grid and byte count before
   any write. Stop at twelve reductions or earlier if the next
   tile would have a fractional side or fewer than four texels on
   either axis.
2. At the base, estimate passing area from four samples per
   texel. At offsets of ±1/4 texel the bilinear weights are
   9, 3, 3 and 1 over 16. Compare the integer sum with 2040.
3. Sum uncorrected 2×2 blocks in a shrinking buffer. Round the
   mean at the destination. Process tiles in row order with
   their current neighbours. Clamp at the outer edge only.
4. For sides of at least 32 texels, count the four weighted
   samples in 4081 bins. Choose a threshold that gives the
   nearest passing fraction, breaking ties towards the original
   threshold. Convert it to a scale capped at four.
5. For smaller tiles, evaluate up to ten scales between zero and
   four, starting at one.[^grid] Include byte rounding and
   saturation before filtering. Clip boundary cells to the tile.
   Within a cell, average the exact passing lengths on four
   lines along the larger gradient.[^lines] Prefer the closest
   area, then the least change of scale.
6. Apply the chosen byte table to alpha. For overlapping masks,
   wait until all tiles at a level are ready, then multiply its
   alpha bytes by 9/8, rounding half up and saturating at 255.
   Continue to derive subsequent levels from the original base.
   Use a linear sampler with the last eligible level as its
   upper limit.

# Invariants

The base, RGB at every level and the unused tail are unchanged.
Repeating the operation gives the same bytes. An explicit
anisotropy limit survives. Unsupported inputs return false with
the image and sampler intact. Use a fixed test at 0.5 and no
additional alpha modulation.

# Cost

One u32 per texel of the first reduction, one target per tile
and fixed work space for counts and byte tables. Work scales
with the number of pixels plus a fixed histogram scan per large
tile and bounded searches on the smaller ones. Storage on the
device and the shader are unchanged. Limiting the sampled levels
may change access patterns.

# Failure modes

A uniform reduced checker cannot encode partial area. Adjacent
pictures still influence one another. Later corrections can
change an earlier picture at a seam. The histogram approximates
the effect of scale on rounded bytes. Trilinear and oblique
sampling can give different results. A better area match may
increase movement of the visible edge or lose a thin feature.
Stacking overlapping masks can expose too much background.
The extra scale for this case is empirical. It can overfill
a single mask and is sensitive to the number of layers.
Check the complete arrangement in motion as well as each
picture in isolation.

# Alternatives

Keep the [atlas builder](/algorithms/cutout-atlas.md) alone for
the original output. A denser 8×8 filtered search is more
expensive. A less distant sampling limit can restore detail at
the cost of aliasing. Fractional coverage with additional
samples needs a different draw path.

# Oracle

Unit tests check integer weights against independent samples,
edge clipping, axis exchange, a saddle, repeated patterns, a
thin mask, preservation of channels, repeated calls and rejection
before changes. The [comparison](https://github.com/smichea/osage/blob/main/research/31-filtered-masks.md)
separates area, disagreement, changes of scale, translation and
preparation cost.[^study]

# Reuse

Call `FilteredCutout.apply(&mut image, tile_size)` before upload.
For one picture pass the image dimensions. Use
`FilteredCutout.apply_overlapping(&mut image, tile_size)` for a
stack of masks. Adding the component to `Woods` before planting
selects this variant for [tree cards](/algorithms/tree-cards.md).
Both paths are opt-in.

[^coverage]: Castaño, Computing Alpha Mipmaps
[^grid]: DirectXTex, filtered alpha control
[^lines]: RunDev, bilinear thresholding
[^study]: D-1284 filtered comparisons
