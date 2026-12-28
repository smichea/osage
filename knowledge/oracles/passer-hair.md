---
type: Attested Computation
title: Checking hair hierarchy removal in Chromium
description: Compare skinned mesh submissions, transforms, framebuffer bytes and software browser screenshots with and without redundant hair bones.
status: draft
tags: [oracle, animation, walking, browser]
runtime: shell
parameters:
  - { name: manifest, type: string, required: true }
  - { name: trace, type: string, required: false }
  - { name: index, type: integer, required: false }
  - { name: capacity, type: string, required: false }
  - { name: idle, type: boolean, required: false }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-passer-hair.mjs
  receipt: [pin, browser, backend, bones, styles, views, paletteMs, worldMs, submitMs, district, replay, full, world, rows, comparison, projected]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-passer-hair.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-20T03:28:52Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

With `--prefix-sweep CAPACITY`, verify the previous pose horizon
and predicted endpoint against the recorded extension. Charge
the same frozen inputs to both arms. Count completed chunks,
chunks without a usable sweep, and callbacks that exceed their
reported budget. A late callback leaves the full cost at draw.

Run `node worlds/ville-paris/visit/route/check-passer-hair.mjs "$manifest"`
with a local Grenelle manifest cooked with detail levels. A loopback
server serves the checked bundle. Require Chromium with SwiftShader.
The check uses the [shared player](../algorithms/shared-clip-interval.md)
and [hair rebinding](../algorithms/rebound-hair.md).

Record each branch and its parent before binding. Compare the same
objects with those branches restored and removed, without advancing
the draw clock between captures. Require the same submitted mesh
identities, counts, camera and mesh matrices, bone palettes, WebGL
pixels and browser screenshots. Hide the hair meshes separately
to ensure each portrait is sensitive to visible hair. In the
reverse view only the player may submit meshes.

For the standalone comparison, capture each original hair skeleton
before rebinding. Reconstruct the full palette on the actual body
by name with the original hair inverse binds. Compare all skinned
hair positions and the referenced matrix prefix. Check each vertex
against the world head transform times the hairstyle inverse.
Substitute the body inverse on the first vertex as a negative
control. Switch between full and reduced palettes separately from
restoring the detached bones. Require matching images in both tests.

For paletteMs, update the 33 hair skeletons 200 times per batch.
Alternate the order and discard four warmup pairs before reporting
ten paired timings per run. These times exclude rendering, matrix
propagation through the scene and GPU transfer.

Measure forced world updates separately from renderer submission.
Alternate order and report the median of paired differences. All
readbacks are outside the measured intervals. A standalone scene
cannot establish the presentation time of a live district visit.

For the [district fixture](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/sport.md#hair-branches-with-the-grenelle-district)
append the network trace path and draw index. This mode reports
`district`, `replay`, `full`, `world`, `rows` and `comparison` in
place of the isolated timings. Check the camera and panel, archived
WebGL attributes, draw counts and player session. Compare complete
pairs using [presentation feedback](../algorithms/walk-presented.md).
Count renderer savings on all pairs after warmup. Keep synthetic
offscreen placements explicit when interpreting results.

Append `--sweep CAPACITY` to charge the trimmed arm for a
[bounded camera update](../algorithms/walk-catchup-view.md).
Recheck the [guarded slot](../algorithms/walk-projection-capacity.md)
against original motion, then compare the browser capsule with
the newly replayed destination. Both arms render that destination.
Check `projected` against the full control and require a change
from the original viewpoint. Compare `workMs` through presentation
including camera work. The series repeats a single transition.

Use `--idle-sweep CAPACITY` to request [advance preparation](../algorithms/walk-idle-sweep.md)
before each trimmed callback. Count a hit only when the scheduled
result is consumed. Separate callbacks with insufficient budget
from callbacks absent at draw time. Report idle duration independently
of draw work. The original collision and pixel checks still apply.

# Palette results

2026-12-20, Chromium 155 SwiftShader, 1280 by 720, quay 6bd693ba.
Three runs covered all ten body and hairstyle pairs. Each of three
views checked 62,025 hair vertices across 32 passers and one player.
Full and reduced palettes gave identical vertices and pixels.
World head error stayed below 1e-14 m. The substituted inverse
displaced a sampled vertex by 51.2 mm. Allocated hair matrix
arrays fell from 211,200 to 33,792 bytes across these actors.
The full versus reduced median milliseconds per 33 updates were
0.217 versus 0.021, 0.136 versus 0.016 and 0.185 versus 0.020.
These measurements used a shared CPU with a concurrent software
render. They do not predict frame time.
