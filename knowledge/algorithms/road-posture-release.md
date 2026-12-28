---
type: Algorithm
title: Releasing posture motors on impact
description: Hold the sampled joint angles until the first loaded contact and fade the motor torques once.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact.rs
licence: MIT OR Apache-2.0
status: draft
tags: [physics, contact, suspension]
sources:
  - id: q12
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery
    title: Articulated contact, ragdoll and recovery
generated: { by: "OpenAI/Codex", at: "2026-12-16T12:10:51Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A pedestrian leaving animation needs to retain limb motion and hold a posture during flight. At contact the physical joints must take over [^q12].

# Idea

Build the limit joints in bind pose. After installing the sampled poses, align a separate pair of motor frames at each unlocked joint. This makes the initial target angle zero in the motor frames while preserving the original limit frames.

# Method

Use the [animation handoff](animated-ragdoll.md) to obtain the initial poses and velocities. Add the departure velocity of the reference frame only once. If P and C are the sampled parent and child rotations and L is the parent’s local bind joint rotation, choose L and C⁻¹PL as the local motor rotations. The world frames then both equal PL.

Install angular position motors on the free axes. Inspect the actor’s solved pairs after each substep. Start the release on the first positive normal impulse from the road or chassis. Over 48 substeps at 480 Hz decrease stiffness, damping and the torque cap linearly to zero. Remove the motor joints and leave the original constraints in place.

# Invariants

A speculative contact without load does not release the pose. Later contacts cannot restart the release. A passive entry without animation adds no posture motors. Optional [mechanical damping](road-hinge-damping.md) operates independently.

# Cost

One additional constraint per movable joint during flight and release. Detection visits the actor’s contact pairs until the first load.

# Failure modes

The sampled pose must respect the authored anchors and limits. A loaded initial support can start the release immediately. A fall with no contact keeps holding the pose. The [recovery controller](../modules/paris-road-recovery.md) can take over once all parts are quiet on supported ground.

# Alternatives

Using the bind frame as the motor target would straighten a flexed elbow. Overwriting the authored limit frames would shift the admissible range.

# Oracle

The [animated drop](../oracles/pedestrian-impact.md#animated-departure) checks the initial anchor velocities, drift in flight and release on two surfaces.

# Reuse

[RoadImpact](../modules/paris-road-impact.md) exposes the current posture at each substep. Contact witnesses identify only the chassis, while the release also responds to the road.

[^q12]: [Articulated contact, ragdoll and recovery](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery).
