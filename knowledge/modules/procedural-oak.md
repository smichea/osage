---
type: Module
title: osage-asset-oak
description: Rebuild an oak branch or blade at a chosen detail and resolve which parts survive on one timeline.
resource: https://github.com/smichea/osage/tree/main/assets/procedural/oak
licence: MIT OR Apache-2.0
status: draft
tags: [procedural, geometry, vegetation, simulation, replay]
generated: { by: "OpenAI/Codex", at: "2026-12-28T10:23:44Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Keep the shape and development rules of one illustrative oak in a
versioned source asset. A viewer can refine a single blade. A world
can replay a harvest or a cut without generating any geometry.

# Concepts

The trunk has the empty address. Append a zero-based slot at each
fork. The three orders offer 8, 6 and 5 choices respectively. Each
terminal twig has 9 attachment slots. A complete tree has 297 axes
and 2,160 blade sites. Removing a branch leaves a gap in this numbering.

A seed varies inherited form. The world identifies the individual.
Each flowering starts a new cycle numbered across this tree. An action
on the fruit names both the site and the cycle.

# Architecture

The `geometry` feature uses Bevy and [osage-procedural](osage-procedural.md).
Each axis follows a quadratic curve with a linearly decreasing radius.
The coarsest sweep includes a ring at every attachment. Refinement
doubles the longitudinal and radial sampling rates. Analytic tangents
keep the orientation of shared rings independent of the neighbours.

A blade has one continuous profile with rounded lobes, twist and camber.
Level zero samples the broad lobes. Level one adds the intervening
indentations. Finer grids double both sampling rates. The underlying
surface supplies the normal, tangent and texture coordinates even at
the tips where the outline closes.

The [four-lane sampler](https://github.com/smichea/osage/blob/main/research/21-blood.md#cpu-preparation-of-indexed-vertices)
evaluates four adjacent columns per vector. Normalize each normal and
tangent independently across its components, preserving the scalar
order of operations. The two coarsest levels emit three columns per
row. Finer grids emit full groups and the final right edge. Each tip
emits one vertex. Ordered output is identical for ordinary and shared
mesh generation at a given source level. The scalar regression test
checks all twelve words of every sample on five seeds at all levels.

The `history` feature uses [osage-run](osage-run.md) alone. `Life`
binds the initial seed and program version. The world supplies each
`Input` in strictly increasing order of tick and phase. A receipt
records the stage, growth count and latest reproductive cycle.

# Interfaces

Call `Oak::from_seed(seed).leaf(&[2, 3, 1], 4)` for one blade without
visiting siblings. Apply its pose once to its local mesh. The midrib
points along +Y and the upper side faces +Z. Use a two-sided material.
`branch` resolves an axis in tree-local metres. `visit` walks parents
first and skips descendants when the visitor returns false.

With both features, `visible_branch` checks version 1 and the surviving
path at the current journal cut. `visible_leaf` also requires the growing
stage. Request levels 0 through 3 for an `OakBranch` and 0 through 5
for an `OakLeaf` built from the blade's full lineage.

`OakLeaf` implements [nested indexed levels](../algorithms/indexed-levels.md).
Each vertex contains position, normal, UV and tangent as twelve f32
values. The interval count, source level and drawn level identify a
local index pattern. Resolve `visible_leaf` first for a dated tree.
Keep its pose and slot with the caller when sharing a vertex range.

# Invariants

`Sleep` suspends growth and hides blades until `Wake`. `Die` permanently
ends growth on that timeline. Standing wood remains visible in both
states. `Cut` excludes an axis and its descendants and brings down
any attached flower or fruit. A ripe fruit can fall or be picked once.
A late request for an earlier cycle cannot take its successor.

# Knowledge

* [Addressed geometry](../algorithms/addressed-geometry.md) covers seeds
  and triangle budgets. [Restoring a prefix](../algorithms/run-prefix.md)
  explains the replay and fork checks.
* `cargo test -p osage-asset-oak --lib -- --nocapture` compares traversal
  with direct lookup, checks shared vertices and tests projection after
  a cut. The [outline check](https://github.com/smichea/osage/blob/main/assets/procedural/oak/src/oak_leaf.rs)
  samples both edges at 1,024 sections. For each of 64 seeds it requires
  level 4 mean error below one tenth of level 0 against the same profile.
* `cargo test -p osage-asset-oak --lib --no-default-features --features history`
  checks two seasons, death, cuts, alternative harvests and rejection of
  checkpoints from a different seed or program version.

# Reuse

Compile either feature independently. A regional host can retain private
receipts and expose just the visible parts. The separate [editor projection](https://github.com/smichea/osage/blob/main/assets/procedural/oak/web/program.mjs)
uses leafless axes from the `catalogue` example. Its proposed cuts stay
outside the journal.

# Limits

One reproductive site can be active at a time. Flowers and fruit have
no meshes. Growth counts explicit increments without resizing wood.
The outline check measures sampling error against an authored profile.
Botanical accuracy and full canopy frame time remain open.
[Regional transfer and durable history](https://github.com/smichea/osage/blob/main/design/18-living-history.md)
are proposals for this asset.
