---
type: Algorithm
title: Paris camera startup groups
description: Cull consecutive page groups while the full camera hierarchy builds.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, rendering]
sources:
  - id: cooker
    title: Skyline page directory
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_skyline.py
  - id: views
    title: Municipal selection comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-camera-index.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T19:23:31Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During [deferred construction](paris-camera-startup.md), a walking turn can trigger three full scans per draw. Reusing the last visible set is unsafe when camera orientation or position changes.

# Idea

Exploit spatial locality in the directory[^cooker]. Use temporary bounds for contiguous groups while preserving exact membership even with arbitrary order.

# Method

During ID preparation, accumulate each group of 32 descriptors and compute its enclosing box using the same routine as the [camera hierarchy](paris-camera-index.md). Publish the box and its exclusive end together. Include the last short group. Test published groups in order using a [mask of camera views](paris-camera-traversal.md). Skip rejected ranges. Check individual descriptors in surviving groups and then the entire unpublished suffix. Retire temporary bounds when the final root is ready or the reader closes.

# Invariants

A suspended group remains in the suffix until its bounds are complete. No page can be omitted at a checkpoint. Preserve the local set and the insertion order of every eye. A group containing terrain includes the camera height range as well as known heights, with the same padding applied at both levels.

# Cost

One extra pass over bounds uses at most 516 temporary boxes on the municipal fixture of 16,495 descriptors. With every group ready and the final tree still pending, 288 eye selections used 665,754 box tests including groups against 4,465,923 exhaustive tests. The completed hierarchy retained its original 659,272 tests in the separate 339-eye municipal sweep.

Four headless Chromium comparisons alternated policy order. Each tab first selects a fixed view, then selects the centre and two side views on 96 animation callbacks. The flat control runs the same background builder and uses a separate unstarted selector until publication. Medians across runs are in milliseconds. The moving total excludes the initial selection and idle work.

| Policy | First selection | Moving total | Per-run p95 | Per-run maximum | First observed readiness |
| --- | ---: | ---: | ---: | ---: | ---: |
| Synchronous | 85.65 | 335.0 | 4.25 | 7.4 | 94.05 |
| Deferred with flat queries | 10.85 | 558.3 | 11.1 | 19.45 | 604.4 |
| Deferred with groups | 14.65 | 386.4 | 11.1 | 22.95 | 682.25 |

# Failure modes

Mixed or scattered pages may intersect nearly every group, adding one test per group. The first query still scans every page. The grouped runs reduced cumulative selection time but their worst individual query across runs reached 26.2 ms. The measurements cover CPU selection on synthetic municipal volumes with pilot geometry bounds. They exclude delivery, decoding and display.

# Alternatives

D-589 compares immediate construction, exhaustive fallback and temporary groups. Full construction before the first selection is still preferable for steady query cost if the caller can tolerate a slower startup.

# Oracle

From worlds/ville-paris set INVENTORY and TRACE to the matching digest-named municipal inventory and version two walking trace[^views]. Run each order twice.

```sh
node visit/route/check-city-camera-index.mjs "$INVENTORY" --browser --motion "$TRACE"
node visit/route/check-city-camera-index.mjs "$INVENTORY" --browser --motion "$TRACE" --reverse
python3 -m unittest test_city_skyline.SkylineTests.test_moving_window
```

Select 24 evenly spaced poses from each of four runs. Use the horizontal direction over up to three ticks on either side and the recorded foot height plus 1.65 m. Include side views at ±60°. Compare each ordered union to exhaustive selection. At the fully grouped checkpoint require fewer than half as many box tests. The loader fixture checks scattered ordering, partial groups, a one-page tail and cleanup.

# Reuse

The [skyline reader](../modules/paris-skyline.md) uses groups automatically during deferred construction. Index statistics count queries using any groups and report the current covered prefix length. Coverage returns to zero after publication or cancellation.

[^cooker]: Building pages are emitted in owner coordinate order.
[^views]: The comparison verifies inventory and trajectory hashes, visit identity and municipal edition.
