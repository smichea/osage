---
type: Algorithm
title: Paris endpoint obstruction
description: Detect unreachable capsule poses and replay shorter approaches on a single plane.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-walk.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, navigation]
sources:
  - id: three
    title: Three.js r187 triangle projection
    resource: https://github.com/mrdoob/three.js/blob/r187/src/math/Triangle.js
  - id: fixtures
    title: Visit capsule obstacle controls
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-walk.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T18:48:30Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A failed controller and an inconclusive [sweep cover](paris-sweep-cover.md) cannot distinguish an impossible endpoint from a poor approach.

# Idea

A single triangle point inside every accepted capsule proves that the target is obstructed at the prescribed grade. Use the common vertical extent of all allowed capsule spines.

# Method

With a 0.57 m half segment, 0.87 m centre height and ±0.09 m foot allowance, the common spine extends from 0.39 m to 1.35 m above the target floor. At both ends and the midpoint, find the closest triangle point[^three] on each candidate face. Keep the largest positive difference between radius and the sum of distance, horizontal allowance and numerical guard. By the triangle inequality the same surface point remains inside the capsule throughout the 25 mm horizontal disk. Check the named obstacle with Rapier at the centre and four horizontal extremes at each of three heights.

For a straight chord supported by a single plane, use its upward unit normal n. Holding horizontal position fixed requires a vertical lift of (radius + skin) times (1 / n.y − 1) to retain normal clearance. Starting 75 mm before the obstructed target, try successively shorter prefixes. Test the lifted sweep with the cover and triangle separation. Replay the controller on the original grade in both directions. Report the first successful stop separately.

# Invariants

Retain the original chord, failure, tracking retry and endpoint. A stop never changes the arrival totals. Keep the 90 mm vertical limit including skin on the static lift. Reject a shortened approach if any Rapier endpoint probe disagrees.

# Cost

Three [contact hierarchy](paris-contact-bounds.md) queries with box rejection and at most 15 Rapier overlap probes per connector. At most 16 shortened static trials and two controller directions per surviving trial, including possible tracking retries.

# Failure modes

A missing witness is inconclusive. The proof concerns the chosen floor and static contact geometry. It does not exclude other elevations. The guard is a numerical precaution. The discrete stops do not establish the closest reachable point.

# Alternatives

The [longitudinal correction](paris-grade-clearance.md) omits cross slope. Changing controller tolerances cannot remove a proven obstacle inside the existing tolerances.

# Oracle

Run the [street replay tests](../modules/paris-city-walk.md). The fixtures[^fixtures] check a thin rail, small clearances, a low obstruction and a synthetic stop. At Bir-Hakeim the nearest witness lies 27.33 mm from the common spine on promenade wall face 22. All 15 probes overlap. Accounting for the full plane raises the static correction from 0.696 to 9.199 mm and exposes the wall in both static checks. Trial four stops 300 mm short on the prescribed chord. The controller finishes 311.3 mm from the target in 72 ticks and returns in 71 ticks. The full chord remains blocked.

# Reuse

Inspect the approach field of a [checkpoint replay](paris-checkpoint-gaps.md). The surface and spine coordinates are in the visit frame. Use [continuous approaches](paris-stop-routes.md) to check the turn from the street into the stop.

[^three]: Triangle.closestPointToPoint uses the triangle Voronoi regions.
[^fixtures]: The controls use the visit capsule, Rapier and fixed obstacle triangles.
