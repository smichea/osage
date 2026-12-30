<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# A web forest with distinct procedural trees

## Pre-implementation comparison, 29 December 2026

R7 and R8. Osage f7dcf06 can generate an independently reduced
[tree](../knowledge/algorithms/tree-level.md) including its seasonal
crown. The V5 library at seed 1253 has 145,295,247 fine leaf slots.
Each light specimen has its own scaffold, blade mesh and texture set.
Measure the sum of *actual light geometry* one tree at a time. Do
not allocate all full models to force a memory failure.

The existing [moving grove](../knowledge/algorithms/cygnes-grove.md)
batches eight nearby copies of one model. Osage's
[directional foliage views](../knowledge/algorithms/foliage-views.md)
smooth horizontal motion with a twelve-direction ring. At 128 square,
RGBA8 and 2,000 unique models such a ring would require 1,572,864,000
base bytes. Its low-elevation assumption breaks down in a map view.
[Three r187 instancing](https://github.com/mrdoob/three.js/blob/r187/src/objects/InstancedMesh.js)
shares a single geometry across many transforms.

The closest open comparison is SamG-Coder and contributors,
[ProcThreeTree 2.31.0 distance batches](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/forest/distance.js)
and [hemisphere impostors](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/impostor.js).
Their capped near selection and far representation preserve placement.
The near transforms can share each source asset. A separate batch and
multi-view colour/depth capture per unique genome scales poorly here.
Use one mixed batch and make admission global across species.

## Proposed experiment

Bake the indexed, instanced light surfaces in original metres. Keep
two perpendicular side views plus an overhead projection, with
coverage and lighting quantised in a shared palette. Pool pages.
Only the active season needs texture storage on the device. Swap in
real branches and leaves for the largest nearby specimens with a
bounded queue. Measure switching and missing coverage explicitly.
The three samples will lose parallax and can pop at oblique views.

Target one far draw, 4,000 triangles for all 2,000 far placements,
under 140 MiB of mipmapped atlas storage at full resolution and a
smaller optional tier. Preserve every library ID, original scaffold
and world transform across budgets. Compare projected mask diversity
at equal scale, placement separation and the count of distinct
rendered tiles. Exercise camera sweeps, season changes and
replacements with the same fixed cameras in the browser. Record
resident buffer and texture payload separately from measured heap,
frame intervals and GPU timer samples. See the [WebGL 2 disjoint
timer extension](https://registry.khronos.org/webgl/extensions/EXT_disjoint_timer_query_webgl2/).
Report a missing or software device explicitly. No hardware frame-rate
target can be certified by the offline construction measurements.

## Observations

Run the [forest workshop](../tools/asset-studio/forest/README.md)
with the 2,000 V5 profiles, seed 1253 and the spring state.
The 848 source names include variants. The 264 flowering profiles
produce four states apiece. The other 1,736 use one state. All
8,376 projections have nonzero coverage and a transparent two-texel
border. The packed states take 34,308,096 bytes before compression.

The closest root separation in the XZ plane is 3.205 m and the
median nearest root is 6.580 m away. The smallest horizontal offset
along X from the moving bank is 3.711 m, and from the trail centre
3.553 m. These are placement checks on the analytical field. They
allow crown overlap. This collection is an arrangement for inspection.

### Geometry and storage

Counting each original light model once gives 473,913,689 submitted
triangles and 12,359,527,066 bytes of geometry and instance arrays.
This is a sum across the individual models. It excludes bark maps,
driver overhead and framebuffer storage. No attempt was made to
draw them all together. The projection input preserves the light
geometry while omitting maps. Full and reduced residents use vertex
colour and Lambert lighting, so close-ups lose the workshop's bark
surface detail.

The far pass at 2,000 instances takes one call and 4,000 triangles.
The texture uses 24 layers and 33,554,400 or 134,217,696 bytes with
mips, meeting both targets. A separate four calls and 282,994
triangles draw the sky, slopes, ground and water, now the majority
of submitted triangles in both far modes. These textures, static
buffers and the far batch total 45,079,534 or 145,742,830 bytes.
A separate CPU copy of the active texture, packed source, worker,
library, framebuffers and driver are outside the count.

### Visual diversity

Resolve the visible organ's colour separately from coverage. Pool
the raw number of covered subsamples in a square, then mark the
output pixel occupied at one half or more. An earlier diagnostic
compared the whole encoded byte with 16 and inadvertently counted
one-sample leaves and flowers. Its pair counts are superseded.
The table counts distinct normalized binary masks, ignoring tint,
size, yaw and occlusion by other trees.

| Edge in pixels | Front | Overhead | Three concatenated |
| ---: | ---: | ---: | ---: |
| 64 | 2,000 | 2,000 | 2,000 |
| 32 | 2,000 | 1,999 | 2,000 |
| 16 | 1,965 | 1,955 | 2,000 |
| 8 | 926 | 730 | 1,905 |

Over the 1,999,000 distinct pairs at 64 pixels, the intersection over
union of concatenated masks reaches 0.90 in 75 pairs and 0.95 in six.
The largest overlap is 0.95612 for tg0724-base and tg0713-base.
The median profile's nearest shape scores 0.83076. An independent
integer-mask calculation reproduced all nearest scores and both
counts. Small silhouettes can look alike even when all source masks
differ. A composed scene adds colour, partial visibility and scale.

### Browser run

Chromium 156 on Linux, headless WebGL 2, ANGLE SwiftShader, 805 by
628 drawing buffer, spring. Each mode used one synchronized warmup
then five small yaw offsets per view. The table shows median and
nearest-rank p95 in milliseconds. With five samples the latter is
the maximum. Each interval covers draw submission through a one-pixel
readback, excluding the camera plan and worker wait recorded in
`settleMs`. The timing includes stalls. No physical GPU was exposed.

| Camera | 32 pixels | 64 pixels | 64 and meshes |
| --- | ---: | ---: | ---: |
| Plan | 777 / 997 | 714 / 833 | 489 / 724 |
| Valley | 545 / 758 | 430 / 1,332 | 613 / 1,162 |
| Stream | 1,366 / 1,582 | 647 / 817 | 582 / 840 |
| Specimen | 517 / 894 | 424 / 531 | 1,281 / 1,503 |

The 60 frames had the expected accounting identity between total
and tree triangles. Adaptive draws used at most 17 calls. The maximum
estimated scene payload in this run was 145.6 MiB. A separate 1,094
by 858 valley view admitted a larger model and reached 155.5 MiB.
The smaller texture saved 96 MiB. It was slower than the larger one
on all four medians in this short run. Fixed mode order, overdraw,
software rasterization and scheduling preclude general speed claims.
Mixed mode also increased the cost of the specimen view. Median
camera planning and worker wait reached 65 ms on the mixed stream.
The sampled JS heap varied from 104 to 279 MiB with previous buffers
awaiting collection. These samples do not measure graphics memory.

The same placement and IDs survived four seasons, search, changing
tiers, a single-tree export in each of the three active recipe
versions, a narrow viewport and cancellation. The overhead view
included all 2,000 placements. Centring a specimen hides intervening
crowns, so comparisons in that view cover the same cutaway.
The browser test can collect disjoint-checked device timer samples
on a supported renderer. Hardware latency, VRAM and frame pacing
remain unverified. Next evaluate terrain cost separately, run a
longer randomized camera trace on a physical GPU and compare more
directions near the side-to-top switch.
