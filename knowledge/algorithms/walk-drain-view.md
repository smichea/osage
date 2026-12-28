---
type: Algorithm
title: Showing admitted walking steps during drain
description: Project a recently opened door on a separate capsule while the original walking history drains.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walk-drain-view.js
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing, browser]
sources:
  - id: frames
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Projecting admitted inputs on recorded frames
generated: { by: "OpenAI/Codex", at: "2026-12-15T13:45:15Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During a long interruption a full input history stops sampling. After the door opens, the predictor can still replay all unacknowledged movement against the older closed leaf. Replaying all of it against the open leaf can instead put the walker far ahead of the region[^frames].

# Idea

Show a second capsule whose travel is limited by both the admitted prefix and the age of the latest accepted pose. Leave the predictor and its original panel history in charge of the sender.

# Method

The [paced page experiment](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#paced-page-experiment) uses the original replay instead of a second capsule. During drain, WalkPrediction saves up to six feet at 60 Hz. WalkPacedView uses the admitted prefix within 100 ms of preparation on the same host. It limits forward travel from the previous displayed foot to four steps and twice walking speed. Sweeps against current geometry continue through release, reversal and closure until the ordinary foot is reachable.

After reconciliation require the same accepted pose, a draining predictor, an admission tail within the numbered window and a distinct walker. Every pending input must have seen a closed leaf one revision before the observed opening under the same owner epoch. Starting at the authoritative foot, move the second capsule through the admitted prefix using the open panel. Keep the starting foot and all intermediate positions.

At draw time subtract pose preparation time from estimated server time. For a nonnegative age, index the path by the number of whole 60 Hz intervals, capped at its last position. Fall back to the ordinary display if no valid path exists. Discard the path on a different predictor, a new accepted pose, a panel replacement or drain release.

Expose the sampled path index for [carried predictions](walk-local-opening.md). The path origin is sequence zero relative to the latest applied number. Distinct indices may have identical feet after collision.

# Invariants

The view cannot spend a sequence beyond admission. It never writes to the original capsule, pending history, correction offset, applied cursor or sender. A missing hint cannot authorize extrapolation. A zero-length prefix holds the authoritative foot.

# Cost

At most 48 extra capsule steps per accepted pose, at most 49 stored positions and constant work per draw. The independent walker requires its own collision world.

# Failure modes

A delayed first pose can force a large visual correction. An admission hint cannot predict when the region will actually spend the commands. A clock estimate that is too old or too new changes the chosen prefix. The recorded controls approximate old animation intervals with draw-start spacing.

# Alternatives

Hold the received foot, retain the sampled panels or replay every pending step on the open panel. The [catch-up capsule](walk-catchup-view.md) follows the timed target across draws and limits travel through release.

# Oracle

The [frame replay](../oracles/walk-starts.md) verifies physical samples, sends and per-draw error bounds. The [transport matrix](../oracles/walk-transport.md) supplies independent delivery. [Boundary tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-walk-drain-view.mjs) exercise stale history, lost hints, authority changes, grant replacement, closure and display samples.

For [open-panel presentation](../oracles/walk-display-timeline.md), preserve the original frame slots. Use admission as a hard cap even when advancing the pose age by measured pre-cut latency. Large first jumps and missed samples before eligibility remain visible in the report.

The separate [opening preview](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#preview-after-authoritative-opening) tests an exception to the presentation cap when the anchor has no admitted movement. Require the unchanged accepted ordinal, a draining window, the same controller and an observed open panel exactly one revision after the closed anchor. From the validated open replay of the frozen suffix, take at most four consecutive steps within 10 cm horizontally of the anchor. Stop at the first out-of-range or nonfinite position. Return only a display index. The normal admitted projection and sender stay unchanged. A stationary region can still see up to 10 cm of speculative display error. This bound does not cover reversal or a new controller.

# Reuse

Require an authenticated pose and server preparation clock, a known controller lifetime, comparable panel revisions and a collision world independent of the sender. The current view is an offline experiment.

[^frames]: [Projected walking on recorded frames](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#projecting-admitted-inputs-on-recorded-frames).
