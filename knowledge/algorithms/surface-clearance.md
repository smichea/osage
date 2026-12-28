---
type: Algorithm
title: Clearance between static render surfaces
description: Measure the vertical gap over projected triangle intersections in a loaded scene.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/surface-clearance.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, geometry, validation]
sources:
  - id: clip
    title: Sutherland and Hodgman, Reentrant polygon clipping, 1974
    resource: https://doi.org/10.1145/360767.360802
  - id: archive
    title: S6 approach and terrain checks
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-s6-city.py
  - id: test
    title: Signed gap controls
    resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/surface-clearance.test.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-22T05:54:34Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A source and its camera recording can agree while every comparison
hides the same surface. A ray through one pixel samples only one
point. An obstruction elsewhere can survive a set of such probes.

# Idea

Measure the order of two static surfaces over all their shared
footprints. Use the existing affine height comparison[^archive]
on the world-space triangles the renderer actually loaded.

# Method

Extract the active geometry with the [sky layer](sky-visibility.md).
For each pair, form three vertical planes through the edges of the
first triangle. Orient each plane toward the opposite vertex.
Evaluate its signed side using the XZ cross product relative to
one edge endpoint. The two stored endpoints give zero exactly
at ordinary local scales. This avoids subtracting two rounded
absolute plane values when patches share an edge.
Clip the second triangle against each half-space[^clip] with
the [reflection window's clipper](reflection-window.md). Keep
all three coordinates of the intersections.

Sum the signed areas of a triangle fan in XZ and take the absolute
value. Ignore inputs and intersections with projected area at or
below the chosen threshold. For each remaining corner p, take a
point a on the first triangle and its unnormalised normal n.
The gap is dot(a − p, n) / n.y. The difference of the two heights
is affine over this polygon. Its extrema occur at polygon vertices,
including intersections that were vertices of neither input triangle.

# Invariants

A positive minimum places the first surface above the second.
Reversing the winding preserves the gap. Swapping the inputs
negates and exchanges the bounds up to rounding. Vertical faces,
edge contacts and isolated points contribute no area. An empty
comparison returns null.

# Cost

For U upper and L lower triangles, test up to U × L pairs.
Checking disjoint interiors adds up to U(U−1)/2 + L(L−1)/2
comparisons. Hold both sets of faces and two six-corner buffers.
This offline check for selected surfaces adds no rendering passes.

# Failure modes

Use local metric coordinates with Y up. Floating-point clipping
near degenerate projections can give unreliable heights. A
positive area threshold may hide thin slivers. The reported
`pairArea` counts overlapping layers separately. It equals the
union area only if triangle interiors within each input are
disjoint in plan. Retain the archive union, shoreline and
turnaround checks[^archive]. This measures mesh coordinates
and cannot predict fragment discards or shader deformation.

# Alternatives

Use the archive polygon operations for full coverage and holes.
Use pixel readback for the final appearance or a camera ray
to identify the object masking a known pixel.

# Oracle

Test sloped crossings with six new corners, both windings,
a high vertex outside the shared patch, transformed indexed
geometry and the multiple-layer case[^test]. Translate a shared
decimal edge, keep a genuine thin overlap and replace a missing
half with a duplicate. The [moving
viaduct trial](../oracles/viaduct-motion.md) compares a flat
negative control with the graded scene.

# Reuse

Call `surfaceClearance(upper, lower, {minArea})` with flattened
world-space XYZ triples, three vertices per triangle. The
optional threshold defaults to zero square metres. Test the
returned `minimum`, `maximum`, `pairArea` and `pairs` against
the requirements of the scene being evaluated. Set
`requireDisjoint: true` to reject projected overlaps above the
same threshold within either set before measuring the gap.

[^archive]: The archived approach uses Shapely intersections and an affine height function.
[^clip]: Clip successively against the boundaries of a convex polygon.
[^test]: Run `node --test crates/osage-hologram/web/surface-clearance.test.mjs`.
