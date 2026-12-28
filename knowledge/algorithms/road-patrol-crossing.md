---
type: Algorithm
title: Sharing a signal with patrols and players
description: Use pre-step occupancy to arbitrate between walkers and a physical vehicle queue.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_queue.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, roads, traffic]
sources:
  - id: q13
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q13--road-vehicles-traffic-and-mutable-props
    title: Road vehicles, traffic and mutable props
generated: { by: "OpenAI/Codex", at: "2026-12-20T00:14:11Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A signal may turn green before a slow walker has finished crossing. Conversely a vehicle may still occupy the junction on red. A shared regional clock must preserve both claims during the transition [^q13].

# Idea

Give an existing crossing priority over the next phase. Base permission on the start of the substep, so a departure only frees space on the following substep.

# Method

Before any walker moves, project patrols and controlled walkers onto the directed approach and its perpendicular. Test each disc against the lane rectangle from line to exit at the crossing level. If any disc intersects it, withhold the downstream offer for this step. Advance the queue even when no patrols exist.

Admit new walking movements only on vehicle red without an outstanding vehicle reservation. A walker already inside may leave. During closure reject a proposed entry when the swept bounds of the disc intersect the rectangle. Publish zero velocity before the next walker chooses. Waiting at the signal does not count towards the patrol’s timer for yielding to a neighbour.

# Invariants

SignalQueue and patrols advance once per fixed 60 Hz substep. A previously granted vehicle keeps priority through red. Every undecided patrol reserves its stationary disc, so a rejected entry preserves space already promised to earlier walkers.

The municipal guide projects the accepted feet along the 11.4 m
kerb segment. The lane centre is 7.5 m from the bridge side. With
a 1.5 m half width and 0.2 m radius, continue towards the opposite
kerb from 5.8 m outward or 9.2 m returning. Before that boundary
the guide follows the displayed signal. This projection assumes
the authored path. Off-axis entry still uses the server rectangle.

# Cost

One occupancy scan over patrols and players, then constant work per candidate step in addition to the queue and neighbourhood search.

# Failure modes

A queue error latches the walking gate closed to new entries. A patrol trapped inside can hold the queue indefinitely. Conservative bounds may reject a diagonal step near a corner. The caller must supply routes crossing within the protected length. An idle player inside also holds the lane. Other approaches remain outside this arbitration.

# Alternatives

Using the current phase alone can release traffic into the path of a late arrival. A fixed delay after each phase change cannot account for an obstructed crossing.

# Oracle

The road_queue crossing tests observe 128 replicated walkers and 32 vehicle motions over two cycles. The controlled entry test sends numbered steps immediately before and after the phase change, checks the acknowledged position and holds a player inside for 60 steps before leaving. Separate runs check clearance during red and a closed exit with no pedestrians.

The [Passy trial](../oracles/grenelle-route-geometry.md#passy-crossing-gate) uses the combined contact mesh and grid for an occupied release window and a late clearance.

The [clearance comparison](../oracles/grenelle-route-geometry.md#passy-clearance-and-stalled-input) measures a walker disc against every oriented vehicle rectangle on both clocks.

The [interval check](../oracles/grenelle-route-geometry.md#passy-intervals-between-poses)
assumes linear relative centre travel and shortest yaw interpolation.
Over one step, let V be relative centre travel plus the half-diagonal
of the rectangle times the absolute yaw change in radians. A point
of the rectangle moves at most V relative to the patrol. At fraction
t, the distance is at least the initial gap minus tV and at least
the final gap minus (1 − t)V. Their average bounds the entire interval.
A nonpositive result means the bound cannot exclude contact.

# Reuse

Insert SignalCrossing into a [fixed Paris walk](../modules/paris-world.md) with one [signal queue](../modules/paris-road-queue.md). Read the queue and its failure status after the substep.

[^q13]: [Road vehicles, traffic and mutable props](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q13--road-vehicles-traffic-and-mutable-props).
