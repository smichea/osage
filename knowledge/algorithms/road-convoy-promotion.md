---
type: Algorithm
title: Convoy promotion on a level approach
description: Transfer a moving lane prefix into physical chassis ahead of braking.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_queue.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, roads, traffic]
sources:
  - id: q13
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q13--road-vehicles-traffic-and-mutable-props
    title: Road vehicles, traffic and mutable props
generated: { by: "OpenAI/Codex", at: "2026-12-16T11:26:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Keep a distant convoy moving without creating a solver per car until it approaches a potential stop [^q13].

# Idea

Cars at equal cruise speed keep their spacing until a leader becomes physical. Test the first distant car against the nearer of the stop target and the physical tail. Continue down the queue while the test succeeds.

# Method

Measure room from the front bumper to the stop target or the previous rear minus the desired gap. Promote within the braking distance at 1.5 m/s² plus one second of travel. At 6 m/s this is 18 m. Before integrating, reconstruct the chassis at its signed lane distance, verify four supports, set the cruise velocity and adopt the current tick. Advance every car exactly once. Recompute distant positions from initial distances and elapsed time.

For a suspension mount at world offset r from the centre, velocity is root velocity plus angular velocity crossed with r. Divide the longitudinal component by tyre radius for a no-slip rolling estimate. On the flat approach angular velocity starts at zero.

# Invariants

Queue index and time survive promotion. A promoted car stays physical. Only physical states expose measured loads. Kinematic cars assume a continuous level approach certified by the caller.

# Cost

One pass over the convoy per step plus a solver step per promoted car. Each promotion builds an independent physics scene with a copy of the road mesh.

# Failure modes

Reject non-level geometry, invalid seeds and insufficient initial headway. A missing wheel support at the transition ends the trial. A level mesh alone cannot prove full upstream coverage. This controller anticipates longitudinal stops only. Wheel spin is derived and has no independent inertia.

# Alternatives

Starting the whole convoy in the solver allocates collision geometry even for distant drivers. Waiting for overlap leaves no braking distance.

# Oracle

The road_queue integration tests compare a reverse-lane transition with an already rolling chassis and track 32 seeds across two cycles. They check mount speeds, counts, separation, the simulation clock and unsupported promotion.

# Reuse

[Paris road queue](../modules/paris-road-queue.md) uses this method before [signal control](road-signal-queue.md).

[^q13]: [Road vehicles, traffic and mutable props](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q13--road-vehicles-traffic-and-mutable-props).
