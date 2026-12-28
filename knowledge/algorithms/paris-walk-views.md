---
type: Algorithm
title: Paris walking camera pages
description: Include distant visible scene pages in a local walking selection.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, rendering]
sources:
  - id: three
    title: Three.js r187 Frustum
    resource: https://github.com/mrdoob/three.js/blob/r187/src/math/Frustum.js
  - id: views
    title: Offline controller view comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-walk-views.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T19:00:25Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A nearby walking window can omit visible buildings, water and banks in perspective. A distant landmark exception alone leaves gaps.

# Idea

Keep the [local selection](paris-walk-stream.md) intact. Add scene pages whose bounds intersect the current camera frustum[^three].

# Method

Update the camera's world transform, multiply the projection and view matrices and extract six planes. Test each remaining scene box with 10 mm of padding. For terrain only the horizontal footprint is known. Unproject the eight clip corners to bound the possible vertical interval. Keep the municipal lookup pages local. Submit the union to the existing transactional loader.

# Invariants

The optional camera uses WebGL clip space and the same untransformed city frame as the scene. The caller must update its projection matrix after lens changes. The cached local set is never extended in place. A camera rotation can change the required set without changing the walking window. An update without a camera returns to the ordinary local selection.

A [turn replay](paris-walk-turns.md) also tests extra padding and multiple frusta while a page is in flight. A flat ArrayCamera selects the union of its views.

# Cost

Every camera request queries the [camera index](paris-camera-index.md), even when the local window was reused. The small pilot uses its flat path. The pilot reached 19 visible pages out of 24. Camera selection used 45 reads and peaked at 1,401,916 tracked bytes. Local selection used 19 reads and 1,383,070 bytes. Loading the whole pilot required 24 reads and 1,418,272 bytes. Immediate eviction caused repeated reads and the memory saving was small.

The [encoded page cache](paris-page-cache.md) reduces camera reads to 24 with a 16 KiB budget on this trace. The oracle also compares 12 and 32 KiB against the same reference.

# Failure modes

A box intersection may overfetch. The padding is a numerical precaution. The local scene lacks citywide geometry. Matching it cannot validate visual completeness, real hardware timing, network behaviour or continuous display during loading. The software test awaits each selection.

# Alternatives

D-582 compares the original 70 m half-width plus landmark policy with the union and the complete pilot. For a small repeatedly visited scene full residency may cost fewer reads.

# Oracle

From worlds/ville-paris use the registered municipal edition, matching inventory, street graph and visit. Set TRACE to the digest-named file in the empty trace directory after the first command.

```sh
python3 city_walk.py "$STREET_ROOT" "$MANIFEST" "$REPORT" --checkpoints --trace-dir "$TRACE_DIR"
python3 check-city-masonry.py "$MANIFEST" "$INVENTORY" --walk "$TRACE"
python3 -m unittest test_city_terrain test_city_skyline test_city_crossing test_city_inventory test_city_walk
```

The [controller trace](../modules/paris-city-walk.md) supplies physical XZ and foot elevation. Place the camera 1.65 m above the feet, looking horizontally along the displacement over up to three ticks on either side. Use a 64 degree vertical field of view, 0.1 to 2,500 m depth and 240 by 135 pixels. Sample run endpoints, every 3,000 ticks and both sides of local selection changes. Read back RGBA for all six scenes[^views].

Two software WebGL runs each produced 58 nonempty reference frames. Local selection changed 21,522 pixels over 42 frames. Camera selection matched every pixel. The terrain fixture separately checks a shallow view well above zero elevation, rotation away from a page, invalid input and local fallback.

# Reuse

Call `update(windowXZ,camera)` on the [skyline or atlas](../modules/paris-skyline.md) and await a successful commit before measuring the selected view.

[^three]: The plane test rejects a box only when its extreme corner is outside.
[^views]: The comparison uses the same camera and rendering materials for every variant.
