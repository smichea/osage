---
type: Module
title: Paris acoustic passage
description: Determine whether a contact reaches the listener through the moving courtyard door.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/animation/acoustics.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, sound, replication, geometry]
generated: { by: "OpenAI/Codex", at: "2026-12-16T18:43:46Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Give a native listener the same finite passage and material response as the browser for a nearby strike.

# Concepts

The two room volumes share an aperture. The leaf has a closed rectangle and an open rectangle. A source on the courtyard side can still lie behind the rotated leaf when the door is open.

# Architecture

The visit loader verifies the manifest, contact and door references and the physical hinge and angles. On a physical road visit the door publishes the compact geometry in paris.impact_passage/1. Door changes continue to use paris.door/1. The [native listener](paris-road-native-audio.md) matches both components by entity and door identifier. Leaving discards that edge only. A session reset drops the entire graph.

# Interfaces

Passage::from_recipe reads the verified doorAcoustics bytes. DoorPath::new checks the decoded arrays. DoorPath::energy returns three energy fractions for a world-space segment and the current leaf pose, ordered by 250, 1000 and 4000 Hz.

Field 7 of Passage optionally supplies an exit from the second cell to
a third volume. The exit carries a room and four world-space corners.
Existing two-cell messages omit this field. DoorPath tests only the
original pair. Use PassageGraph for the onward path.

PassageGraph::replace validates each aperture on both cell boundaries and associates the geometry and current pose with a replicated entity. PassageGraph::route returns the band energies and an apparent source vector. Its magnitude is the travelled distance. See [multi-door routing](../algorithms/paris-passage-routing.md).

# Invariants

Transform the endpoints into each room using inverse yaw. Resolve a shared boundary in room order. For the original single passage apply transmission only when the endpoints occupy distinct rooms and the segment intersects both the finite aperture and the active rectangle. In a connected graph test each selected leaf once along the route. An unlocated endpoint or a disconnected pair falls back to unit energy along the direct segment.

# Knowledge

Use the authored energy fractions directly with the [stereo bank](osage-contact-bank.md). The pressure filter takes the square root internally.

# Reuse

The [passage trials](../oracles/pedestrian-impact.md#impact-through-the-passage) cover a mapped recipe and a controlled stereo fixture.

# Limits

Two poses per leaf and a fixed path per impact. Native and [browser contacts](paris-passage-web.md) can use several edges. The optional connected courtyard publishes one hinged door and one free opening together. Removing or replacing the entity withdraws both edges. Unmapped walls do not participate.
