---
type: Algorithm
title: Lighting reflected Passy fronts
description: Evaluate the municipal Lambert lighting at a reflected facade hit in both vehicle glass and wet road materials.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-body.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, reflection]
sources:
  - id: lambert
    title: Three.js r187 Lambert light response
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lights_lambert_pars_fragment.glsl.js
  - id: lights
    title: Three.js r187 light declarations and hemisphere interpolation
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lights_pars_begin.glsl.js
generated: { by: "OpenAI/Codex", at: "2026-12-20T02:00:30Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A constant multiplier on reflected plaster stays bright while
[clouds](paris-overcast.md) dim the visible street.

# Idea

Use the visible street's Lambert model[^lambert] on the nearest
[facade rectangle](passy-front-reflections.md). Share the result
between glass and the [wet road](passy-avenue-film.md).

# Method

Rotate the horizontal lot tangent by a quarter turn to obtain the
outward normal. Transform that normal into view space for the scene
light uniforms[^lights]. Start with ambient and hemisphere irradiance.
Multiply directional colour by the positive cosine with the sun.
When the sun faces the wall, reconstruct the world hit from the lot
origin, tangent, local distance and elevation. Apply the existing
[block visibility](passy-block-sun.md) 85 mm outside that point
to the directional contribution only. Multiply the resulting sum by
the estimated local surface colour and divide by pi. Apply the
receiver's Fresnel weight after choosing the reflected source.

# Invariants

The scene has one sun and one hemisphere. A missing light contributes
zero. A sky miss skips the facade calculation. Surface normal and
shadow visibility at the receiver remain independent of the hit.

# Cost

No additional draw, texture, or geometry. One light evaluation and
up to four cached depth reads per building hit. The road can still
replace the result with a nearer vehicle.

# Failure modes

The [detail pass](passy-front-detail.md) handles balconies and
room interiors. The diffuse patch remains the fallback. Vehicle
shadows and local shop lighting remain approximate.

# Alternatives

A planar camera would capture projecting details at the cost of
another view. A uniform multiplier per lot misses local shadows.

# Oracle

The [reflected plaster check](../oracles/paris-city-passy.md#reflected-plaster)
compares the response to a direct view of the same wall.

# Reuse

Recheck normal orientation and supported light counts before using
the shader for another street.

[^lambert]: [Three.js Lambert](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lights_lambert_pars_fragment.glsl.js).
[^lights]: [Three.js light uniforms](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lights_pars_begin.glsl.js).
