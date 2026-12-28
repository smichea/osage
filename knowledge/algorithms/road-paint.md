---
type: Algorithm
title: Swept car paint
description: Smooth continuous body sheets and sample a broad sky highlight without erasing stamped folds.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-body.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, traffic]
sources:
  - id: crease
    resource: https://github.com/mrdoob/three.js/blob/r187/examples/jsm/utils/BufferGeometryUtils.js
    title: Three.js r187 toCreasedNormals
  - id: pmrem
    resource: https://github.com/mrdoob/three.js/blob/r187/src/extras/PMREMGenerator.js
    title: Three.js r187 PMREMGenerator
generated: { by: "OpenAI/Codex", at: "2026-12-19T22:56:20Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Flat triangles break the sky highlight across a curved bonnet.
A general crease threshold can smooth the belt line into the doors.

# Idea

The [hatchback](road-body.md) generator knows which corners share a
sheet. Use this topology while it is available. Borrow the existing
[daylight reflection](road-glass.md) for the paint.

# Method

Mark only the roof and the first four strips of each upper section.
Cross the diagonals of each quad, orient the result outwards and
add its unit normal once to each shared corner object. Normalize the
sums and scatter them to the expanded triangle corners. The belt,
end caps and pillars retain separate normals.

For paint use the sky direction and normal-incidence reflectance
of the glazing. Estimate the footprint in texels from the corrected
longitude and latitude gradients. Set a minimum width equal to
roughness squared times panorama height divided by π. Use the
base-two logarithm of the larger width, clamped to at least one
texel before taking the logarithm, as the mip level. Bind the same
shader and cache key to the white instanced paint clone.

# Invariants

Keep the original positions, winding, triangle order and wheel
hierarchy. Skip the sky lookup without the daylight dome. Keep the
finite facade tests exclusive to the glass.

# Cost

One temporary accumulator per shared sheet corner at construction.
One filtered lookup per shaded paint fragment with daylight. No new
geometry attributes, draws or texture storage.

# Failure modes

The box-filtered mip chain approximates a glossy lobe. The painted
surface can reflect sky behind buildings. The [crowned roof](road-body.md) is still a polygonal approximation.

# Alternatives

Three.js crease filtering[^crease] uses quantized positions and
triangle votes. A prefiltered environment[^pmrem] would need an
additional texture and better represent roughness.

# Oracle

In check-road-view.mjs compare coincident normals above the belt,
the smallest angular jump at the belt and front-to-back symmetry
at mirrored overhang stations, excluding the caps. The following
angles in degrees refer to D-754 before the D-755 shape change.
The rounded body measured zero spread, 31.73° belt jump and zero
mirror error with swept sheets.

| Method | Maximum upper spread | Minimum belt jump | Maximum mirror error |
| --- | ---: | ---: | ---: |
| Flat | 47.93 | 31.25 | 5.92 |
| Three.js 30° | 41.14 | 31.10 | 15.27 |
| Three.js 45° | 24.81 | 0 | 8.12 |
| Three.js 60° | 0 | 0 | 3.23 |
| Swept sheets | 0 | 31.63 | 0 |

See the [parked convoy](../oracles/paris-city-passy.md#daylight-car-glazing)
for the three close views and daylight setup.

# Reuse

Preserve shared corner objects across continuous rows. Duplicate a
corner deliberately where two independently smoothed sheets meet.

[^crease]: Three.js [BufferGeometryUtils](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/utils/BufferGeometryUtils.js).
[^pmrem]: Three.js [PMREMGenerator](https://github.com/mrdoob/three.js/blob/r187/src/extras/PMREMGenerator.js).
