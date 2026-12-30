---
type: Algorithm
title: Reconstructing a tree and its dated bark
description: Sweep a stable skeleton, place instanced foliage and project a surface history on one stem.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/arbor.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, procedural, vegetation, bark, geometry]
sources:
  - id: cook
    title: Stochastic Simplification of Aggregate Detail
    resource: https://doi.org/10.1145/1276377.1276476
  - id: three
    title: Three.js LOD
    resource: https://threejs.org/docs/pages/LOD.html
  - id: ez
    title: EZ-Tree, open procedural trees for Three.js
    resource: https://github.com/dgreenheck/ez-tree
  - id: colonisation
    title: Modeling Trees with a Space Colonization Algorithm
    resource: https://algorithmicbotany.org/papers/colonization.egwnp2007.html
  - id: closure
    title: Tree Injuries, Utah State University Extension
    resource: https://extension.usu.edu/forestry/trees-cities-towns/tree-care/tree-injuries
generated: { by: "OpenAI/Codex", at: "2026-12-29T15:10:00Z" }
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
   radii, stable paths and counts of leaf insertions. The five woody
   programs use spreading scaffolds, ascending tiers, light drooping
   shoots, hanging curtains or whorls around a leader. An optional
   [crown profile](tree-crown.md) scales reach by primary height and
   can select a separate blade and bark. The optional
   [branching controls](tree-growth.md) also place the first primary,
   size the skeleton in metres and set the primary count and orientation.
   [Terminal crowns](tree-fronds.md) use the same parent addresses for
   petioles and supporting ribs on palms and tree ferns.
2. Use the same centre lines for all budgets. Transport a ring frame
   along each branch. On the stem keep rings horizontal. Duplicate the
   seam vertex for the texture coordinate wrap.
3. Build a unique chart for the trunk. One turn covers its circumference.
   The back seam is at zero and the front at half a turn. Height is in
   metres. Vary the sampling of a shared bark tile around the stem.
   For an admitted wound, find the shortest angular distance to the
   centre and multiply by the local circumference. Project only the
   affected patch onto colour, normal and roughness. Narrow exposed wood
   inside a rim of tissue as the wound ages.[^closure] A standalone
   level may [filter the completed rows](bark-mip.md) as they arrive.
4. Instance one [blade or needle](species-leaves.md) with a transform
   and tint per selected slot. Keep every third slot at the lighter
   budget and widen those proxies. For [export](tree-export.md), retain
   the instances or apply their transforms to ordinary triangle meshes.
5. For optional distance levels (D-1262), rank the current blade slots
   by a domain-separated hash of axis seed and original slot, breaking
   ties by path and slot. With N blades take the first ceil(N × share)
   winners. The original mode uses one blade per winner.
6. With a cheaper blade (D-1263), let R be the ratio of original to
   new triangles per blade. Winner k, starting at 1, contributes
   floor(kR) − floor((k−1)R) slots to its own shoot. Fill each shoot
   from its highest ranked slots. Leave any excess unspent. Each
   winning shoot keeps all its winners, so the support paths stay
   identical to the original mode. A shorter prefix can only reduce
   a shoot's quota.
7. Emit the M selected slots in original order. Grow each basis by √(N/M) around
   its insertion, following the area compensation in aggregate
   thinning[^cook]. Copy its translation and tint exactly.
8. Starting from the chosen blades, all direct children of the stem
   and axes at or above the radius threshold, follow the path to the
   stem. Copy the original index ranges of the union in sweep order.
   Keep the complete rings of retained axes. Use Three.js distance
   selection with 10% hysteresis on return[^three].
9. For a [flowering profile](tree-bloom.md), make the final selection
   from these supported addresses. Leaves can fall while a flower
   remains on its original shoot. Keep that layer separate from the
   blade triangle share.

# Invariants

Changing the detail keeps the parent paths, insertion points and
event coordinates. A valid future event leaves the earlier chart
untouched. No marks reach the source tile. Reject repeated event IDs
and decreasing dates. Never infer identity from a random seed alone.
The distance levels must use the exact same axis order as the base
builders. Missing parent paths, duplicate paths and mismatched counts
fail before the input group is attached. An optional blade must be
indexed within its vertex and triangle budgets and have matching
position, normal, UV and RGB attributes. The asset is responsible for
its origin, orientation and area. Thresholds increase or stay
fixed, while leaf fractions decrease or stay fixed. A coarser choice
cannot introduce a new branch or move a blade origin.

# Cost

Ranking N leaves costs O(N log N) once. With a cheaper blade each
level also scans the rank order once. A level sorts its M chosen
slots back into source order and copies 76 bytes per matrix and tint
pair. Levels share trunk, textures and branch vertex buffers. All
reduced levels can share one extra blade geometry. The branch
index buffer can shrink while the complete vertex allocation remains.
Dispose shared resources only after all levels are retired.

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
Changing levels is discrete. Hysteresis limits repeated switches.
At small fractions the larger blades can change coverage substantially.
Retained branches stay intact, even when only one blade needs them.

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

Run `node --test assets/procedural/trees/web/tree-lod.test.mjs`
for support paths, indexed attributes, matrices, tints and distance
reversal. Run `node tools/asset-studio/trees/measure-lod.mjs` to
compare silhouettes with all wood and with only the support paths.
At the 3% leaf setting the birch draws 34,130 triangles against 99,158
for the same 479 leaves with complete wood.
Repeat with `node tools/asset-studio/trees/measure-lod.mjs two-triangle 1253`.
The birch now draws 1,408 leaves and 34,072 triangles with the same
wood as the 34,130 triangle version. Maximum reach from an insertion
falls from 1.15 to 0.67 m. Instance storage grows by 70,604 bytes at
that level. See D-1263 and D-1264 in the [review](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md)
for three seeds and the remaining coverage errors.

# Reuse

Call `tree(species, seed, detail, history, year)` from the
[tree asset](https://github.com/smichea/osage/blob/main/assets/procedural/trees/web/tree.mjs).
For distance selection, `treeLOD(species, seed, bands, history, year, mode)`
starts from the light tree. Each band sets `distance` in metres,
`share` of the light foliage triangle budget rounded up to whole
original blades and `minRadius` in metres. Use `original` (default)
for fewer instances or `two-triangle` for more, smaller blades. Call
`treeGLB(lod.levels[i].object, mode)` to export one static level.
Where only one distant group is needed, [generate it directly](tree-level.md)
to avoid keeping the other branches' vertices and building the full
set of light instance matrices.
For a [forest atlas](tree-forest.md), call
`treeGeometry(species, seed, dna, band)` to omit the six bark maps
and history. Omit the band for the original light geometry or pass
a band for the reduced two-triangle blade representation.
For several static trees, [plan the bark resolutions](bark-budget.md)
from the seeded stem bounds before generating their skeletons.
For a moving camera, [switch whole shoots](tree-transition.md)
across a distance interval using the same selection plan.
The [workshop](https://github.com/smichea/osage/tree/main/tools/asset-studio/trees)
illustrates resource disposal, a fixed scar at 1.8 metres and JSON
round trips. An optional final argument on each builder supplies the
same profile as the cell entry's `dna` field. The workshop accepts
the original recipe (version 1), a crown profile (version 2), explicit
branching (version 3), a frond program (version 4) or a flowering crown
(version 5). The event array is a visual input. A world controls its own history and acceptance rules.

[^cook]: Cook, Halstead, Planck and Ryu, 2007.
[^three]: Three.js LOD distance thresholds and hysteresis.
[^ez]: See the reference implementation and its LOD choices.
[^colonisation]: Runions, Lane and Prusinkiewicz, 2007.
[^closure]: Qualitative formation of new tissue around a wound.
