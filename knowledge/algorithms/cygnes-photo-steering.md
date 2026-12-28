---
type: Algorithm
title: Cygnes photo steering
description: Walk between ordered photo points with a turn limit and a progress timeout.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/courtyard-guide.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, walking, steering]
sources:
  - id: turn
    resource: https://github.com/mrdoob/three.js/blob/r187/src/math/Quaternion.js
    title: Three.js bounded rotation
generated: { by: "OpenAI/Codex", at: "2026-12-18T08:05:34Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Follow the local [photo walk](../modules/cygnes-photo-trip.md) on foot. Looking across an ordered corner can steer into a wall.

# Idea

Use the walking replay's direct pursuit and bound each turn[^turn] on the horizontal plane. Recompute the bearing after capsule contact.

# Method

Consume intermediate stops within their usual radius. Stop inside 45 cm of the held photo point. Otherwise wrap the signed yaw error with atan2 of sine and cosine, limit its magnitude to 120° per second and advance only if the residual is zero. Reset a three second timer when changing target or improving the best recorded range by at least five centimetres.

# Invariants

Only the existing controller moves the body. The player explicitly releases each photo stop. One tick turns at most two degrees at 60 Hz.

# Cost

Constant additional state per active walk. One bearing and one wrapped turn per active tick. Each waypoint advances at most once.

# Failure modes

A blocked path stops the guide. It cannot find a detour or recover a missed corner behind a barrier. Manual input and a fresh activation can recover.

# Alternatives

[Kart steering](../modules/kart-racecraft.md) uses speed-dependent lookahead. Here an in-place turn keeps the capsule near each corner before entering the next leg.

# Oracle

[Guided photo stops](../oracles/grenelle-route-geometry.md#guided-photo-stops) exercises a fixed pose, both legs, the turn bound and browser interruptions.

# Reuse

For local walks with known collision clearance. Check stop radii and maximum stride for other routes.

[^turn]: [Three.js r187 Quaternion.rotateTowards](https://github.com/mrdoob/three.js/blob/r187/src/math/Quaternion.js).
