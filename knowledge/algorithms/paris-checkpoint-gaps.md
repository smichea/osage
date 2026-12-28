---
type: Algorithm
title: Paris checkpoint gaps
description: Measure municipal target distances to street segments and test direct floor connections.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_walk.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, navigation, geometry]
sources:
  - id: placement
    title: Vehicle projection onto a directed road
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/bundle-road-vehicle.py
  - id: tests
    title: Checkpoint and physical replay tests
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/test_city_walk.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T18:44:34Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A target can share a municipal cell with a street yet have no walkable connection to it. Endpoints omit intermediate positions on long axes.

# Idea

Project each target onto the full survey lines[^placement] and retain separate minima for the complete survey, two-way static replay, strict two-way replay and the strict subset with documented two-way pedestrian access.

# Method

Use the [atlas controls](paris-atlas-stream.md) in Lambert-93. Verify the complete replay against the street directory. An axis passes static replay if the [static checks](paris-sweep-cover.md) supply a witness and the controller completes both directions, including any tracking retry. The strict subset requires the original floor gap tolerance.

D-615 adds a fifth minimum, `strictPrecisionReplay`, for strict axes that pass in both directions with the additional [single-stride retry](paris-capsule-tracking.md) available. Preserve the earlier four minima and choose direct connector trials from the original static replay set. A new success on an axis confers no pedestrian permission.

Read each geometry page once during the reduction. Check decoded bounds and compare the target's distance to the bounding box with each current minimum. Keep ties. Clamp the dot product divided by squared segment length to the unit interval. Take the first endpoint for a zero-length segment. Break equal distances by feature ID then segment index. Retain the fraction and projected location.

Audit the straight connection from the nearest static replay line to each target in each direction using the [floor index](../modules/paris-street-support.md). Replay both directions with the physical controller if a continuous floor exists both ways within the sensitivity tolerance.

# Invariants

Keep the source attribution, footprint, street directory, visit and contact digest with the report. Results never grant access or add an edge to the street graph. A missing evidence class yields a null result. Distances use projected metres and floor prefixes use scene metres.

# Cost

The reduction uses one decoded page and five minima per target plus per-axis eligibility. Worst case work is proportional to targets times segments. Bounds reduced projections from 9,156 to 8,692 for the original four minima and to 8,698 with the fifth minimum on the local pilot. This comparison excludes floor queries and physical replay. It establishes no time advantage.

# Failure modes

The nearest axis can occupy another elevation. A failed chord leaves detours unresolved. The floor check does not require the first surface to match the incoming axis grade. The connector flag therefore remains false. Even a successful isolated controller replay would still require an end-to-end route and access evidence.

# Alternatives

D-578 compares endpoint search, atlas membership and full segment projection. Three targets had a smaller survey gap than the nearest endpoint. At Bir-Hakeim the estimate dropped from 5.399 m to 1.971 m.

# Oracle

Run the [street replay tests](../modules/paris-city-walk.md). All 28 targets match an independent exhaustive perpendicular-distance calculation[^tests] within 1e-8 m. The pilot has 73 axes, 21 passing the original static replay, 14 strict and zero with the added pedestrian evidence. All 15 strict axes pass the additional precision comparison, with no change of nearest strict axis at any of the 28 targets. Only the Bir-Hakeim chord has a continuous floor in both directions. Its initial cast touches the promenade. The forward controller fails lateral tracking and stalls on retry at 1.693 m. The return completes in 84 ticks. The [endpoint check](paris-endpoint-clearance.md) identifies a wall and tests a shorter approach. No checkpoint is certified.

# Reuse

Use the axis ID, segment and fraction to reproduce a proposed connection. Preserve the separate raw controller and static reports for investigation.

[^placement]: The existing vehicle placement uses a clamped position along the bridge axis.
[^tests]: The exhaustive oracle uses triangle area for interior distances and checks endpoint distances separately.
