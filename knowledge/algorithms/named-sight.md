---
type: Algorithm
title: Seeing a person at an anchor
description: Require a named actor to be present in the same tick as a clear view of the location.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/communication.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, perception, simulation]
sources:
  - id: thor
    title: AI2-THOR concepts
    resource: https://ai2thor.allenai.org/ithor/documentation/concepts/
  - id: godot
    title: Godot RayCast3D
    resource: https://docs.godotengine.org/en/stable/classes/class_raycast3d.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T12:42:27Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A clear view of a meeting place cannot tell an attendant that a
musician is there. That report can send a copyist to the wrong room.

# Idea

Ask for a sighting of a specific actor at a specific point. Separate
occupancy from the [view of the point](sight-segment.md).
Object-level visibility checks in AI2-THOR and the collider identity
returned by Godot provide geometric references.[^thor][^godot]

# Method

Validate both actor IDs, the target anchor, evidence, tick and the
observer's direct perception policy. Sample attendance and physical
location from the same world snapshot. Resolve ongoing routes to the
waiting anchor or final destination at the observation tick. A person
on an active crossing has no stationary point.

Require the subject to be at the target, then apply the range,
uncertainty and occlusion checks. Admit only a clear sighting. For the
author, retain the subject's placement evidence and any causal journey
attempt or earlier arrival. The observer learns the observed value
under their topic. They gain no access to the other person's mind.

# Invariants

* Only the observer receives this direct report.
* Failure yields no assertion that the subject is present or absent.
* The approach can establish a presence only at the sampled instant.
* A landmark observation retains its prior behaviour.

# Cost

One extra named lookup per person sighting and logarithmic search
through that person's current route, if any. Retain the last arrival
ID in each resident. Sight lines and support collection have their
ordinary cost. There is no crowd scan.

# Failure modes

A world supplies identity recognition and the semantics of its topics.
The adapter has no face recognition, gaze angle, moving silhouettes
or continuous pursuit. A world can still misuse a landmark topic
to represent a person. A sighting can become stale if the person
leaves after observation.

# Alternatives

A line of sight alone suffices for a known fixed target. A sensor
over moving bodies needs a world-owned hit and recognition model.

# Oracle

`cargo test -p osage-scenario --test people_sight` exercises a wrong
room, absent and present boundary ticks, occlusion, range, an
uncertain location and a deliberate player move. The report is
absent on tick 69, cites the trip attempt at 70 and the completed
arrival at 71. A replay agrees on every commit and the final state.

# Reuse

Set `Look.subject` to an actor for a person sighting. Keep it empty
for a landmark. The position in both cases is `Look.target`.
Use a [search window](deliberate-search.md) to let this person
choose the instant of an attempt from their own questions.

[^thor]: AI2-THOR, object visibility.
[^godot]: Godot, RayCast3D.get_collider.
