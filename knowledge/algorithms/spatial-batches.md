---
type: Algorithm
title: Spatial batches
description: Split static placements into a bounded number of independently culled meshes while preserving original instance indices.
resource: https://github.com/smichea/osage/blob/main/crates/osage-props/src/spatial.rs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, visibility, geometry, batching]
sources:
  - id: multimesh
    title: Godot MultiMesh and spatial partitioning
    resource: https://docs.godotengine.org/en/stable/tutorials/performance/using_multimesh.html
  - id: sah
    title: "Physically Based Rendering, 4th edition, Bounding Volume Hierarchies"
    resource: https://pbr-book.org/4ed/Primitives_and_Intersection_Acceleration/Bounding_Volume_Hierarchies
  - id: comparison
    title: Static placement comparison and replay recipe
    resource: https://github.com/smichea/osage/blob/main/research/28-spatial-batches.md
generated: { by: "OpenAI/Codex", at: "2026-12-28T16:20:25Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A single static mesh with a large bounding box can send every
instance through vertex processing even when the camera sees only
a small part of the batch. One entity per placement would give
finer culling at a potentially high CPU cost.[^multimesh]

# Idea

Split once at load. Give the densest sets room for more groups
and spend the next split where it reduces the product of surface
area and instance count most.[^sah] The regular render path tests
the resulting meshes every frame.

# Method

1. Call `SpatialBatches::groups` with placement anchors in original
   order. Limit the group count by `max_groups` and by the count
   needed for batches of `target_size`, rounded up.
2. Bin each pending group's anchors into twelve equal intervals
   on the longest axis. Use the prefix and suffix bounds to
   evaluate every cut between occupied intervals. Compare lengths
   if the points lie on one coordinate axis.
3. Keep the best cut of each splittable group in a priority queue.
   Apply the largest saving first. Break ties by the first
   original index. Partition stably until the budget is spent
   or all remaining anchors coincide within their groups.
4. Emit the **whole** object at each returned index. Compute
   culling bounds from the emitted geometry. Sort groups by
   their first original index.

# Invariants

Every input index occurs once. A group is nonempty and contains
indices in increasing order. Coincident anchors stay together.
A zero budget or a nonfinite point keeps one group for nonempty
input. The target size cannot constrain an individual group's
vertex count. Check that count separately before packing indices.

# Cost

For n placements and g groups, balanced splits visit O(n log g)
anchors with O(g log g) queue operations. Skewed distributions
can require O(ng) visits. The planner uses O(n + g) temporary
space. Culling now considers up to g meshes per material.

# Failure modes

- The order across groups changes. Transparent sorting and exact
  depth ties may change the result.
- Long objects with distant anchors can overlap many groups' boxes.
- Fewer vertices can cost more CPU work and draw submissions.
  The caller chooses the budget.

# Alternatives

The [comparison](https://github.com/smichea/osage/blob/main/research/28-spatial-batches.md)
includes a grid, Morton order, median splits, all-axis and
longest-axis binned splits and individual bounds. Keep a single
mesh for small sets or when draw order must remain fixed.

# Oracle

Unit tests in `spatial.rs` check membership, ties and limits.
The [tree cards](/algorithms/tree-cards.md) tests check vertex
records, original variant indices, winding, index width and
parent lifetime.

On 28 December 2026 on a Core i5-1335U, the T2 16:9 camera
trace admitted 8,263 of 20,462 placements on average with
target 256 and cap 32. The mean visible mesh count rose from
3 to 26.37. Preparation took 3.79 ms at median. All fourteen views matched
at both 640×360 and 1920×1080 on the software adapter. The test does not
establish a device frame-time gain.[^comparison]

# Reuse

Static placements with a common material and order-independent
drawing can use the same index groups for any generated geometry.
Keep the simulation, original IDs and material selection separate.

[^multimesh]: Godot MultiMesh
[^sah]: PBRT, Bounding Volume Hierarchies
[^comparison]: Static placement comparison
