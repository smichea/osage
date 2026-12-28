---
type: Algorithm
title: Projected cell size for static materials
description: Detect a draw whose grid detail has already faded from every visible triangle and reuse a lighter program for that view.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-view.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, procedural, textures, rendering, lod]
sources:
  - id: design
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1069--skip-unresolved-masonry-tint-per-colour-draw
    title: Skip unresolved masonry tint per colour draw
  - id: lod
    resource: https://threejs.org/docs/pages/LOD.html
    title: Three.js level of detail
  - id: material
    resource: https://threejs.org/docs/pages/Material.html
    title: Three.js material callbacks
  - id: ranges
    resource: https://docs.godotengine.org/en/stable/tutorials/3d/visibility_ranges.html
    title: Godot visibility ranges
generated: { by: "OpenAI/Codex", at: "2026-12-21T15:46:44Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

[Masonry tint](surface-masonry.md) fades to zero when either
screen derivative width reaches half a grid step per pixel.
The shader still has to decide that for every fragment.
Object distance alone loses oblique, magnified and long surfaces.

# Idea

Use the shorter of the two projected steps. If it is small
enough, the inverse mapping must have a large screen derivative
on at least one axis. Test a conservative upper bound for
the whole draw before selecting a program[^design]. Use a
separate hysteresis band[^lod][^ranges] per camera.

# Method

Invert each triangle's two by two grid coordinate differences
to get local vectors for one step on U and V. Record the largest
shorter length and the largest sum of lengths across triangles.
Multiply both by an upper bound on the model-view stretch.
The largest absolute row sum of the linear transform's Gram
matrix bounds its largest eigenvalue. Its square root includes
shear as well as scale and reflection.

Project the shorter length using the larger pixel focal length.
In perspective take the nearest depth of each visible sphere
and allow for the largest off-axis slope. Call the resulting
bound in pixels P, the scaled sum of lengths S and that depth d.
Use the maximum of P + S/d across the spheres. In orthographic
views the derivative is constant and P alone suffices.

To see the allowance, suppose both derivative widths are below
one half. Each neighbouring sample can move at most S/2 in
depth. For perspective-correct interpolation along a pixel
edge the analytic derivative at the first pixel equals the
finite difference times the first depth divided by the second.
The largest absolute row sum of the inverse screen Jacobian
is therefore below 0.5 / (1 − S/(2d)) when S < 2d. Applying
this inverse to the shorter projected column must recover a
unit vector. Consequently P must exceed 2 − S/d. Comparing
P + S/d with two accounts for the focal length already in P.
If S reaches 2d the test retains the detailed program anyway.

# Invariants

At 1.5 or below allow the filtered repeat. Keep that eligibility
through 1.75 on approach. Both thresholds leave room for
rounding and differences in derivative evaluation. The argument
uses finite differences from one pixel to its neighbours on
the same plane. It does not certify every GPU's derivative
precision, helper lanes or extremely large UV coordinates.

In the WebGL material callback[^material], use the current
viewport and camera, including reduced reflection targets.
The [projected area estimate](material-switch.md) can defer
the change to the cheaper program. Toggle one define and
invalidate the material only when the choice changes.
Keep both sets of uniforms available because
the renderer can restore a cached program with the most
recent uniform dictionary. Leave the geometry, draw count,
sampled texture chain and lighting controls unchanged.

# Cost

One linear scan of the triangles on installation. One test
per bounding sphere and a camera lookup per colour submission.
The area estimate can visit up to 64 additional groups when
considering the cheaper program.
Up to two programs per original combination of lights, targets
and shader options. Switching views can cost more than the
fragment work saved on a small patch. A single resolved region
retains the detailed program for the entire draw.

# Failure modes

A sphere that misses the lip of a wall can allow an early
switch. Stale bounds, unreported buffer edits or a vertex
shader moving the surface outside the bounds can do the same.
An oversized sphere can keep every view detailed. Check which
program actually ran even when output images match.

# Alternatives

Object distance ranges are cheaper when the detail has a
fixed viewing distance. The original fragment-only test
handles arbitrary wall deformation and avoids program changes.
Dividing a long wall into more draws would allow local
decisions at a higher submission cost.

# Oracle

Use the [long wall checks](../oracles/surface-budgets.md#long-walls).
Exercise an oblique patch where a one-pixel helper step changes
depth enough to defeat the unguarded estimate. Check program
selection, byte equality, warmed reuse and costs across views.

# Reuse

Pass a third argument `{geometry, bounds}` to
`useMasonryColour`. Supply local spheres covering every triangle
or omit them to use the geometry sphere. `surfaceCellView`
takes the geometry, number of cells per tile along each axis and
optional bounds. Its result is specific to the half-step test.

Use static triangles with continuous UV0 and an untransformed
map. Mark changes to attributes with `needsUpdate`. Changed
buffers, unsupported views, degenerate UVs, displacement maps
and instancing retain fragment filtering. Install without the
third argument on meshes with custom vertex deformation.

[^design]: [D-1069](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1069--skip-unresolved-masonry-tint-per-colour-draw).
[^lod]: [Three.js LOD](https://threejs.org/docs/pages/LOD.html).
[^material]: [Three.js Material](https://threejs.org/docs/pages/Material.html).
[^ranges]: [Godot visibility ranges](https://docs.godotengine.org/en/stable/tutorials/3d/visibility_ranges.html).
