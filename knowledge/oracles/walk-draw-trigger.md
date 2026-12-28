---
type: Attested Computation
title: Measuring extra walking draws on opening and pose receipt
description: Promote an intermediate animation callback and check the first visible correction against a held-frame control.
status: draft
tags: [oracle, walking, timing, browser]
runtime: shell
parameters:
  - { name: OSAGE_DOOR_TIMELINE, type: string, required: true }
  - { name: OSAGE_DOOR_DRAW_STRIDE, type: string, required: true }
  - { name: OSAGE_DOOR_DRAW_TRIGGER, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/door-network-observer.mjs
  receipt: [walkFrames, walkDisplays, skippedDraws, drawTrigger, timeline, states, acks]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-draw-trigger.py
generated: { by: "OpenAI/Codex", at: "2026-12-13T21:48:49Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Use the [paired experiment](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#drawing-on-opening-and-pose-receipt) with the [display timeline](walk-display-timeline.md) and a stride of two. In the test tab, register the first reliable observation of the open courtyard panel at revision three. Also register the first accepted pose with that revision, a draining predictor and a nonempty admitted prefix. Record the first opportunity for each event. Coalesce pending events before a draw.

With `observe`, leave the intermediate callback empty. With `promote`, use that callback for a draw when an event is pending. The extra frame schedules its successor directly. A regular draw clears pending requests, including events that arrived after a skipped callback. Restore the original scheduler at the end of recording.

Reconstruct the two events from the original observations. Verify their identity, order, pose ordinal and timing. Require one skip between regular draws unless the gap contains an extra frame. Attribute main-thread activity by clipping and merging task intervals from the event to the draw start. Keep draw duration and the time from completion to presentation separate.

Compare the first forward change of one millimetre and ten centimetres from the foot drawn immediately before the qualifying pose. Use recorded display slots. In the control replace each extra foot with the preceding foot. Repeat on the [independent capsule](../algorithms/walk-drain-view.md), checking all recorded predictor and sender decisions.

For the first independent projection, bound the jump by elapsed walking travel rounded up to whole steps plus one correction step. Select the greatest forward progress among actual admitted prefix positions inside the horizontal bound. Keep an empty result if no position qualifies. Compare this discrete choice with [successive advances](../algorithms/walk-catchup-view.md) that can approach an unreachable anchor. On archived spaced visits locate the next callback after each event and measure the remaining time until the [first excess miss](../algorithms/walk-notification-budget.md). Do not assign display timing to an unused callback.

For the opening control the first projection can precede the qualifying pose. Include the early draws when measuring jump size and promotion. Keep the qualifying pose as the reference for response time.

# Limits

Task coverage includes time off CPU. The preceding foot is a drawn sample, which might still await presentation when the pose arrives. The held control isolates the visible contribution of an extra frame with later positions and display times fixed. It cannot reconstruct scheduling, smoothing or network activity without that draw. The ordinary page already requests a draw at every animation callback.

# Checks

The [scheduler tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-door-network-observer.mjs) cover coalescing, repeated triggers and the ordinary successor. The [audit tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test-door-draw-trigger.py) cover missing callbacks, mixed identities, invalid admission, task overlap and lateral motion.
