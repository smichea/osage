---
type: Algorithm
title: Bounding camera lag under a horizontal jump limit
description: Determine which delayed samples follow from the draw schedule and a limit on forward progress.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-crossing-return.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, browser, recovery, timing]
sources:
  - id: timing
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#minimum-lag-under-a-jump-limit
    title: Minimum lag under a jump limit
generated: { by: "OpenAI/Codex", at: "2026-12-15T18:10:37Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A delayed camera can lose ground while a frame remains on screen. Estimate how much additional lag a displacement limit forces during a straight return through a door[^timing].

# Idea

Project each horizontal displacement onto the unit street normal. Its forward component cannot exceed its length. Apply the limit once per draw, including draws separated by a long pause.

# Method

Start from the last closed draw. For ordinary progress O and jump limit B, the furthest allowed station on draw j is bounded above by min(O[j], R[j-1] + B), where R is the running bound. Omit the minimum for a weaker bound allowing progress beyond ordinary. Compare both against the regional station on each 60 Hz sample for every plausible visible draw. Count added delays on the same candidate as the ordinary measurement.

For any required station G on draw j, each earlier draw k implies B ≥ (G − O[k]) / (j − k). Use the largest requirement over all ordinary samples within the lag tolerance. Crossing a plane requires strict positive progress, so reaching zero gives only an infimum.

The earlier-motion comparison allows the target to advance to a confirmed foot or an admitted replay prefix within 100 ms. It keeps the same displacement budget and measures the effect of relaxing the ordinary ceiling.

For the instant-read bound, substitute the furthest of the ordinary target and all available confirmed or admitted stations. A projected step must fit both the admitted prefix and the 100 ms preparation horizon. Optimistic availability begins at the earliest measured packet construction. Starting at preparation gives a further upper bound. These calculations can rule out a timing fix even when they cannot establish a feasible trajectory.

Add the latest regional step at each callback to the optimistic preparation targets to test the benefit of immediate publication. The remaining distance to the critical target divided by the jump limit, rounded up, gives a necessary number of additional draws. Compare their return and display times with the first sample setting that target. The measured positions may still fall short.

For the immediate presentation comparison, pair the last visible draw i with the latest returned draw j at a common possible time. If both are late, a change starting from the displayed foot can gain at most (j − i) times the jump limit on those callbacks. Report pre-opening samples and unchanged draw indices separately.

For [ordinary delay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#where-the-ordinary-view-falls-behind), intersect the feasible browser interval of each presentation and draw-return pair with the completion interval of each predictor event. A later event at the same timestamp wins. Use the returned draw's ordinal to select the unsmoothed foot on that draw, and the most recent completed event to sample the predictor between draws. Test the latest accepted pose separately. A prediction can compensate for an old pose, and a newer position can overshoot the region.

The [empty admission experiment](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#holding-on-an-empty-admission-tail) holds forward motion at the confirmed foot while the admitted and applied cursors are explicitly equal. Never pull a displayed foot backward to meet a confirmation. Compare age at receipt with age on each draw against the same pending input duration.

For [adaptive catch-up](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#catching-up-on-confirmed-or-admitted-motion), let D be the outward distance from the last displayed foot to the latest accepted position in this opening. On forward draws use max(10 cm, min(D, ceiling)) as the horizontal budget. Test 15 and 20 cm ceilings. The unit normal ensures that an enlarged chord cannot pass the confirmation. The admitted variant substitutes the ordinary foot when the entire pending window has been admitted and the shared-clock deadline still holds. Admission cannot establish how far the server has actually moved.

[Selective catch-up](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#selecting-longer-camera-steps) gates the extra 5 cm on a clipped forward target at the previous draw, an applied position at least 15 cm ahead, or either condition. Compute clipping after the empty-tail hold and the actual budget. Reaching that target or reversing clears the flag. Recheck the current permission on every draw.

For [release after panel contact](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#bounded-release-after-panel-contact), start from the last guarded foot. Test a crossing exception only when both the ordinary target and the latest accepted position are across the plane. Multiply the horizontal chord length by the fraction needed to reach the nearer station or 1 cm beyond the plane, whichever comes first. Use the extra distance only if the entire step fits the ceiling. Record both first match and the first match after the last changed draw.

For [confirmed travel after crossing](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#confirmed-travel-after-crossing), fix the actual crossing foot. At each subsequent draw bound progress by the greater of the preceding bound plus one ordinary step and the latest eligible confirmed station. This relaxes the ceiling on extra confirmed travel. The positive part of the target station minus this bound is a lower bound on horizontal lag. Compare this with the actual chord distance on the same frames.

# Invariants

The ordinary path and the presentation schedule stay fixed. Clock uncertainty changes the visible draw candidates. Repeated samples on one draw spend no extra movement budget.

# Cost

Linear storage and at most quadratic time in the number of draws for the required jump calculation, plus sampling the visible candidates.

# Failure modes

A turn, lateral travel or collision can make the projected bound unattainable. Report mismatches when a feasible path misses a predicted threshold. A bound on lag alone allows large leads.

# Alternatives

A speed limit scales with elapsed draw time. A fixed jump budget can limit movement even after long presentation stalls.

# Oracle

The [crossing oracle](../oracles/door-crossing-return.md) clips the chord to the ordinary foot and compares lag flags for every plausible draw. The [clearance check](../oracles/paced-camera-clearance.md) verifies that path through the last open frame.

The [live chord cap](../modules/walk-chord-view.md) spends the same horizontal allowance from the last swept foot. A live obstacle can invalidate a geometric match with the offline chord.

# Reuse

Use with an ordered presentation trace, an authoritative position history and a fixed direction of travel.

[^timing]: [Minimum lag under a jump limit](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#minimum-lag-under-a-jump-limit).
