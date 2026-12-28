---
type: Algorithm
title: Shared indices across nested surface levels
description: Keep the finest requested vertices per identity and address them with reusable local index patterns.
resource: https://github.com/smichea/osage/blob/main/tools/blood-pilot/batch/surface.blood
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, procedural, geometry, lod, simd]
sources:
  - id: grid
    title: OakLeaf v1 sampling and nested grid
    resource: https://github.com/smichea/osage/blob/main/assets/procedural/oak/src/oak_leaf.rs
  - id: draw
    title: WebGPU indexed draw
    resource: https://www.w3.org/TR/webgpu/#dom-gpurendercommandsmixin-drawindexed
  - id: trial
    title: Native batch comparison in Blood and Rust
    resource: https://github.com/smichea/osage/blob/main/research/21-blood.md#native-batch-trial-plan-before-implementation
generated: { by: "OpenAI/Codex", at: "2026-12-28T09:35:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

When views request different levels for the same object, how can the
renderer avoid materialising the same surface sample several times?

# Idea

Use the identity's highest requested level as its vertex range. Draw a
subset through local indices and a base vertex.[^draw] Different identities
with matching grid dimensions can reuse a single index pattern.

# Method

1. Group requests by identity and visible revision. A mask selects one
   or more levels. Prepare the continuous profile once. For each nonempty
   mask find the highest selected bit H.
2. Plan one vertex range for H. For each requested level L assign the
   first index and count keyed by profile interval count, H and L.
   Confirm that the entire plan fits before writing any geometry.
3. Evaluate the H grid. Put the twelve components of position, normal,
   UV and tangent into separate planes. Evaluate eight columns at a time
   within one half-row and handle short runs and tips individually.
4. Emit each distinct pattern once. For the oak grid the scale at detail
   d is 2 raised to max(d−1, 0). Let k be scale(H) divided by scale(L)
   and W the number of columns at H. For H above zero, interior material
   row i and column j at L map to 1 + (ik−1)W + jk. At L zero only odd
   material rows exist. When H itself is zero use consecutive stored
   rows. Both tips map directly. Preserve the reference winding.[^grid]

# Invariants

Draw order follows the requests and ascending selected bits. The index
key must include all factors changing connectivity. It excludes the
seed only because this recipe's topology is determined by the count and
the two levels. Each object owns its positions and material frame.

# Cost

On 28 December 2026 on an Intel i5-1335U, the 396-page CPU fixture used
20,566,224 encoded bytes including descriptors, down from 39,872,448.
The 66-page single-level case saved 23.8% from topology sharing alone.
This measures geometry before rasterisation.[^trial]

# Failure modes

A fine vertex range cannot be discarded while another level addresses it.
Replan before eviction. Remapping is unsound for changing seams, topology
that depends on history, or normals reconstructed independently per level.

# Alternatives

Independent pages allow separate eviction. Copying common samples still
writes the full vertex payload. General simplification needs another
correspondence when sample locations or attributes change.

# Oracle

The [native batch controls](https://github.com/smichea/osage/blob/main/tools/blood-pilot/batch/README.md)
match every vertex word and index against Rust across all 63 nonempty masks.
The tier comparison and GPU upload remain open.

# Reuse

Apply to other nested surfaces after proving the mapping and validating
the complete material frame. Account for shared storage separately from
per-view triangle work in the [detail budget](detail-budget.md).

[^grid]: The reference grid specifies the sparse first level and the topology at each tip.
[^draw]: Indexed rendering supports a first index, local indices and a base vertex offset.
[^trial]: The pilot compares complete expanded outputs and compact indexed representations.
