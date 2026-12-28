---
type: Algorithm
title: Visibility of a finite mirror receiver
description: Reject an off-screen water surface before its material schedules the reflected view.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/reflection-window.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, visibility, web, reflections]
sources:
  - id: mesh
    title: Three.js r187 Mesh frustum test
    resource: https://threejs.org/docs/pages/Mesh.html#intersectsFrustum
  - id: frustum
    title: Three.js r187 Frustum
    resource: https://threejs.org/docs/pages/Frustum.html
  - id: hit
    title: CGAL 6.2.1 intersection predicates
    resource: https://doc.cgal.org/latest/AABB_tree/index.html
  - id: coherence
    title: Assarsson and Möller, Optimized view frustum culling algorithms for bounding boxes
    resource: https://cgvr.cs.uni-bremen.de/teaching/cg_literatur/vfc_bbox.pdf
  - id: clip
    title: Sutherland and Hodgman, Reentrant polygon clipping
    resource: https://doi.org/10.1145/360767.360802
generated: { by: "OpenAI/Codex", at: "2026-12-22T00:56:04Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A winding water surface can have a bounding sphere and a box
that both intersect the camera frustum even when every triangle
lies outside. Its material can then schedule a complete second
scene draw. An empty scissor still incurs submission and vertex
costs.

# Idea

Refine the renderer's mesh visibility test[^mesh] before the
material can request a reflection. Stop at the first surviving
triangle[^hit]. Exploit coherence between neighbouring views[^coherence]
by trying the last surviving triangle first. The answer always
comes from the current view.

# Method

Run the previous visibility test. On acceptance, use the six
normalised world planes[^frustum]. For each plane add the dot
product of the normal and the receiver translation to the
constant. Use the same [plane guard](reflection-window.md#method)
as the scissor in this local frame. Recover the perspective
eye from the intersection of the right, left and top planes.
Measure near and far along their common normal before moving
the planes. Parallel side pairs identify an orthographic
box, which needs no perspective amplification. An unresolved
eye or depth ratio disables the refinement.

Reset the existing byte per vertex to 255. Compute a six-bit
outside mask at the first visit to each vertex. A zero mask
accepts the triangle. A bit shared by all three masks rejects
that triangle. Otherwise clip the triangle against the planes
in the mask union[^clip]. Test the surviving corner count
without projecting. An edge touching a plane can survive.

Retry the previous hit first. On a miss, scan the remaining
triangles and record the first hit. Only a complete miss
rejects the receiver. A mesh rejected by the original test
stays rejected. If an active receiver is rejected, invalidate
its cached view before any subsequent draw. On a visible draw
use the usual [raster bounds](reflection-window.md).

# Invariants

Keep the renderer's frustum, camera, geometry, material and
visibility flag untouched. Keep no cached plane masks or
visibility answers across calls. On a gap, retain the previous
mirror sampling time, blend, matrix and refresh count. Force
one actual update on return even if the camera and clock
equal the last sample. Restore the previous test at teardown
unless another owner has replaced it.

# Cost

Reuse the prepared local points, bytes and two scratch polygons
from the raster bounds. Retain one index across views. Each
test prepares six planes and fills the byte array. A repeated hit can need only three
vertex tests and one clip. An empty view visits all triangles.
No new GPU storage, upload, readback or query in production.

# Failure modes

Use the [same limits](reflection-window.md#failure-modes) as
the raster bounds. Defer to the previous visibility test for
multi-view input, an unsupported plane, a changed placement
or a changed buffer version. Disable the refinement for
vertex displacement. Mark edited attributes for upload.
Geometry behind another object can still pass this test.
A view with water everywhere pays extra CPU work.

# Alternatives

Sphere and box rejection are inexpensive. [Static groups](static-triangles.md)
can also reduce vertex work on a partially visible mesh.
The full polygon scan for the scissor supplies the spatial
reference. An index over triangle boxes could reduce the
worst-case scan at additional preparation and memory cost.

# Oracle

```sh
node --test crates/osage-hologram/web/reflection-window.test.mjs
python3 worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-receiver "$LIVE/receipt.json"
```

Use the S6 graded manifest `6a9de9a9…` and receipt `87ac026a…`.
Compare the same 58 poses against scissor alone. Count
submitted water and mirror geometry, compare all displayed
bytes and require a correct first image after poisoning
the cache. Check a grazing eye, a frustum enclosed by one
surface, a corner miss and abrupt camera changes. See the
[route results](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#off-screen-water-d-1072).

# Reuse

Prepare `reflectionWindow(mesh)` after world placement.
Use `draw.intersectsFrustum(frustum)` for the refinement
alone. Alternatively call `draw.installCulling(enabled, onCull)`
with an activation predicate and an invalidation callback.
Call the returned cleanup function when releasing the mesh.

[^mesh]: [Mesh.intersectsFrustum](https://threejs.org/docs/pages/Mesh.html#intersectsFrustum).
[^frustum]: [Frustum planes](https://threejs.org/docs/pages/Frustum.html).
[^hit]: [First intersection](https://doc.cgal.org/latest/AABB_tree/index.html).
[^coherence]: [Coherence in frustum tests](https://cgvr.cs.uni-bremen.de/teaching/cg_literatur/vfc_bbox.pdf).
[^clip]: [Reentrant polygon clipping](https://doi.org/10.1145/360767.360802).
