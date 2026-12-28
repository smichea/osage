---
type: Module
title: Grenelle asphalt material
description: Cook a three-map road finish and share it across the browser weather presets.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, materials]
sources:
  - id: asphalt
    resource: https://polyhaven.com/a/asphalt_02
    title: Asphalt 02 by Rob Tuytel
  - id: standard
    resource: https://threejs.org/docs/pages/MeshStandardMaterial.html
    title: Three.js MeshStandardMaterial
generated: { by: "OpenAI/Codex", at: "2026-12-20T03:17:48Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Give the mapped roadway visible aggregate and surface response in
both ordinary visits and the [recovery replay](../oracles/pedestrian-impact.md#bridge-contact-shadows).

# Concepts

The kart's CC0 source[^asphalt] supplies
colour, a tangent-space OpenGL normal and packed material data.
The standard material[^standard]
reads sRGB colour and linear normal and green-channel roughness.
The road remains dielectric. The packed occlusion and metal channels
are unused.

# Architecture

The bundle extension checks every original object, then checks the
[provenance and digest](paris-polyhaven.md) of all requested maps.
FFmpeg area filtering produces three 1024-square JPEGs stored as
immutable binary objects. The measured set adds 1,751,066 bytes.
After digest verification, decode before creating weather variants.
Clone geometry and material only on unmapped standard road meshes.
Project world X and negative Z with a four-metre repeat on the deck. Use horizontal tangent and height on vertical slab faces. Keep the
original mesh references for cleanup. The direct sun pass skips the
mapped road. Rain darkens exposed areas and reduces the roughness multiplier. [Shelter](../algorithms/grenelle-rain-cover.md) preserves the dry values.

# Interfaces

The optional roadAlbedo, roadNormal and roadArm roles form a single set.
The optional --passy cook adds walkAlbedo, walkNormal and walkArm.
All six maps are required for this variant. Visit conditions share
the decoded set across the street and frontage meshes. The renderer
and abort signal belong to the visit.

# Invariants

A visit without these roles takes the original path. Reject partial
sets. No collision or grid inputs change. Abort closes decoded
bitmaps and disposes the owned geometry, materials and textures.

# Knowledge

From the checkout with an existing Grenelle vehicle manifest in SOURCE
and a separate output directory in OUT, run

```sh
PIN=$(python3 worlds/ville-paris/bundle-asphalt.py "$SOURCE" "$OUT")
node worlds/ville-paris/visit/route/check-road-finish.mjs "$PIN"
```

The SwiftShader probe samples the green channel of 256 by 256 pixels
over a two-metre square at vehicle departure. The original, dry and
rain views gave standard deviations of 0, 16.76 and 10.12 with 20
draws each. Hide falling drops during the rain measurement. The
restored day matches dry mean, deviation and draw count. Lighting
changes with the preset, so wet darkening includes that change.

# Reuse

Call finishRoad before registering the scene with [daylight](grenelle-daylight.md).
The three maps share one UV stream and are reused through weather changes.

# Limits

The tile scale and normal strength are artistic choices. The four-metre
repeat can expose repeated cracks. Browser decode and upload add work
before the visual replaces the collision preview. The draw counter
does not measure texture bandwidth or validate GPU frame time.

[^asphalt]: [Asphalt 02 by Rob Tuytel](https://polyhaven.com/a/asphalt_02).
[^standard]: [Three.js MeshStandardMaterial](https://threejs.org/docs/pages/MeshStandardMaterial.html).

## Passy mixed street comparison

Reviewed 2026-12-17. The installed three 0.187.0 standard material
uses colour, tangent-space normal and green-channel roughness maps
in separate shader chunks[^standard]. D-360 shares shelter but still
uses flat colours on both Passy batches. A mesh-wide material change
would also texture the shop windows, lights and markings. Splitting
by material adds draws. Compare the existing batches with a palette
selection on their disjoint faces. Test one world projection across
the 1.4 metre frontage boundary, using the existing road maps and
[Concrete Floor 02](https://polyhaven.com/a/concrete_floor_02)
by Rob Tuytel from the local CC0 collection. A four-metre repeat is
an art choice. Extract horizontal slopes in the world X and negative
Z directions. Preserve the shelter and light passes.

Target visible variation on the unmarked road and both walk strips
(standard deviation above four green levels in dry close views),
unchanged colour away from ground, stable draw counts and exact dry
restoration. Check against an uninterrupted walk projection at the
join. Measure the extra bytes. This tests the local flat baseline
and projection continuity. It cannot establish calibrated reflectance.

The first mixed trial left a mean green error of 0.388 levels against
one slab in daytime, with peak 4. A dry night sample on the shop side
of the join measured 53.65 versus 77.86 on the street side. D-360's
[planar lighting](grenelle-passy-weather.md) only covers the street.
Reuse its exact lamp map and world positions for the adjoining strip.
Keep a black sample on non-pavement vertices. Test one-slab agreement
in night and night rain too. Preserve the existing draw budget.

## Edge projection comparison

The D-374 island camera exposes vertical streaks on the deck edge.
Planar XZ projection collapses height. Compare Three.js r187
BoxGeometry (separate face frames) and TriplanarTextures (sample
three projections and blend by absolute normal), also used for
[steep terrain](../techniques/ground-variation.md). The mapped deck
has flat split faces. Its 44 vertical triangles share no vertices
with the other 248 triangles. Test a horizontal unit tangent
(n.z, 0, −n.x) and world height for vertical faces only. This
fits rotated spans without extra samples or a new shader. Require
a four-metre repeat with less than 0.1% area error on the sides,
unchanged UVs elsewhere and unchanged road draw count. Compare
the same island view and the same two-metre overhead probe.

## Paved deck edges

On the combined island and Passy cook, derive a transverse coordinate
from the two landing posts on the negative edge of the deck.
For upward faces beyond 10 m on either side of the axis, select
the same base, normal and roughness textures as the Passy walk.
Use the common road UV derivatives outside the material branch.
A brighter 18 cm edge and a narrow joint mark the transition.
No raised kerb is added to the collision scene.

D-486 uses the pinned Three r187 standard map chunks, including
the roughness expression already expanded by rain shelter. Chain
the selection onto the wet and pedestrian shadow variants as
well as the original material. A changed texture lookup in a
future Three revision needs review. Costs include a varying,
three sampler bindings and a material branch. The original maps
are shared with the street and disposed by finishRoad. See
[the deck probe](../oracles/grenelle-route-geometry.md#paved-bridge-walk).

## Island crossing

On the paved deck the first post and the direction to the second
define a station one metre into the opening. The centre of the
paint is at station −123.13 m on the combined route. The guide
walks from the stairs to the opposite pavement through a 3.6 m
wide crossing. The layout is illustrative.

Use the [Passy awning integral](../algorithms/passy-shops.md)
with a 0.9 m period and half coverage. For transverse coordinate
s in metres clamp s / 0.9 + 10.75 to the interval [0,22].
The integrated length in metres equals 0.9 times the sum of
half the integer part and the fractional part capped at 0.5.
Difference the integral at the pixel edges. Multiply by the
longitudinal overlap fraction. Estimate both footprint widths
before branching, using screen derivatives. The box approximation
loses accuracy for large oblique footprints. Keep the aggregate
normal and wet response of the road under the pale paint.

This extends the deck varying by one component. The
[crossing probe](../oracles/grenelle-route-geometry.md#island-crossing)
holds the weather and camera constant and moves only the paint.
The marking supplies no crossing permission or traffic control.
