---
type: Algorithm
title: Indexed orthographic views
description: Reuse projected vertices or a shorter list of submitted corners while preserving edge, depth and material tests.
resource: https://github.com/smichea/osage/blob/main/crates/osage-props/src/impostor/bake.rs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, rasterisation, impostors, geometry]
sources:
  - id: sharing
    title: meshoptimizer, vertex cache optimisation
    resource: https://meshoptimizer.org/#vertex-cache-optimization
  - id: edges
    title: Fabian Giesen, Optimizing the basic rasterizer
    resource: https://fgiesen.wordpress.com/2013/02/10/optimizing-the-basic-rasterizer/
  - id: transfer
    title: fast-srgb8, byte conversion tables
    resource: https://docs.rs/fast-srgb8/latest/fast_srgb8/
  - id: study
    title: CPU views from indexed geometry, D-1283
    resource: https://github.com/smichea/osage/blob/main/research/30-indexed-views.md
generated: { by: "OpenAI/Codex", at: "2026-12-28T17:02:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Making side views for a distant object can cost more memory for the
expanded triangles than for all its pictures. The same corner can
be transformed and projected many times.

# Idea

Project the original vertices and visit their indices in submission
order.[^sharing] Exclude work only where it cannot change the
existing floating-point edge tests.[^edges]

# Method

1. Borrow positions, optional indices, tints, UVs and the readable
   RGBA base level. Validate attribute lengths against the largest
   index in a complete triple. Unindexed meshes use consecutive
   triples. Skip a malformed surface.
2. Place the points and project along the view axes. Fit a square
   to referenced points. Convert each projected point to the finer
   grid in place, keeping depth toward the viewer. If there are
   fewer submitted corners than positions through the last index,
   project just these corners in order. Retain the original indices
   for UV and colour interpolation.
3. For each face compute the signed double area. Skip degenerate
   faces. Use integer bounds unless a 1/32 pixel margin exceeds
   the estimated error at the edge. Then restrict the search to
   centres inside the padded box.[^study]
4. Compare the original three barycentric weights against zero.
   On a nearer sample, repeat the UV and look up linear intensity
   and alpha in a 256-entry table generated with Bevy.[^transfer]
   Multiply by the material and interpolated vertex tint. Apply
   the mask before writing depth and colour.
5. Apply depth darkening and resolve 2 × 2 samples per output
   texel with coverage weighting.

# Invariants

Only complete faces affect the fit. Both windings draw. The
first surviving face wins a depth tie. The result retains the
foot, horizontal offset and scale of the source model. The same
conversion applies to each colour byte as in the original loader.

# Cost

For one view the projected buffer length per piece is the lesser
of the vertex span through the highest reference and the number
of submitted corners. Keep two fine image buffers and the result.
Time includes the vertex and index passes and sample visits inside
candidate rectangles. Source textures and index buffers are shared.

# Failure modes

Unused points inside a dense span still cost work. The margin estimate
assumes the existing f32 operations and fixed fine grid. Extremely
thin triangles can admit a rounded hit outside their exact bounds.
A different grid or edge convention needs its own check. Compressed
or unavailable CPU texture bytes leave the base factor and tints.
The existing loader treats both supported RGBA byte formats as sRGB.

# Alternatives

Placing the vertices once for all views can save time at the cost of
retaining another buffer. Direct integer bounds avoid the error
estimate. Shading the final winners alone requires additional
sample state and still needs an early alpha test.

# Oracle

Unit tests exercise all byte inputs, repeats, vertex tints, masks,
ties, malformed indices, trailing and unreferenced vertices, reversed
winding and a rounded edge case. The [comparison](https://github.com/smichea/osage/blob/main/research/30-indexed-views.md)
checks real models before and after the [atlas](/algorithms/cutout-atlas.md)
is built.[^study]

# Reuse

The internal rasteriser prepares [tree cards](/algorithms/tree-cards.md)
in `osage-props`. It accepts triangle meshes with a placement and
material, independent of the model's species or origin.

[^sharing]: meshoptimizer, vertex cache optimisation
[^edges]: Giesen, Optimizing the basic rasterizer
[^transfer]: fast-srgb8
[^study]: D-1283 comparison and edge error estimate
