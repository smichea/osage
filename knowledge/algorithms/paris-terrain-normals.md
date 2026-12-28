---
type: Algorithm
title: Shared terrain normals
description: Match continuous terrain shading across independently loaded page edges.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_terrain.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, geometry]
sources:
  - id: three
    title: Three.js indexed vertex normals
    resource: https://github.com/mrdoob/three.js/blob/dev/src/core/BufferGeometry.js
  - id: client
    title: Paris skyline and terrain client
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T10:14:38Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Computing vertex normals independently on neighbouring terrain pages can produce a visible lighting discontinuity. A shared vertex sees different faces on either side.

# Idea

Use the area-weighted result from a single indexed mesh[^three] as the reference. Publish corrections only for vertices used by multiple pages so either page can load alone.

# Method

Find catalogue vertices belonging to two or more pages. For each of the four possible surrounding quads, discard incomplete quads. Sum cross products of incident triangles using the [native grid diagonal](paris-terrain-seams.md). For a half-metre step s the two vectors after dividing by s are (NW−NE, s, NW−SW) and (SW−SE, s, NE−SE), where corner names denote elevations. Normalize the sum once. The reader[^client] computes indexed normals and replaces the shared subset using the page's correction list.

# Invariants

Every copy receives the same upward unit vector. Use one sample origin across pages so identical catalogue coordinates produce identical local float positions. Both layers must match the pinned visit before loading any terrain page.

# Cost

One extra pass over quad corners and up to four neighbourhood checks per shared vertex. The synthetic Grenelle run grew from 413,091 to 420,015 encoded bytes including the directory. Six terrain pages and one test building occupied 2,437,590 typed buffer bytes after loading. This excludes GPU allocations and decoding scratch.

# Failure modes

Duplicated positions with different elevations would invalidate the seam correction. The cooker rejects contradictory input samples. Independent calculations can differ at float precision. Matching normals alone does not ensure a continuous material or shadow.

# Alternatives

Recomputing a welded mesh on each update couples the result to which neighbours are resident. Separate per-page calculations need no extra bytes and agree on a planar ramp but fail on the curved fixture.

# Oracle

Run `python3 -m unittest test_city_terrain` from `worlds/ville-paris` with Node and Three.js installed. The curved fixture includes a hole and 14 repeated vertices. Compared with Three.js on the welded geometry, maximum component error fell from 0.214529 to zero in the measured run. Require error below 1e-6 and identical shared normals. The optional Grenelle ramp had 785 repeated vertices and zero error with either method. The client test also checks an isolated page, failed combined replacement, eviction and reload.

# Reuse

The [terrain directory](../modules/paris-terrain.md) uses version two for lighting. The [moving window reader](paris-skyline-stream.md) handles terrain and buildings in a single selection.

[^three]: BufferGeometry.computeVertexNormals accumulates unnormalised face cross products for indexed geometry.
[^client]: The loader uses catalogue-relative positions and caller-owned materials.
