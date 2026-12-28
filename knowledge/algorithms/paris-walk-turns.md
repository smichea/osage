---
type: Algorithm
title: Paris walking turns during page reads
description: Stage side views and compare pending frames to full residency.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, rendering]
sources:
  - id: three
    title: Three.js r187 ArrayCamera
    resource: https://github.com/mrdoob/three.js/blob/r187/src/cameras/ArrayCamera.js
  - id: views
    title: Offline controller view comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-walk-views.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T19:10:46Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [walking camera](paris-walk-views.md) matches the full pilot after a commit. While a transfer is pending the previous set can lack geometry seen after a turn. In the four runs the largest twelve-tick heading change reached 90.39 degrees.

# Idea

Select the union of the displayed view and two side views before a turn. This uses the current camera alone. A separate experiment expands bounding boxes to anticipate translation.

# Method

Supply a flat Three.js ArrayCamera[^three]. Start from the local selection and add pages intersecting each successive frustum. Skip pages already selected. For the experiment copy the centre camera and rotate around its local Y axis by equal and opposite angles. Draw only the centre camera. The optional padding expands all three axes of each page box in metres in addition to the numerical guard.

# Invariants

Empty and nested camera arrays reject the update before replacing a target. Selection preserves local pages. Updating without a camera removes the extra coverage. A single transaction commits the union. Neither side camera changes the projection used to render the reference.

# Cost

Views [share a traversal](paris-camera-traversal.md) of the camera index, with each page attributed to the first accepting view. Each row covers 60,455 poses across four independent starts with a 70 m local half-width. Reads include startup and aborted transfers. The full pilot needs 24 reads per start and 1,418,272 tracked geometry bytes.

| Side angle | Extra padding | Cache | Stalls | Affected / pending frames | Changed pixels | Reads | Peak geometry bytes |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| None | 0 m | Off | 15 | 31 / 174 | 2,677 | 74 | 1,406,242 |
| None | 1 m | Off | 14 | 31 / 163 | 2,677 | 73 | 1,406,242 |
| None | 5 m | Off | 14 | 30 / 164 | 2,649 | 73 | 1,406,242 |
| 60° | 0 m | Off | 14 | 0 / 162 | 0 | 91 | 1,408,810 |
| 90° | 0 m | Off | 16 | 0 / 192 | 0 | 101 | 1,408,810 |
| None | 0 m | 8 KiB | 12 | 31 / 141 | 2,677 | 69 | 1,406,242 |
| 60° | 0 m | 8 KiB | 12 | 0 / 141 | 0 | 85 | 1,408,810 |

The [encoded cache](paris-page-cache.md) peaked at 8,118 and 8,158 bytes respectively. With 60° side views the sum of both tracked peaks is only 1,304 bytes below full residency. Allocation overhead, decoding and GPU memory are excluded.

# Failure modes

A wider turn, a different lens or a longer delay can expose missing pages. Stalls start when each policy requests data so the exact sample times vary. Only the first external transfer of a batch waits. Cache decoding and remaining transfers finish between simulated ticks. This measures neither frame rate nor network latency. The pilot has few large pages and provides no citywide memory guarantee.

# Alternatives

D-584 tested translation guards. Even at 5 m the worst frame still differed by 163 pixels. D-585 found no additional pixel benefit at 90° over 60° and exceeded the read count for four full starts. Full residency avoids stalls altogether on this pilot.

# Oracle

Use the inputs of the walking camera oracle from worlds/ville-paris.

```sh
python3 check-city-masonry.py "$MANIFEST" "$INVENTORY" --stalls "$TRACE"
python3 -m unittest test_city_terrain
```

Warm each starting view. Delay the first external page for twelve poses or until the last pose. Continue submitting updates even after an abort. Compare every pending RGBA frame at 240 by 135 pixels to the fully resident pilot and compare again after each release[^views]. Require an affected control, exact pending pixels with 60° side views, exact settled frames after release and combined tracked peaks below full residency for the 60° cases. The terrain fixture checks both subcamera orders, invalid arrays, translation padding and local fallback.

# Reuse

Pass the selection camera to `update(windowXZ,camera)` on the [skyline or atlas](../modules/paris-skyline.md). Keep a separate display camera when using additional views only for selection.

[^three]: ArrayCamera groups component cameras. Only their transforms and projections participate in page selection.
[^views]: The replay injects delay at the page source and keeps the previous committed group on screen.
