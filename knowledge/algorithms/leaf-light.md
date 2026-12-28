---
type: Algorithm
title: Light through a leaf
description: Orient the normal for shadow lookups on both sides of a foliage sheet and budget the diffuse colour after texture sampling.
resource: https://github.com/smichea/osage/blob/main/crates/osage-props/src/leaf.wesl
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, transmission, shadows, rendering]
sources:
  - id: optics
    title: "Majasalmi and Bright, Evaluation of leaf-level optical properties employed in land surface models, 2019, table 3"
    resource: https://gmd.copernicus.org/articles/12/3923/2019/
  - id: lighting
    title: Bevy 0.20.1 forward material lighting and transmitted shadows
    resource: https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_pbr/src/render/pbr_functions.wesl
  - id: winding
    title: Bevy correction to double-sided materials with tangents
    resource: https://github.com/bevyengine/bevy/pull/26770
  - id: settings
    title: Leaf material and pipeline specialisation
    resource: https://github.com/smichea/osage/blob/main/crates/osage-props/src/leaf.rs
  - id: comparison
    title: Matched forward materials under direct lighting
    resource: https://github.com/smichea/osage/blob/main/crates/osage-props/tests/leaf_light.rs
generated: { by: "OpenAI/Codex", at: "2026-12-26T20:17:15Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A tree between the eye and the sun can look like a black cutout.
An opaque material absorbs all light arriving on the other side.
A thin sheet with two diffuse lobes can also shadow itself when
the shadow lookup starts on the wrong side of its surface. This
happens on some back faces in Bevy 0.20.1 even with a normal map.
Removing the map to save work exposes a second problem with the
direction of the shading normal on meshes with tangents[^winding].

# Idea

Orient the geometric normal independently of the texture, then
let the standard forward light loop use it for the near lobe
and its opposite for the far lobe[^lighting]. Retain the
artist's diffuse colour on the near side and limit the amount
added on the far side by the brightest sampled channel.

# Method

1. Decide once per source material before making a scatter opaque.
   The default selection takes two-sided masked or blended glTF slots. An
   explicit material index replaces this filter. Keep only lit,
   opaque or masked dielectric sheets without an existing
   transmission, clear coat, anisotropy or parallax map. Leave
   ground-lit grass with its upright normals.
2. Keep the standard vertex and prepass shaders. For a pipeline
   with no usable normal map, omit the map and tangent definitions
   in both stages[^settings]. This lets Bevy flip the shading
   normal on a back face. With UVs, tangents and a map, preserve
   the tangent frame for Bevy's normal mapping.
3. Draw both sides. Use corrected winding including the sign
   of the model determinant to orient the interpolated geometric
   normal for shadow bias. Enable transmitted shadow reception.
4. Take the visible transmittance divided by reflectance as a
   neutral ratio t. The temperate deciduous broadleaf means give
   .06/.08 and the temperate evergreen needle means give .04/.08[^optics].
   Use a zero thickness sheet. For linear diffuse RGB b in [0,1],
   set f = min(t / (1 + t), 1 − max(b)) after texture sampling
   and decals. Give Bevy diffuse fraction f and colour b / (1 − f).
   The diffuse coefficients become b on the near side and
   b f / (1 − f) on the far side. A channel at .8 therefore
   limits the far-to-near ratio to .25 for the entire texel.

# Invariants

Retain the original mask, UVs, geometry, visibility ranges, motion
vectors and [levels of detail](aggregate-thinning.md). Give all
levels and the prewarming instance the same material selection.
Build a separate material from the glTF source even when the
[frame budget](../techniques/frame-pacing.md) has already removed
detail from another scatter. The standard path remains available
without the plugin and on T4 in the Osage renderer.

# Cost

No new texture, vertex stream or rendering pass. Each distinct
leaf material uses a forward variant. Bevy evaluates both sides,
including up to two shadow map evaluations per shadowed sun
and per applicable local light. A frame budget change can
require another pipeline. GPU timings are outstanding.

# Failure modes

A material slot may include both leaves and wood. Use only a
separate foliage slot. Explicit selection enables both faces
even on a single-sided source. The neutral ratio cannot reproduce a
species' spectrum or scattering inside a leaf. The coefficient
bound covers the two diffuse inputs. It does not bound specular
energy, exposure, light bouncing through multiple leaves or
colours authored above one. The standard transmitted lobe also
uses Bevy's own indirect light and occlusion assumptions.
A single sample per pixel still aliases fine needles.

# Alternatives

[Filament and the independent prototype](https://github.com/smichea/osage/blob/main/research/20-rendering-software.md#keeping-a-lit-crown-legible-through-movement)
give comparisons for diffuse transmission. The prototype can
save a shadow lookup with one isolated sun, but omits transmitted
lamp light. Bevy's unmodified diffuse transmission is the
closest control. It uses the same lights, textures and meshes.

# Oracle

On Vulkan SwiftShader run the ignored lighting test[^comparison]
with the driver selected before startup. Check both faces under a
sun, with and without a normal prepass at 6 and 40 m. Compare
against an opaque sheet and Bevy transmission with matching
front colour. Require the two windings to agree within 2% and
the transmitted ratio to be within .03 of the target. An opaque
blocker must suppress the back light to below 2% of its clear
value. Repeat the blocker test with a point light alone.
See the [measurements](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#two-sided-leaf-light-at-fixed-geometry).

# Reuse

Add `Leaf::BROAD` or `Leaf::NEEDLE` beside a [scatter](../modules/osage-props.md)
at placement. Select an individual slot with `Leaf::BROAD.on_material(index)`.
The Osage renderer registers the material on T1–T3. In a separate
forward Bevy application add `LeafPlugin`. With a standalone
sheet, use `Leaf::BROAD.material(base)` and add
`TransmittedShadowReceiver` to the mesh entity.

[^optics]: Majasalmi and Bright, table 3.
[^lighting]: Bevy 0.20.1 lighting.
[^winding]: Bevy pull request 26770.
[^settings]: Osage material specialisation.
[^comparison]: Osage leaf lighting test.
