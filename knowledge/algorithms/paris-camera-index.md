---
type: Algorithm
title: Paris camera bounds hierarchy
description: Reject groups of scene pages while preserving per-view directory order.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, rendering]
sources:
  - id: three
    title: Three.js r187 Octree
    resource: https://github.com/mrdoob/three.js/blob/r187/examples/jsm/math/Octree.js
  - id: views
    title: Municipal selection comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-camera-index.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T19:15:24Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Each [walking turn](paris-walk-turns.md) can require three camera queries. Testing every box per eye scales with the whole directory even for a short visible range.

# Idea

Enclose nearby pages in a binary bounding volume hierarchy. Reject an entire branch when its enclosing box misses the frustum. Keep directory order for loading.

# Method

Start on first camera use for more than 32 descriptors. Above 512 descriptors [build between draws](paris-camera-startup.md) and use [temporary groups](paris-camera-groups.md) until publication. Split the longest horizontal extent at its midpoint and partition by box centre. If either child would receive less than a quarter of the input, split the list in half by count. Stop at eight pages. [Share branch traversal](paris-camera-traversal.md) across eyes and test only leaves absent from the incoming set. Sort accepted descriptor indices numerically within each eye before appending in camera order.

# Invariants

Every page belongs to one leaf. Branches contain the original bounds of their descendants. Where terrain has unknown elevation, extend the branch Y interval to include the full camera height interval while keeping known geometry heights. Substitute that camera interval on individual terrain pages. Expand all boxes by the same numerical guard and requested padding. A plane rejecting a branch also rejects its descendants. Local selection and its movement bound remain independent.

# Cost

The split guard bounds depth logarithmically. Construction takes O(n log n) time and O(n) storage. A query can still visit every node and sort all matches. The pilot alone uses a flat scan.

On the [official footprint](paris-official-footprint.md) with one synthetic box per occupied tile and 24 actual pilot pages, 339 perspective eye queries visited 659,272 boxes including internal nodes against 5,301,159 flat tests. The hierarchy had 5,219 nodes. Three D-587 Node runs with synchronous construction took 88–135 ms to build, 239–416 ms to query and 638–1,169 ms for flat queries. The measurements include set copying, exclude file input and are subject to scheduling and JIT variation.

# Failure modes

Flat selection during startup can still stall a frame. Large overlapping bounds and views covering the whole city weaken pruning. The fixture models spatial occupancy only. No citywide assets, decoding, GPU cost or network timing are measured.

# Alternatives

D-586 compared flat scans and the Three.js Octree[^three] with sorted median splitting. The median version used 4,317 nodes and 665,075 tests with a 208–237 ms build. D-587 reduced first use cost with midpoint splitting at the cost of more nodes. The measured build reduction varied and did not consistently reach half.

# Oracle

From worlds/ville-paris point INVENTORY to the digest-named pilot report built with the registered official edition.

```sh
node visit/route/check-city-camera-index.mjs "$INVENTORY"
python3 -m unittest test_city_skyline.SkylineTests.test_moving_window
```

Check every ordered result by descriptor identity against a separate exhaustive scan[^views]. Exercise 113 locations including the eastern and western extremes, three eyes per location and eight orthographic views. Require fewer than half the flat tests on the perspective sweep. The loader fixture checks 36 compressed building pages, overlapping views, local fallback, the flat threshold and coincident centres.

# Reuse

Keep the directory immutable for the reader lifetime. Use the [skyline loader](../modules/paris-skyline.md) to coordinate selection, admission and disposal.

[^three]: The reference octree assigns a triangle to each child box it intersects.
[^views]: The fixture verifies digest names and uses unknown heights on every fifth synthetic box.
