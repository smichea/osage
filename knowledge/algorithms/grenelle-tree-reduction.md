---
type: Algorithm
title: Grenelle static tree reduction
description: Choose a simplifier per material from three projected silhouette comparisons.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/riverbank-tree.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, vegetation, level-of-detail]
sources:
  - id: meshopt
    resource: https://github.com/zeux/meshoptimizer/tree/v1.1/js
    title: meshoptimizer 1.1.1 JavaScript simplifier
  - id: island
    resource: https://polyhaven.com/a/island_tree_02
    title: Island Tree 02 by Rob Tuytel and Rico Cilliers
generated: { by: "OpenAI/Codex", at: "2026-12-16T22:07:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Retain visible branch and leaf geometry at oblique angles on six planted copies of a million-triangle model[^island].

# Idea

Compare clustering and edge collapse separately on trunk, leaves and branches. A technique that works on a connected trunk can discard too many loose leaves.

# Method

Use the same [meshoptimizer](https://github.com/zeux/meshoptimizer/tree/v1.1/js) 1.1.1[^meshopt] input for simplifySloppy and simplify with Prune and Permissive. Project the original indexed triangles and each reduction onto XY, ZY and XZ in a fixed 5 m box. Rasterise occupied pixel centres on a 128-square mask. Take the lowest intersection over union across these views and keep the higher score under the triangle limit. Compact surviving positions and normals. Share the resulting mesh among the six placements and optionally the first eight [island trees](../modules/grenelle-cygnes.md).

# Invariants

The cook verifies both source objects against the asset manifest. All projected vertices must fit the evaluation box. The component budgets are 1,800, 14,500 and 5,300 triangles respectively. Empty candidates cannot win.

# Cost

Two reductions per material at build time. The shared geometry has 20,143 triangles. Six visible copies submit 120,858 triangles per pass.

# Failure modes

A binary mask cannot measure depth, transparency, colour or thin features between pixel centres. The three views guide selection, so they cannot serve as held-out validation. The fixture uses authored vertex colours. Sparse branches remain a weakness.

# Alternatives

[Tree cards](tree-cards.md) reduce cost for distant woods. The [registered comparison](../oracles/grenelle-route-geometry.md#bank-tree-comparison-plan-2026-12-16) also includes the simple fixture tree.

# Oracle

Read the per-material scores from the first tree node and compare both browser views. Check the planted vertices against the port axis separately from tree reduction.

# Reuse

The [island middle level](paris-canopy-coverage.md) shares the mask rasteriser and compares index-only reductions of the baked tree.

The [Grenelle riverbank](../modules/grenelle-riverbank.md) fixes the model, materials and coordinate bounds. Other assets need explicit budgets and framing.

[^island]: Rob Tuytel and Rico Cilliers, [Island Tree 02](https://polyhaven.com/a/island_tree_02), Poly Haven, CC0.
[^meshopt]: Arseny Kapoulkine, [meshoptimizer JavaScript simplifier](https://github.com/zeux/meshoptimizer/tree/v1.1/js).

The optional [leaf patch comparison](grenelle-leaf-patches.md) keeps
the clustered triangle count while testing a third reduction against
the same three masks and four additional oblique views.
