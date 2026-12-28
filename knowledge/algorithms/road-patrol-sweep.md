---
type: Algorithm
title: Predicting the first patrol contact
description: Sweep animated body shapes against the rotating chassis before switching motion authority.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/animation/sweep.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, animation, physics, gltf]
sources:
  - id: q12
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery
    title: Articulated contact, ragdoll and recovery
generated: { by: "OpenAI/Codex", at: "2026-12-16T12:38:08Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A walker can put a hand across the path of a vehicle before its root reaches the lane. The region needs to select the first walker and body part at risk between samples [^q12].

# Idea

Reuse the poses and velocities that would initialise the dynamic bodies. Predict the next fixed step with a rotating convex shape cast.

# Method

For each active standard patrol with a fresh step, [sample the rig](road-skeleton-binding.md) and preview its [joint velocities](animated-ragdoll.md). The chassis rotates around its local mass centre. The maximum distance to a hull vertex bounds its radius. For a limb use the half segment length plus the capsule radius.

Expand each centre's travel segment by its radius on all axes. Reject disjoint boxes. For each survivor run a nonlinear cast of the chassis hull against the ball or capsule for 1/60 s. Include initial overlap. Order results by time, replicated walker ID and body index. Activate only the winner.

# Invariants

Selection does not advance either clock. The owner returned by approach takes the next vehicle step. Only the authoritative solver supplies loaded contact impulses.

# Cost

Each car samples all eligible patrols. The broad phase is linear in their total body count. Only overlapping bounds need nonlinear casts.

# Failure modes

The prediction assumes constant linear and angular velocities. Tyre forces, gravity, motors and the ground can change the eventual contact time or part. The cast can return a conservative estimate. The current impact scene handles one patrol at a time.

# Alternatives

Testing only the two endpoint poses can miss contact in between. A single torso capsule loses limb placement.

# Oracle

The [regional trials](../oracles/pedestrian-impact.md#predicting-contact) exercise initial overlap, competing walkers, a near miss and a moving approach.

# Reuse

Call [HumanMotion](../modules/paris-human-motion.md) from the region's after-substep system with the existing chassis.

[^q12]: [Articulated contact, ragdoll and recovery](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery).
