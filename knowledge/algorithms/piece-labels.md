---
type: Algorithm
title: Connected pieces in source order
description: Label connected mesh pieces across seams and reuse their bounds at several densities.
resource: https://github.com/smichea/osage/blob/main/crates/osage-props/src/lod.rs
licence: MIT OR Apache-2.0
status: draft
tags: [geometry, level-of-detail, connectivity]
sources:
  - id: design
    title: D-1277 on labelling aggregate geometry
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1277--label-connected-pieces-once-for-all-aggregate-levels
  - id: indexing
    title: meshoptimizer on binary equivalence
    resource: https://meshoptimizer.org/#indexing
  - id: comparison
    title: Preparation of aggregate levels
    resource: https://github.com/smichea/osage/blob/main/research/25-aggregate-levels.md
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-30T04:57:10Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Different densities of a mesh use the same connected pieces.
[Aggregate thinning](/algorithms/aggregate-thinning.md) in two steps
samples by piece number. A change to the numbering changes the
result even when all triangles and all positions are identical.[^design]
Thinning piece by piece takes each piece's centre, area and rank
from the same labels. There the number only decides between pieces
that share a place on the curve which orders them.

# Idea

Make the earliest vertex of each piece its root. A single forward
pass can number those roots, propagate their labels in place and
compute per-piece statistics.

# Method

1. In source order, find the first index at each bitwise identical
   position.[^indexing] Initialise the parent of each vertex to that
   index. Keep all original attribute streams.
2. For each triangle, find the three roots by following parent links.
   Shorten paths by replacing a parent with its parent during traversal.
   Set all three root parents to the least of the three indices.
3. Visit vertices in ascending order. If a parent is the vertex
   itself, start a new piece with the next consecutive number.
   Otherwise read the piece number from the earlier parent.
   Store that number in the current parent slot.
4. Accumulate bounds and counts for that number. Keep the labels
   until all consumers have read the original geometry.

# Invariants

Every link to a different vertex points backwards. Joining roots
with their minimum preserves this invariant. When converting links
to labels, every referenced parent already holds its final number.
Face order and winding have no effect on the labels. Reordering
the vertices can change them. Unused vertices participate.

# Cost

One 32-bit parent per source vertex becomes its label. An exact
position lookup table is temporary. Drop it before accumulating a
pair of three-dimensional bounds and a count per component.
The loader borrows 32-bit indices and expands shorter or implicit
indices. Each output still needs its own remap and attribute copies.

Thinning piece by piece also keeps a copy of the first index at each
position, another 32 bits per vertex. With it
the loader counts the edges that border one triangle only, which tell
leaves from twigs. In a scatter that serves a warning alone, which
names what looks like leaves when a `Leaf` selects none.

# Failure modes

A single shared corner joins two pieces. Positive and negative zero
have different position bits. Small coordinate discrepancies can
split a seam. The method assumes finite positions. It does not repair
the input. Linking to the minimum can form long chains before path
shortening.

# Alternatives

Edge connectivity separates triangles that touch at only one point.
Union by rank can shorten paths but would need a separate way to
recover first-vertex order. A list of vertex indices per component
costs extra allocations.[^comparison]

# Oracle

Run `cargo test -p osage-props --lib`. Reverse the input face order,
join a chain across a duplicated seam, and distinguish unused
positions including signed zero. Compare UV and position bytes for
indexed and implicit triangles. The [comparison](https://github.com/smichea/osage/blob/main/research/25-aggregate-levels.md)
also checks the output of the published implementation.

# Reuse

Use the labels for repeated selections, reductions or statistics
when exact corner contact defines a piece. The source order belongs
to the mesh revision. A label alone is unsuitable as a persistent
object identity.

[^design]: Osage D-1277.
[^indexing]: meshoptimizer indexing documentation.
[^comparison]: Osage aggregate preparation comparison.
