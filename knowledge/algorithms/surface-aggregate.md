---
type: Algorithm
title: Seeded aggregate on a continuous surface
description: Keep road grain aligned at four resolutions and reduce regular steps between groups of texels.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-recipes.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, procedural, textures, rendering, lod]
sources:
  - id: aggregate
    title: Preserve aggregate contrast without emphasising the grid
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1221--preserve-aggregate-contrast-without-emphasising-the-grid
  - id: haar
    title: Wavelets for Computer Graphics
    resource: https://grail.cs.washington.edu/projects/wavelets/article/
  - id: reference
    title: Asphalt 02 by Rob Tuytel
    resource: https://polyhaven.com/a/asphalt_02
generated: { by: "OpenAI/Codex", at: "2026-12-26T01:59:04Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A uniform grain texture disappears too quickly as the view
recedes. Adding independent variation at every octave changes
the road as the renderer adjusts resolution. Repeating each
parent's constant tone before refinement can leave a grid.

# Idea

Separate local averages from differences as in the Haar
transform[^haar]. Estimate a slope from neighbouring parents
and transfer it to each group of four children. Limit the
correction without changing any parent sum.

# Method

Use the [material key and integer splits](surface-pyramid.md)
for a continuous finish. All coordinates wrap in each axis.
Convert the low byte of each lattice value to signed noise by
subtracting 127.5 and dividing by 128. For the two interpolated
fields subtract the mean over the entire periodic lattice.
The scan supplies statistical targets only[^reference].

The comparison with [Asphalt 02](https://polyhaven.com/a/asphalt_02)
uses contrast over seven metric scales[^aggregate]. Use version 1,
material number 4. Evaluate periodic bilinear noise on 8 and 32
cells per side, sampled half a base texel beyond the usual centres.
In linear byte units add
27.5 and 26 times these two fields to 158.5, plus independent
grain of amplitude 18. Limit base tones to 8 through 247.

Extract four bytes from a keyed word per parent. From each byte
times four subtract the sum of all four. Limit their common gain
by the largest positive and negative departures that keep all
tones in range. For nominal gains of 16, 25.8 and 56 divided
by 256, leave the gain unchanged up to half this limit. Above
it subtract the square of that half divided by the nominal gain
from the limit. Use these deviations recursively before rounding.
Emit both upper children and save the lower pair in the same row.
The finest predicted tone minus 158.5 contributes 0.55 times
its value to height around 128 and −0.229 to roughness around
207. Add a shared pit signal of amplitudes 6 and 1.8 respectively.

In the final integer splits, estimate each child's slope using
opposite neighbours of the actual parent in that channel.
Subtract 0.6 times (bottom minus top) from the row difference,
and 0.3 times (right minus left) from each column difference.
Round corrections to nearest, breaking ties away from zero.
Constrain children to 2 through 253 where possible. Alpha and
parents outside that interval retain the ordinary split. This
preserves the exact sums and reduces the dependence of adjacent
steps on the parity of their location. It still repeats at 5 m.

# Invariants

A common room, surface number, version and UV frame produce
identical shared levels. Red, green and blue are equal in the
unmodulated material. At and above 64² a parent stores the
exact mean of its children in every channel. At smaller sizes
average directly from 64² and round only once.

# Cost

Two rolling noise fields use six 64-element Float32 rows.
Store one Float64 row for prediction and at most one temporary
six-byte row for packed projection. For a 512² child this totals
8,704 typed-array scratch bytes. A [packed](surface-plane.md)
512² detailed chain occupies 1,398,100 bytes. The 128² colour
chain occupies 43,690. Prepare these in a worker.

# Failure modes

The five-metre repeat can remain visible. An experimental
[continuous projection](aggregate-projection.md) reduces exact
repeats on unmarked surfaces. Local duplicates can survive. Bounded refinement
concentrates some values at its limits. Under magnification
a 128² tile loses fine contrast. The height range is illustrative.
The scan statistics cannot establish visual quality, absolute
reflectance or suitability for concrete.

# Alternatives

A second sampling scale can reduce correlation at five metres
while lowering contrast and adding another repetition period.
The verified [scanned road finish](../modules/grenelle-road-finish.md)
is another option when the maps are available.

# Oracle

Run the [surface checks](../oracles/surface-budgets.md#aggregate-and-dormant-materials)
and compare the [contrast and motion results](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#d-1221-and-d-1222--aggregate-across-four-resolutions).
Measure edge jumps in the two axes separately from the outer
wrap. Also measure their dependence on the parity of the edge
coordinate. Check temporal residuals against each material's
own area reference at grazing angles.

# Reuse

Select `{version:1, room:127, material:'aggregate', surface:0}`
on a [surface stream](surface-stream.md). Supply the base tint
and project the same five-metre tile on both axes at every
quality level. Use a new surface number for a distinct grain.

[^aggregate]: [Design and comparison](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1221--preserve-aggregate-contrast-without-emphasising-the-grid).
[^haar]: [Wavelets for Computer Graphics](https://grail.cs.washington.edu/projects/wavelets/article/).
[^reference]: [Asphalt 02](https://polyhaven.com/a/asphalt_02).
