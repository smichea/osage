---
type: Algorithm
title: Area-stratified foliage on the Grenelle banks
description: Approximate disconnected foliage with equal-area patches at a fixed triangle budget.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/riverbank-tree.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, vegetation]
sources:
  - id: pruning
    resource: https://graphics.pixar.com/library/StochasticPruning/paper.pdf
    title: Stochastic Pruning by Robert L. Cook and John Halstead
generated: { by: "OpenAI/Codex", at: "2026-12-17T15:45:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The existing [tree reduction](grenelle-tree-reduction.md) leaves holes
where a cluster no longer contains enough vertices to form a triangle.

# Idea

Stochastic pruning[^pruning] compensates for removed foliage by enlarging
the retained pieces. The kart [aggregate reduction](aggregate-thinning.md)
samples connected components. Here the budget is fixed and pieces have
varying areas, so sample the cumulative area of source triangles.

# Method

For 13,476 triangles divide the cumulative area into 6,738 equal
intervals. Draw one deterministic offset per interval using seed 127.
Advance through the faces until the running area passes that offset.
At the face centroid place a square with the interval area. Align one
edge with the first face edge and the other with the cross product of
the face normal and this edge. Retain the source corner normal for
lighting. Reuse the same colour recipe as the base mesh.

# Invariants

Check the area of each float32 triangle and total relative area error
below 0.00001. Only foliage participates. Compare the three axial
projections with clustering and collapse, retaining the best worst
score. The optional cook rejects any loss against clustering in the
four additional views. Their six-metre box accommodates the diagonal
extent of the crown. The axis tests keep their original five-metre box.

# Cost

One cumulative double per source triangle and a linear traversal.
There are 26,952 leaf vertices. The complete shared tree still draws
20,143 triangles. The graded S6 GLB grows by 519,224 bytes.

# Failure modes

A close eye can resolve square leaves. Binary coverage ignores lighting,
depth and texture transparency. Scores refer to the registered tree.
The area order and patch normals depend on the input index stream.

# Alternatives

The baseline clusters vertices or collapses edges. [Cygnes cards](cygnes-cards.md)
can replace whole distant crowns but require precomputed views.

# Oracle

The [bank comparison](../oracles/grenelle-route-geometry.md#area-stratified-bank-foliage)
records the independent camera checks and mask scores.

# Reuse

Select `--leaf-patches` in the [bank cook](../modules/grenelle-riverbank.md).
This implies the detailed tree. The same mesh serves the bank and the
first eight island trees when the canopy option is active.

[^pruning]: [Stochastic Pruning](https://graphics.pixar.com/library/StochasticPruning/paper.pdf).
