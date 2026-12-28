---
type: Algorithm
title: Vertex prefixes for shared levels
description: Order raw sample indices once and produce only the vertex payload requested across a set of views.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/src/prefixes.rs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, geometry, lod]
sources:
  - id: fetch
    title: meshoptimizer, Simplification and vertex fetch optimisation
    resource: https://github.com/zeux/meshoptimizer#simplification
  - id: measured
    title: Osage, How many vertices must a view prepare?
    resource: https://github.com/smichea/osage/blob/main/research/36-vertex-prefixes.md
generated: { by: "OpenAI/Codex", at: "2026-12-28T21:42:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A coarse triangle list can refer to samples anywhere in
the original vertex buffer. A view with a small memory
budget should be able to request just the first few levels.

# Idea

Assign indices by first use from coarse to fine[^fetch].
Keep a table of raw sample addresses independent of the
function that evaluates their attributes.

# Method

Consume the separate index lists in detail order. At the
first occurrence of each raw number append it to the table.
Replace each number by its local slot in its own list.
Record the table length at the end of each level. Use a
dense remap when its entries fit in the number of input
indices and a sparse one otherwise.

Bind the table to a function of one raw number. The
[batch planner](indexed-levels.md) takes the largest
requested prefix for each selected source. Key a pattern
by the borrowed level entry and source vertex count.
Charge each placement separately for its triangles.

# Invariants

Any local list works with its prefix and every larger
prefix. All attribute splits, triangle order and winding
survive. The order never depends on map iteration.
Topology and vertex values stay fixed for a batch.
No pointer is a persistent identity. A failed budget
check produces no vertex evaluations.

# Cost

Expected linear preparation time in the number of index
entries plus the number of levels. The table retains one
raw number per distinct sample and reuses the supplied
index buffers. The lowest request on three solids reads
120,768 vertex bytes out of 1,206,768[^measured]. These
are application payloads before device alignment.

# Failure modes

Independent levels can discard earlier vertices. Their
prefixes still include those vertices. Independent plans
cannot share patterns. Stored topology can be larger than
the payload needed for one distant view. The batch limit
excludes this preparation storage. A changed triangle
list requires a new table.

# Alternatives

Prepare each level independently if only one ever needs
to be resident. Retain the full original buffer if memory
and sampling cost are unimportant. A generator can also
implement the nested contract analytically.

# Oracle

Run `cargo test -p osage-procedural prefixes`. Compare dense
and sparse tables with linear first use over 256 levels.
Verify byte and triangle limits, distinct attributes,
invalid addresses, repetition and incompatible plans.
Compare the expanded triangles with the inputs and the
remap with the independent compacting control[^measured].

# Reuse

Call `osage_procedural::prefixes::VertexPrefixes::new` with
the address count and lists from coarsest to finest. For
[closed levels](closed-levels.md), reverse the returned
lists and append the original. Use `samples` and `indices`
directly or pass surfaces returned by `bind` to
`indexed_levels`. Share the same plan between compatible
instances and one source slot between views of the same
instance. Store only stable sample addresses in asset data.

[^fetch]: Compare the order for levels sharing a vertex buffer.
[^measured]: See the three-solid preparation and repetition comparison.
