---
type: Algorithm
title: Projecting admitted walking motion for display
description: Compare a confirmed position with short projections from two receipts while keeping the physical replay intact.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-crossing-return.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, browser, recovery]
sources:
  - id: trial
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#short-projections-from-confirmed-motion
    title: Offline return camera comparison
generated: { by: "OpenAI/Codex", at: "2026-12-15T18:44:11Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During a network interruption, numbered walking inputs retain the original closed door for reconciliation. The local replica may open while replay is still stationary. Estimate a display target during the remaining drain[^trial].

# Idea

Use motion between two acknowledged positions. Limit extrapolation by the admitted pending prefix and the walking stride.

# Method

At draw time take the latest two accepted callbacks by ordinal. Both must have completed with the current open revision and owner epoch. Require increasing sequences, outward motion and at least one admitted pending input.

Divide the horizontal displacement by the sequence gap. Cap the vector length at 1.4/60 metres per input. Advance from the latest foot at its recorded elevation by up to three or six steps, bounded by the admitted tail and the pending head. For a control use the latest foot alone under identical eligibility checks.

Clip extrapolation from the near side one micrometre before the doorway plane. Retain the original proposal whenever it is farther along the normal. Restore ordinary targets at drain completion. Apply the [camera displacement limit](camera-jump-bound.md) to each resulting target.

# Invariants

The projection reads client observations only. Admission does not prove execution. It changes no command, acknowledgement, collision state or prediction history. Clock alignment and regional positions enter scoring only.

# Cost

Maintain two accepted receipts and evaluate a constant number of vector operations per draw.

# Failure modes

Turns, stops, reversal, changes of ownership, closure during transit and uneven server scheduling can invalidate the velocity estimate. A plane limit alone cannot establish scene clearance. An existing target can already be ahead.

# Alternatives

Use the original proposal, the confirmed foot alone or a fresh replay prefix. Compare each on identical frame times.

# Oracle

The [crossing report](../oracles/door-crossing-return.md) replays the release guard. JavaScript reconstructs targets independently and checks every changed path with the recorded WebAssembly scene and panel sweeps. Count new leads and lags on the same samples as recoveries.

# Reuse

Evaluate only with a known walking speed and travel direction. Keep the recorded proposal as a control and check clearance before considering a live trial.

[^trial]: [Offline return camera comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#short-projections-from-confirmed-motion).
