---
type: Algorithm
title: Pairing browser and compositor clock intervals
description: Bound stage counts when presentation timestamps share the browser offset and a second bounded correction.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-crossing-return.py
licence: MIT OR Apache-2.0
status: draft
tags: [timing, browser, walking]
sources:
  - id: timing
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#when-the-proposal-falls-behind
    title: Opening stage measurements
generated: { by: "OpenAI/Codex", at: "2026-12-15T18:35:46Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

One frame links a browser draw, renderer timestamps and compositor feedback. Assign each delayed sample to a stage while respecting the correction shared by all presentations[^timing].

# Idea

Partition each offset range wherever a regional step changes an observation. Test whether two intervals admit offsets within the compositor spread of each other.

# Method

Use the [single clock sweep](clock-window-totals.md) on draw and render instants over the browser range. Repeat on presentation and sample instants over the range expanded by the spread. Include steps exactly at the observation instant.

Intervals [a, b) and [c, d) can meet within spread s when a < d + s and c < b + s. The last interval on each side includes its own maximum allowed offset. Since the two maxima differ by s and every lower endpoint is already clipped, the final upper boundary can be omitted from this test.

Each interval has constant regional positions. Read them at its lower endpoint even if the two representatives differ by more than s. Score all observations for each feasible pair, then bound each total.

# Invariants

Every stage uses the same browser offset and every presentation uses the same correction within one evaluation. Each jointly late sample belongs to one stage. Separate maxima can occur at different alignments.

# Cost

For B browser intervals, C compositor intervals and N observations, test B × C pairs. Each feasible pair needs O(N log R) time for binary search over R regional steps.

# Failure modes

Independent drift invalidates the shared correction. Intervals that touch at an excluded boundary cannot share that offset. A threshold crossing identifies an interval of observation and cannot establish a cause.

# Alternatives

Sample independent worst cases for conservative bounds when timestamps have independent uncertainties.

# Oracle

The [crossing report](../oracles/door-crossing-return.md) checks the joint count against the opening grid. Unit tests cover zero spread, excluded boundaries, held frames and stage order.

# Reuse

Use with discrete state histories. Continuous interpolation may change scores inside an interval.

[^timing]: [Opening stage measurements](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#when-the-proposal-falls-behind).
