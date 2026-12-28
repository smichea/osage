---
type: Algorithm
title: Paris shared camera traversal
description: Select pages in eye order while sharing branch and page bounds.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, rendering]
sources:
  - id: three
    title: Three.js r187 FrustumArray
    resource: https://github.com/mrdoob/three.js/blob/r187/src/math/FrustumArray.js
  - id: views
    title: Municipal selection comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-camera-index.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T19:27:02Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During a [walking turn](paris-walk-turns.md), three separate page queries prepare overlapping boxes and copy intermediate sets. A single boolean union loses which camera should load a page first.

# Idea

Share the box and directory traversal across views. Retain the identity of the first accepting view, extending the any-view predicate of Three.js[^three].

# Method

Extract the frustum and vertical clip extent for each component camera. Use one positive integer mask per branch with one bit per view, batching at 30 views. Remove rejected eyes before visiting a branch's children. Prepare a page box once and test surviving views from the lowest bit upward. For terrain reconstruct the vertical interval from each eye separately, retaining known heights at mixed branches. Append the descriptor ID to the first accepting eye's list.

# Invariants

A rejected parent encloses every child for that eye. Retiring a bit cannot remove a visible page. Scan [temporary groups](paris-camera-groups.md) and their uncovered suffix in directory order. With the [completed tree](paris-camera-index.md) sort each hit list by descriptor index. Append lists in eye order after local pages. Each subsequent batch sees all pages previously admitted. No partial result replaces a live target if a later camera is invalid.

# Cost

The fully grouped 96-pose comparison prepared 477,999 boxes against 665,754 for three separate traversals. Both executed 665,754 frustum tests. In the completed municipal sweep 339 eye views required 536,372 box preparations against 659,272, with 659,272 tests in both cases. Space includes one hit ID per newly selected page and per-eye projection data. Nonoverlapping views can still visit disjoint branches.

Four headless Chromium pairs alternated order on the same workload of 96 sampled controller poses. Each policy starts with a single fixed camera and the same deferred build. Times below are medians across the four runs in milliseconds. Each moving query selects the centre and two side views. The moving total excludes the initial selection.

| Policy | First selection | Moving total | Per-run p95 | Per-run maximum | Observed readiness |
| --- | ---: | ---: | ---: | ---: | ---: |
| Separate | 12.50 | 367.95 | 8.60 | 20.25 | 611.15 |
| Shared | 15.15 | 323.05 | 6.60 | 14.20 | 600.65 |

# Failure modes

Both policies use the same initial single-camera path. Timings include scheduling variation and the moving maximum was worse with sharing in two pairs. The highest shared query took 17.6 ms. These CPU results do not guarantee frame rate. The municipal fixture uses synthetic bounds outside the pilot.

# Alternatives

D-590 compares the D-589 separate queries and the Three.js FrustumArray boolean union. The latter cannot directly express per-eye terrain heights or ordered page admission.

# Oracle

From worlds/ville-paris use the official inventory and matching version two controller trace. Run both orders twice[^views].

```sh
node visit/route/check-city-camera-index.mjs "$INVENTORY" --browser --motion "$TRACE" --paired
node visit/route/check-city-camera-index.mjs "$INVENTORY" --browser --motion "$TRACE" --paired --reverse
python3 -m unittest test_city_skyline test_city_terrain
python3 check-city-masonry.py "$MANIFEST" "$INVENTORY" --stalls "$TRACE"
```

Check exact identities and insertion order against exhaustive selection with dissimilar projections, padding, a 31-eye rig crossing the batch boundary, incomplete groups, scattered descriptors and completed trees. Compare counts at fixed build checkpoints independently of browser timing.

# Reuse

Pass a flat Three.js ArrayCamera to the [skyline or atlas](../modules/paris-skyline.md) update. The caller retains control of the display camera.

[^three]: FrustumArray accepts a box if any component frustum intersects it.
[^views]: The browser compares ordered results with exhaustive Node selections and times selection separately from validation.
