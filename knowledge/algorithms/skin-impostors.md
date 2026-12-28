---
type: Algorithm
title: Distant animated impostors
description: Draw small characters at known headings from poses captured with colour or surface properties.
resource: https://github.com/smichea/osage/blob/main/packages/client-three/src/skin-impostors.ts
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [animation, skinning, browser, rendering]
sources:
  - id: crowds
    title: Realistic Crowd Animation
    resource: https://www.scss.tcd.ie/Rachel.McDonnell/papers/thesis.pdf#page=31
  - id: sprite
    title: Godot Sprite3D
    resource: https://docs.godotengine.org/en/stable/classes/class_sprite3d.html
  - id: depth
    title: Three.js DepthTexture
    resource: https://threejs.org/docs/pages/DepthTexture.html
  - id: target
    title: Three.js WebGLRenderTarget
    resource: https://threejs.org/docs/pages/WebGLRenderTarget.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T18:27:49Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

Even two draw calls can cover millions of triangles for people under
twenty pixels tall. Preserve each actor's motion clock and root position
on software renderers during a private role decision.

# Idea

Animated impostors reuse rendered views of a moving person[^crowds].
Select a frame in a sprite sheet[^sprite] at the current phase. Capture
it locally from the same material and [skin binding](skin-instances.md)
as the more detailed representation.

# Method

Use an orthographic camera looking down negative Z, vertical Y and a
fixed list of headings. Render every combination of heading and
uniformly spaced cyclic phase to a private target[^target]. Capture
colour under constant ambient, hemisphere or directional lights or
[surface properties](skin-lighting.md) for a changing scene.
Bound the rotated key envelopes of all primitives together, centre
their union in each square and leave
one texel of guard space along its edges. Restore the clear colour and
release the preparation batches even on failure.

Draw all visible roots in a single instanced plane batch. Translate
the local plane by the projection centre so its anchor stays at the
actor origin. Select the nearest phase modulo the cycle at every update.
Supply the heading by index. Linear filtering over transparent black
weights the boundary colour by coverage. Discard coverage below one half
and divide the surviving colour by coverage before displaying it opaque.

Optionally keep the front depth texture[^depth] of the orthographic
capture. For depth d, camera distance e and centre c, the local forward
offset is z = c.z + e(1 − 2d). For a view-space point p on the upright
plane and its unit normal n, displace along the perspective ray by
p z / dot(p,n). For an orthographic observer the change in view-space
depth is z / n.z. The denominator for a perspective plane is constant
across the primitive. Interpolate the original clip Z and W and their
increments per unit offset. Add the sampled offset times those increments
before dividing and writing the depth. Use standard forward WebGL depth.
A covered edge whose nearest depth sample is blank keeps root depth.
Expose the largest absolute forward offset from the rotated key bounds
as `depthOffset` for [visibility tests](skin-visibility.md). With no
surface depth the offset is zero.
See [moving observers](skin-crowd.md) for bearing and size selection.

# Invariants

Changing draw order, missing updates and crossing the cycle boundary
preserve the mapping from current phase and heading to a cell. Reset the
visible count on publication. Local animation is disposable. Contacts,
identity, knowledge, commands and deadlines remain with the simulation.

# Cost

For H headings and F phases capture HF poses once, sharing skin textures.
For S texels on each side, C = ceil(sqrt(HF)) columns and R = ceil(HF/C)
rows require 8CRS² estimated bytes for colour and depth, rising to
12CRS² with the extra surface attachment for live lighting. The capture
budget also includes temporary skin textures. Exclude driver overhead,
CPU copies, cloned geometry and instance arrays. Steady state submits
two triangles and 72 bytes of attributes per visible person plus
fragment work over the full square by default. [Trimmed windows](skin-window.md)
add 16 bytes per instance and per captured view, reducing raster area
without another texture.

# Failure modes

The default plane has one depth. Surface depth improves occlusion but
does not reconstruct hidden layers or correct perspective within a
pose. Avoid close views, cast shadows and contact work.
Fixed angles may cause popping. Phase quantization can induce a small
foot displacement. Sampling a cyclic pose requires a compatible loop.
Regenerate the target after context loss or a change to the binding,
heading set, baked lighting or animation. Render outside other passes
with a transparent clear. Use unparented lights for baked colour.

# Alternatives

A mesh preserves per-vertex depth and supports a changing light.
Matrix textures can share animation efficiently with fewer texels
per key. Captured views trade reconstruction error for lower geometry cost.

# Oracle

The [walking crowd](../oracles/walking-crowd.md) compares 128 projected
actors at two headings and subpixel offsets against individually skinned
meshes, then checks the 512-actor timing and control deadline separately.

# Reuse

Prepare `SkinImpostors(renderer, meshes, clip, capacity, sheet)` with
headings in radians, phase count, tile side, unparented lights and
capture budget. Add its mesh once. Call `push(x, y, z, headingIndex,
cycles, yaw)` for each visible root, then `commit()` once per presentation.
The optional yaw rotates the plane around Y. Use `surfaceDepth: true`
for sampled depth, with the eye outside the actor and facing the card.
For scene lighting, set `relight: true` and `lights: []`.
Use `trim: true` to fit each view and align its projected corners.
Use `dispose()` to release the geometry, material and captured target.

[^crowds]: [Rachel McDonnell, Realistic Crowd Animation, chapter 2](https://www.scss.tcd.ie/Rachel.McDonnell/papers/thesis.pdf#page=31).
[^sprite]: [Godot Sprite3D](https://docs.godotengine.org/en/stable/classes/class_sprite3d.html).
[^depth]: [Three.js DepthTexture](https://threejs.org/docs/pages/DepthTexture.html).
[^target]: [Three.js WebGLRenderTarget](https://threejs.org/docs/pages/WebGLRenderTarget.html).
