---
type: Algorithm
title: Seeded material pyramids
description: Regenerate a room finish at several resolutions while keeping every shared mip identical.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, procedural, textures, rendering, lod]
sources:
  - id: footprint
    resource: https://pbr-book.org/3ed-2018/Texture/Solid_and_Procedural_Texturing
    title: PBRT 3e, Solid and Procedural Texturing
  - id: bevel
    resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-recipes.mjs
    title: Versioned surface recipes
  - id: design
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1038--generate-a-surface-from-a-room-key-and-a-stable-surface-key
    title: Material identity and budgets
  - id: maker
    resource: https://rodzill4.github.io/material-maker/doc/nodes_common.html
    title: Common properties of nodes in Material Maker
  - id: haar
    resource: https://grail.cs.washington.edu/projects/wavelets/article/
    title: Wavelets for Computer Graphics
  - id: wood
    resource: https://www.ma-la.com/procedural_knots.html
    title: Procedural Texturing of Solid Wood with Knots
  - id: sampling
    resource: https://www.pbr-book.org/4ed/Sampling_and_Reconstruction/Stratified_Sampler
    title: Physically Based Rendering 4e, Stratified Sampler
  - id: rows
    title: Reuse samples along a row of seeded stone
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1210--reuse-samples-along-a-row-of-seeded-stone
generated: { by: "OpenAI/Codex", at: "2026-12-26T01:32:36Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A coarse machine should recognise the same boards, chips and stones
as a detailed one, even if the room streams in a different order.
A random stream per draw changes the pattern. Baking the largest
texture first spends the same preparation budget on every machine.

# Idea

Inherit the palette and wear from the room[^maker]. Assign the grain
of a material to a stable surface key. Keep the low frequencies
fixed and refine only differences, following the averaging and detail
principle of the Haar transform[^haar].

# Method

Use a version, unsigned 32-bit room and surface numbers and a
material name. Select the appearance by location in a periodic
1024-unit square. Change neither the key nor the physical dimensions
when selecting a resolution. The room controls a warm tint and wear.
Mix the room, material number and surface key to pick the pattern.

* Limestone has eight staggered courses of eight blocks. Move joints
  on the 64² grid and filter mortar coverage over the footprint.
  Version 1 estimates the bevel at the centre, widening the slope
  on coarse grids. Version 2 integrates the bevel over the texel.
* Oak has four boards. Vary cut depth, bend the local coordinates
  at knots[^wood], and vary latewood and longitudinal fibres.
* Enamel blends a coating with exposed oxide. Soften the transition
  at coarse levels before adding fine variation.
* Aggregate is a neutral five-metre square. The room and surface
  select the grain. The material owner supplies its tint.

Store linear RGBA8 colour with opaque alpha. A separate RG8 image
holds height in red and roughness in green. For [metric relief](surface-relief.md)
the full height interval represents 22 mm for limestone, 4 mm
for oak, 0.5 mm for enamel and 3 mm for aggregate. These suggested scales affect
shading only. At 64² sample the
recipe. Double the grid until the requested size. For each channel
and parent byte `p`, predict four new values `a,b,c,d` in row order.
Divide the sum `4p` between the two rows using the difference
`a+b-c-d`. Divide each row sum with `a-b` or `c-d`.
When splitting a sum `s` with difference `d`, round `(s+d)/2`
to nearest even at ties. Clamp to the interval from
`max(0,s-limit)` to `min(s,limit)`. Set the other value to the
remainder. The limit is 510 per row and 255 per child. For mips
smaller than 64² average the corresponding square of base texels
once, avoiding cumulative rounding.

`refineSurface(recipe,parent)` computes the next level from one
64², 128² or 256² parent. Reuse the same recipe. The function
checks the parent's dimensions and requires RGBA and RG views
of unsigned bytes. Offset Uint8Array views from another realm
are valid. These checks cannot prove the identity of the recipe.

## Sampling a regular grid

`sampleSurfaceLevel` evaluates one regular grid at pixel
centres. It shares the final colour and height equations with
`finish(recipe).sample`, the point sampler used for individual
positions and sparse previews. On these four grids each noise
weight is exactly zero or one. Skip fields that have no weight.

For each active regular noise, keep two horizontally interpolated
lattice rows and one row of final values. Advance through the
pixel rows in order. The lattice dimensions divide the grid
width, so each step moves by at most one lattice row. Exchange
the buffers on crossing and fill only the new neighbour.
Wrap the last column and row to the first[^rows].

The horizontal and vertical weights are binary fractions.
The coarsest supported field on the finest grid is the
4 × 16 oak noise. Its weights need at most eight and six
fractional bits. Interpolating byte values therefore fits in
22 significant bits before centring and scaling. The row
buffers use 24-bit precision. Check this bound again before
changing grid sizes or using non-dyadic sampling.

For each stone course, store the block code and distance
to its nearest vertical joint once per column. On these grids
the distance is integral and at most 80 recipe units. For
oak, reuse squared cut depth in double precision for one
board at a time. Sample fibres and streaks individually
at their actual bent coordinates. Enamel uses only regular
fields. The row scratch space belongs to one octave.

During balancing let `t = s+d`. Add the low bit of
`floor(t/2)` to `t` before an arithmetic right shift by
one. This changes only odd inputs whose lower integer is
odd. It also handles negative ties. The lower bound on
each side is `L = max(0,s-limit)`, so the upper bound is
`s-L`. This preserves arbitrary byte parents, including
nonopaque colour.

## Aggregate

The [aggregate predictor](surface-aggregate.md) uses neighbouring
parents to estimate local slopes before the integer split.
Its separate [contrast check](../oracles/surface-budgets.md#aggregate-and-dormant-materials)
compares all sizes. The five-metre material keeps a neutral tint.

## Filtered limestone bevel

As in procedural box filtering[^footprint],
integrate the feature over the sample's support. Here the joint
positions align with every base cell. Let p be the pitch in recipe
units, x and y the distances to the nearest vertical and horizontal
joints at the texel centre, and e the local edge width. Hold e
fixed within that texel. The face is reached six units up a ramp
starting two units before the edge. For each height t from 0 to 6,
the fraction of the square still above t is

    clamp((2.7(x+p/2)-e+2-t)/(2.7p)) × clamp((y+p/2-e+2-t)/p)

Clamp each factor to [0,1]. Integrate over t and divide by six.
Split at the two heights where a factor first drops below one.
Stop when either reaches zero. The constant and linear pieces
are exact at their midpoints. Where both vary, add the squared
interval length divided by 12 to the product of the two midpoint
numerators before dividing by the product of the widths[^bevel]. This
preserves corner area. Grain and wear can still vary between levels.

# Invariants

At 64² and above the exact four-child sum is four times its parent
for all six bytes. Every coarser mip is identical across requests.
Both axes wrap. A surface can change its grain without changing the
room style. Regeneration is independent of request order.
The limestone versions share keys, joints, colour, roughness and
dimensions. Their height parents differ. Keep separate chains.

# Cost

The two complete chains occupy 131,070 bytes at 128² and 2,097,150
at 512². Colour alone at 128² occupies 87,380 bytes. The browser
worker transfers both chains by default. A caller may omit the scalar texture
from the upload. These are payloads and exclude allocator, driver,
worker startup and shader costs.

The extra typed arrays for sampling a 512² octave total
20,992 bytes for limestone, 16,384 for oak, 18,432
for enamel and 5,632 for aggregate. No row survives in a returned tile. Packed
refinements add a single temporary row for projection.

At pitch 16 skip the zero-weight limestone grain. At pitch 4
and above skip the pore noise too. Both versions use this shortcut.
At pitch 8 or greater the oak fibre and enamel fleck terms
also have zero gain. Skip four lattice evaluations per affected
texel without changing either recipe. The [paired recipe check](../oracles/surface-budgets.md)
compares the byte chains and reports timings separately by size.

The optional [colour plane](surface-plane.md) projects these
samples before transfer. It preserves all retained bytes and
approximates one colour component in the shader. Both layouts
use the original 1² mean for the material fallback.

# Failure modes

A key chosen by load order breaks regeneration. Adjacent fragments
still need a common UV origin. Two different keys can produce
similar colours. A repeated tile remains visible across long runs.
For limestone, [masonry colour](surface-masonry.md) can vary
the face tones while retaining the repeating joint layout.
The constrained high-resolution recipe can clip contrast near byte
limits. An unconstrained fine bake has different means.
On the [sixteen-key oak control](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#inherited-error-in-oak-d-1109),
the 64² means already account for more than half of the 128²
squared error in each channel. Refining only the detail cannot
remove that component.

# Alternatives

The comparison[^design] uses a full bake reduced by area as the consistency control.
Godot's threaded NoiseTexture2D and Blender's per-instance variation
address scheduling and identity. The knot model here describes
flat boards. Volumetric cuts and anisotropic wood scattering remain
outside its scope.

The oak oracle tests stratified sampling[^sampling] of a
16-unit base cell. Compare a 2 × 2 grid with four vertical
strata, first at constant X and then with an X permutation
that also covers the four quadrants. Average and round once
per stored channel, then run ordinary constrained refinement.
The centre line works well across longitudinal fibres but
can miss a short feature varying across the board. The
runtime v1 recipe keeps its original single sample.

# Oracle

Use the [browser rendering checks](../oracles/render-modules.md)
and `bench-surface-bevel.mjs` for direct samples, six joint
profiles and a lit comparison. The corner tests also integrate
independently over subcells.

[The material oracle](../oracles/surface-budgets.md) compares direct
and reduced levels, independent raw samples, timing, browser output
and physical UVs. The 128² request saves about 16× in texel bytes
against a 512² request. Raw scalar samples can differ by over 53
byte levels at the boundary of flaking paint.

# Reuse

Ask [osage-procedural](../modules/osage-procedural.md) for a tile
once per finish and budget, or use [progressive surface textures](surface-stream.md)
to grow it in steps. The [river application](river-masonry.md)
shares one chain across all reaches.

[^maker]: [Material Maker node seeds](https://rodzill4.github.io/material-maker/doc/nodes_common.html).
[^footprint]: [PBRT 3e, Solid and Procedural Texturing](https://pbr-book.org/3ed-2018/Texture/Solid_and_Procedural_Texturing).
[^bevel]: [Limestone bevel and material sampling](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-recipes.mjs).
[^haar]: [Wavelets for Computer Graphics](https://grail.cs.washington.edu/projects/wavelets/article/).
[^wood]: [Larsson et al., 2022](https://www.ma-la.com/procedural_knots.html).
[^sampling]: [pbrt stratified sampling](https://www.pbr-book.org/4ed/Sampling_and_Reconstruction/Stratified_Sampler).
[^design]: [Material identity and budgets](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1038--generate-a-surface-from-a-room-key-and-a-stable-surface-key).
[^rows]: [D-1210 through D-1214](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#d-1210-through-d-1214--generate-the-same-texture-in-rows) compare the worker and the scalar generator.
