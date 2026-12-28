---
type: Algorithm
title: Filtering dated bark one row at a time
description: Reduce linear-light colour, tangent normals and roughness after applying the individual stem history.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/stem-surface.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, rendering, procedural, textures, materials]
sources:
  - id: area
    title: Osage native material filtering for odd dimensions
    resource: https://github.com/smichea/osage/blob/main/crates/osage-content/src/material.rs
  - id: textures
    title: Three.js r187 WebGL texture upload
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLTextures.js
  - id: shading
    title: Three.js r187 normal map shading
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/normal_fragment_maps.glsl.js
generated: { by: "OpenAI/Codex", at: "2026-12-27T05:40:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

One [distant tree](tree-level.md) has three square branch maps and
three rectangular trunk maps. Driver mip generation retains the
original base texture.[^textures] Reducing the input tile before the
individual chart is painted can shift grain and lose small marks.

# Idea

Generate the original chart in horizontal strips one row high. Apply
the foot pattern and dated events before averaging. A row is enough
to preserve the source sampling grid and avoid the complete temporary
trunk chart.

# Method

1. Keep the original [periodic bark](bark.md) and the metric chart
   coordinates from [tree assembly](tree-assembly.md). Validate the
   history and record each admitted event's row span, circumference,
   age factor and seed phase.
2. At mip k, put s = 2ᵏ, w = W/s and h = floor(H/s). The input
   width W is a power of two. For each of H source rows, copy
   warped samples and apply all overlapping wounds in author order.
   The seam wraps before the filter sees the texels.
3. Source row y spans [yh, (y+1)h) and output row r spans
   [rH, (r+1)H) in common integer units. Use the overlap as weight.
   A source row can contribute to two successive output rows.
   Sum s adjacent columns per output column. Each completed
   footprint has weight sH. This extends [odd-size area filtering](texture-mip-area.md)
   to a single direct reduction.[^area]
4. Average decoded sRGB in linear light and encode back to bytes.
   Subtract 127.5 from each normal channel, sum the vectors, then
   normalise and encode. Use positive Z if the sum vanishes. Three
   normalises again after sampling.[^shading] Average linear green
   roughness into all three channels and keep alpha at 255.
5. Apply the same area filter to the original branch tile. At
   level zero reuse that tile and write the full chart directly.

# Invariants

Every row contributes even for odd heights. Distance detail changes
neither the seed nor the event timeline, UVs or mesh. A future wound
leaves the selected date untouched. Covered texels depend on the
filter footprint. The original periodic tile remains unchanged.

# Cost

Output storage is 12wh bytes per set of three RGBA8 maps before
driver-generated mips. A reduced stem uses 12W bytes of source row,
4W bytes of warp and 56w bytes of sums. A shared lookup table uses
2,048 bytes. These counts exclude the original periodic tile, event
metadata and runtime overhead. The generator still visits the
original samples and adds filtering cost.

# Failure modes

Fine fissures and small marks merge with neighbouring texels.
Linear filtering of colour and roughness with normal renormalisation
does not reproduce arbitrary driver mip generation or specular
variance. This is a static choice. Rebuild before close inspection.
Keep synchronous generation away from interactive frames.

# Alternatives

The [material pyramid](surface-pyramid.md) balances values in square
tiles. Full chart generation followed by resampling is a simple
reference at the cost of the temporary source. The [surface stream](surface-stream.md)
serves applications that need progressive refinement.

# Oracle

Run `node --test crates/osage-procedural/web/stem-surface.test.mjs assets/procedural/trees/web/tree.test.mjs tools/asset-studio/trees/glb.test.mjs`.
Compare independent area intersections on a 391-row chart, a
seam-crossing wound, a mark at the last row, the same birch over
time, normal length, black and white stripes and both GLB encodings.
The [D-1268 review](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md)
includes WebGL transfer bytes and image differences.

# Reuse

Set `band.textureMip` to an integer from 0 to 3 in `treeLevel`.
Omission keeps the original maps. The [export](tree-export.md)
records nonzero levels in the reduction metadata. For another
asset, pass the full source tile to both `stemSurface` with
`textureMip` in its options and `barkMip(tile, textureMip)`.
The [cell planner](bark-budget.md) uses the same `stemRows` function
to price each mip before the source tile exists.

[^area]: Native material filtering and treatment of tangent vectors.
[^textures]: Three.js r187 uploads base data before driver mip generation.
[^shading]: Three.js r187 tangent-space normal map fragment code.
