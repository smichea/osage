---
type: Algorithm
title: Estimating walking progress from local receipt
description: Compare the first delivered update with the regional admission clock under jitter and loss.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-held.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing]
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Starting the service clock at receipt
generated: { by: "OpenAI/Codex", at: "2026-12-13T22:49:46Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [admission clock](walk-admission-clock.md) assumes the page can relate regional timestamps to draw times. How much progress can the page infer using only the arrival of cumulative updates?[^replay]

# Idea

Compare three clocks on each possible delivery history. Start the local clocks at the first surviving receipt, including time spent waiting for the next draw. Give one local clock the profile's nominal one-way delay as an allowance.

# Method

Generate fixed delays at both extremes and the centre of the recorded profile. Alternate extremes in both orders. At the centre delay separately drop the first update or replay its tail just after the second. Sort by arrival and retain the greatest [cumulative tail](walk-cumulative-admission.md).

For each draw, partition the host-minus-page offset range at every delivery and every whole 60 Hz period since first receipt for both local clocks. Use integer microseconds. Include equality in the new state. Score the closed interval for each state conservatively. One offset applies across the entire history.

Before delivery target up to four pending steps. After delivery add whole periods to four and cap at the confirmed prefix. Keep the same bounded travel and resume pose timing on the first fresh draw.

# Invariants

A subsequent delivery can extend the prefix without resetting time. The regional control uses the original clock midpoint and learns the first extension timestamp only upon delivery. Neither local clock uses it.

# Cost

For each profile and draw, check every extension and at most 48 period boundaries per local clock. Replay three trajectories per resulting interval.

# Failure modes

The base delay can overestimate progress on a fast delivery. Missing the first update postpones evidence for every clock. Alternating extremes sample jitter without modelling its distribution.

# Alternatives

Use the regional timestamp when available or wait for pose evidence alone.

# Oracle

The [display audit](../oracles/walk-display-timeline.md) independently checks the [frame replay](../oracles/walk-starts.md) targets. Require all compatible intervals to pass. Test stale duplicates, out-of-order delivery, missing evidence, period boundaries and simulated service pauses.

# Reuse

Use an ordered drain window, a bounded clock offset and a nominal one-way delay known before replay. These notifications are hypothetical.

[^replay]: [Starting the service clock at receipt](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#starting-the-service-clock-at-receipt).
