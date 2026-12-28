---
type: Algorithm
title: Paris municipal page streaming
description: Commit verified district contributions and geometry for the same horizontal window.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, geometry]
sources:
  - id: reference
    title: Python municipal directory
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_index.py
  - id: test
    title: Client lookup and recovery checks
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-atlas.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T16:21:22Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A camera can leave the small pilot while staying inside Paris. The
client needs to distinguish an unloaded municipal page, a cell with
no district contributions and a district cell without pilot data.

# Idea

Stage the [municipal directory](../modules/paris-city-index.md) pages
in the same transaction as [moving scene windows](paris-skyline-stream.md).
Use the directory alone to rule out absent pages.

# Method

Select 729 m page coordinates by floor division of the closed window
limits. Verify page size, digest, cell count, ownership, district
uniqueness and area bounds against the Python format.[^reference]
Index the 81 cell slots with 82 Uint16 offsets. Each contribution
uses a pair of Float64 values for the district and square millimetres.
A full cell has 6,561,000,000 square millimetres, exceeding uint32.

# Invariants

Only committed pages answer queries. On failure retain previous
geometry and district data. Return null for an uncommitted known page
and an empty parts array for a cell outside the sparse footprint.
Membership concerns a whole cell. A shared tile cannot determine the
district of a point. Layer names describe inventory coverage and do
not imply the corresponding features are rendered or traversable.

# Cost

A decoded page uses 164 bytes plus 16 bytes per contribution in typed
arrays. A full selection scan visits 246 municipal page descriptors. [Walking window reuse](paris-walk-stream.md) can skip this scan.
The 20 district controls and eight review points read 28 distinct pages
totalling 60,617 encoded bytes versus 452,996 for all pages. These
counts exclude directories, geometry and JavaScript object overhead.

# Failure modes

A camera target may have no geometry. Six review cells lack every
pilot layer. Bir-Hakeim contains bridge, bank, water and street data.
The Eiffel cell contains a bank and, since D-559, the [tower](paris-landmark-stream.md). None of these checks validates a
walk to the target, a path through a wood or a landmark's visibility.

# Alternatives

The [survey reader](paris-survey-stream.md) needs no municipal page
reads. Use it when following an already resolved street chain.

# Oracle

From worlds/ville-paris run `python3 -m unittest test_city_inventory`.
The small scene tests 625 occupied cells. With OSAGE_SKYLINE_VISIT
and the registered boundary edition installed, compare all page slots
against Python at their lower corner and just inside the opposite
corner.[^test] Corrupt a replacement page, check the old view, retry
and release the entire selection. The inventory includes the official
representative points and eight authored review targets, including the
two interior wood controls and the local tower model's centre.

# Reuse

Call [loadCityAtlas](../modules/paris-skyline.md) with an inventory
digest, layered reader, materials and initial XZ window. Await update
before querying the new cell.

[^reference]: The offline reader provides exact per-cell contributions.
[^test]: The Node test exercises negative coordinates, shared cells and eviction.
