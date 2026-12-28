---
type: Algorithm
title: Bounding the first walking step after rest
description: Limit elapsed time inherited from a neutral interval when the page begins moving.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/prediction.js
licence: MIT OR Apache-2.0
status: draft
tags: [prediction, walking, browser, timing]
sources:
  - id: timing
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Walking after a timed turn
generated: { by: "OpenAI/Codex", at: "2026-12-13T12:26:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A delayed 60 Hz timer reads the current keyboard state once and can integrate up to six steps. A new press can therefore move the walker through time that elapsed while standing still[^timing].

# Idea

When the movement vector changes from zero to nonzero, preserve at most one interval of prior elapsed time. The bounded mode waits for the next timer call. The wake mode checks for one due step inside the keyboard event.

# Method

Let the step duration be `h` seconds, the remaining fraction `r` seconds, the last timer sample `s` milliseconds and the key handler time `k` milliseconds. Replace `s` by `max(s, k - 1000 * (h - r))`. The timer continues to clamp elapsed time to 100 ms before integrating whole steps.

In wake mode set the remainder to `min(h, r + (k - s) / 1000)` and the timer sample to `k`. If a step is due, run the usual step and send loop immediately. Otherwise the next timer call inherits the partial remainder. The regular timer stays on its existing schedule.

# Invariants

With a remainder in [0, h), the replacement lies between the previous sample and the key handler. It cannot grant simulation time. The available time at the key is bounded by one interval. Holding a direction or repeating a key does not reset the clock. Releasing one of two opposing keys can begin movement too. Pending commands, their collision history and the region's fixed substeps are unchanged.

# Cost

Constant time on key transitions and no additional timer or network traffic to signal the policy.

# Failure modes

Synchronous collision handling and network offers can extend keyboard dispatch. A stall after the press can still group multiple steps. Keyboard sampling remains discrete and a short tap can fall between samples. A client can still lead the region while a correctly numbered movement is in transit. Contact with a changing door can also cause error at the same sequence number.

# Alternatives

Resetting the remainder to zero on every press can delay the first movement by a full interval. Integrating an event history would preserve partial intervals across arbitrary direction changes and would require retaining those events until the next timer call.

# Oracle

The [page fixture](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-shared.mjs) varies the fractional remainder and stalls on both sides of the press. The [paired replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/summarize-door-admission.py) reconstructs the first batch from the predicted head at successive send calls. It checks the key-to-step interval, the number of simulated steps and their displacement. Compare [held feet by time and command](../oracles/walk-resumption.md).

# Reuse

Select `walk-clock=bounded` or `walk-clock=wake` on the Paris page. Compare the [key dispatch and first half metre](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#checking-for-a-due-step-in-the-key-handler). The default and Worker retain their existing clocks. Use the same monotonic clock for keyboard and timer samples.

[^timing]: [Timed turn and first movement batch](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#timed-turn-and-first-movement-batch).
