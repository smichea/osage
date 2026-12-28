<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 30 — CPU views from indexed geometry

## Comparison plan before implementation, 28 December 2026

The [cutout atlas measurements](29-alpha-textures.md) timed about
3.19 seconds for drawing the 21 source pictures. That work occurs
on the loading path and competes with the rest of the machine.
The [renderer](../crates/osage-props/src/impostor.rs) first gathers
three transformed positions and the original vertex indices for
every triangle. Then each picture visits the corners for fitting
and again for projection. Many corners reference the same vertex.
Material data is read even for a triangle that misses all sample
centres. Byte textures are copied for the duration of a variant.

Preserve three fitted orthographic views per variant, winding,
transform order, nearest-sample repeat, existing colour transfer,
vertex tints, alpha test before depth writes, depth ties and every
linear output sample. Include the view offsets and scales in the
comparison. Keep the CPU path usable without an adapter. No new
assets, dependencies or changes to the game.

## Options reviewed

- The reference is D-1260 with D-1282 texture assembly. It already
  shares UV and colour attributes and rejects hidden samples before
  texture sampling. Use both the unmodified version and a stronger
  control with only a shared colour lookup and earlier rejection
  of unused attribute work.
- [meshoptimizer](https://meshoptimizer.org/#vertex-cache-optimization)
  exploits vertex sharing and locality. A CPU bake can transform
  referenced vertices just once and use a compact indexed surface.
  Reordering triangle visits can change the winner at a depth tie.
  Keep visit order. Avoid allowing unreferenced vertices to affect
  the fit. Check nonindexed and 16- and 32-bit indexed inputs.
- [Giesen, Optimizing the basic rasterizer](https://fgiesen.wordpress.com/2013/02/10/optimizing-the-basic-rasterizer/)
  discusses edge functions, incremental stepping and vectorised
  tests of neighbouring samples. [Mesa LLVMpipe](https://docs.mesa3d.org/drivers/llvmpipe.html)
  uses compiled, parallel raster processing. These are relevant
  alternatives for large filled triangles. A new raster convention,
  different rounding or resolving writes in another order can
  change edge coverage. Start by measuring bounding boxes and the
  proportion of the work spent on tiny triangles. Do not trade
  exact sample tests for a looser estimate of which pixels survive.
- [fast-srgb8](https://docs.rs/fast-srgb8/latest/fast_srgb8/)
  documents byte-to-linear table lookup. There are only 256
  possible byte inputs for each source channel. Populate a small
  table from the same Bevy conversion as the reference and check
  every entry, including alpha. No approximate inverse transfer.
- Rather than changing the edges, defer linear colour work until
  a sample can affect the final picture. Evaluate two options.
  The first loads UV and tint lazily after depth. The second keeps
  an index into the winning primitive and resolves colour after
  visibility. Masked samples still require alpha before changing
  depth. Measure extra storage and the benefit on real inputs.

## Goals and oracle

Measure preparation of the same three sets, plus independent
content with other triangle sizes. Replay local licensed materials,
transforms, vertices and indices. Compare loaded data outside the
timed interval. Time gathering geometry, fitting and drawing all
views, excluding asset decoding, upload and mip construction.
Record wall time and thread CPU time in interleaved release runs
with the same thread count. Compare peak requested heap above
the loaded input. Check every position, fit and linear texel
against the original where applicable. Include tinted, transparent,
degenerate, unreferenced and tied examples. Check the actual atlas
bytes through the existing loader. Seek a 25% reduction in both
the median CPU total and peak temporary storage for the three
sets, report smaller inputs separately and prefer the simpler
method if the additional savings are marginal. A preparation
gain does not imply a higher frame rate.

## First profile and refinement plan

The local loader produced seven variants for the pine, fir and
broadleaf and one whole model for each additional case. Profile
the original view loop on the resulting indexed pieces. The
first three models have 3,003,870 triangles. Across all three
orientations that is 9,011,610 visits.

| Measurements, all views | Three trees | Six other models |
|---|---:|---:|
| Triangle visits | 9,011,610 | 389,388 |
| Bounding rectangles with at most four candidate samples | 6,643,245 | 203,457 |
| Candidate samples in integer rectangles | 42,811,171 | 12,558,799 |
| Samples in complete four-wide horizontal runs | 12,275,288 | 10,133,656 |
| Boxes without a sample centre on at least one axis | 4,760,078 | 181,971 |
| Samples passing all three edge tests | 2,394,086 | 3,595,475 |
| Samples surviving depth before mask | 1,393,547 | 2,294,301 |
| Accepted depth writes | 1,393,547 | 2,294,301 |

For the trees, horizontal runs of four cover only 28.7% of tested
samples. 52.8% of projected triangles have no sample centre in
their continuous bounds. Compare the unmodified candidate rectangles
with rectangles tightened to pixel **centres**. Include extrema
exactly on a centre. A nearly degenerate triangle or cancellation
in an edge test may admit samples outside its mathematical bounds.
Check the stored references and adversarial thin triangles. Reject
this shortcut for general use if it loses the required agreement.
An additional option is to keep the original bounds and perform
several direct tests together with vector arithmetic.

Preproject indexed vertices instead of gathering full triangles.
Try borrowing both index buffers and source texture bytes. Count
only referenced vertices for the view fit. Measure the extra
projection buffer, compare against material lookup alone, and
test candidate rectangles independently of the storage change.
Keep first-hit ties deterministic. The extra content includes
a rock, shrub, concrete barrier, tyre, fern and dandelion. None
of the loaded masks rejected a depth winner on this run. Use
synthetic masked and tinted layers to exercise those decisions.

### Boundary disagreement in the pixel-centre shortcut

The tight rectangle passed all 39 recorded views, then disagreed
with a constructed boundary case. In pixel coordinates take
the three points (29.500002, 248.34189), (29.500008, 442.8199),
(390.49646, 409.05875) and test (29.5, 304.5). The original
f32 barycentric tests include this sample. The tight rectangle
excludes it. In 4,000,000 deterministic near-edge trials the
tight test missed 35,965 accepted samples. Keep it as a rejected
control.

For the next comparison use a conservative margin or the original
candidate rectangle. Let M be half a pixel plus the maximum span
of the triangle along either screen axis. Within the original
integer rectangle each component of a vector from the sample to
a vertex has magnitude at most M. Let A be the computed double
area. A nearly zero area makes a tight rectangle particularly
risky.

Estimate the required margin using the determinant error. In
bounded screen coordinates the products and subtractions in a
two-dimensional determinant accumulate less than 10u M² of
absolute error, with u = 2⁻²⁴ for rounded f32 arithmetic. Each of
the two accepted divided weights is at most one. A rounded
reconstruction of a numerator contributes at most another
4u M². Multiply the exact relation between the two edge
determinants, vertices and sample by the computed area. The area
error is multiplied by a sample-to-vertex difference. Each
numerator error is multiplied by a vertex difference. The
resulting discrepancy per axis is bounded conservatively by
(10 + 2 × 14)u M³ / |A|. Allow additional room for the rounded
weight sum, the bound computation and conversion of the endpoints.

Test 64u M³ / |A| plus a fixed allowance of four f32 spacings
at 512, using the original range whenever this reaches half a
pixel. In the fixed 512² bake the per-axis centre coordinates are
exact half integers. Limit the tightened path to finite, ordinary
screen coordinates. Preserve the existing area rejection and
perform exactly the original sample tests within the resulting
range. Compare this with the direct integer bounds and with
a cheaper conservative estimate. Verify the constructed case,
large slivers, tiny and nearly axis-aligned triangles and every
recorded view. The extra arithmetic may outweigh avoided visits.

The fixed-margin variant only tightens when the estimated error plus
rounding is strictly below 1/32 pixel. This avoids division in the
common case. Compare against identical indexed projection with full
integer bounds in the same executable. Also compare retaining all
placed vertices across the three views with recomputing the placement
at projection time. Prefer the smaller footprint if the latter meets
the targets. Read complete index triples only and check their largest
index once against each attribute before starting. Avoid projecting
unused trailing positions. Very sparse indices may still request a
large buffer. Check this case separately and keep the original
order of the complete triples.

## Controlled replay on 28 December 2026

Read the same nine local CC0 models through `PropsPlugin` on a
Core i5-1335U. Use `Use::Variants` on `pine_sapling_small` and
`fir_sapling_medium`, and `Use::Whole` on `island_tree_02`,
`rock_07`, `shrub_02`, `concrete_road_barrier_02`, `old_tyre`,
`fern_02` and `dandelion_01`. The inputs include each piece's
transform, factor, mask threshold, source attributes, original
index width and readable RGBA bytes. Store the original output
before encoding as f32 bit patterns in row order, including all
three framing parameters for each view.

The trees have 18 surfaces, 3,027,957 positions and 9,011,610
indices. The other models have 16 surfaces, 87,566 positions and
389,388 indices. Every source position was referenced. The trees
use 16- and 32-bit indices. One additional surface has vertex
tint. Copying readable images per surface requested 75,497,472
and 67,108,864 bytes respectively over the two sets.

Compile the six paths in one optimised Rust process with the
same Bevy libraries. Read each variant once, then warm each path
once. Rotate all six through each timing position in both orders
on logical CPU 2. Run twelve timed calls per variant and path,
one thread. Record elapsed time, Linux thread CPU time, and
requested heap above the live input using a system allocator
wrapper. The heap includes the result, excludes allocator overhead
and does not include pictures from previous variants. Sum the
variant durations per round and take the median. Report the
highest individual live allocation total for each set.

| Three trees | CPU ms | Elapsed ms | Peak MB | Cumulative MB |
|---|---:|---:|---:|---:|
| Expanded faces | 3,526.26 | 3,650.04 | 171.97 | 978.06 |
| Same with conversion table | 3,393.25 | 3,506.46 | 171.97 | 978.06 |
| Table and deferred UV and tint | 3,357.05 | 3,449.80 | 171.97 | 978.06 |
| Indexed, full integer bounds | 2,049.96 | 2,104.91 | 21.33 | 277.47 |
| Indexed, guarded bounds | 1,579.27 | 1,595.55 | 21.33 | 277.47 |
| Retain placed vertices and a usage mask | 1,603.42 | 1,637.00 | 32.70 | 316.83 |

The final row is the faster preliminary control. It retains a
placement buffer across views and uses a separate usage mask
during fitting. It lacks the extra attribute length validation
and screen range guard. The two indexed rows differ only in the
bounding rectangle. For guarded bounds use the 1/32 pixel pad
and fall back outside [−512, 1024] on either axis. In the
4,000,000-case boundary check this retained all 35,965 accepted
samples missed by the strict rectangle.

| Six other models | CPU ms | Elapsed ms | Peak MB |
|---|---:|---:|---:|
| Expanded faces | 740.02 | 747.18 | 34.08 |
| Same with conversion table | 495.92 | 501.03 | 34.08 |
| Table and deferred UV and tint | 504.29 | 509.13 | 34.08 |
| Indexed, full integer bounds | 382.99 | 389.79 | 8.39 |
| Indexed, guarded bounds | 357.37 | 361.28 | 8.39 |
| Retain placed vertices and a usage mask | 377.64 | 381.36 | 8.94 |

Against expanded faces the median CPU sums declined by 55.21%
and 51.71%. Peak additional bytes declined by 87.59% and 75.38%.
Both goals held on both sets. Guarded bounds saved 17.55% to
26.31% of thread CPU time in the twelve paired tree comparisons
against full integer bounds. The six other models won ten of
twelve pairs, with savings between −1.85% and 16.07%. Retaining
placed vertices won four of twelve tree pairs. Its extra memory
does not buy a consistent saving here.

All six arms matched the original 39 linear views, including
the fits and all 10,223,616 channel values, on every call.
Outside the replay, pass the same assets through the rebuilt
loader, with the [original placements](28-spatial-batches.md)
on the first three and one origin placement on the rest.
The position, normal, UV and decoded index streams and all
nine atlas byte strings including dimensions and level counts
matched exactly. Neither comparison includes a device draw.
The timing excludes decoding, atlas construction and upload,
so it does not measure application startup or frame rate.

Local receipts live in `bench/out/raster-cost-20261228/`.
The input and reference list `inputs.sha256` hashes to
`6a5cfaf7a9eca1d4910c70d5c27aaf66a5bed1900f92a6655cb5e02820cef009`.
See `measured.csv`, `report.txt`, `bound.log` and
`check/actual.sha256`. Input extracts are local scratch data.

## Sparse index follow-up plan

The first comparison cannot establish a memory bound for a mesh
that references only a few widely spaced positions in a large
array. Limiting the array to the largest referenced index handles
a trailing unused range, yet a single reference to the end can
still force a large allocation. Compare that implementation with
an upper bound of one projected position per submitted corner.
When the number of corners is smaller than the index span, visit
the referenced positions in face order and retain just those
projected corners. Keep the original attribute indices, colour
calculations and fit. The choice follows the two allocation sizes
and requires no hash table or reordering.

Test a few triangles referencing the start and end of a large
shared array, a mesh with incomplete trailing indices, and all
thirteen ordinary variants. Keep the guard if it removes the
sparse allocation, reproduces all samples and costs less than
5% on the dense tree replay. Record both paths separately.

### Sparse results and final replay

Use two triangles spanning positions 0, 7, halfway and the last
position in each array. Leave two more indices outside a complete
face. For 65,536 positions use 16-bit indices. For 1,048,576 use
32-bit indices. Compare twelve rotations after warming all three
methods. The complete result for each view agrees with the
original. An additional unit test checks interpolated colour at
widely separated indices.

| Index | Method | Median CPU ms | Peak bytes | Cumulative bytes |
|---|---|---:|---:|---:|
| 16 bit | Expanded faces | 20.36 | 8,389,400 | 18,875,224 |
| 16 bit | Vertex span | 24.18 | 8,389,392 | 22,020,928 |
| 16 bit | Shorter list | 20.98 | 8,389,368 | 18,875,488 |
| 32 bit | Expanded faces | 19.26 | 8,389,400 | 18,875,224 |
| 32 bit | Vertex span | 81.93 | 24,118,032 | 69,206,848 |
| 32 bit | Shorter list | 16.85 | 8,389,368 | 18,875,488 |

On the ordinary sets switching to the shorter list when needed
cost 1.17% and 1.62% in the respective CPU medians against
unconditional projection of the vertex span. Neither set needed
the shorter list. Keep the bound. There is still a small overhead
for the 16-bit sparse case against the original.

Repeat with the final code against expanded faces, alternating
both orders twelve times per input after warm-up. On this shared
machine absolute times varied between experiments. Compare within
each run.

| Set | CPU ms before → after | Elapsed ms before → after | Peak bytes before → after |
|---|---:|---:|---:|
| Three trees | 4,401.13 → 2,018.55 | 5,086.97 → 2,200.21 | 171,966,968 → 21,332,768 |
| Six others | 873.25 → 439.26 | 953.31 → 485.04 | 34,079,608 → 8,390,008 |

The final CPU savings were **54.14%** and **49.70%** with
the same memory reduction. Both sets won all twelve CPU pairs.
All 39 linear views still matched, as did the nine integrated
atlas and geometry comparisons. See `few/few.csv`, `sparse.csv`,
`final.csv`, `final.txt` and `integrated/actual.sha256`. For
the two geometry and atlas lists, both checksums of the list
itself are `0d1d14d23125326863043d21123acb85ddd284bb8314999ad119aedf9157e411`.
