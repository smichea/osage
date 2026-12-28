---
type: Algorithm
title: Continuous projection of aggregate
description: Vary a repeated grain while sampling colour, roughness and height in the same frame.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-maps.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, procedural, textures, rendering, lod]
sources:
  - id: design
    title: Test continuous offsets on an aggregate plane
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1227--test-continuous-offsets-on-an-aggregate-plane
  - id: sine
    title: Stirring and mixing, lecture 1
    resource: https://gfd.whoi.edu/wp-content/uploads/sites/18/2018/03/JeanLuc_Lec1_136684.pdf#page=7
  - id: blend
    title: High-Performance By-Example Noise using a Histogram-Preserving Blending Operator
    resource: https://eheitzresearch.wordpress.com/722-2/
generated: { by: "OpenAI/Codex", at: "2026-12-26T01:57:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A [seeded aggregate](surface-aggregate.md) repeats every five
metres. A second sample at a different scale can wash out the
grain and introduce a second repetition distance.

# Idea

Move the lookup point continuously. Two transverse sine
shears[^sine] preserve area and bound stretch. Use their
derivatives to keep the surface slope and filtering consistent.

# Method

Measure unwrapped surface coordinates in five-metre tiles. Let
`t` be the unit vector at 13 degrees, and `n = (-t.y,t.x)`.
Multiply bits 0–9 and 10–19 of the finish key, considered as
two unsigned integers, by π/512 to obtain phases a and b.
In the following equations a dot denotes a scalar product.

```text
p = 0.8 (n · u) + a
v = u + t (0.3375 sin p)
q = -0.8 (t · v) + b
w = v + n (0.3375 sin q)
```

For each of the two screen derivatives d of u compute

```text
e = d + t (0.27 cos p) (n · d)
f = e - n (0.27 cos q) (t · e)
```

Sample the [packed plane](surface-plane.md) at w with the
two derivatives f. Use the same values for the centre, all
four [height probes](surface-relief.md) and the conversion
of height slope to a change in the shading normal. The second
shear uses the result and derivative of the first.

# Invariants

Each shear has determinant one and an inverse obtained by
subtracting the same offset. Apply the inverses in reverse
order. Maximum stretch is bounded by
`(sqrt(1 + 0.135²) + 0.135)² < 1.309`.
The shader uses the same phase on every copy and at every
resolution. Stored mip averages remain unchanged. A warped
pixel footprint need not average to the stored parent value.

# Cost

Two sines, two cosines and vector arithmetic per fragment,
plus one two-component uniform per finish. One native centre
lookup also supplies roughness in detailed mode. The four
height lookups remain. There is no additional mip storage,
geometry or draw. Internal sampler work depends on the device.

# Failure modes

Independent UV resets across cuts, including whole-tile shifts,
can introduce seams. Preserve projection origins across meshes.
A change of origin needs the corresponding phase adjustment.
Distinct objects need distinct surface keys for independent
grain. Avoid the warp on markings, joints and oriented finishes.
Local repeats can survive. An adversarial pair of 1.25 m
windows reached correlation 0.996 at 128². At grazing angles
even a change in the derivatives of the input UV can change
filtered values after a one-pixel camera motion.

# Alternatives

Histogram-preserving random tiling[^blend] is the quality
reference. A simplified three-read comparison reduced local
correlation further. See the design comparison[^design] for
noise-based displacement and the constraints of one packed plane.

# Oracle

Use the [surface checks](../oracles/surface-budgets.md#aggregate-and-dormant-materials).
Check displaced and diagonal peaks as well as exact periods.
See the [motion and contrast results](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#d-1227--continuous-projection-of-aggregate).
Both main sizes passed the axial target. A detailed view
failed the one-code movement tolerance.

# Reuse

Select `surfaceVariants(source,recipe,detailed,{varyAggregate:true})`
on a [streamed group](surface-stream.md#reuse). For manual
binding use `useSurfacePlane(source,recipe,detailed,undefined,{varyAggregate:true})`
and install metric relief on the detailed source. Require an
aggregate recipe, coincident map transforms and no atlas preview.
The option defaults to false.

[^design]: [Comparison and goals](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1227--test-continuous-offsets-on-an-aggregate-plane).
[^sine]: [Alternating shears, equation 26](https://gfd.whoi.edu/wp-content/uploads/sites/18/2018/03/JeanLuc_Lec1_136684.pdf#page=7).
[^blend]: [Heitz and Neyret, HPG 2018](https://eheitzresearch.wordpress.com/722-2/).
