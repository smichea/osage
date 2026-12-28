---
type: Algorithm
title: Continuous approaches to a Paris stop
description: Replay both parts of a street through a turn to a separately tested stopping point.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_walk.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, navigation]
sources:
  - id: replay
    title: Visit controller replay and plane sweep
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-walk.mjs
  - id: controls
    title: Cross slope and ceiling controls
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-walk.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T18:51:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Passing a street and its [short approach](paris-endpoint-clearance.md) in separate trials can conceal a failure at the turn. Longitudinal height change can also vanish across a steep cross slope.

# Idea

Trace a single floor profile for each path from a street endpoint through the junction and into the stop. Use the steepest supporting face for an additional static clearance test.

# Method

Split the polyline at the [nearest point](paris-checkpoint-gaps.md). For an island axis resolve the verified three-link promenade and count the preceding segments before splitting. Keep all intermediate bends, reverse the second half and append the exact stop in visit coordinates. Exclude incomplete profiles and reject an endpoint elevation change exceeding one micrometre.

Collect distinct floor faces in the continuous profile. For every upward unit normal n compute the required vertical correction (radius + skin) times (1 / n.y − 1). Reject the candidate if the largest correction plus skin exceeds 90 mm. Add the maximum to every static witness point and check the whole translation with both the [rounded cover](paris-sweep-cover.md) and [triangle separation](paris-grade-clearance.md).

Walk the original grade in each direction without a reset at the junction. The optional tracking retry restarts at the endpoint[^replay]. Require completion in both directions and a pair of successful static checks on the same candidate.

# Invariants

The support profile and controller replay span the entire turn. The static offset never moves the controller, target or contact geometry. The original cast, longitudinal correction and full plane correction retain separate results. A stop has no pedestrian permission or checkpoint arrival credit.

# Cost

Two full profiles per interior junction. The [contact index](paris-contact-bounds.md) resolves each distinct support face through the ordered ranges of its shape name. The two Bir-Hakeim covers took 966 and 569 queries. A controller retry can repeat an entire approach.

# Failure modes

A uniform lift may hit a ceiling on a flatter part. It is a sufficient clearance candidate and can miss other solutions. A passing static path and a successful controller replay do not establish that the controller follows that exact lifted path. Incomplete grade evidence remains visible.

# Alternatives

D-579 checks the isolated chord. The original casts still report contact on both combined routes. The longitudinal lift fails to establish separation on the final cross slope. D-580 adds a constant 9.199 mm static lift on these routes.

# Oracle

Use the [checkpoint command](../modules/paris-city-walk.md) and run `python3 -m unittest test_city_walk` with the registered municipal edition and Passy visit. The level cross-slope fixture needs a correction despite zero longitudinal rise. Adding a low ceiling defeats both raised checks[^controls]. A steep plane exceeds the lift limit.

On the 692.723 m approach, the strict profile completes after a tracking retry in 29,707 forward ticks and returns in 29,688. The 12.216 m approach takes 524 and 532 ticks and needs the 10 micrometre gap allowance. Both reach the prescribed stop within 25 mm. The target 300 mm beyond it remains obstructed.

# Reuse

Read `checkpoints.stop_routes` for route metadata, exclusions and detailed replay. Compare `through.planes` with the original `witness`, casts and controller traces. Preserve the separate direct replay.

[^replay]: The controller checks lateral distance, floor contact and grade on each tick.
[^controls]: The control tests the full scene after applying the lift.
