---
type: Algorithm
title: Passy convoy display
description: Draw the Passy queue with one batch per car part and an optional independent lead.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-view.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, traffic]
sources:
  - id: instances
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/InstancedMesh.js
    title: Three.js r187 InstancedMesh
generated: { by: "OpenAI/Codex", at: "2026-12-19T23:58:18Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Seven more ordinary road bodies would add 98 mesh draws in a pass
where every part is visible. The seven followers may leave interest independently. The public
signal stays on the scripted lead even when parked outside the
kerb's cells in the [spatial pilot](../modules/passy-drive.md).

# Idea

Keep motion and paint attached to the regional slot. Pack the visible
instances[^instances] anew for each draw.

# Method

The [regional visit](../modules/passy-drive.md) identifies followers
with the lead key followed by /passy/1 through /passy/7. Match each
slot to one entity until departure. Each slot stores a target, a
displayed pose, a timestamp and wheel angle. Apply the lead's
exponential smoothing with rate 24 per second. Project signed displayed
travel onto the new forward direction and divide by the 30 cm wheel
radius. Reset on a new entity or correction over 12 m.

Clone the lead hierarchy once off scene. For each visible follower
apply its pose and wheel rotation, update the hierarchy, then copy
each world matrix to the next instance of its part. Tint the white
paint variant by slot. Preserve the [daylight coat](road-paint.md)
on the shared white material when cloning the lead paint. Recompute bounds after packing.

For the municipal walking camera, include the lead at the front
of the packing order. Reuse its body directly as the off-scene
template and the original paint colour as its tint. Keep its
motion separate from the follower slots so the same signal clock
sees exactly the lead's update. Omit the lead when its pose is
invalid. Camera modes that can hide the cabin keep the detailed
layout with a separate lead. Municipal batches pack the
[roof profile](road-profiles.md) with the pose on each draw.

Pack [rear light cues](passy-brake-lights.md) in the light cluster
instance colours at the same indices as the body transforms. The
municipal camera schedules expiry while the detailed camera checks
the deadline on every draw.

# Invariants

Keep the camera, signal and browser motor on the lead. Removing one
slot preserves the remaining wheel angles and paint. Dispose batches
and the white material before releasing shared geometry.

# Cost

Fourteen draws for seven complete bodies. Up to 98 matrix writes
per frame plus paint colours and bounds. Each car retains its own
solver and replicated pose.

In the municipal view all eight cars share the 14 batches.
One extra slot adds 14 matrices and two RGB triples (920 bytes)
and raises the maximum to 112 matrix writes. The off-scene
template replaces the detailed view's additional clone. The
[tyre shadows](road-contacts.md) use a separate shared draw.

# Failure modes

One visible car can keep a whole batch in view. Travel inferred from
displayed positions omits tyre slip. Independent updates can show
different simulation instants on peers.

# Alternatives

Separate road views provide individual frustum culling at the cost
of more draws. A single merged body would lose independent wheel roll.

# Oracle

The municipal check in `check-road-view.mjs` compares the 14
part matrices and paint against the separate lead layout. Remove
one follower, remove the lead, then restore both. Compare packed
matrices as float32 arrays at each step. The [kerb trial](../oracles/paris-city-passy.md)
checks the rendered convoy and signal changes.

[Passy convoy](../oracles/grenelle-route-geometry.md#passy-convoy)
checks slot removal, identities, wheel angles and live page draws.
The [animated crossing](../oracles/grenelle-route-geometry.md#animated-passy-clearance) checks body separation using these same part matrices.

# Reuse

Recheck direct wheel parenting and the material shared by the roof,
body panels when changing the template.

[^instances]: Three.js [InstancedMesh](https://github.com/mrdoob/three.js/blob/r187/src/objects/InstancedMesh.js).
