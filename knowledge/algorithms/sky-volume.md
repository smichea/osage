---
type: Algorithm
title: Directional sky visibility in a volume
description: Share a static sky transfer field across moving receivers, views and daylight colours.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-volume.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, lighting, occlusion]
sources:
  - id: sh
    title: Ramamoorthi and Hanrahan, An Efficient Representation for Irradiance Environment Maps, 2001
    resource: https://graphics.stanford.edu/papers/envmap/
  - id: three
    title: Three.js r187 WebGL light probe grid
    resource: https://github.com/mrdoob/three.js/blob/r187/examples/jsm/lighting/LightProbeGridWebGL.js
  - id: reader
    title: Three.js r187 light probe grid evaluation
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lightprobes_pars_fragment.glsl.js
  - id: shader
    title: Osage WebGL material hook
    resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-volume-light.mjs
  - id: test
    title: Independent rectangle and harmonic comparisons
    resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-volume.test.mjs
  - id: clusters
    title: Solstice, cluster culling at 7f12a9e
    resource: https://github.com/SamG-Coder/solstice/blob/7f12a9e7e22088c67099092ba39b46b3bca509d1/crates/solstice-render/shaders/vg/cull.wgsl
  - id: bvh
    title: Physically Based Rendering, fourth edition, Bounding Volume Hierarchies
    resource: https://pbr-book.org/4ed/Primitives_and_Intersection_Acceleration/Bounding_Volume_Hierarchies
  - id: blend
    title: Unity 6, Bake different lighting setups with Lighting Scenarios
    resource: https://docs.unity3d.com/6000.0/Documentation/Manual/urp/probevolumes-bakedifferentlightingsetups.html
generated: { by: "OpenAI/Codex", at: "2026-12-26T17:57:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A surface can face a bright opening while its opposite side faces
an overhang. The [surface map](sky-visibility.md) has one upward
receiver per column. A moving object also needs the direction
and height of the opening. The full RGB probe grid[^three] can
record more sources but needs six captures per probe per pass.

# Idea

For one live hemisphere with two constant colours store how much
light is missing from each half of the sky. Integrate the upper
hemisphere against the first three bands of the clamped cosine[^sh].
Treat the lower hemisphere as a flat diffuse ground seen through
clear air. Keep the two colours in the ordinary lighting uniforms.

# Method

Use the supplied corners as the first and last probe centres. Project
two-sided opaque world triangles using the [surface union](sky-visibility.md)
at several heights. Test evenly spaced
heights on the unit upper hemisphere. Use two opposite horizontal
directions per height, rotating each pair by half the golden angle.
Each blocked direction counts once, independent of overlap.

For each direction reuse a triangle projection across a batch of
horizontal planes. Project a vertex at (x,y,z) onto (x − du·y,
z − dv·y) in grid units. For a plane of height h translate its
candidate bounds by (du·h,dv·h). A linear shift has extrema at
the first or last elevation. Reject empty spans and all planes
at or above the top vertex. Compute barycentric coefficients at
the first nonempty integer rectangle, once for the whole batch.
For an accepted ray still evaluate x − projectedX − du·h in that
order. Reassociating the subtraction can change a hit on an edge.
A one-plane request uses the old surface routine directly. Finish
the floor before looking up its diffuse return on higher planes.
Keep the order of angular samples identical in every batch.

Let M be 1 for a blocked ray and 0 otherwise. Let d be its unit
direction. Average over all rays, including the zeros. Save
f = E[M], m = E[Md] and Q = E[M(ddᵀ − I/3)]. Trace zero saves one
coefficient. The missing sky term on unit normal n is
f/2 + n·m + 15 nᵀQn/16. The linear option omits Q. Clamp loss to
the available sky fraction (1 + n.y)/2 after interpolation.

The missing irradiance on the lowest plane is 2 m.y. Trace the
same horizontal directions down from each higher probe. Look up
that plane bilinearly at the intersection. Assume open ground
outside the patch. For a lookup s store g = E[2 d.y s] and the
horizontal vector t = E[s (d.x,d.z)]. Approximate missing ground
light by (1 − n.y) g/2 + (n.x,n.z)·t and clamp to the available
lower fraction. The live ground colour supplies the tint. This
models reduced diffuse skylight on a level floor. It omits
occlusion between floor and receiver and direct sunlight on the floor.

An optional [finer floor](sky-ground.md) uses the very same rays
and replaces the upward estimate for enrolled level receivers.
The map adds one byte per fine node and one bilinear read for
those materials. The three volume blocks and the diffuse return
are unchanged. Both textures arrive on the same frame.

Store XZ slices along texture depth. The first RGBA8 block holds
(f,2m.x,2m.y,2m.z), the second 3 times (Qxx,Qzz,Qxy,Qyz) and the
third (3Qxz,g,2t.x,2t.z). Signed values use byte 128 as zero
and 255 steps per unit. The fully blocked sky sets Q to zero.
Clamp each block to edge texel centres before hardware filtering.
Fade the effect over one cell outside the sampled box.

The material hook[^shader] uses fragment position after instance
transforms and skinning, and the final perturbed normal. Reconstruct
both in world space with the current rigid view. A selectable normal
displacement in cell units moves the lookup towards a surface's
exterior, as in the Three reader[^reader]. Keep it at zero on
the floor. Test half a cell for a solid that took part in the bake.

### Admission on a frame boundary

The optional stream compiles the final material variant with a
four-byte placeholder and zero strength. At zero, use the stock
hemisphere call. A completed worker can queue data between views
without publishing it. Compare each returned corner and dimension
with a snapshot of the request. Require exactly 12 bytes per
probe plus the requested floor dimensions and bytes, if any.
Discard invalid or late replies. On the next local update swap the samplers,
release the placeholder and begin at zero. Advance by up to 50 ms
per presented frame to avoid spending the fade during a stall.
Scale the clamped loss by sin(πt/2), with t clamped to [0,1] over
a default 300 ms. A duration of zero switches on admission.
This specialises probe blending[^blend] to an initially open sky.

# Invariants

Only the diffuse term of a single upward hemisphere changes. Other
light counts and tilted hemispheres keep their standard lighting.
Keep sun visibility, reflections, emission, alpha, geometry and
simulation independent. Use one field for every colour pass,
including mirrors. A receiver must have a single owner of its
hemisphere contribution. Remove outer material hooks first.

# Cost

For P probes, H layers of A probes each, D directions and F
triangles, put B = min(H, floor(65,536 / A)). Each direction
projects at most F × ceil(H / B) triangles and tests up to F × H
layer bounds plus their candidate pixels. Moment and ground work
cost O(PD). Retain the 100 million F × H × D limit and the
262,144 probe limit. Working storage includes 72F bytes for
local triangles, 73AB for moments and a mask, 8A for the ground,
24H for heights and shifts and an additional 8A for the
one-plane fallback. The three uploaded blocks take 12P bytes and three
trilinear lookups. The linear variant uploads only the first 4P
bytes, takes one lookup and leaves the lower light untouched.
Both use the same CPU bake. A Three r187 float grid[^three]
uses 112 bytes per probe plus depth padding and seven lookups.
The two methods accept different lighting inputs.

# Failure modes

A probe inside solid geometry darkens nearby surfaces. Interpolating
across a wall leaks light. A normal offset can move an unrelated
receiver through a thin wall. Choose it per material. A term from
transmitted, coloured leaves would require further information.
Opaque triangles treat cutouts as solid. Open boundaries can
brighten the edge. Rebuild when blockers move. The native renderer
has its own [sky light](../techniques/sky-light.md).

# Alternatives

Use a single surface for graded paving with a known height.
A full RGB capture handles local lights and coloured reflections.
An early-exit BVH[^bvh] and cluster rejection[^clusters] can be
useful for sparse geometry. Both needed a spatial index in the
four-tree trial. Sharing the projection gave the lowest median
CPU cost on that input.
Screen-space rejection can use surface normals and depth, which
are unavailable at empty points in a volume.

# Oracle

Run `node --test crates/osage-hologram/web/sky-volume.test.mjs`[^test].
Compare ray intersections with order-two SH, scalar attenuation,
both packed modes and samples between probes on opposite sides
of a wall. Compare the masks before quantisation, including a
short last batch. Check worker cancellation, the frame of
admission, long pauses, explicit cuts, ownership and disposal.
Run the [WebGL comparison](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/check-sky-volume.mjs)
to include the actual Three grid and the material hook.
Check the centre of the roof in both quality modes. The streamed
value must stay at the ordinary hemisphere through admission,
darken monotonically and reach the prepared value on frame 18
with no step above a quarter of the full difference.
The [roadmap measurements](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#directional-sky-under-cover)
separate numerical accuracy, actual pixels and performance.

# Reuse

Prepare static world triangles once with fixed geometry across
detail levels. Call `await prepareSkyVolume(options, signal)` in
a browser. Keep the existing lighting if it returns null. For an
offline bake use `skyVolume(options)`. Pass the result to
`skyVolumeLight(field, {quality})`. Call `apply(material, {normalBias})`
once per standard material and retain its release callback.
Dispose the light after removing later hooks. Omit the field for
scenes without a level hemisphere or on a constrained client.

For a late field call `streamSkyVolume(options, {quality, duration})`
and apply its materials before warm-up. Call `update(dt)` once
before drawing all views. Both dt and duration are in seconds.
The result is null while waiting, then a strength between zero
and one. Invalidate affected cached reflections on a change.
The `prepared` promise reports whether the worker supplied a field.
Dispose on failure or departure, after detaching outer hooks.
The stream cannot guarantee that the first texture upload is
free of stalls. Check the target device before enabling it.

[^sh]: [Irradiance approximation](https://graphics.stanford.edu/papers/envmap/).
[^three]: [WebGL atlas](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/lighting/LightProbeGridWebGL.js).
[^reader]: [Grid reader](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lightprobes_pars_fragment.glsl.js).
[^shader]: [Osage shader](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-volume-light.mjs).
[^test]: [Oracle](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-volume.test.mjs).
[^clusters]: [Solstice cluster comparison](https://github.com/SamG-Coder/solstice/blob/7f12a9e7e22088c67099092ba39b46b3bca509d1/crates/solstice-render/shaders/vg/cull.wgsl).
[^bvh]: [Bounding volume hierarchies](https://pbr-book.org/4ed/Primitives_and_Intersection_Acceleration/Bounding_Volume_Hierarchies).
[^blend]: [Lighting scenario blending](https://docs.unity3d.com/6000.0/Documentation/Manual/urp/probevolumes-bakedifferentlightingsetups.html).
