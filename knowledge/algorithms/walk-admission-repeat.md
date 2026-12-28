---
type: Algorithm
title: Repeating the first walking admission
description: Measure how late a copy can recover a lost update at equal send count.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-held.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing]
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Repeating the first admission
generated: { by: "OpenAI/Codex", at: "2026-12-13T23:08:44Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Losing the first [cumulative admission](walk-cumulative-admission.md) can leave a walker waiting long enough to miss the moving error budget before the next extension[^replay].

# Idea

Spend one later transmission on an early copy of the first. Compare delivery with and without the first packet, keeping the sending decision independent of loss.

# Method

Use the first two FIFO extension times as the start and exclusive end of the repeat window. Preserve the first tail and its timestamp. Replace either the second or the third transmission with the copy. Leave all other sends at their original times. Apply the delay pattern to transmission numbers before dropping the first arrival. Sort surviving arrivals by time.

Compare a gap of 16,667 microseconds across fixed and alternating delays. With the second transmission replaced, nominal delay and first loss, also enumerate each whole millisecond in the window, including zero. Split the clock interval at every arrival crossing a draw. Reuse a score only for identical clock bounds and identical ordered draw and tail pairs. Merge adjacent gaps with identical lists of scores.

# Invariants

The copy leaves the transmission count unchanged. Only its receipt or that of a surviving update can reveal the original [admission time](walk-admission-clock.md). A duplicate cannot restart the estimate. The applied cursor and sender inputs remain fixed.

# Cost

For each gap compare each arrival with each draw. Run one bounded trajectory per distinct schedule and clock interval. The fixed regional estimate avoids splitting at local elapsed periods.

# Failure modes

A later extension may never arrive to pay for the copy. A skipped tail can delay progress until a pose or another update arrives. Nearby sends can be lost together. These recordings establish neither independent loss nor a reserved transmission budget for a live sender.

# Alternatives

Compare a [reserved transmission](walk-admission-reserve.md) to measure how often a newer tail can cover a pending update within a bounded wait.

Keep every new tail and wait for the next update after loss, or use a separately budgeted repeat.

# Oracle

The [frame replay](../oracles/walk-starts.md) exports every target and extended path. The [display audit](../oracles/walk-display-timeline.md) checks those against the original clock and verifies moving error and pause sensitivity. A gap passes only when every compatible interval passes.

# Reuse

Use this offline comparison with ordered FIFO extensions and a fixed drain window. Skip the sweep for a single extension and the one-period comparison when the second extension occurs too early. Require three extensions to test suppressing the third.

[^replay]: [Repeating the first admission](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#repeating-the-first-admission).
