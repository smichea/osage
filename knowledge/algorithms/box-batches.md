---
type: Algorithm
title: Material batches for illuminated boxes
description: Draw visible translated boxes by material while keeping their individual texture coordinates, depth order and shadow charts.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/box-batches.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, geometry, lighting]
sources:
  - id: design
    title: D-1062
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1062--group-illuminated-static-boxes-by-material-for-one-view
  - id: capacity
    title: D-1063
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1063--transfer-only-the-occupied-part-of-a-box-origin-table
  - id: uniform
    title: OpenGL ES uniform vector arrays
    resource: https://docs.gl/es3/glUniform
  - id: batching
    title: Three.js BatchedMesh
    resource: https://threejs.org/docs/pages/BatchedMesh.html
  - id: draws
    title: Three.js r187 WebGLRenderer
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/WebGLRenderer.js
  - id: order
    title: Three.js r187 WebGLRenderLists
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLRenderLists.js
  - id: instance
    title: Three.js InstancedMesh
    resource: https://threejs.org/docs/pages/InstancedMesh.html
  - id: webgl
    title: WEBGL_multi_draw
    resource: https://developer.mozilla.org/en-US/docs/Web/API/WEBGL_multi_draw
generated: { by: "OpenAI/Codex", at: "2026-12-21T13:43:53Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A room has many small static parts. A [material recipe](surface-pyramid.md)
can continue across several panels. The panels share a material
but keep separate metric coordinates and [lighting charts](box-charts.md).
The renderer still submits a draw for every visible panel.

# Idea

Build a second, indexed representation for repeated materials[^design].
Use a small table of camera-space origins to reproduce the original
projection. Keep the original meshes for the rest of the application.

# Method

1. Collect receivers by source material. For eligible groups of 2 to
   512, allocate a second variant immediately after the ordinary one.
   Both receive the same light uniforms and surface bindings. Keep the
   original order between materials[^order].
2. Store the original local position, normal, UV and chart coordinates
   in 24-vertex blocks. Each index addresses a vertex and implicitly
   identifies its block. In the shader use integer division of
   `gl_VertexID` by 24 to recover the placement.
3. For each draw, test the original layer masks, visibility and
   frustum bounds[^draws]. Order survivors by projected sphere centre
   and object id. Reverse the depth key for reversed depth. Update
   changed 36-index blocks and draw just the visible prefix.
4. Multiply the view matrix by each visible object's world matrix on
   the host as in the original path. All linear parts agree. Substitute
   the appropriate translation before multiplying the local vertex in
   the shader. Use the original world origin for world-space shading.
   Share program capacities of 64, 128, 256 or 512 placements[^capacity].
   The host uploads just the occupied prefix of each array[^uniform].
5. For this synchronous draw, mask the original objects and attach the
   combined mesh. Restore masks and remove the temporary mesh on return
   or failure. Dispose its buffers and material with the light layer.

# Invariants

Only the local presentation changes. The layer can be restored and
applied again. The same [light transition](box-entry.md) drives both
variants. The combined buffers have independent ownership. A regular
renderer call outside this pass draws the original objects.

# Cost

Each grouped receiver adds 936 bytes of vertex and index payload with
compact charts, or 1,032 with Float32 charts. The host also retains a
copy. Each active array costs 12 bytes per group member, including
culled members. The world array can compile away. Allow room for
both declared arrays and 128 other vertex uniform vectors. Skip a
group if the renderer reports insufficient capacity. A change in
the order of one index block costs 72 bytes. Culling still visits each
placement and sorting costs O(k log k) for k survivors in a group.

# Failure modes

Use one renderer and one ordinary, default-sorted opaque view. Use
immutable standard boxes directly under an identity scene. Use the
ordinary rendering call for nested renders, custom sorting, custom
object-space shader effects or callbacks that change the scene.
Additional shadow passes, custom transforms and oversized groups
can need individual draws. Mirrored or scaled receivers, nonstandard
geometry streams and changed source buffers disqualify an entire group.
Changes to the static lighting inputs still require a new bake.

# Alternatives

Instancing[^instance] fits repeated geometry with identical vertex
data. BatchedMesh supports more general placements[^batching]. It uses
a transform texture and an indirection texture per group. With the
multi-draw extension[^webgl] it can submit many visible ranges at once.
Three.js r187 falls back to one draw per range without it[^draws].

# Oracle

[Surface budgets](../oracles/surface-budgets.md#box-draws) checks
submissions, triangle counts, extra buffers, pixel differences,
initial loading and disposal. See the [measurements](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#drawing-boxes-by-material-d-1062).

# Reuse

Pass `batch: true` in the bake options to `prepareBoxLight` or
`streamBoxLight`. Call `layer.render(renderer, scene, camera)` after
applying the layer, or `stream.render(renderer, scene, camera)` after
each stream update. Before admission the stream uses ordinary draws.
The option defaults to false. The source geometry remains caller-owned.

[^design]: Compare the same settled materials across views.
[^capacity]: A single table preserves ties across the complete group.
[^uniform]: The update count can be smaller than the declared array.
[^batching]: Each geometry in a batch shares an attribute layout.
[^draws]: The renderer tests visibility before populating its draw list.
[^order]: Material id precedes depth and object id for ordinary opaque objects.
[^instance]: An instanced draw shares one geometry across transforms.
[^webgl]: Extension support varies by browser and device.
