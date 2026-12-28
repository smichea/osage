---
type: Algorithm
title: Bounding walking corrections across draws
description: Follow a projected walking target and rejoin the ordinary path within the same travel budget.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walk-drain-view.js
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing, browser]
sources:
  - id: frames
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Bounding successive projected draws
generated: { by: "OpenAI/Codex", at: "2026-12-16T07:27:32Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The first open-panel pose can already be farther from the preceding draw than a walker could travel in that interval. Selecting a shorter admitted prefix then leaves no candidate[^frames].

# Idea

Use the [timed projection](walk-drain-view.md) as a moving destination. Start each collision query at the preceding drawn foot, including on the way back to ordinary display.

# Method

Seed a separate capsule from the last ordinary draw. Count elapsed microseconds between draw starts, round up to whole 60 Hz intervals and add one correction interval. For each interval move toward the current destination by at most 1.4/60 m horizontally against the open panel. Recompute the direction after contact. Stop on a blocked or excessive step. Snap to the destination within 0.1 mm horizontally and 1 mm vertically, subject to the horizontal budget.

When projection expires, target each new recorded foot until the first exact match. A change of predictor cancels tracking. A new panel invalidates the projected path.

In the frame experiment an already returning camera may continue toward the ordinary foot across one consecutive open-to-closed revision under the same owner epoch and walk grant. Use the fixed closed edge and the direction of the open leaf to identify the street. Both feet must be near the doorway and farther from the closed plane than the capsule radius plus half the leaf thickness. Sweep up to four fresh steps per draw against the closed panel. Check the street margin after every step. Stop on a changed panel, projection, grant or failed margin check. The marker `closing` includes the final joined sample.

For the opening comparison, start at observed opening with the last accepted pose and its admission tail. Continue from the preceding drawn foot when a fresh pose replaces the target. An empty prefix allows correction toward the anchor alone.

The [early reach replay](walk-early-reach.md) may grant one or two extra steps on a confirmed early draw. Resume the default allowance at fresh reconciliation, including the transition into the new path.

On a [notice-triggered draw](../oracles/walk-notice-draws.md), compare two extra steps on each draw with three on the inserted draw and one on the following draw. Return to two thereafter. Only the ceiling on travel changes. The first pair has the same total extra allowance in both schedules. Never exceed the target or bypass collision checks.

The [live S5 camera](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#live-camera-corrections) requires a frozen queue with an empty admitted prefix. Replay at most 48 commands from the accepted foot against the observed open panel. Keep that path while the predictor, panel and frozen head match. Preview up to four steps within 10 cm of the anchor. Use the private prefix once, only on the same actor, anchor and open revision, after the SDK checks session and target. Advance to at most the admitted tail using two initial steps, elapsed whole intervals and four steps of lead. By default reconciled poses use elapsed time from the first draw observing each pose. Return toward ordinary display after release.

The [incremental path option](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#incremental-opening-path) freezes the movement values before acknowledgements can remove commands. Compute the first four preview steps on a separate walker and advance its collision state only when a draw requests a later index. Keep the camera sweeps on their own walker. Resetting that walker at the last displayed position would lose the projection's vertical motion state. Release the copied commands and replay cursor when every step is available.

Share four horizontal collision steps between an inline draw and the following animation draw. Round the inline displacement up to steps and subtract that count even when the queue drains before the next animation. Cancel on controller or panel replacement. This only handles one intervening inline draw. The [presentation audit](../oracles/walk-notice-draws.md) still measures gaps between linked animations.

The [scheduled animation variant](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#correction-on-the-next-animation) stores the same accepted notice. The next ordinary animation rechecks the predictor and panel and samples the path with the current clock. Only the first successful camera sample records the listener timestamp. The following animation retains its own four-step allowance.

# Invariants

Only the independent walker moves. The sender and the projected path retain their original histories. A valid comparison covers every projected draw and every subsequent draw through rejoining.

# Cost

One independent collision world and one previous foot. The live page additionally stores a frozen path of up to 49 positions. The number of moves per draw is bounded by the elapsed intervals rounded up plus one and up to three extra steps.

# Failure modes

A long draw interval allows a large jump. Frequent draws grant more correction steps per second. A blocked capsule may never rejoin. The audit rejects incomplete returns. Earlier position errors persist in the moving score.

For an empty confirmed prefix the separate [local prediction](walk-local-opening.md) controls follow pending inputs until the first accepted open pose.

# Alternatives

Select only reachable admitted positions, or draw the full timed projection and accept its initial jump.

# Oracle

The [display audit](../oracles/walk-display-timeline.md) checks travel and return against recorded draws. The [trigger comparison](../oracles/walk-draw-trigger.md) measures first progress and the time to reach 10 cm.

For the [camera join comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#camera-joins-and-visible-restart-movement), vary the open projection and return caps separately as well as together. Keep the elapsed-time bound, the closed-leaf cap and the collision sweeps. The join consumes its own draw. Only a later open draw can show the restart reserve.

# Reuse

Limit this offline control to the level approach with a stable controller. Draw timestamps measure available travel. Presentation feedback determines when each sampled foot becomes visible.

[^frames]: [Bounding successive projected draws](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#bounding-successive-projected-draws).

## Closed-panel pacing experiment

The [closed-camera trial](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#holding-the-closed-camera) keeps animation callbacks active while waiting for the closed-panel drain. Hold the previous render only if the predictor, applied sequence, closed panel and view angles are unchanged, the predicted foot moved less than 1 mm and all pending inputs used that same panel. Draw again at the first callback at least 120 ms after the preceding draw. Preserve input deadline checks and measure elapsed time from the previous actual draw. Resume drawing on the first observed opening. During a hold the entire scene, including other actors, can appear stationary. This is a page-only S5 experiment.

The preview variant always draws the opening. It may keep that image only after the independent capsule reaches the preview destination. Require the same frozen base, an empty admitted prefix and no accepted notice. A fresh advancing pose or accepted notice forces the next ordinary animation to draw. The same camera movement checks apply. The [frozen refresh comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#frozen-refresh-intervals) uses 33 or 60 ms in place of the usual 120 ms on both sides of the opening. Reset the reference on an interval change. Repeated previews stay within four steps of the frozen base.

The [nearly stationary preview experiment](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#nearly-stationary-open-preview) separates the 150 ms open refresh from the closed interval. Permit up to 0.5 mm of three-dimensional residual to the preview destination. Require a live unchanged walking grant, the same accepted pose, unchanged frozen head and panel, and all prior camera checks. Continue servicing input and animation callbacks. The next callback after evidence changes must draw. Measure the remote operator on the held image as well as the walking camera.

The [preview replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#preview-interval-and-distance-replay) separates the interval from the distance tolerance. Use linked presentations to measure remote motion. Callback spacing alone cannot bound the age of the image.

## Same-host preparation clock

The [pose clock experiment](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#projecting-from-pose-preparation) associates the state envelope timestamp with the accepted pose object and predictor. Use it only after the applied cursor advances beyond the frozen base. On the first draw require safe integer microseconds, no future time and an age of at most one second. Otherwise start that pose clock on the first draw. Keep the four-step lead, each source's own admitted tail and the independent collision budget. A rejected or superseded pose cannot retime the displayed one. This requires a common epoch on the same host. A remote visit needs its own clock alignment.

The [presentation delay sweep](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#pose-lead-and-presentation-delay) also tests `walk-pose-clock=prepared7` on the local frame path. Only an advancing pose with a validated preparation stamp can add seven steps to its time-based target. The target stays within the accepted tail. The independent camera still travels at most four steps per animation. Record the lead with the stamp so the replay can verify the original trajectory before comparing simulated display delays.

The [idle approach experiment](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#spacing-idle-draws-before-the-closed-approach) uses a separate 50 or 100 ms refresh clock before the key press. Changing the interval resets the clock on a fresh draw. Require the closed threshold, stable grounded idle, an empty window, motion quality enabled, no residual movement of 1 mm or more and no active reserve. Compare the grant, panel, controller, applied sequence, position and view angles with the preceding render. Any pressed key forces a draw even before an input is numbered. Input deadlines and animation callbacks continue. The entire previous scene remains on screen during a hold, including remote actors.

## Idle path construction

The [idle construction experiment](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#idle-construction-of-admitted-path-steps)
uses `walk-path=idle` only with the scheduled opening camera. An accepted
pose may request one idle callback on the independent prefix walker.
Revalidate the live grant, visible page, predictor, frozen head, panel
identity and latest admission at execution. If at least 6 ms remain,
extend the frozen path by up to four admitted commands. A later draw
can already have consumed the requested work. Recompute the start
index on every callback. Leave the camera foot and target clock alone.
A missing or delayed callback leaves the next draw responsible for
synchronous extension.

The scheduled opening also accepts `walk-path=ack`. On each new
accepted pose, [extend by one input](walk-idle-sweep.md) on the
path walker after reconciliation. This adds synchronous work to
pose handling. The next draw still selects its own target and
extends any missing suffix. Do not combine with idle preparation.

With `walk-path=posted`, [one background task](walk-idle-sweep.md)
may extend the notice prefix by at most four admitted inputs.
Only the next drawn camera sample consumes the receipt. Preserve
the full synchronous extension whenever work is missing.

The `walk-path=direct` variant keeps the ordinary synchronous
prefix boundaries. Only the independent open-panel path walker
uses [direct commits](walk-kinematic-replay.md). The camera and
input predictor retain their own update rules.

## Preparing one camera sweep

The opt-in [idle sweep](walk-idle-sweep.md) can compute the next
four steps toward the last projected target on the dedicated camera
walker. Only an unchanged target and travel allowance can use it.
Path construction and pose admission keep their ordinary clocks.
