---
type: Algorithm
title: Shared skin clips
description: Keep a minimum set of sampled skin transforms under a mesh displacement limit.
resource: https://github.com/smichea/osage/blob/main/packages/sdk-ts/src/skin-clip.ts
licence: MIT OR Apache-2.0
status: draft
tags: [animation, skinning, browser, performance]
sources:
  - id: skin
    title: Khronos skinning tutorial
    resource: https://github.com/KhronosGroup/glTF-Tutorials/blob/main/gltfTutorial/gltfTutorial_020_Skins.md
  - id: graph
    title: Graph-based polygonal approximation
    resource: https://cs.uef.fi/sipu/pub/PA_TIP_2012.pdf#page=4
  - id: babylon
    title: Baked texture animations
    resource: https://doc.babylonjs.com/features/featuresDeepDive/animation/baked_texture_animations/
  - id: shader
    title: Baked vertex shader
    resource: https://raw.githubusercontent.com/BabylonJS/Babylon.js/master/packages/dev/core/src/Shaders/ShadersInclude/bakedVertexAnimation.fx
  - id: ozz
    title: ozz-animation offline optimizer
    resource: https://raw.githubusercontent.com/guillaumeblanc/ozz-animation/master/include/ozz/animation/offline/animation_optimizer.h
generated: { by: "OpenAI/Codex", at: "2026-12-20T16:52:55Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

Displaying hundreds of people walking at different phases can require
hundreds of joint hierarchy evaluations per frame. A [staggered
schedule](visual-animation-cadence.md) reduces average work but can
hold visible poses or synchronize after a gap.

# Idea

Share the final [joint matrices](skin-draw-palettes.md) of one bound
clip[^skin]. Keep independent continuous phases. Remove a sample only
when interpolation between retained poses covers every affected rest
position on the source grid within the chosen displacement tolerance.
Use a shortest path through admissible shortcuts[^graph].

# Method

Given N equally spaced palettes with J affine transforms each, provide
one axis-aligned rest box per joint in the same mesh coordinates.
Include every rest vertex with positive weight for that joint and any
attachment points to be checked. Use null only for unused joints.
Include both endpoints. Express tolerance in mesh units.

For each candidate segment from i to j, sample all intermediate grid
times k. Interpolate each matrix component with weight (k−i)/(j−i),
including the same float32 rounding as playback. Subtract the source
matrix. Transform all eight box corners by the difference and reject
if any residual exceeds the tolerance. A failed segment need not
invalidate a longer segment with another endpoint.

Process endpoints in increasing order. The cost of reaching j is
one plus the smallest cost of a valid predecessor, with the adjacent
sample always available. Follow the predecessor chain back to zero.
Store twelve floats per joint in column order. The bottom row is
always (0,0,0,1). Store unsigned key indices only for a reduced grid.

# Invariants

Every point inside a box is a convex combination of its corners.
An affine difference preserves this combination. The triangle
inequality bounds its norm by the largest corner norm. Nonnegative
weights summing to one preserve the bound across joints too.
This argument applies at the source times, subject to arithmetic
roundoff, for the supplied box coverage. It bounds positions before
an actor's external transform. It gives no continuous-time guarantee.

The shortest path minimizes the number of shared keys for this grid
and this corner test. A different choice of test, grid, interpolation
rule or independent keys per joint may retain fewer numbers.

# Cost

Worst-case baking takes O(N³J) time with O(N) search state and
constant per-segment scratch, beyond input and output. Uniform
playback locates an interval directly. A reduced clip uses O(log K)
lookup for K retained samples. Both write O(J) values per actor
without allocating. Packed storage takes 48JK bytes and another
4K bytes when indexed. The [walking crowd](../oracles/walking-crowd.md)
compares both with live joint evaluation.

# Failure modes

Matrix interpolation can shrink a rotating limb. Test the actual
vertices between grid samples and check loop endpoints. Use denser
samples, a tighter limit or the live evaluator if quality falls
short. Different bindings, changing morph bounds, per-actor IK and
live crossfades require separate treatment. Never use a visual cache
to determine game contact, events, movement, visibility or input.

# Alternatives

Babylon.js supports instanced baked playback[^babylon]. Its shader
selects a whole frame[^shader]. Uniform linear interpolation improves
temporal accuracy at the cost of a second sample. The [shared joint
player](shared-clip-interval.md) retains the original rotational
interpolation and hierarchy. The ozz optimizer[^ozz] considers error
at dependent joints while reducing local animation tracks.

# Oracle

[Tests](https://github.com/smichea/osage/blob/main/packages/sdk-ts/test/skin-clip.test.ts)
compare every key subset for all 729 six-step translations over three
values under three limits. They cover opposing corners, multiple
joints, fractional time, malformed palettes, cache round trips and
corrupted metadata. The [independent oracle](../oracles/walking-crowd.md)
compares actual weighted vertices and a running browser client.

# Reuse

For [instanced surfaces](skin-instances.md), `keyTick(index)` exposes
the time of one retained sample. `writeBlend(tick, array, offset)`
writes the bracketing indices and fraction into three float32 slots
using the same time lookup as the CPU sampler. The last tick uses the
last pair at weight one. The indices must fit exactly in float32.

Use `SkinClip.uniform(frames)` or `SkinClip.bake(frames, bounds, tolerance)`
from `@osage/sdk`. Each frame is a Float32Array of column-major 4 × 4
mesh-space skin matrices. Sample into a reusable array of 16J floats
with `clip.sample(phase * clip.lastTick, out)`. The caller controls
wrapping, speed, root placement and visibility. Store only a complete
pose as a [replaceable snapshot](latest-frame.md).

The optional `encode()` format starts with ASCII OSC1 followed by
little-endian uint32 joint count, key count and index flag (0 or 1).
If indexed, K little-endian uint32 times start at zero and strictly
increase. Then come 12JK little-endian float32 components ordered by
time, joint, column and row. The [cache decision](https://github.com/smichea/osage/blob/main/design/decisions.md#d-964--prepare-a-visual-skin-clip-outside-a-running-session)
keeps this local to the SDK. `SkinClip.decode(bytes, expectedJoints)`
validates structure and copies the data. Associate it with the original
source, clip, joint order and binding externally. Equal joint counts
do not establish identity or accuracy.

[^skin]: [Khronos skinning tutorial](https://github.com/KhronosGroup/glTF-Tutorials/blob/main/gltfTutorial/gltfTutorial_020_Skins.md).
[^graph]: [Graph-based polygonal approximation, section II](https://cs.uef.fi/sipu/pub/PA_TIP_2012.pdf#page=4).
[^babylon]: [Babylon.js baked texture animations](https://doc.babylonjs.com/features/featuresDeepDive/animation/baked_texture_animations/).
[^shader]: [Babylon.js baked vertex shader](https://raw.githubusercontent.com/BabylonJS/Babylon.js/master/packages/dev/core/src/Shaders/ShadersInclude/bakedVertexAnimation.fx).
[^ozz]: [ozz-animation optimizer](https://raw.githubusercontent.com/guillaumeblanc/ozz-animation/master/include/ozz/animation/offline/animation_optimizer.h).
