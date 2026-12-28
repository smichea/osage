---
type: Algorithm
title: Raster bounds for a planar reflection
description: Restrict a mirror to the texels a finite horizontal surface can sample as its waves move.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/reflection-window.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, water, reflections]
sources:
  - id: grid
    title: Johanson, Real-time water rendering, 2004
    resource: https://fileadmin.cs.lth.se/graphics/theses/projects/projgrid/projgrid-lq.pdf
  - id: clip
    title: Sutherland and Hodgman, Reentrant polygon clipping, 1974
    resource: https://doi.org/10.1145/360767.360802
  - id: mirror
    title: Three.js r187 Reflector
    resource: https://threejs.org/docs/pages/Reflector.html
  - id: target
    title: Three.js RenderTarget
    resource: https://threejs.org/docs/pages/RenderTarget.html
  - id: precision
    title: Physically Based Rendering 4e, Managing Rounding Error
    resource: https://www.pbr-book.org/4ed/Shapes/Managing_Rounding_Error
generated: { by: "OpenAI/Codex", at: "2026-12-22T05:54:34Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A planar reflection can shade a whole second view when only
a strip of the water is visible. The surface may read beyond
that strip as waves move between mirror updates.

# Idea

Bound the useful range of the projected water[^grid]. Include
the maximum displacement of its texture lookup. Keep the
original resolution and projection. Apply a scissor to the
mirror target alone[^target].

# Method

Work in local metres for an indexed receiver at Y zero with
a fixed translation. Bring the six frustum planes into that
space. For perspective, allow the greater of 1 cm and
`3e (reach + distance)`, where e = 2⁻²⁰, reach is the largest
local |x| + |z| and distance is the local eye distance from
the origin. The far clip compares nearly equal slopes. For
near n and far f, set g = e(f + n)/(2n) and expand the far
plane by the greater of f(g + e)/(1 − g) and gS + ef, with
S equal to reach plus eye distance. When a triangle crosses
behind the eye, the absolute depths of its original vertices
can greatly exceed the interpolated depth at the far clip.
Defer to the ordinary
draw if the eye is unresolved or g reaches one.

Encode each vertex's outside planes in six bits. A bit shared
by all three vertices rejects a triangle. Clip against the
union of their outside planes[^clip]. Copy inside vertices.
When signed distances a and b have opposite signs, insert
the edge point at fraction a / (a − b) before its endpoint.
Do the perspective divide only after clipping.

Accumulate the 2D bounds in normalised device coordinates.
On the plane the reflected view reverses the camera's right
axis and preserves view height and depth. The renderer reverses
the horizontal lens offset too[^mirror]. The oblique near
plane changes projected depth only. The mirror coordinates
of a projected point (x,y) are ((1 − x)/2, (1 + y)/2).
The lower left is the origin.

The GPU uploads a separate biased texture transform. Bound
the absolute products[^precision] of the homogeneous rows
W−X, W+Y and W over the original triangle. Scale each sum
by e and include the permitted residual height below 10⁻⁷ m.
Call these allowances a, b and c. For a clipped corner with
depth W, expand x by (a + |1−x|c)/(W−c) and y by
(b + |1+y|c)/(W−c). Use the full mirror if W−c is nonpositive.

Expand independently by the maximum horizontal and vertical
lookup offsets, round out to target pixels and add two texels
for bilinear reads and arithmetic. Clamp to the target.
Use a zero-area rectangle if no triangle survives. Restore
the previous target rectangle and enable flag on exit.

# Invariants

The caller supplies offsets valid through the next refresh.
For the [river](../modules/grenelle-river-light.md), the three
filtered slopes have positive weights summing to one. Each
component lies within ±0.625. Set r = 0.625 × √2. Horizontal
displacement is at most 0.085r. The vertical term combines
the dot products with the view up vector and a unit eye ray.
Use 0.2r × (1 + length(up.xz)). Invalidate that restricted
sample before switching to impacts or shifted reuse.
Keep the viewport, draw list, light, clock and cache phase.

# Cost

Preparation retains one local point and one byte per vertex.
A refresh tests six planes per point and visits the index list
once. Each surviving triangle needs three row bounds and two
extra divisions per clipped vertex. Two scratch polygons hold
nine corners each. No additional
GPU storage, upload or draw. The scissor alone still submits
geometry when the rectangle is empty. The optional
[receiver visibility test](receiver-visibility.md) can skip
the whole pass before the scissor is needed.
Cap preparation at 12,288 vertices and 4,096 triangles to
bound CPU work. This starting limit needs device calibration.

# Failure modes

Limited to static horizontal receivers, a rigid perspective
eye above the surface and a single WebGL view. Use local
coordinates within 10 km, near distance at least 5 cm, finite
far distance, unmodified vertices and a clamped, non-mipmapped
mirror. Check the numerical margin again at other scales or
extreme fields of view. The allowance assumes standard highp
transforms and does not bound arbitrary driver interpolation.
A shader that displaces the mesh,
reads outside the supplied bounds or reuses unrelated views
can sample stale texels. Unsupported input or a pre-existing
scissor retains the caller's draw.

# Alternatives

The complete mirror is the image reference. A horizon bound
takes constant work for an upright view. It includes the full
width even when a bank removes most of the water. Compare both
bounds on the same poses. [Per-view geometry](reflection-detail.md)
reduces vertex work independently.

# Oracle

```sh
node --test crates/osage-hologram/web/reflection-window.test.mjs
python3 worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-window "$LIVE/receipt.json"
```

Use the S6 graded manifest `6a9de9a9…` and receipt `87ac026a…`.
Disable the receiver visibility refinement to isolate the
scissor. Check a shifted lens and roll against the actual mirror matrix.
Cast 1,200 screen rays per heading through a 48-step turn with
near and far planes intersecting the receiver. Check reflected
half floats inside the box, untouched sentinel
outside, exact displayed bytes at two wave times and an intentional
corruption control. At 8,192 m, paint stale texels red, clear
the computed window green and read through the real reflected
projection. Compare a near distance of 5 cm with 10 m at
the far clip. Compare submissions, camera changes, cache
transitions, CPU and fenced mirror times for full, horizon and
finite receiver draws in the
[results](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#raster-bounds-for-water-d-1071).

# Reuse

The [surface clearance check](surface-clearance.md) also uses
`clipPolygon(input, count, output, plane)`. Supply distinct
arrays of three-dimensional vectors and reserve one extra
corner per plane. The result is the number of retained corners
in the closed positive half-space. Stop at an empty polygon.

Call `reflectionWindow(mesh)` after updating its world matrix.
A null result means no optimisation. Otherwise call the
returned function with camera, render target, two non-negative
UV limits and the synchronous mirror draw. Refresh after changing
the eye, projection or permitted displacement. Rebuild when
replacing the receiver. The example uses `reflection-window=auto`.

[^grid]: [Projected grid and range matrix](https://fileadmin.cs.lth.se/graphics/theses/projects/projgrid/projgrid-lq.pdf#page=19).
[^clip]: [Reentrant polygon clipping](https://doi.org/10.1145/360767.360802).
[^mirror]: [Three.js Reflector](https://threejs.org/docs/pages/Reflector.html).
[^target]: [Three.js RenderTarget](https://threejs.org/docs/pages/RenderTarget.html#scissor).
[^precision]: [Bounding floating-point error](https://www.pbr-book.org/4ed/Shapes/Managing_Rounding_Error).
