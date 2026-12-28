---
type: Algorithm
title: Surface deviation between visual meshes
description: Bounds symmetric distance in metres between two indexed triangle lists before a renderer selects a level.
resource: https://github.com/smichea/osage/blob/main/crates/osage-objects/src/deviation.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [rendering, geometry, lod]
sources:
  - id: cgal
    title: CGAL, bounded Hausdorff distance
    resource: https://doc.cgal.org/latest/Polygon_mesh_processing/group__PMP__distance__grp.html
  - id: economic
    title: Zheng et al., Economic Upper Bound Estimation
    resource: https://doi.org/10.1111/cgf.14395
  - id: cascade
    title: Sacht and Jacobson, Cascading upper bounds
    resource: https://arxiv.org/abs/2406.10357
  - id: compare
    title: Osage, Measuring the surface error of a visual level
    resource: https://github.com/smichea/osage/blob/main/research/32-surface-distance.md
generated: { by: "OpenAI/Codex", at: "2026-12-28T19:00:12Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A generated or simplified visual mesh needs a bound on how
far its surface moves. Vertices alone can miss the middle of
a hole. A single direction can miss a newly added part.

# Idea

Bound the symmetric Hausdorff distance by treating both sets
of source triangles in a single priority queue.[^cgal] A
point on any target face gives an upper estimate. Projection
onto a line gives a lower estimate. Combine several upper
estimates over the same source triangle before splitting it.

# Method

1. Check both lists. Match faces by unordered positions and
   exclude these as sources. Keep them available as targets.
   Build a box hierarchy for each required target.
2. Visit nearby boxes first. For each tested face, choose a
   witness with convex weights and project onto the direction
   from the witness to the query. Use the smallest lower and
   upper estimates across faces. Cache indexed point queries
   when storage is proportional to the submitted geometry.
3. Reject whole source faces with cheap upper bounds when
   they cannot raise the current maximum.[^cascade] Otherwise
   try candidate target faces from the three corners and the
   centre.[^economic]
4. Each candidate gives three distances to witnesses on one
   face. A barycentric interpolation of these distances bounds
   the distance to the target. Mix rows in pairs and triples
   before taking the largest corner value. On adjacent faces,
   also try the shorter distance at each corner plus a penalty
   for crossing the common edge.[^compare]
5. Put unresolved triangles in order of decreasing upper
   bound. Bisect the longest edge of the first triangle and
   reuse its midpoint query. Retain the largest upper bound
   among resolved faces. Stop at the requested gap or a work
   or numerical limit.

# Invariants

Use the same local coordinates in metres for both surfaces.
Closed faces include segments and points. Repeated vertices,
opposite winding and duplicate faces are allowed. The upper
endpoint is the value for [projected error](/algorithms/projected-mesh-error.md).
Keep it even if the remaining gap exceeds the tolerance.

# Cost

For n submitted faces, construction takes O(n log n) time
on average. A point query can visit all target faces. With
s splits there are O(n + s) queries, O(n + s) additional
storage and O((n + s) log(n + s)) queue work. Compute during
preparation, once per pair of static levels.

# Failure modes

A large coordinate offset increases the floating-point
margin. This is a guarded f64 estimate without certified
interval arithmetic. Unrelated tessellations can require
many bisections. Tiny gaps may be unattainable. The result
does not measure texture, occlusion, silhouettes or movement.

# Alternatives

Use a supplied deviation with known provenance or run the
[offline converter](https://github.com/smichea/osage/blob/main/tools/object-convert/lod_error.py).
Quadric cost and average edge length are useful for choosing
a reduction but do not by themselves establish this bound.

# Oracle

Test analytic distances, folds, recesses, degenerate faces,
thin inputs, holes, sparse and invalid buffers and arbitrary
work limits. Compare both endpoints with an independent
converter, then recheck the selected meshes and pixels on a
camera path.[^compare]

# Reuse

With the `profile` feature of [osage-objects](/modules/osage-objects.md),
construct two borrowed `VisualSurface` values and call
`original.deviation(level, tolerance_m, max_splits)`. Reject
invalid input. Read the remaining gap from `upper_m - lower_m`.
Round the upper endpoint outwards when reducing precision.

[^cgal]: CGAL, bounded Hausdorff distance
[^economic]: Zheng et al., Economic upper bound estimation
[^cascade]: Sacht and Jacobson, Cascading upper bounds
[^compare]: Osage D-1285 surface distance comparison
