---
type: Algorithm
title: Paris skyline pages
description: Preserve building triangles with per-building precision.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_skyline.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, geometry]
sources:
  - id: batch
    title: Three.js visit batches
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/building-batches.js
  - id: cook
    title: District cooker
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/cook-pages.py
  - id: cache
    title: Bazel remote caching
    resource: https://bazel.build/remote/caching
generated: { by: "OpenAI/Codex", at: "2026-12-19T03:40:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Loading detailed materials and textures to show a distant roofline costs boot traffic. A building may also extend into an adjacent page.

# Idea

Project the placed building mesh once. Retain the indexed silhouette under one owner and advertise its full bounds. Merge opaque geometry per requested page in the reader.[^batch]

# Method

Use the district source decoder[^cook] and visit frame to obtain projected metres and NGF-IGN69 elevations. Deduplicate identical position tuples in first-use order. Start at centimetres and multiply resolution by ten up to micrometres. Keep the first scale preserving distinct vertices and positive normal dot products for initially nondegenerate triangles. Deflate the JSON rows independently per page.

## Editing a skyline

Keep one `SkylineCook(out, cells=True)` across edits and call
`publish(buildings, source)` with a complete projected scene each
time. Like an action cache[^cache], it separates input identity
from output bytes. It compares binary64 triples exactly, including
signed zero, and uses canonical JSON for mixed integer fixtures.
Each successful generation replaces the previous snapshots, packed
rows, group membership, bounds and compressed bytes. A failed
generation leaves the preceding cache in place. The complete scan
detects in-place edits, moves and removals. Existing output bytes
are checked before reuse. This costs a linear scan of all input
and output bytes and retains one generation in process memory.

The standalone `publish` and CLI start cold. The default 729 m
owner remains unchanged. With `--cells` each occupied 81 m centre
cell emits a separate object under the same owner. A building
overlapping several cells still appears once. Read by page digest
and actual bounds. Several objects can share an owner.

# Invariants

Union original and decoded bounds before assigning ownership by horizontal centre. Query by closed bounds even outside the owner's nominal 729 m square. Preserve source IDs, index order and a 5 mm per-axis limit before conversion to page-relative floats.

# Cost

Up to five linear passes per building, plus sorting building identifiers and page keys. The reader scans all page descriptors. On the pilot, 33 buildings used centimetres, two millimetres and four tenths of a millimetre. The 528-byte directory and 36,562-byte page total 37,090 bytes. The same source accessors for positions and indices packed once and compressed together at zlib level nine cost 40,196 bytes. Including normals brings that baseline to 56,067 compressed or 203,970 raw bytes.

# Failure modes

No scale guarantees success. Reject unresolved collisions and face reversals. These checks do not certify watertightness or prevent intersections between separate buildings. Full triangle counts remain a GPU cost.

# Alternatives

Detailed district pages retain visual attributes. Existing visitor batching operates on resident meshes and uses material compatibility. D-496 through D-498 target an unlit silhouette pass only.

# Oracle

The [loader test](../modules/paris-skyline.md) checks each reconstructed triangle corner. The pilot maximum error was 4.826 mm or less per axis before Three.js conversion. Converting to float positions added at most 0.00379 mm per axis. Tests also cover rounding collisions, a collapsing triangle, an overhang and a corrupt remote page.

Set `OSAGE_SKYLINE_VISIT` and `OSAGE_SKYLINE_EDIT` to the connected
dressed pilot manifest for `python3 -m unittest test_city_skyline`.
D-734 and D-735 raise the highest vertices of BATIMENT0000000241922939
by one metre in memory. The edited source ID is a synthetic digest.
Seven independent trials compare the new directory, error and
decoded meshes against fresh builds. The split loader checks both
plain and fitted walls through eviction and reload. The edit test
also checks multi-page moves, deletions, corruption repair and
zero writes on an unchanged repeat using synthetic fixtures.

# Reuse

Select detailed geometry separately for collisions, shadows and close views. No pixel or frame-time claim follows from the byte comparison.

[^batch]: Existing building batches merge eligible siblings in parent space.
[^cook]: The source decoder supplies indexed primitive positions and normals.

[^cache]: The local session has no remote service or cross-process key.
