---
type: Algorithm
title: Cygnes fixed sun casters
description: Keep the low sun shadow map stable across changes of visible island tree detail.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, vegetation]
sources:
  - id: layers
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js
    title: Three.js r187 WebGL shadow map
  - id: volume
    resource: https://github.com/mrdoob/three.js/blob/r187/src/lights/LightShadow.js
    title: Three.js r187 light shadow
generated: { by: "OpenAI/Codex", at: "2026-12-17T00:47:39Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A camera-dependent shadow map makes large patches of the path change brightness as nearby crowns gain detail.

# Idea

Use the stationary sun to select detailed casters once per activation. Separate the [visible selection](cygnes-grove.md) from the light using the shadow camera layers[^layers].

# Method

Retain the first eight trees in the ordinary scene. Copy the bank positions and the index prefix up to the first proxy. Exclude the visible bank with its proxies and the moving tree batch from casting. Place the copied bank and a second batch on layer 30, enabled on the light camera in addition to its original mask.

Update the sun and target world transforms before deriving its frustum[^volume]. Transform the source sphere by each of the 110 tree matrices and the parent world transform. Keep intersecting spheres. Submit this batch and the bank on the next shadow update. Restore the layer mask and hide both when leaving low sun.

# Invariants

A retained tree has the same instance transform in both batches. Walking changes neither the caster buffer nor the cached map. Layer 30 must remain invisible to the main and mirror cameras.

# Cost

One extra instanced draw per map refresh compared with the bank alone. Reserve 110 matrices and share tree geometry and material. Each selected tree costs 20,143 triangles on refresh. The bank copy stores positions and prefix indices.

# Failure modes

The fixed light volume covers only part of the island. Distant [crossed cards](cygnes-cards.md) may disagree with their detailed shadows. Moving lights, island transforms or animated branches would require a new invalidation strategy.

# Alternatives

Four staggered light updates per crossing reduce initial triangle count but introduce visible lighting steps. Proxy-only shadows keep solid silhouettes even near the camera.

# Oracle

The [fixed sun trial](../oracles/grenelle-route-geometry.md#fixed-sun-grove-trial-2026-12-17) compares the same camera positions with the four-update schedule.

# Reuse

Use only with static vegetation, a fixed directional light and an available layer. Keep the two batches in the same coordinate system.

[^layers]: Three.js [shadow rendering](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js).
[^volume]: Three.js [light frustum](https://github.com/mrdoob/three.js/blob/r187/src/lights/LightShadow.js).
