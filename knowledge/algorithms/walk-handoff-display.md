---
type: Algorithm
title: Limiting visible prediction after a controller change
description: Keep a position from a short prefix while simulating and sending the full walking history.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/prediction.js
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, display]
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#bounded-display-after-replacement
    title: Bounded display after replacement
generated: { by: "OpenAI/Codex", at: "2026-12-15T08:34:28Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A replacement player may predict reverse steps while the region still has forward steps from the previous controller. A single public acknowledgement can move the displayed point by more than a metre.

# Idea

Save an intermediate position from the ordinary simulation and use it as the display target during the first acknowledgements[^replay].

# Method

The caller supplies a positive prefix length and a sequence at which to resume full prediction. Both lie within the 48-step window. Save a copy of the position when the number of unacknowledged inputs reaches the prefix length. Continue collision simulation and transmission through the end of the history.

On each accepted pose, remember the previous display target. Drop acknowledged commands and replay the remainder. Rebuild the saved position while replaying unless the pose has reached the end sequence. With a shorter remainder, use its actual endpoint. Add the previous target minus the new target to the display offset. Keep the existing one-metre reset and exponential decay.

Optionally supply a positive maximum correction in metres, at most one metre. For a display interval of t seconds and a remaining offset of length r, apply the smaller of the limit and r × (1 − exp(−12t)). Reduce the entire offset proportionally so the direction is unchanged. Leave the new physical movement intact. After the window expires, keep the limit while the remaining offset exceeds it. Remove it when ordinary decay cannot exceed the limit or the one-metre reset has cleared the offset.

With the optional [display sweep](walk-display-sweep.md), test the proposed motion against Rapier and carry any clipping forward in the offset. Stop checking when the initial window has expired and the remaining separation is at most 1 mm.

## Observed recovery

The experimental `initialRecovery` option starts with the first public pose of each prediction. Keep full prediction and remember the last positive-time display point. For the first 48 applied inputs, check each advancing public pose against the previous pose. Allow 1.4/60 metres horizontally per step plus 2 mm. The replayed endpoint may change by twice that stride per step plus 2 mm. Require less than 10 mm of vertical movement between poses and less than 10 mm of vertical correction. To start recovery, limit the offset to twice the distance walkable since the initial pose plus 10 mm, with a ceiling of 48 steps.

When that plausible offset exceeds 180 mm, enable the correction limit and start the sweep from the last displayed point. When the live panel is closed and the pending history before acknowledgement contains an open pose, start sweeping any plausible correction above 1 mm. Successive small corrections can otherwise decay between confirmations and carry the view through the closed leaf before the normal trigger fires. The [rendered threshold check](../oracles/door-recovery.md#camera-during-the-first-history) observes this case. Allow the offset to exceed one metre only while these checks pass. Disarm on a failed check. After 48 inputs an existing correction can finish if each reconciliation increases the error by at most 2 mm. A blocked display can fall farther behind as the physical walker continues. Keep an existing sweep beyond the initial distance bound if the confirmed and replayed endpoint changes by at most 2 mm in three dimensions and the correction increases by at most 2 mm. The same tolerance permits a refinement at the current sequence during an active sweep. Stop sweeping below 1 mm. A fresh grant starts its own history. Stale and out-of-range acknowledgements do not consume it.

# Invariants

Only the display target changes. The physical result, numbered inputs, retries, applied sequence and capacity limits stay the same. Invalid acknowledgements cannot expire the window. No knowledge of the previous controller's queue is required.

# Cost

One saved position per active window. Capturing it uses an existing simulation step. The optional display sweep adds up to two shape casts per call and stores the previous display point.

## Worker display consumption

The [walking Worker](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walk-worker.js) permits one unread pose. During observed recovery it marks each swept pose before computing the display, including the point that retires the sweep. The [page](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walk-thread.js) returns `poseRead` for that point when the animation loop calls `readDisplay()`. Looking up travelled distance leaves the point unread. Ordinary and legacy poses receive immediate acknowledgement. A discarded grant releases its pending pose, and a new connection starts without an outstanding read.

While a swept point is waiting, simulation, input offers and session delivery continue. The Worker remembers that a newer display is due and computes it once on release. This prevents a burst of corrections from being spent between frames. The first displayed pose after a pause may have been computed before the pause. The cap applies to correction alone. Movement from new inputs and implausible relocations remain separate.

A newer panel state can arrive while a swept point is unread. The visit page checks the segment from its last displayed feet to that point with its own [door sweep](walk-display-sweep.md). If clipped, the page retains the safe point for repeated reads and returns it with the acknowledgement. The same Worker predictor adds the difference between safe and offered coordinates to the current offset. This preserves intervening steps and replay. A clipped final offer can restore its retired sweep if the authoritative pose is unchanged. A replacement predictor or a subsequent authoritative reset discards the old correction.

# Failure modes

A slow acknowledgement can leave the display stationary after the prefix fills. After a long pause, limiting the first correction leaves a temporary gap between the displayed and simulated positions. Actual walking movement can add to the frame displacement. A per-frame cap can extend settling time at low refresh rates. A larger inherited queue or a collision may still trigger a reset. Observed recovery can instead leave a large visual separation during a reversed sequence. Plausible movement alone cannot identify a controller change. Neither experiment is enabled by default.

# Alternatives

Ordinary full prediction remains the default. It preserves immediate movement on a correctly predicted long sequence.

# Oracle

For observed recovery see the [public pose comparisons](../oracles/walk-browser-loopback.md#observed-recovery). Run the [Chromium replay](../oracles/walk-browser-loopback.md) and the numbered send tests in `check-walk-send-window.mjs`. Compare matched motion, opposing inputs and replay through window expiry. The [live display comparison](../oracles/walk-browser-loopback.md#live-display-comparison) checks both continuity at acknowledgement and movement at the next animation frame. The [resumption trial](../oracles/walk-browser-loopback.md#resuming-a-paused-display) measures convergence with a correction limit.

# Reuse

For a fixed-step prediction history whose intermediate positions are available during replay.

[^replay]: [Bounded display after replacement](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#bounded-display-after-replacement).
