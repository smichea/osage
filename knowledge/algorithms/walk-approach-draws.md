---
type: Algorithm
title: Bounding the displayed lead on a closed-door approach
description: Compare delayed predictor samples with a replay from the latest confirmed foot at recorded draw starts.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/replay-walk-frames.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing]
sources:
  - id: approach
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Recorded draws before the interruption
generated: { by: "OpenAI/Codex", at: "2026-12-13T19:17:28Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A predicted foot can lead the region during uninterrupted movement. Measuring each command weights busy frames more heavily than quiet ones[^approach].

# Idea

Sample at recorded draw starts. Compare holding old predictor events with displaying a shorter prefix of the path rebuilt from the newest authoritative foot.

# Method

For each draw, select the last accepted callback and all subsequent numbered inputs still pending at that time. Use an independent capsule against the same closed door. Check that the full path ends within one millimetre of the latest recorded predictor event. Select the most recent prefix older than the requested delay, keeping at most four commands hidden. Preserve the first movement and every accepted correction. The event control treats each correction's complete replay as indivisible.

Compare horizontal distance against every regional foot possible over the clock interval. Compute separate nearest-rank p95 bounds. Check onset at one millimetre of movement and first contact at the same 12 mm clearance tolerance as the regional travel audit.

# Invariants

The panel revision, ownership and controller must remain stable. The sender and the physical capsule never consume the delayed view.

# Cost

The offline replay scans events per draw and rebuilds at most one bounded input history per draw. Delay variants reuse that history.

# Failure modes

A draw start does not prove a presented pixel. These captures omit the exact display smoothing interval. The fixed hold may move visible contact later or change jump size. The interrupted approach cannot measure an uninterrupted release. Use the [simulated turns](walk-turn-prefix.md) to isolate this transition.

# Alternatives

Use the [drain projection](walk-drain-view.md) while saturated after restoration.

# Oracle

The [six recorded visits](../oracles/walk-starts.md#second-part-deadlines) exercise the physical replay and the [boundary checks](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-walk-drain-view.mjs) cover hidden steps and correction order.

# Reuse

Check each new collision scene and direction change before using a shorter prefix for presentation.

[^approach]: [Recorded draws](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#recorded-draws-before-the-interruption).
