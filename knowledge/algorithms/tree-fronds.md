---
type: Algorithm
title: Terminal crowns with addressed fronds
description: Sweep a single column and attach paired leaflets, pleated fans or two orders of divided foliage to real knots.
resource: https://github.com/smichea/osage/blob/main/assets/procedural/trees/web/fronds.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, procedural, vegetation, geometry]
sources:
  - id: feather
    title: ProcThreeTree feather fronds
    resource: https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/plants/fronds.js
  - id: fern
    title: ProcThreeTree New Zealand tree ferns
    resource: https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/plants/countries/new-zealand/tree-ferns.js
  - id: result
    title: Terminal crowns for palms and tree ferns
    resource: https://github.com/smichea/osage/blob/main/research/trees-fronds.md
generated: { by: "OpenAI/Codex", at: "2026-12-29T09:28:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A crown of spreading twigs distributes foliage along the stem. A palm
carries a small number of large fronds at the tip. Their support axes
must still work with [tree assembly](tree-assembly.md) and its budgets.

# Idea

Grow a column under a short run of closely spaced insertion knots.
Give each frond a seeded azimuth and an age rank. Use the same
addressing for a palm midrib[^feather] or a divided fern leaf.[^fern]

# Method

1. Place the first insertion at the requested fraction of height.
   Add a short top section with one knot per primary. Bound the stem
   before allocating any bark maps. Measure its surface in metres.
2. Rotate successive fronds by the golden angle plus variation and
   progressive twist. Older fronds bend out and down. The youngest
   reaches the target height. Add an arch and lateral bend that
   vanish at both ends.
3. On a feather palm, alternate leaflet slots left and right on the
   primary. A stride of three still alternates. Widen the lighter
   leaflets across the midrib. Give a fern paired secondary ribs at
   real primary knots, then alternate pinnules on those ribs.
4. For a fan, place one folded radial mesh at the join between the
   petiole and the straight central vein. Alternate long ridges and
   shorter valleys. Keep the centre tip last for area fitting at
   distant levels.
5. The optional workshop calibration takes two coordinate-search
   passes over first insertion, spread, droop, lift and blade scale.
   Use marginal transport errors, area ratio and a small penalty for
   departure from the input. Preserve at least half of the signed
   spread difference from the base after independent fitting.

# Invariants

The primary count and highest support centre agree with the profile.
Each axis shares its first point with a parent knot. The light slots
retain their original insertions. The fan hub and central vein coincide
in both mesh budgets. The tree program never needs the fitting targets.

# Cost

The column and primary scaffold scale linearly with frond count for
fixed density. Fern geometry also scales with the product of pinnae
per primary and pinnules per pinna. A fit evaluates at most 21 light
models per input, each in three views. At seed 4079 the 110 light
trees had a median of 18,700 triangles, down from 231,150.[^result]

# Failure modes

One column cannot describe a cluster or a forked palm. A good vertical
fit can hide horizontal errors. On the held-out view set only 47 of
110 profiles gained overlap, although 98 improved vertical placement.
Fern geometry remains expensive. Tubes intersect at their junctions.

# Alternatives

A cutout strip can replace a row of leaflets if the renderer and
visibility oracle agree on alpha coverage. A [woody scaffold](tree-growth.md)
remains useful for spreading and whorled branches.

# Oracle

Run `node --test assets/procedural/trees/web/tree-fronds.test.mjs`.
The [study](https://github.com/smichea/osage/blob/main/research/trees-fronds.md)
reports both overlap and transport, including regressions.[^result]

# Reuse

Select `palm`, `fan` or `fern` in `treeDNA` from `habit.mjs`.
Pass the resolved profile to the tree, distance levels, cell planner
and exporter in the same way as other [tree assets](tree-assembly.md).

[^feather]: SamG-Coder and contributors, ProcThreeTree 2.31.0, MIT.
[^fern]: The reference uses specialised species rules and textures.
[^result]: Matched three-view comparisons and opaque triangle costs.
