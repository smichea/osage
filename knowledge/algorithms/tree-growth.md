---
type: Algorithm
title: Tree height and primary branch placement
description: Place a specified number of primary branches at real stem knots and fit the woody tip without moving dated marks.
resource: https://github.com/smichea/osage/blob/main/assets/procedural/trees/web/growth.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, procedural, vegetation, geometry]
sources:
  - id: pilot
    title: ProcThreeTree growth rules
    resource: https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/grow.js
  - id: study
    title: Height and branch distribution in an editable tree
    resource: https://github.com/smichea/osage/blob/main/research/trees-growth.md
  - id: alternative
    title: Modeling Trees with a Space Colonization Algorithm
    resource: https://algorithmicbotany.org/papers/colonization.egwnp2007.html
generated: { by: "OpenAI/Codex", at: "2026-12-29T08:59:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Changing the [width profile](tree-crown.md) leaves the same number
of primary branches in each habit. A fixed grid can merge two
insertions near the top. Scaling a finished tree moves old bark marks.

# Idea

Accept seven independent profile inputs from a growth program.[^pilot]
Place stem knots around the requested branch levels before growing
the tree. Fit the top of the scaffold in world metres before surface
history, leaf placement or mesh generation.

# Method

1. Let H be the target woody height and F the first insertion fraction
   times H. For a habit with leader fraction r, clamp F + r(H − F) to
   2–50 m. The admitted ranges guarantee F < leader < H.
2. Space stem knots regularly below F. Above F choose a whole number
   of segments per interval between primary levels. Count each fir limb
   individually, distributing them over groups of at most four.
3. Grow in reference metres. Derive local variation from the member
   slot. Add progressive rotation by relative level. Adjust rise and
   arch with reach, lift and droop. Bend offsets the middle of a limb.
   For broad crowns, bound laterals by the maximum cost per primary.
4. Scale centres and radii by H divided by the habit's reference
   height. Fit the excess above the leader linearly to H. Skip each
   shared child origin on the second visit.
5. Locate marks using the actual heights of the two surrounding knots.
   Feed the same stem bounds to the planner and the [assembler](tree-assembly.md).

# Invariants

The first primary shares its origin with a stem knot at F. The top
centre reaches H independently of seed. A branch starts at its parent
knot in every level of detail. A profile without the complete extra
block either uses the previous program (absent) or fails (incomplete).
Count changes can redistribute attachments and alter the lateral budget.

# Cost

Two linear passes over the knots with constant extra storage after
construction. Primary count controls the cost of the scaffold. The
limit of 180,000 leaf slots per specimen still applies.

# Failure modes

A blade or a ring can project past the highest centre. Low shoots may
cross the ground. Extreme profiles can overlap. Similar inputs can
still generate nearly identical silhouettes. These controls describe
a static shape and give no age or mechanical stability estimate.

# Alternatives

Space colonisation uses competing shoots to fill a volume.[^alternative]
It would need a separate address policy for editing an existing tree.
Changing only the final scale retains every relative insertion height.

# Oracle

Run `node --test assets/procedural/trees/web/tree-growth.test.mjs`.
The [study](https://github.com/smichea/osage/blob/main/research/trees-growth.md) measures matched silhouettes
at common scale and at equal height, including a held-out seed.[^study]

# Reuse

Start with `defaultGrowth(species)` from `growth.mjs`. Pass its edited
values as `growth` to `treeDNA` in `habit.mjs`. Use the same result in
the [workshop](https://github.com/smichea/osage/blob/main/tools/asset-studio/trees/README.md), standalone tree,
distance levels and cell plan.

[^pilot]: SamG-Coder and contributors, ProcThreeTree 2.31.0, MIT.
[^study]: Three-view overlap and structural checks for the pilot.
[^alternative]: Runions, Lane and Prusinkiewicz, 2007.
