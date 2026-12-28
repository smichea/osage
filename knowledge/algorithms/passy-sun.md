---
type: Algorithm
title: Moving Passy street shadows
description: Fit a rotating depth projection to the two static Passy batches and exclude the pavement from casting.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, shadows]
sources:
  - id: uploads
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLTextures.js
    title: Three.js r187 WebGL texture ranges
  - id: skeleton
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/Skeleton.js
    title: Three.js r187 skeleton texture
  - id: frustum
    resource: https://github.com/mrdoob/three.js/blob/r187/src/math/Frustum.js
    title: Three.js r187 frustum plane tests
  - id: ray
    resource: https://github.com/mrdoob/three.js/blob/r187/src/math/Ray.js
    title: Three.js r187 ray distance and sphere intersection
  - id: depth
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js
    title: Three.js r187 WebGL shadow map
  - id: street
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy.py
    title: Passy street levels
  - id: light
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lights_fragment_begin.glsl.js
    title: Three.js r187 direct light
generated: { by: "OpenAI/Codex", at: "2026-12-20T03:05:59Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [moving sun](passy-hours.md#solar-direction) can illuminate a
street behind a building. Both batches include the pavement and
casters. Double-sided depth writes can shade the pavement itself.

# Idea

Keep one target centred on the street throughout the day. Exclude
the flat receiver layers in the depth pass[^depth] while leaving
the visible meshes intact.

# Method

Enclose both batches in a world box. Round the enclosing sphere's
radius up to whole metres and add one metre. Target its centre.
Place the light one metre beyond that radius. The orthographic
camera spans the diameter with depth from one metre to the diameter
plus two. The projection encloses the same geometry after rotation.

Use back faces and reject fragments through local Y −0.499 m,
one millimetre above the top pavement[^street]. Keep the default
PCF sampler with radius 1.2, normal bias 45 mm and depth bias
−0.0001. Update on activation and changed solar arc. Stop outside
80 m of the box and at night. Reuse the allocation on re-entry.

## Walker reception

After district visibility selection, inspect visible local walker,
district player and passer roots in the scene. Enable shadow reception
on their skinned meshes for the direct light[^light]. Keep the shared
materials. The two levels of detail exchange geometry on the same
mesh. Record only the flags changed by this adapter and restore
them on hiding, removal, mode switch, range exit or abort. Moving
a receiver leaves the cached depth valid. The
[walker probe](../oracles/grenelle-route-geometry.md#walkers-in-passy-street-shadow)
checks all three roles in shade and sunlight.

## Traffic

Before evaluating pedestrian visibility, test the [moving vehicle
volumes](passy-car-sun.md) on the same shadowed directional light.
Their storage is independent of the pedestrian budget.

## Walker casting

Wrap the two active materials after street finishes are bound.
Reuse the [recovery projection](recovery-sun.md) on the shadowed
directional light[^light] only. The fixed twilight fill remains
independent. Restore both compilation hooks and program keys on
exit. Reserve one of sixteen slots for the visible local pose when
available. Fill remaining slots within 35 m, preferring in-frame
district rigs, then offscreen candidates. Order each group by
distance to the camera. Keep the best candidates by stable insertion
into a bounded list. Sample only the winners. Reset the active count
each frame so rows left by departed walkers are never evaluated.

## Joint texture

Following Three.js bone storage[^skeleton], share one 30 × 16
RGBA32F texture between the two receivers. Each row holds fifteen
world-space segment pairs with the radius in the first endpoint's
fourth channel. Dispose the texture on abort. Keep sixteen pelvis spheres and one count in uniforms.
Use integer texel coordinates after ray rejection. Take minimum
visibility across rows and exit at zero. The [group probe](../oracles/grenelle-route-geometry.md#passy-shadow-groups)
checks the last row and compares four footprints. D-807 shares
the streetJoints allocator and upload logic in sun-capsules.mjs
with [municipal receivers](municipal-walker-sun.md#crowd-storage).
Each view owns its texture and restoration listener.

This uses one additional sampler. Worst case each fragment tests
sixteen bounds and 240 segments with 480 texel loads.
Slot exhaustion and abrupt changes of nearest
rig can leave gaps. These approximations follow bones and omit
clothing detail. The static depth map remains unchanged.

## Stable joint rows

Choose winners before assigning rows. Preserve a winner's previous
index if it belongs to the preceding selection and still fits in
the active prefix. Fill holes in priority order. A change to the
local reservation resets assignment. Keep the generation and index
on each slot and release the temporary references after sampling.
The order of finite visibility minima does not affect the result.

Compare each sampled row with its copy in the texture array. Reuse
the sphere on equality. Track changed rows in a sixteen-bit mask
until the renderer acknowledges the upload. One changed row uses
a 120-component range[^uploads] for 480 bytes. Multiple rows use
one full upload to limit driver calls. Initial allocation and
context restoration request a full upload. The CPU staging buffer
costs 7,680 bytes and comparisons inspect at most 1,920 floats.
The [transfer probe](../oracles/grenelle-route-geometry.md#passy-joint-transfers)
checks rank changes, substitutions and deferred draws. Tiny joint
motion can still trigger a full upload across multiple rigs.

## Offscreen selection

In the [district selector](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/district-walkers.js),
start with the ordinary camera test[^frustum] on a sphere of radius
1.25 m centred 0.95 m above the feet. For Passy only, sweep a missed
sphere away from the sun. At distance t ≥ 0 add 0.012 + 0.024 t
metres to its radius for soft edges. For each inward unit plane
normal n require the signed distance of the initial centre plus
1.262 + t × (0.024 − n · sun) to be nonnegative. Clip the same
interval of t against all six planes and the street's lowest Y.
An empty interval rejects the actor before any pose sampling.

The sphere approximates an upright figure. Extreme poses can
exceed it. Plane tests can accept an empty corner or a shadow
hidden by buildings. The optional reduced offscreen pose cadence
still applies. The stair selector retains its distance test. D-806 adapts this
sweep to the [municipal camera](municipal-walker-sun.md#camera-coverage).

## Low sun

Once per admitted pose compute R as the largest distance from the
pelvis to a joint endpoint plus that endpoint's capsule radius.
By convexity the pelvis sphere encloses every segment with its
radius. Store R alongside the pelvis centre in the corresponding
sphere uniform. This costs 30 distances per pose.

For each receiver take the closest point on the positive sun
ray to the pelvis[^ray]. Let t be its distance along the ray.
Every segment centre has forward depth at most t + R. Reject
when the pelvis is farther from the ray than
R + 0.012 + 0.024 × (t + R) metres. This includes the widest
possible transition of the soft shadow at this receiver. The
[low sun test](../oracles/grenelle-route-geometry.md#low-sun-at-passy)
compares the result to bypassing the rejection.

# Invariants

Restore caster and receiver flags, depth materials, shadow side
and the renderer switch before applying another preset. Dispose
the shared depth material and target on abort.

# Cost

The trial spans 272 m with a 1,024 square target, about 266 mm per
texel. Two depth draws per changed direction. At a fixed angle a
camera step inside the active range needs no new projection.
The receiver update scans scene children and active roots once per
frame, traversing each rig only on entry.

# Failure modes

A kerb can block real light below the cutoff. Thin single faces,
small poles and oblique edges can disagree with mesh rays.
The range cutoff is abrupt. The shared clock can require an update
on every regional tick. Other districts and moving people are
outside these caster batches.

# Alternatives

The [bridge projection](paris-bridge-shadow.md) assumes a fixed
direction. [Facade rectangles](passy-front-reflections.md) omit
overhangs and roof slopes.

# Oracle

The [street test](../oracles/grenelle-route-geometry.md#passy-shop-windows)
compares reception with independent rays at four hours, counts
depth draws and verifies target reuse and disposal.

# Reuse

Check the receiver levels and material winding before using the
cutoff on another street. Fit only static meshes.

[^uploads]: Three.js [WebGLTextures.updateTexture](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLTextures.js).
[^skeleton]: Three.js [Skeleton.computeBoneTexture](https://github.com/mrdoob/three.js/blob/r187/src/objects/Skeleton.js).
[^frustum]: Three.js [Frustum.intersectsSphere](https://github.com/mrdoob/three.js/blob/r187/src/math/Frustum.js).
[^ray]: Three.js [Ray.distanceSqToPoint](https://github.com/mrdoob/three.js/blob/r187/src/math/Ray.js).
[^light]: Three.js [light evaluation](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lights_fragment_begin.glsl.js).
[^depth]: Three.js [WebGLShadowMap](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js).
[^street]: The [avenue generator](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy.py).
