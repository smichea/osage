---
type: Algorithm
title: Filtered colour planes
description: Store two colour components per opaque finish and recover the third after filtering.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, procedural, textures, rendering, lod, memory]
sources:
  - id: design
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1053--use-one-filtered-plane-for-a-procedural-finish
    title: Choose a plane for the seeded finishes
  - id: basis
    resource: https://bartwronski.com/2020/05/21/dimensionality-reduction-for-image-and-texture-set-compression/
    title: Dimensionality reduction for image and texture set compression
  - id: astc
    resource: https://github.com/ARM-software/astc-encoder/blob/main/Docs/FormatOverview.md
    title: ASTC format overview
  - id: gltf
    resource: https://github.com/KhronosGroup/glTF/blob/main/specification/2.0/schema/material.pbrMetallicRoughness.schema.json
    title: Metallic and roughness channels in glTF
generated: { by: "OpenAI/Codex", at: "2026-12-26T01:59:04Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

As the camera turns, a few finishes can occupy enough texture memory
to delay detail on the next wall. Keeping all six bytes of a
[procedural texel](surface-pyramid.md) also costs a second upload
when a finish needs relief.

# Idea

Use the colour correlations of the recipes as a fixed
two-dimensional basis[^basis]. The room supplies the intercept.
Put the two remaining scalars in the channels their samplers
already read[^gltf]. The shader reconstructs the missing colour
once per fragment after trilinear filtering[^design].

# Method

Use the warm tint `w` in byte units. For stone, aggregate and enamel keep R
and B. For oak keep R and G. The decoded values in linear light
follow these equations before the final clamp.

| Recipe | Reconstructed component |
| --- | --- |
| Limestone | G = 0.88 (R − w) |
| Oak | B = 0.175 (R − w) |
| Aggregate | G = R, with B identical |
| Enamel | G = 74 + (3/14) (R − 39 − w) + (11/14) (B − 78 + w) |

The two enamel weights sum to one and map the chip increments
+47 and −51 to −30. The stone equation approximates the pore
term. Integer rounding and balancing of the four children also
affect the omitted component.

Project the base chain through 1², keeping six original means
as metadata. For each new octave, sample a [regular grid](surface-pyramid.md#sampling-a-regular-grid)
one row at a time. Project each row into the final buffer
and reuse the six-channel scratch row. Balance the complete
stored components against the packed parent. Store the two colour
values in RG8 for plain shading. With relief, use RGBA8 in the
order height, roughness, red and the second retained colour.
Supply two affine rows per material. Divide only their intercepts
by 255. Share shader programs across finishes of the same layout.

An optional [preview](surface-preview.md) supplies the same pair
of colour components before the first exact base or after eviction.
The provisional values never enter the pyramid. Only the fallback
shader uses a preview sampler. Both variants retain its bindings
for program reuse.

# Invariants

The incremental parent must be an unsigned byte view of the
correct length. A Uint8Array from another realm or at a nonzero
offset is valid. Detached buffers and clamped arrays are rejected.

Each retained component agrees byte for byte with the original
at every mip. An affine transform commutes with weighted filtering
when the weights sum to one. The final clamp and finite precision
can still affect the displayed colour. Height and roughness have
one texture identity with the albedo, one mip floor and one
disposal. Alpha carries data in the detailed layout.

# Cost

The projection scratch row uses six bytes per column.
At 512² this takes 3,072 bytes, down from a full
1,572,864-byte intermediate. This is separate from the
sampling rows, the parent and the returned plane.

Both layouts save two bytes per texel across the entire chain.
The worker still evaluates the recipe and allocates temporary
raw samples. Reconstruction adds two dot products and a clamp.
By default Three.js makes separate albedo, bump and roughness samples
when their inputs share one texture. With [aggregate variation](aggregate-projection.md)
the native path reads colour and roughness together using a
single gradient lookup. [Paired channels](paired-channels.md)
recover albedo and roughness from two shared trilinear reads on the
detailed plane. [Metric relief](surface-relief.md)
reads the height four times on the default detailed path and
eight times with [paired filtering](paired-height.md). Count bytes and
uploads separately from texture reads and frame time.

# Failure modes

Independent colours, transparency and alpha tests need another
layout. Changing the room, material or layout requires a matching
decoder. Different offsets, repeats or UV channels for relief and
albedo cannot use this shared map. Shader chunk changes can
invalidate the Three.js hook.

# Alternatives

A least-squares fit to the 64² or 512² tile can improve residuals
slightly. A full fit delays the first useful mip. Block compression
can save more memory with a compatible encoder and GPU[^astc].
The original RGBA8 and RG8 path retains every byte.

# Oracle

[Surface budgets](../oracles/surface-budgets.md) measures linear
channel error over all mips, tests incremental generation, and
compares matching camera positions with identical lighting at
fixed and bounded resolutions.

# Reuse

Select `packed:true` on a [surface stream](surface-stream.md).
Install `useSurfacePlane(material,recipe,detailed)` from
`surface-maps.mjs` on each unbound opaque standard source before
preparing [lighting variants](box-pages.md). Assign the current
map and optional relief, keeping the same UVs. Remove variants
and clear the maps before calling the returned undo function.
On an already compiled source, undo calls `material.dispose()`
to drop cached programs. This prevents a second recipe with
the same program key from inheriting the old decoder uniforms.
Texture ownership stays with the caller.

[^design]: [Plane selection and controls](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1053--use-one-filtered-plane-for-a-procedural-finish).
[^basis]: [Texture sets and dimensionality reduction](https://bartwronski.com/2020/05/21/dimensionality-reduction-for-image-and-texture-set-compression/).
[^gltf]: [glTF material channel packing](https://github.com/KhronosGroup/glTF/blob/main/specification/2.0/schema/material.pbrMetallicRoughness.schema.json).
[^astc]: [Arm ASTC encoder](https://github.com/ARM-software/astc-encoder/blob/main/Docs/FormatOverview.md).
