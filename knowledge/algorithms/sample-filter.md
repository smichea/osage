---
type: Algorithm
title: Filtering triangles between samples
description: Skip static triangles whose projected intervals miss the pixel centres of a single-sample target.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sample-filter.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, geometry, reflections]
sources:
  - id: grid
    title: OpenGL ES 3.0.6 specification, chapter 3
    resource: https://registry.khronos.org/OpenGL/specs/es/3.0/es_spec_3.0.pdf
  - id: filter
    title: GPUOpen GeometryFX small primitive filtering
    resource: https://github.com/GPUOpen-Effects/GeometryFX
  - id: directions
    title: University of Freiburg, bounding volume hierarchies
    resource: https://cg.informatik.uni-freiburg.de/course_notes/sim_06_boundingVolumeHierarchies.pdf
  - id: lanes
    title: Sean Eron Anderson, Bit Twiddling Hacks
    resource: https://graphics.stanford.edu/~seander/bithacks.html#ZeroInWord
  - id: index
    title: Three.js r187 BufferGeometry
    resource: https://threejs.org/docs/pages/BufferGeometry.html#drawRange
generated: { by: "OpenAI/Codex", at: "2026-12-21T20:35:37Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A detailed tree can have thousands of triangles inside a
small reflection. A whole-object visibility test admits every
triangle when part of the tree is in view. Simplifying leaves
can change visible samples.

# Idea

For a single-sample target, a fragment centre lies at two
half-integer coordinates[^grid]. Start with the projected
bounding-box test[^filter]. Add two diagonal projections[^directions].
At every sample, both the sum and the difference of the
coordinates are integers.

# Method

Use the secondary scene's pre-render callback to get the actual
camera and updated matrices. Restrict selection to the requested
target, a full viewport up to 1024 × 1024 and a high-precision
perspective path. The depth row may be oblique. Require the
fourth projection row to be (0, 0, −1, 0) so clip w equals
negative view z. Bound the dot products using the maximum
absolute local coordinate and each model-view row. Skip poses
with a minimum w below two or a bound greater than three times
that minimum.

Use the projected sphere radius at its centre as a cost
estimate. Keep the source above one quarter of the square
root of its triangle count. Skipping this work can forgo
savings without removing visible geometry.

Project each vertex and add half a pixel to each coordinate.
The two axis labels and the two diagonal labels now all use
integer sample lines. Expand each projected value by 0.08 pixels
and each sum and difference by 0.16. Add 8192 before truncating.
The dot-product and lens bounds keep these values positive
and below 32767. Different endpoint labels flag a boundary.
Pack two labels into one word. A Boolean zero test[^lanes]
on two 16-bit halves identifies a direction in which all three
vertices share the same valid label. The whole convex triangle
then lies between adjacent sample lines on that axis.

Copy surviving triples in order. Retain the source on overflow.
Borrow the vertex attributes, set a bounded draw range[^index]
and upload the populated index prefix on change. Reuse the
last result, including overflow, for exactly equal matrices,
target dimensions and direction choices. Optionally [bound
motion](sample-motion.md) to reuse the list across small
matrix changes within the same target. Restore the original
scene callback and geometry in a finally block.

# Invariants

Leave the main camera, static shadows, material, transform and
source buffers unchanged. Require standard clip positions,
fixed geometry, unchanged attributes and a single synchronous
colour pass without nested rendering of those meshes. Restrict
the filter to the original source. A mesh already switched to
[reflection detail](reflection-detail.md) keeps that choice.

# Cost

One projection per vertex and a linear index scan per eligible
placement on a cache miss. Two temporary 32-bit words per
vertex are shared by all placements. Each visited placement
can allocate a 16-bit index buffer for 40% of its triangles.
The first upload includes the whole capacity. Repeated equal
projections skip compaction and uploads. The caller bypasses
the filter on an already cached reflection.

# Failure modes

The 0.08 allowance covers a 1/16-pixel snap with room for
projection error. This engineering margin needs testing on
other rasterizers. Multisampling, displaced positions, custom
sample locations and mesh mutation invalidate the assumptions.
CPU selection and streaming indices can outweigh the saved GPU
work. The density threshold is a heuristic from one tree.

# Alternatives

Keep the original buffers, use two directions only or simplify
the shared indices once. GeometryFX runs its filter in GPU
compute. The browser comparison reproduces the geometric
predicate on the CPU and measures the upload cost.

# Oracle

```sh
node --test crates/osage-hologram/web/sample-filter.test.mjs
python3 worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-samples "$LIVE/receipt.json"
```

Compare against scalar projected intervals and check cache,
fallback, failure and ownership. On the S6 graded manifest
`6a9de9a9…` and receipt `87ac026a…`, test display bytes, mirror
components, draw counts, index traffic, static shadow draws,
repeat and day restoration. See the [route measurements](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#filtering-small-triangles-in-a-reflection-d-1074).

# Reuse

Prepare `sampleFilter(source, meshes)` once per static model.
Pass `'motion'` as the third argument to reserve space for
changes of view, or `'fixed'` for a symmetric margin.
Wrap the fresh secondary draw with `draw(scene, target, render)`.
Pass false as the fourth argument for the two-axis baseline.
Call `dispose()` on teardown.

[^grid]: [Polygon point sampling](https://registry.khronos.org/OpenGL/specs/es/3.0/es_spec_3.0.pdf).
[^filter]: [GeometryFX](https://github.com/GPUOpen-Effects/GeometryFX).
[^directions]: [Fixed projection directions](https://cg.informatik.uni-freiburg.de/course_notes/sim_06_boundingVolumeHierarchies.pdf).
[^lanes]: [Testing for a zero subword](https://graphics.stanford.edu/~seander/bithacks.html#ZeroInWord).
[^index]: [BufferGeometry draw range](https://threejs.org/docs/pages/BufferGeometry.html#drawRange).
