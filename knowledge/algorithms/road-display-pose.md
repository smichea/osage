---
type: Algorithm
title: Applying a solved skeleton below an interpolated actor
description: Cancel actor placement exactly once while retaining the ordinary animation for a root-only pose.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/animation/replica.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, animation, physics, replication]
sources:
  - id: q12
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery
    title: Articulated contact, ragdoll and recovery
generated: { by: "OpenAI/Codex", at: "2026-12-18T02:39:21Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A physical pose already includes its world placement [^q12]. The existing visual skeleton has a parent whose transform follows the interpolated walk track.

# Idea

Keep the parent intact. Convert the world-space armature to the local space of that parent before propagation.

# Method

With a matched walker and tick, [decode the complete pose](road-skeleton-replica.md). Keep each unmapped descendant of hand_l and hand_r at its bind translation and scale. Use the local rotation supplied by the current gait for those fingers. The native decoder falls back to the bind rotation for an invalid quaternion. Raw local_pose and replica_pose remain independent of gait. See the [hand comparison](../oracles/pedestrian-impact.md#preserve-authored-finger-rotations-on-physical-walkers).

Without matching detail compute the pelvis change from the physical bind rotation, apply it to the visual bind offset and add the solved body centre. Express this position and rotation below the current animated pelvis ancestors. Leave the descendant local transforms alone.

In either case subtract the actor position from the armature position, rotate that difference by the inverse actor rotation and premultiply the armature rotation by the same inverse. Restore the saved local transforms before the next animation frame.

On the web walker, [clear curled fingers](rise-finger-clearance.md)
before placing the palms during a full face-up recovery. This display
correction uses the incoming arm lengths. During a detailed back rise
[fit the seat and lower legs](rise-seat.md) independently of joint placement.
Lower leg clearance starts in free mode on a settled face-up body
when the actor supplies a floor height.

During a back rise, compensate the [heel roll](../oracles/pedestrian-impact.md#heel-support-during-extension)
through tick 119 when the physical foot is flatter than its bind
slope. Rotate around the capsule centre and account for the change
of cap height before solving the leg. Use the cooldown mapping at
tick 120 to avoid a different correction on the same standing pose.

# Invariants

Recomposing the graph under the actor recovers the selected server pelvis. Missing or older limb samples cannot shift it. During a one-interval gap in recovery or a stationary free pose the [native selector](../modules/paris-physical-walker.md#short-detail-gaps-on-the-native-client) can pass the previous complete pair to this conversion. The camera still uses the newest pelvis. The actor must have unit scale.

# Cost

One pass through the named bones for each detailed actor. The coarse path follows the ancestors of the pelvis and preserves local limb animation.

# Failure modes

A mixed tick can put a recovered limb on a falling torso. Reject a mismatched detail message before reconstruction. Applying the correction before the foot solver would allow that solver to move the feet back to the ground during the fall.

# Alternatives

Replacing the actor transform with identity also removes the ordinary movement history used to choose the next walking animation.

# Oracle

The [skin trial](../oracles/pedestrian-impact.md#physical-skin) compares weighted vertex positions after independent hierarchy composition.

# Reuse

[Paris physical walker presentation](../modules/paris-physical-walker.md) applies this conversion to remote humans.

[^q12]: [Articulated contact, ragdoll and recovery](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery).
