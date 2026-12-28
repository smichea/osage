---
type: Algorithm
title: Bounding event totals under one clock offset
description: Sweep the offsets where weighted events enter or leave a fixed observation window.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-crossing-return.py
licence: MIT OR Apache-2.0
status: draft
tags: [timing, browser, walking]
sources:
  - id: timing
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#one-second-after-restoration
    title: Equal observation windows on the return visit
generated: { by: "OpenAI/Codex", at: "2026-12-15T18:32:43Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A browser trace and a network cut use different clocks. Moving one event into the observation window can move another out. The same offset applies to every event from that clock[^timing].

# Idea

The total changes only when an event crosses a boundary. Group simultaneous changes before looking for extrema.

# Method

For an event at time t with weight w, its host time lies in [a, b) for offsets in [a − t, b − t). Sum the weights at the lowest allowed offset. For boundaries strictly above that offset through the upper bound, accumulate +w for entry and −w for exit. Visit the sorted boundaries and retain the minimum and maximum running totals.

Count outstanding promises just before an endpoint by adding one at the offer and subtracting one at settlement. Start before all tracked events. For two independent trials subtract opposite endpoints of their bounds.

For a grid anchored to a presentation, sweep the opposite direction. Hold the visible frames fixed and shift the grid on the host clock. A sample at relative time t changes regional position at offsets step − t. Evaluate the full grid at the lower bound and every change through the upper bound. Include the displacement endpoint in the sweep even when it is outside the lag sample set. Use integer grid intervals in sixtieths of a millisecond at 60 Hz.

# Invariants

Include the lower clock bound exactly once. Apply every change at the same offset before sampling the total. Use a single clock and consistent units for each sweep.

# Cost

For n events, sorting at most 2n changes costs O(n log n) time and O(n) space.

# Failure modes

Drift or independent per-event timing errors require a different uncertainty model. Missing events can invalidate a total even with exact alignment.

# Alternatives

Count certain and possible events separately for a conservative interval when offsets vary independently.

# Oracle

The [crossing report](../oracles/door-crossing-return.md) uses weighted bytes and signed promise counts. Tests cover a simultaneous entry and exit, an interior extremum and a settlement on the right boundary.

# Reuse

Use for counts or sums of fixed weights. Independently bounded totals need not attain their extrema at the same offset.

[^timing]: [Return visit measurements](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#one-second-after-restoration).
