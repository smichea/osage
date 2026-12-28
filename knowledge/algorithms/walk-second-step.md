---
type: Algorithm
title: Scheduling the second walking step
description: Share a fixed-step clock between the regular walking timer and a timeout or frame callback.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/prediction.js
licence: MIT OR Apache-2.0
status: draft
tags: [prediction, walking, browser, timing]
sources:
  - id: timing
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Keyboard start and the next step
generated: { by: "OpenAI/Codex", at: "2026-12-13T13:30:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A [synchronous first step](bounded-walk-start.md) consumes a full interval and leaves no fraction. The next regular timer can be early, then the browser can delay the following call. The regional queue may empty before the second command arrives[^timing].

# Idea

Give the page one more opportunity to check elapsed time after the key handler consumes a step. Keep the existing periodic timer and a single source of elapsed time.

# Method

When a neutral-to-moving transition has a full interval available, schedule a timeout for the ceiling of the interval in milliseconds. Use a fresh object to identify this pending callback. The timeout and the regular timer enter the same function. Read the monotonic time once, add elapsed time to the remainder with the usual 100 ms clamp, then update the previous sample.

If the regular timer consumes an interval, cancel the pending timeout. If the timeout fires early, schedule only the missing fraction. A callback whose identity is no longer pending returns immediately. Clear the timeout on a stop, actor change, suspension or abort.

The [frame variant](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#frame-boundaries-and-the-second-walking-step) stores the due time instead of scheduling a timeout. Check it at frame entry before reading the predicted position and again after drawing. Clear it on the first consumed step or cancellation. The display can use a step sampled at entry in the same frame. A step at exit only affects subsequent draws.

The [partial mode](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#carrying-a-partial-interval-into-the-first-frame-check) also handles a first step that was not due in the key handler. Let the retained time be `c` seconds, the interval `h` and the key timestamp `k` in milliseconds. If `c < h`, check at the first boundary on or after `k + 1000 * (h - c)`. The ordinary timer can consume that time first. When `c = h`, the synchronous step spends all of it and the frame check targets `k + 1000 * h`.

# Invariants

At most one extra timeout is pending. No callback adds credit for being scheduled. A second call at the same timestamp finds only the fractional remainder. A timer may integrate several steps when late. The 48-command bound and acknowledgement rules still apply.

# Cost

Constant additional state per page. A successful wake can cause a separate network offer. A timeout that fires early may need rescheduling.

# Failure modes

Both timers share the page event loop. Rendering or other tasks can delay both. An earlier client offer can also spend longer waiting for the next regional tick. In the [first two pairs](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#which-timer-ran-first) the periodic timer supplied every second step, including all four starts with the timeout armed.

# Alternatives

The wake mode relies solely on the regular timer after consuming one interval. A Worker has its own scheduling and message delays.

# Oracle

The [timer fixture](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-shared.mjs) invokes stale callbacks after cancellation and replacement. It also replays the same fractional street start under both frame policies in Rapier, checking first offer times, five cumulative command prefixes and final foot agreement. The [movement replay](../oracles/walk-resumption.md) verifies timer sources and bounds the number of integrated steps by the time between the first two samples.

# Reuse

Select `walk-clock=deadline`, `walk-clock=frame` or `walk-clock=partial` on the Paris page. Keep the ordinary timer running. Use the same monotonic clock and accumulator for both callback paths.

[^timing]: [Second-step deadline comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#second-step-deadline-comparison).
