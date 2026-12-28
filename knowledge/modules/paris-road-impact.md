---
type: Module
title: Paris suspended chassis and articulated actor
description: Step a sampled or passive rig and the Paris road chassis together in one Rapier scene.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, traffic, contact]
generated: { by: "OpenAI/Codex", at: "2026-12-16T21:17:04Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Resolve the contact between an articulated pedestrian and the road vehicle with the actual chassis inertia, tyre forces and suspension.

# Concepts

An impact scene takes ownership of an existing RoadVehicle and adds one articulated actor. Both remain dynamic. The road is fixed.

# Architecture

The chassis retains its current pose, velocity, clock and road mesh. An actor can enter in bind pose with one world-space velocity or carry the poses and velocities of a sampled animation. Rapier advances both at 480 Hz. Every substep refreshes the joint constraints and the road forces before solving. The four suspension rays only see static support.

# Interfaces

Enable the road-impact feature. RoadImpact::new validates the part tree and installs one actor. RoadImpact::from_rig accepts RigStart with optional animation samples. With a sampled articulated actor, posture reports Driven, Releasing and Free. RoadImpact::step holds one driver input for a public tick and calls its observer after each of eight substeps. Inspect chassis and parts in that callback. Each Witness identifies the tick, one-based substep, part index, both local anchors, packed chassis and limb features, incoming normal speed, outward chassis normal, signed separation and scalar normal and tangential impulses.

RoadImpact::set_hinge_damping takes a nonnegative finite coefficient
in N m s/rad and returns the number of one-axis joints affected.
Zero removes the velocity motors. The default has no resistance.
Install a separate constraint between parent and child with a
force-based velocity motor targeting zero relative angular speed on
the sole free axis. Use the same bind rotations as the hinge.
The [hanging branch controller](../algorithms/hanging-ragdoll-branches.md)
retains its own motor settings on the structural constraint. The other two angular axes remain locked.
Transient posture motors and coupled swing limits use separate joints
without locked translations and are left alone. No drive targets a
world-space orientation. The [side trial](../oracles/quadruped-side.md)
uses this mechanism on the eight hinges of a mechanical actor.

# Invariants

Only the scene advances the vehicle. The public tick advances once per eight substeps. Read loaded contacts from the native solve without applying a second impulse. Road contacts are excluded from the chassis witnesses.

# Knowledge

[Human motion](paris-human-motion.md) transfers animation samples and reconstructs the solved skeleton. [Releasing posture motors](../algorithms/road-posture-release.md) preserves the authored joint frames. [Rapier actors](osage-dynamics.md) share their construction with the standalone engine. The [vertical impulse balance](../algorithms/suspended-impact-balance.md) measures the reaction after accounting for the suspension. The [pedestrian impact oracle](../oracles/pedestrian-impact.md) describes the separate box and suspended chassis trials.

# Reuse

The city pilot and regional tests use a common [human profile](https://github.com/smichea/osage/blob/main/worlds/ville-paris/src/people/human.rs) with 15 parts.

# Limits

One actor and one car. Mapped buildings share the fixed wall set with authored boxes for [recovery](paris-road-recovery.md). The caller supplies sampled movement and the departure velocity of the reference frame. A settled city human can [return to an upright pose](paris-road-recovery.md). The optional [patrol sweep](paris-patrol-sweep.md) activates a walking actor. [Impact sound](paris-impact-sound.md) supplies a mono source. [ImpactVisit](paris-impact-replica.md) publishes a spatial pose. Mixing the source remains a host responsibility. The convex hull has a flat top and no separate bonnet panel. Witnesses reflect the final contact manifolds available after each substep. Earlier internal CCD intervals may be absent.
