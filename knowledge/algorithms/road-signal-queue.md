---
type: Algorithm
title: Signal reservations for a straight queue
description: Separate permission to launch, entry at the stop line and clearance at the exit.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_queue.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, roads, traffic]
sources:
  - id: q13
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q13--road-vehicles-traffic-and-mutable-props
    title: Road vehicles, traffic and mutable props
generated: { by: "OpenAI/Codex", at: "2026-12-16T11:16:22Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Count vehicles clearing a junction in two cycles [^q13] without assuming a vehicle has cleared when its centre passes the exit.

# Idea

Project the oriented chassis hull onto the lane and reserve the junction for one vehicle until its rear clears.

# Method

Use the previous step’s leader rear minus the requested gap as the follower limit. Cap unreleased fronts half a metre before the line. Target the lesser of the speed limit and the square root of twice 1.5 m/s² times the available distance. Apply throttle or brake through the road solver.

Release the nearly stationary head within 0.75 m of the line when the exit is offered and green outlasts the configured margin. Check entry against the signal after motion. Keep the reservation through a later red or withdrawn offer.

# Invariants

Front entry requires green. Only rear clearance advances the queue. Each driver observes the same pre-step traffic state.

# Cost

Linear time and storage in car count for the controller, plus one physics step per car.

# Failure modes

A short green can expire before entry. Invalid entry, overlap, lost support or departure from the approach ends the trial. The desired gap is a control target.

# Alternatives

Timing the chassis centre alone would miss early entries and count partial exits.

# Oracle

The road_queue integration tests independently project the clipped corners on dry and wet roads, count occupancy and check signal boundaries and closures.

# Reuse

[Paris road queue](../modules/paris-road-queue.md) requires an explicitly permitted movement.

[^q13]: [Road vehicles, traffic and mutable props](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q13--road-vehicles-traffic-and-mutable-props).
