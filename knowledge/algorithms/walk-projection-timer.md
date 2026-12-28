---
type: Algorithm
title: Deciding on a single projected draw from completed sends
description: Use observed frame cost, recent prediction calls and actual timer delivery to dispatch or veto a copy.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walk-projection-timer.js
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing]
sources:
  - id: timing
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Checking recent send intervals before dispatch
generated: { by: "OpenAI/Codex", at: "2026-12-16T10:31:58Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A favourable opening in a recorded page timeline can depend on
future work. The browser has to decide before that work is known[^timing].

# Idea

Use only the last projected draw and four completed prediction sends.
Charge the timer delay to the available budget when it fires.

# Method

Create a fresh consumer per opening. Record send completions even
before the first projection. After a draw require a horizontal gap
of at least 0.1 mm to its selected point and a duration of at most
11,111 µs. Wait until both 16,667 µs after sampling and 1,000 µs
after completing the draw.

At the first eligible send completion issue one immutable ticket due
1,000 µs later. Keep updating the send history. On delivery check
ticket identity, the latest send time and its pending command count.
Require four calls and at least four pending commands. Reserve one
third of the shortest completion interval. Round the other two
thirds down to whole microseconds and subtract the time since the
latest completion. Dispatch only if this covers the draw cost.

Invalidate at the start of the next original draw. A cancelled
ticket may be replaced after another eligible draw. Release closes
the consumer. Report the draw index, duration, due time, decision
time and outcome. Include the observed intervals and budget on
delivery.

The optional scheduler owns a host timeout and a monotonic clock.
Check alarm identity on wake, including after an early wake is
rescheduled. Close on abort or loss of visibility. Validate the
predictor, grant, opening, panel, graphics state, draining state
and command head again on delivery. Clear pending callbacks on entry
to each original frame. Remove observers before reporting a terminal
decision.

At delivery subtract elapsed time since the send from the 11,111 µs
refresh budget as well. A copy must fit both this and the cadence
budget. The scheduler records the decision without calling a renderer.

# Invariants

Use one monotonic microsecond clock. A callback for an invalidated
ticket cannot spend a replacement. Either dispatch or veto ends the
attempt. A decision does not itself render or change prediction.

# Cost

Fixed storage and constant work per event. The separate offline
driver sorts the recorded events and page spans.

# Failure modes

A timer can be late. Past sends do not guarantee future capacity.
The pending count describes the last send. A draw can fit this
budget and still miss presentation.

The [event driver](walk-frame-gaps.md) replays the scheduler at a
range of host delays before applying page occupancy. A run can
cancel several requests before dispatch or veto. The independent
gap calculation checks every decision and scores presentation
timing after the choice. This assumes unchanged page work and
compositor delays.

# Alternatives

The [capacity search](walk-projection-capacity.md) uses future
events to bound possible gains.

# Oracle

The [walking replay](../oracles/walk-starts.md) delivers events
from a saved visit. The [notice check](../oracles/walk-notice-draws.md)
compares its full record with an independent decision per gap.
The [simulated clock](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#checking-timer-delivery-with-a-simulated-browser-clock)
checks the scheduler separately, including stale alarms, session
changes and the delivery budget.

The [page observer](../oracles/walk-display-timeline.md) can retain
one frame index per projected display and one request and outcome
per armed timeout. The scheduler itself still uses fixed storage.
The observer releases the opening and session on shutdown and
reports invalid frame bindings when collecting the measurement.

A page mark identifies the enclosing timer task on delivery.
[Compare the observed wake](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#separating-timer-overhead-from-page-work)
with the simulation after separating this task from other occupancy.

# Reuse

Supply the original ticket on delivery or delegate timeout ownership
to the scheduler. Call `beginFrame` before an original frame and
`close` on session loss. A transient grant change between observations
cannot be detected from the next snapshot alone.

[^timing]: [Send cadence](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#checking-recent-send-intervals-before-dispatch).
