---
type: Algorithm
title: Reconstructing a tree and its dated bark
description: Sweep a stable skeleton, place instanced foliage and project a surface history on one stem.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/arbor.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, procedural, vegetation, bark, geometry]
sources:
  - id: ez
    title: EZ-Tree, open procedural trees for Three.js
    resource: https://github.com/dgreenheck/ez-tree
  - id: colonisation
    title: Modeling Trees with a Space Colonization Algorithm
    resource: https://algorithmicbotany.org/papers/colonization.egwnp2007.html
  - id: closure
    title: Tree Injuries, Utah State University Extension
    resource: https://extension.usu.edu/forestry/trees-cities-towns/tree-care/tree-injuries
generated: { by: "OpenAI/Codex", at: "2026-12-26T23:45:22Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A viewer needs to recover an individual's shape and surface from a
versioned species program, seed and dated inputs at two drawing costs.
Repeating a painted tile would repeat a single injury on the stem.

# Idea

Attach each axis to a particular parent knot. Assign variation by
parent seed, domain and permanent slot. Separate a repeating material
from the chart of an individual trunk. Bake the visible past once
when assembling the tree. Reuse its meshes while the camera moves.

# Method

1. The source asset supplies a leader and ordered axes with centres,
   radii, stable paths and counts of leaf insertions. The five example
   programs use spreading scaffolds, ascending tiers, light drooping
   shoots, hanging curtains or whorls around a leader.
2. Use the same centre lines for all budgets. Transport a ring frame
   along each branch. On the stem keep rings horizontal. Duplicate the
   seam vertex for the texture coordinate wrap.
3. Build a unique chart for the trunk. One turn covers its circumference.
   The back seam is at zero and the front at half a turn. Height is in
   metres. Vary the sampling of a shared bark tile around the stem.
   For an admitted wound, find the shortest angular distance to the
   centre and multiply by the local circumference. Project only the
   affected patch onto colour, normal and roughness. Narrow exposed wood
   inside a rim of tissue as the wound ages.[^closure]
4. Instance one [blade or needle](species-leaves.md) with a transform
   and tint per selected slot. Keep every third slot at the lighter
   budget and widen those proxies. For [export](tree-export.md), retain
   the instances or apply their transforms to ordinary triangle meshes.

# Invariants

Changing the detail keeps the parent paths, insertion points and
event coordinates. A valid future event leaves the earlier chart
untouched. No marks reach the source tile. Reject repeated event IDs
and decreasing dates. Never infer identity from a random seed alone.

# Cost

The ring buffers scale with total knots times sides. The foliage
allocation counts selected slots first, with a default ceiling of
180,000 instances. Each carries a 4 × 4 transform and a linear RGB
tint. A chart needs twelve bytes per pixel across its three RGBA8
planes before mipmaps. Its height is at most 4,096 pixels.
Each wound scans a band of rows. The workshop accepts one example
event. The general chart reader caps the list at 256 events.

# Failure modes

The stem keeps its original dimensions. Closure rates, foliage density
and colours are illustrative. Branch junctions overlap. Larger blades
approximate groups, particularly in the fir. Fine and light crowns can
differ in coverage. No environmental competition, seasonal growth,
physics or cross-tier frame budget has been established here.

# Alternatives

EZ-Tree[^ez] supports foliage subsampling and billboard detail. This
trial needs individual geometric blades and an independent wound chart.
Space colonisation[^colonisation] models competition for nearby space
with more dependence on the surrounding structure.

# Oracle

Run `node --test assets/procedural/trees/web/tree.test.mjs`.
Compare attachments, surviving leaf centres, silhouette proportions
and the bark changes before and after the wound. In the browser the
birch at seed 1253 draws 1,664,622 triangles at full detail and 192,044
at the lighter setting. The directional shadow pass costs extra.

# Reuse

Call `tree(species, seed, detail, history, year)` from the
[tree asset](https://github.com/smichea/osage/blob/main/assets/procedural/trees/web/tree.mjs).
The [workshop](https://github.com/smichea/osage/tree/main/tools/asset-studio/trees)
illustrates resource disposal, a fixed scar at 1.8 metres and JSON
round trips. The event array is a visual input. A world controls its
own history and acceptance rules.

[^ez]: See the reference implementation and its LOD choices.
[^colonisation]: Runions, Lane and Prusinkiewicz, 2007.
[^closure]: Qualitative formation of new tissue around a wound.
