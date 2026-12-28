---
type: Algorithm
title: Replacing part of an indexed mesh
description: Keep a triangle prefix and pack a lower-detail suffix into a new draw with compatible vertex streams.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/indexed-replacement.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, geometry, lod]
sources:
  - id: fetch
    resource: https://meshoptimizer.org/#vertex-fetch-optimization
    title: meshoptimizer vertex fetch optimization
  - id: indexed
    resource: https://threejs.org/docs/pages/BufferGeometry.html
    title: Three.js BufferGeometry
  - id: oracle
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-distant-grove.mjs
    title: Distant grove comparison
generated: { by: "OpenAI/Codex", at: "2026-12-21T23:30:02Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A static mesh may combine a surface and many objects. A shorter
draw range can hide detail while still storing the complete set
of attributes. A separate mesh can add an extra draw.

# Idea

Make the replacement before upload. Preserve the order of the
retained triangles and pack vertex streams by first use[^fetch].
The original stays available to other passes and detail levels.

# Method

Take two indexed triangle lists in the same frame and an index
count into the first. Validate plain attributes, CPU storage,
full draw ranges and equal layouts for shared attributes.
Traverse the prefix and then the second list with independent
maps from input vertex index to output slot. Use the accumulated
count as the offset for the second list. Keep coincident vertices
distinct across inputs and at seams.

Copy components in raw storage order including normalized bytes
and the GPU interpretation. Extra replacement streams start at
zero over the prefix. For instance, a texture layer of zero can
mean that the original material applies. Recompute bounds and
use 16-bit indices through 65,535 output vertices. Keep 65,535
itself available for primitive restart.

When a generated suffix already follows first use, call
`indexedPrefix(source, keepIndices)`. Reserve its `vertexCount`
vertices and the requested indices at the front of the output.
Write the suffix using these offsets. Use `writeTo(target)` to
fill the reserved prefix and compute bounds after it succeeds.
Keep the source immutable until then. Use separate storage for
every output stream. The writer rejects shared buffers before
copying. The generator is responsible for suffix connectivity.

# Invariants

Neither input is modified or retained by the output. A caller
owns the resulting [geometry](../modules/osage-hologram.md) and
can release the two sources independently. Reject partial ranges,
groups, morphs, interleaved or instanced streams, missing data
and out-of-range references in the selected triangles. The
caller keeps the original draw on rejection.

# Cost

Linear in selected indices and retained components. Temporary
space includes a 32-bit index per entry and maps and orders for
referenced vertices. On the island the new geometry uses 66,520
bytes against 953,930 for a shortened clone. The source remains
resident for shadows. Texture storage and CPU staging are extra.
The [direct foliage path](foliage-views.md) keeps a 32-bit
temporary index per retained entry and a prefix order. It avoids
the separate quad geometry and the suffix remap.

# Failure modes

A missing selector on the prefix must be meaningful at zero.
Source and replacement must use the same material contract and
opaque ordering. The function assumes finite, immutable static
data. It cannot infer a split from the appearance of the source.

# Alternatives

Draw two ranges separately, reuse a private clone with a
[shorter draw](https://threejs.org/docs/pages/BufferGeometry.html)[^indexed]
or remap offline with meshoptimizer.

# Oracle

Run `node --test crates/osage-hologram/web/indexed-replacement.test.mjs`.
Compare first-use order with meshoptimizer, including colour
seams, missing streams and the index width boundary. The
[city comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#distant-foliage-d-1077)[^oracle]
compares full frames with a clone and isolated silhouettes with
detailed geometry.

# Reuse

Select the split and material in the calling world. A distant
[tree card](cygnes-cards.md) is one possible replacement.

[^fetch]: [First-use remapping](https://meshoptimizer.org/#vertex-fetch-optimization).
[^indexed]: [Indexed geometry](https://threejs.org/docs/pages/BufferGeometry.html).
[^oracle]: [Browser check](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-distant-grove.mjs).
