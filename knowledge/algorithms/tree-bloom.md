---
type: Algorithm
title: Seasonal flowers on persistent shoot addresses
description: Share insertion slots between leaves and blossoms while keeping leaf fall, flower density and distance selection independent.
resource: https://github.com/smichea/osage/blob/main/assets/procedural/trees/web/flowers.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, procedural, vegetation, geometry]
sources:
  - id: heads
    title: ProcThreeTree flower descriptions
    resource: https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/tree-flowers.js
  - id: seasons
    title: ProcThreeTree phenology
    resource: https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/phenology.js
  - id: study
    title: Flowering crowns on the existing woody scaffold
    resource: https://github.com/smichea/osage/blob/main/research/trees-bloom.md
generated: { by: "OpenAI/Codex", at: "2026-12-29T11:34:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A crown can bloom before it has leaves. Pruning its leaf instances
must preserve support for nearby flowers. Changing season or flower
density should leave the same underlying [tree](tree-assembly.md).

# Idea

Model a head as one coloured mesh.[^heads] Choose its address from
the slots shared by both blade budgets. Let season independently
select leaves and flowers.[^seasons] Apply the same distance
selection to both before removing either from the draw list.

# Method

1. Hash the shoot seed under a separate flower domain and derive one
   key per original blade slot. Consider slots divisible by three at
   both detail levels. Stable-sort these candidates by unsigned key.
   At peak take the first round(density × min(4096, candidates)).
2. From a separate hash at each blade slot, take a uniform variate.
   Retain the blade below the seasonal cover. At bloom multiply
   cover by the fraction of leaves to keep during flowering.
   Tint the remaining blades before the usual export clamp.
3. For each [distance level](tree-level.md), use the original blade
   ordinals in draw order. Copy selected blade transforms and tints
   into a dense array. At a selected flower slot read the blade's
   original translation, even when it lost its leaf.
4. Compose a basis around an outward-facing axis with seeded roll,
   pitch and azimuth. Give each head the same indexed geometry and
   vary the scale and tint by address. The head's local positive Z
   points away from the stem. Use a folded petal grid or a spiral
   around an elongated core. Simplify the cross sections at light
   detail.
5. For [transitions](tree-transition.md), at each input prefix of
   length k record how many retained elements preceded k in each
   layer. This handles repeated prefixes and empty layers. Reuse
   those counts for every camera update.

# Invariants

A flower never moves when density rises. At the same seed both
budgets use identical head transforms. Every head shares a live
support path. Leaf colour, density and season do not alter any
branch. Empty winters omit the leaf mesh from [GLB](tree-export.md).

# Cost

For N source slots and M eligible addresses, construction takes
O(N + M log M) time and O(N) temporary storage. A static crown
adds at most one draw and 4,096 instances of 76 bytes each.
One light head has at most 60 triangles. Fine geometry can use 616.
The measured median peak change was +4.34% per tree.[^study]

# Failure modes

One flowering season cannot express a long or repeated bloom.
This program approximates a whole spray with one representative
head. Petals can intersect and distant heads can become sparse.
The blade budget does not include flower triangles.

# Alternatives

Colouring the blades cannot express independent leaf fall.
Separate bloom supports allow more varied placements at the cost of
another distance plan. Cards require an alpha coverage policy.

# Oracle

Run `node --test assets/procedural/trees/web/tree-bloom.test.mjs`.
Check counts and placements against the untreated crown at each
transition step. The [study](https://github.com/smichea/osage/blob/main/research/trees-bloom.md)
also compares 264 profiles across four seasons.[^study]

# Reuse

Pass a complete `growth` and `bloom` block to `treeDNA` for a woody
species. Start from `defaultBloom` in `bloom.mjs`. Another asset can
use the layer callback of `arborLOD` and `arborTransition` to attach
other organs to the same retiring shoots.

[^heads]: SamG-Coder and contributors, ProcThreeTree 2.31.0, MIT.
[^seasons]: The reference uses regional daily calendars.
[^study]: Geometry counts and retained attachments at seed 1253.
