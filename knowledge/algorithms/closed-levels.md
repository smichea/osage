---
type: Algorithm
title: Indexed levels of a closed mesh
description: Reduce a closed oriented triangle surface while reusing its original vertex attributes and preserving its welded topology.
resource: https://github.com/smichea/osage/blob/main/crates/osage-objects/src/reduction.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [rendering, geometry, lod]
sources:
  - id: planes
    title: Garland and Heckbert, Surface Simplification Using Quadric Error Metrics
    resource: https://www.cs.cmu.edu/~garland/quadrics/quadrics.html
  - id: links
    title: Dey et al., Topology Preserving Edge Contraction
    resource: https://graphics.stanford.edu/courses/cs448b-00-winter/papers/dey_edge_contract.pdf
  - id: splits
    title: Sander et al., Texture Mapping Progressive Meshes
    resource: https://hhoppe.com/tmpm.pdf
  - id: compare
    title: Osage, Reducing a solid mesh while retaining its vertex buffer
    resource: https://github.com/smichea/osage/blob/main/research/33-indexed-reduction.md
generated: { by: "OpenAI/Codex", at: "2026-12-28T21:21:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A grid cell can cover unrelated surfaces or join the two
sides of a texture seam. An asset prepared for multiple
views needs smaller triangle lists that retain its original
samples and connected pieces.

# Idea

Contract an edge to an existing endpoint. Use position
identity for topology and the original index for attributes.
Rank by the accumulated distance to face planes[^planes]
and the contrast between their normal distributions.
Record the faces still present at successive triangle limits.

# Method

1. Weld equal positions exactly, treating both signs of zero
   alike. Require a single oriented cycle in the link of
   every welded vertex. Keep the corner indices separately.
2. Sum plane quadrics relative to each endpoint with weights
   equal to the square root of the doubled area. Score each
   direction at its destination. Divide the summed error by
   total weight. Add squared edge length multiplied by 0.0001
   plus 0.3 times the contrast. Contrast is half the squared
   Frobenius distance between the quadratic matrices divided
   individually by their weights.
3. Queue one proposed destination per source. Recheck on
   removal. The common neighbours must be exactly the two
   opposite corners. Reject a shared opposite edge in the
   links, which would erase a tetrahedral component.[^links]
4. Match the raw indices across each of the two removed
   faces.[^splits] Require every surviving source corner to
   have one compatible destination. Forbid merging a split.
   Keep the new normal within a right angle of both the old
   and original normals. If supplied, check UV orientation.
5. On rejection try the next candidate. After a contraction,
   translate the source quadric, add it at the destination
   and update neighbouring choices. Discard outdated entries.
   Rebuild to limit queue size or before declaring a budget
   unattainable. Emit surviving triangles in original order.

# Invariants

The input has positive-area faces and finite referenced
attributes used by the method. Disconnected components
may not meet at a common vertex. No collapse creates a
new vertex or attribute. Two faces disappear per step.
The output can be shorter than the list of limits.

# Cost

For n faces the method stores O(n) working data plus
output. Each queue entry costs O(log n) to insert or pop.
A rebuild scans all remaining edges and heapifies in linear
time. High degree, repeated rejections and new full scans
after exhausting the queue can be costly. Prepare offline.

# Failure modes

Open edges, zero-area faces and pinched vertices invalidate
the input. Seams and orientation checks can stop reduction.
A local check cannot rule out a new intersection elsewhere.
Shading, texture stretch and animation need their own checks.
The ranking score gives no maximum deviation guarantee.

# Alternatives

Use the general grid or [aggregate thinning](/algorithms/aggregate-thinning.md)
for independent foliage. The meshoptimizer comparisons
include separate-vertex and shared-vertex approaches.[^compare]

# Oracle

Check disconnected pieces, seams, folds, a tetrahedron, a
hollow box and large fans. Recount oriented links, components
and faces independently. Compare surface intervals, rendered
appearance and the cost of preparation.[^compare]

# Reuse

With the `profile` feature of [osage-objects](/modules/osage-objects.md)
call `surface.closed_levels(&limits, uv)` with strictly
decreasing triangle ceilings. Distinguish invalid inputs
from an empty successful result. Measure [surface deviation](/algorithms/surface-deviation.md)
against the original before assigning display distances.

[^planes]: Garland and Heckbert, quadric error metrics
[^links]: Dey et al., topology-preserving edge contraction
[^splits]: Sander et al., texture mapping progressive meshes
[^compare]: Osage D-1287 indexed reduction comparison
