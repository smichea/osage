---
type: Algorithm
title: Late arrival of static shadows
description: Admit box visibility alongside procedural finishes and introduce both light factors over local presentation time.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/box-layer.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, lighting, materials]
sources:
  - id: design
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1058--let-static-visibility-arrive-after-the-first-material-draw
    title: Simultaneous visibility and finish preparation
  - id: progressive
    resource: https://github.com/mrdoob/three.js/blob/r187/examples/jsm/misc/ProgressiveLightMap.js
    title: Three.js progressive light maps
  - id: easing
    resource: https://github.com/tweenjs/tween.js/blob/main/src/Easing.ts
    title: Sinusoidal easing in tween.js
  - id: linear
    resource: https://developer.nvidia.com/gpugems/gpugems3/part-iv-image-effects/chapter-24-importance-being-linear
    title: The importance of being linear
generated: { by: "OpenAI/Codex", at: "2026-12-21T13:11:09Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A room's [procedural finishes](surface-preview.md) and its
[visibility map](box-visibility.md) can become ready in either
order. A barrier delays the first view. A single switch into
deep shade can change much of the screen at once.

# Idea

Show the original geometry while the two workers run. Reserve
the completed map through the [surface pool](surface-stream.md).
Apply the material variants first at zero strength. Ease the
two visibility factors together over a bounded interval[^design].

# Method

1. Capture the static assembly and start the visibility worker.
   Submit surface requests as usual. When visibility is ready,
   request space for the actual dense or [paged](box-pages.md)
   byte count. The caller can require free space for base maps.
2. Advance the pool once per displayed update. Rebind the source
   maps. Wait for the reservation to expose its texture before
   installing geometry with chart coordinates. Validate the
   transforms and materials again at that point.
3. Exclude all waiting time from the transition. Start at zero
   and accumulate presentation seconds from subsequent updates.
   Divide by duration and clamp to one. With progress `t`,
   use `sin(πt/2)` for the weight[^easing]. Set the endpoint to
   exactly one. A zero duration switches immediately.
4. For either channel with visibility `v`, the linear light
   multiplier is `1 − weight × (1 − v)`[^linear]. Update one
   shared vector. Synchronize source map changes independently
   even when the light transition has finished.

# Invariants

Only the pool submits the visibility texture. The pool's
one-upload rule still covers the preview, visibility and
ordinary finishes. An abort during preparation cannot reserve
storage afterwards. Disposing the map restores the original
geometry and materials synchronously. Simulation time, recipe
identity and material coordinates are independent of the weight.

# Cost

The first binding needs the face coordinates and shader variants
of the static layer. [Retained charts](box-charts.md) avoid a
second geometry upload for distinct shapes. Subsequent weight
changes take constant time and no new textures. A surface update still visits each
distinct material. The default adds 200 ms of presented time
after binding until the full shadow, plus frame quantization.

# Failure modes

The source can remain brighter during loading. Large display
intervals can skip intermediate states. Shader compilation,
geometry setup and uploads can still stall. The peak
texture budget excludes vertex buffers, the dense worker bake
and driver allocations. Dispose before moving or replacing any
member of the static assembly. A stale assembly at first binding
throws after cleanup. The pool reports upload failure and the
stream reports preparation and reservation failures.

# Alternatives

Progressive light maps accumulate successive lighting samples
over frames[^progressive]. A complete static field has a known
endpoint. Immediate binding has the least delay. A linear ramp
has constant visibility increments. A quadratic ease-out can
give smaller changes in the darkest pixels at the cost of a
larger change elsewhere early in the transition.

# Oracle

[Surface budgets](../oracles/surface-budgets.md) tests both
arrival orders, disposal, cancellation, the admission ceiling,
the neutral frame and the settled result. It also compares
displayed RGB steps with frozen materials and camera.

# Reuse

Call `streamBoxLight(pool, meshes, options, {duration, minFreeBytes, onError})`
after installing any material hooks. Keep the returned object.
The optional `prepared` promise finishes after the reservation
attempt. There is no need to wait before rendering. Pass
`update(deltaSeconds, changed)` the result of the pool advance
after binding source textures. Include `pending` when deciding
whether to request another draw. Call `dispose()` on removal
or supply an abort signal in the fourth argument.

[^design]: Compare a late arrival with a preloaded visibility map.
[^progressive]: Incremental averaging of multiple draws.
[^easing]: A bounded time function with zero speed at the end.
[^linear]: Perform shading in linear light before display conversion.
