<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Rendering the same forest with less work

## Comparison before implementation, 30 December 2026

R7 and R8. Use [the V7 renderer](trees-continuity.md) at 9d565c2
as the paired baseline. Its sample improved mean overlap against
the light meshes to 76.79 percent at 64,129 triangles per medium
tree. The 2,000-tree atlas takes 128 MiB of RGBA with mipmaps.
Even an overhead view runs the blending shader. In the V7 spring
English oak at seed 1253, 92,670 of the 113,524 middle triangles
draw branches and 19,062 draw leaves. Reducing the blade share
again would sacrifice the measured shape gain.

SamG-Coder and contributors' [ProcThreeTree 2.31.0](https://github.com/SamG-Coder/ProcThreeTree/tree/514ea2f9926d839d377fef7f5620336e8c9c1f63)
locks child sites and allocates extra rings to silhouette gaps in
[root reduction](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/lod.js).
Its shoot anchors can move organs when support disappears.
Osage already selects the supporting axes and the two-triangle
blades before tessellation. Keep their source order. Try splitting
a chord at its largest combined centre and taper error, akin to
[Douglas and Peucker, 1973](https://doi.org/10.3138/FM57-6770-U75U-7727).
Pin each retained fork. Scope this approximation to untextured
intermediate wood. Bound error in object space and check all organ
transforms against V7. The bound concerns the centre and radius,
not the rendered surface, particularly at tight bends.

ProcThreeTree's [directional bounds](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/impostor-outline.js)
use captured depth blocks. Its [adaptive shader](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/shaders.js)
can skip parallax and blend work at distance. Its spatial index
and shared transforms are particularly useful for repeated instances.
This stand has unique trees, three flat views each and inexpensive
frustum tests. Try fitting the tilted card to measured support,
routing unblended cards to a cheaper shader and allocating fewer
texels for smaller trees. Use [WebGL 2 array textures](https://registry.khronos.org/webgl/specs/latest/2.0/)
and aligned tiles to preserve a single sampler on the Three.js r187
path. Bound filtering at the guards. Quantify extra submissions,
colour differences and available memory. A smaller source tile
can blur a nearby projection while its mesh is loading.

Aim for at least 30 percent fewer middle triangles at less than
one percentage point mean three-view IoU loss on the same 45
witnesses, at least 25 percent fewer active atlas bytes, and lower
median synchronized drawing time in Atlas and Adaptatif. Keep the
stationary 2,000 placements, identities, season behaviour, quotas,
transitions, full meshes, editor and economy control. Use paired
camera paths, both execution orders and the same drawing buffer.
Report per-view regressions. Use software timings as evidence on
that device only. This is a comparison with Osage V7. No head-to-head
timing against ProcThreeTree follows from this design review.

For blade streams, [Three.js r187 InstancedMesh](https://github.com/mrdoob/three.js/blob/r187/src/objects/InstancedMesh.js)
carries a full transform and per-instance tint. These transforms are
affine. Consider storing only the twelve varying coefficients and
reconstructing the fourth row in the vertex shader, retaining all
three float tint channels and the original inverse scale for normals.
Measure transfer bytes separately from triangle counts.

## Results

Use the [V8 reproduction procedure](../tools/asset-studio/forest/README.md#rendering-the-v7-catalogue-with-the-v8-budget)
with the 2,000 V7 profiles, seed 1253 and the saved planting.
The spring plan exported by the browser matched the V7 file byte
for byte. The library, terrain, editor format and source cache need
no conversion.

### Mesh work and placement

Use the same 45 base profiles, five per growth group, with the
original V7 season defaults and bounds enclosing the original plus
the four V7 blade shares. Average per-tree values. IoU is three-view
intersection over union at half coverage, 64 pixels per projection.
Every candidate keeps the V7 blade share of 0.08. Each constant
divisor bounds combined centre and taper error to that fraction of
tree height. Heights are in metres.

| Tolerance | Triangles | Worker bytes | IoU with light | IoU with V7 |
| --- | ---: | ---: | ---: | ---: |
| V7 | 64,129 | 2,290,710 | 76.79% | 100% |
| Height / 1,024 | 61,381 | 2,193,661 | 76.77% | 99.90% |
| Height / 512 | 54,790 | 1,943,894 | 76.71% | 99.66% |
| Height / 256 | 43,259 | 1,547,999 | 76.58% | 99.07% |
| Height / 128 | 37,392 | 1,333,754 | 76.46% | 98.61% |
| V8 | 43,608 | 1,489,499 | 76.62% | 99.20% |

The first constant tolerance that meets the triangle goal is height
divided by 256. The Japanese black pine tg0040-base had the largest
visible departure in the initial comparison. Use height divided by
512 for the fir growth group and 256 elsewhere. This choice uses
the same witnesses for tuning and measurement. The lowest V8 to V7
overlap in this sample was 96.48 percent. The largest decrease in
overlap against the light mesh was 0.78 percentage points. Neither
measure guarantees identical lighting, attachment to every simplified
segment or a bound on other profiles.

Every selected leaf and flower retained its original matrix and tint
in the geometry comparison, covering 193,709 instances. Packing
the affine coefficients and tint uses 60 bytes per instance in V8,
76 in the other rows. Worker bytes count only transmitted arrays,
excluding UVs even for the control. Mean triangles dropped by 32.0
percent and mean payload by 35.0 percent. The full level keeps
all triangles. Retaining full coefficients leaves the original
linear transforms available to the Three.js Lambert shader.

### Shared pages and browser draws

Use Chromium 156 on Linux, ANGLE SwiftShader, an 805 by 628 drawing
buffer, spring and the same camera offsets as V7. Run V7, V8, V8,
V7 in one browser. Each run warms the view and records five
synchronized draws for each of four cameras and three tiers.
All 240 frames matched their corresponding visible counts, levels,
resident IDs and card counts. The table gives the median of ten
individual times per version in milliseconds. Use the arithmetic
mean of the middle two for even sample counts.

| View | Economy V7 / V8 | Atlas V7 / V8 | Adaptive V7 / V8 |
| --- | ---: | ---: | ---: |
| Plan | 288.90 / 407.65 | 459.05 / 428.95 | 654.50 / 544.35 |
| Valley | 287.65 / 399.30 | 629.95 / 432.70 | 1509.05 / 775.20 |
| Stream | 669.15 / 342.35 | 460.40 / 406.35 | 1080.55 / 649.55 |
| Specimen | 498.20 / 427.90 | 609.05 / 362.00 | 841.55 / 834.45 |

The strongest repeatable direction on these two passes was in the
valley and stream. Both Atlas and adaptive medians fell there in
each pass. The adaptive valley medians were 1828.7 to 1038.3 and
1046.5 to 741.8 ms. The two Atlas plan comparisons actually rose
from 297.7 to 306.7 and 698.8 to 761.8 ms. A pooled median can
reverse this direction. Adaptive plan and specimen also regressed
in one pass each. Economy uses the same rendering code and still
varied by up to 49 percent in the pooled measurements. CPU load,
shader execution and software scheduling limit inference. Readback
includes driver wait. Preparation, streaming and the handover are
outside these intervals. No timing here establishes hardware speed,
interactive input latency or smooth frame pacing.

The uniform 24-layer array becomes 15 layers, saving 48 MiB with
mipmaps. The plan in Atlas still submits 4,000 triangles for trees.
In the first adaptive valley frame 1,115 of 1,743 projected trees
use the simpler program and the other 628 use the continuous one.
Calls including landscape rise from 14 to 15. Tree triangles fall
from 340,646 to 237,080. Peak scene arrays and textures over the
series fall from 151.51 to 99.46 MiB. Driver allocations, CPU
copies, framebuffer and heap are excluded. Changing viewport size
can change the selection and this estimate.

On the fixed middle cherry, direct readback of a projection-to-mesh
handover shows 5,438, 5,426, 5,429 and 5,442 changed RGB pixels in
successive V8 draws. A middle-to-light swap first returned coverage
to the projection, then increased it in four steps for the light
mesh. These checks cover one fixed viewpoint and one transition
direction. Small tiles can lose detail while a mesh is pending.

### Image checks

For each of seven fixed spring views capture the same viewport and
compare the two screenshots in sRGB bytes. At a 1,440 by 920 CSS
pixel viewport the canvas draws at 1,094 by 858. The browser's
element capture includes the overlay and rounds the clip width
outward to 1,095 pixels. Compare every pixel including terrain.
Count a change if any RGB channel differs by more than 16 out of 255.

| Valley | Plan | Stream | Oak middle | Cherry middle | Pine middle | Cherry close |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0.22% | 0.03% | 2.40% | 1.58% | 3.82% | 0.04% | 4.84% |

These are image-wide differences. Small changes to tree edges can
be diluted by a large amount of identical background. Conversely,
coarser projections behind the selected tree can affect a large area
of the close-up. The comparison does not imply lossless imagery.

All 6,000 active atlas views in each season were nonempty. The mean
area ratio of the bounded tilted quad to the original diagonal square
was 0.674 in spring over 2,000 trees, before perspective and clipping.
Only trees inside the tilt interval benefit from this area bound.
