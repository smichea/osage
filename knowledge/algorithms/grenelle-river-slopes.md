---
type: Algorithm
title: Grenelle river slopes
description: Filter a seeded periodic slope field at three drifting scales for the Seine reflection.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/river-slopes.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, water]
sources:
  - id: water
    resource: https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/Water.js
    title: Three.js r187 Water
generated: { by: "OpenAI/Codex", at: "2026-12-19T23:23:12Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Five travelling waves produce a regular pattern across exposed water from the bridge. Preserve reflection movement and visible surface contrast.

# Idea

Use the drifting normal map approach in Three.js Water[^water]. Generate the map from a sum of periodic waves and store their slopes. Mix three scales before normalisation.

# Method

Seed a linear congruential generator with 127. Round each of 64 directions times a frequency between 5 and 27 to an integer vector (a, b). For each mode evaluate one cycle of cosine with its own phase and amplitude 8 divided by the vector length. Index it with (ax + by) modulo 128. Accumulate that scalar times (a, b) in two channels. Bias by 127.5 and round into a repeating RG8 data texture. Use trilinear filtering of its mip chain at tile widths 24.3, 10.1 and 4.7 m. Drift each lookup in world space with its own fixed velocity. Multiply the signed slopes by 1.25, add the weighted samples and build the normal once. This [appearance calibration](../oracles/grenelle-route-geometry.md#slope-strength-trial) affects the normal, reflection distortion and tint together.

For a [regional loop](../oracles/grenelle-route-geometry.md#regional-river-loop)
of duration T seconds, replace each nominal velocity component v on a
tile of width L by round(vT/L) L/T. This minimises the component change
among velocities that return to the same texture coordinates modulo
one tile. For 120 s the three pairs of repeat counts are (2, −3),
(−2, −5) and (4, −6). Refit only when the period changes. Simulated hours use the same
regional wave clock even though the street stays dry. Returning to
manual weather restores the nominal velocities. Keep scale and velocity
in three vector uniforms.

# Invariants

The bit mask requires a power of two tile. Both components use the same phase. Use linear data and centre the two samples around zero. Reduced motion freezes the time input.

# Cost

8,192 cosine samples for the cycles, plus direction generation. The base tile occupies 32 KiB and the full mip chain 43,690 bytes. The two floating point accumulators use 256 KiB together during generation. Three filtered texture lookups per fragment. [Rain impacts](grenelle-river-impacts.md) contribute up to four additional nearest reads.

# Failure modes

Short weather periods can round low velocities to zero. Tile repetitions remain possible. The waves are illustrative. No height displacement, wind simulation, wakes or collision changes. Glancing angles stretch the filtered ripples.

# Alternatives

The five analytic waves need no texture allocation. Direct evaluation of all 64 modes at each texel produces the same bytes with more trigonometric work.

# Oracle

The [wave comparison](../oracles/grenelle-route-geometry.md#seine-caster-trial-2026-12-17) checks patch autocorrelation and contrast, wave motion, reflected objects and shadow reception.

D-680 shares the original generator and drift constants with
[streamed water](../modules/paris-city-water.md) through
`visit/route/river-slopes.mjs`. The detailed visit retains its
regional clock and planar mirror.

# Reuse

The [river material](../modules/grenelle-river-light.md) supplies world coordinates in metres, seconds and the clipped reflection. Recheck the footprint and motion at other scales.

[^water]: Three.js [Water at r187](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/Water.js).
