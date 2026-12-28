---
type: Algorithm
title: Passage daylight on animated visitors
description: Clip each rectangular opening against a skinned vertex's lighting horizon before integrating diffuse exposure.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-passage-light.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, lighting, animation]
sources:
  - id: three
    title: Three.js area lighting and clipped sphere approximation
    resource: https://github.com/mrdoob/three.js/blob/dev/src/renderers/shaders/ShaderChunk/lights_physical_pars_fragment.glsl.js
  - id: test
    title: GLSL point probes and independent midpoint integration
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-skin-light.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-19T03:19:37Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A visitor turns and bends beneath the covered entrance. The two
fixed receiver orientations of the [passage table](paris-city-passage-light.md)
do not describe a sleeve, face or hair.

# Idea

Clip the aperture polygon at the receiver horizon before summing
its vector form factor[^three]. Apply this at the animated vertices
and interpolate the result across each skinned triangle.

# Method

Transform the post-skinning position and normal to the projected
passage frame. Reflect the normal's longitudinal component for the
street opening. For each end, walk four oriented edges from corner
vector a to b relative to the shaded point. Keep the portion where
the dot product with the normal is positive. Add the arc connecting
the exit intersection to the entrance.

Each arc contributes its angle times the dot product of the receiver
normal with the normalized cross product of its endpoints. Compute
the angle with atan2 of the cross magnitude and dot product. Divide
the sum by two pi. Use the same replicated panel gate and mixed
enclosure response as the lining. Preserve the clothing hook before applying light.

D-730 also samples the [courtyard sky field](paris-court-sky.md)
at the projected position of each animated vertex in the covered
yard. Approximate the narrow opening by an upward direction.
Scale its sky fraction by the positive vertical component of the
skinned world normal. Add the same mixed bounce as the paving
and fade with the lower facade height bound. Overlap the two
volumes at the oblique exit. Apply the passage weight last so
fully covered vertices retain their original response.

# Invariants

Patch each shared skinned material once. A smooth spatial weight
returns to exterior lighting outside both volumes. The passage uniform
lifetime follows the live camera. No separate texture is needed.

# Cost

Up to ten arc evaluations per covered vertex. Vertices outside the
volume skip integration. The optional court variant adds a
two-component varying and one vertex lookup inside the map bounds.
The actor and paving share a single texture. The measured open view had 39 calls and
87,903 triangles in both variants. GPU timing remains unmeasured.

# Failure modes

A 25 mm minimum depth regularizes the opening plane. Interpolation
can blur boundaries on coarse triangles. The model omits specular
bounce, normal-map detail, obstructions within the passage and
shadows between visitors. The courtyard approximation ignores
the shift in sky visibility with height and underestimates skylight
on surfaces facing sideways.

# Alternatives

Three.js estimates horizon clipping with an equivalent sphere. The
test uses that expression with a numerically integrated first moment
to isolate the clipping approximation. It does not compare complete
Three.js materials or their performance.

# Oracle

The production vertex function is read back as 16-bit values on
40 point probes[^test]. Against 384 × 384 midpoint integration the
maximum absolute error was 0.000055, versus 0.138394 rounded up
for the sphere estimate. The second test compares one pose with the
effect on and off, then repeats after displacing the light volume
30 m. Require visible indoor darkening and identical exterior RGB.

The D-716 control continues the same SDK operator through the
street mouth, then walks to the court side. After each batch of
24 accepted inputs, wait for the municipal root to be within 1 cm
of the operator in plan. A 128 by 192 orthographic camera isolates
that visitor and the scene lights using a temporary layer. Read
the paired RGB targets at the same pose. Require equal draw counts,
no exterior differences at either end, changed pixels inside,
no net brightening at any inward station, net darkening near
the centre and less absolute RGB change at
each mouth than near the centre. Check calf rotation separately.
The 0.56 m spacing cannot detect every frame discontinuity.

A third render at each station enables the courtyard extension.
Compare it with the original passage response at the identical
pose. Require zero changes up to two metres before the court mouth,
a visible difference at the mouth, net darkening and over 500
changed pixels at the final station. Keep the two original renders
as controls. The unit test also checks texture sharing, repeated
material registration and the shader without a roof field.

# Reuse

Run the [courtyard browser check](paris-city-courtyard.md) with
`OSAGE_CITY_WALKERS=1` and `OSAGE_CITY_COURTYARD=1`. The latter
alone runs the numerical comparison without animated visitors.
For the extended walk, set `OSAGE_CITY_LIGHT_WALK=1` on the same
`--browser --door-peer` check with the dressed inventory. It enables
both earlier checks automatically.

[^three]: The installed Three.js physical lighting chunk documents both form factor functions.
[^test]: The offscreen target uses the same browser renderer as the live visit.
