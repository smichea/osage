<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Refining forest projections by screen demand

## Baseline and targets before implementation, 30 December 2026

R7 and R8. [V8](trees-budget.md) at d64a7ae is the paired baseline.
It gives three 64-pixel images to the 1,024 physically largest trees
and half resolution to the rest. The 80 MiB array is immutable for a
season. A small subject can fill the viewport and still have just 30
usable texels across it. The V7 Atlas path at 9d565c2 keeps every
64-pixel image (128 MiB). Use it as a full-resolution image reference
in the projection-only tier. Neither has a camera-dependent upload.

Reuse the [forest review](trees-forest.md) of SamG-Coder and
contributors' [ProcThreeTree 2.31.0 distance selection](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/forest/distance.js).
A capped near set works well for repeated geometry. Here each
profile has unique seasonal projections. Share one cap across
profiles, and rank by projected size so that a short foreground
crown can outrank a distant giant. As in Osage's
[surface budget](../knowledge/algorithms/surface-budget.md)
and [bark allocator](../knowledge/algorithms/bark-budget.md),
separate a guaranteed base from retained refinements. A full
variable-size allocator would require additional replacement
storage and a second assignment step. All view triples cost the
same here.

[Three.js r187](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLTextures.js)
can update individual layers of a DataArrayTexture. Its automatic
mipmap generation covers the whole array even for one changed layer.
Keep the base immutable and the refinement array separate. Fit a
triple in one 128-square layer with one empty quadrant. This trades
a quarter of the layer for a single upload and stays under the
[WebGL 2](https://registry.khronos.org/webgl/specs/latest/2.0/)
minimum array-layer limit. Test a bounded refill on camera cuts
and retain warm layers when revisiting a view. Keep full detail
during a mesh handover where budget permits.

On the same 2,000 trees, 1253 seed and planting, aim for at most
48 MiB of projection textures, a sharper close view of small trees
against the V7 reference, and no new layer writes at rest. Measure
losses on wide views too. Check stall costs, submitted bytes, stable
ownership, season changes and two orders of paired browser draws.
Keep all identities, mesh thresholds, handovers, export formats,
and the economy control. The comparison is between Osage versions.

## Refinement after the first allocation test

The 192-layer trial admitted 192 of 263 cards estimated at 64 pixels
or larger in the river view, versus 210 in V8. In the ridge view it
admitted 192 of 291 versus 260. Try stacking three tiles in a 64 by
192 layer. WebGL 2 supports non-power-of-two mip chains. Tile edges
stay aligned at both permitted filter levels. Scale derivatives by
both dimensions before clamping. This allows 256 layers with no
spare quadrant. Keep the 1.5 MiB interactive base-level write cap
and verify individual source rows and device readbacks again.

## Selection and row checks

Run the [forest commands](../tools/asset-studio/forest/README.md#screen-based-detail-in-v9)
with the saved planting, the V7 profiles, their original projection
cache and seed 1253. This changes presentation only. The six base
layers have 33,554,424 nominal RGBA bytes with mips. The 256
refinement layers add 16,777,216 bytes. Together they cost
50,331,640 bytes versus 83,886,060 in V8. The uniform economy
path still costs 33,554,400 bytes. CPU copies, the compressed
library, meshes, framebuffers and driver padding are separate.

A layer contains two side projections and an overhead view at 64
pixels each. Comparing every row, including empty guard pixels,
against uniform 32- and 64-pixel pages gave identical RGBA bytes
for 24,000 base and 24,000 promoted views. Every view contained
coverage. This is a byte comparison before GPU filtering. The
first season used 2,000 different recipes. Other seasons reuse
non-flowering trees.

Using a perspective camera with 48 degree vertical field of view,
805 by 628 drawing pixels and no resident meshes, cut to each
camera in the order shown. Then yaw by 0.01 radians 20 times
about the corresponding target before the next cut. Count the
trees estimated to span at least 64 pixels and how many receive
large tiles. The estimate uses the larger of height and diameter,
even when viewing the roof. It can count occluded trees and
overestimate the visible extent of a tall narrow tree.

| At the cut | Large on screen | V8 detailed | First trial | V9 detailed | Writes | Draws to settle | Writes over next 20 steps |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Valley | 67 | 67 | 67 | 67 | 256 | 8 | 13 |
| River | 263 | 210 | 192 | 256 | 188 | 6 | 46 |
| Ridge | 291 | 260 | 192 | 256 | 163 | 6 | 26 |
| Map | 4 | 4 | 4 | 4 | 118 | 4 | 0 |

All 84 settled poses needed zero writes on an immediate repeat.
The 80 small yaw steps needed at most five new strips each. A full
32-strip draw writes 1,572,864 level-zero bytes. The cap bounds
requested writes. It does not bound the driver's mip generation
or the time to settle on a physical device. These are selection
tests. The software renderer and settled browser benchmark load
up to 256 strips in one draw to avoid replaying the entire scene
eight times. A cold refill can then write 12 MiB at level zero.

## Image comparison

Use Chromium 156 on Linux with ANGLE SwiftShader, the spring
planting and a 1,440 by 920 CSS pixel viewport at device scale one.
In Atlas mode capture the canvas element at V7, V8 and V9 for
each view. Centre each close specimen by identifier. The buffer
is 1,094 by 858. The browser rounds the clip out to 1,095 pixels.
Count pixels with a difference greater than 16 in any 8-bit RGB
channel against V7 and divide by the full capture area. The controls
over the canvas and the terrain are included. Both dilute local
changes. This check assesses proximity to the original 64-pixel
projections. It cannot measure fidelity to a real plant or to
fully rendered branches.

| View | V8 difference | V9 difference |
| --- | ---: | ---: |
| Cherry tg0006-base | 11.610% | 0.019% |
| Japanese maple tg0011-base | 2.236% | <0.001% |
| English oak tg0000-base | 3.831% | 0.002% |
| Coconut palm tg0012-base | 4.592% | 0.103% |
| Japanese black pine tg0040-base | 1.196% | 0.000% |
| Silver birch tg0001-base | 3.855% | <0.001% |
| River | 2.361% | 0.375% |
| Valley | 0.198% | 0.654% |
| Map | 0.005% | 0.197% |
| Ridge | 0.757% | 0.638% |

All six small subjects were chosen because they have 32-pixel
tiles under V8. These are targeted checks. The wide valley and
map lose detail with fewer large tiles. V9 is closer to the
reference for the other eight views. Zero pixels over a threshold
still allows smaller differences. A fully detailed projection
can still look soft when magnified.

## Synchronized drawing and handover

Use the same Chromium 156 software path at 1,120 by 690 CSS pixels
with a drawing buffer of 805 by 628. Run the page benchmark in order
V8, V9, V9, V8 without another browser test in parallel. Each pass
warms up each view and includes five synchronized draws with the
original yaw offsets. The table shows the median of ten individual
completion intervals in milliseconds per version. Each interval
includes submission and a one-pixel readback. Preparation and waiting
for meshes are outside the interval. Any strip writes triggered by
the measured yaw step are included.

| View | Economy V8 / V9 | Atlas V8 / V9 | Adaptive V8 / V9 |
| --- | ---: | ---: | ---: |
| Map | 341.05 / 420.65 | 347.00 / 541.70 | 604.85 / 780.65 |
| Valley | 551.50 / 383.15 | 449.50 / 583.00 | 973.60 / 1071.05 |
| River | 450.65 / 586.60 | 498.70 / 642.05 | 581.00 / 651.95 |
| Cherry | 351.90 / 511.05 | 441.15 / 462.95 | 998.00 / 706.95 |

All 240 frames matched their paired visible counts, mesh IDs,
levels, cards and triangle counts. The peak reported scene budget
fell from 99.46 to 67.48 MiB. A separate detail draw raised the
adaptive valley count from 15 to 16. Even tiny rotations can require
strip uploads. The most expensive measured refill by count was 17
layers, or 816 KiB of base data. The map needed none after warmup.

The adaptive close-up improved in both passes. Its medians were
992.7 to 757.2 and 1000.2 to 608.9 ms. The map regressed in both
passes in Atlas and adaptive. The valley regressed both times in
Atlas and only on the first adaptive pass. Seven of the eight
non-economy pooled median comparisons were slower. The unchanged
economy control itself varied by up to 45 percent. Timing noise,
filtering, the additional draw and mip generation limit inference.
The measured benefits are storage and the targeted projection
comparisons. No general speedup, physical GPU performance, input
latency or frame pacing claim follows.

With motion enabled on the middle cherry, direct buffer readback
showed 5,306, 5,294, 5,310 and 5,321 changed pixels on the four
successive V9 handover steps. Replacing the intermediate mesh with
the light one returned coverage to the card before the four new
steps. At a 390 by 844 CSS viewport the map kept 2,000 trees and
4,000 card triangles. The spring plan matched the V8 export byte
for byte. All 8,000 seasonal recipe round trips passed.
