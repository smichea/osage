<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Filling fewer forest fragments

## Review before implementation, 30 December 2026

R7 and R8. [V9](trees-projection-cache.md) at f7ded8a is the strongest
local storage baseline for 2,000 distinct crowns. It loses seven of
eight pooled non-economy time comparisons to [V8](trees-budget.md).
Its 256 sharp projections always pay for the blend path, even in a
vertical plan. Reuse the [ProcThreeTree 2.31.0 review](trees-forest.md)
of distance batches and the V8 proof for pure views. Use the same
classification in the detail pool. Compare submissions as well as time.
A second split can add a draw on mixed views.

Three.js [Frustum](https://threejs.org/docs/#Frustum) rejects whole
meshes. Splitting a height field into meshes costs calls. Test rejecting
bounded rectangles of the original index stream and packing surviving
indices into one draw. Preserve topology, resolution and the exact
vertex and normal streams. Account for CPU storage and buffer traffic.

D-1321 accumulates leaf extinction. Use [Osage's existing light-space
integration](../crates/osage-procedural/web/canopy-light.mjs) with a
finer grid for the nearest crown. D-1322 and [Bruneton and Neyret
2012](https://doi.org/10.1111/j.1467-8659.2012.03016.x) motivate
directional sampling. Keeping 25 independent RGBA images at 64 square
per profile would cost over a GiB with mips. Retain the three original
views and examine the handover from 25 camera directions. Compare the
existing periodic rank to rotations of its strata, with the same rank
on geometry and card. As in [Jimenez 2014](https://www.iryoku.com/next-generation-post-processing-in-call-of-duty-advanced-warfare/),
seek less obvious repetition. Keep exactly 64 ranks per block.

Target at most 48 MiB of projections, no warm writes at rest, pure
detail on the plan, smaller peak changes during handover, and draw
times competitive with V8. Measure both regressions and gains on the
same cameras, slots, image size, mesh quotas and browser. No
resolution scaling or benchmark-only visibility shortcut.

## Measured result

Compare V8, V9, V10, then the reverse order in the same Chromium
session with SwiftShader, seed 1253 and the V7 planting. Call
`forest.run(3)` once per pass, at 805 by 628 framebuffer pixels in
spring. Each cell below pools six synchronized draws after warmup.
The times include readback. The two passes contain 216 frames in
total. The eight non-economy comparisons per renderer contain 48
frames each. There were no differences in visible counts, vegetation
triangle counts, mesh IDs, levels or requested V9 and V10 detail
updates. V10 uses 50,331,640 bytes of projection arrays including
mips. Reported peak geometry plus texture storage was 70,797,202
bytes versus 70,752,854 in V9 and 104,295,950 in V8. The two index
copies add 2,918,592 bytes on the CPU and the support table 96,000
bytes, outside the reported GPU resources. The finer extinction grid
costs 131,072 transient bytes versus 32,000 for its predecessor.

| Mode | View | V8 ms | V9 ms | V10 ms |
| --- | --- | ---: | ---: | ---: |
| Economy | Plan | 637.20 | 578.95 | 523.60 |
| Economy | Valley | 450.90 | 441.85 | 700.00 |
| Economy | River | 427.80 | 649.45 | 729.40 |
| Economy | Cherry | 392.05 | 573.20 | 608.60 |
| Atlas | Plan | 365.60 | 550.10 | 616.55 |
| Atlas | Valley | 639.25 | 586.70 | 850.15 |
| Atlas | River | 627.20 | 942.95 | 695.10 |
| Atlas | Cherry | 626.15 | 792.20 | 595.75 |
| Adaptive | Plan | 792.95 | 1318.80 | 730.15 |
| Adaptive | Valley | 1234.80 | 1271.75 | 1647.40 |
| Adaptive | River | 1038.65 | 948.80 | 1044.95 |
| Adaptive | Cherry | 1054.45 | 1092.10 | 944.35 |

The non-economy median across all frames fell from 948.8 to 818.0 ms
versus V9. V8 took 736.7 ms. V10 won four of eight comparisons
against V9 and three against V8. The unchanged economy control also
varied sharply. The valley regressed in both modes. Simpler shading
and fewer triangles do not guarantee lower draw time. In mixed views
the split can add a draw and a camera change can require both an index
upload and regenerating mips. No general speedup, physical GPU, input
latency or pacing conclusion follows.

Over the same frames 50,098 of 61,470 submitted cards took the simple
path, up from 40,758 in V9. At the centred camera, scene triangles
outside the vegetation fell from 282,994 to 122,194 on the plan,
131,410 in the valley, 88,914 on the river and 52,562 on the cherry.
The plan used 2,000 pure cards in Atlas. The adaptive valley used
17 calls against 16 in V9. Peak refill was 29 layers in both paths.

On the focused cherry in Atlas compare V9 and V10 at five elevations
(vertical pointer displacement of -48, 0, 48, 96 and 144 CSS pixels
from the default view) and five turns 72 degrees apart. Rebuild on
each change of renderer and read back the framebuffer. All 25 pairs
matched in visible cards. Median per-channel absolute error was 0.0215
on the 0 to 255 scale and maximum mean error was 0.0385 rounded up.
At most 98 of 505,540 pixels differed by a summed RGB error of at
least 45. These are comparisons to V9, with the same three projection
sources. They do not measure error against real geometry from 25 views.

On the middle cherry with motion enabled, consecutive frames changed
at most 2,659 pixels in eight steps against 5,321 in four on V9.
The maximum share fell from 25.06 to 12.52 percent. The reduced mesh
gave up its slot completely before the light mesh arrived. Eight steps
can prolong a fade considerably on slow systems. Use reduced motion
for an immediate change. The motion and orbit checks ran separately
from the synchronized benchmark while other CPU work was active.
