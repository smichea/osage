---
type: Algorithm
title: Fewer branch rings at a bounded centre and taper error
description: Keep the original frames at surviving knots, pin forks and retain every selected organ transform.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/branch-rings.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, geometry, procedural, lod]
sources:
  - id: chord
    title: Douglas and Peucker on reducing line representations
    resource: https://doi.org/10.3138/FM57-6770-U75U-7727
  - id: roots
    title: ProcThreeTree root rows and shoot anchors
    resource: https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/lod.js
  - id: study
    title: Rendering the same forest with less work
    resource: https://github.com/smichea/osage/blob/main/research/trees-budget.md
generated: { by: "OpenAI/Codex", at: "2026-12-30T01:57:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Even a [reduced crown](tree-level.md) must keep each ancestor of
every chosen shoot. The remaining wood can dominate its triangle
budget. Removing more leaves trades away silhouette coverage.

# Idea

Pin the two ends of each axis and every retained child fork.[^roots]
Split at the worst deviation from a chord.[^chord] Include radius
in the error and keep the original frame and organ addresses.

# Method

1. Index the retained paths and reserve an array of flags per axis.
   Lock both ends. For each non-root path, mark its source knot in
   the parent. The main stem is already retained in full.
2. Push consecutive locked pairs on a work stack. For each interior
   knot k of a pair a,b, compute t = (k-a)/(b-a). Interpolate the
   endpoint centres and radii at t. Add Euclidean distance from the
   actual centre to the absolute radius error, in local metres.
3. If any value exceeds the tolerance, pin the largest, preferring
   the earlier knot on ties. Push both subintervals. Read out the
   marked indices in source order when the stack empties.
4. Allocate for just these rings. Transport the frame and accumulate
   length through every knot, then emit vertices, tints and indices
   only at marked rows. Join consecutive emitted rings. Evaluate the
   original blade and seasonal slots on the unchanged skeleton.

# Invariants

At a fixed source parameter the centre and radius differences vary
linearly between successive original knots. The sum of their norms
is convex there. Bounding both endpoints bounds the whole interval.
Each retained ring has the original attribute values. Children still
start at a retained centre. An organ between retained knots can be
offset from the simplified axis within the stated centre tolerance.

# Cost

For a span of m knots the splitter takes O(m²) time in the worst
case and O(m) space. A skipped interior ring saves twice the side
count in triangles and the side count plus one in seam vertices.

# Failure modes

The bound does not cover the tube surface, lighting, silhouette
or distance in screen pixels. Sharp bends can expose a connector.
Use smaller errors for sparse crowns and the complete mesh nearby.

# Alternatives

Resample a fixed number of rings per path or relocate organ bases
to a simplified support. Relocation also changes seasonal attachments.

# Oracle

Run `node --test --test-isolation=none crates/osage-procedural/web/forest-budget.test.mjs assets/procedural/trees/web/tree-forest.test.mjs`.
Check interpolated errors, fork indices, tints, organ matrices and
the subsequence of source ring attributes. Compare middle silhouettes
in a common bounding frame.[^study]

# Reuse

Call `branchRings(axes, error)` on a retained set or pass a positive
`woodError` to `arborLevel`. Zero selects the original sweep. The
plain tree builder accepts `band.woodError`. Ordinary textured levels
and exports continue to use full sweeps.

[^roots]: SamG-Coder and contributors, version 2.31.0, MIT.
[^chord]: Douglas and Peucker, 1973. The parameter and taper metric here are specific to procedural tubes.
[^study]: Use the same input library and seed with all budgets.
