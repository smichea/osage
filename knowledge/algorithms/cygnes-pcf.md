---
type: Algorithm
title: Cygnes filtered path shadows
description: Integrate a five-texel square shadow filter with nine bilinear depth comparisons.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, shadows]
sources:
  - id: grouping
    resource: https://www.ludicon.com/castano/blog/articles/shadow-mapping-summary-part-1/
    title: Ignacio Castaño, Shadow Mapping Summary
  - id: shader
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/shadowmap_pars_fragment.glsl.js
    title: Three.js r187 shadow sampling
generated: { by: "OpenAI/Codex", at: "2026-12-17T00:54:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Shadows of [fixed detailed crowns](cygnes-casters.md) add high frequencies to the stone walk. The stock rotated disk[^shader] missed the existing camera motion target with eight tested radii.

# Idea

Use bilinear grouping[^grouping] to integrate the same square footprint independently of the screen pixel sampling angle.

# Method

Measure receiver coordinates in texels with the first centre at zero. For fractional offset f, translating a five-texel interval across the grid gives six overlap weights from offset −2 through +3. The weights are 1−f, 1, 1, 1, 1, f. Pair adjacent entries. For a pair of weights a and b, sample at b/(a+b) from the first centre toward the second and multiply by a+b. Take the Cartesian product of the three pairs on each axis. Divide the weighted sum by 25.

Replace the directional PCF sampling block for the island path and wall materials. Retain the renderer's projection, bias, bounds and intensity handling.

# Invariants

The weights sum to five per axis and each pair sum is at least one. Constant visibility is preserved. Integer texel boundaries give matching weights from either side.

# Cost

Nine bilinear shadow sampler instructions per in-bounds receiver fragment under one sun, compared with five in the r187 disk. No additional render target.

# Failure modes

A square footprint softens contact shadows and can reveal axis alignment. The filter uses the fixed map's texel scale. The shader substitution depends on the pinned Three.js chunk. Recheck it when upgrading.

# Alternatives

A wider rotated disk uses fewer comparisons. The [fixed sun trial](../oracles/grenelle-route-geometry.md#fixed-sun-grove-trial-2026-12-17) compares its lower-third contrast and camera stability.

# Oracle

Run the transition probe on the dense island access scene. Check the original 20 m threshold and at least 95% of the fixed-caster stock filter's lower-third green standard deviation.

# Reuse

Requires linear filtering on a depth comparison sampler. Keep the receiver's existing depth convention.

[^grouping]: [Shadow Mapping Summary](https://www.ludicon.com/castano/blog/articles/shadow-mapping-summary-part-1/).
[^shader]: [Three.js shadow map shader](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/shadowmap_pars_fragment.glsl.js).
