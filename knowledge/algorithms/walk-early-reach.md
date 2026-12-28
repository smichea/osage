---
type: Algorithm
title: Bounding early walking recovery from the first usable draw
description: Separate misses before the page can use admission from misses forced by the travel allowance.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-held.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing]
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Early reach after opening and admission
generated: { by: "OpenAI/Codex", at: "2026-12-13T22:37:07Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A walking correction can arrive too late to rescue the moving second, or arrive on time with too little travel available at the remaining draws. These cases imply different changes to the recovery path[^replay].

# Idea

Hold the existing pre-receipt trajectory fixed. From the first draw with an observed opening and a [cumulative admission](walk-cumulative-admission.md), give an ideal walker the greatest possible progress along the approach. Ignore collision losses and lateral error.

# Method

Use the preceding drawn foot as origin. For each usable early draw project all confirmed foot positions onto the unit approach direction. Retain the greatest progress available so far, including zero. Add the draw budget to the previous reach, clamp to that maximum, then allow the same 0.1 mm tolerance as the trajectory audit. Repeat with one and two extra 60 Hz walking steps per usable draw.

At each host millisecond, subtract 10 cm from the projected regional progress. This is the least progress that could meet the horizontal tolerance. Compare it to every compatible displayed draw. Before the first usable draw use the measured error, including the speculative four-step approach. At and after fresh presentation give the ideal walker perfect tracking. Count a forced miss only if every compatible draw fails. Separately replay the actual extra travel against the open panel, returning to the normal limit on the first fresh draw.

A separate opening control immediately targets the fourth pending step when observation precedes notification. Keep the same travel cap and measure displacement from the stationary anchor while waiting. Recompute the reach bound from that branch’s own preceding foot.

# Invariants

Draw starts determine available evidence. Presentation feedback determines which foot is visible. The same receipt branch applies across the entire second. The first usable draw cannot borrow travel from earlier draws. Each extra-travel replay must miss at least as many early milliseconds as its lower bound.

# Cost

One pass over eligible draws and their confirmed positions, then a regional and display history lookup per host millisecond. Three reach values per draw cover the tested budgets.

# Failure modes

A low bound cannot establish that the target is attainable. It ignores lateral error and obstacles and allows the best compatible display at each sample. It applies to the tested straight approach with progress limited by the confirmed path and fixed earlier movement.

# Alternatives

Use the [stationary anchor bound](walk-local-opening.md) when no additional confirmation can arrive. Compare [projection limits](walk-projection-limits.md) after the first fresh presentation.

# Oracle

The [display audit](../oracles/walk-display-timeline.md) checks early counts against the original presentation score. The [frame replay](../oracles/walk-starts.md) applies additional travel only after receipt and before reconciliation.

# Reuse

Require an ordered approach, numbered local commands, verified arrival schedules, bounded clock uncertainty and complete presentation feedback.

[^replay]: [Early reach after opening and admission](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#early-reach-after-opening-and-admission).
