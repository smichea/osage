---
type: Module
title: Streamed Seine reflections
description: Share a filtered slope field and a borrowed daylight panorama across streamed river pages.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-water.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, streaming, water]
sources:
  - id: water
    resource: https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/Water.js
    title: Three.js r187 Water
  - id: checker
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-water.mjs
    title: River page seams and resource ownership
generated: { by: "OpenAI/Codex", at: "2026-12-20T01:44:49Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Reflect the [daylight sky](paris-city-daylight.md) in the Seine
during [municipal replay](paris-city-replay.md). Reuse the loaded
panorama and the existing [water triangles](../algorithms/paris-river-pages.md).

# Concepts

The detailed [river light](grenelle-river-light.md) uses a planar
mirror. The sky mode follows the drifting normal approach[^water]
but samples only the sky. All committed water meshes share a
material and the same replay clock.

# Architecture

Compute the surface point in projected world metres before applying
the [three-scale slope field](../algorithms/grenelle-river-slopes.md).
Reflect the eye ray around the slope normal and undo the rotation
of the sky dome. Map the direction to the sphere's longitude and
latitude. Clamp rays below the horizon to the horizon. Remove jumps
of one repeat from the horizontal texture gradients before sampling.
Blend the reflection with the darkened lit surface using the
detailed visit's Schlick approximation with 0.021 at normal incidence.

D-682 optionally renders a clipped view with the Three.js Reflector
on the first water draw above the common surface. Hide all water
pages and centre the dome on the reflected eye during this pass.
Share one 320 by 180 target across the pages. Perturb its projected
coordinates with the same slopes and fade to the sky at the border.

D-683 reuses the last successful target only when both camera
matrices (world and projection) and the atlas render revision match.
Call `bind(group, revision)` before each paint. Omit the revision
for dynamic scenes. Ripples only affect the final water shader.
Invalidate before writing to the target so a failed draw cannot
publish a partial reflection. The cache holds no scene meshes.

After context restoration call `invalidate()` before drawing.
The stored camera and revision cannot establish whether the
render target still contains pixels after a context loss.

# Interfaces

Cook an inventory with `--daylight`. Set `river=sky` or `river=mirror` in the
city replay query. Without a panorama the original water remains.
Focus the canvas and use the left or right arrow for a side view
and the up arrow to face forward.

# Invariants

Water time is the displayed tick times the recorded step. Reduced
motion fixes the slope phase at zero. Page replacement and seeking
do not start new clocks. Dispose of the cloned material and generated
slope texture with the replay. The daylight view owns the panorama.
On live visits equipped with [overcast light](../algorithms/paris-overcast.md),
borrow the second sky texture with the same UV gradients and
invalidate the mirrored view when cloud cover changes.

# Knowledge

Run `node visit/route/check-city-water.mjs "$INVENTORY"` in
worlds/ville-paris. The checker[^checker] covers the full extent of
the D-678 crossing, all 15 water pages and 270 shared positions.
It checks the slope bytes, light transform and resource disposal.

Set `OSAGE_RIVER_SKY=1` on the [grid browser test](paris-city-replay.md).
Use a new `OSAGE_RIVER_CAPTURE` path to retain the left view. Repeat
with only the capture variable for the flat control. At tick 11,910
a 107 by 10 strip below the railing had green-channel range 21
instead of zero. Restoring motion changed 865 of 1,070 pixels.
A repeated seek in each mode reproduced the strip exactly.

With `OSAGE_RIVER_MIRROR=1`, removing the Eiffel Tower only from
the reflected view changed 495 green samples in the same strip.
The test counted 55 passes over 55 paints and one shadow refresh.
The page checker also exercises cleanup after a failed pass.

# Reuse

Each water fragment adds three filtered slope samples and a sky
sample. The mipmapped slope texture costs 43,690 bytes. The first
shadowed D-678 frame retained 22 calls and 46,372 triangles in
both modes. D-681 forced water after the solid geometry. Its side
capture was identical but the local timing did not support changing
the default draw order.

# Limits

Sky mode misses all local silhouettes. Mirror mode only reflects
resident geometry and adds a render target and scene traversal.
The first frame rose to 33 calls and 86,446 triangles. The daylight
panorama has limited dynamic range in both modes.

[^water]: [Three.js Water](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/Water.js).
[^checker]: [River checks](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-water.mjs).
