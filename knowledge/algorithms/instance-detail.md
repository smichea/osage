---
type: Algorithm
title: Repeated geometry per camera
description: Choose a mesh per static placement and camera while retaining one batch and a fixed shadow profile.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/instance-detail.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, geometry, lod]
sources:
  - id: batch
    title: Three.js r187 BatchedMesh
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/BatchedMesh.js
  - id: lod
    title: Three.js LOD and hysteresis
    resource: https://threejs.org/docs/pages/LOD.html
  - id: pixel
    title: Godot mesh level of detail
    resource: https://docs.godotengine.org/en/stable/tutorials/3d/mesh_lod.html
  - id: proxy
    title: Meshoptimizer simplification with attributes
    resource: https://meshoptimizer.org/
  - id: distance
    title: Meshoptimizer screen-space selection using the nearest point of a sphere
    resource: https://github.com/zeux/meshoptimizer/blob/master/README.md#simplification
  - id: window
    title: Three.js perspective camera and view offset
    resource: https://threejs.org/docs/pages/PerspectiveCamera.html
generated: { by: "OpenAI/Codex", at: "2026-12-25T22:07:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A single instanced draw can submit every detail of an entire street
when one near object is visible. A separate distance switch per
placement can multiply submissions. A reflected view has a different
eye and often a much smaller pixel budget.

# Idea

Use the per-instance geometry slot in Three.js[^batch]. Choose the
coarsest acceptable profile by the projected size of its missing
features[^pixel]. Keep hysteresis[^lod] separate across cameras.

# Method

Union the bounding spheres of all variants. Transform the union at
each static placement and union the results for whole-batch culling.
Before each colour draw, read the current viewport dimensions W, H.
For a perspective view let f be half the larger of W times the absolute
horizontal projection scale and H times the vertical scale. In view
space take the sphere centre (x,y,z), radius r and depth d = −z − r.
For d beyond the near plane estimate pixels per metre as

```text
f / d × sqrt(1 + ((sqrt(x² + y²) + r) / d)²)
```

This is the default `view` setting. For a turn with fixed eye, use
`radial` to replace d with world distance to the centre minus r and
use f/d directly[^distance]. Both the centre and eye come from world
matrices to keep camera rotation out of the computation. A third
option, `mean`, multiplies f/d by tan(a)/a. Compute a as the arctangent
of the reciprocal absolute horizontal projection scale. For evenly
distributed bearings between −a and a this factor is the mean of
sec²(bearing), the derivative of the horizontal perspective mapping.
For a shifted lens the tangent interval starts at p[8]/p[0] − s
and spans 2s where s = 1/abs(p[0]). With a declared subview[^window]
extend the interval to the full picture. Subtract the tangent
span times the horizontal offset divided by tile width from the
start and multiply the span by full width divided by tile width.
For the resulting edges l and r the factor is
(r − l) / atan2(r − l, 1 + lr). Keep the focal length in viewport
pixels. This shares the mean across tiles at equal pixel density.
It gives more weight to edge magnification than the
[mean depth estimate](grenelle-bridge-trees.md#fixed-eye-turns).

For orthographic views use f directly. Keep the source mesh for
unsupported cameras or a selected distance within the near plane.
Multiply by the largest
placement and parent scales and each missing feature size. Starting
at the original mesh, advance until the next level exceeds the pixel
budget. The exit ratio `retention` for a level already accepted
in that camera defaults to 1.15 and can be any finite number ≥ 1.
Set changed slots before Three.js culls individual instances. Select
one fixed level for depth submissions without writing camera histories.

Two optional rules use the previous valid projected densities
in this camera. Each is the viewport dimension times the absolute
projection scale on that axis, before the mean-angle adjustment.
Let x and y be the previous densities divided by the current ones.
On the first draw both ratios are one.

* With `holdOnResize`, divide the entry budget for a new omission
  by max(1, min(x, y)). A single uniform dip must satisfy the
  preceding density at the current pose as well.
* With `refreshOnGrowth`, multiply the exit ratio by min(1, max(x, y))
  and clamp the result to at least one. At 1.15× growth on both
  axes with the default band this matches a fresh selector.

Store the current densities for the next draw. Unequal tiles of
the same image retain the same densities. Zoom changes them.
Both rules default to false.

An alternative to the one-draw hold is a finite `densityStep`
greater than one. Its default is infinity, which disables it.
Keep a reference F for each camera. On a valid colour submission
set F to max(f, previous F / densityStep), starting at f. Use the
effective f after the mean factor and reduce the entry threshold
by the ratio f / F. This follows an increase immediately once f
reaches F. Exits still use the current density and pose. A full
refresh on growth also clears the reference, even if a partial
rebound would otherwise leave F above f. The one-draw hold and
the finite step are mutually exclusive.

Alternatively use [pose retention](pose-retention.md) to
preserve motion across grids. Clamp one effective distance
per placement before testing the current focal length.
This option defaults to false and excludes `holdOnResize`
and `refreshOnGrowth`. With a finite `densityStep`, read the
retained distance at F instead of f. Any increase in f
resets F to f on this path. The step leaves the distance
history unchanged.

For an image assembled over several draws, pass the same
[`presentation`](pose-retention.md#reuse) to matching pose
batches. Its projection must match. It steps the full source
lens once per presentation and excludes a local finite step.

# Invariants

Every placement has one geometry per pass. The material and local
coordinate system agree across variants. Neither distance to the
main eye nor earlier depth selection controls the mirror. None of the
selection changes contact geometry or simulation time.
The two distance settings keep every level on pure rotations with
unchanged field of view, viewport, eye and placements.

# Cost

For N placements and L levels, each draw tests at most N × (L − 1)
thresholds. Each live camera keeps N bytes of history for up to
256 levels and 4N bytes for more, or 8N bytes with pose
retention, plus at most three numbers per camera. The batch
copies the vertex and index streams once per level. Without WebGL
multi-draw, use a single instanced mesh of the fixed shadow level.
The mean factor costs one arctangent per batch and perspective view.

# Failure modes

The hold lasts a single colour submission. Two successive low
draws can drop a profile. Repeated recovery after such drops can
increase switching, including in an orthographic approach. Rapid
alternation can keep more triangles than a reduced view needs.
The local step is per colour submission. Without a shared
presentation two tiles on the same camera can consume two
steps. Neither rule can bound a group
of equal-size replacements or their visible area. A smaller peak
in switches can still affect more pixels in a single draw.
A single camera reused for different targets shares one history.

A feature size estimates visual relevance. It cannot certify an
image bound. Hysteresis reduces repeated switching but a jump is
possible. The camera must carry its own identity. Use static,
non-sheared transforms and opaque indexed meshes with matching
attributes. Rebuild after changing placements or vertex data.
The distance estimates assume a rigid camera. Their thresholds can
understate error near a corner. The mean ignores vertical position
and the actual distribution of objects. Different histories or
pixel densities can still change detail across a tiled view.
An array camera supplied as a single view retains full detail.
Separate eye cameras each have their own history. There is no
guarantee that both eyes select the same geometry.

# Alternatives

Use a single instanced profile for distant groups. Use attribute-aware
edge collapses[^proxy] for arbitrary geometry. A separate
[mirror-only method](reflection-detail.md) retains the source
elsewhere and can share unchanged vertex streams.

# Oracle

The unit tests move through both thresholds in both directions, then
interleave a mirror and a shadow update. They exercise parent scale,
off-axis position, orthographic and array cameras, a depth draw
without a colour viewport, level 256 and the fixed fallback.
Check both thresholds of shifted lenses and their unequal tiles
against numerical integration of the horizontal derivative.
Project short segments along all three axes from the corners
of transformed boxes for the default setting. Check their pixel
length on wide and tall targets with a new camera and a returning
one, allowing the retention band on the latter.
Test a one-centimetre approach, repeated and sustained reductions,
unequal crops and aspect changes. The [resize comparison](../oracles/viaduct-motion.md)
counts profile changes and reads the image at each density.
Test a staged drop, independently changing axes, the mean
projection and a partial rebound. With pose retention test
immediate recovery, convergence and equal-distance groups.
The moving resize comparison
replays each substitution in the adaptive sequence at its new pose.
The [viaduct comparison](../modules/viaduct-profiles.md) measures
image changes against full detail and an equal-triangle alternative.
The [motion check](../oracles/viaduct-motion.md) compares all three
settings through a full turn and a walk at two resolutions.
The [output grid comparison](../oracles/viaduct-motion.md#output-grids)
isolates the main view from reflected replacements with identical
camera and lighting settings at three resolutions.

# Reuse

Call `instanceDetail(renderer, levels, matrices, material, options)`.
Supply indexed geometry and ascending feature sizes in metres,
starting at zero. Set `pixels`, the fixed `shadow` index and optionally
`projection` to `view`, `radial` or `mean`. Dispose
the returned mesh, source geometries and material separately.

[^batch]: Geometry slots, culling and colour and depth callbacks.
[^window]: [PerspectiveCamera.setViewOffset](https://threejs.org/docs/pages/PerspectiveCamera.html).
[^lod]: A band around the switch reduces oscillation.
[^pixel]: Select for the projected size in the active target.
[^proxy]: Use the same triangle budgets with weighted colour and normals.
[^distance]: Translate an object-space feature size into a target pixel footprint.
