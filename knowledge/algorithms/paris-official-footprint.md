---
type: Algorithm
title: Paris Data boundary overlap accounting
description: Build the municipal footprint while counting a measured shared sliver once.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/official_footprint.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, geometry]
sources:
  - id: city
    title: Arrondissements, Direction de l'Urbanisme, Ville de Paris
    resource: https://opendata.paris.fr/explore/dataset/arrondissements/information/
  - id: reference
    title: District clipping reference
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/cook-pages.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T15:44:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The Paris Data arrondissements export processed on 3 December 2026
contains a small crossing of the boundaries of districts 7 and 15.[^city]
The ordinary [strip sweep](paris-city-footprint.md) rejects it.
Five cells exceed their maximum area. A sixth contains a shared strip
without being overfull.

# Idea

Preserve the two sources and the strict generic importer. Only allow
the measured exception in the registered edition. Split the two
districts' intersection into disjoint linear bands in each grid column.

# Method

Verify both decoded response digests against the asset manifest and
the specific GeoJSON digest against the importer. Check attribution,
edition, licence and administrative identifiers. Run the strict sweep
twice, once excluding each member of the pair. Every other pair still
undergoes the overlap test. Within each strip bounded by vertices or
grid columns, compare the two sets of occupied bands. Split at all
crossings of their top and bottom lines. Between consecutive cuts,
the higher numerical top and lower numerical bottom delimit the
intersection whenever the latter exceeds the former. Integrate their
clamped height difference per row.

Leave district 7 intact. Deduct the overlap from district 15 before
rounding to square millimetres. This tie break is a local accounting
convention. It has no administrative significance. Record affected
tiles and rounded deductions in the root. Keep the separately reported
unrounded sum.

# Invariants

Reject zero overlap, more than 0.01 m² of overlap, misplaced deductions
and loss of a whole contribution. Require adjusted areas within 0.00001
m² of the respective shoelace totals less deductions. Audit all page
digests and inventories. Require entire control cells at twenty source
points and one point each in Boulogne and Vincennes.

# Cost

Two strict sweeps plus a strip intersection for one pair. Work in each
strip grows with the product of active band counts in that pair.
Both tile maps remain resident during adjustment. A local build and
audit took about 2.2 seconds. The root used 21,398 bytes. Its 246 pages
used 452,996 bytes.

# Failure modes

No gaps are filled. Controls do not certify every external edge.
Reported surface attributes differ from integrated geometry, especially
in districts 12 and 13. Retain the per-district deltas. A new export
or changed catalogue body requires a fresh provenance check. Preserve
the database attribution and [ODbL](https://opendatacommons.org/licenses/odbl/)
separately from the code's licence.

# Alternatives

Normalizing overfull tiles misses a partial cell. Rounding the whole
city changes other boundaries. A general polygon overlay is appropriate
for arbitrary conflicts. D-549 scopes the exception to one pair.

# Oracle

Use the [boundary index commands](../modules/paris-city-index.md).
Compare an analytic triangle intersection with independent half-plane
clipping and check both districts in each affected source tile within
1.1 mm² after rounding.[^reference] Test partial occupancy, a third
overlapping district and a large overlap. The local edition yields
16,471 tiles, 105,372,771.616123 m² and a 0.006263814 m² deduction.

# Reuse

Use the [ordinary index](paris-city-footprint.md) for other sources.
The skyline reader can open the same directory without a new format.

[^city]: The two unmodified decoded responses are pinned in assets/manifest.toml.
[^reference]: The test uses the district cooker's axis-aligned half-plane clipping.
