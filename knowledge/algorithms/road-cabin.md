---
type: Algorithm
title: Tinted Passy cabin
description: Blend daylight panes over a closed cabin in the existing car batches.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-body.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, traffic]
sources:
  - id: renderer
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/WebGLRenderer.js
    title: Three.js r187 WebGLRenderer
generated: { by: "OpenAI/Codex", at: "2026-12-19T23:10:34Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [hatchback](road-body.md) has six opaque windows. Simply changing
opacity allows another vehicle to show through a shared batch in
an order that depends on the packed instances.

# Idea

Use the opaque pass[^renderer] to terminate rays through the near
pane at the seat, dashboard or inward face of the far wall. Keep
one transparent draw for all outward panes.

# Method

Reuse the four edges of the greenhouse. Split the inward sides at
the centre pillar. Close with a headliner and dark shelf. Nine tapered
boxes provide two front seat backs, the rear bench, four headrests,
the dashboard and its instrument hood. Append these faces to the
window trim. Blend the direct and reflected glass result at half
opacity over this opaque geometry. Back-face culling removes the
near liner and the opposite outward glass. Recess eight bevels
under the four roof edges and four pillars. These cover raster
samples between edges subdivided at different points.

# Invariants

Every interior face belongs to the cabin group. Hiding that group
also hides the panes. The no-dome path retains the opaque material
and original trim. Paint, wheel motion and contact shape stay fixed.

# Cost

Twenty liner triangles, sixteen bevel triangles and 108 furnishing
triangles add 144 per
daylight car, with 14 draws and 3,752 triangles per standalone
vehicle before adding the [scripted driver](road-driver.md). No new texture, render target or mesh. Transparent blending
adds fragment work.

# Failure modes

Opposite windows are opaque interior surfaces. There is no view
through to the opposite street, refraction or calibrated
transmission. Near-plane clipping inside a car can expose the liner.

# Alternatives

[Room mapping](passy-shops.md) can provide parallax with fewer
triangles but repeats object intersections at each pane fragment.
Physical transmission requires the renderer's transmission pass.

# Oracle

check-road-view.mjs casts 324 rays from pane triangles into the
cabin and verifies the front rest, rear bench and dashboard behind
their panes. check-road-glass.mjs reverses two overlapping instances
in every batch. Removing the opaque cabin changes 3,852 pixels with the driver retained and distinct [roof profiles](road-profiles.md) on
reversal. With the cabin installed zero pixels change. The
[daylight checks](../oracles/paris-city-passy.md#daylight-car-glazing)
also compare the opaque and tinted glass in three directions.

# Reuse

Keep the liner convex and matched to the window perimeter. Repeat
the packing reversal test after changing a pillar or glass slope.

[^renderer]: Three.js [WebGLRenderer](https://github.com/mrdoob/three.js/blob/r187/src/renderers/WebGLRenderer.js).
