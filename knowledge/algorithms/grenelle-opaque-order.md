---
type: Algorithm
title: Grenelle opaque draw order
description: Draw the reflective river after opaque land while retaining the sky as the first surface.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, depth]
sources:
  - id: sort
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLRenderLists.js
    title: Three.js r187 WebGL render list sorting
generated: { by: "OpenAI/Codex", at: "2026-12-21T17:19:14Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The river ran its wave, shadow and reflection shader over parts of the island subsequently drawn over it.

# Idea

Use the opaque render list's explicit order[^sort] to populate depth before drawing the water.

# Method

Keep the camera-following sky at order −1 and ordinary land at its original order. Give the opaque [Seine](../modules/grenelle-river-light.md) order one whenever its mirror is active (high and low sun, both night presets, daytime rain and regional weather). Restore its original order in plain day. The water material callback continues to submit a clipped mirror view when its cache is dirty.

# Invariants

Retain the same visible geometry, depth-writing river material, reflection cache and shadow map. Do not move transparent geometry into the opaque list.

# Cost

Ordering the opaque surfaces adds no draw. The optional [early depth pass](early-depth.md) adds one road draw between the sky and land when the road is in view. Hidden fragment work depends on depth rejection and the driver. Copying pixels around draws for diagnostics serializes the renderer.

# Failure modes

Render group precedence can override object order. Coplanar river and ground geometry can change appearance with order. The sky remains an overdraw cost.

# Alternatives

A depth prepass adds geometry submissions. Drawing the sky at the far plane after land can overwrite distant geometry with the same quantized depth.

# Oracle

The [first sunset trial](../oracles/grenelle-route-geometry.md#first-sunset-pass-trial-2026-12-17) compares changed RGB pixels around both draws and checks the final image at six camera positions.

# Reuse

Confirm opaque material classification, clear depth, depth function and group ordering before applying to another scene.

[^sort]: [Three.js render lists](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLRenderLists.js).
