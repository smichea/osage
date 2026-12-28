---
type: Algorithm
title: Streamed Bir-Hakeim shadow
description: Refresh a stationary depth map only when a new bridge mesh enters the city replay.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-replay.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, shadows]
sources:
  - id: fixed
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
    title: Fixed bridge sun in the detailed visit
  - id: pcf
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js
    title: Three.js r187 shadow render targets
generated: { by: "OpenAI/Codex", at: "2026-12-19T01:36:20Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

In the [municipal replay](../modules/paris-city-replay.md) the underside of
the viaduct and the exposed road receive the same direct light.

# Idea

Use the [crossing page](../modules/paris-city-crossing.md) as the lifetime
of a static shadow. Its road, railway and viaduct arrive together.

# Method

With `?bridge-shadow=1`, find the committed bridge mesh before drawing.
Target its page centre and retain the original sun direction at 260 m.
Reuse the detailed visit's[^fixed] 312 m square orthographic projection,
1–520 m depth interval, 2048 square map and 1.4 filter radius.
Enable casting and receiving only on this mesh. Request one filtered
depth pass[^pcf] when the mesh identity changes. Turn off casting on
eviction and dispose of the map with the view.

# Invariants

Camera movement and neighbouring page replacements keep the same map.
The source mesh, lighting direction, camera, contact geometry and
trajectory data are unchanged. This assumes one stationary bridge.

With `walkers=1&bridge-shadow=1&walker-shadows=receive`
the [live visitor](../modules/paris-city-live.md) enables reception
on each skinned mesh at admission. The depth pass still draws only
the bridge. With an asphalt inventory, `walker-shadows=project`
also applies [two moving capsule sets](recovery-sun.md) on the
road. The static map remains independent of their animation.
Near a selection boundary a silhouette can disappear abruptly.
Occluded rigs can still qualify by their frustum bounds.

# Cost

The first pass adds 5,655 triangles and one draw to the pilot.
The target contains 4,194,304 samples with colour and depth storage.
Receiving fragments still pay for shadow filtering on every frame.
The target survives eviction until the page closes.

# Failure modes

A shallow bias produces stripes on the road. At tick 11,910 the
0.104 m offset changed 3,953 of 4,455 pixels on a lit patch.
The 0.260 and 0.363 m trials changed zero there. Use the smaller
successful bias. It can still detach shadows on thin details.
The pixel checks cover one camera and light angle.

For the [daylight panorama](../modules/paris-city-daylight.md),
D-679 scales the offset by the ratio of the two light slopes
(horizontal length over vertical component), capped at 0.0007.
For the 47.87 degree sun the offset becomes 0.000621. This removed
a two-level fluctuation on the lit control while preserving the
column shadow. Keep the 0.0005 reference for the 53.91 degree
light. Check the flat control before enabling asphalt detail.

# Alternatives

The unshadowed control remains the default. The [island filter](cygnes-pcf.md)
uses nine bilinear comparisons for detailed foliage. Here the stock
filter met the fixed road check.

# Oracle

Use the [grid replay check](../modules/paris-city-replay.md) with
`OSAGE_BRIDGE_SHADOW=1` and again without it. The 640 by 480
SwiftShader fixture checks sky and sunlit road uniformity, shade
under the viaduct and a contact patch beside the foreground column.
The shadow callback count must remain one across playback and
four district crossings. Compare these readings at identical ticks.

With `OSAGE_RESTORE_REPLAY=1` each WebGL restoration requires
one additional stationary pass while the bridge is resident.
The original render target loses its contents with the context.

# Reuse

Recompute the bounds and depth offset for a different bridge.
Moving objects require a separate caster update strategy.

[^fixed]: [Detailed visit lighting](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js).
[^pcf]: [Three.js WebGL shadow map](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js).
