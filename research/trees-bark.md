<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Bark on a generated axis

26 December 2026. A trunk has a circumference coordinate U and an
axial coordinate V increasing towards the crown. Each recipe should
reconstruct the same square metre at 256, 512 and 1,024 samples per
side. A birch needs recognisable dark horizontal pores on a light,
layered surface even when the viewer has a small texture budget.

## Comparison before implementation

* The existing [Cygnes bark](../knowledge/algorithms/cygnes-bark.md)
  works on geometry without UVs. It projects vertical grain in world
  space and supplies colour alone. The local [material pyramid](../knowledge/algorithms/surface-pyramid.md)
  preserves every parent byte. Its oak is sawn wood with four boards.
  Keep the stable metric key. Here the caller needs three separate
  RGBA planes, including a tangent normal for a curved trunk.
* [Material Maker](https://github.com/RodZill4/material-maker) documents
  [cell boundaries](https://rodzill4.github.io/material-maker/doc/node_noise_voronoi.html),
  [directional noise](https://rodzill4.github.io/material-maker/doc/node_noise_anisotropic.html)
  and [variation among repeated shapes](https://rodzill4.github.io/material-maker/doc/node_transform_tiler.html).
  These open tools provide the closest reusable building blocks.
  [Modular Tree](https://github.com/MaximeHerpin/modular_tree/wiki/Materials)
  also separates procedural materials by species.
* The strongest direct birch reference is the public description of
  [Houdini 21's birch pattern](https://www.sidefx.com/docs/houdini/nodes/cop/grunge_birchbark.html).
  It treats horizontal lenticels and vertical cracks separately over
  a cellular base. Use that distinction as a visual criterion. This
  study uses no external graph, image, package or proprietary code.

## Local comparison and acceptance

Compare a pale, grain-only control with the same seed including
irregular tapered lenticels. Seek at least twice as much mean absolute
colour change along V as along U on birch at 256². Check the opposite
orientation on furrowed oak and willow. Keep smooth beech separate.
Use periodic coordinates in both directions. Compare the seam step
with interior steps, derive normals from wrapped metric heights and
test their orientation against a known slope.

Keep all feature locations independent of resolution. Compare each
coarser colour map with area averages of the next finer one. Target
mean absolute error below eight sRGB codes, also checking dark mark
retention on birch. Record CPU build time and returned storage. These
are texture tests. They cannot establish botanical fidelity, runtime
frame pacing or the visibility of repetition on a full tree.

## Results on 27 December 2026

Run `node --test crates/osage-procedural/web/bark.test.mjs`.
All seven [checks](../crates/osage-procedural/web/bark.test.mjs)
passed with Node 26.12.0 on an Intel Core i5-1335U. Each time below
is one synchronous build in milliseconds on a busy machine. The last
column gives the worst mean absolute RGB error across the two
comparisons to a 2 × 2 box average, in sRGB codes, for seed 1253.

| Recipe | 256² | 512² | 1024² | Maximum mean error |
| --- | ---: | ---: | ---: | ---: |
| Birch | 177 | 534 | 1686 | 2.22 |
| Oak | 231 | 675 | 2497 | 2.63 |
| Fir | 190 | 625 | 2761 | 3.53 |
| Beech | 110 | 412 | 1098 | 1.18 |
| Willow | 339 | 731 | 2479 | 2.22 |

For the control, zero both `core` and `rim` immediately after generating
the [birch strokes](../assets/procedural/trees/web/bark.mjs). This keeps
all other fields fixed. At 256² the ratio of mean absolute green-channel
steps along V and U rose from 1.59 to 2.56 with the marks. The fraction
below green code 110 rose from 0.49% to 4.93%. Birch retained 5.82%
at 512² and 6.33% at 1024². Every tested seam had less than twice the
mean step on its axis. A separate periodic slope checked the normal sign.

The three output planes occupy 0.75, 3 or 12 MiB before mip levels.
Temporary height, masks and noise add memory. Prepare once and cache
the result outside the drawing loop. Samples are illustrative. A
second seed, alternate UV scales and a moving camera still need visual
comparison. No external material was benchmarked.
