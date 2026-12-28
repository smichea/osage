---
type: Algorithm
title: Paris street fragments
description: Find the longest continuous partial grade on each excluded street and test it separately in both directions.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_support.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, navigation]
sources:
  - id: replay
    title: Partial profile construction and controller trials
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_walk.py
  - id: reference
    title: Exhaustive transfer relaxation
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/test_city_support.py
  - id: cases
    title: Inset and admission tests
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/test_city_walk.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T21:18:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Street geometry can continue beyond a visit's contact surfaces. A [grade prefix](paris-grade-continuity.md) starting at the first street endpoint misses later supported portions. Combining projected intervals can hide elevation discontinuities.

# Idea

Start at the first station of each face intersection. Reuse earlier searches whenever they already reached a candidate face at its own start. Keep one longest continuous fragment per excluded street.

# Method

Exclude axes with either a complete strict grade or a complete sensitivity grade from this separate report. Construct strict transfer windows once per remaining street. In increasing order of start station, search for the farthest reachable end with the earliest-arrival heap. Skip a future seed only if a previous search reached that face by its start. Resolve length ties in favour of the earlier start. Retain the witness in original scene metres.

Rebase stations at the fragment start, interpolating both endpoints and retaining every interior bend. Apply the static and [controller checks](paris-capsule-tracking.md) in both directions[^replay]. For a statically clear fragment with an initial support failure at a clipped boundary, retry once starting one capsule radius plus skin inside that boundary. Clip both the grade and the bend list. Require more than 50 mm remaining. Preserve the exact trial and the shorter trial separately.

# Invariants

Any continuous fragment can extend back to the start of its first face. Reaching a later seed at its own start allows every subsequent transfer from that seed. Entering it later may lose an earlier exit. The strict 1 mm vertical seam and 1e-8 m horizontal tolerance stay unchanged. The checkpoint search rejects partial replay records. Successful lengths count each axis at most once.

# Cost

For K spans, P overlapping pairs and S searches the transfer sweep takes O(K log K + P) and repeated heap searches take O(S (K + P) log(K + P)) in the worst case. On the pilot the search used 31 of 179 possible starts. Static and controller replays incur additional work.

# Failure modes

A fragment can end precisely at the edge of a triangle where the controller finds no initial support. Retreating along the line does not guarantee perpendicular clearance from the edge. A shorter fragment can succeed where the longest fails. Different street axes can overlap, so lengths are cumulative along the source lines. They do not measure unique ground coverage, a connected trip or pedestrian permissions.

# Alternatives

The prefix alone covers 49.544 m on the excluded axes. Projected support covers 249.261 m while ignoring elevation changes. The independent small-case control[^reference] tries every starting face and relaxes all ordered transfers until stable.

# Oracle

From worlds/ville-paris use the pinned street directory and local visit.

```sh
python3 city_walk.py "$STREET_ROOT" "$MANIFEST" "$REPORT" --fragments
OSAGE_SKYLINE_VISIT="$MANIFEST" python3 -m unittest test_city_support test_city_walk
```

All 48 excluded axes agree with the exhaustive search. Of those, 27 have no positive supported length, 20 have a horizontal gap beyond the sensitivity allowance and one has incompatible grades despite projected coverage within that allowance. On TRONROUT0000000000193212 the avenue faces at station 14.009 m differ in height by 150 mm.

The 21 longest fragments total 216.517 m. Seven pass at the measured boundaries for 89.845 m. All nine additional starts clipped by 308 mm pass, contributing 74.266 m. Together they account for 164.111 m across 16 axes[^cases]. Five candidates lack a static witness. The underlying full-axis inventory is unchanged.

# Reuse

Read the original intervals and gaps in axes, the first controller outcomes in replay and any second outcomes in inset. The complete list names axes handled by the ordinary [street replay](../modules/paris-city-walk.md).

[^replay]: Controller comparisons retain original support, lateral and vertical thresholds.
[^reference]: The exhaustive oracle also tests early exits and equal-length ties.
[^cases]: Separate tests check clipped bends, interpolated heights and rejection by checkpoint routing.
