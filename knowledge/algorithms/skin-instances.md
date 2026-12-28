---
type: Algorithm
title: Instanced skin surfaces
description: Draw replicas of a fixed skin with independent world transforms and animation phases.
resource: https://github.com/smichea/osage/blob/main/packages/client-three/src/skin-instances.ts
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [animation, skinning, browser, rendering]
sources:
  - id: instances
    title: Three.js InstancedMesh
    resource: https://threejs.org/docs/pages/InstancedMesh.html
  - id: skeleton
    title: Babylon.js baked texture animations
    resource: https://doc.babylonjs.com/features/featuresDeepDive/animation/baked_texture_animations/
  - id: vertices
    title: SideFX vertex animation textures
    resource: https://www.sidefx.com/docs/houdini/nodes/out/labs--vertex_animation_textures-3.0.html
  - id: simplify
    title: meshoptimizer JavaScript simplifier
    resource: https://github.com/zeux/meshoptimizer/blob/master/js/README.md
generated: { by: "OpenAI/Codex", at: "2026-12-20T18:59:29Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

Sharing a clip saves pose evaluation work. Submitting a skinned mesh
for each person still costs one draw per actor and primitive, plus bone
texture updates. Keep the rendered surface, material and depth while
reducing calls for a repeated binding.

# Idea

Use the instance transforms of Three.js[^instances]. Instead of fetching
four joint matrices per vertex from an animation texture[^skeleton],
precompute the result of skinning at each **retained** pose[^vertices].
At fixed weights, blending two skinned points is algebraically equivalent
to skinning with the linear blend of the same two palettes.

# Method

One batch owns the geometry clone and material for one opaque primitive.
Take a [shared skin clip](skin-clip.md) with the same rest binding. For
each key and vertex, sum the four weighted affine transforms of the
position and linear transforms of the normal and optional tangent.
Store three components per RGBA32F texel. Keep the tangent handedness
on the geometry. Leave directions unnormalized until after blending.

Each visible slot stores a root matrix, two key indices and one weight.
The vertex shader looks up the row and column from the flattened key,
vertex and attribute indices. Replace the skinning chunks on the colour,
depth and distance passes. Retain the standard lighting and transform
pipeline. Share the shader program across distinct atlas sizes via
uniforms. Recompute the aggregate bounds lazily after each publication.

For preparation, `expandBounds(index, box)` includes all blended
positions from one submitted slot in batch space. Read the CPU copy
with the same key indices and weight as the vertex shader. This takes
one scan per call. [Trimming a captured view](skin-window.md) uses it
before releasing the temporary batches.

# Invariants

An initialized prefix may be updated out of order. Unchanged slots
retain their previous pose. Shrinking a prefix does not erase it.
The key bounds contain every convex interpolation in mesh space before
roundoff. Restrict root transforms to affine matrices with orthogonal
nonzero columns and positive determinant. Geometry, binding, weights,
joint order and material inputs must remain compatible for the lifetime
of a batch. Picking stays with the independent actor representation.

# Cost

For K poses, V vertices, J joints and A attributes (2 or 3), preparation
takes O(K(J + VA)). A rectangular atlas uses 16KVA bytes plus row padding
on each side of the upload. The source clip, cloned geometry and
instance arrays are additional. Each instance has 76 bytes of vertex
attributes including its matrix. Each vertex reads 2A texels per pass.
Draw count scales with primitives. Triangle count still scales with actors.
Per-primitive limits cover the atlas dimensions and its packed bytes.

# Failure modes

Reject non-identity bindings, nonstandard shader callbacks, displacement,
invalid indices and weights, unsupported morphs, oversized textures and
gaps in the first publication. Matching joint counts do not prove an
identical binding. Caller code must track asset and clip identity.
Changes to Three.js shader chunks require running the image checks.
Geometry simplification has a separate error from pose interpolation.
Mirror transforms, animated shapes and live contact need another path.

# Alternatives

Use live skinning for unique motion, blends and physical reactions.
A shared matrix texture uses less memory when V is large relative to J.
[Animated impostors](skin-impostors.md) reduce triangle count at the
cost of angular, depth and lighting precision. A [moving observer](skin-crowd.md)
can keep nearby people in geometry while displaying distant poses.

# Oracle

The [walking crowd](../oracles/walking-crowd.md) compares both original
primitives with separate skinned meshes, including normal maps, motion,
depth and two shadow passes. It measures the effect of simplifying a
mesh[^simplify] separately. Compare the same 512 independently phased
actors while issuing an order over the live role channel.

# Reuse

Construct `SkinInstances(mesh, clip, capacity, limits)`, add its mesh to
the scene, write `set(index, matrix, tick)` and call `commit(count)`.
Optionally call `preload(renderer)` during loading for the atlas upload.
See [batch preparation](crowd-preload.md) for whole-crowd setup.
Set `castShadow` and `receiveShadow` on the batch as needed. Keep the
original mesh for binding and command semantics. Call `dispose()` on
each batch before releasing shared source textures separately.

[^instances]: [Three.js InstancedMesh](https://threejs.org/docs/pages/InstancedMesh.html).
[^skeleton]: [Babylon.js baked texture animations](https://doc.babylonjs.com/features/featuresDeepDive/animation/baked_texture_animations/).
[^vertices]: [SideFX vertex animation textures](https://www.sidefx.com/docs/houdini/nodes/out/labs--vertex_animation_textures-3.0.html).
[^simplify]: [meshoptimizer JavaScript simplifier](https://github.com/zeux/meshoptimizer/blob/master/js/README.md).
