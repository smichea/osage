---
type: Algorithm
title: Bounding the visible error of historical walking replays
description: Determine whether choosing a different replay prefix could meet a held position target at the recorded display times.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-held.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing]
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Following pending inputs and replay corrections
generated: { by: "OpenAI/Codex", at: "2026-12-13T21:10:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During recovery a single correction can turn a lagging foot into a leading one. A shorter replay might reduce the jump while leaving earlier positions too far behind[^replay].

# Idea

Give an offline selector perfect knowledge of the regional position. Allow it to blend the recorded foot with any prefix of the current historical replay at each eligible draw. Relax even the requirement to hold one choice throughout a display interval.

# Method

Consume the replay batches in callback order. Include the authoritative foot and each intermediate position. Use the draw ordinal to identify the last accepted pose during drain. Enable the alternatives only when that pose saw an open panel and reported admission. Outside these draws keep the recorded foot.

Project the choices onto the unit approach direction and retain their minimum and maximum. At each host millisecond project the regional foot and compute its distance to each compatible display interval in position space. Take the smallest distance. Orthogonal projection cannot increase distance and every blend lies in its interval. The resulting quantile bounds horizontal error from below.

For the open-panel path, also bound the last possible draw for switching to perfect positions. Let k be the first replaced draw. A millisecond can still miss when the smallest compatible missed draw index is below k. It must miss when all compatible draws miss and the largest index is below k. For each of these tests sort the qualifying indices, one per millisecond. Select the first index above the allowed count in rank order, retaining duplicates. That index is the latest k within the corresponding budget. If the count never exceeds the budget there is no deadline from that test.

# Invariants

Check replay identity, sequence continuity, batch length and final position. A repeated applied head may have a different replay. Reject ambiguous presentation histories. Use the earliest possible completion of the first definite change from lag to lead when counting misses before that correction.

# Cost

For a fixed window capacity, building the intervals takes linear time in callback, replay and draw counts. Each sample needs binary searches over regional and presentation histories and a scan of compatible displays.

# Failure modes

The bound applies only to these recorded draws and choices. It excludes new geometry simulations and changes to submission timing. A low bound cannot demonstrate an achievable policy.

# Alternatives

Select the full replay, the admitted prefix or the admitted prefix capped by pose age. A [separate capsule](walk-drain-view.md) can generate positions absent from the historical path.

# Oracle

Use the [display timeline](../oracles/walk-display-timeline.md) and [boundary tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test-door-held.py) for tied heads, interrupted histories, projection and clock ambiguity.

# Reuse

Choose a stable unit direction and define the eligible set before comparing policies. Retain the same display and authority samples.

[^replay]: [Following pending inputs and replay corrections](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#following-pending-inputs-and-replay-corrections).
