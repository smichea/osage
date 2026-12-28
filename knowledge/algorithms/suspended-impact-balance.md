---
type: Algorithm
title: Vertical impulse balance at first chassis contact
description: Check the chassis reaction independently of the solver impulse magnitudes by subtracting gravity and suspension loads.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/tests/road_impact.rs
licence: MIT OR Apache-2.0
status: draft
tags: [physics, contact, suspension]
sources:
  - id: q12
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery
    title: Articulated contact, ragdoll and recovery
generated: { by: "OpenAI/Codex", at: "2026-12-16T11:52:08Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A contact can appear correct visually even if the chassis receives no reaction or the caller applies the solver impulse twice. The Q12 moving support trial [^q12] needs a check that accounts for external loads.

# Idea

Sum linear momentum over the entire actor to cancel internal joint impulses. Compare its upward change with the downward change of the car after removing gravity and all four suspension forces.

# Method

Use the first substep with a positive normal impulse between the two bodies. Record velocities immediately before and after this substep. Take upward as positive, g as the positive gravity magnitude and h as the substep duration. For each limb i, mᵢ is its mass and Δvᵢ its change of vertical velocity. M denotes chassis mass, Δv its vertical velocity change and Fⱼ the wheel loads applied over this substep.

* Actor impulse A = Σ mᵢ (Δvᵢ + gh).
* Chassis impulse C = M (Δv + gh) − h Σ Fⱼ.
* Check A > 0, C < 0 and the residual |A + C| in newton seconds.

# Invariants

The actor is clear of the ground, the hull has no direct terrain contact and tyre forces lie in the horizontal plane. The four wheel loads come from the step under test. Compute the momentum changes using the centre of mass velocities of the individual bodies.

# Cost

One pass over the body velocities and four wheel loads.

# Failure modes

A slope introduces vertical tyre forces. A foot on the road introduces a further external impulse. A balanced pair can still have the wrong magnitude or timing. Internal reapplication of exactly balanced impulses could also escape this check.

# Alternatives

The isolated two-body test removes gravity and support forces and measures momentum drift in three dimensions. It remains necessary for the separate Q12 conservation requirement.

# Oracle

The [suspended chassis trial](../oracles/pedestrian-impact.md#suspended-road-chassis) requires a residual below 0.05 N s and separately checks downward motion and rotation.

# Reuse

The [Paris impact scene](../modules/paris-road-impact.md) exposes the wheel loads and solved poses for each substep.

[^q12]: [Articulated contact, ragdoll and recovery](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery).
