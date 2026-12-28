---
type: Algorithm
title: Early depth for a selected opaque surface
description: Test a cheap occluder before shading nearby solids while retaining their original colour order.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/early-depth.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, visibility, depth, web]
sources:
  - id: prepass
    title: Babylon.js material depth pre-pass
    resource: https://doc.babylonjs.com/features/featuresDeepDive/materials/advanced/transparent_rendering/
  - id: colour
    title: Three.js r187 Material
    resource: https://threejs.org/docs/pages/Material.html#colorWrite
  - id: order
    title: Three.js r187 Object3D
    resource: https://threejs.org/docs/pages/Object3D.html#renderOrder
  - id: bias
    title: MDN WebGL polygon offset
    resource: https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/polygonOffset
  - id: urp
    title: Unity 6 Universal Renderer
    resource: https://docs.unity3d.com/6000.0/Documentation/Manual/urp/urp-universal-renderer.html
generated: { by: "OpenAI/Codex", at: "2026-12-22T04:51:05Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A large road can be one of the last opaque meshes drawn.
The renderer may already have shaded buildings and bridge
structure behind it. Drawing its colour first risks changing
which surface wins a depth tie at seams and markings.

# Idea

Adapt the selective depth pre-pass[^prepass] to a cheap opaque
mesh whose ordinary material keeps its original order. Make its
depth available for early rejection of covered fragments.

# Method

Attach an identity child with the same geometry. Disable colour
writes[^colour], shadows and picking on the child. In a group
with background order −1 and ordinary meshes at zero, use order
−0.5[^order]. Apply a positive offset of two depth units with
zero slope factor[^bias] so the original surface can still
pass the depth test. The original colour draw writes its exact
depth. The main and reflected cameras cull the child separately.

After material selection, check the source and renderer.
Mirror the current geometry, side, layers and frustum flag.
Copy the current world matrix by value for manual scene updates.
The identity child still follows automatic scene traversal.
Hide the child on an inactive preset or incompatible state.
Dispose only the child's material on removal.
In a recursive copy of the source, preserve the child's slot
with an empty Object3D. A copied mesh would share the private
depth material, gain an unmanaged draw and participate in ray
tests even if invisible. A copy needs its own pass to opt in.

# Invariants

Use standard position and depth, opaque coverage and a
less-or-equal depth comparison. Keep the colour material,
indices, transforms, UVs and draw order of every source.
The original object keeps its normal shadow and picking duties.

# Cost

One mesh and one unlit material. Each active update copies
sixteen matrix entries. Each visible camera adds
one submission of the selected geometry, with depth testing
and writes. There is no new render target or vertex buffer.
The driver determines how much fragment work it can skip.

# Failure modes

Skip precision overrides, alpha tests, displacement, morphs, skinning, instances,
local clipping, stencil writes, custom ordering and reversed
or logarithmic depth. Shader injections and custom draw hooks
can change coverage or depth without updating material flags.
The caller must rule them out. Group ordering, scene material
overrides and custom frustum tests also require separate checks.
Depth offset precision depends on the device. Small projected
areas and vertex-bound scenes can make the extra draw a loss.

# Alternatives

The [ordinary order](grenelle-opaque-order.md) adds no draw.
Moving the colour draw has the same submission cost but can
change pixels. Full depth priming[^urp] repeats the entire
opaque geometry budget. Compare both the ordinary path and
the cheap reorder before enabling the selective pass.

# Oracle

```sh
node --test crates/osage-hologram/web/early-depth.test.mjs
python3 worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-occluder "$LIVE/receipt.json"
```

Use the S6 graded manifest `6a9de9a9…` and receipt `87ac026a…`.
Check displayed bytes and the updated floating-point mirror
rectangle. Count extra draws in each view, force a shadow
refresh and check day restoration. Compare warm times with
a one-pixel readback. On a manual scene move an 8 × 8 occluder
without visiting its children. The stale depth control must
hide all 64 newly uncovered pixels. The active pass must match
the ordinary wall draw byte for byte. See the [route measurements](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#early-depth-on-the-bridge-d-1073).

# Reuse

Prepare `earlyDepth(mesh, renderer)` for a caller-selected
solid in Three.js. Call `update(active)` after changes and
before rendering. In a manual scene, update the source's world
matrix before each such call. Call `dispose()` on teardown. Measure the
actual cameras and renderer before making this a default.

[^prepass]: [Material depth pre-pass](https://doc.babylonjs.com/features/featuresDeepDive/materials/advanced/transparent_rendering/).
[^colour]: [Colour writes](https://threejs.org/docs/pages/Material.html#colorWrite).
[^order]: [Object order](https://threejs.org/docs/pages/Object3D.html#renderOrder).
[^bias]: [Polygon offset](https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/polygonOffset).
[^urp]: [Depth priming](https://docs.unity3d.com/6000.0/Documentation/Manual/urp/urp-universal-renderer.html).
