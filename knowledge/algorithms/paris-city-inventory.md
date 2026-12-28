---
type: Algorithm
title: Paris pilot layer inventory
description: Locate decoded street axes and projected meshes in municipal cells and budget shared pages.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_inventory.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, geometry]
sources:
  - id: sat
    title: Separating axis theorem
    resource: https://dyn4j.org/2010/01/sat/
  - id: clip
    title: Pilot clipping reference
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/cook-pages.py
generated: { by: "OpenAI/Codex", at: "2026-12-20T03:13:18Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Which official cells contain some pilot geometry, and how much encoded
data belongs to the corresponding pages?

# Idea

Join sparse decoded geometry to the [municipal index](../modules/paris-city-index.md)
by 81 m cell. Keep a set of feature names and object digests per cell.
The optional `--skyline-cells` uses [editable building pages](paris-skyline-pages.md#editing-a-skyline).
The centre chooses storage. All intersected cells still contribute
to coverage. The dressed pilot retains 39 buildings in 14 occupied
cells with either layout.

# Method

With `--passy-walk`, bind the two optional Passy pages to the visit,
route digest and height. The [Passy check](../oracles/paris-city-passy.md)
compares both pages with the detailed source and tests eviction.

Split a line at exact rational grid crossings. Assign the midpoint of
each positive interval to its half-open cell. For each triangle, scale
binary XZ coordinates to integers with the same denominator. Enumerate
cells in its open projected extent and require strict interval overlap
along each edge normal.[^sat] Ignore faces with zero projected area.
Read all verified pages offline and union references per district.

# Invariants

Subtract each present_xz list from the pinned directory to recover
absences. Count each digest once per layer per district, even if several
features share it. The city union counts each shared cell once.
Directory bytes are separate. The boundary source retains Ville de
Paris attribution and the ODbL licence.

# Cost

Work grows with grid crossings sorted per segment, triangle bounding
box cells and cell references. Two original four-layer builds including the official
index took 6.19 and 6.30 seconds. Both produced the same 15,554 bytes.
Timing in hours stays outside the hashed report.

# Failure modes

A shared cell may touch multiple districts while the geometry lies in
only one. Presence says nothing about surface completeness, routing or
physical support. Bridge features count three authored nodes of one
crossing. Exclusions are per extractor and overlap. The street archive
excludes 41 other features. Skyline and crossing omit 50 and 79 nodes respectively in version two.

# Alternatives

Using page bounds alone adds 770 empty street cells, 266 water cells,
five bridge cells and two building cells. Centre ownership can miss
spans. Direct clipping is an independent small-fixture oracle.[^clip]

# Oracle

From worlds/ville-paris with the approved export installed and
OSAGE_SKYLINE_VISIT pointing to the pinned pilot manifest, run

```sh
python3 -m unittest test_city_inventory
python3 city_inventory.py "$OSAGE_SKYLINE_VISIT" /tmp/osage-inventory
```

Compare 160 seeded triangles and segments against exhaustive clipping
over 49 cells each. Check grid ties, shared pages and damaged content.
The original four layers touch 351 of 16,471 cells. Streets touch 108, buildings 14,
water 281 and the bridge seven. Their page payloads respectively use
6,923, 36,562, 20,050 and 60,834 bytes.

# Reuse

Use [daylight refresh](../modules/paris-city-daylight.md#interfaces)
to change the sky selection without rebuilding the four layer
directories. Both refresh commands check the store, visit pin and
directory digests. They do not audit unrelated page contents.

To edit asphalt on a fixed visit, use the [material-only refresh](paris-finish-cache.md).
It republishes the inventory in place by digest and preserves all
other layer entries.

Use `--courtyard` with a dressed visit to include the [Grenelle court page](paris-city-courtyard.md) in both occupied cells.

The optional `--canopy` flag includes the [island canopy](../modules/paris-city-canopy.md) descriptor and counts each placement once over the full and proxy geometry. The separate coarse encoding counts as another page only in cells touched by its triangles.

The optional `city_inventory.py --passy-shore` cook adds the [archived Passy shoreline](paris-passy-shore.md) to the illustrative bank page of the pinned pilot. The original GLB and collision scene stay unchanged.

Version two adds [six illustrative bank objects](paris-bank-pages.md) in
382 cells, bringing the union to 655. Bounding boxes add 220 empty bank
cells. The version two report uses 20,657 bytes. Version three adds the
[island promenade](../modules/paris-streets.md) as a street subset,
bringing the report to 21,326 bytes. Adding [municipal checkpoints
and review targets](paris-atlas-stream.md) brings it to 22,620 bytes.
The [Eiffel page](paris-landmark-stream.md) adds a sixth layer and
brings the report to 24,698 bytes. The island chain's 14 cells and 5,340 bytes in
two shared pages already count toward street totals. Keep terrain and park
paths unassessed until their own payloads are inventoried.

[^sat]: The grid axes and triangle edge normals cover both convex shapes.
[^clip]: The test clips each triangle to each cell independently.
