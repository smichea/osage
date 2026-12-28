---
type: Algorithm
title: Fixed daylight shadows from streamed Passy blocks
description: Fit one orthographic depth map to the authored street projection and reuse it across municipal paints.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-weather.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, shadows]
sources:
  - id: shadow
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js
    title: Three.js r187 WebGL shadow map
  - id: textures
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLTextures.js
    title: Three.js r187 render target texture ownership
generated: { by: "OpenAI/Codex", at: "2026-12-20T02:31:57Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The twelve [illustrative blocks](../modules/grenelle-passy-blocks.md)
stand between the municipal sun and the pavement. The street receives
full daylight without a local shadow. The [bridge projection](paris-bridge-shadow.md)
already occupies the sun's shadow camera.

# Idea

The light is fixed. Fit a separate depth projection[^shadow] to the
street in light space. Borrow the complete static mesh including
corner returns, balconies and roofs. Moving vehicles receive the
cached shadow. Their [moving shadows](passy-car-sun.md) on the
road use separate analytic tests outside the static depth map.

# Method

Look from 300 m along the sun vector at the block origin. Set
camera up to the normalised cross product of that vector with the
first lot's horizontal axis. Bound all vertices in the resulting
frame. Pad by 1 m and extend the far plane by 50 m for receivers.
Draw the block double sided with colour writes disabled. Store
the world projection and the target's depth texture.

Reconstruct the receiver from the camera and view vector. Offset
85 mm along the normal. Leave samples outside the map lit. Compare
the four nearest depths with a bias of 0.0004 in depth units and
interpolate the four visibility values. Multiply direct diffuse and
direct specular only. Leave the hemisphere, lamp emission and
[road reflections](passy-avenue-film.md) independent.

# Invariants

One cast per visible block identity. Reuse across camera changes,
car motion and rain. Release both target attachments[^textures] on
removal, context loss and teardown. Restore the previous renderer
target. Invalidate the cached river view after a binding change.

# Cost

One 2048 × 512 target, nominally 5 MiB for R8 and 32-bit depth.
This is one quarter the samples of the square 2048 bridge map.
One vertex scan and one extra draw per admission. Four depth reads
per receiver fragment inside the projection. No new asset requests.

# Failure modes

Small details and the bias can detach thin shadows. The fixed light
must stay oblique to the street axis. Changing its direction requires
refitting. The receiver hook assumes one direct sun. Street furniture,
vehicles and pedestrians do not enter this map. The street uses
separate contact patches for tyres. In walker projection mode the
two static batches also receive [animated capsules](recovery-sun.md)
at the directional light hook, before this map multiplies direct light.

# Alternatives

The [moving street map](passy-sun.md) supports a rotating light.
An analytic wall plane would omit the junction returns and roof.
Triangle rays supply the offline reference for the static scene.

# Oracle

The [block shadow comparison](../oracles/paris-city-passy.md#block-sunlight)
checks both sun elevations, live geometry, ambient isolation and
texture release.

# Reuse

Recheck the fit and bias when changing the block layout. Install the
shader hook before first compilation and share one binding across
the live street materials.

[^shadow]: [Three.js WebGLShadowMap](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js).
[^textures]: [Three.js WebGLTextures](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLTextures.js).
