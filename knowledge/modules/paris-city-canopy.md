---
type: Module
title: Paris island canopy
description: Stream eight illustrative trees in up to two instanced draws with a distant proxy.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_canopy.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, rendering]
sources:
  - id: tree
    title: Poly Haven Island Tree 02
    resource: https://polyhaven.com/a/island_tree_02
  - id: instances
    title: Three.js r187 InstancedMesh
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/InstancedMesh.js
  - id: lod
    title: Three.js r187 LOD
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/LOD.js
generated: { by: "OpenAI/Codex", at: "2026-12-18T19:47:26Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Restore the eight near trees from the [island](grenelle-cygnes.md) in the municipal replay. The existing visit supplies the baked prototype[^tree] and a simpler distant tree.

# Concepts

One transformation per tree preserves its rotation and size[^instances]. The eight trees switch together[^lod] at a zoom-adjusted 90 m from the first trunk and switch back below 81 m. Within the near group each foot uses its own zoom-adjusted eye distance. A full tree switches to the [intermediate subset](../algorithms/paris-canopy-coverage.md) at 20 m and back below 18 m. Initial selection uses 20 m. Two batches compact the original matrices in source order only when the membership mask changes. Invalidate bounds after each change.

# Architecture

For each placement project the foot and sample one local unit in both directions along each transformed axis. Half each projected difference gives a column of the local affine transform. Store translations relative to the first foot. Centre the proxy on its trunk and match the detailed height. The inventory includes occupied cells from both shapes.

Before drawing, the [atomic window](../algorithms/paris-skyline-stream.md) chooses a payload for each camera request. A visible grove uses the coarse payload beyond 110 zoom-adjusted metres. A pending or resident complete page stays selected while any eye is within 135 m. Read distances from each updated world matrix. A window without a camera keeps the complete page. An upgrade or downgrade replaces the other object only when the entire new window is ready.

# Interfaces

Use `--compact-canopy` for [lossless delta lanes](../algorithms/paris-canopy-lanes.md) in canopy/4. The default `--canopy` remains canopy/3.

Use `city_inventory.py --canopy` with the pinned visit. The optional inventory object references a deflated crossing payload by SHA-256. In little-endian order, canopy/2 contains eight column-major float32 matrices, 276 proxy XYZ float32 triples and RGB8 triples, then detailed XYZ float32 triples, uint16 triangle indices and RGB8 triples. The reader retains this two-level format. The current canopy/3 cook inserts a second uint16 index stream immediately before the final RGB8 array. It shares positions and colours between both near batches, reserving the original matrices for the far mesh. Eviction releases each geometry and instance batch and any owned material once.

The optional coarse descriptor identifies a separate deflated copy of the exact 4,652-byte prefix through the proxy colours. It costs 1,336 bytes. The local host lists both crossing objects. Older inventories without the descriptor continue to load the complete page. The inventory counts both encodings and eight distinct placements.

# Invariants

Check each detailed vertex against full projection within 1 mm during cooking. Reject incorrect sizes, nonfinite coordinates, invalid indices, reflected or non-affine placements and vertices outside the combined bounds with 1 mm tolerance at load time. The page has no collision role.

# Knowledge

Run `python3 -m unittest test_city_inventory.Inventory.test_canopy` with OSAGE_SKYLINE_VISIT and registered Paris Data. It compares geometry and colours, checks the four occupied cells and exercises switching, disposal, corrupt bytes and a rehashed invalid matrix. The largest placement error across 147,320 vertices was 0.012 mm rounded up. Colours differ by at most half an RGB8 step.

The Node oracle checks that a corrupt upgrade leaves the coarse mesh attached, a superseded upgrade ignores a late result, a second zoomed eye can request detail, and the 110 to 135 m band avoids repeated reads. The browser test checks the requested digests at startup and after the return seek. The walk stream oracle compares the selected digests and buffer counts at every controller position against the same inventory with the coarse descriptor removed.

# Reuse

The [atlas](paris-skyline.md) tracks 441,759 bytes including 1,024 bytes of compacted matrices. The two-level control used 401,735 bytes and eight independent detailed copies would use 3,176,664 bytes. Compression costs 315,695 bytes, up 30,009 from the control. The page adds one distant draw and at most two near draws.

# Limits

The grove origin approximates the far transition. All three levels stay resident while the complete page is loaded. A fast seek or a slow connection can exhaust the 20 m lead before detail arrives. The transition can be visible. At reverse tick 180 two detailed and six intermediate placements submit 79,286 triangles instead of 161,144. This split depends on the camera and its history. The model and planting are illustrative.

[^tree]: The asset manifest records the CC0 source used by the detailed visit.
[^instances]: A shared geometry and material accept per-instance matrices.
[^lod]: Three.js uses the active level to apply hysteresis.
