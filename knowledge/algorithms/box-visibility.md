---
type: Algorithm
title: Visibility on the six faces of static boxes
description: Project nearby blockers and a directional light onto padded face charts without changing material UVs.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/box-visibility.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, lighting, occlusion]
sources:
  - id: mask
    title: Godot LightmapGI directional shadow masks
    resource: https://docs.godotengine.org/en/stable/classes/class_lightmapgi.html
  - id: dilation
    title: Lightmapper sample dilation
    resource: https://github.com/ands/lightmapper
  - id: samples
    title: Physically Based Rendering, fourth edition, Sampling Multidimensional Functions
    resource: https://www.pbr-book.org/4ed/Sampling_Algorithms/Sampling_Multidimensional_Functions
  - id: slab
    title: Physically Based Rendering, fourth edition, Ray Bounds Intersections
    resource: https://pbr-book.org/4ed/Shapes/Basic_Shape_Interface
  - id: pcf
    title: Three.js LightShadow updates
    resource: https://threejs.org/docs/pages/LightShadow.html
  - id: layer
    title: Web integration
    resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/box-layer.mjs
  - id: disk
    title: Progressive Sampling Strategies for Disk Light Sources
    resource: https://graphics.pixar.com/library/DiskLightSampling/paper.pdf
generated: { by: "OpenAI/Codex", at: "2026-12-21T13:11:09Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A shelf and counter share horizontal coordinates but see different
occluders. A [graded sky field](sky-visibility.md) has a single
receiver height. A surface can also be vertical, face down or have
another object fixed to it. Its grain may repeat many times.

# Idea

Project the blockers into a separate chart per face. Store a local
diffuse factor and a fixed directional visibility factor[^mask].
The light colour, normal perturbation, roughness and material
textures stay live. Each point in the chart can serve every camera.

# Method

1. Work in a shared metric frame. Record lower and upper bounds per
   axis. Enumerate +X, −X, +Y, −Y, +Z and −Z per box. Put the longer
   tangent on the horizontal chart axis. Round each side up at the
   requested density. An exterior face with no possible blockers
   needs one sample. Add a one-texel rim on every side. Try rows
   of decreasing height and choose the smallest allocation among
   the tested widths that fits the limit.
2. Keep the portion of every other box in front of the receiver.
   Express tangent coordinates relative to the first texel centre
   in texel units. Keep the signed normal depth in metres. Reject
   blockers beyond the ray length by minimum box distance.
3. For the ambient channel project a uniform disk onto the cosine
   hemisphere[^samples]. For the sun, sample a tangent disk of
   radius tan(half angle) in a common world basis. For 2k rays,
   take opposite points at normalised radius sqrt((i+0.5)/k)
   and angle i times half the golden angle, for i from 0 to k−1.
   Use the full spiral for odd counts, and the centre for a point
   light at infinity. Count a direction behind the face as closed.
4. For a forward direction let dx and dy be the chart displacement
   per metre of normal depth. Intersect the blocking depth interval
   with the ray from 10 µm to its reach, both projected onto the
   face normal. For each candidate row y, intersect again with
   bottom ≤ y + dy × depth ≤ top. A parallel ray uses the whole
   surviving interval if the row is inside. Over this interval,
   project the extreme left and right box edges back along dx.
   Mark the inclusive span of integer centres. Merge blockers by
   writing ones to the same scratch mask. Count it once per ray.
5. Round the fraction of unblocked rays times 255 for each channel.
   Mark samples buried under another box. Extend valid neighbours
   into the first buried ring[^dilation]. Average exposed axial
   neighbours first. If none exist, try exposed diagonals. Copy
   the outer texel into the rim, including corners.
6. Transfer the linear RG8 texture from the worker. Use distinct
   face coordinates on temporary geometry or use a
   [retained attribute](box-charts.md). Use one material variant
   per source in original material order[^layer]. A single bilinear
   lookup scales indirect diffuse light and matching directional
   light separately. Match in camera space. The dot product must
   exceed 0.999999. Changing the direction beyond this tolerance
   leaves the new directional light unmasked.

# Invariants

Overlapping blockers cannot remove a ray twice. Exposed centres
match independent intersections at the same directions[^slab].
The material UVs and [texture identity](surface-pyramid.md) are
unchanged. Restoring a layer returns the original objects and
materials. The renderer owns the temporary copies. The optional
retained attribute stays on its source. The layer never frees
the caller's source geometry, textures or materials.

# Cost

For B boxes there are 6B charts and a quadratic candidate scan.
Each direction visits candidate rows, fills covered spans and
accumulates one byte per cell into a 16-bit counter. The largest
chart needs three scratch bytes per sample. The packed result
needs two bytes per texel, including empty space and rims. It also
occupies client memory for upload. Account separately for geometry
copies or retained coordinates, material variants and worker
overhead. The dense bake has its
own limit. Optional [page sharing](box-pages.md) adds one table
lookup and can reduce the upload. A pinned map counts against
the [material budget](surface-budget.md) at its stored size.

# Failure modes

Only fixed axis-aligned opaque boxes are supported. Very narrow
features may fall between samples. Dilation cannot recover a face
with no exposed centres. Coarse edges, grazing light, coincident
geometry and exact floating-point ties can still cause artifacts.
There is no bounce, transmission or moving shadow. Two parallel
lights receive the same mask. Do not double-shadow a source that
already casts the same shadow. Shader insertion depends on the
Three.js lighting chunks tested with r187.

# Alternatives

A cached directional depth map[^pcf] also avoids repeat caster
draws. It accommodates arbitrary meshes and can be refreshed when
objects move. A lightmap with indirect illumination provides more
lighting information at additional authoring and bake cost. Screen
[ambient occlusion](../techniques/ambient-occlusion.md) follows
moving surfaces within the current view.

# Oracle

Use the [surface comparison](../oracles/surface-budgets.md) to
check all face orientations, contact filtering, source restoration,
budget rejection and cancellation. Compare shadow edges against
circular segments[^disk] and higher angular sampling separately
from the same-ray check. Compare the direct channel alone against
fresh and cached shadow maps. See [measurements](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#visibility-on-static-boxes-d-1047-to-d-1049).

# Reuse

Call `prepareBoxLight(meshes, options, signal)` with static Web
meshes and a world-space direction towards the light. Choose
`maxBytes`, `density`, `ambient`, `direct`, `radius` and
`halfAngle` in radians. Keep the ordinary view while the promise
is pending. Call `apply({ambient, direct})` with strengths from
zero to one. On an applied layer use `setStrength(ambient, direct)`
to change only the shared vector. [Late arrival](box-entry.md)
handles admission, first binding and timed weight changes.
For procedural colour, bump and roughness updates,
call `syncSurfaces()` before drawing the next frame. This retains
the shader when map presence and UV channels stay the same. For
other material changes, restore and reapply. Dispose or abort
when the assembly changes or leaves. Disposing the map also
restores the original assembly and releases the variants.
Rebuild to get shadows from a new direction.

[^mask]: A separate static directional visibility channel.
[^dilation]: Fill gaps without changing valid samples.
[^samples]: Uniform disk and cosine hemisphere measures.
[^slab]: Independent per-ray reference.
[^pcf]: Per-light automatic updates can be disabled.
[^layer]: Worker lifetime, geometry snapshots and shader variants.
[^disk]: Check partial visibility separately from fully lit and fully blocked regions.
