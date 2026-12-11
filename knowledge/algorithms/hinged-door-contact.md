---
type: Algorithm
title: Sweeping a walking capsule against a hinged door
description: Constrain a proposed ground step using the same finite leaf and capsule in native and browser prediction.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/walk-motion/src/door.rs
licence: MIT OR Apache-2.0
status: draft
tags: [physics, paris, prediction, collision]
sources:
  - id: geometry
    title: Authored hinge, opening and frame
    url: https://github.com/smichea/osage/blob/main/worlds/ville-paris/bundle-door-acoustics.py
generated: { by: "OpenAI/Codex", at: "2026-12-11T19:45:00Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

An upright walking capsule can meet the face, edge or tip of a hinged panel during a single input. The flat walk grid alone cannot express the change in panel position when a visitor opens the door. A regional result that clips a different part of the stride will repeatedly correct its client.

# Idea

The door has a finite width in local +X, height in +Y, thickness along Z and a hinge at the bottom of its pivot edge. Choose the rotation of the closed frame or add the opening angle. The visit supplies the pivot and both rotations.[^geometry]

# Method

Transform both endpoints of the foot's proposed movement into that frame. A capsule of height H and radius r has a vertical spine from foot + r to foot + H − r. Its distance from the box equals the distance of a sphere at the foot from the box extended vertically to [r − H, panel height − r].

The solver splits a movement segment where it crosses a face plane of the extended box. Between two such crossings the squared distance to the box is a quadratic. If the minimum enters the squared radius, the smaller root gives the first contact. Pure tangency permits the step. The result lies on the ground proposal, so clipping cannot introduce a new lateral movement into a building. Unobstructed movement preserves the input coordinates exactly.

# Invariants

A state change may leave the capsule already inside the new panel. A stationary walker stays still. A stride which increases penetration is stopped. A stride tangent to the nearest surface, or leading away from it, may proceed. There is no instantaneous displacement on closure.

# Cost

Two precomputed yaw rotations suffice per door. A step outside the expanded leaf bounds exits after a slab test. At most six interior breaks divide a nearby stride into seven intervals. The kernel uses fixed-size storage.

# Failure modes

This tests two published leaf poses. Continuous rotation would also need the motion between them. A stale revision can produce an incorrect correction even when the geometry is identical. Static scene geometry still determines the permissible ground proposal.

# Alternatives

A physics-engine convex cast also finds the first hit. A per-cell occupancy mask cannot represent the panel thickness, a rounded end cap or both poses at this resolution.

# Oracle

The native tests cover both faces, the rotated leaf, cap height, a rounded corner, overlap after closure and 512 independent convex shape casts. The largest permitted difference against the convex solver is 4 mm. [Shared implementation and tests](https://github.com/smichea/osage/blob/main/worlds/paris/walk-motion/src/door.rs)

# Reuse

Supply the hinge, leaf dimensions and frame angles in the same coordinate system as the foot positions. Pass the durable state applicable to the movement being evaluated, including during replay. The native and Wasm callers use the same solver. [Wasm interface](https://github.com/smichea/osage/blob/main/worlds/paris/walk-motion/src/web.rs)

[^geometry]: [Courtyard door authoring](https://github.com/smichea/osage/blob/main/worlds/ville-paris/bundle-door-acoustics.py).
