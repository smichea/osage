---
type: Algorithm
title: Passy rear light cues
description: Use chassis commands, legacy speed samples and local yielding state to brighten the upper red lenses of each car.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-view.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, traffic]
sources:
  - id: speed
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-audio.js
    title: Regional speed history
  - id: color
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/color_vertex.glsl.js
    title: Three.js r187 vertex and instance colours
generated: { by: "OpenAI/Codex", at: "2026-12-20T00:06:04Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Older [convoy](passy-convoy.md) samples lack a brake command. Always bright rear lights give no indication that a
car is slowing. Differencing displayed positions mixes smoothing,
receipt delays and corrections with actual motion.

# Idea

Publish the positive bounded brake input with each vehicle sample.
For legacy streams derive acceleration from two solver samples[^speed].
Keep the decision with each vehicle and pack it with its transform.
The [offline controller](island-traffic.md) can report waiting directly.

# Method

Read optional RoadSound field 6 on the [regional crossing](../modules/passy-drive.md).
A true command includes holding a stationary car. False releases
the lights even during deceleration. Only absence enables inference.

For legacy samples engage at acceleration ≤ −1 m/s². A matching entity with a fresh
active cue can hold it down to a deceleration of 0.35 m/s².
Accept the interval from receipt through strictly less than 500 ms.
Store the original receipt time. Reconstructing it by subtracting
500 from the deadline can round past the first frame. Duplicates
retain their original receipt time. Clear on invalid
pose, missing motor or departure. Repaint the municipal view at
the earliest active deadline even if traffic stops publishing.

Use the separate lead's Boolean uniform or the packed light
cluster's instance colour[^color]. White means idle and black
means slowing. Recover the authored vertex colour and scale its
linear RGB by 0.22 when idle on negative Z, positive Y vertices.
This selects the upper red panels on the current hatchback.

# Invariants

Keep headlights, lower reflectors, body colours and wheel animation
independent. Clear the municipal expiry timer on teardown.

# Cost

One Boolean for the separate lead and three floats per packed
car, up to 96 bytes. The field adds two bytes per vehicle sample. No additional mesh, light or draw.

# Failure modes

Legacy speed inference can mistake a collision for braking or
miss a hold. A stale stream extinguishes even a held cue. The cue cannot establish right of way. Lens selection
depends on the authored panel coordinates.

# Alternatives

A reliable transition stream would need separate late-join
and recovery handling. The volatile vehicle sample already
carries the solver tick and entity identity.

# Oracle

The [rear light test](../oracles/grenelle-route-geometry.md#rear-light-cues)
checks packed states, expiry, camera pixels and local yielding.

The [live municipal check](../oracles/paris-city-passy.md#regional-brake-observation)
compares decoded commands with actual packed colours and checks
rear pixels in the parked convoy.

# Reuse

Keep the tick rate with the speed source. Recheck lens membership
when changing the vehicle shape.

[^speed]: [Road motor observations](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-audio.js).
[^color]: Three.js [vertex colour chunk](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/color_vertex.glsl.js).
