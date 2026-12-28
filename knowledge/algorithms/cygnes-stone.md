---
type: Algorithm
title: Cygnes stone courses
description: Project a shared staggered masonry tile onto the island approach and its retaining walls.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, materials]
sources:
  - id: bump
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/bumpmap_pars_fragment.glsl.js
    title: Three.js r187 bump map shader
generated: { by: "OpenAI/Codex", at: "2026-12-18T00:43:44Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Plain fills obscure the scale of the incline. The bridge grain projection would collapse on the vertical walls.

# Idea

Project one repeating tile in two frames. Use the same linear signal for colour variation and the Three.js height gradient[^bump].

# Method

Seed the bridge linear congruential generator with 127. Assign a reflectance to each of 64 stones. Shift alternate rows by half a stone, compute distance to the nearest joint in a two-to-one cell, jitter the edge and add fine grain. Store warm RGB and opaque alpha. Use a 4 by 2.4 m horizontal tile aligned to the approach. Vertical faces repeat every 5.2 m along the wall and every 1.92 m in height. Turn the projection across the path on end faces and [stair risers](cygnes-stairs.md). Use trilinear filtering and at most 4× anisotropy.

For the [island retaining wall](../oracles/grenelle-route-geometry.md#island-retaining-wall), follow the clockwise top of the cooked wall after the triangulated cap. Divide the sum of neighbouring outward normals by its projection onto the outgoing normal. This preserves perpendicular distance on both sides of each corner. Reject disconnected outlines, short edges (≤2 m) and joins longer than 3.2 offsets, following the [Clipper2 miter limit](https://angusj.com/clipper2/Docs/Units/Clipper.Offset/Classes/ClipperOffset/Properties/MiterLimit.htm) principle. Unlike a general polygon offset, this only handles the pinned ring.

Sweep ten strips through each section with independent face normals. The bevelled top rises 85 mm and extends from 8 mm inside the turf to 310 mm outside. The facing stands 42 mm off the wall. Darken the last courses towards the nominal water level 1.23 m below the turf. Round each span to whole stones near 650 mm wide.

# Invariants

[Parapet lanterns](../modules/cygnes-lanterns.md) reuse both stone finishes in the night presets.

The approach, access walls and island rim share the map. Retain the same tile in all six presets. Clone geometry and materials, keep positions and contact intact, restore on exit and dispose the shared map once.

# Cost

One 512-square RGBA8 tile, 1,398,100 bytes with all mip levels, plus the 1 MiB CPU array. Cloned meshes add two UV floats per vertex. One colour and three bump lookups per fragment. The rim adds 1,480 vertices and 740 indexed triangles in one draw. Draw count alone does not measure GPU time.

# Failure modes

The height shares the stone tone and has no physical depth. The repeated joints and fixed approach orientation can become visible on the longer path. The surface classification assumes the pinned unrotated GLB.

# Alternatives

Separate height and colour would decouple rough edges from tone. Individual blocks would add silhouettes and geometry.

# Oracle

The [masonry comparison](../oracles/grenelle-route-geometry.md#island-masonry-2026-12-17) tests both landings and the lateral view.

# Reuse

Use the island access variant. Select the [low sun preview](../modules/grenelle-daylight.md) for cast shadows. Refit the axes for another bridge.

[^bump]: Three.js [bump shader at r187](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/bumpmap_pars_fragment.glsl.js).

## Weather comparison

The D-373 combined visit exposed an exception in roadSun before
the island finishes could load. Check the corrected sun presets
first. Compare the shared Three.js bump tile above against the
plain day, night and rain surfaces at the same camera. Reuse the
[Passy weather](../modules/grenelle-passy-weather.md) approach to
separate wet colour and roughness from the base map. The island spans
over 700 m. Give it its own shelter grid to preserve the passage
resolution. Require one tile across conditions, stable mesh positions,
reversible wetness and no error while cycling all six presets.

The [rim rain trial](../oracles/grenelle-route-geometry.md#island-rim-in-rain)
extends the island grid to the facing. Exposed stone interpolates from
roughness 0.86 to 0.28 and loses up to 37% of its linear tint. The deck
shelters the rim through the existing directional depth comparisons.
Keep the dry material for restoration and disposal even if the visit
ends in rain. The vertex stain at river level persists through drying.
