---
type: Algorithm
title: Hinge alignment during a planted rise
description: Align both link frames with the bend plane and steer the knee to reduce ankle rotation while preserving the foot.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/animation/matching.rs
licence: MIT OR Apache-2.0
status: draft
tags: [physics, recovery, contact, animation]
sources:
  - id: links
    title: Simple Two Joint IK
    resource: https://theorangeduck.com/page/simple-two-joint
  - id: decision
    title: D-438 hinge alignment
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-438--restore-hinge-alignment-after-limb-reconstruction
generated: { by: "OpenAI/Codex", at: "2026-12-18T03:39:03Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

After a [two-link fit](rise-transfer.md#limb-reconstruction)[^links],
each capsule reaches both anchors. Independent shortest rotations
can still leave its hinge axis pointing away from its neighbour's.

# Idea

Roll each capsule around the line joining its anchors. For a long
stance edit, also use the freedom to turn the bent leg around the
line joining hip and ankle to reduce ankle error[^decision].

# Method

Take the cross product of the two world link directions. Skip a
length below 0.1, where the bend plane becomes unreliable. Normalize
the result n and choose its sign to agree with the sum of the two
world hinge axes. The city rig uses bind X at knees and Y at elbows.
For world hinge axis x and bone direction b the signed roll is
atan2(b · (x × n), x · n). Apply at most 0.3 rad about capsule Y.

During the initial stance edit, let q be the foot rotation relative
to the calf after removing both bind rotations, with w nonnegative.
Express the unit hip-to-ankle axis u in the calf frame. Rotating
the bent leg by h about this line changes q.y to first order by
−h (u.y q.w + (u × q.xyz).y) / 2. Clamp q.y to the signed sines
of half the permitted Y angles and subtract that target from q.y.
For error above 0.00001 in magnitude and a parenthesized coefficient
above 0.2 in magnitude, use twice the error divided by that coefficient.
Limit the turn to 0.3 rad. Rotate both centres around the hip and
both orientations in world space. Check ground clearance again.

# Invariants

Roll preserves capsule geometry. Knee steering preserves the hip,
ankle, foot transform, both link lengths and the relative knee
rotation. It changes the knee position and can change hip limits.

# Cost

Constant work per reconstructed limb with no extra trajectory storage.

# Failure modes

A straight limb has an ambiguous normal. The bounded linear step
can leave excess rotation. Other axes can still approach their stops.
The component test uses the animation projector's coordinates and
does not measure joint torques or anatomical range.

# Alternatives

Reapplying local rotation limits along the chain moves the end
anchor. Aligning the hinge alone can increase ankle error.

# Oracle

See the [matched joint replay](../oracles/pedestrian-impact.md#joint-limits-through-the-rise).

# Reuse

Require centred Y capsules, perpendicular hinge axes and the city
rig's identity joint frames. Adapt the frame transforms and limits
for a different rig.

[^links]: [Daniel Holden, Simple Two Joint IK](https://theorangeduck.com/page/simple-two-joint).
[^decision]: [D-438](https://github.com/smichea/osage/blob/main/design/decisions.md#d-438--restore-hinge-alignment-after-limb-reconstruction).
