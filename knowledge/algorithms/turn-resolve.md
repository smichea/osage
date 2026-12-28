---
type: Algorithm
title: Reconstructing a view during a camera turn
description: Reproject one preceding colour sample grid to recover detail between current samples at a fixed eye.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/turn-resolve.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, resolution, upscaling]
sources:
  - id: taau
    title: Three.js r187 temporal anti-aliasing upscaling
    resource: https://github.com/mrdoob/three.js/blob/r187/examples/jsm/tsl/display/TAAUNode.js
  - id: camera
    title: Three.js r187 camera transforms
    resource: https://github.com/mrdoob/three.js/blob/r187/src/cameras/Camera.js
  - id: shader
    title: Display reconstruction and framebuffer history
    resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/spatial-resolve.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-22T16:57:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During a turn, the view moves by fractions of a source pixel.
Even a [limited Hermite filter](limited-hermite.md) can miss
a rail that falls between two samples in the current image.
The WebGL main draw exposes its resolved colour without a
velocity or depth buffer for the display pass.

# Idea

From a fixed eye, a world direction determines the UV of a
static point at any distance. A preceding source texel can
sample the inside of a current interpolation interval.
Estimate the missing detail from that observation. Keep
only the preceding raw copy. Reconstructed pixels never
enter the next estimate.

# Method

Use the actual view and projection matrices after drawing[^camera].
For a camera-space direction (x,y,z), let K return the
homogeneous triple ((clip.x + w)/2, (clip.y + w)/2, w),
where w = −z. Given the two world-to-camera linear transforms
A (previous) and B (now), the map is K A B⁻¹ K⁻¹.
Apply it to (u,v,1), divide by the third coordinate and
multiply by the source dimensions. Both grids have their
origin at the lower left. Reject rays behind the old camera
and samples outside either grid's outermost pixel centres.

Start from the adaptive [spatial result](spatial-resolve.md)[^shader].
Let q be the mapped position along one axis in texels, with
centres at half integers. Let t be the interpolation phase
in the current cell. Take the old centre at
ceil(q − t − 0.5) + 0.5. Its phase p in the current cell is
that centre minus (q − t). Keep the other coordinate at the
mapped query point. This assumes locally constant displacement
across a texel. Subtract the current linear estimate at p from
the observation. Weight this difference by four times the
smaller of t(1 − p) and p(1 − t). Repeat on the second axis.
Combine using the squared RGB length of each current axial
difference as its relative weight.

Use the four current texels to compute a box in RGB. Let C
be its largest channel range. Before weighting each sample,
fade its influence with one minus smoothstep from 0.25 to
0.75 on its maximum distance outside the box divided by C.
Apply that same fade to twice the maximum absolute combined
difference divided by C. Scale the correction uniformly to
at most C/8 in each channel. Finally multiply by the smaller
of one and eight times the weaker direction's share of
total RGB variation across the four texels. This leaves an
axial strip unchanged. Clamp the output to the box.

# Invariants

Require a single opaque perspective view. Match camera,
world-space eye, scene, root transform, layer mask, projection,
scale and display dimensions. A repeated orientation, turn
over eight degrees, non-increasing timestamp or gap above
100 ms cannot use the preceding observation. These limits
are local safeguards. A valid new view can start a new pair.
The first image after a reset uses adaptive Hermite.
Invalidate on a refused or interrupted draw. Retire the owned
resources on context loss and resume with fresh ones.

# Cost

Two alternating reduced RGBA8 textures, one colour copy and
one full-screen triangle per reduced draw. The turn adds
one retained texture and two linear reads to the eight spatial
reads at a supported point. The caller still owns its scene
and full-size drawing buffer. A call to reset invalidates
the pair and retains the allocations for the next turn.

# Failure modes

A translation needs depth. A moving child, changed illumination,
reflection, animated texture or a change in selected detail can
violate the static-colour assumption. The bound limits an
incorrect contribution to one frame and one eighth of current
contrast before quantisation. It cannot identify every change.
Slanted thin strips can show more total brightness variation
even when their position and display error improve.

# Alternatives

[Three.js TAAU](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/tsl/display/TAAUNode.js)[^taau]
uses jitter, motion vectors, depth, filtered history and
variance clipping. Its input requirements differ. The local
direct blend, nearest observation and same-ray bilinear
difference are controls in the WebGL comparison. The
`turnAxes` control omits the axial limit and the raw colour
test. The `turnLimited` control keeps the axial limit.
`turnSignal` retains both guards and tests the combined
residual at its original magnitude before doubling. Its
contrast cap and gain near zero match `turn`.

# Oracle

Reproduce the [motion and restoration checks](../oracles/render-modules.md#turning-at-a-fixed-eye).
Read the [measurements](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#d-1179-through-d-1184--colour-during-a-turn)
for accuracy, cost and limits.

# Reuse

Select `spatialResolve(renderer,'turn')`. Call
`draw(scene,camera,scale,time)` on consecutive reduced draws.
The optional fourth argument is a monotonic timestamp in
milliseconds, defaulting to the current time. Call `reset()`
when bypassing the pass, on an exposure change or cut, and
`dispose()` on teardown. The lower-level `turnHistory()`
returns an object with `advance(scene,camera,time)` and
`reset()`. The maps it returns are borrowed until the next
advance. Retain the matching raw sources at the caller.

[^taau]: [Three.js TAAU](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/tsl/display/TAAUNode.js).
[^camera]: [Camera](https://github.com/mrdoob/three.js/blob/r187/src/cameras/Camera.js).
[^shader]: [Display filter](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/spatial-resolve.mjs).
