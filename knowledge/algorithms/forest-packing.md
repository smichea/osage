---
type: Algorithm
title: Mixed resolutions in a shared forest atlas
description: Store two aligned tile sizes, bound the rotated roof and route single projections to a simpler shader.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/forest-packing.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, geometry, rendering, performance]
sources:
  - id: outlines
    title: ProcThreeTree impostor outlines
    resource: https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/impostor-outline.js
  - id: gl
    title: WebGL 2 specification
    resource: https://registry.khronos.org/webgl/specs/latest/2.0/
generated: { by: "OpenAI/Codex", at: "2026-12-30T01:58:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Giving every [tree](tree-forest.md) three 64-pixel RGBA views
costs 128 MiB at 2,000 trees. The continuous viewing path also
carries multiple projections through a fragment shader even in
directions that use only one.

# Idea

Reserve dense tiles for the largest silhouettes in world units.
Keep one array sampler.[^gl] Fit the rotating overhead projection
using a bound on occupied source blocks.[^outlines] Route pure
views to a simple batch.

# Method

1. Sort indices by decreasing maximum of crown diameter and height.
   Break ties by original index. Reserve whole 1,024-square layers
   of 16 by 16 tiles to cover at least half the profiles. Fill the
   spare complete triples. Allocate subsequent layers of 32 by 32
   tiles for the rest. Use the original order at full resolution
   if the split saves no layers.
2. Keep a signed slot code per profile. Code i addresses a full
   triple at 3i. Code -1-i addresses a half-size triple at 3i
   starting from the first small layer. Derive each view address
   separately since a triple can straddle two layers.
3. Resolve palette and coverage before box filtering the smaller
   tiles. Generate mipmaps. Express footprint in source pixels
   for both the discard threshold and the gradient clamp. Limit
   effective sampling to 4 source pixels, or two half-sized texels.
4. For the roof, group non-empty source texels into blocks of four
   per side. In block units, take absolute distances of each
   occupied block centre to the image centre, add one on each
   axis for bilinear support, and take their Euclidean length.
   Divide the largest by eight. Clamp between one and the square
   root of two. Use this factor on both dimensions of the tilted
   plane before clipping the views separately.
5. On each frame route pure overhead views and side views outside
   the horizontal blend interval to the simple program. Use a
   small numerical guard at the latter boundary. Keep every
   handover on the [continuous path](tree-continuity.md). Upload
   the written prefix of each non-empty list. Both lists sample
   the same texture.

# Invariants

Selection, species and addresses remain indexed by original profile.
A visible card enters exactly one list. Both use a single quad.
After settling the residency budget and placement are unchanged.
The roof bound holds because rotation preserves radius.

# Cost

Sorting costs O(N log N) at rebuild. The roof scan visits 4,096
texels per profile. In a stand of 2,000 trees, 1,024 keep 64-pixel
tiles and 976 use 32-pixel tiles. The 15 layers cost 80 MiB.
Provision two attribute buffers totalling 76 bytes per tree
when blending. Drawing both lists adds one submission.

# Failure modes

A physically small tree can fill the screen. Its projection may
look soft before the mesh arrives. World span is a heuristic.
Alpha tests can change thin edges as the input resolution changes.
Sampling beyond the chosen footprints could reach adjacent tiles.

# Alternatives

Use a uniform 32-pixel page for lower memory or uniform 64-pixel
pages for sharper small trees. More views or active texture
streaming require additional storage or replacement policies.

# Oracle

Run `node --test crates/osage-procedural/web/forest-budget.test.mjs`.
Check page crossings against both uniform resolutions, cover all
6,000 addresses, verify mask routing and count texture disposal.
See the [study](https://github.com/smichea/osage/blob/main/research/trees-budget.md)
for browser costs and limitations.

# Reuse

Pass `'packed'` as the size to `forestPages` and enable blending
on `forestBatch`. Add the returned mesh or group to the scene and
remove it before disposal. The `single` counter counts cards sent
to the simple shader, including those hidden by depth testing.

[^outlines]: SamG-Coder and contributors, version 2.31.0, MIT.
[^gl]: WebGL 2 array texture layers have the same size and format.
