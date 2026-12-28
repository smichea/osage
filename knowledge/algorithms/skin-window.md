---
type: Algorithm
title: Trimming animated views
description: Reduce the area drawn around distant people while preserving the original pose and its perspective sampling.
resource: https://github.com/smichea/osage/blob/main/packages/client-three/src/skin-window.ts
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [animation, rendering, browser, performance]
sources:
  - id: packer
    title: libGDX PixmapPacker
    resource: https://raw.githubusercontent.com/libgdx/libgdx/master/gdx/src/com/badlogic/gdx/graphics/g2d/PixmapPacker.java
  - id: tight
    title: Unity sprite meshes
    resource: https://unity.com/blog/games/a-lightning-round-of-great-tips-for-2d-games
  - id: read
    title: WebGL blocking calls
    resource: https://developer.mozilla.org/en-US/docs/Web/API/WebGL_best_practices
  - id: renderer
    title: Three.js WebGLRenderer
    resource: https://threejs.org/docs/pages/WebGLRenderer.html
  - id: raster
    title: OpenGL ES 3.0.6 limits
    resource: https://registry.khronos.org/OpenGL/specs/es/3.0/es_spec_3.0.pdf#page=286
generated: { by: "OpenAI/Codex", at: "2026-12-20T17:56:16Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

Each [animated view](skin-impostors.md) occupies a square. A narrow
body can cover little of it. Rasterizing hundreds of squares spends
time on transparent edges even when lighting never reaches them.

# Idea

Trimming empty space with a retained offset[^packer] keeps the pivot
in place. Derive a rectangle per cell from posed vertices during
capture. Avoid blocking on a pixel transfer[^read]. Keep two triangles
per character. More complex silhouette meshes[^tight] could save
additional fragments at a higher geometry cost.

# Method

Use the CPU copy of the [pose data](skin-instances.md). Blend each
position at the instance's actual phase and transform it into the
capture frame. Take the union for all parts of that body. Convert XY
bounds to cell coordinates and extend them by 1.25 texels on each
side, clipped at the cell boundary. One texel covers the bilinear
footprint, with another quarter for rounding. A one-texel margin alone
missed part of one measured footprint.

Move the corners and their UVs in the same proportion in the plane's
local frame. The root and the axes used by [lighting](skin-lighting.md)
remain rigid. To control interpolation at small sizes, leave a quarter
texel inside the empty outer border. Align each corner to a sixteenth
of a framebuffer pixel[^raster] using the current viewport[^renderer].
For clip position p and rounded normalized device coordinates q, find
the point on the original plane where clip XY equals q times clip W.
For the two in-plane unit axes in clip space, subtract q times the W
component from the XY components. The resulting columns form a two by
two matrix. Solve with right-hand side q times p.w minus p.xy. Update
local position, UV and projection together before computing depth.

# Invariants

The atlas stays at its original resolution. Corners stay within their
cell. Unavailable poses cannot contribute bounds. Clipping and surface
depth use the adjusted projection. Hiding empty space has no effect on
actor identity, visibility decisions, commands or phase selection.

# Cost

For V vertices, H headings and F phases, preparation scans VHF
positions with no additional pose texture. Store 16 bytes per cell
and 16 bytes per instance for trimmed windows. Alignment adds work
per vertex. On the T1 walking fixture the rectangles covered 39.92%
of the square area. The measured alpha footprints needed 36.21%.

# Failure modes

Skip the correction on a singular projection, an adjustment larger
than half a texel or a result outside the cell. Tiny or edge-on cards,
shader precision and clipping can still change coverage. The bound
assumes linear skinning without displacement. Unused vertices can
increase it. Check the original and the aligned square separately
because the sample positions differ.

# Alternatives

Read back the entire atlas to find tighter alpha bounds when a CPU
image is needed anyway. Keep the original squares for short sessions
that cannot amortize preparation.

# Oracle

The [moving-image trial](../oracles/walking-crowd.md#trimming-and-resolution-20-december-2026)
checks all cell footprints, compares with aligned and original squares
and full geometry, and alternates the order of timed draws.

# Reuse

Set `trim: true` on a sheet or crowd to use the projected bounds.
`alignPixels` defaults to the trim setting. Enable it independently
for aligned squares. The hook needs the renderer's current viewport.

[^packer]: [libGDX PixmapPacker](https://raw.githubusercontent.com/libgdx/libgdx/master/gdx/src/com/badlogic/gdx/graphics/g2d/PixmapPacker.java).
[^tight]: [Unity sprite meshes](https://unity.com/blog/games/a-lightning-round-of-great-tips-for-2d-games).
[^read]: [WebGL blocking calls](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_best_practices).
[^renderer]: [Three.js WebGLRenderer](https://threejs.org/docs/pages/WebGLRenderer.html).
[^raster]: [OpenGL ES 3.0.6 limits](https://registry.khronos.org/OpenGL/specs/es/3.0/es_spec_3.0.pdf#page=286).
