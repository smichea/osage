---
type: Algorithm
title: Wind-driven shelter on municipal Passy paving
description: Use one upstream depth view of streamed buildings to attenuate wetness across both street pages.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-weather.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, weather]
sources:
  - id: shelter
    title: QuickRender3D environment and rain shelter
    resource: https://quickrender3d-2dfe6b.gitlab.io/environment/
  - id: depth
    title: Three.js r187 WebGL shadow map
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js
generated: { by: "OpenAI/Codex", at: "2026-12-20T01:29:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Regional wetness darkens even the walk under the shop awnings.
The [daylight projection](passy-block-sun.md) faces the sun, which
can be on the opposite side of the street from incoming rain.

# Idea

Use directional depth[^shelter] as in [Grenelle](grenelle-rain-cover.md).
Rasterise the visible buildings directly with the same orthographic
camera fitting and depth comparison as the daylight pass[^depth].

# Method

Project a second of peak horizontal wind at the verified route
origin. Reverse its displacement and add 6.4 m of rise. Keep the
normalised vector throughout drying. Fit a separate depth target
to the block along this direction. Compare each walk fragment
20 cm above the receiver against four neighbouring depths. Interpolate
the four tests and multiply regional wetness by the exposed fraction
before darkening the [shared concrete](passy-paving.md).

# Invariants

Changing moisture alone never recasts. Without a visible block,
treat all paving as exposed. Discard depth on withdrawal, context
loss or teardown. Leave the direct lighting calculation independent.

# Cost

One extra caster draw per new visible block or direction. The
2048 × 256 depth and red attachments take 2.5 MiB nominally.
Wet paving adds four reads. Dry paving skips those reads.

# Failure modes

Small ledges can disappear between samples. A fixed wind direction
cannot model gusts, runoff or water tracked inside. Cars do not
shelter the pavement.

# Alternatives

A CPU grid works across multiple banks at the expense of triangle
projection and upload. Per-vertex exposure misses narrow awnings
on long pavement triangles.

# Oracle

Compare [shelter against triangle rays](../oracles/paris-city-passy.md#rain-shelter)
on both sides of the page boundary.

# Reuse

Recheck the fall speed, receiver bias, projected bounds and cell
size for other routes.

[^shelter]: [QuickRender3D environment](https://quickrender3d-2dfe6b.gitlab.io/environment/).
[^depth]: [Three.js WebGLShadowMap](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js).
