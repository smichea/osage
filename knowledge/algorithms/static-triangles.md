---
type: Algorithm
title: Ordered frustum culling for static triangles
description: Skip whole groups of off-camera triangles and update one index suffix per visible surface.
resource: https://github.com/smichea/osage/blob/main/packages/client-three/src/static-triangles.ts
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [rendering, visibility, browser, performance]
sources:
  - id: meshopt
    title: Meshoptimizer cluster culling
    resource: https://meshoptimizer.org/
  - id: batch
    title: Three.js BatchedMesh
    resource: https://threejs.org/docs/pages/BatchedMesh.html
  - id: planes
    title: Three.js Frustum
    resource: https://threejs.org/docs/pages/Frustum.html
  - id: range
    title: Three.js BufferGeometry
    resource: https://threejs.org/docs/pages/BufferGeometry.html
  - id: buffers
    title: Three.js BufferAttribute
    resource: https://threejs.org/docs/pages/BufferAttribute.html
  - id: multidraw
    title: MDN multi draw extension
    resource: https://developer.mozilla.org/en-US/docs/Web/API/WEBGL_multi_draw
  - id: khronos
    title: WebGL 2.0 fixed primitive restart
    resource: https://registry.khronos.org/webgl/specs/latest/2.0/
  - id: width
    title: Three.js r187 arrayNeedsUint32
    resource: https://github.com/mrdoob/three.js/blob/r187/src/utils.js
  - id: subdata
    title: WebGL bufferSubData
    resource: https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/bufferSubData
generated: { by: "OpenAI/Codex", at: "2026-12-20T19:46:11Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A single indexed street surface can fill a view while most of its
vertices lie outside it. With [vertex daylight](vertex-daylight.md)
each still costs a lighting evaluation. Splitting the surface into
many draw calls introduces its own cost.

# Idea

Like the scan variant of meshlet construction[^meshopt], group
neighbouring triangles in an already coherent index order. Keep
the vertices at their original offsets. A camera owns a separate
draw list that can omit entire groups.

# Method

Build one local axis-aligned box per consecutive group of 64
triangles by default. Keep the final partial group. Read positions
as Float32 and retain the immutable index source. Reject out-of-range
indices and primitive restart values[^khronos]. Apply the r187 width
test[^width] to the view. Vertex 65,535 requires a 32-bit index.

Compute model-view then projection. Increase clip w by a guard for
Float32 roundoff before extracting six local planes[^planes].
The guard uses absolute row sums applied to maximum coordinate
magnitudes through both transformations. For standard WebGL depth
this relaxes all six inequalities. Keep all groups on other depth
conventions or an unusable bound.

Scan for changed membership. All preceding groups have their
original lengths, so the number kept gives the unchanged prefix.
Copy consecutive retained runs into the suffix and set the draw
range[^range] in indices. A disappearing tail needs only a shorter
draw. Otherwise start the update at the earlier of the changed
suffix and any pending edit. The upload callback consumes that
range[^buffers]. The first allocation transfers the entire array.
Subsequent updates can use one subrange[^subdata].

# Invariants

Retained triangles keep their order and winding. The source,
material, vertex attributes and full spatial bounds stay available.
The view belongs to one camera pass in one renderer. The camera
and world matrices must be current. An empty draw never requires
an upload. Body placement, interaction and simulation are independent.

# Cost

Construction scans vertices and indices. The view owns cloned
attributes, one additional index array, one box and one membership
byte per group. Each frame tests the boxes. A changed set can
require copying and transferring the entire visible index list.
The [measurements](../oracles/walking-crowd.md#static-triangle-submission-20-december-2026)
include both geometry sizes and requested update bytes.

# Failure modes

Use an ordinary static opaque mesh, affine model-view, standard
highp position transforms and one material. Groups, partial sources,
skinning and morph targets are rejected. The caller must also exclude
instancing, displacement, shader-generated positions, depth tricks
and other geometry changes. The numerical guard assumes the stated shader transforms. Poor ordering or a view of the
whole surface can leave only overhead.

# Alternatives

Keep the original list for small meshes. Three.js BatchedMesh[^batch]
also supports moving instances. Its per-instance spheres work with
multi-draw[^multidraw] where available. It avoids per-view index
rewrites and uses additional instance data. Spatial clustering with
reordering could tighten boxes at the expense of source ordering.

# Oracle

The [moving comparison](../oracles/walking-crowd.md#checking-static-triangle-submission)
checks edge contact, complete rejection, re-entry, successive edits
before upload, index width and disposal. It compares all RGBA bytes
under moving daylight at four drawing sizes and measures the cost
of rendering the same crowd.

# Reuse

Create `new StaticTriangles(source)`, assign its `geometry` to the
view mesh and call `present(camera, mesh.matrixWorld)` before each
colour draw. Hide the mesh when the returned count is zero. Keep the
original geometry immutable for the view's lifetime. Use it for
other passes, picking and shadows. Call `dispose()` on the view
when finished.

[^meshopt]: [Meshoptimizer cluster culling](https://meshoptimizer.org/).
[^batch]: [Three.js BatchedMesh](https://threejs.org/docs/pages/BatchedMesh.html).
[^planes]: [Three.js Frustum](https://threejs.org/docs/pages/Frustum.html).
[^range]: [Three.js BufferGeometry](https://threejs.org/docs/pages/BufferGeometry.html).
[^buffers]: [Three.js BufferAttribute](https://threejs.org/docs/pages/BufferAttribute.html).
[^multidraw]: [MDN multi draw extension](https://developer.mozilla.org/en-US/docs/Web/API/WEBGL_multi_draw).
[^khronos]: [WebGL 2.0 fixed primitive restart](https://registry.khronos.org/webgl/specs/latest/2.0/).
[^width]: [Three.js r187 arrayNeedsUint32](https://github.com/mrdoob/three.js/blob/r187/src/utils.js).
[^subdata]: [WebGL bufferSubData](https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/bufferSubData).
