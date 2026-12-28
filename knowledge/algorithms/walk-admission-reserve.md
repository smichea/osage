---
type: Algorithm
title: Reserving a walking admission repeat
description: Recover one send only when a newer cumulative tail covers a waiting update.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-held.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing]
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Reserving a repeat and coalescing later admissions
generated: { by: "OpenAI/Codex", at: "2026-12-13T23:21:16Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A [repeat at equal send count](walk-admission-repeat.md) can omit evidence that the page needs. At the first admission the sender cannot assume another extension will occur[^replay].

# Idea

Reserve one extra send in advance. Recover its cost only when a newer cumulative update is available before a pending one must leave.

# Method

Send the first tail immediately. At the copy timer (initially 16,667 microseconds) repeat it unless a newer tail has already been sent. A newer tail at the timer takes priority. With no hold, transmit all later updates immediately.

Otherwise hold each subsequent update until its deadline. If another extension arrives by that deadline, send the newer tail immediately, discard the older one and disable holding for the rest of the drain. If the deadline expires first, send the waiting tail and try again with the next extension. Flush the last pending tail even when no replacement arrives.

Apply delay patterns in transmission order, including packets lost at send time. Compare intact delivery, loss at the initial instant and loss through 16,667 microseconds inclusive. Apply each window to the original and modified schedules. Sweep a separate copy timer from 17 to 33 ms in whole milliseconds while leaving that loss window fixed and disabling holds.

# Invariants

A copy cannot depend on observed loss. The last tail must be transmitted. A recovered or cancelled reservation preserves the original message count. A spent reservation costs one additional message. Coalescing consumes at most one update.

# Cost

Constant sender state and linear work in the number of extensions. The offline [display audit](../oracles/walk-display-timeline.md) reuses trajectories only when the ordered delivery draws, tails and clock interval agree.

# Failure modes

Holding can delay useful progress even if no replacement arrives. A burst can erase both early transmissions. A timer beyond the tested burst can still fall inside a longer outage. An alternating delay pattern changes phase when an extra message is inserted. Inspect the fixed delays separately.

# Alternatives

Keep the reserved copy without delaying later updates or omit the copy entirely.

# Oracle

The [frame replay](../oracles/walk-starts.md) applies the regional estimate after receipt. Compare paired upper endpoints under matching loss and delay conditions. Test cancellation, deadline ties, a terminal pending update and both early packets lost.

# Reuse

Require an ordered cumulative stream from one drain and a real budget for one extra transmission. This replay measures hypothetical messages. The [dispatch probe](../oracles/walk-admission-dispatch.md) measures local timing and candidate envelope bytes. Transport capacity requires separate evidence.

[^replay]: [Reserving a repeat and coalescing later admissions](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#reserving-a-repeat-and-coalescing-later-admissions).
