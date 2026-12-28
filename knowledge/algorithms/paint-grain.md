---
type: Algorithm
title: Seeded relief on static painted metal
description: Vary the shading normal and roughness of painted faces in metres with one filtered 3D field.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/paint-grain.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, procedural, rendering, webgl]
sources:
  - id: metric
    title: Osage metric surface gradient review, D-1064
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/surface-relief.md
  - id: bump
    title: Three.js r187 bump shader
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/bumpmap_pars_fragment.glsl.js
  - id: mesh
    title: Three.js r187 view position and physical material
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderLib/meshphysical.glsl.js
  - id: meadow
    title: Masked meadow colour in world space, D-1228
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/meadow.md
  - id: check
    title: Paint grain slope, lifetime and shader checks
    resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/paint-grain.test.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-26T15:11:12Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A flat finish on a sharp beam has the same response across a whole face.
The same material can also cover an unpainted plinth.
The mesh has neither a texture chart nor tangents.
Adjacent pieces can be merged or drawn as separate instances.

# Idea

Evaluate one continuous volume at the shaded world position.
Project its analytic gradient onto the surface and vary the finish
with the same height. Suppress both effects together when the
coarsest sampled direction cannot resolve the relief.

# Method

Use the vector from the fragment to the eye in view space[^mesh].
Before branching, take its screen derivatives a and b. Form
E = a·a, F = a·b and G = b·b. A rigid view preserves distances.
The longest axis of the pixel in metres is the square root of the
larger eigenvalue of the two by two Gram matrix.

~~~text
span = sqrt((E + G + sqrt((E − G)² + 4F²)) / 2)
gain = clamp(mask, 0, 1) × (1 − smoothstep(0.004, 0.012, span))
~~~

For positive gain rotate the view vector back to world space and
subtract it from the eye position. This recovers the point after
the current model, instance and batch transforms. Rotate it by
180° around (1,1,1) and divide by 0.032 metres. The rotation maps
a vector to two thirds the sum of its components minus the vector.
It is its own inverse. The rotation avoids aligning all cell faces
with axial beams.

At each of the eight surrounding lattice points (i,j,k), form
`i × 0x9e3779b1 + j × 0x85ebca77 + k × 0xc2b2ae3d` modulo 2³².
XOR with the seed and use the [meadow mixer](meadow.md#method)
to produce a signed value in [−1,1]. For each fractional coordinate
t interpolate with weight t³(10 − 15t + 6t²). For the partial
derivative along an axis take the upper face value minus the lower
one, both interpolated along the other two axes, and multiply by
30t²(1 − t)². This gives continuous first and second derivatives
across cell boundaries.

Rotate the gradient back to world coordinates, then into view
coordinates. Remove its component along the current unit normal.
Multiply this tangent vector by gain, face sign and 0.024. This
last factor corresponds to a height amplitude of 0.768 mm over
32 mm. Subtract the result from the normal and normalize.
Add 0.06 times gain times the signed field to perceptual roughness.
Three's ordinary roughness limits and geometric term still apply.
The slope and the signed height both vary the specular response.
The shading normal also affects diffuse lighting.

# Invariants

Keep unpainted faces, silhouettes, depth, base colour and shadow
geometry unchanged. Use the same seed across geometry levels.
A zero mask or a footprint of at least 12 mm skips both changes.
The largest possible slope magnitude is bounded by
√3 × 2 × 1.875 × 0.024, below 0.156.

# Cost

One unsigned seed uniform. An optional scalar attribute and
interpolator can be shared with [sky reflection](sky-gloss.md).
The footprint uses two derivatives, three dot products and two
square roots. Resolved paint adds one volume evaluation with eight
corners, vector arithmetic and one normalization. No extra textures,
draw calls, tangents or UVs. The branch can still cost work on a
group of pixels that straddles the mask or the footprint cutoff.

# Failure modes

The field assumes static objects in a local metric frame. Moving a
piece through the field changes its pattern. The height range models
an uneven substrate under paint and makes no claim about paint thickness.
World coordinates far from the origin lose fractional precision.
The filter can remove visible detail early at grazing angles. It
does not preserve unresolved slope variance in distant highlights.
An authored roughness map can conflict with the added variation.
The supplied gradient perturbs a shading normal and cannot cast shadows.

# Alternatives

Review on 26 December 2026 against the installed Three.js 0.187.0.
The existing flat standard material is the image control.
Three's bump shader[^bump] measures two forward differences in a
texture chart and normalizes both position derivatives. That leaves
its response dependent on the pixel span. The strongest existing
Osage reference is [metric surface relief](surface-relief.md)[^metric].
Its four height probes preserve physical units and support authored
features. The method still needs a UV chart and a resident height
source. Here the source is procedural and differentiable. Compare
against centred metric differences of the same volume at one pixel
spacing on a flat face. This retains the slope convention while
omitting texture storage, UV distortion and sampling error.
[Meadow colour](meadow.md)[^meadow] supplies a reproducible 2D
lattice and a longest-axis filter. Extend both to 3D to handle
upright, horizontal and oblique faces together.

# Oracle

Run `node --test crates/osage-procedural/web/paint-grain.test.mjs`[^check].
On fully resolved 32 mm cells target RMS tangent slope between
0.015 and 0.05, against zero on the flat control. Match a dense
central difference to within 0.00001 RMS. At 4 mm per pixel seek
less than half the slope error of the four centred metric probes.
On the rendered control require exact bytes on zero-mask faces
and when pixels span at least half a cell. Check that the scalar
mask is shared with [sky reflection](sky-gloss.md) in both orders.

For each of three seeds 0, 127 and 4294967295, sample 1,024 points
across three plane orientations. Use a central span of 1 µm as
the dense reference. RMS tangent slope ranged from 0.02603 to
0.02612. RMS error against that reference was below 1.81 × 10⁻¹¹
for analytic slopes and 0.000264–0.000286 for a 4 mm total probe
span. This scalar comparison measures differentiation of one
known field. It does not compare the appearance of filtered maps.

The separate WebGL2 check on 26 December 2026 used Chromium 155,
SwiftShader, Three r187 and a 256×128 linear float target.
Draw adjacent XY quads centred as a pair at (0.125,−0.125,0.21)
metres with mask bytes 0 and 255. Look along −Z with an orthographic
eye one metre away. Use seed 127, base #647787, roughness 0.48,
the hemisphere and reflection from the [gloss check](sky-gloss.md#oracle)
and a #fff6ea directional source of intensity 3.8 from (1,0.7,0.5).
At 2, 4, 8 and 16 mm per pixel and 1 by 16 mm per pixel the
unpainted half was identical to its lit control. At both 16 mm
footprints the painted half was identical too. One draw and the
renderer texture count of two held at activation.

At 2 mm per pixel write the three final normal components and
roughness to the target. On the 16,384 painted samples, recover
tangent slope as −normal.xy / normal.z. RMS slope was 0.026007.
RMS roughness change was 0.023493. Their respective RMS errors
against the scalar calculation were below 7.68 × 10⁻⁸ and 6.52 × 10⁻⁸.
Scale Y by 0.77, 1 and 1.35 while compensating in the source
vertices. Against the ordinary unscaled mesh the maximum channel
error stayed below 3.28 × 10⁻⁷ for ordinary, instanced and batched
draws. A one-pixel horizontal camera move gave an error below
2.97 × 10⁻⁷ after alignment. Both hook orders gave identical
lit batched pixels under a 7.6 m wide strip at Y = 5 m.
These checks omit hardware timings and perspective motion.

# Reuse

Call `usePaintGrain(material, {seed:127, masked:true})` on an
opaque MeshStandardMaterial. Supply `osageSkyGloss` as a normalized
byte attribute. Split the vertices along hard mask boundaries.
The default seed is zero. Omit the mask option to cover every face.
Install before forwarding the compile hook and program key to lighting
copies. Dispose the copies first, then call the returned undo functions
in reverse installation order.

[^metric]: [Metric relief](surface-relief.md).
[^bump]: [Three r187 bump map](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/bumpmap_pars_fragment.glsl.js).
[^meadow]: [Meadow field](meadow.md).
[^mesh]: [Three r187 physical shader](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderLib/meshphysical.glsl.js).
[^check]: [Paint grain tests](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/paint-grain.test.mjs).
