---
type: Algorithm
title: Terrain catalogue matching
description: Cross-check catalogue tile names, projected polygons and native raster corners before planning.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_terrain_plan.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, terrain, geometry]
sources:
  - id: survey
    title: Local IGN height controls
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/height_controls.py
  - id: projection
    title: Lambert-93 projection controls
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/pilot_crop.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T18:40:14Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

One local catalogue record can anchor a grid. Its URL and edition cannot establish other tiles.

# Idea

Use the Grenelle survey's WFS layer[^survey] and a bounding box covering the centre of every planned tile. Join the reviewed response to the [sample windows](paris-terrain-windows.md) by exact outer raster corners.

# Method

Check the digest, geographic CRS, feature count and uniqueness. Validate the Lambert-93 and IGN69 GetMap parameters against the native sampler. Shift the northwest outer corner east and south by 0.25 m to the first sample centre. Require the exact kilometre indices encoded in the tile name. Project the four geographic corners[^projection] and compare them to the resulting kilometre square in cyclic order, allowing either winding and 2 cm of projection tolerance. Index by the original unrounded outer corner.

# Invariants

An inventory cannot replace the original Grenelle pin. Generate crops only from matched records. Keep the corresponding collection digest and feature identity with each plan. Missing slots retain their unverified status.

# Cost

For f features, s slots and w windows, matching and crop verification cost O(f + s + w) expected time. The metadata collection is held in memory. The bounding box can include nearby records outside the planned slots.

# Failure modes

A truncated collection or multiple records for a corner fail the batch. A revised edition may require a new comparison with the pinned record. A valid local fixture can satisfy geometry checks. Actual source verification and raster receipts remain independent.

# Alternatives

D-577 compares the single-feature survey to a bounded inventory. Guessing a URL from a neighbour loses the link to the surveyed tile.

# Oracle

Run the [planner tests](../modules/paris-terrain-plan.md). The local anchor yields one catalogued slot. Adding 139 synthetic records in a temporary directory yields 337 distinct GetMap windows with the expected origins and dimensions. Tests reject ambiguous, truncated, shifted, mislabelled and conflicting inputs.

# Reuse

Use with reviewed local collections matching the Grenelle WFS schema. No requests are sent.

[^survey]: The reference survey uses longitude then latitude in CRS:84.
[^projection]: The local projection has independent forward and inverse controls.
