---
type: Module
title: Paris physical road visit
description: Drive a visit car through a patrol encounter and return the walker to its route.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_visit/physical.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, traffic, animation]
generated: { by: "OpenAI/Codex", at: "2026-12-16T21:17:04Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Exercise the moving-car encounter under the region clock, including the decision to keep a fallen walker in physics while the road is obstructed.

# Concepts

The controller selects inputs from the chassis state. Ownership passes from the ordinary vehicle to the contact scene, then to recovery and back to the vehicle. The replicated car and walker keep their identities throughout.

# Architecture

After each fixed walk substep the [patrol sweep](paris-patrol-sweep.md) can transfer the car. The new owner applies that substep's input. The [replica](paris-impact-replica.md) follows the solved pose. Once the actor rests on the road, recovery checks the route and landing against the scene and nearby walkers. A refused landing retains the scene for another attempt.

The chassis sums [wall sliding](../algorithms/wall-scrape.md) estimates across the full tick, including the eight contact substeps. A visit containing collider/BATIMENT nodes requires a matching scene digest. The loader registers each uniquely numbered building as a fixed mesh.
It also admits one [island arch](cygnes-arch.md) named collider/cygnes-arch
under the same scene digest check. Only the road supports tyres. The [building trials](../oracles/grenelle-road-braking.md#building-surfaces) compare the same drive with and without a facade.

# Interfaces

Use Driver::with_patrol_impacts with HumanMotion and wrap the spatial road visit in ImpactVisit under FixedParisWalk. RoadTrial exposes the chassis tick, transfers, rises, resumptions, cue count, last contact record and any terminal error to the region.

Each successful substep updates the chassis Transform and the volatile
paris.road_sound/1 control from the same owner. The surface stays with
the admitted vehicle during transfers. The [native listener](paris-road-native-audio.md)
expires the last control if the trial stops.

# Invariants

One owner advances the car once per substep. A terminal error stops the trial. A successful return removes physical detail and preserves the patrol's route.

# Knowledge

An ordinary stop can leave the chassis above the pelvis. Elapsed time alone cannot establish that the actor can stand.

# Reuse

The [visit driver trials](../oracles/pedestrian-impact.md#visit-driver) cover clear travel, a stopped car and a through crossing.

# Limits

One physical patrol at a time. Players participate in landing occupancy checks. Full witnesses stay local. Nearby clients receive the [sound fields](../algorithms/road-impact-snapshots.md) on the detail entity.
