---
type: Algorithm
title: Yielding to the island visitor
description: Drive a local hatchback through one bridge crossing with an occupied stop and a finite destination.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-view.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, walking, traffic]
sources:
  - id: queue
    title: Osage regional road queue
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_queue.rs
generated: { by: "OpenAI/Codex", at: "2026-12-19T23:58:18Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A visitor can stop on the island crossing, turn back or run into
the path of a departing car. The offline photo walk has no
regional traffic feed.

# Idea

Use the straight motion of the [distant convoy](road-convoy-promotion.md)
and an occupancy check derived from [patrol arbitration](road-patrol-crossing.md).
The [regional queue](road-signal-queue.md)[^queue] remains the
baseline for physical vehicles and shared permission.

# Method

Measure distance against the bridge axis. Start at 85 m on the
+7.2 m lane when the visitor approaches the stairs. Advance at
60 Hz after resolving each walker step. For available centre
travel D, cap speed v so v / 60 + v² / 5 ≤ D. Limit acceleration
to 2 m/s² and speed to 5 m/s. Stop at 117.13 m, six metres short
of the crossing centre. Wait while the visitor occupies the same
level within four metres along the road and between offsets −14
and +9.8 m. Then target 210 m.

A walker ahead within 1.64 m of the lane centre imposes a nearer
limit 3.03 m short of their position even after departure.
Before walking, constrain the proposed displacement against the
nearest separating face of the car rectangle expanded to half
length 2.43 m and half width 1.34 m. Retain the tangent component.

Sample the deck at the centre, both axles and each side. Compute
pitch and bank from the height differences. Roll the wheels by
travel divided by radius. Update the [contact shadow](road-contacts.md)
when the pose changes. Each active tick, including the crossing
hold, supplies speed and its one-step difference over 1/60 s
to the [road voice](../modules/paris-road-web-audio.md#island-motor).
A camera frame alone cannot renew the receipt.

Drive the [upper rear lights](passy-brake-lights.md) from the
60 Hz speed change. Hold them at zero speed while yielding or
blocked. Release at launch or final parking. No regional timer
is needed for this local decision.

# Invariants

One trip per local load. No driver input, camera takeover,
regional pose smoothing or changes to the route collider.
The guide can pass a waiting car without leaving the painted strip.

# Cost

Five height queries per moving tick against the filtered deck
triangles. One [hatchback](road-body.md) and its contact patch.

# Failure modes

A sudden entry can require an immediate velocity change. The
rectangle approximates the chassis and ignores impacts, suspension,
camera occlusion and limbs. The terrain solver runs after the
visitor constraint. A different road or an obstruction that
redirects motion needs its own clearance study. The motor follows the straight drive without lateral work.
Brake light animation is absent.

# Alternatives

Use the regional solver for a convoy, physical contacts or
a signal shared between visitors. A fixed departure delay
would release the car into a stationary visitor.

# Oracle

[Island traffic replay](../oracles/grenelle-route-geometry.md#island-traffic).

# Reuse

Keep the geometry, painted crossing and stop in the same frame.
Recheck all four tyres and the full guided walk after a cook change.

[^queue]: [Regional car controller](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_queue.rs).
