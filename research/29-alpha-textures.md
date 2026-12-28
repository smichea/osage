<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 29 — Preparing alpha-tested textures on the CPU

## Starting point, 28 December 2026

The [card renderer](../crates/osage-props/src/impostor.rs) builds a
texture array of views packed into a 2D image. It draws geometry,
combines the pictures and produces a mip chain before displaying
the set. In one instrumented release run on a Core i5-1335U, the
[three local models](28-spatial-batches.md) took 3.19 s to
rasterise and 0.30 s to build the atlases. These times exclude
asset loading and triangle gathering. The raster stage deserves
a separate comparison. This study concerns the texture operation
common to alpha-tested pictures.

## Reference methods before implementation

- [Castaño, Computing Alpha Mipmaps](https://www.ludicon.com/castano/blog/articles/computing-alpha-mipmaps/)
  measures the fraction of samples that pass an alpha test. It
  rescales alpha to keep that fraction close across resolutions.
  The discrete coverage function can skip the desired value.
  [DirectXTex](https://github.com/microsoft/DirectXTex/wiki/ScaleMipMapsAlphaForCoverage)
  also offers a coverage correction after mip generation.
- Osage filters the previously corrected linear level. At each
  smaller level it bisects a multiplier in [1, 4] sixteen times
  with the original level's coverage as the target. It builds an
  entire temporary RGBA array for each question. Keep this as the
  output reference. The stronger performance control counts
  passing alpha values directly with the same bisection and no
  scaled arrays. Test this control both alone and with the other
  memory changes.
- [Yuksel, Alpha Distribution](https://www.cemyuksel.com/research/alphadistribution/)
  preprocesses alpha values for semitransparency with an ordinary
  alpha test. That addresses representation quality, including
  disappearing detail. It would deliberately change the samples.
  Keep it as a separate visual investigation.
- [Rust slice selection](https://doc.rust-lang.org/stable/std/primitive.slice.html#method.select_nth_unstable_by)
  can find one order statistic in linear time without sorting a
  whole array. Consider a scratch list of alpha values. Counting
  only values that can cross the threshold may save work on sparse
  images. Compare this with the direct control, including dense
  textures and ties.

## Candidate and constraints

For a fixed level length, find the smallest integer count whose
floating-point coverage reaches the target. Compare using the
same division and rounding as the control. For nonnegative alpha
and positive scale the count passes exactly when the corresponding
largest alpha, multiplied by that scale, passes. Use this predicate
for the original sixteen decisions. Preserve the upper endpoint,
comparison at equality and behaviour when the target is impossible.
A closed-form division could round differently.

Compare in-place 2×2 filtering, writing into the consumed prefix,
with the existing separate buffer. Keep the four additions in the
same order. Avoid collecting references to all nontransparent
pixels to compute their mean. Cache the exact colour encoding of
the transparent fill. Build the image directly from the final
bytes with the same format, sampler and level count. No approximate
colour conversion and no change of alpha distribution.

Aim to halve temporary heap usage during texture preparation and
reduce its median elapsed time by at least 20% over the existing
implementation. Require byte identity on every level, including
the final 1×1 level. Check the three actual atlases and synthetic
empty, opaque, sparse, dense, tied, odd-sized and one-dimensional
levels. Compare the gain from selection against the allocation-free
control before retaining added complexity. Measure memory as peak
live requested heap bytes above loaded views. No change in draw
time is expected.

The first linear level alone would require 9 MiB for a 768²
atlas. Also try streaming it directly from the views in atlas row
order. Each group of four adjacent input samples feeds one
accumulator in the first smaller level, in the same order as in
the control. This depends on complete view rows and an even tile
side. Compare it with the simpler in-place full-level approach.

## Choice and reproduction, D-1282

The public [cutout atlas builder](../crates/osage-props/src/cutout.rs)
takes linear tiles in row order, a tile extent, a column count and
a cutoff. It also handles a single texture. It emits the original
level and accumulates the first smaller level during one traversal
after computing the mean and coverage. At subsequent levels the
output prefix cannot overlap an unread source footprint. Preserve
the old rule for dimensions already at one texel by replicating
that edge. Discard the trailing sample on an odd axis longer
than one. This reproduces the current filter and does not address
how well it samples the edge.

For rank selection, count samples that already pass at 1. Discard
those still below cutoff at 4. Select only from the remaining
interval. The scratch list is reused at each level. Equal values
can appear in any order as only the value of the pivot matters.
The original search's upper bound still wins when the target is
unreachable. Apply this exact multiplier to the whole level,
clamp to one and use it to create the next level. Global coverage
does not guarantee per-tile coverage or separation at coarse mips.

### Inputs

Record the output of the original CPU rasteriser before atlas
assembly. Write consecutive variant rows and views, four little-
endian f32 components per texel at 256×256. Input SHA-256:

| Set | Views | Digest |
|---|---:|---|
| Pine | 9 | `edb77b5dc44933ad34d7ab25b64ba6fb5481727eea4357a03147b8b584ec8293` |
| Fir | 9 | `660aafc1792f282c5faa936d9c5495a69c6fee3416b30fe4c2014ab58b02ac2d` |
| Broadleaf | 3 | `1bdf832b5d5158c9e3b5c0684c75892eafe2be588406296df5b3ee24dc56a476` |

Also use one row of three views for six controls. Reset the u32
state to 73122 for each. Advance with wrapping multiplication by
1664525 and addition of 1013904223. Convert to f32 and divide by
u32::MAX as f32. Choose alpha first and then take three draws for
RGB. The controls are zero alpha, unit alpha, zero with probability
0.9 and otherwise another random draw, uniform alpha, 0.25 every
third texel starting at zero in each view with 0.5 elsewhere, and
`min(floor(5u), 4) / 4`. Use a 0.5 cutoff for the timed comparison.

### Costs

On the Core i5-1335U, Linux, 28 December 2026, use an optimised
build pinned to one logical CPU. Compare the original whole-array
bisection, direct counting on the same buffers, streamed levels
with direct counting, and the same streamed levels with rank
selection. One warm-up, then sixteen calls per case and arm.
Rotate the order and include the reverse orders. Time only
texture assembly, with per-thread CPU time recorded independently.
Count each allocation or growth through a system allocator wrapper.
Compare data and level dimensions outside the timer.

Median elapsed ms on the shared machine:

| Input | Original | Direct count | Stream + direct | Stream + rank |
|---|---:|---:|---:|---:|
| Pine | 143.31 | 134.18 | 43.35 | 42.21 |
| Fir | 168.40 | 149.16 | 51.61 | 47.14 |
| Broadleaf | 48.97 | 46.31 | 20.06 | 19.24 |
| Empty | 24.78 | 22.77 | 4.93 | 4.10 |
| Opaque | 38.04 | 34.59 | 35.59 | 34.75 |
| Sparse | 36.41 | 34.46 | 12.75 | 12.57 |
| Uniform | 43.14 | 41.52 | 41.97 | 40.52 |
| Ties | 43.70 | 41.04 | 41.36 | 40.58 |
| Quarters | 45.73 | 43.28 | 37.59 | 37.03 |

Sum the three model calls at each rotation, then take the median
of these sums. The elapsed totals were 359.21, 338.71, 117.72 and
110.32 ms respectively. Corresponding thread CPU totals were
327.64, 307.74, 109.04 and 102.20 ms. Rank selection saved another
6.3% of the streamed control's CPU time. It won 41 of the 48
paired model calls on that measure. Most of the gain comes from
avoiding full-image work and reusing the encoded transparent fill.

| Pine | Peak additional bytes | Total requested bytes | Allocation calls including growth |
|---|---:|---:|---:|
| Original | 19,398,656 | 75,759,032 | 191 |
| Direct count | 17,039,360 | 25,427,896 | 47 |
| Stream + direct | 5,505,272 | 5,505,464 | 5 |
| Stream + rank | 5,570,808 | 5,636,520 | 18 |

The peak includes returned image storage and excludes preloaded
tiles, asset decoding, previous output and allocator overhead.
Peak values for fir were the same as for pine. Broadleaf fell from
6,291,456 to 1,851,456 bytes. Selection needs a scratch list.
The direct streamed control uses less memory. On opaque input
the simple direct count is marginally faster. The 20% time goal
is met on the three measured models, empty and sparse inputs.
It is missed on the other four synthetic controls.

The integrated builder matched the original RGBA bytes for every
level of each input in every order. Tests in `cutout.rs` compare
the multiplier exactly against sixteen direct counts over a range
of cutoffs and ties, check clamped one-dimensional levels and
odd sizes against a separate-buffer reference and reject malformed
layouts. Local measurement files are in
`bench/out/atlas-cost-20261228/`. The improvement applies to
preparation. It neither increases displayed resolution nor
establishes a frame-time change.
