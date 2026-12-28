---
type: Algorithm
title: Passy shoreline continuation
description: Join four archived shoreline edges to the illustrative bank.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_crossing.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, geometry]
sources:
  - id: bank
    title: Authored Passy profile
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes.py
  - id: source
    title: Archived IGN BD TOPO extract
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/reference/block.geojson
generated: { by: "OpenAI/Codex", at: "2026-12-18T19:39:16Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The first [municipal replay](../modules/paris-city-replay.md) view shows sky between the Passy bank and water. The existing surface begins at outer ring vertex 65[^bank]. Four shoreline edges in the local archive precede that point.

# Idea

Continue the illustrative bank cross-section from the existing seam to vertex 61. Keep every water triangle and the pedestrian controller unchanged.

# Method

Verify the SHA-256 of the original uncompressed packed bank and the archived block[^source]. Project controls 61 through 65 into the city frame. Require exactly one placed water vertex within 1 mm of each control and exactly one incident triangle on each connecting edge. Copy the original seam's foot, cap and three inland points by translating them horizontally at each preceding vertex. Reuse the original section at 65. Add two wall triangles and six ground triangles per edge using the same palette. Reject folds. Record the source, river, profile, ring range, role and projected length in the inventory.

# Invariants

The extra primitive belongs to the existing Passy bank. All five seam positions match before eight-decimal packing. The archive cut from 59 through 61 is transverse to the channel. It gives no land boundary for this method. The new faces are illustrative and supply no terrain measurements or collision support.

# Cost

The four edges measure 75.7574 m. The bank grows from 120 to 152 triangles and from 1,639 to 1,966 compressed bytes. Two more municipal cells intersect the bank layer. The five other banks, bridge, landmark and fifteen water pages retain their payload hashes.

# Failure modes

The wall ends at the archived channel limit. Sky remains visible below the horizon on the left of the first frame. A different section or changed control geometry requires another review.

# Alternatives

D-592 compares rebuilding the full visit with extending the independently published bank. The latter preserves the pinned visit, contact digest and controller replay.

# Oracle

From worlds/ville-paris use the pinned Passy visit, an empty output directory and its matching trace. Set INVENTORY to the path printed by the cook.

```sh
python3 -m unittest test_city_crossing test_city_inventory
python3 city_inventory.py "$OSAGE_SKYLINE_VISIT" "$OUT" --passy-shore
node visit/route/check-city-replay.mjs "$INVENTORY" "$TRACE"
```

Check seam identity, water boundary membership, orientation, changed page count, decoded corners and rejection of changed or missing controls. For before and after comparisons use OSAGE_CITY_CAPTURE with separate unused paths and the two inventories.

# Reuse

Select the cook explicitly for the reviewed source pair. The [crossing reader](../modules/paris-city-crossing.md) already accepts several primitives in one bank page.

[^bank]: The island builder uses the river ring from 65 through 76 for the opposite bank.
[^source]: IGN BD TOPO, 7 December 2026, Licence Ouverte 2.0. The archive retains feature identifiers and XY coordinates.
