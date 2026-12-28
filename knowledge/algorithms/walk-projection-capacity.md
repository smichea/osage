---
type: Algorithm
title: Fitting extra walking draws before prediction resumes
description: Bound additional camera callbacks with fixed page work and compositor order, then replay their collision sweeps.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-notice-draws.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing]
sources:
  - id: capacity
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Joint capacity before release
generated: { by: "OpenAI/Codex", at: "2026-12-16T10:31:58Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A camera can fall behind an already computed path when its movement per image is bounded. An idle page interval alone cannot establish that a new draw could be presented in order[^capacity].

# Idea

Copy the preceding draw into a gap between existing callbacks. Translate submission, compositor drawing and display by the same shift. Count opportunities before testing the actual camera movement toward the last known target.

# Method

For consecutive projected draws, distinguish admission by a
consumed notice from the pose horizon the idle builder can use.
Predict the smaller of that horizon and four points beyond the
built path. Intersect exact endpoint matches with a single
conservative page interval covering observed extension time
plus 6 ms. This interval does not guarantee idle dispatch.

Use [linked presentations](walk-presented.md). For each projected frame keep its callback duration, camera sample time and compositor stages. Start an insertion after callback completion and at least one refresh interval after the sample. End it before the acknowledgement that empties the prediction window and before the next callback. Leave a refresh interval before that callback.

Intersect these bounds with strict submission and display order. Separate compositor draws by their service time, allowing overlapping swap intervals. Exclude page tasks, walking operations and long tasks. Use one clock alignment across the whole run. Test every integer shift in the observed uncertainty range. Separately expand all task intervals by that uncertainty to find starts safe across alignments.

Within each gap take the earliest start and advance by at least the maximum of the callback cost, refresh interval and compositor draw duration. Equal copies have the same deadline. Moving one earlier leaves at least as much room for later copies. Binary search the greatest common fraction of callback work permitting the required count.

For an already computed path, subtract only measured active passer pose work to bound reuse. Preserve player evaluation and clip switches. Bound the district clock within setup by excluding disjoint work known to follow the clock read. Subtract the removed path duration from the interval between callback starts. Widen it by the remaining district uncertainty on each side.

For fresh eligible groups compare the resulting age interval with 50 ms. Also grant an immediate clock read on entry and find the longest contiguous window starting before expiry by bisection. Repeat without the age deadline to measure the saving needed if every pose is updated. Both budgets apply to one copy in the gap.

For movement, retain maximal per-gap count vectors at each cost.
Any smaller vector can use prefixes of the same slots. The feasible
sets are nested as work decreases, so skip intervals with identical
maximal vectors at their endpoints. Keep each vector at its highest
cost. Repeat with a strict display deadline for inserted images.

Advance the original draw and every feasible number of copies from
each reachable foot. At the fixed four-step cap all positive time
increments give equal movement budgets. Merge only identical 3D feet
at the same draw and keep the fewest copies. Check each winning subset
with the actual timestamps and compare all final coordinates.
For the same alignment, merge translated displays with the original
presentation times. Select the smallest strictly positive lead over
release. Use the replayed feet even on original draws, since earlier
copies can change their positions. Compare with the same final
destinations to measure the gap still visible before release.

To minimise the visible gap itself, partition alignments by the last
original strictly before release. Counts can dominate each other
only within one partition. Discard late copies because ordered
display prevents them from affecting any earlier image. Search
through that last original and its visible copies. Two different
feet there may coincide on a later draw, so score them before
continuing the winning schedule. Include the empty schedule at full
cost in each partition. Break ties by higher retained cost and then
fewer copies. Measure improvement over the empty schedule at the
winning alignment. Repeat using only full-cost schedules.

For a decision without future observations, arm once a projected
draw has a horizontal residual and meets the chosen cost budget.
Use the sample plus one refresh interval and allow at least 1 ms
after completion. The send variant waits until a prediction send
call ends at or after this time and requests a timer 1 ms later.
Model timer delivery at the first nominally unoccupied instant.
Cancel a stale request on a new draw or release. Once dispatched,
score against future page work, refresh spacing, release and
compositor order without retrying on conflict. Expand task times
by clock uncertainty for scoring only. Compare timely replay with
the unmodified guarded foot. This assumes prompt timer delivery.
For each free interval intersect the start bounds with the interval
ending one copy duration before the next occupied span. Keep all
inclusive start ranges. Pack equal copies across ranges by carrying
the previous start plus spacing. For diagnostics subtract the actual
dispatch time from each bound and check that zero is included exactly
when the copy passes all timing and display checks.

For a stricter send decision, require the triggering call to remain
the latest completed one, with at least four pending commands at
that call. Require four completed calls and reserve a third of the
shortest of the three intervals between their completions. Round
the two-thirds budget down to microseconds and subtract elapsed
time since the triggering call. Veto if the full copy cannot fit.
Do not retry or select another gap. Past intervals give a heuristic
budget and cannot promise a free interval in the future.

For a [measured wake](../oracles/walk-display-timeline.md), apply
the same window test at its recorded time. Score once with all tasks
and once without the task containing the timer mark. Keep separate
page intervals in both. The second score may omit other work in the
same task and gives an optimistic bound.

# Invariants

Retain every original command and image. Replay each proposed sweep against the recorded panel and selected path point. Preserve the four-step travel cap. Report the margin between translated display and release separately from callback completion.

# Cost

For A alignments and N occupied spans across the gaps, sorting and scanning costs O(A N log N) per trial fraction in addition to visiting each gap and emitted slot. The count threshold takes at most ten bisections. The movement search can visit all 1000 fractions. At each fraction compare pairs of count vectors across alignments for componentwise dominance. Collision replay can grow exponentially with the number of gaps if every choice produces a distinct foot.

# Failure modes

A timing slot can yield zero movement. A newly inserted image can reduce travel on a later image. A schedule that fits cannot guarantee browser dispatch, unchanged workload or a useful display before release.

# Alternatives

The [frame gap audit](walk-frame-gaps.md) measures the timing of the original images without introducing extra sweeps.

# Oracle

Use the [notice draw comparison](../oracles/walk-notice-draws.md) with an archived control. Check the original collision replay before evaluating added draws with the [walking replay](../oracles/walk-starts.md).

# Reuse

Apply the earliest-start rule only within gaps with equal copy costs and fixed neighbouring events. Recompute the collision path for each selected schedule.

[^capacity]: [Joint capacity before release](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#joint-capacity-before-release).
