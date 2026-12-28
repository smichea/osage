---
type: Algorithm
title: Estimating walking progress from the admission clock
description: Limit movement toward a confirmed tail by estimated service since the first FIFO extension.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-held.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing]
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Estimating service after first admission
generated: { by: "OpenAI/Codex", at: "2026-12-14T10:40:10Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A cumulative admission can confirm a long input queue. Aiming at its endpoint while waiting for the first fresh pose can leave the drawn foot ahead of the subsequent correction[^replay].

# Idea

Estimate how many commands the region could have served since the first admission and add a fixed number of walking periods. Let later confirmations increase the available prefix without restarting the estimate.

# Method

Use the [immediate opening](walk-early-reach.md) with at most four pending steps. Only after the first notification reaches a draw, subtract the timestamp of that FIFO extension from the draw start adjusted by the midpoint of the original host-minus-page clock bracket. Express both timestamps in microseconds. Count whole nonnegative 60 Hz intervals. Add the chosen lead, keep at least the four initial steps and cap the result at the delivered prefix length.

Index the collision path from the opening anchor. Keep the existing travel limit. At fresh receipt resume the ordinary pose-age estimate capped at [cumulative admission](walk-cumulative-admission.md).

For the pause sensitivity check hold the last accepted anchor for a selected number of periods from regional restart, then shift the recorded progression by that duration. Keep notification and presentation times fixed. Stop at the first fresh presentation, since further corrections would depend on changed server poses.

# Invariants

The estimate cannot consume arrival information before receipt. A late or duplicate notification cannot restart the clock or reduce the known tail. The scorer can use the clock interval consistent with the complete receipt schedule. The prediction uses only the original midpoint. The sender and actual application cursor remain unchanged.

# Cost

Constant additional arithmetic per early draw and one bounded replay per lead and arrival schedule.

# Failure modes

The region can pause, spend commands in pairs or empty the queue. An admission time describes a queue event. It cannot prove uninterrupted service. Estimated progress may move ahead of the next accepted pose or leave the page behind during a long display hold.

# Alternatives

Aim directly at the delivered tail or count periods since opening observation. Measure the first correction separately from reversals later in the second.

Compare against the [receipt clock](walk-receipt-clock.md) when the regional timestamp is unavailable. In loss tests the timestamped control assumes subsequent updates repeat the original admission time.

# Oracle

The [frame replay](../oracles/walk-starts.md) exports the absolute early sequence. The [display audit](../oracles/walk-display-timeline.md) reconstructs each target independently and compares lead, lag and reversals on the same recorded displays.

# Reuse

Require the first admission timestamp for this drain, an ordered command window, comparable clocks and the original local motion inputs. The timestamp is hypothetical notification metadata in this offline experiment.

[^replay]: [Estimating service after first admission](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#estimating-service-after-first-admission).

The [60 Hz recovery comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#admission-evidence-at-the-opening) scores a frozen open-panel path on the host time grid. Advance two steps at first admission and one per subsequent whole sixtieth, capped at the received tail. For observed poses use the applied sequence plus elapsed whole steps since preparation, capped at each pose's admission hint. The combined estimate takes the farther of those two authorized prefixes. Gate on local opening and stop at drain release. For a single notice each possible receipt selects a suffix of the immediate-delivery scores. Sweep the splice points backwards to find the latest passing sample without assuming monotonic improvement. This timing experiment assumes exact host time and a delivered notice, and does not model rendering.
