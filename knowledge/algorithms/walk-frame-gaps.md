---
type: Algorithm
title: Measuring page activity between walking frames
description: Separate measured prediction spans from uncovered time and replay extra draws at observed timer completions.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walk-frame-gaps.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing]
sources:
  - id: gaps
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Page activity between draws
generated: { by: "OpenAI/Codex", at: "2026-12-16T10:14:37Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Long draw gaps can leave the same predicted foot visible through several regional updates. A page may still process walking commands between draws[^gaps].

# Idea

Measure the union of observed synchronous spans on one page clock. Use completions of actual interval callbacks as candidate draw times.

# Method

Round timestamps to integer microseconds. Split each draw-start gap over 50 ms into drawing, exit, time before the next entry and work before the next draw. Clip prediction steps, reconciliation and timer entry through send completion to the third interval. Sort by start and advance a cursor through the union, recording total coverage and the longest interval between observations.

Keep interval callbacks fully contained between frames, including in short gaps. Deduplicate their completion stamps and merge them with recorded draw starts in the [turn replay](walk-turn-prefix.md). At each completion use elapsed time since the last retained or added draw. Preserve all original draws including ties.

The [optional browser probe](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#browser-tasks-during-long-gaps) also intersects long tasks with the interval before next entry. Subtract the original walking coverage from their combined union. Keep rendering phase overlap separate.

Replay [the projection timer](walk-projection-timer.md) separately.
Order draw completions, subsequent draw starts, release and send
completions on the page clock. Delay a due timer through contiguous
busy spans at the nominal alignment. Process events at the delivery
instant before the timer. A new draw or release cancels it. Only
the driver can see page spans and future events.

The [Chromium timeline](../oracles/walk-display-timeline.md) adds short tasks on the page thread and measures uncovered time before and after a unique display event between callbacks.

To vary host latency, shift each requested timeout before applying
page occupancy. If the shifted instant lies inside a busy span, move
it to the end and repeat for adjoining spans. Continue processing
intervening send completions, accepted poses and new frames. Only
the four most recent send completions before the first projected
draw affect its initial history. Use the last accepted queue state
at that draw, including any verified step that filled the command
window after the accepted pose. Check the command head at every
projection. A cancelled request can be replaced in a later gap.

# Invariants

Require a single uninterrupted page realm and ordered frame stamps. Exclude worker activity, key events and frame-driven sends from the interval candidates. Replays nested inside reconciliation contribute no extra time.

# Cost

Sort the event spans once. The offline check scans spans for each frame and merges ordered completion and draw lists in linear time per window.

# Failure modes

A timer sample only exists when the callback reaches send. Uncovered time can include other work. Zero-duration spans can mark activity at the clock resolution. Extra draws have no cost in this replay and need not correspond to screen presentations.

# Alternatives

Use the fixed gap controls to isolate the effect of presentation frequency.

# Oracle

The [transport experiment](../oracles/walk-transport.md) checks trace identity. The [boundary tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-walk-restart.mjs) cover clipping, nesting, realm changes and timestamp ties.

# Reuse

Only merge events that share the same page clock and recording interval.

[^gaps]: [Page activity between draws](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#page-activity-between-draws).

The [restart dispatch check](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#callback-dispatch-and-closed-sweep-reuse) joins each walking mark to its enclosing animation callback on the page thread. Match the next callback's numeric ID to a request in the preceding callback. Keep unmatched delays unknown. Clip task coverage to the gap between callbacks and count thread CPU only for complete tasks without nested duplicates. Reconciliation spans are measured independently between draw completion and page entry.

For the [additional camera draws](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#main-thread-and-presentation-checks-for-additional-draws), clip the task union to each proposed callback. Expand Chromium spans by clock spread before looking for a contiguous fit. Translate the preceding pipeline by the shift in page time, keeping strict submission and display order and disjoint compositor draw intervals. Search from the first proposal once per gap. The optimistic control subtracts the union of reconciliation spans even from enclosing tasks. Neither result establishes actual dispatch.

For a [return callback](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#return-callbacks-before-key-release),
measure one contiguous page opening per insertion, including clock
uncertainty. Keep both original submissions in order. Subtract the
preceding display time from the earlier of the next compositor draw
and the last microsecond before release. If this interval is shorter
than the copied draw plus swap, even immediate readiness cannot fit.

For a [held preview](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#evidence-available-at-a-held-preview),
find a unique page task covering the full draw and another covering
the private receipt. Intersect both allowable shifts with the measured
clock spread. The difference between task starts is invariant under
the common shift. Bound the time before listener dispatch within its
own task separately.

For the [independent stream measurement](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#independent-opening-read-and-listener-clocks),
the shortest admission-to-read interval and expanded page tasks give
a lower bound on uncovered time. Report the largest continuous gap
separately. An application read is not a network arrival timestamp.
