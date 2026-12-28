---
type: Algorithm
title: Directional height filtering with two probes
description: Estimate a height on a stretched pixel footprint with two trilinear lookups at a common level.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-relief.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, procedural, textures, rendering, lod]
sources:
  - id: design
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1066--bound-directional-sampling-of-a-height-field
    title: Bound directional sampling of a height field
  - id: feline
    resource: https://www.merl.com/publications/docs/TR2000-23.pdf
    title: Simple and Table Feline, WRL research report 99/1
  - id: es
    resource: https://registry.khronos.org/OpenGL/specs/es/3.0/es_spec_3.0.pdf
    title: OpenGL ES 3.0.6
  - id: filter
    resource: https://pbr-book.org/4ed/Textures_and_Materials/Image_Texture
    title: Image texture filtering in pbrt
generated: { by: "OpenAI/Codex", at: "2026-12-21T21:40:35Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Four explicit gradient lookups per fragment can dominate the cost
of [metric relief](surface-relief.md) in software. Replacing them
with four trilinear lookups at the coarsest projected level blurs
the grain at grazing angles[^filter].

# Idea

Approximate a long filter with samples placed along its major
axis[^feline]. Bound the number of lookups. Move the pair together
as the footprint approaches a square. Use the same filter to
sample all four positions of the height difference[^design].

# Method

Let `p` and `q` be the horizontal and vertical derivatives of
UV. Build the symmetric matrix `S = p pᵀ + q qᵀ`. Compute
`d = (Sxx - Syy, 2 Sxy)`. Its direction gives twice the angle
of the principal axis. Recover the axis by half-angle identities,
keeping the sign of the second component. Use the longer edge
length `L = max(length(p),length(q))` as a width estimate.
Bound squared lengths and the divisor for the half angle away
from zero.

Set `r = abs(det(p,q)) / L²`. It estimates the minor to major
ratio using the area. A pair straddles the sample centre by
`L/4` on each side for `r <= 1/2`. Multiply that distance by
`1 - smoothstep(1/2,4/5,r)` to collapse the pair continuously.
The [motion comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#filtering-the-visible-channels-d-1067)
extends the transition beyond the earlier 2/3 limit.
Average the two red values of the samples at the common level
`log2(size * L * max(r,1/3))`. The bound limits the width
ratio of the approximation to three. Leave the final mip clamp
to the sampler[^es].

# Invariants

Changing the sign of the axis exchanges samples and preserves
their average. On a circular footprint the separation is zero.
Only the level depends on the resident size. Slope spacing stays
fixed across admission of a larger map. The material uses the
same roughness, colour, height bytes and texture identity.

# Cost

Eight trilinear lookups replace four explicit gradient lookups.
The shader also evaluates a square root and logarithm. A distinct
program key separates the filters. Storage and draw counts stay
fixed. Hardware with cheap native anisotropy can prefer gradients.

# Failure modes

Use square mipmapped procedural tiles. The longer-edge estimate
can underestimate the major radius of a rotated footprint. Two
points can miss high-frequency features at large aspect ratios.
The width cap can blur grazing detail. CPU rasterizer timings do
not predict hardware costs.

# Alternatives

Keep the default explicit gradients, use scalar LOD for isotropic
detail, or sample at fixed UV intervals. See the [comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#directional-height-filtering-d-1065-and-d-1066).

# Oracle

Include 45° screen roll where both edge lengths tie on the
analytic charts. Check both ends of each larger turn against
the native sampler. [D-1078](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#filtered-edges-and-screen-rotation-d-1078)
measures the effect of using the ellipse length in place of
the edge length.

Run [surface budgets](../oracles/surface-budgets.md#metric-relief).
Compare the two analytic bands and rotations, twelve camera
turns at two scales, fixed points of the wood, five fallback
cases, streamed mip changes and draw times.
Check the full room separately from the isolated oak patch.

# Reuse

Select `useMetricRelief(material, metres, 'paired')` after measuring
the target renderer. Omitting the third argument keeps the native
gradient implementation. To apply the same filter to the centre
of each footprint use [paired channels](paired-channels.md).
Dispose material variants before detaching the hooks.

[^design]: [D-1066](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1066--bound-directional-sampling-of-a-height-field).
[^feline]: [McCormack et al., Simple and Table Feline](https://www.merl.com/publications/docs/TR2000-23.pdf).
[^es]: [OpenGL ES 3.0.6, section 3.8](https://registry.khronos.org/OpenGL/specs/es/3.0/es_spec_3.0.pdf).
[^filter]: [Image texture filters](https://pbr-book.org/4ed/Textures_and_Materials/Image_Texture).
