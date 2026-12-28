<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 28 — Culling a static batch without losing instances

## Question and baseline

The [native T2 receipt](24-ground-programs.md) contains no distance
ranges. It still has dense geometry. In particular
[the distant card renderer](../crates/osage-props/src/impostor.rs)
bakes one atlas for each set of variants. All placements of a wood
share one mesh. A tiny part of the batch in the camera frustum can
therefore submit every vertex. The general issue affects any set
of static opaque or alpha-tested instances sharing a material.

Keep the one-draw mesh as a baseline for preparation, draw count
and output. Use the same input transforms, variant indices and
materials. The comparison is about the shared renderer. The camera
sequence and generated roadside are measurement inputs.

## Options reviewed before implementation

- [Godot MultiMesh](https://docs.godotengine.org/en/stable/tutorials/performance/using_multimesh.html)
  trades per-instance culling for a single draw and recommends
  spatially splitting large sets. A fixed grid is the simple
  reference. Its cell size and origin determine both group count
  and how much empty space lies inside each bound.
- [Three.js BatchedMesh](https://threejs.org/docs/pages/BatchedMesh.html)
  provides individual object frustum tests with per-object sorting.
  Count individual surviving bounds as the fine reference. A list
  for every object and every frame incurs CPU and submission work.
- [Meshoptimizer](https://meshoptimizer.org/#clusterization) supports
  meshlet culling. Its spatial builder also uses surface area and
  balances cluster fill for ray queries. A triangle partition needs
  an index remap and may duplicate vertices at cuts. Keep the whole
  placement atomic here and allow the ordinary Bevy draw path to
  consume each group. Compare with spatial ordering by Morton code.
- [PBRT, Bounding Volume Hierarchies](https://pbr-book.org/4ed/Primitives_and_Intersection_Acceleration/Bounding_Volume_Hierarchies)
  compares equal counts, midpoint, Morton-based construction and
  the surface area heuristic. Use a binned surface area split on the
  longest centroid axis as a strong baseline. Area estimates the
  chance of a random ray hitting a bound. Cameras see a volume,
  frequently from near the ground. Measure the actual view results.
- [Godot's sprite mesh conversion](https://docs.godotengine.org/en/stable/tutorials/2d/2d_meshes.html)
  reduces overdraw using a silhouette. This is a different cost.
  A polygon fitted to one alpha level can lose coverage when the
  sampler blends coarser levels, particularly on a grazing view.
  Osage's atlas uses trilinear filtering, up to 4× anisotropy and
  coverage rescaling. Inspect all mip levels before proposing any
  transparent cut. Frustum rejection alone makes no claim about
  fragment work inside a visible batch.

## Comparison plan

First reconstruct a CPU-only camera trace from the recorded
`kart-lap/3` algorithm. Check the original race and camera hashes.
Use local licensed models only. Record the actual placements,
clearing policy and geometry, and any difference from the bench.
Check an additional direction or layout to avoid specialising for
a single lap. Count groups and submitted geometry for every pose.
A test of bounds cannot predict the GPU or a full frame.

Compare static spatial subdivisions under the same maximum group
count. As a candidate, evaluate all three axes and spend a remaining
group on the most valuable split. A split must keep both sides
nonempty. Measure the value of splitting at uneven densities
against equal counts and binned splits. Aim to reject over 50% of
the original submitted placements on average with at most 64
groups per material. Seek a further reduction over the strongest
bounded alternative, recording draws, construction time, memory,
p95 and worst case. Prefer the simpler method if an extra split
search cannot justify its cost. Never drop, duplicate or move an
instance. Preserve the material slot, original placement index and
all of its triangles, attributes and relative winding. Keep the
original path available, including for degenerate inputs. Compare
decoded triangles and check rendered images independently before
recommending a default.

## Refinement plan after the first sweep

At 16 groups per material the longest-axis binned area split
admits 9,325 placements on average in the forward run. Testing
all three axes admits 9,474. At 64 the corresponding counts are
6,970 and 7,004. The extra search has yet to earn its cost.

Try two independent simplifications before choosing a builder.
First use the placement anchors directly during preparation.
Only the final mesh bounds, computed on emitted vertices by Bevy,
may reject geometry. Compare an area split, a width split, equal
counts and regular cuts. Second give dense sets more of the groups
by bounding the count using a target batch size. Compare with
equal budgets at the same total number of nonempty groups. A
target size limits how many groups to build, it is no guarantee on
the size of an individual group. Check the actual submission count
as well as the proportion of placements.

A related opportunity is the index buffer. [Bevy's mesh
allocator](https://docs.rs/bevy_render/0.20.1/src/bevy_render/mesh/allocator.rs.html)
distinguishes two- and four-byte indices. Once a whole batch
fits, measure the exact byte saving of using 16-bit indices.
Compare with 32-bit indices after decoding. Never wrap an index
or choose the narrower format using the mean size.

## Workload and geometry

Use the release build of `672137f` as the unsplit control. Replay
the T2 chase camera on the CPU for 2,400 poses. The final race hash
`2a62476cae77818b` and camera hash `06abb83af23a03c0` match both
arms of the [ground comparison](24-ground-programs.md). Append a
second sequence with the view turned 180° about local up at every
pose. Record the world-from-view matrix followed by clip-from-view,
column-major little-endian f32. The original trace SHA-256 is
`4ec767e1fcf8db688f669c37357d3f9b7970f0447c42d2ac50fe6e2b3b12e393`.

Generate the meadow with the same circuit, land, roadside generator,
35 m clearance from the track and a 55 m start clearing at (0, −20).
Use no boundary field. This reconstructs the generator inputs.
The receipt does not contain a per-instance digest of the live
world. Small additional landmark clearings are not replayed.
For each set, write its count as a little-endian u32, then the
translation, quaternion xyzw and scale as ten little-endian f32
values per placement. The combined SHA-256 in table order is
`3b6b3dc4a9d164b7e8403de09ec93a285fda23e1fde6fe6233cc8805ca24be5b`.

Run the regular `PropsPlugin` on these inputs with local manifest
models, using variants on the first two rows and the whole third
model. Each placement has three views, two sides per view, four
vertices and two triangles per side. The total is **491,088 vertices,
736,632 indices and 245,544 triangles**.

| Model | Places | Top level | Texels passing the cut | 1×1 alpha byte |
|---|---:|---:|---:|---:|
| pine_sapling_small | 6,425 | 768×768 | 14.45% | 128 |
| fir_sapling_medium | 12,487 | 768×768 | 16.46% | 128 |
| island_tree_02 | 1,550 | 768×256 | 27.59% | 128 |

The last level passes the cut across the whole card. This says
nothing about how often a particular camera samples that level.
It rules out promising a lossless cut of the geometry from the
highest-resolution alpha mask alone.

## Culling measurements

Compute each box from **all emitted positions** in a group.
Use the Bevy 0.20.1 camera test at identity, first the bounding
sphere and then the oriented box including the near plane and
skipping the far plane. Compare the union of individual survivors
against every group result. For each pose count each surviving
group and all of its placements. The count of groups measures a
submission opportunity. Actual driver draw calls, pixels shaded
and frame time require a renderer.

### Choosing a split

The first sweep uses the individual mesh boxes for the splitting
heuristic as well. Grid uses the two longest axes and rectangular
cells. Morton interleaves ten bits per axis at a common world scale
and divides sorted anchors into equal counts. Median divides the
longest centroid axis by count. For the binned methods spend one
additional group at the node with the largest cost reduction.
SAH uses twelve bins and half surface area times count. Width
uses the sum of spans times count. Recompute the boxes from the
original vertices after every partition. All quantiles use the
nearest rank.

| Method | Cap per set | Nonempty groups | Mean visible groups | Mean placements | p95 | Max |
|---|---:|---:|---:|---:|---:|---:|
| Original | 1 | 3 | 3.00 | 20,462 | 20,462 | 20,462 |
| Grid | 32 | 76 | 30.50 | 8,655 | 12,103 | 12,652 |
| Morton | 32 | 96 | 43.76 | 9,985 | 13,855 | 14,676 |
| Median | 32 | 96 | 37.04 | 8,284 | 11,357 | 12,672 |
| SAH | 32 | 96 | 35.59 | 7,916 | 11,241 | 12,088 |
| SAH, all axes | 32 | 96 | 35.74 | 7,873 | 10,918 | 11,815 |
| Width | 32 | 96 | 35.93 | 7,883 | 11,215 | 12,032 |
| Width, all axes | 32 | 96 | 35.51 | 7,879 | 11,197 | 12,240 |
| SAH | 64 | 192 | 63.79 | 6,970 | 10,195 | 11,019 |
| Individual | — | 20,462 | 5,416.51 | 5,417 | 8,311 | 9,650 |

There is no uniform winner. At eight groups the median beats
longest-axis SAH, 11,289 against 12,091 in front. At 32 the
all-axis SAH probe took a median 13.18 ms to partition these
three arrays against 7.76 ms for one axis, seven calls on a
shared host. It admits more placements on the reversed sequence
(8,161 against 8,076). Retain one axis.

### Budget by placement count

Use **only placement anchors** for the selected split. The
budget is `min(max_groups, ceil(n / target_size))` for positive
inputs, with explicit single-batch fallback. Split the pending
group with the greatest SAH reduction. On a line, compare lengths.
Keep ties stable and coincident anchors together. A side can have
more than the target number of placements. Any nonfinite anchor
disables splitting. Only the finished mesh bounds decide visibility.

The first two pairs below spend the same total number of groups
on three sets, first uniformly, then in proportion to population
up to a cap. The last two use round targets with a cap of 32. The
table counts placements submitted per frame. Smaller is better.

| Groups per set | Total | Mean groups in view | Mean | p95 | Max | Turned mean | Turned p95 | Turned max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 16, 16, 16 | 48 | 20.60 | 9,220 | 12,141 | 13,702 | 9,378 | 11,804 | 12,486 |
| 15, 29, 4 | 48 | 20.89 | 8,879 | 12,515 | 13,425 | 9,165 | 11,833 | 12,950 |
| 32, 32, 32 | 96 | 35.38 | 7,952 | 11,423 | 12,052 | 8,195 | 10,551 | 11,426 |
| 30, 58, 8 | 96 | 36.42 | 7,539 | 10,835 | 11,591 | 7,796 | 10,501 | 11,044 |
| 13, 25, 4 | 42 | 19.22 | 9,355 | 12,701 | 13,965 | 9,527 | 12,119 | 13,285 |
| 26, 32, 7 | 65 | 26.37 | 8,263 | 11,563 | 12,478 | 8,525 | 11,242 | 11,934 |

Targets 445 and 218 match the 48- and 96-group budgets. At
96, redistributing the groups reduces the mean submitted count by
5.2% forward and 4.9% turned relative to uniform anchor SAH.
The mean group count in view rises by about one. At 48 the forward
p95 gets 3.1% worse. Treat the choice as a cost trade-off.

### Construction and geometry checks

Use a release build on a Core i5-1335U, Linux, 28 December 2026.
Pin the preparation probe to one logical CPU. Cycle through seven
budget combinations for four rounds of seven orders including
reversals. Discard the first seven calls per combination. Include
copying the anchors, planning all three sets in turn and freeing
the temporary vectors. Count live requested bytes with a wrapper
around Rust's system allocator. Peak excludes the pre-existing
transform arrays, retained meshes, atlas and allocator overhead.

| Target size | Cap | Groups | Median preparation | Allocations including growth | Peak temporary bytes |
|---|---:|---:|---:|---:|---:|
| 1 | 16 | 48 | 3.16 ms | 111 | 349,860 |
| 445 | 32 | 48 | 3.38 ms | 109 | 349,860 |
| 512 | 32 | 42 | 3.33 ms | 97 | 349,860 |
| 256 | 32 | 65 | 3.79 ms | 146 | 349,860 |
| 1 | 32 | 96 | 3.98 ms | 210 | 349,860 |
| 218 | 64 | 96 | 4.22 ms | 209 | 349,860 |
| 1 | 64 | 192 | 4.88 ms | 405 | 349,860 |

For the following checks attach
`SpatialBatches { target_size: 256, max_groups: 32 }` to each
set before `PropsPlugin` builds it. This example admits 59.6%
fewer placements forward and 58.3% fewer turned than one batch
per material. Against the 2,400 individual-bound tests per
placement in each direction, no passing placement was rejected.
The busiest forward pose submits 12,478 placements, the lightest
3,686. The largest group contains 706 placements.

Compare output from the actual loader with the merged control.
Every placement occurs once. Check all 24 position, normal and UV
records per placement byte for byte. Decode the 36 indices, subtract
the original and local vertex offsets and compare each ordered
triangle. Check that the groups of each set use a single material,
identity child transforms and the same shadow exclusion. Compare all
ten levels of all three atlases including dimensions. All matched.
The index buffers occupy 1,473,264 bytes instead of 2,946,528.
Vertex data still occupies 15,714,816 bytes. These figures exclude
alignment, mesh metadata and extra entities.

## Software raster check

Use the verified geometry, atlas, sampler and standard alpha-masked
material in isolation with a directional light. Reconstruct the
perspective and transform from each recorded matrix pair. Use
Bevy with Vulkan on Mesa Lavapipe, no display, no MSAA, tone
mapping or dither. Use a distinct solid background to compare
foreground occupancy as well as RGB. In one process switch which
mesh set is visible. Capture in original, partitioned, partitioned,
original order. Samples are poses 0, 14, 100, 300, 450, 606, 702,
900, 1200, 1500, 1800, 2100, 2300 and 2399. These include the
smallest and largest submitted counts, the largest group count
and the four original receipt poses.

All 28 comparisons matched in RGB and occupancy, including
the repeat within each arm. The mesh counts and corresponding
placement counts in Bevy matched the CPU prediction on all
sampled poses at both resolutions.

| Size | Poses | Fewest foreground pixels | Most foreground pixels | Differing RGB pixels |
|---|---:|---:|---:|---:|
| 640×360 | 14 | 5,083 | 115,005 | 0 |
| 1920×1080 | 14 | 45,460 | 1,034,360 | 0 |

These are vegetation-only frames on a software adapter.
Coplanar overlaps, other
lights, other assets, additional passes and hardware can behave
differently.

### Complete T2 replay plan

Run the native Kart benchmark off screen at 1920×1080 with
all assets on the local integrated GPU. Compare the same
executable with and without the optional grouping request
(target 256, maximum 32 per set). Keep the remaining engine,
including material and shader versions, at `672137f`.
The test harness reports source and child counts for both
arms. These counts check what the complete world actually
plants, including landmark clearings.

Use four fresh processes in A B B A order. Each arm has
its own shader cache, initially empty, reused on its second
run. Check the same race and camera digests, 2,400 frames,
startup, mean opaque pass, complete frame percentiles and
over-budget fraction. Compare four captures across arms
and against repetition of each arm. Seek lower complete
frame p95 and opaque time in both orders. Report the two
within-arm spans, any discrepancies and competing system
load. This check alone cannot measure input-to-display
latency.

### Full T2 result on 28 December 2026

The four offscreen runs used Intel Iris Xe, Vulkan, the same
1920×1080 output and 1632×918 scene. The tested tree was
`7a84269866140c74d4bb6314d0585f518786adc2` in the
comparison checkout. The binary SHA-256 was
`35c28b427dc3a74faaf88bebb94cd6c11a515ebbb8eba9497a0b831063de2bba`.
The race and camera hashes were `2a62476cae77818b` and
`06abb83af23a03c0` throughout. The three generated sets had
6,425, 12,487 and 1,550 placements, matching the diagnostic.
The grouped branch used 26, 32 and 7 meshes respectively.
The total entity count went from 3,585 to 3,650 as each of
the original sets retained its parent.

| Arm | Loading frames | Timed | Opaque mean | Frame mean | p50 | p95 | p99 | Worst | Worst warm-up | Over budget |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A cold | 6 | 2,267 | 21.99 | 51.74 | 48.39 | 84.13 | 111.98 | 155.84 | 1,123.66 | 100.00% |
| B cold | 3 | 2,265 | 22.52 | 41.36 | 39.11 | 65.13 | 78.90 | 116.95 | 1,746.03 | 99.78% |
| B warm | 3 | 2,266 | 22.50 | 67.08 | 51.97 | 170.55 | 258.18 | 352.59 | 294.72 | 99.91% |
| A warm | 3 | 2,266 | 20.21 | 46.71 | 44.60 | 76.33 | 89.13 | 125.65 | 304.15 | 99.82% |

A is the original grouping and B uses the optional split.
Times in milliseconds. Fresh processes used separate shader
cache directories per arm. Cold and warm refer to their first
and second use. Other rendering and compilation jobs were
active on the host. One-minute load averages at startup were
23.06, 22.97, 19.54 and 34.18. The two concurrent software
reference renders were paused during this comparison. The four attestations
failed both the committed-source requirement (`672137f-dirty`
for the instrumented build) and the 16.67 ms mean budget.

Opaque time increased by 0.53 and 2.29 ms. Within-arm spans
were 1.78 ms for A and 0.02 for B. Frame p95 fell by 19.00 ms
in one order and rose by 94.22 ms in the other, with respective
within-arm spans of 7.80 and 105.42 ms. The large variation
prevents attributing the frame difference to grouping. The
measured GPU pass gives no basis to enable this policy on T2.
Discarding many trees outside the view need not save many
fragments inside it.

All four captures matched byte for byte at frames 900, 1500
and 2100. At frame 300 every file differed. The two A runs
alone differed on 403,803 pixels (peak 188, RMS 12.6201 on a
0–255 scale). The visible difference is concentrated in plumes
behind the vehicles. The B runs differed by one code on a
single pixel. Against the warm A run, the B captures differed
on 870 and 871 pixels with seven above one code, peak three.
Thus the frame check fails even within each arm. The isolated
vegetation result does not imply full-scene parity.

Keep one mesh per set as the default. The alternative remains
available for content and views where measurement justifies
the extra submissions. The four runs, source patch, full
diagnostics and pixel counts are under
`bench/out/batch-cost-20261228/t2/` on the test machine.
