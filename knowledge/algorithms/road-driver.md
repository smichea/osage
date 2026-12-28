---
type: Algorithm
title: Seated Passy driver
description: Sweep a fixed driver and wheel into the existing daylight trim batch.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-body.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, traffic]
sources:
  - id: lathe
    resource: https://github.com/mrdoob/three.js/blob/r187/src/geometries/LatheGeometry.js
    title: Three.js r187 LatheGeometry
  - id: torus
    resource: https://github.com/mrdoob/three.js/blob/r187/src/geometries/TorusGeometry.js
    title: Three.js r187 TorusGeometry
generated: { by: "OpenAI/Codex", at: "2026-12-19T23:05:15Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [tinted cabin](road-cabin.md) shows an empty driver's seat in a
moving scripted convoy. The server sends car poses without occupants.

# Idea

Attach one illustrative pose to the shared opaque trim. Keep the
driver seated while the vehicle waits at a crossing.

# Method

Use sections like a lathe[^lathe] with independent centres and
elliptical radii. Sweep the torso and head upwards, then each sleeve
and hand forward to the rim. Use shared ring corners for smooth
normals. Sweep a square section around a tilted circle[^torus].
Place the centre on the instrument axis at local X = 0.335 m.
Store the first driver vertex so a test can hide the entire pose
without rebuilding or changing any other part of the cabin.

# Invariants

Only the daylight Passy traffic adapter requests the pose. Packing,
removal and visibility follow the same instance as the window trim.
The driver conveys no identity or replicated occupancy information.

# Cost

The torso, head, arms and rim use 36, 80, 64 and 96 triangles.
The 276 extra triangles per car add no draw calls or textures.

# Failure modes

The same stylised bust repeats in every car. The wheel has no
steering animation and the face lacks features. The design relies
on the shelf obscuring the lower body.

# Alternatives

A capsule lacks a readable seated profile. Articulation would allow
head turns and steering at the cost of additional pose data.

# Oracle

The [Passy checks](../oracles/paris-city-passy.md#daylight-car-glazing)
remove the final vertices at fixed camera poses. Opaque windows
must hide every difference. The geometry test checks bounds and
triangle area.

# Reuse

Keep the pose last in the trim buffer. Recheck the hands against
the rim and dashboard after changing the seating position.

[^lathe]: Three.js [LatheGeometry](https://github.com/mrdoob/three.js/blob/r187/src/geometries/LatheGeometry.js).
[^torus]: Three.js [TorusGeometry](https://github.com/mrdoob/three.js/blob/r187/src/geometries/TorusGeometry.js).
