---
type: Algorithm
title: Grade continuity along a centreline
description: Follow compatible heights across overlapping support intervals.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_support.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, navigation]
sources:
  - id: deck
    title: Closed deck spans
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/quay_acquisition.py
  - id: graph
    title: Street directory
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_streets.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T23:33:28Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A projected line may be entirely covered even when it would have to jump between decks. An endpoint graph[^graph] alone cannot distinguish the two heights.

# Idea

Represent each face intersection[^deck] by a station interval with affine height. Two spans can exchange support only during their height agreement window.

# Method

Enumerate candidate faces in the scene grid using the bounding rectangles of each chord and triangle. Sweep spans in start order. For each overlapping pair intersect the station overlap with the interval where the absolute elevation difference is at most 1 mm. A heap processes the earliest reachable entry into each span. From station s a transfer in [a,b] is possible when s ≤ b and occurs at max(s,a). Store the parent and station to reconstruct the longest reachable prefix.

# Invariants

Reaching a span earlier permits every later transfer along it. Station never decreases. A strict horizontal gap allowance of 1e-8 m follows the [deck interval oracle](quay-deck-spans.md). Across a tolerated gap compare the clamped endpoint elevations. A separate 1e-5 m run measures sensitivity without changing strict results.

# Cost

For K hits and P overlapping pairs the interval sweep costs O(K log K + P). The transfer heap adds O((P + K) log(P + K)) time. Large overlapping meshes can generate quadratically many pairs. The local index reduced candidate face tests from 972,498 to 58,592 across the block.

# Failure modes

Separate supports within tolerance can be conflated. The deck axis has gaps of about 5.27 and 7.46 micrometres. The entrance to Allée des Cygnes has a gap of about 0.05 micrometres. These observations concern the original deck. D-660 splits the terminal deck using the two actual ramp corners and removes the 51.4 nm gap on 28–26. The original island variant retains its original geometry. A projection break is not proof of an obstacle.

# Alternatives

Fixed probes miss tiny interruptions. Planar interval unions ignore vertical changes. Checking each axis separately can restart a query on a different floor at a junction.

# Oracle

Run `OSAGE_SKYLINE_VISIT="$MANIFEST" python3 -m unittest test_city_support` in `worlds/ville-paris`. Compare projected support for all 73 axes with an unindexed scan in original geographic order within 1e-5 m per axis. Synthetic cases exercise stacked floors, transfers inside overlaps, gaps below sampling resolution and an impossible transfer that would require backtracking.

# Reuse

Use the [support report](../modules/paris-street-support.md) to isolate candidate gaps before a body sweep.

[^deck]: The source deck clipper returns closed intervals for a finite chord.
[^graph]: Street search independently selects oriented links by mode.
