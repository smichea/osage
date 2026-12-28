---
type: Algorithm
title: Projected detail across generators
description: Choose one representation per shared resource under local byte, triangle and texture dimension ceilings.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/detail-budget.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, procedural, geometry, textures, lod, memory]
sources:
  - id: pool
    title: Open 3D Engine streaming image pool
    resource: https://docs.o3de.org/docs/api/gems/atom/class_a_z_1_1_r_p_i_1_1_streaming_image_pool
  - id: error
    title: Meshoptimizer screen space error
    resource: https://github.com/zeux/meshoptimizer/blob/master/README.md#simplification
  - id: levels
    title: Godot mesh level of detail
    resource: https://docs.godotengine.org/en/stable/tutorials/3d/mesh_lod.html
generated: { by: "OpenAI/Codex", at: "2026-12-28T08:18:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A fixed budget per material or mesh can leave memory unused while
the most visible detail is missing. Several instances can share
one allocation. Drawing the same mesh twice still costs triangles
for both placements.

# Idea

Combine a shared pool[^pool] with projected error[^error] and
discrete representations[^levels]. Generators describe the choices.
The renderer supplies local ceilings. The decision only returns
keys, making the same mechanism usable for meshes, materials and
groups of resources that must change together.

# Method

1. Submit one entry for each placement of each independent
   allocation. An entry has a stable string `id` and an array
   `levels`. Each level has a distinct string or integer `key`,
   total resident `bytes` and projected `error` in pixels.
   Optional `triangles` per draw and largest `textureSize` default
   to zero. Bytes increase strictly. Both other costs can stay
   constant or increase. Error can stay constant or decrease.
2. Merge repeated ids with identical keys and costs. Take the
   maximum error of their users separately at each level. Multiply
   triangle counts by placement count. Charge the allocation once.
3. Compute joint minimum requirements from the coarsest levels.
   If a ceiling fails, return all requirements with no selections.
   Otherwise start every resource at that level.
4. Skip intermediate levels of equal error. List each possible
   promotion from an error above one, up to the texture dimension
   ceiling. Sort by descending current error. Break ties by lower
   additional bytes, lower additional triangles, then id.
5. Apply a promotion only when its source is current and its
   increments fit both remaining budgets. Sort results by id.

# Invariants

At any threshold E of at least one pixel, every promotion starting
above E is compulsory to reach E. The least expensive way to reach
E for a resource is its first level with error at most E. The cost
ordering makes this true for all three constraints simultaneously.
If the threshold is feasible those steps fit before any optional
step. The maximum of one and all final errors is therefore minimal.
No input objects are mutated. The chosen keys never change the
authoritative identity, generation seed, time or event stream.

# Cost

For P submitted levels across placements and L levels across
distinct resources, time is O(P + L log L) with expected constant
time map lookups. Auxiliary storage is O(L). No meshes or maps are
built during planning.

# Failure modes

A shared id is an explicit promise that all users reuse the same
buffers. Conflicting layouts fail. Two unrelated assets with equal
layouts still need distinct ids. Model fixed allocations by a single
choice or subtract them first. Account separately for CPU arrays,
driver padding, transient uploads, old cells, shading and overdraw.
Changing the ceilings can redistribute detail across objects.
The policy operates when loading a set. It neither measures frame
time nor smooths transitions. A pixel of silhouette error and a
pixel per texel need not be equally perceptible.

# Alternatives

[Progressive materials](surface-stream.md) manage ongoing work,
visibility changes and replacement headroom. [Instance detail](instance-detail.md)
selects geometry per camera. Use the [frame pacing](../techniques/frame-pacing.md)
measurements to assess actual hardware separately.

# Oracle

Run `node --test crates/osage-procedural/web/detail-budget.test.mjs`.
Compare optimal small plans under each ceiling, repeated allocations
and two different load views under every fixed split. The mixed
[WebGL check](https://github.com/smichea/osage/blob/main/tools/asset-studio/trees/measure-detail.mjs)
prices the actual geometry and texture uploads in one scene.

# Reuse

Call `budgetDetail(entries, {maxBytes, maxTriangles, maxTextureSize})`.
The byte cap is required. The defaults for the other two are the
maximum safe integer and 4096. Use the actual device dimension
ceiling when known. Check `ok` before building any representation.
Join the returned levels by id. Allocate once per selected id
and reuse the result at each placement.

[Tree bark](bark-budget.md) uses a mip key, [finishes](surface-budget.md)
use the side length in texels and [surfaces of revolution](lathe-detail.md)
use the sector count. New generators can supply their own keys
without registering a type with the planner.

[^pool]: Shared resource accounting for streamed images.
[^error]: Screen-space projection of simplification error.
[^levels]: Geometry detail selected by projected size.
