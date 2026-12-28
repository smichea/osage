---
type: Algorithm
title: Bounded skin draw palettes
description: Keep the full skeleton while bounding the number of joint matrices per indexed draw.
resource: https://github.com/smichea/osage/blob/main/crates/osage-humans/src/palette.rs
licence: MIT OR Apache-2.0
status: draft
tags: [animation, geometry, skinning]
sources:
  - id: assimp
    title: Assimp SplitByBoneCountProcess
    resource: https://github.com/assimp/assimp/blob/master/code/PostProcessing/SplitByBoneCountProcess.cpp
generated: { by: "OpenAI/Codex", at: "2026-12-20T06:16:45Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A character can reference more joints than fit into one portable uniform
binding. A four-weight vertex limit leaves the full draw size unbounded.

# Idea

Keep all bones in the scene. Bind only the matrices referenced by the
draw's nonzero weights.

# Method

Scan indexed triangles in source order. Collect up to twelve distinct
positive-weight joint indices for each triangle. Start a new draw if
their union with the current palette would overflow the budget. Assign
slots in order of first use. Reuse local vertex IDs within a draw.
Copy all vertex channels by the resulting source map, including morph
deltas and weights. Replace just the joint index attribute. Bind the
matching inverse poses, current transforms and previous transforms in
the order of the joint map. Redirect zero-weight indices to slot zero.

# Invariants

Triangle order, winding, influence order and source identity survive
the split. No weight is rounded, removed or renormalized.

# Cost

Expected linear time in triangle count. A vertex shared across batches
needs one copy per batch. A synthetic 512-joint strip of 128 vertices
needs three draws and 132 vertices at 256 slots, one draw and 128
vertices at 512 slots. Two disjoint halves need two draws at 256.

# Failure modes

Reject out-of-range references, invalid weight sums and a face that
cannot fit. The CPU planner does not choose a device limit or issue
draws. Splitting can increase submission time. It does not reduce
animation sampling cost.

# Alternatives

Assimp[^assimp] can skip faces and revisit them. Contiguous splitting
keeps order at the possible cost of more draws. A larger uniform is
unavailable on some devices. See the [Humanoit review](https://github.com/smichea/osage/blob/main/research/15-humanoit.md).

# Oracle

Run `cargo test -p osage-humans palette`. Check two frames of synthetic
weighted translations, all four index slots, sparse high IDs and errors.

# Reuse

Call `osage_humans::skin_draws` during asset preparation. Cache the
mapping across poses. The [human plugin](../modules/osage-humans.md)
uses [SkinMeshCache](https://github.com/smichea/osage/blob/main/crates/osage-humans/src/skin_mesh.rs)
for bodies and hair exceeding the Bevy portable joint count. It gathers
vertex channels using the unique vertex map, remaps each morph target
separately, regenerates skin bounds, then shares derived assets across
actors. Already portable skins retain their original handles.
Run `cargo test -p osage-humans skin_mesh` for component checks.

[^assimp]: Assimp's postprocess groups faces by bone budget.
