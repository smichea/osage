---
type: Algorithm
title: Seeded geometry for five leaf shapes
description: Sample a leaf profile at three resolutions with real margins, a curved midrib and raised secondary veins for inspection.
resource: https://github.com/smichea/osage/blob/main/assets/procedural/trees/web/leaves.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [assets, procedural, foliage, geometry, rendering]
sources:
  - id: design
    title: D-1257 on versioned procedural tree assets
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1257--test-five-species-as-procedural-source-assets
  - id: review
    title: Botanical dimensions, comparisons and five-profile measurements
    resource: https://github.com/smichea/osage/blob/main/research/trees-leaves.md
  - id: sweep
    title: Modeling lobed leaves
    resource: https://www.algorithmicbotany.org/papers/leaves.cgi2003.html
  - id: forge
    title: TreeForge contour triangulation and leaf folding
    resource: https://github.com/Kapilthakur1520/treeforge
  - id: ribbon
    title: Plants ribbon meshes and shader outlines
    resource: https://github.com/Oaken78/plants
generated: { by: "OpenAI/Codex", at: "2026-12-27T02:11:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

An instanced crown may repeat one blade thousands of times. The
triangle budget of one close-up would overwhelm that crown. A flat
outline alone loses the surface relief visible when turning a leaf.

# Idea

Keep the profile in the tree asset[^design]. Use one deterministic
set of dimensions and landmarks for a distant outline, a folded
blade and an inspection mesh. At close range the same landmarks
that place lobes or teeth also anchor the secondary veins.

# Method

1. Draw length, half-width, petiole length, sweep, twist, arch,
   droop, cup and asymmetry from a local integer seed before choosing
   resolution. Use the species ranges in the comparison[^review].
2. Measure t from the base of the blade to the tip. Use q from −1
   to 1 across each transverse row. For the oak, alternate rounded
   lobes and recessed sinuses on either side. Give the basal ears a
   backward turn. For the beech use a rounded base and weak waves.
   The birch widens early, then tapers with two superimposed sizes
   of teeth. The willow has a narrow lanceolate outline with fine
   teeth. A fir needle ends in two shoulders around a central notch.
3. Use a single root vertex and three pairs of edge samples at
   distance. At the middle level add bends, folds and the main
   outline landmarks. Move straight-sided oak recesses 18% towards
   the mean of their neighbouring widths to compensate for lost
   area. In inspection mode sample both shoulders of each vein.
4. On a broad blade, bend each inspection row towards the root
   near the midrib. Use `a = t − k t (1 − t) (1 − |q|)²` with k
   equal to 0.34 for oak, 0.32 for birch and 0.55 otherwise.
   Evaluate the width at a. The margin stays at t. Sweep the
   centreline sideways and place the wings at their signed fractions
   of local width. Skew the wings along the length.
5. Add longitudinal arch, twist and transverse cupping in Z. Raise
   narrow ridges with Gaussian weights centred on the midrib and
   the secondary rows. Brighten those vertices with a warmer linear
   multiplier. Give the needle a longitudinal groove instead.
6. Join consecutive rows in increasing transverse order. Advance
   the side whose next fractional index comes first. Each step
   emits one triangle. A row of m vertices next to n vertices gives
   m + n − 2 triangles. Accumulate area-weighted normals from the
   indexed faces. Store lateral offset and height as normalised UVs.
7. For [thinned crowns](tree-assembly.md), optionally fit two
   triangles to detail 0. Integrate the projected XY area A, centroid
   C and mean linear tint over the indexed triangles. With length L
   and h = 3Cᵧ − L, a pointed blade has shoulders at h with half-width
   A/L. Offset them to keep the transverse and depth means. Both
   triangles share the midrib. A blunt needle instead joins two
   parallel end edges with half-widths (1 − h/L)A/L and (h/L)A/L.
   This keeps the longitudinal centroid without widening a nearly
   rectangular needle into a kite. The arch and twist are lost.

# Invariants

The attachment is at the origin. Length runs along +Y in metres,
width along X and the upper side faces +Z. Changing detail keeps
the same maximum Y and organ seed. Vertex indices and normals may
change. Every request owns its buffers. Colour multiplies the tint
supplied by the caller. A two-triangle needle meets the shoot at
the midpoint of its base edge, with interpolated UV (0.5, 0).

# Cost

Four float attributes cost 44 bytes per vertex. A triangle uses
three 16-bit indices. Across the tested seeds the distant level
uses 5–6 triangles and the middle level 24–32. Inspection reached
852 triangles on a needle and 13,060 on a willow leaf. Reserve that
level for an isolated blade. The table[^review] excludes temporary
arrays, instance transforms, materials and driver storage.
The optional fitted blade uses four vertices and six indices,
188 bytes shared by all its instances.

# Failure modes

A similar projected area can hide missing teeth or moved lobes.
The distant outline may merge the stalk into the blade. Detail
changes can move the contour and lighting. One two-sided sheet
shares its colour on both faces and has no edge thickness. The
profiles are illustrative adult shapes. Whole-tree placement can
scale them to maintain coverage.

# Alternatives

Skeleton sweeps allow independent lobe deformation[^sweep].
TreeForge triangulates botanical outlines and folds them[^forge].
Plants cuts the contour on a ribbon in the fragment shader[^ribbon].
Explicit strips cost more vertices up close and give ordinary depth,
shadow and colour passes the same geometric edge. The local
[continuous oak](https://github.com/smichea/osage/blob/main/assets/procedural/oak/src/oak_leaf.rs)
preserves shared samples more strictly. The five-shape study
prioritises a much smaller distant budget and close vein relief.

# Oracle

Run `node --test assets/procedural/trees/web/leaves.test.mjs`.
The [tests](https://github.com/smichea/osage/blob/main/assets/procedural/trees/web/leaves.test.mjs)
check 32 seeds per shape at all three resolutions. Require positive
projected face area, unit front normals, bounded UVs, an unchanged
attachment and length, and a lower mean projected area error at
the middle level. The benchmark uses each seed's inspection
geometry as its reference. On 26 December 2026 the middle level
stayed below 3% mean error on all five shapes[^review]. Seed 1253
checks the margin, raised ribs and notched needle. No measured
botanical accuracy or frame-time claim follows.
For each species, six seeds also check the fitted area, mean tint,
attachment, tip centre, longitudinal centroid, UVs and normals.

# Reuse

Call `leaf(species, seed, detail)` with `oak`, `fir`, `beech`,
`birch` or `willow`. Use detail 0 for distant instances, 1 for
the whole tree and 2 for inspection. Place the returned Three.js
geometry by its attachment. Enable vertex colours and both faces.
Call `distantLeaf(leafGeometry)` on a detail 0 source to obtain
an independent two-triangle geometry for reduced levels.
Dispose of the geometry once its last instance is gone.

[^design]: [D-1257](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1257--test-five-species-as-procedural-source-assets).
[^review]: [Botanical references, method comparison and results](https://github.com/smichea/osage/blob/main/research/trees-leaves.md).
[^sweep]: [Modeling lobed leaves](https://www.algorithmicbotany.org/papers/leaves.cgi2003.html).
[^forge]: [TreeForge](https://github.com/Kapilthakur1520/treeforge).
[^ribbon]: [Plants](https://github.com/Oaken78/plants).
