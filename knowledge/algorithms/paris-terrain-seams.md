---
type: Algorithm
title: Joining terrain windows
description: Join native samples across aligned windows before assigning quads to pages.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_terrain.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, geometry, terrain]
sources:
  - id: grid
    title: Three.js PlaneGeometry
    resource: https://github.com/mrdoob/three.js/blob/dev/src/geometries/PlaneGeometry.js
  - id: mnt
    title: Quay terrain sampler
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/quay_mnt.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T10:11:37Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Adjacent raster windows end half a pixel away from their shared edge. Meshing each window independently leaves a gap. Overlapping windows can also duplicate surfaces.

# Idea

Join the native sample centres[^mnt] first. Apply the regular grid triangulation[^grid] once per complete four-sample neighbourhood.

# Method

D-574 uses the westernmost and northernmost catalogue edges as the common origin. Add the exact half-metre column and row offsets to each local sample key. Reject fractional offsets. Process inputs in canonical request and receipt digest order so that duplicate counts and directory bytes are reproducible. Check the same visit and provenance kind across the batch.

Use the resulting column and row as the vertex key. Merge matching duplicates and reject disagreement in either height or validity. The northwest vertex owns each quad on the 81 m grid. Store each page's sorted vertex keys and elevations plus the indices of quad starts. Rebuild triangles along the southwest to northeast diagonal. Convert all vertices from the same first pixel centre with a half-metre step.

# Invariants

Never extrapolate the outer half pixel. A missing interior sample removes four quads. Shared vertices have the same coordinates on both pages. The projected area of each accepted quad is 0.25 m².

# Cost

The in-memory reference holds all distinct samples and quad starts and sorts n sample keys in O(n log n). The default [block cook](paris-terrain-blocks.md) limits sorting to one neighbourhood at a time. The four-window synthetic ramp produced 66,829 quads on six pages. A version one run used 413,091 bytes including metadata against 2,421,696 bytes of expanded float32 positions and uint32 indices. Version two adds [seam normals](paris-terrain-normals.md). The synthetic ramp compresses regularly. File digests and real terrain will change the encoded size.

# Failure modes

One contradictory overlap rejects the entire mosaic. NoData near a seam can remove surface on both sides. A page may extend half a metre beyond its owner tile. Select using decoded bounds.

# Alternatives

Independent regular planes are sufficient for disjoint grids with no seam requirement. The quay sampler answers individual elevation queries without constructing faces. See D-501.

# Oracle

The [terrain tests](../modules/paris-terrain.md) compare projected union area with a separate neighbourhood count on four synthetic windows. Both give 16,707.25 m². Other cases exercise adjacent and overlapping windows, opposite pixel conventions, a missing sample, a shared water edge, upward winding, corrupt data and rejection of synthetic pilot inputs.

For D-574, run `python3 -m unittest test_city_terrain` with Pillow. Four adjacent 4 by 4 synthetic GeoTIFFs yield 36 independent quads or 49 joined quads. Their four page digests match one 8 by 8 control, including seam normals. Removing one junction sample leaves 35 independent or 45 joined quads. Reversing the inputs preserves the directory digest. Three separated grids retain their gaps. The tests reject conflicting validity, offsets of 0.25 m, differing visits and mixed fixture and provider labels.

# Reuse

Use the [surface union](paris-surface-union.md) for combined water and terrain coverage. Summing layer areas independently would double-count shared support.

[^grid]: PlaneGeometry supplies the face index order for a regular grid.
[^mnt]: Quay MNT resolves PixelIsPoint and PixelIsArea to catalogue cell centres.
