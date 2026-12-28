---
type: Algorithm
title: Alternating shoe support after a road rise
description: Step around the stationary actor while the recovered patrol turns towards its route.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes-legs.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, animation, recovery]
sources:
  - id: leg
    resource: https://github.com/smichea/osage/blob/main/crates/osage-humans/src/stance.rs
    title: Osage forefoot placement
generated: { by: "OpenAI/Codex", at: "2026-12-18T05:07:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During a [patrol restart](patrol-restart.md) the server can turn the
actor through 128° before walking. Both idle shoes rotate on the floor.

# Idea

Extend the [forefoot anchor](forefoot-plant.md)[^leg] to a whole ankle
frame. Alternate feet as the actor rotates and fit the skinned shoes
using the [stair solver](cygnes-legs.md).

# Method

On the first stationary observation after cooldown, capture both ankle
orientations and their offsets from the root. Accumulate signed yaw
increments along the shorter arc. Every 32° switch support. The
planted ankle stays at the last boundary. The swinging ankle moves
from its own previous boundary to the next, with a sinusoidal lift
of 50 mm. Ramp angular speed over the first and last 10% of the arc.
Apply a [planned lateral shift](pivot-pressure.md) to the pelvis.
Recheck sole height at the new orientation and solve both legs.
Maintain [5 mm of extension reserve](../oracles/pedestrian-impact.md#extension-reserve-during-the-pivot)
to avoid a sudden pelvis drop when the swinging shoe lands.
The reach constraint can still lower the body further.
Add the [calibrated trunk rotation](pivot-trunk.md) about the first spine joint without moving the feet.

At walking onset or after 0.8 s, blend from the last solved local pose
to the sampled clip over 0.2 s. Restore untouched animation channels
before each mixer update. Discard state on a new fall, long display
gap, change of surface or loss of detailed animation.

# Invariants

Keep the replicated root and incoming pose untouched. The landing
height belongs to one instance. Only the shoe layout is shared.
Stair and Passy crossing fits have priority over the flat plane.

# Cost

Two extra shoe samples per pivot draw, plus the ordinary two-link
fits. Per-actor buffers hold the raw and blended local skeletons.

# Failure modes

A missed observation can skip a lift. A partial turn can leave a
shoe airborne until the blend begins. Its lateral pressure estimate does not
solve balance or contact forces. The walking blend can slide.

# Alternatives

The idle clip requires no placement state. A single planted toe
permits heel rotation. Keeping both shoes planted twists the legs.

# Oracle

See the [level pivot comparison](../oracles/pedestrian-impact.md#level-pivot-comparison).

# Reuse

Apply only on a level landing after a physical cooldown. Measure
angular travel from the displayed root, including wraparound.

[^leg]: [Native foot placement](https://github.com/smichea/osage/blob/main/crates/osage-humans/src/stance.rs).
