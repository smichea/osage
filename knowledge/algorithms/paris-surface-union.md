---
type: Algorithm
title: Terrain and water union
description: Separate shared and uncovered area per district and cell.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_surface.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, geometry, terrain]
sources:
  - id: grid
    title: Paris footprint
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_index.py
  - id: export
    title: IGN block export
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/export-block.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T10:06:07Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A duplicate triangle can offset an equal-sized gap when adding face areas. A projected terrain mesh may also legitimately underlie water.

# Idea

Sweep the actual placed triangles[^export] against the district footprint[^grid]. Measure intervals by membership in each layer independently.

# Method

Orient each triangle's edge contributions by its projected winding. Ignore zero-area faces and cancel equal internal edges within a layer. Split columns at vertices and then at every crossing of active linear edges. Within each resulting strip the event order is stable. Track the active district and both layer depths. Integrate spans using the [clamped linear height](paris-city-footprint.md) per row.

D-551 applies [the official edition correction](paris-official-footprint.md) during integration. Sweep the 15th in its own channel after validating every other district pair. Assign an interval to the primary channel whenever it is occupied. This resolves the 7/15 overlap separately for each material. The ordinary entry point still rejects overlaps.

# Invariants

The four classes are missing, terrain alone, water alone and both. Positive depth counts once regardless of multiplicity. Horizontal coordinates must share a frame and district IDs must be positive integers. Reconcile all four areas with the original footprint per district cell.

# Cost

For k active lines the strip crossing search compares up to k(k−1)/2 pairs. Each subdivision sorts events again. Exact cancellation reduces this work on indexed meshes. Dense independent meshes need further partitioning before a city-scale performance claim.

# Failure modes

Nearly coincident edges can generate thin strips sensitive to floating-point rounding. Zero projected area gives no coverage. The audit cannot establish layer provenance or surface height from triangles alone.

# Alternatives

Direct half-plane clipping gives an independent area oracle on non-overlapping triangles. Applying it face by face to arbitrary inputs double-counts overlap. See D-500.

# Oracle

The [surface audit](../modules/paris-city-surface.md) compares 60 deterministic triangles and the 674-face pilot river to direct clipping within 1 mm² per cell. Fixtures cover crossing diagonals, opposite winding, repeated faces, holes, adjacent districts and partial rows. Over the full 933,232.638 m² archived river, 0.263165 m² are absent and 0.240636 m² lie outside the source. These differences remain unresolved. The clipping tolerance measures agreement between calculations, independently of source fidelity.

For D-551 run the [municipal mode](../modules/paris-city-surface.md) with the registered Paris Data edition. The full audit took 4.72 seconds locally including file output. The 17,559 district parts reconcile individually to within 1 mm². Summing water over districts in each cell agrees with direct clipping of the pilot triangles within 1 mm². A synthetic shared strip crosses two rows and all four material classes. Of 16,471 unique tiles, 16,190 are empty, 274 partial and seven full within tolerance. The pilot supplies 933,232.616 m² of water and leaves 104,439,539.001 m² without either layer. No provider terrain was supplied.

# Reuse

Pass the district mapping and projected triangle iterables to `measure`. Group its results by district before summarising when multiple districts share a cell.

[^grid]: The district sweep supplies the target intervals and their independent area totals.
[^export]: The pinned water mesh represents the full source polygon.
