---
type: Algorithm
title: Replaying bounded remote walking motion
description: Compare short horizontal predictions from observed player ticks on a fixed presentation schedule.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-notice-draws.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing, browser]
sources:
  - id: motion
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passer-scope.js
    title: District pose baseline and tick rate
generated: { by: "OpenAI/Codex", at: "2026-12-14T18:52:35Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A remote foot can already trail the region at receipt and continue to fall behind during rendering and presentation.

# Idea

Estimate horizontal velocity from distinct submitted positions known at callback entry. Compare several short advances on the same recorded images.

# Method

Use the last two distinct ticks at 30 Hz.[^motion] Reject changed duplicates and stale ticks. Reset after an absence. Hold on a gap over ten ticks, a displacement above the 1.4 m/s route speed plus 0.1 mm of rounding, a displacement below 1 mm or a turn of at least 90 degrees. Resume on consistent motion.

Compare elapsed receipt age capped at 100 ms with a fixed 100 ms lead. A third variant limits that lead to 99.9 mm and holds on a speed reduction above 0.01 m/s. Keep height fixed.

Score the same candidates at recorded display, swap start and render completion. Require an ordered swap schedule with a common clock alignment. Separately hold regional positions of known ages from callback entry. The [earlier presentation comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#remote-motion-and-earlier-presentation) bounds how far even a perfectly directed advance can close the gap.

# Invariants

Repeated submissions keep the original receipt time. Only scoring uses future regional positions and display feedback. No prediction changes the simulation or renderer.

# Cost

One pass over submitted actors with constant state for one player and one output per matching image.

# Failure modes

A stop may arrive after projection. A full-speed sample cannot establish that the next step is clear. Missing intermediate ticks can conceal a turn. This replay has no collision sweep or animation correction.

# Alternatives

Hold the received foot. Compare the [exact regional position at draw entry](../oracles/walk-notice-draws.md) to isolate motion after that point.

# Oracle

Use the [recorded comparisons](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#bounded-operator-motion) and run `python3 worlds/ville-paris/test-door-admission-matrix.py -k operator_motion`.

# Reuse

Keep the rate, speed and gap limits specific to the measured route. Recheck stops and turns before applying them to another world.

[^motion]: The district scope derives stride speed from horizontal travel and the difference between tick numbers.
