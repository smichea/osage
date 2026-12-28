---
type: Module
title: Paris physical walker replication
description: Publish physical walker poses to spatial clients and reconstruct the near skeleton.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/animation/replica.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, animation, physics, replication]
generated: { by: "OpenAI/Codex", at: "2026-12-16T13:29:09Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Give a spatial observer the pelvis and motion phase of a physical walker. Restrict additional body transforms to nearby observers.

# Concepts

The walker remains the stable gameplay entity. A separate detail entity follows it while the region controls its physical pose. Its payload refers to the walker by replicated ID.

# Architecture

ImpactVisit extends a spatial WorldModule with two volatile pose types, a discrete [passage](paris-acoustic-passage.md) type and their descriptor set. The [patrol handoff](paris-human-motion.md) writes the solved pose at 60 Hz. After world systems finish, the region updates the detail audience before [spatial membership](../algorithms/spatial-membership.md) and state publication.

# Interfaces

Root::recovery_focus validates the pelvis and returns a [camera focus](paris-recovery-camera.md) only during a rise or cooldown.

Use HumanMotion::display_pose with the live actor transform, local animation and optional detail for [native presentation](paris-physical-walker.md).

Enable road-animation. Wrap the spatial module in ImpactVisit and supply it when building the region schema. The caller advances PatrolImpact and PatrolRecovery with the same world, two steps per regional tick. Resume removes the detail entity and root component while retaining the walker.

The [browser recovery view](grenelle-recovery-view.md) pairs these same packets before applying a pose to a Three.js clone.

The [wire definitions](https://github.com/smichea/osage/blob/main/worlds/paris/world/proto/paris/v1/impact.proto) use paris.impact_root/1 and paris.impact_limbs/1. Read Root from the walker. Match Limbs by walker and chassis tick before calling HumanMotion::replica_pose. Its return value has the same order as HumanMotion::names.

Limbs optionally carries a [rolling contact history](../algorithms/road-impact-snapshots.md) from the physical visit driver. Keep the sound cursor on the walker across changes of detail entity.

# Invariants

Only the server sets physical mode. Detail visibility requires both a permitted session anchor and permission to see the walker. Recompute membership when only the receiver moves.

# Knowledge

[Spatial skeleton encoding](../algorithms/road-skeleton-replica.md) describes the quantisation and the volatile pairing rule.

# Reuse

The [replica trials](../oracles/pedestrian-impact.md#spatial-skeletons) exercise the ordinary region and client models.

# Limits

One fixed 15-body profile. No remote physics extrapolation. Without a matching detail the wire reader exposes just the root. During recovery the browser and native walker may display the last complete pair for one regional interval while the companion stays in scope. World transforms and both message envelopes consume bandwidth in addition to the measured protobuf payloads.
