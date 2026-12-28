---
type: Algorithm
title: Bounding the time for a walking admission notification
description: Sweep clock alignments to find the last usable update before the allowed number of missed samples is exceeded.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-held.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing]
sources:
  - id: timing
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Admission notification budgets
generated: { by: "OpenAI/Codex", at: "2026-12-13T22:18:41Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During a network restart, a movement update cannot use a regional admission until its notification arrives. The opening must also be known. Display opportunities and their clock alignment determine whether even a perfect correction could still meet the error target[^timing].

# Idea

Hold one alignment throughout the interval. Vary it only at the offsets where a sample changes visible frame. Maintain the number of misses on each frame and locate the first one beyond the allowance.

# Method

Start at the smallest host-minus-display offset. For each host sample, enumerate compatible displays from newest to oldest. At the difference between sample time and a display timestamp the sample switches to the preceding frame as the offset increases. Group equal transitions. Count the errors for each alignment interval before applying its transitions.

Scan the frame counts in order to locate the first excess miss. A perfect correction must start by that frame. Subtract regional admission from its last available update time. Reject an update before page observation of the opening. Keep separate results for a late opening and an already acceptable baseline.

For page updates intersect the host-minus-page interval with the display alignment interval expanded by the measured clock spread. For a hypothetical compositor update use the display clock directly. Its offset relative to the page is constrained by both the spread and the two clock intervals.

The [bounded replay](walk-local-opening.md) tests actual correction paths. Read the first FIFO snapshot reaching the moving command, including its head and tail. Do not merge later extensions at the same timestamp. For each delivery delay, the first usable draw requires a host-minus-page offset at least equal to arrival minus draw time, and strictly below arrival minus the previous eligible draw time. At equality the earlier draw wins. Intersect with the measured clock bracket. Score each feasible trajectory inside its own interval, conservatively including the upper endpoint for display uncertainty. Use the four-step control if no early draw remains.

# Invariants

At equality the new frame is visible. Apply simultaneous changes as a group. Keep the opening and update on comparable clocks. Earlier presentation and later update are distinct experiments. Never combine both gains in the same bound.

# Cost

For F frames, N samples and C sample transitions, the sweep uses O(F + C) storage and O(N log F + C log C + (C + 1) F) time for a fixed regional history indexed per sample.

# Failure modes

The result assumes successful delivery and a perfect replacement from the first eligible frame. A sufficient timing budget cannot guarantee a usable position. The constant alignment assumption excludes varying clock drift. The compositor stages provide timing controls, without implying a page can change a submitted frame.

# Alternatives

The [replay bound](walk-replay-floor.md) permits a different alignment at each sample and restricts the available positions to recorded paths.

# Oracle

Use the [display audit](../oracles/walk-display-timeline.md) and [boundary tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test-door-held.py). Compare with direct replay at and just beyond every clock transition on an integer fixture.

# Reuse

Supply ordered updates, visible frame times, a fixed reference history and an error threshold. Use the actual network profile for delivery scenarios.

[^timing]: [Admission notification budgets](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#admission-notification-budgets).
