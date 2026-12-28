---
type: Algorithm
title: Mesh detail for a planar reflection
description: Select a shared alternative for the reflected camera and restore full geometry before direct drawing resumes.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/reflection-detail.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, geometry, reflections]
sources:
  - id: mirror
    title: Three.js r187 Reflector
    resource: https://threejs.org/docs/pages/Reflector.html
  - id: mesh
    title: Meshoptimizer 1.1.1
    resource: https://meshoptimizer.org/
  - id: probe
    title: Godot mesh LOD for secondary views
    resource: https://docs.godotengine.org/en/stable/tutorials/3d/mesh_lod.html
  - id: buffers
    title: Three.js r187 BufferGeometry
    resource: https://threejs.org/docs/pages/BufferGeometry.html
generated: { by: "OpenAI/Codex", at: "2026-12-22T02:43:40Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A low-resolution mirror can draw every triangle of the main view.
Changing the main mesh to suit the mirror can remove detail from
the direct view and change the shadow.

# Idea

Select detail separately for the secondary view[^probe]. Reflect
the object centre across the water instead of constructing a second
camera. This preserves the depth and unsigned off-axis displacement
for a horizontal planar reflector[^mirror].

# Method

One worker simplifies the indices of a shared opaque, static coloured
mesh[^mesh]. It starts at the source, aims for 2,000 triangles, weights
each linear RGB channel by 0.5 and uses pruning and permissive
collapses with a relative limit of 0.007. Multiply the estimated
relative error by the simplifier scale to obtain local distance.
This estimate differs from a certified [surface bound](projected-mesh-error.md).

The reflector also clips at the water plane. Check the lowest
world Y of the transformed local box. Choose the low or high
coordinate on each local axis according to the sign of its world
Y contribution. Keep the primary mesh and clear coarse retention
if this point touches or falls below the water. Both triangle
lists are contained in that box.

Apply the placement to the sphere. Reflect its centre about horizontal
height H using y' = 2H − y. Transform to view space. Let z be forward
depth minus the radius, r the transverse distance plus the radius and
f the larger focal length in target pixels. Project the scaled error
with f × sqrt(1 + (r/z)²) / z. Keep the primary mesh at the near
plane. Switch at 0.25 target pixels and retain through 0.30. Keep
history per placement in this mirror. Clear retention whenever an
evaluated placement becomes ineligible. Only change the geometry
during the synchronous reflection draw. Restore each borrowed mesh
on exit, including errors. Keep any replacement installed by the
owner during the draw. Skip hashed masks and transmission even if
the material's transparent flag is false.

# Invariants

Each placement retains the source material, transforms and attributes.
The source index and vertex data must stay immutable. The owner
may change the drawing range. Recheck it on every mirror draw,
including the first after preparation. Keep the primary list for a
partial range because simplification changes index order and count.
A single derived index buffer serves all placements. The direct and
shadow passes use the original mesh. Unsupported inputs, missing
worker support and incomplete preparation retain the source. Terminate
the worker on failure, completion or cancellation. Remove borrowed
attributes before disposing the alternative geometry[^buffers].

# Cost

One copy of input positions, colours and indices for the worker,
temporary simplifier storage and one additional index buffer. On
the [river](../modules/grenelle-river-light.md) this buffer is
55,500 bytes. Selection visits each enrolled placement on a fresh
mirror draw. It adds no draws and no work to a reused reflection.

# Failure modes

A lower geometric error need not reduce errors on individual leaves.
Wave distortion can magnify small changes. Target pixels differ from
display pixels. The method assumes one perspective camera, a horizontal
surface with zero clip bias and static placements without shear.
The box can conservatively exclude a mesh that clears the water.
The sphere cannot model
clipping by intervening objects or measure the area visible in water.

# Alternatives

Keep the full mesh, omit distant contributors or author a cheaper mesh.
[Local depth views](depth-views.md) are captured under fixed lighting.
The indexing approach continues to shade the surface in the current light.

# Oracle

```sh
node --test crates/osage-hologram/web/reflection-detail.test.mjs
python3 worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-reflection "$LIVE/receipt.json"
```

Test a shallow ridge with both raised vertices removed in the
alternative mesh. Check contact, tilt and negative scales. Restrict
the range during preparation or between draws. Check a prefix, a
suffix and an empty range, then restore the full range in the
retention band and require a fresh threshold crossing. Then
use the [S6 walk](../oracles/paris-s6-draw.md) with manifest
`788e24d3…` and receipt `831faad8…`. Hold the waves still and force
a refresh. Compare full, selected and hidden trees inside the mirror.
Count every submission by target. Verify unchanged direct geometry,
shadow geometry, alpha and repeat hashes. Compare the three display
sizes and the near approach in the [results](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#geometry-in-the-river-reflection-d-1029).

# Reuse

Call `prepareReflection(source, meshes, signal)` once per model.
If available, wrap a synchronous mirror update with
`detail.draw(camera, target, waterY, render)`. Abort on teardown.
The example uses `reflection-detail=auto` and otherwise keeps full detail.

[^mirror]: [Reflector](https://threejs.org/docs/pages/Reflector.html).
[^mesh]: [Attribute-aware mesh simplification](https://meshoptimizer.org/).
[^probe]: [Mesh LOD](https://docs.godotengine.org/en/stable/tutorials/3d/mesh_lod.html).
[^buffers]: [BufferGeometry](https://threejs.org/docs/pages/BufferGeometry.html).
