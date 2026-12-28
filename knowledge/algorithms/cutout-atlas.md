---
type: Algorithm
title: Cutout atlas preparation
description: Stream linear tiles into a mip chain and use one selected alpha value to answer repeated coverage tests.
resource: https://github.com/smichea/osage/blob/main/crates/osage-props/src/cutout.rs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, textures, transparency, mipmaps]
sources:
  - id: coverage
    title: Ignacio Castaño, Computing Alpha Mipmaps
    resource: https://www.ludicon.com/castano/blog/articles/computing-alpha-mipmaps/
  - id: select
    title: Rust slice selection
    resource: https://doc.rust-lang.org/stable/std/primitive.slice.html#method.select_nth_unstable_by
  - id: study
    title: Alpha-tested texture comparison, D-1282
    resource: https://github.com/smichea/osage/blob/main/research/29-alpha-textures.md
generated: { by: "OpenAI/Codex", at: "2026-12-28T16:24:15Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Averaging a mask can thin an object as it recedes. Scaling alpha
can recover coverage.[^coverage] Repeatedly rescaling the whole
image while searching for that factor costs memory and time.

# Idea

A positive scale preserves alpha order. Select the last sample
needed to reach the original coverage. Ask all trial questions of
this one value. Keep the same rounding and cutoff convention.

# Method

1. Measure the fraction at or above the cutoff and compute the
   mean colour of texels with positive alpha in atlas scan order.
2. Emit the full-size image while accumulating the first smaller
   level. Fill transparent texels with that mean and zero alpha.
   Reuse the encoded fill colour.
3. Find the smallest count whose rounded f32 ratio meets the
   target. Count existing passes and eliminate samples unable to
   pass at the largest allowed scale. Select the remaining rank
   in descending order.[^select]
4. Bisect the interval [1, 4] sixteen times on that sample.
   Apply the upper endpoint to every alpha and clamp to one.
5. Filter this corrected level into its own prefix in scan order.
   Repeat down to a single texel.

# Invariants

Every grid row is complete. Input alpha and cutoff lie in [0, 1].
Replicate an axis already one texel wide. A trailing odd sample
on a longer axis does not enter the next level. The upper endpoint
is retained for an impossible coverage target.

# Cost

Time is linear in total texels. Keep the encoded output, one
reduced linear level and a scratch vector of candidate alpha values.
A large number of partial-coverage samples increases the scratch
requirement.

# Failure modes

Global coverage cannot guarantee each tile's coverage. Sampling
can cross tile boundaries. The last level can grossly overshoot
the target. A fully opaque texture gains little from filling or
rank selection.

# Alternatives

Direct counting avoids the selection buffer. Alpha distribution
changes the representation. The [comparison](https://github.com/smichea/osage/blob/main/research/29-alpha-textures.md)
distinguishes preparation costs from visual changes.

# Oracle

Tests compare byte output with a separate-buffer filter and
scales with a full scan. For three measured sets of 256² views
on a Core i5-1335U on 28 December 2026, the median sum fell from
359.21 to 110.32 ms. All original mip bytes matched. Direct
counting with streamed levels took 117.72 ms and used less
scratch space.[^study]

# Reuse

Call `osage_props::cutout_atlas` with row-major slices of linear
RGBA texels. One tile and one column prepare an individual
texture. The first consumer is [tree cards](/algorithms/tree-cards.md).

[^coverage]: Castaño, Computing Alpha Mipmaps
[^select]: Rust slice selection
[^study]: D-1282 comparison
