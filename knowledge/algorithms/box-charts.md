---
type: Algorithm
title: Reusable coordinates for static box shadows
description: Add one persistent face attribute to a receiver and preserve its original geometry buffers across lighting changes.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/box-layer.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, geometry, lighting]
sources:
  - id: design
    title: D-1060
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1060--keep-one-visibility-attribute-on-each-static-box-geometry
  - id: group
    title: D-1061
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1061--share-temporary-vertex-streams-within-one-lighting-layer
  - id: lifetime
    title: Three.js r187 WebGLGeometries
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLGeometries.js
  - id: updates
    title: Three.js r187 WebGLAttributes
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLAttributes.js
  - id: format
    title: Khronos KHR_mesh_quantization
    resource: https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_mesh_quantization/README.md
  - id: split
    title: Meshoptimizer vertex formats and stream separation
    resource: https://meshoptimizer.org/
generated: { by: "OpenAI/Codex", at: "2026-12-21T13:35:27Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A late [static shadow](box-entry.md) requires its own chart on
each face. Copying an entire box duplicates positions, normals,
material UVs and indices already sent to WebGL. A temporary
geometry that merely references the original attributes also
removes their buffers when disposed in Three.js r187[^lifetime].

# Idea

Attach a separate stream[^split] to the source geometry on first
use. Retain the attribute between light layers. Each chart corner
is an integer boundary in the dense visibility atlas. Encode the
two coordinates as unsigned shorts and decode in the vertex
shader[^format]. Preserve an explicit Float32 path[^design].

# Method

1. Bake [box visibility](box-visibility.md) without mutating any
   receiver. On each face use the sign of the captured world
   scale along the normal to select the facing chart. The other
   two signs and the local vertex corner choose its endpoints.
2. In texel mode store these coordinates directly. Divide by the
   dense width and height in the vertex shader before interpolation,
   including for [paged visibility](box-pages.md). In UV mode
   divide before rounding the coordinates to Float32 on the CPU.
3. Reserve the first occurrence of a distinct source for reuse.
   Further placements get separate geometry views and independent
   coordinates. Make one copy of the ordinary attributes and
   index for all these views within the layer. The views can
   share WebGL buffers because they are released together[^group].
   Each layer keeps its own computed values until first binding.
4. Validate the entire assembly before claiming the attributes.
   A weak map associates each source with a single attribute,
   its current array and an opaque token for the active layer.
   Release the token on restoration. Only its owner can release it.
5. Equal coordinates reuse the same array. When the data changes,
   replace the array with one of the same type and length and
   increment the attribute version[^updates]. Keep the previous
   array intact in any inactive layer that can be reapplied.

# Invariants

A cancelled preparation cannot have installed an attribute.
Repeated application keeps the same buffer when the geometry
is still on the renderer. Restoration reinstates the source
material. Disposing a layer only disposes temporary geometry.
The caller owns each original geometry and its retained array.

# Cost

For a box with 24 vertices and 36 Uint16 indices the unlit
geometry takes 840 bytes with standard position, normal and UV
streams. The extra stream is 192 bytes in UV mode or 96 bytes
in texel mode. One such stream persists per source after light
disposal, including when the source is drawn unlit. Each other
placement needs another stream per layer. With repeated placements
the layer also uploads one temporary copy of the ordinary streams
per repeated source. Each rebind compares at most
48 components per distinct receiver. A new light still requires
a texture, materials and program bindings. Texel mode adds a
vertex division and a size uniform.

# Failure modes

A competing active layer or an unknown attribute under the
reserved name prevents capture. Never modify or remove the
retained attribute externally. Cloning the source after binding
also copies the attribute without transferring ownership.
A prepared assembly that changes before binding fails validation.
A different format requested for an idle attribute uses a copy.
Never dispose one temporary view independently. Return ownership
to the source meshes by restoring or disposing the whole layer.
A backend can produce different rounding for vertex division.
Exercise the rendered comparison on each target before relying
on exact equivalence.

# Alternatives

Keep the original disposable layer for short-lived lighting on
long-lived meshes. Use retained normalized UVs to preserve the
host rounding and shader path. [Material batches](box-batches.md)
reuse these coordinates in a second geometry to reduce the
number of submissions for a single camera.

# Oracle

[Surface budgets](../oracles/surface-budgets.md#receiver-buffers)
records WebGL buffer calls, vertex arrays and geometries at each
stage. Check camera motion, an identical bake, a reordered bake,
a return to source shading and final disposal.

# Reuse

Pass `chartStorage: 'texels'` or `chartStorage: 'uv'` in the
bake options of `prepareBoxLight` or `streamBoxLight` for a
static box assembly. The default `'copy'` leaves the original
attributes unchanged. Dispose the layer before disposing its
source geometries.

[^design]: Compare the disposable and retained lifetimes on the same initial geometry.
[^group]: Coordinate the lifetime of all temporary views in a layer.
[^lifetime]: Disposal removes the index and every attached attribute.
[^updates]: A version change updates storage of the original length.
[^format]: Unnormalized integers can represent a texture coordinate before decoding.
[^split]: Independent attributes can use different representations.
