---
type: Algorithm
title: Spatial skeleton encoding
description: Separate root and limb snapshots while keeping both on the same actor clock.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/animation/replica.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, animation, physics, replication]
sources:
  - id: q12
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery
    title: Articulated contact, ragdoll and recovery
generated: { by: "OpenAI/Codex", at: "2026-12-16T13:03:07Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A physical pedestrian can be visible to observers who do not need individual limb orientations. Nearby observers need the solved skeleton, including the recovery phase [^q12].

# Idea

Use the existing walker for coarse motion. Place extra pose data on a spatial entity whose audience can shrink independently. Pair by walker and time at the receiver.

# Method

Send the solved pelvis in world metres and a unit quaternion, the mode, its phase and the 60 Hz chassis tick. Release progress is one minus motor strength. Each rise direction has its own mode. Rise and cooldown use elapsed steps divided by their own duration.

For each of fourteen remaining bodies subtract the pelvis position, round all three world-axis offsets to millimetres and encode as signed little-endian 16-bit integers. Quantise the four world quaternion components by 32767. Decode and normalise rotations before [reconstructing bind offsets](road-skeleton-binding.md). The measured centres preserve the small anchor differences left by the solver.

Use the walker's ordinary transform for the detail entity's cell. At every region tick intersect the source audience with sessions whose own authorized anchor lies within 12 m in three dimensions. The pilot uses 12 m as a presentation radius inside the existing 32 m cells. The region still applies its own nearby membership test.

# Invariants

The decoder rejects different walkers, different ticks, unknown modes, invalid phases, wrong lengths and malformed rotations. Changing observer position can cause an enter or leave without changing the walker.

# Cost

The packed body array takes 196 bytes. The region scans anchors once and tests each permitted receiver against the active physical walkers.

# Failure modes

Independent volatile snapshots can arrive out of order or be deferred by bandwidth limits. Do not mix frames even if the body count matches. A session without a valid anchor receives no detail.

# Alternatives

Placing limb data directly on the existing walker would deliver the full payload to every authorized observer of that entity.

# Oracle

[Spatial skeletons](../oracles/pedestrian-impact.md#spatial-skeletons) checks pose error and visibility changes.

# Reuse

[Paris physical walker replication](../modules/paris-impact-replica.md) exposes the schema and decoder.

[^q12]: [Articulated contact, ragdoll and recovery](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery).
