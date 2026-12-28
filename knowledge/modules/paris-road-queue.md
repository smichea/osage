---
type: Module
title: Paris road queue
description: Advance a line of physical vehicles through one signal group.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_queue.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, roads, traffic]
generated: { by: "OpenAI/Codex", at: "2026-12-18T01:32:16Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Exercise a single straight movement with the chassis used by the Paris world.

# Concepts

The caller supplies a directed lane pair, a stop line, an exit distance and a repeating red then green signal. A downstream offer covers one vehicle.

# Architecture

SignalQueue owns one RoadVehicle per promoted driver and keeps each projected hull and passage in queue order. Each promoted car has its own physics scene. Distant cars use a common speed and clock until they enter the braking range of the line or a physical leader.

# Interfaces

Construct SignalQueue with new for stationary chassis or approaching for a moving convoy on a FlatApproach. Call step once per 60 Hz update. Inspect motions for all seeds and states for the physical prefix. Passages and remaining include distant vehicles. Passage times count completed steps starting at one.

For a fixed regional trial, insert SignalCrossing with the queue, floor height and protected half-width. The patrol system owns the step in this mode. Read queue, walk_open and failure after each substep. Use set_exit_clear to withhold downstream space.

# Invariants

Seed in front-to-back order behind the line. Moving arrivals need room to stop. On promotion require wheel support and positive separation. A motion error ends the trial.

# Knowledge

[Signal reservations](../algorithms/road-signal-queue.md) define entry and clearance. [Convoy promotion](../algorithms/road-convoy-promotion.md) preserves motion at the switch to physics.

[Sharing a signal](../algorithms/road-patrol-crossing.md) coordinates the queue with autonomous walkers.

# Reuse

Supply enough road beyond the exit for the whole trial. Cleared cars keep driving by default. The [Passy drive](passy-drive.md) gives the lead car a finite downstream stop.

# Limits

The synthetic trial excludes steering, shared collision response and competing approaches. The [Passy drive](passy-drive.md) enables the one-car and eight-car plans on the combined route.
