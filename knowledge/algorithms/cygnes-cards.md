---
type: Algorithm
title: Cygnes distant tree cards
description: Rasterise the local bank tree into three crossed views for the island path.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes-cards.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, vegetation]
sources:
  - id: cards
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/tree-cards.md
    title: Osage kart tree cards
generated: { by: "OpenAI/Codex", at: "2026-12-21T22:29:55Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Solid distant crowns on the island form a row of polygons. Repeating the detailed bank tree at all 110 sites would submit over two million triangles per view.

# Idea

Adapt the [kart cards](tree-cards.md)[^cards] to the vertex-coloured island model. Keep the existing bank draw and the [moving grove](cygnes-grove.md) selection.

# Method

Project the indexed bank tree at three azimuths 60 degrees apart. Fit the width and height independently with a four-sample border on each side. At 512 × 512 sample centres keep the nearest barycentric interpolation of linear vertex colour. Average each 2 × 2 block including zeros for uncovered samples. Store premultiplied RGB and coverage in three 256 × 256 RGBA8 array layers. Generate hardware mipmaps.

For each proxy reuse twelve private vertices of the cloned bank. Put each image on a vertical plane through the local trunk axis with the original asymmetric bounds. Use the same rotation, scale and translation as the detailed instance. A byte selects the texture layer, reserving zero for the original bank. Apply a positive half-level mip bias. Reject samples below half coverage and divide surviving RGB by coverage. Orient normals upward and outward on both faces. Use a smooth green-minus-red weight from 0 to 0.06 to scale wood and foliage albedo between 0.38 and 0.72 under low sun. Suppress the direct specular term on these planes because their smooth normals otherwise produce broad highlights across the crown.

# Invariants

The city bundle without island access also has an optional
[packed replacement](indexed-replacement.md) for the solar
passes. Derive the same roots without requesting a walk surface.
Zero UVs and layer zero on the retained prefix keep the original
bank colour. The original ground casts the fixed shadow while
its replacement child receives light in the main and mirror
passes. The day view uses the original mesh again.

Retain the bank prefix and the source geometry. All three planes intersect at the trunk and share one transition slot. The foot and tip of the unpadded image agree with the detailed model to 1 mm on the pinned fixtures. The [light pass](cygnes-casters.md) uses the source tree independently.

# Cost

The [upstream planting](eiffel-bank-trees.md) shares the same raster and shader with the island grove across weather changes. Its static geometry has a separate draw.

Three projections of 20,143 triangles on [bank preparation, selector intent or activation](cygnes-crown-preparation.md). The texture requires 786,432 base bytes and 1,048,572 bytes with all mip levels. Six triangles per proxy and one layer byte per vertex. Crossing planes increase fragment overdraw.

# Failure modes

Repeated branches overlap, especially around the trunk. Planes thin out overhead and ordinary mipmaps can lose sparse leaves. The colour heuristic assumes this particular model. Synchronous rasterisation can stall activation.

# Alternatives

The kart pipeline bakes coverage-preserving mipmaps. Solid crowns require no rasterisation. Camera-facing billboards rotate during the walk.

# Oracle

The [distant crown trial](../oracles/grenelle-route-geometry.md#distant-crown-trial-2026-12-17) compares eight isolated trees under low sun with full geometry.

# Reuse

The three projections use the same indexed rasteriser as the
[directional comparison](foliage-views.md). The latter uses a
single rotating surface and a separate twelve-view atlas. Keep
the crossed projection entry point for existing callers and
byte comparisons.

Requires an indexed, vertex-coloured tree, a double-sided bank and WebGL2 texture arrays. Rewriting the clone in place also needs private proxy vertices. The packed option generates its own vertices.

[^cards]: [Tree cards](tree-cards.md).
