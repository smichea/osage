---
type: Algorithm
title: Masked meadow colour in world space
description: Vary grass on static meshes in metres and fade each scale when the projected pixel grows too large.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/meadow.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, procedural, terrain, rendering, webgl]
sources:
  - id: ground
    title: Ground variation on native terrain
    resource: https://github.com/smichea/osage/blob/main/knowledge/techniques/ground-variation.md
  - id: seed
    title: Osage procedural surface lattice
    resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-recipes.mjs
  - id: cache
    title: Release cached source programs on detachment
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1224--release-the-cached-colour-decoder-on-detachment
  - id: octaves
    title: Three.js r187 MaterialX fractal noise
    resource: https://github.com/mrdoob/three.js/blob/r187/src/nodes/materialx/MaterialXNoise.js
generated: { by: "OpenAI/Codex", at: "2026-12-26T15:08:35Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A grass tint on a large triangle stays flat even close to the camera.
The same mesh can carry a stone wall, path or tree. A uniform change
of the material affects all of them.

# Idea

Use the clump and patch sizes of [native ground variation](../techniques/ground-variation.md)[^ground].
Anchor the pattern in metres and weight it with an explicit vertex
mask. Separately vary local brightness and broad colour. Use the
longest projected pixel axis to suppress unresolved detail.

# Method

Send world XZ after the static model transform and the scalar mask
through one interpolated vector. Before branching on the mask, take
the two screen derivatives of XZ, called a and b. Rotate b by a
quarter turn to obtain c. Half the sum of the lengths of a+c and
a−c is the largest singular value of the two-column differential.
Call this footprint f in metres per pixel.

At position (x,z) the full shader evaluates four signed value fields. For the two
rotated fields use ((15x−8z)/17, (8x+15z)/17). Divide the position
by the field pitch. Floor each component to get the lower lattice
corner. For each of the four adjacent vertices (i,j), form
i × 0x9e3779b1 + j × 0x85ebca77, wrapping at 32 bits. XOR with
the seed and the field number. Use the surface mixer[^seed].
XOR the word with itself shifted right by 16, multiply by
0x7feb352d, XOR with itself shifted right by 15 and multiply
by 0x846ca68b. Use unsigned shifts and wrap each product.
Map the high 16 bits linearly from [0,65535] to [−1,1].
Interpolate across both axes with cubic weights t²(3−2t) for
fractional coordinates t.

Multiply each field by `1 − smoothstep(1/8, 1/2, f/pitch)`.
A cell is fully resolved at eight pixels and has zero effect
at two pixels or fewer.

| Field | Frame | Pitch in metres | Contribution |
|---|---|---:|---|
| 1 | World | 1.6 | 0.20 × field to brightness |
| 2 | Rotated | 0.592 | 0.11 × field to brightness |
| 3 | World | 22 | 0.70 × field to warmth |
| 4 | Rotated | 13.2 | 0.30 × field to warmth |

The light shader always keeps field 3. Its second sample uses field
1 below 0.8 m per pixel, where that field finishes fading. At and
above this threshold, use field 4 with an additional weight of
`smoothstep(0.8, 1.0, f)`. The old and new terms meet with zero
value and slope. Field 2 is absent. At 1 m per pixel and above the
full shader has already dropped both clumps so both variants use
the same two patches with the same weights.

Sum brightness and the vector (0.23, 0.05, −0.10) times warmth.
Multiply that change by the mask clamped to [0,1] and add one.
Multiply linear base RGB by this gain after the standard colour
chunk and before lighting.

# Invariants

A zero mask or footprint of at least 11 metres leaves RGB unchanged.
Full-mask gain stays within [0.46,1.54]. Alpha, depth, roughness,
maps and vertex colours retain their original inputs. Pieces with
matching world coordinates, mask and seed agree at the same footprint.
The camera controls filtering only.

# Cost

One scalar per vertex, one three-component varying and a 32-bit
uniform. Up to sixteen corner hashes per shaded fragment at full
quality or eight at light quality. The light shader selects the
coordinates, pitch and salt before the second evaluation. Skip
the fields on unmasked fragments and skip unresolved scales.
From 0.8 m per pixel both variants hash the same number of corners.
The light path still pays for the selection and extra fade in this
range. No texture allocation, sampler or extra draw is needed.
Actual branch savings depend on the driver and neighbouring fragments.

# Failure modes

The mask interpolates across triangles. Split vertices at sharp
boundaries and supply the attribute on every participating mesh.
Use ordinary static meshes. Instance transforms, batching and moving
surfaces require a different projection. Large world coordinates lose
submetre precision. A grazing view can lose detail sooner than with
the native geometric-mean filter. The gain models surface colour only.
The light variant loses fine clumps and some broad hue variation
up close. The remaining fields share a grid orientation. During
movement or resolution changes, patch contrast can grow as the
footprint crosses 0.8 to 1 m per pixel.

# Alternatives

[Planted verges](cygnes-verge.md) add silhouettes with geometry
and a mapped soil treatment. [Aggregate projection](aggregate-projection.md)
varies an existing grain. A constant input stays flat under any
change of sampling coordinates.

## Two-field budget, 26 December 2026

The quality reference is D-1228 on the same mesh, mask, seed and
pixel footprint. Native terrain[^ground] uses four fields and a
different filter. Three r187's MaterialX fractal noise[^octaves]
limits work by counting octaves. Its Perlin basis would change the
seeded pattern. Apply the count limit to the existing lattice.
Keeping just the two largest pitches would lose all clumps.
Keeping fields 1 and 3 instead preserves the dominant clumps and
patches but spends a slot on a vanished clump beyond 0.8 m per
pixel. Use that fixed pair as the equal-cost reference. Measure
whether reusing the spent slot for field 4 recovers distant colour.

Target two four-corner evaluations at most. Keep full-mask linear
RGB gain RMS error below 0.06 at 1 cm per pixel and cut the fixed
pair's error by at least half at 1 m per pixel. Require continuous
gain through the change, no added texture, draw or vertex input,
an unchanged zero mask and exact scalar agreement from 1 m per pixel.
Read back both shaders on the same chart to check quantisation.

# Oracle

Run `node --test crates/osage-procedural/web/meadow.test.mjs`.
Check Three r187 hook composition, independent seed uniforms,
detachment and invalid inputs. The independent scalar check samples
16,384 points per seed for 0, 127 and 4294967295. At 1 cm per pixel
mean green gain was 0.99875 to 1.00065 and standard deviation was
0.09870 to 0.09973. The flat control has unit gain and zero spread.
At 1 m per pixel the red minus blue RMS was 0.10766 to 0.11095.

For a 1 m by 1/16 m pixel the native footprint proxy of 0.25 m
keeps both small scales active. The longest-axis filter removes
both while leaving the two broad fields at full weight.

The D-1228 WebGL2 check used two adjacent quads with masks 0 and
255, seed 127 and linear colour bytes (62,83,35). Render 16 metres
across at 128×64 and 256×128 under white and warm ambient light.
Compare against each lit flat control in a linear target. On
Chromium 155 SwiftShader the green gain had mean 0.9785–0.9886
and standard deviation 0.0835–0.0859. The unmasked half stayed
identical. A one-pixel diagonal move gave identical overlapping
pixels after alignment. A quarter-pixel move and the 16 to 1
footprint matched the scalar check to one code. At 12 metres per
pixel the entire image matched the flat control. This isolated
check does not measure hardware cost or perspective motion.

The light shader tests use the same three seeds and point set.
Compare RGB gain RMS over all components with the four-field
reference. At 1 cm per pixel both the fixed pair and the light
shader gave 0.05058–0.05086. At 0.9 m per pixel the light shader
halved the error to 0.00933–0.00939. At 1 m per pixel error fell
from 0.01865–0.01878 to zero. Agreement held at 3.5, 6.6 and 11 m.

Repeat the two-quad WebGL2 check with both variants. Keep the
16 m width and vary the vertical footprint over 14 values from
square pixels to 11 m, including 0.799, 0.8 and 0.801 m. Measure
RGB RMS over the grass half in linear eight-bit codes. It was
2.27–2.97 for square pixels (peak ten) and 0.57–0.68 at 0.9 m.
At 1, 1.15, 3.5, 6.6 and 11 m all 20 pairs matched exactly.
The light shader matched the scalar prediction within one code.
The unmasked half and alpha stayed unchanged. Each draw submitted
four triangles with unchanged texture counts. These results count
field calls and measure image differences. The effect on frame
time and input latency on modest hardware remains unmeasured.

# Reuse

Set `osageMeadow` to a scalar attribute on the geometry. A normalized
unsigned byte buffer uses 0 for stone and 255 for full grass coverage.
Call `useMeadow(material, {seed: 127})` on an opaque standard material.
The unsigned 32-bit seed defaults to zero. Select `quality: 'light'`
for a two-field budget. The default `'full'` and `'light'` use
different shader cache keys. Install before cloning.
Lighting copies must forward the source compile hook with the copy as
receiver and include the source program key. Dispose copies, then
call the returned undo functions in reverse installation order.
Detaching releases compiled source programs to avoid retaining
an old seed in the Three r187 material cache[^cache].

[^ground]: [Native ground variation and its limits](../techniques/ground-variation.md).
[^seed]: [Integer mixing in the procedural recipes](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-recipes.mjs).
[^cache]: [D-1224 on source program lifetime](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1224--release-the-cached-colour-decoder-on-detachment).
[^octaves]: [Three r187 octave count in mx_fractal_noise_float_2d](https://github.com/mrdoob/three.js/blob/r187/src/nodes/materialx/MaterialXNoise.js).
