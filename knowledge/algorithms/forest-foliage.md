---
type: Algorithm
title: Affine streams for instanced foliage
description: Pack translation into the three linear columns and reconstruct the shader inputs of each blade or flower.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/forest-foliage.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, rendering, geometry, performance]
sources:
  - id: instances
    title: Three.js InstancedMesh
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/InstancedMesh.js
  - id: lighting
    title: Three.js instanced normals
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/defaultnormal_vertex.glsl.js
generated: { by: "OpenAI/Codex", at: "2026-12-30T01:57:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

In the [forest](tree-forest.md) an instanced crown can carry
thousands of matrices. Each has a constant homogeneous row.[^instances]

# Idea

Transmit the twelve varying floats. Reconstruct the matrix inside
the vertex shader, before the stock normal and position chunks.[^lighting]

# Method

1. Reject non-affine columns. For each of the first three columns
   copy xyz, then append the corresponding translation coordinate.
2. Bind three four-float attributes at offsets 0, 4 and 8 with a
   stride of 12 floats. Share one instanced interleaved buffer.
   Keep the RGB tint in an independent stream.
3. On a regular mesh with instanced geometry, enable the shader's
   instanced transform and tint paths. Rebuild the first three
   columns with zero w and the translation with unit w.
4. Chain the previous material hook to keep the [coverage
   mask](tree-continuity.md). Give the variant its own program key.

# Invariants

Coefficient order, non-uniform scales, original instance count and
all tint components survive. No quantisation is applied. The web
workshop supplies world placement with the parent group.

# Cost

Each instance uses 60 bytes including linear RGB, saving 16 bytes.
The worker temporarily retains both sets of columns during packing.

# Failure modes

The hook targets the Lambert shader in Three.js r187. Recheck the
entry point and generated source on upgrades. As with ordinary
instanced normals, shear is unsupported. CPU picking and bounds on
a regular mesh ignore the custom attributes. Cull in the stand
planner and disable automatic mesh culling. Supply separate depth
materials if using shadow maps.

# Alternatives

Keep the native instance matrix and use an ordinary instanced mesh
when automatic bounds, ray casting or native exports are required.

# Oracle

Run `node --test crates/osage-procedural/web/forest-budget.test.mjs`.
Reconstruct every coefficient, check the program key and inspect
the chained shader inputs. The [browser experiment](https://github.com/smichea/osage/blob/main/research/trees-budget.md)
also checks real compilation and draw counts.

# Reuse

Run `affineColumns` in the worker after [canopy exposure](canopy-light.md).
Call `affineFoliage` on fresh instanced geometry with vertex colours
and a Lambert material that already carries any fade hook.

[^instances]: Three.js r187, sixteen transform and three tint floats.
[^lighting]: The original shader also compensates for non-uniform scale.
