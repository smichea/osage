---
type: Algorithm
title: Stitching the Passy bridge deck
description: Share positions across three-dimensional seams and split unmatched boundaries before extracting contacts.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy_access.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, geometry]
sources:
  - id: three
    title: Three.js geometry utilities
    url: https://github.com/mrdoob/three.js/blob/dev/examples/jsm/utils/BufferGeometryUtils.js
  - id: grid
    title: Visit grid publication
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit_bundle.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T22:18:26Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The 400.122 m [stepped street](paris-stepped-streets.md) has three
gaps of 0.187, 5.274 and 9.790 micrometres after float32 export.
A grid replay can succeed while the continuous station test fails.

# Idea

Repair the authored deck before extracting contacts. Preserve the
existing survey line and strict 10 nm station threshold.

# Method

Enumerate unique road positions in source order. Pair only isolated
neighbours within 15 micrometres in three dimensions. Substitute the
first position for both copies while keeping independent normals.
Align the one displaced road endpoint with its unique nearby avenue
vertex (7.63 micrometres away). For shared edge endpoints, order nearby
interior vertices by projection. Split a triangle into a fan from
its opposite vertex only when the entire reversed edge chain exists
in the avenue. Recompute face normals and reject degenerate faces,
multiple splits and excessive rotations.

Rasterize both decks[^grid] with the same surrounding shapes. Require
identical headers, holes and finite sample differences at most
2^-23 m. Publish the reference samples under the original crop checks.

# Invariants

The pinned cook expects 32 internal pairs, one cross-mesh match and seven additional
triangles. The avenue and unrelated contact shapes are unchanged.
The grid and visual digests are checked separately.

# Cost

The 188 unique road positions require 17,578 internal pair tests,
plus a scan of the avenue vertices for each unshared road position.
The GLB grows by 548 bytes. Retaining both dense grids costs one extra
rasterization and at least 7,377,920 additional bytes during the cook.

# Failure modes

Nearby distinct surfaces can be intentional. The cook is confined
to the linked S6 revision whose shortest road edge exceeds 11 mm.
An incomplete reverse chain is left untouched. A strict witness
does not establish access rights or certify other streets.

# Alternatives

Exact welding misses the separated pairs. Three.js mergeVertices[^three]
bins attributes including normals and cannot insert a missing boundary
vertex. A sensitivity-only witness leaves the geometry unchanged.

# Oracle

From worlds/ville-paris run `python3 -m unittest discover -s visit/route -p test_deck_stitch.py`.
Cook `visit/route/passy_access.py` with `--stitched` from the D-633
source. Set `OSAGE_STITCHED_VISIT` and `OSAGE_GRID_TRACE` for
`python3 -m unittest test_city_kerbs.Kerbs.test_stitched_chain`.
The original and stitched deck rasters differ at 5,205 cells by up
to 0.1193 micrometres. The published grid objects are identical.
The strict continuous count rises from 14 to 20 out of 73 and the
stepped chain passes all eight schedules at the strict threshold.

Also set `OSAGE_APRON_VISIT` and run
`python3 -m unittest test_city_kerbs.Kerbs.test_stitched_inventory`.
Of 22 continuous axes including sensitivity, 19 passed both directions
before and 21 after, allowing existing pursuit retries. The two gains
are TRONROUT0000000230101770 and TRONROUT0000002005284711. All 20
strict axes pass after stitching, 17 directly. Append the stitched
manifest as the fourth argument to `check-passy-apron.mjs` to verify
all 299 triangle indices, positions and face normals in Three.js. Fifty axes still lack
a continuous or stepped grade.

D-641 retains the ten perimeter samples and eight flat asphalt
triangles on the last Rue des Eaux section. The D-640 precision return
lost support within 0.218 micrometres of a 35 m longitudinal edge.
Two transverse fans remove that edge. Three.js Earcut retained it
in the ten-vertex control. Require positive winding, identical directed
perimeter, unchanged vertex attributes and matching contact triangles
in `check-passy-apron.mjs`. With this further change, all 22 axes
including sensitivity pass locally. Use the D-641 cook for the
inventory regression test.

# Reuse

Check physical edge scale and source topology before choosing any
pair distance. Compare both grid and capsule results independently.

[^three]: [Three.js geometry utilities](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/utils/BufferGeometryUtils.js).
[^grid]: [Visit grid publication](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit_bundle.py).
