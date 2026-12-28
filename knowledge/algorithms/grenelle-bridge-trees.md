---
type: Algorithm
title: Distant bridge trees in daylight
description: Reuse the island crown views for distant trees when looking towards Grenelle.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, vegetation]
sources:
  - id: lod
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/LOD.js
    title: Three.js r187 LOD
generated: { by: "OpenAI/Codex", at: "2026-12-21T06:02:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

On the [live S6 walk](../oracles/paris-s6-draw.md) the return from
Passy was slower. At the same recorded eye the return orientation
submitted 282,002 triangles from fourteen trees.

# Idea

Share the [three-plane crowns](cygnes-cards.md) across the static
island and Grenelle trees. Apply hysteresis[^lod] to camera depth
and a screen height estimate.

# Method

Select `bridge-trees=cards` on the visit URL. Reuse the upstream
planting's material and atlas when available. Otherwise start
[crown preparation](cygnes-crown-preparation.md) at load. Only
replace visible named trees sharing the model. Transform the
model bounds once. Estimate height in pixels as world height
times half the output height times the camera's vertical focal
scale divided by centre depth. Enter the card state beyond 110 m
and below 32 pixels. Restore the model at 100 m or 36 pixels.

D-833 adds `bridge-trees=blend`. Map depth from 110 to 100 m and
projected height from 32 to 36 pixels onto zero to full detail.
Take the greater fraction, clamp and round to sixteenths. During
overlap draw both representations. The [island rank texture](grove-ranks.md)
selects exactly one representation at each screen pixel, with
lower ranks assigned to the detailed model. Preserve each source
shader and its defines. Share one variant per source and partial
level across trees. At the endpoints restore the source materials
and hide the unused mesh.

D-834 selects the same coverage from the Euclidean distance
between the eye and the transformed box centre with
`bridge-trees=radial`. Three.js LOD uses camera zoom in its
distance comparison[^lod]. The projection scale here already
accounts for zoom. D-835 uses `bridge-trees=angular` to multiply
this distance by sin(a)/a where a is the horizontal half field of
view. This is the mean of cos(yaw) under a uniform distribution
between -a and a. Compute the factor once per camera update. Both
options leave the selection unchanged during pure rotations.

# Invariants

Retain the original near meshes and transforms. Restore the originals
when changing conditions and on disposal. Keep all other objects,
collision meshes and shadows unchanged. Only ordinary day uses cards.

# Cost

One shared six-triangle geometry, one additional mesh per eligible
tree and a linear scan per daylight frame. Without upstream planting
the worker creates a 786,432-byte atlas before mipmaps. Both geometry
versions remain allocated. Draw counts need not fall.
The blend adds up to fifteen material variants per participating
material and uses the existing 4 KiB rank texture. The additional
draw and fragment discard apply only during overlap.

# Failure modes

A switch can pop, including after delayed preparation. Estimated
height ignores off-axis perspective and tilt. The lighting of a
flat crown differs from that of the source. Software readback
cannot predict hardware presentation time.

# Alternatives

The default keeps all 20,143 triangles per tree. The [moving
grove](cygnes-grove.md) blends both versions across a transition,
requiring both geometries and a coverage shader during handover.

# Oracle

Use the tagged dressed manifest and its D-830 receipt. The probe
alternates recorded orientations at the same four eyes after warmup.
It times eight draws through RGBA readback per view. A separate
census reconciles submissions with renderer totals. Compare images
against the original and retain hashes in `bridge-cost.json`.

```sh
node --test worlds/ville-paris/visit/route/check-bridge-trees.mjs
python3 worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-cost "$LIVE/receipt.json"
```

D-831 and D-832 used SwiftShader with AA at 427 × 252. Return-facing
results on `788e24d3…` follow. Median times include a blocking readback.

| Stop | Original triangles | Trial triangles | Original ms | Trial ms | Changed pixels | Peak RGB delta |
|---|---:|---:|---:|---:|---:|---:|
| 37 | 373744 | 91826 | 91.7 | 27.6 | 614 | 131 |
| 32 | 373744 | 252922 | 87.3 | 61.7 | 220 | 102 |
| 27 | 254863 | 134041 | 62.9 | 34.8 | 424 | 156 |
| 22 | 190532 | 190532 | 47.8 | 49.2 | 0 | 0 |

All four outward views matched exactly. Repeating both runs matched
all sixteen image hashes and gave 94.2 and 27.5 ms at stop 37.
The near view showed no gain. These fixed views do not measure changes during motion.

The same command now replays the twenty return legs in twenty
equal increments each, using the heading recorded at stop 38.
For each selection change, render the previous selection at the
new eye. Count pixels where any RGB channel changes by more than
16 out of 255. This excludes camera motion. Compare the worst
count and the two endpoint hashes. Count submissions only in
the forward replay, excluding the diagnostic redraw.

The two trials produced identical crossing records for each treatment.
The original submitted 110,145,087 triangles over 401 positions. The
binary treatment submitted 66,447,797 and the blend 71,906,496.
At 427 × 252, the worst count fell from 151 to 31. Selection
changes occurred on 121 steps instead of 14. The sum of counts
fell from 1,206 to 1,058. The greatest individual channel change
remained high at 173 versus 177. The endpoints matched between
the two treatments. In the fixed outward view at stop 37 the
blend changed 30 pixels relative to the original. Abrupt camera
rotations, delayed atlas availability, oscillation, high-resolution
views and perceptual quality still need evaluation.

## Fixed-eye turns

Run the same motion harness with `--bridge-turns "$LIVE/receipt.json"`
in place of `--bridge-cost`. It replays the crossing and four full
turns in 15-degree increments at stops 37, 32, 27 and 22. Check each
closing image against its starting hash. Count selection changes
over all 24 increments. Use only the 24 distinct bearings per eye
for comparison against original geometry. A view can differ from
the original even when there are zero selection changes. The test
samples angular increments without imposing a real-time turn rate.

For the D-830 dressed recording, the following counts use an RGB
channel difference above 16. The turn peak and walk peak each
compare selection states at the same camera. The full-detail
column sums pixel differences from the original over 96 views.

| Method | Turn steps with changes | Turn peak | Full-detail differences | Walk peak | Walk triangles |
|---|---:|---:|---:|---:|---:|
| Original | 0 | 0 | 0 | 0 | 110145087 |
| Binary | 16 | 342 | 6157 | 151 | 66447797 |
| Depth blend | 20 | 331 | 6278 | 31 | 71906496 |
| Radial | 0 | 0 | 8070 | 36 | 64576892 |
| Mean depth | 0 | 0 | 6926 | 26 | 72853313 |

The mean depth treatment reduces aggregate spatial differences by
14.2% against radial but still exceeds depth blending by 10.3%.
The worst view has 593 differing pixels for all four treatments.
The return uses 33.9% fewer triangles than the original, with
45,784 draws versus 45,459. Triangle counts alone cannot determine
the frame time. All alternatives remain opt-in.

D-1027 also compares the mean-depth treatment against
[local depth views](depth-views.md) and simplified geometry at
1920 × 1080 and 2560 × 1440. Only the crossed-image methods use
the crown atlas. Both new capture modes return to the source when
a shadow or reflection pass requires the originals.

# Reuse

Use with static copies of one tree and an existing crown atlas.
The distance and pixel thresholds are specific to this trial.

[^lod]: [Three.js r187 LOD](https://github.com/mrdoob/three.js/blob/r187/src/objects/LOD.js).
