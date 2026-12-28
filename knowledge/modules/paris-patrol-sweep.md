---
type: Module
title: Paris patrol sweep
description: Choose the next owner of a moving chassis from fixed patrol poses.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/animation/sweep.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, animation, physics, gltf]
generated: { by: "OpenAI/Codex", at: "2026-12-16T12:40:11Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Select the first pedestrian predicted to touch a vehicle during the next regional movement step.

# Concepts

The host owns the vehicle. Eligible patrols have a standard footprint and a previous fixed walking pose. A prediction identifies a replicated walker, entity, body index and relative time.

# Architecture

The sweep extends [HumanMotion](paris-human-motion.md). It reads the live Rapier hull and previews the body states before changing the winning patrol. The same vehicle then enters the [impact scene](paris-road-impact.md).

# Interfaces

Call approach from WalkTick::after_substep. On Approach::Clear keep the boxed RoadVehicle. On Approach::Contact keep the returned PatrolImpact. Step the returned owner once.

# Invariants

A clear query leaves the chassis clock and patrols unchanged. A successful transfer suspends only the selected entity.

# Knowledge

[Predicting the first patrol contact](../algorithms/road-patrol-sweep.md) covers bounds, cast motion and tie breaking.

# Reuse

The [regional approach trial](../oracles/pedestrian-impact.md#predicting-contact) shows how to keep the owner between substeps.

# Limits

Opt in with road-animation. This path handles one chassis and one active articulated actor. The host supplies the control input, recovery reservation and client publication.
