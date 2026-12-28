---
type: Algorithm
title: Passy pedestrian signals
description: Shade two inward stop figures on the existing avenue batch.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-weather.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, lighting]
sources:
  - id: emission
    title: Three.js r187 emission maps
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/emissivemap_fragment.glsl.js
  - id: shops
    title: Passy shop interiors
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/passy-shops.md
generated: { by: "OpenAI/Codex", at: "2026-12-19T04:31:25Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [avenue](../modules/grenelle-passy.md) models each upper signal
lens with a red box. The night palette lights every side equally.

# Idea

Use the shop technique[^shops] of face-local coordinates
to replace emission on just the two boxes. Keep the standing figure
visible across the street.

# Method

Look for two 24-vertex groups with red colour bytes (214,16,6).
Of the two wide upright faces choose the one nearer the other box.
Check width, height and thickness against 21, 22 and 4 cm. Pack
horizontal position and height into signed normalised bytes. Reserve
−127 for the upper surround, −1 through −125 for the lower face
and zero for unrelated geometry. Require the paired lower lens to
sit 33 cm below the upper one. A shared Boolean selects the figure
for both approaches across all prepared weather variants.

After Three.js applies its emission map[^emission], darken the lens
and replace its emission. Mirror about the vertical centreline.
For the stop figure take the minimum distance to the head circle and three
rounded segments for the torso, arm and leg. The walking figure
uses an offset head and nine segments for the torso and bent limbs. Measure pixel width
before branching. Smooth the contour over 1.1 pixels and blend to
17% coverage between 0.08 and 0.27 lens heights per pixel.

For the municipal palette batch, recover only the 24 lens quads
from their indexed triangles and run the same dimensional checks.
Split the 16 inward corners from their shared box edges and redirect
only the four inward quads. Keep the red surround on the original
vertices. The municipal view defaults to stop. With `traffic=passy`
the [road view](../modules/paris-road-view.md) refreshes both
faces from the same regional decision on each paint.

# Invariants

Retain the original material for teardown. Use the same mask for
dry and wet presets. Remove the added attribute on disposal.

# Cost

Two bytes per avenue vertex and one interpolated pair. The street
shader evaluates derivatives across the batch. Only front fragments
evaluate the figure. No additional draw or texture.

The [streamed avenue trial](../oracles/paris-city-passy.md)
adds 384 bytes of position and colour and 7,132 bytes of signal
coordinates. The temporary geometry contains 96 vertices.

# Failure modes

A different face order can reverse a panel. The ordinary visit
defaults to stop. The replay calls passyCrossing with the regional
permission and clears it explicitly on loss of the source.
The [regional crossing](../modules/passy-drive.md) supplies live changes with the vehicle. At draw time the road view requires a valid pose, a walk grant and
a matching lead motor tick from the grant step through step + 479.
The sound reader timestamps only advancing ticks. After one second
without one, show stop until fresh evidence arrives. This local timeout
can suppress a valid grant on a slow connection. It cannot detect
queued data arriving continuously with a delay. Revisit the 480-step
upper bound if either regional signal plan changes.
At long range the figure becomes a red spot.

# Alternatives

The plain emission palette preserves colour at low cost but loses
the outline. Separate textured panels add geometry and a draw.

# Oracle

[Passy crossing views](../oracles/grenelle-route-geometry.md#passy-crossing-views)
check both faces, the silhouette gaps, side samples and disposal.
The [regional replay](../oracles/grenelle-route-geometry.md#passy-crossing-gate)
checks the handoff and mutually exclusive colours.

# Reuse

Recheck box order and colour codes for a different cook. Keep the
shader hook after any existing wet and surface material hooks.

[^emission]: Three.js [emission fragment](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/emissivemap_fragment.glsl.js).
[^shops]: [Passy shop interiors](passy-shops.md).
