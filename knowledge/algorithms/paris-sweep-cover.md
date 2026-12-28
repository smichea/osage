---
type: Algorithm
title: Paris capsule sweep covers
description: Bound continuous upright travel using overlapping static rounded boxes in Rapier.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-walk.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, navigation]
sources:
  - id: baseline
    title: Independent triangle separation
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-clearance.mjs
  - id: controls
    title: Offline motion controls
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-walk.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T16:13:36Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A Rapier shape cast on the island ramp disagrees with [triangle
separation](paris-grade-clearance.md). Checking occasional poses would
miss an obstacle between samples.

# Idea

Enclose each entire swept capsule in a rounded box. A disjoint static
query on that box clears the interval. Require the independent
triangle test[^baseline] to agree on the same path.

# Method

Apply the [midpoint bound](lift-contact-clock.md) to a straight chord.
Yaw the box along horizontal travel. Centre it halfway between capsule
centres. Its core half extents are half the horizontal length, the
spine half length plus half the absolute rise, and zero. This contains
the translated vertical spine throughout the segment. Add a guard to
each extent and round by the unchanged 0.30 m radius. The guard is eight
times 2⁻²³ times the maximum of one metre, absolute centre coordinates,
horizontal half length and absolute rise.

Check the initial pose and all chords in order. Bisect intersecting
covers. Stop without clearance on a remaining overlap at 1 mm length,
depth 20 or after 16,384 queries. Use the existing grade correction
only on eligible floor hits. Preserve the original and corrected results.

# Invariants

Every accepted interval has a disjoint cover or two accepted children.
All static shapes participate. The staticReplay count requires both
geometry checks and both controller directions, including tracking
retries. The combined count retains the original cast requirement.

# Cost

The island run used 1,343 queries and 820 disjoint leaves over
296 corrected segments. The largest guard was 0.503 mm. A uniform
8 mm subdivision of the 701.578 m scene line would require at least
87,697 intervals. Execution times were not compared.

# Failure modes

An overlapping cover is inconclusive. The guard addresses numerical
rounding in this fixture and is no formal error bound for Rapier.
The tests assume a static world and fixed upright orientation.

# Alternatives

The original cast reports first contact. The box hierarchy establishes
a separate sufficient condition for clearance without changing that
report. Splitting the original casts alone retained the discrepancy.

# Oracle

Run the [street replay tests](../modules/paris-city-walk.md). The
fixtures[^controls] exercise a narrow opening, ceiling, initial overlap,
diagonal sheet, blocked and open inclines, reversal and exhausted budget.
The original island profile failed the cover check near 5.292 m.
The corrected profile passed both static checks. Across the 25 complete
profiles, 14 of 15 strict and seven of ten sensitivity-only axes also
completed both controller directions. The original totals remain 13 and
six respectively.

# Reuse

Keep the witness type with each result. The sensitivity-only island
replay supplies no pedestrian permission or surveyed height evidence.

[^baseline]: The independent check projects the swept spine and each nearby triangle.
[^controls]: The Node fixture uses the visit capsule and real Rapier queries.
