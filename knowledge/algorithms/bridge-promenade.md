---
type: Algorithm
title: Local bridge promenade
description: Circulate nearby pedestrians in two directions on the paved Bir-Hakeim deck.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-stance.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, animation, walking]
sources:
  - id: encounters
    title: Osage regional passer steering
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T08:33:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The local island visit receives no regional poses. The long
[paved walk](../modules/grenelle-road-finish.md#paved-deck-edges)
should remain animated when the visitor stops or turns back.

# Idea

Use a one-dimensional loop for this constrained sidewalk. The
[regional solver](pedestrian-encounters.md)[^encounters] handles freer movement
and tests competing trajectories. Here the next pedestrian is
always known. Keep the existing district pose reader and renderer.

# Method

Two 230 m straights run between stations −245 and −15 m. Join
them with semicircles of radius 63 cm around lateral station
+10.95 m. Differentiate the path to orient the body along its
tangent. Ten evenly spaced starts share a speed of 1.28 m/s.
At 30 Hz compute every available forward gap before moving any
pedestrian. Limit the speed to twice the remaining gap above
1.25 m. A visitor ahead within 51 cm laterally imposes a second
limit with a 95 cm stand-off. A stopped pedestrian can form a
queue. Movement resumes when space opens.

Admit actors within 42 m of the visitor and keep them to 49 m.
Find the highest containing road face with the horizontal
barycentric test shared with the [Passy stance](passy-stance.md).
Feed poses to the district renderer with a local clock and
appearance seeds. The [local cast](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/district-walkers.js)
shares a catalogue and model cache with the camera avatar.
Skeletons and clip clocks are independent. Turning off Passants
du pont releases the current actors. The visit retains cached
assets until teardown.

## Visitor contact

At 60 Hz consider loaded actors with less than 1.74 m of foot
height difference. Project an inward step onto the near tangent
half-plane 51 cm from each centre. This leaves 1 cm beyond the
combined 30 and 20 cm radii. Keep tangential motion. Recheck
the resulting segment against all reachable discs in case a
later projection violates an earlier constraint. Wait on conflict.

At 30 Hz test the proposed passer chord against the updated
visitor before committing the turn. For both tests clamp the
projection of the relative origin onto the segment to [0,1].
An existing overlap on load may decrease or remain constant.
The visitor can always move directly away from a single contact.

# Invariants

Only the local island start with pavement and pedestrian assets
enables this source. No network poses or shared actions. A passer cannot
push the visitor. A missed height removes the actor.
The loop advances once per two 60 Hz simulation steps.

# Cost

Two passes over ten positions plus a linear visitor scan per moving step. Only nearby positions need a
height query, linear in the filtered deck triangles. A long
queue can bring all ten into range.

# Failure modes

The constraint precedes the terrain controller. An obstacle that
redirects a step or a delayed model load can cause overlap.
The tangent can stop a grazing approach slightly early. Centre separation does not bound hands or clothing.
Contact shadows and root heights approximate shoe contact on
the grade. No detailed foot placement or crowd sounds here.

# Alternatives

The regional solver can step sideways. The closed path needs
no lateral path search and cannot detour around a blockage.

# Oracle

[Local promenade trial](../oracles/grenelle-route-geometry.md#local-bridge-promenade).

# Reuse

Survey the lane clearance, grade and turning space before using
the path on any other deck.

[^encounters]: [Regional passer steering](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers.rs).
