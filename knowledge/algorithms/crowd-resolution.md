---
type: Algorithm
title: Adaptive resolution for walking crowds
description: Lower drawing resolution after optional geometry runs out and restore it from completed frame times.
resource: https://github.com/smichea/osage/blob/main/packages/client-three/src/skin-crowd.ts
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [animation, rendering, browser, performance]
sources:
  - id: options
    title: Filament dynamic resolution options
    resource: https://raw.githubusercontent.com/google/filament/main/filament/include/filament/Options.h
  - id: renderer
    title: Filament frame history and headroom
    resource: https://raw.githubusercontent.com/google/filament/main/filament/include/filament/Renderer.h
  - id: monitor
    title: Drei performance monitor
    resource: https://raw.githubusercontent.com/pmndrs/drei/master/src/core/PerformanceMonitor.tsx
  - id: adaptive
    title: Drei adaptive device pixel ratio
    resource: https://raw.githubusercontent.com/pmndrs/drei/master/src/core/AdaptiveDpr.tsx
  - id: webgl
    title: Three.js WebGLRenderer
    resource: https://threejs.org/docs/pages/WebGLRenderer.html
  - id: canvas
    title: HTML canvas element
    resource: https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/canvas
generated: { by: "OpenAI/Codex", at: "2026-12-20T18:27:49Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A [mesh budget](skin-crowd.md) can reach zero optional upgrades and
still miss the frame deadline. Keep the player able to act while the
renderer adapts to a slower device.

# Idea

Bound the drawing scale[^options] and preserve timing headroom[^renderer].
Apply feedback from completed work. Repeated observations reduce
sensitivity to spikes[^monitor]. Keep one scale for both axes and
change drawing resolution[^adaptive] independently of the page layout.

# Method

Accept a strictly decreasing list of positive scales at most one.
Start at the largest. With the optional geometry count exhausted,
two draws above 86% of the target within twelve completed observations
move to the next smaller buffer. Visible selected actors keep
their detailed representation. Leave the quota at zero below the
largest scale. Ignore the first eight samples after a change.

To recover, require 48 consecutive draws costing less than 85% of
the target multiplied by the square of the current scale divided by
the square of the next larger one. This reserves time as if the
entire cost grew with pixel area. Recover one step at a time. At
the largest scale, return to the ordinary optional mesh feedback.

# Invariants

Only the local drawing size and optional geometry change. Keep the
display size fixed[^canvas]. Use the actual buffer dimensions to choose
detail and preserve phase and root time for every supplied pose.
Any [visibility filtering](skin-visibility.md) is a separate camera test.
Keep the input path and world clock independent of rendering.

# Cost

One copied scale list and constant work per observation. Resizing can
allocate a framebuffer and stall the renderer. Drawing at 540 lines
uses 56.25% of the pixels of a 720-line picture with the same aspect
ratio. Geometry, server work and UI costs do not follow that ratio.

# Failure modes

A high sustained cost can still exceed the target at the minimum.
The long recovery window can leave spare capacity unused. Lower
resolution loses thin silhouettes, and a projected-height transition
can also change the number of near meshes. Measured rate depends on
client load. The feedback requires completed draws, not the time to
submit a command buffer.

# Alternatives

Use a single scale for a fixed-size renderer. A fixed small buffer can
cost less when startup and infrequent changes dominate. Adjusting
geometry alone preserves native sampling while enough slots remain.

# Oracle

The [resolution comparison](../oracles/walking-crowd.md#trimming-and-resolution-20-december-2026)
checks recovery with a deterministic duration sequence and renders
at four sizes. The [street control](../oracles/walking-crowd.md#street-daylight-20-december-2026)
compares a 540-line floor to a fourth step at 450 lines under
measured load while a participant acts.

# Reuse

Construct `new CrowdBudget(33.3, 4, [1, 0.875, 0.75])` for the
example settings. The default list contains only one. Before each
draw multiply both original dimensions by `budget.scale`. Resize
only on change[^webgl]. Submit `budget.slots` and the actual buffer
size to the crowd. After the draw call `budget.observe` with elapsed
milliseconds and the returned counts. Exclude loading and warmup.

[^options]: [Filament dynamic resolution options](https://raw.githubusercontent.com/google/filament/main/filament/include/filament/Options.h).
[^renderer]: [Filament frame history and headroom](https://raw.githubusercontent.com/google/filament/main/filament/include/filament/Renderer.h).
[^monitor]: [Drei performance monitor](https://raw.githubusercontent.com/pmndrs/drei/master/src/core/PerformanceMonitor.tsx).
[^adaptive]: [Drei adaptive device pixel ratio](https://raw.githubusercontent.com/pmndrs/drei/master/src/core/AdaptiveDpr.tsx).
[^webgl]: [Three.js WebGLRenderer](https://threejs.org/docs/pages/WebGLRenderer.html).
[^canvas]: [HTML canvas element](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/canvas).
