---
type: Algorithm
title: Crown reach by attachment height
description: Vary five widths and local secondary reach while keeping the parent knots and foliage slots of a seeded tree.
resource: https://github.com/smichea/osage/blob/main/assets/procedural/trees/web/habit.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, procedural, vegetation, geometry]
sources:
  - id: widths
    title: ProcThreeTree woodland crown widths
    resource: https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/plants/woodlands.js
  - id: tree
    title: Osage tree reconstruction
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/tree-assembly.md
  - id: study
    title: Five controls for the reach of a crown
    resource: https://github.com/smichea/osage/blob/main/research/trees-crown.md
generated: { by: "OpenAI/Codex", at: "2026-12-29T08:58:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Shortening the primary scaffold alone leaves side shoots projecting
too far beyond a compact crown. Clipping the resulting tips can break
the attachment of leaves and geometry retained in distant views.

# Idea

Describe reach at five insertion heights on the leader.[^widths]
Apply the resulting factor to the local offset of every member of
the primary branch family.[^tree] Give the smaller shoots a second
control and keep all attachment addresses.

# Method

1. Resolve and freeze a profile independently of the seed, events and
   viewing budget. Scale nominal stem radius before computing either
   bark demand or the actual stem.
2. Locate a primary insertion between the lowest and highest primary
   knots. Linearly interpolate the five multipliers at 0, ¼, ½, ¾ and 1.
3. Scale both horizontal direction vectors of a primary limb by that
   value. For each descendant apply the same value times the secondary
   factor. Add the offset to its actual parent knot. The parent's world
   position already includes the displacements of earlier orders.
4. Scale the chosen blade before fitting its distant representation.
   Use the blade's orientation convention and independent foliage tint.
   The bark donor supplies the tile, foot and twig colour. Stem history
   and closure rate remain with the structural habit.

# Invariants

In version 2 the envelope preserves vertical shape, path, seed, knot
object identity and leaf count. With [version 3](tree-growth.md), reach
also contributes to pitch and arch. Changing girth also changes root
reach and ring radii.
The same input profile and seed must reach the planner and assembler.
A caller can omit the profile to replay the original program.

# Cost

One interpolation per primary or whorl and two scaled vectors per limb.
The construction remains linear in knot count with constant additional
state per active family. Girth can change ring tessellation and retained
branches at a radius threshold. The blade donor can change triangle cost.

# Failure modes

Widths are relative multipliers at branch origins. Droop, lift and blade
size can extend a silhouette beyond those widths. Overlapping wood remains
possible. The five vertical habits are poor proxies for palms and tree
ferns. Two distinct skeletons can look nearly identical.

# Alternatives

A new growth process can redistribute stems inside a volume. It would
require another rule for identity across edits. A single nominal spread
preserves the original generator but leaves secondary lengths fixed.

# Oracle

Run `node --test assets/procedural/trees/web/tree-dna.test.mjs` to check
the interpolation, parent pointers, offsets, material separation and
level agreement. Run `node tools/asset-studio/trees/measure-crown.mjs`
for the three fitted habits. At seed 1253 absolute relative crown ratio
errors fell from 34–54% in the primary-only pilot to 2–5%.[^study]

# Reuse

Call `treeDNA(species, patch)` in the tree asset to resolve a partial
profile. Pass the result last to the [tree builders](tree-assembly.md)
and as `entry.dna` for [bark planning](bark-budget.md). A workshop
recipe stores the resolved controls separately from the example wound.

[^widths]: SamG-Coder and contributors, ProcThreeTree 2.31.0, MIT.
[^tree]: Stable branch addresses and nested foliage levels.
[^study]: Three illustrative reference ratios and their evaluation.
