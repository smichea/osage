---
type: Module
title: Paris human motion
description: Transfer a named glTF skeleton to road physics and reconstruct local bone transforms from the solve.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/animation.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, animation, physics, gltf]
generated: { by: "OpenAI/Codex", at: "2026-12-16T17:57:59Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Connect the city collision profile to the Quaternius skeleton and motion library used by [Osage humans](osage-humans.md).

# Concepts

The model supplies bind offsets, the motion supplies local channels and the physical profile supplies rigid bodies, anchors and angular limits. Bind by bone name across files.

# Architecture

HumanMotion stores parent-first model nodes below the armature, the model bind transforms, rigid channel tracks and the index of the model node for each physical body. The caller supplies file bytes. Sampling needs no textures, graphics device or external buffer reads.

# Interfaces

Enable road-animation. Pass the model document, library GLB, clip name and physical rig to HumanMotion::load. The names iterator specifies the order of the model-space transforms returned by sample. Supply two such frames or equivalent live transforms with their headings and interval to handoff. Pass the result through RigStart to [RoadImpact](paris-road-impact.md).

Use local_pose with body centres and rotations in rig order during simulation and [recovery](paris-road-recovery.md). Install those local transforms under an identity scene root. The reconstructed hierarchy already includes the actor placement.

For automatic selection call approach at the end of each FixedParisWalk substep. Keep the boxed car on Clear. Contact supplies a prediction and a PatrolImpact. Advance the returned owner once. The [patrol sweep](../algorithms/road-patrol-sweep.md) describes the velocity assumptions.

For explicit activation of a standard human on FixedParisWalk, call take_patrol after an accepted movement step. Advance PatrolImpact at 60 Hz. Its scene exposes the solver for observation. Supply an occupancy and reservation callback to try_recover. Keep the returned scene on refusal. Step PatrolRecovery with the same world through the rise and cooldown, then call resume with the original world to release the vehicle and restore walking.

# Invariants

The nearest mapped ancestor must match the physical parent. Every mapped bone needs a rotation channel. The root and child positions share the same reference frame. Supply frame velocity once in RigStart.

The last two regional transforms supply headings and the full root displacement. Horizontal travel divided by nominal walk speed gives clip time. Signal stops freeze the phase. The server faces local −Z and the rig faces +Z. While suspended, the same entity stays in neighbour and crossing queries. Its avoidance disc follows the pelvis projection and then holds the reserved landing. Resume retains route direction and waypoint, clears stale velocity and requires a fresh step before another capture.

# Knowledge

[Physical walker replication](paris-impact-replica.md) publishes the solved poses and recovery progress on spatial visits.

[Binding the skeleton](../algorithms/road-skeleton-binding.md) describes the two mappings.

# Reuse

Reuse the loaded motion for repeated phases and actors with the same model and profile. Phase is in seconds and wraps in both directions.

# Limits

Use trusted manifest inputs with unique bone names, linear interpolation, unit scales and an embedded animation buffer. Extra bones retain local bind transforms on reconstruction. The [display layer](../algorithms/road-display-pose.md) keeps animated finger rotations after decoding a complete pose. The caller owns animation playback and the decision to activate physics. No skin vertices are drawn by this module.

## Returning around an obstacle

Review on 2026-12-16. The solid wall at X = 1.5 m separates the landing
from the next patrol waypoint. Requiring a clear straight segment can
strand the actor. [Detour path corridors](https://recastnav.com/classdtPathCorridor.html)
repair a nearby displacement on a polygon mesh. A fall can move the
walker across several metres on Osage's height grid. Use the existing
Walk::route search with the actor's actual footprint as the applicable
reference. Keep its direct segment fast path, otherwise follow temporary
corners to the unchanged waypoint. Search adds work at admission and may
fail for disconnected floors. Compare against direct-only admission in
the same wall visit. Require one rise and one return past the end of the
wall with no footprint crossing. Preserve direct returns and refuse
unreachable destinations before reserving. This is a route integration
test, with no speed comparison to Detour.
