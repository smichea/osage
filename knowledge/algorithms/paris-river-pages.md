---
type: Algorithm
title: River page clipping
description: Partition the Seine while keeping the crossing under one owner.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_crossing.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, geometry]
sources:
  - id: clip
    title: District triangle clipper
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/cook-pages.py
  - id: client
    title: Moving skyline windows
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T10:19:38Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A single river owner requires loading geometry kilometres away from a local camera. Splitting a compact bridge can separate its supports from its decks.

# Idea

Clip water at the 729 m directory grid[^clip] and keep the bridge under one owner with its full bounds. Compare to the same compressed encoding of the entire river.

# Method

Enumerate the horizontal page bounds touched by each source triangle. Clip against four half-planes and triangulate the convex result as a fan. Round coordinates to eight decimal places in metres for vertex identity. This is a numerical convention without any claim about survey precision. Use the southwest pilot origin and integer page offsets to reconstruct relative float positions in Three.js.[^client]

# Invariants

Check the projected signed area and winding of each partition before packing. At a shared boundary the coordinate normal to the cut is zero or 729 in page space. The other coordinates use a common offset on both sides. Preserve all indexed bridge corners within the rounding precision.

# Cost

The Passy water mesh grew from 674 to 1,176 triangles across 15 pages. Water payload at the pilot centre fell from 12,533 to 2,051 bytes. The crossing directory adds 3,433 bytes. All water pages together cost 20,050 bytes. The separate bridge uses 60,834 bytes. A viewer traversing the entire river pays for duplicated edges.

# Failure modes

The 729 m squares bound transfer granularity. A camera window touching an edge may require both pages. Rounding can affect thin triangles. The named source is required, and this cooker handles one specific crossing.

# Alternatives

The [building owner approach](paris-skyline-pages.md) avoids triangle inflation but loads the whole river whenever the camera intersects its bounds. D-503 keeps that approach for the bridge alone.

# Oracle

The [crossing test](../modules/paris-city-crossing.md) compares the original and decoded water unions per 81 m cell. Maximum observed difference was below 0.00000038 m² before float conversion. The 270 distinct shared seam positions agree exactly after conversion. Maximum float error per axis for the crossing layer was below 0.031 mm. All water triangles retained their winding. These tests use the placed water mesh as reference and inherit its [source discrepancies](paris-surface-union.md).

# Reuse

Use bounded owner pages for compact structures. Evaluate cold and complete transfers separately before selecting a page width for another river.

[^clip]: The district cooker provides the half-plane clipping implementation.
[^client]: The client subtracts the water page origin before writing float positions.
