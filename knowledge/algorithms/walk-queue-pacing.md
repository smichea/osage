---
type: Algorithm
title: Pacing walking input from regional queue reports
description: Adjust page or worker input timing during sustained motion when a fresh pose reports a queue.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/prediction.js
licence: MIT OR Apache-2.0
status: draft
tags: [prediction, walking, browser, timing]
sources:
  - id: cadence
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Sustained movement and the regional queue
generated: { by: "OpenAI/Codex", at: "2026-12-13T12:11:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

At 1.4 metres per second five forward commands can move a walker more than 10 cm. Commands from earlier timer callbacks may still be waiting for admission or application when the page begins the next batch[^cadence].

# Idea

Use the queue depth reported by an authoritative pose to adjust future command timing.

# Method

For an accepted pose subtract the applied sequence from the admitted tail. Use zero if the hint is absent or outside the range from the applied sequence to the head that existed at receipt. On the page, at each timer callback with at least one step due, remember the applied sequence and whether the sampled movement vector was nonzero. Discard one interval only when both successive vectors are nonzero, the applied sequence advanced, depth is at least four, at least two intervals are due and the predictor is outside a drain.

A dedicated worker often has only one due interval. After stepping, apply the same movement, freshness, queue and drain conditions but allow a single due step. Shift the next deadline forward by 1 ms. The timer may already be late, so this adjusts its target rather than guaranteeing a particular wake time.

# Invariants

A single applied sequence authorizes at most one reduction. The page keeps at least one due step. The worker keeps all due steps. No existing command, collision history, acknowledgement or regional substep changes. A key release that produces a neutral sample never triggers a reduction.

# Cost

Constant time and storage per pose and timer callback. No new network messages.

# Failure modes

A queue can empty while its report travels. The latest accepted pose may have spent time in transit even when its sequence just advanced. Discarded time reduces local walking speed. Check physical travel before claiming an improvement. This cannot correct a divergent door state after a network cut.

# Alternatives

[Bounding inherited time](bounded-walk-start.md) affects only a transition out of rest. Reducing the retransmission rate affects network load without changing the walking clock.

# Oracle

The [page fixture](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-shared.mjs) covers missing opportunities, invalid depth, repeated reports, rest and draining. The [paired replay](../oracles/walk-resumption.md) checks pre-cut decisions against accepted poses and numbered batches and measures regional travel to first contact.

The [worker trial](../oracles/grenelle-route-geometry.md#worker-queue-pacing-2026-12-17) compares headless visits with an ordinary timer and the deferred deadline in both orders.

# Reuse

Select `walk-clock=paced` on the Paris page, with `walk-worker=1` for the worker. Use a fixed walking server with admission hints. Keep the ordinary clock as control. Four queued commands is an experimental threshold for this fixed-step walker.

[^cadence]: [Sustained movement and regional queue reports](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#sustained-movement-and-regional-queue-reports).
