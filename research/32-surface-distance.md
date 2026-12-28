<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 32 — Measuring the surface error of a visual level

## Context and controls, 28 December 2026

R8. A [per-view triangle budget](23-view-detail.md) needs the
triangle count of every offered level and a deviation from the
original in the same model coordinates. A generator or a mesh
reduction can supply new geometry without a trusted error.
An average edge length or a quadric cost alone need not enclose
the distance between the resulting surfaces. The existing
[object converter](../tools/object-convert/README.md#visual-lod-deviation)
can measure this offline. Provide the same kind of **two-sided
geometric interval** for static indexed triangle lists inside
the native renderer's object library. Keep preparation away
from the per-view choice. Use the same input geometry for every
display and leave all simulation channels untouched.

This measures distance to a surface. It cannot certify colour,
silhouette, transmittance or continuity in a moving view. In
particular, leaves can be close together in metres while
leaving very different gaps in the image. Keep the existing
pixel and motion tests.

### State of the art before implementation

- [CGAL's bounded Hausdorff distance](https://doc.cgal.org/latest/Polygon_mesh_processing/index.html)
  uses spatial hierarchies, global bounds and subdivision. Its
  [interface](https://doc.cgal.org/latest/Polygon_mesh_processing/group__PMP__distance__grp.html)
  supports the symmetric quantity and matching faces. A
  vertex-only test can miss a hole in the middle of a triangle.
- [Zheng et al., Economic Upper Bound Estimation](https://doi.org/10.1111/cgf.14395)
  limit the candidate target faces and use point-to-triangle
  distances. See their [open implementation](https://github.com/ZJUCADGeoSim/Hausdorff).
  Use the strongest local control, the
  [converter](../tools/object-convert/lod_error.py), which
  queries three corners and the centre. It considers the
  closest face to each of those points. For each such face it
  takes the greatest of its three corner distances, then the
  minimum over faces. Subdivide along the longest edge in order
  of decreasing upper bound. Reproduce this control in Rust
  with the same acceleration and input layout as each trial.
- [Sacht and Jacobson, Cascading upper bounds](https://arxiv.org/abs/2406.10357)
  use successive tests to avoid expensive work on triangles
  that cannot set the maximum. Their
  [published code](https://github.com/leokollersacht/pompeiu_hausdorff)
  also reports lower and upper estimates. Compare early
  rejection against evaluating every candidate here. Reuse
  shared corner queries when the original vertices are indexed.
- [Fan et al., GPU-accelerated Certified Hausdorff Distance](https://min-tang.github.io/GCHD/)
  address batch subdivision and thin triangles on parallel
  hardware. This comparison concerns single-threaded CPU
  preparation, including on machines without a suitable GPU.
  Use an absolute gap in local metres for the projection
  contract. No general speed comparison with these libraries
  or a claim of exact arithmetic is intended.

## Candidate before implementation

A point on a source triangle has nonnegative barycentric
coordinates summing to one. For each candidate target triangle
F, let hᵢ be an upper bound on the distance from source corner
i to F. The same convex combination of the three target
witnesses lies in F. The distance at the source point to the
entire target is therefore at most the barycentric average of
hᵢ. The control uses one row h at a time.

Any **convex average of these rows** gives another upper bound,
since the distance to the entire target is bounded by each row.
Take the largest of the three entries after mixing. For example
rows (0, 1, 0) and (1, 0, 1) each give 1 alone. Their midpoint
gives 0.5. The corresponding target triangles can be degenerate
line segments or points. This does not fill the space between
different target faces. Only the upper bounds are combined.

Try one row, pairs and triples. For a pair consider where two
entries coincide on the segment. For triples consider where all
three entries coincide. Always re-evaluate a proposed mixture
with nonnegative weights. Missing a good weight should only
weaken the bound. Compare how often this additional arithmetic
avoids a more expensive subdivision and query. Consider spatial
and face identity shortcuts and evaluate the cost of each.
Allow an early exit when an upper bound already meets the
global tolerance. Retain the largest such unresolved bound.

Enclose the point distance with a convex witness on a face
and a plane separating that face from the query. A poor
projection on a nearly degenerate triangle may make the gap
larger. The result must remain usable at the split limit.
Use f32 source positions and f64 calculations. Document the
rounding allowance, depth and storage limits, and any cases
where the requested precision is unattainable.

## Oracle

1. Check vertices, segments, coplanar retriangulation, thin
   triangles, duplicates, opposite windings, distant offsets,
   extreme scales, split exhaustion and invalid lists. Include
   a maximal error in the interior, both input orders and
   signed zero. Compare with known distances, independent
   dense samples, the converter and a finer gap on the same
   domains. Reject an underestimated interval or a silent
   claim of convergence after budget exhaustion.
2. Use the S6 model and ordered 6,500-face reduction from
   D-1275, with a 10 mm gap and a 16,384 split allowance.
   Check overlap with the original 0.18154–0.18767 m interval.
   Repeat with a smaller gap. Check an input with separate
   position buffers and a different triangulation. Use
   independent local [models](30-indexed-views.md) and
   analytic geometry to exercise more than the subset case.
3. Record the two endpoints, remaining gap, split count, point
   queries, peak storage, thread CPU and wall time. Compare
   release builds on the same core, excluding file I/O. Rotate
   the order. Aim to save at least one quarter of splits on
   difficult cases at the same tolerance and to reduce median
   total CPU time against the single-row Rust control. Report
   regressions and time spent on construction. Keep only the
   additional bounds that justify their cost.
4. Check the effect of using the upper endpoint on the existing
   per-placement S6 allocation at the same camera poses and
   ceilings. A choice can differ when a threshold falls inside
   the gap. This preparation work alone has no frame-pacing
   or hardware-tier verdict.

### First check and pruning plan

The first S6 check reproduced the converter's interval at
10 mm and its 13 splits. Combining pairs reduced the split
count to zero. At 1 mm both methods narrowed the interval
to the same 0.181545 m at six decimal places, with 16 and
zero splits respectively. The time to initialise over
13,643 unmatched faces dominates either refinement.
The first early-exit version at 10 mm retained 0.188236 m
as its upper endpoint. That meets the tolerance but is
looser than the 0.187663 m control.

Before selecting an implementation, compare pruning at the
actual lower endpoint to pruning within tolerance. Also try
one cheap test before querying all three corners. By the
[triangle inequality](https://summergeometry.org/sgi2021/upper-bound-for-the-hausdorff-distance/)
the distance at a corner plus the longest edge from there
encloses the whole triangle. Where this fails, evaluate
distances from the remaining corners to that one nearest
face before doing another tree search. Try the test with
one existing cached corner first. Continue to share midpoint
queries between children. Compare centre queries on unresolved
triangles with relying on later subdivisions. Preserve both
endpoints, including the highest unresolved upper bound,
when applying the split limit.

On the twelve synthetic pairs at 10 mm the four-face
single-row control needed 18,893 splits and mixtures with
triples needed 9,813. Across twelve model reductions at
1 mm the counts were 6,081 and 2,139. Before final timing,
compare the first-corner test to reusing a nearby face
that has already been found. An upper bound from any
target triangle remains valid even when it is a poor
choice. Test pruning within tolerance and at the current
lower bound separately. Check smaller BVH leaves against
the eight-face baseline and include their storage cost.

### When a source triangle straddles a target edge

With four-face leaves and all three mixtures, the 1 mm
check on two differently triangulated flat squares still
used up 16,384 splits. Their remaining upper endpoints were
1.929 and 2.939 mm. The tolerance was reached after 30,066
and 72,845 splits with the limit raised to 262,144. A
surface can cross many target edges without moving in space.

Compare the above cascade to a final test on **pairs of
neighbouring target faces** before paying for another split.
Take two faces ABC and ABD sharing AB. At each source corner
take the nearer of the two witnesses. An interpolation of
those witnesses is in the convex hull of ABCD. It need not
belong to either face, so simply taking the larger of the
three resulting distances would be unsafe on a fold or
a concave pair.

Pick U on AB and V on CD. Every convex combination of ABCD
can be moved to one of the two faces by at most |U−V|.
Indeed, take the largest multiple of V's two weights that
fits inside the coefficients of C and D. Replace that part
by the same multiple of U. This eliminates at least one of
C and D, keeps all weights nonnegative with sum one and
moves the point by at most |U−V|. This also applies when
V is an endpoint. Add this distance to the largest of the
three corner distances. Intersecting diagonals allow zero
penalty. A shared vertex alone gives no such inference.

[Geometric Tools on segment distance](https://www.geometrictools.com/Documentation/DistanceLine3Line3.pdf)
analyses the numerical problems of nearly parallel segments.
Only an upper estimate is needed here. Use the closest
infinite lines to propose two clamped parameters and
evaluate the actual segment witnesses. Skip a singular
proposal. Avoid a global adjacency table by considering
only the four faces already found for the current source
triangle. Compare matching shared indices and matching
positions across split vertices. Try this extra test only
on unresolved bounds. Aim to bring both flat cases below
the original split limit, check folded, concave, thin and
disconnected pairs and measure the overhead on the bridge
and other models before deciding.

## Implementation and checks

Use borrowed f32 positions and u32 triangle indices in
[`osage-objects`](../crates/osage-objects/src/deviation.rs)
with the existing `profile` feature. Prepare both directions
together. Hash the smaller set of faces by the three sorted
positions, normalising signed zero. This also handles distinct
index spaces, opposite winding, duplicate faces and attribute
seams. Matched faces contribute zero as sources. They remain
available as targets. Skip a whole tree when there is no
unmatched source on the other side. Use the same trees for
every subdivision. Bound indexed query storage by the submitted
corner count on sparse meshes.

For a point P and a candidate witness Q, the distance |P−Q|
is an upper bound on the distance to the face. The smallest
projection of P−A, P−B and P−C onto the unit vector along
P−Q, floored at zero, is a lower bound. If P equals Q use
zero. Take the minima over faces and skip subtrees whose box
distance already reaches the current upper bound. An inexact
witness on a nearly degenerate face can reduce tightness.
Use nested segment interpolations so that even a poor choice
of parameters still describes a point on the triangle.
Segments and points are allowed. A lost lower estimate can
cost work but cannot replace an upper estimate.

### Precision

Promote the input coordinates exactly to f64. Apply a margin
of 4096 times f64 epsilon times the largest absolute referenced
coordinate, downwards on lower estimates and upwards on upper
estimates. Each source path uses at most 48 midpoints. Each
coordinate of a midpoint has absolute rounding error at most
a few epsilons of that scale per step. The centre, clamped
segment interpolations, projection of differences, Euclidean
norms and convex mixtures each have bounded length. Even if
a proposed parameter is ill conditioned, the bound is based
on the resulting witnesses within the segment or face. At
f32 input range, squared cross products fit f64. An exact
shared face bypasses numerical estimation altogether.

The margin is an engineering allowance. It is not a formal
interval-arithmetic certificate. At a local magnitude of
one metre it is about 9.1 × 10⁻¹³ m. At a magnitude of
10⁹ metres it is already about 0.91 mm, in addition to the
loss in the original f32 data. Use model-local geometry.
Requests below the attainable precision can stop with a wider
interval. Keep both the maximum still queued and the maximum
of all faces already within tolerance. The split budget
bounds refinement only. It cannot cap initial construction
or queries on the input lists.

### Test sets and baselines

Use the S6 model as exported, then with the positions of the
reduction in reverse order and corresponding index remapping.
For unrelated geometry take the most numerous triangle list
in the first variant of each additional D-1283 model and use
the existing `osage_props::lod::simplify` at 2.5% and 6% of
its local extent. Compare in primitive coordinates before any
node transform. These are geometric comparisons, independent
of a plant's alpha texture. Here are the upper endpoints at
a requested gap of 1 mm.

| Model | Primary faces | Faces at 2.5% | Upper mm | Faces at 6% | Upper mm |
|---|---:|---:|---:|---:|---:|
| rock_07 | 14,844 | 5,338 | 4.051 | 992 | 10.311 |
| shrub_02 | 9,234 | 566 | 160.521 | 96 | 194.166 |
| concrete_road_barrier_02 | 23,822 | 6,066 | 25.663 | 1,060 | 76.640 |
| old_tyre | 2,880 | 2,800 | 7.355 | 1,288 | 16.250 |
| fern_02 | 2,384 | 2,051 | 15.535 | 662 | 41.577 |
| dandelion_01 | 23,542 | 1,709 | 19.861 | 378 | 32.839 |

Values in the table are rounded for display. In particular,
a grid size does not specify the maximum surface movement.

Add twelve geometric cases. Two are unit squares on 9×9
versus 8×8 and 2×32 versus 3×29 grids with alternating
diagonals. Seven use differing triangulations of a wave,
a smooth bump, a ridge, two offset inclined planes, repeated
folds, a tilted curve and a rolling surface. Three compare
filled triangles or squares against isolated points, including
an interior maximum. Use a requested gap of 10 mm on these
and the two S6 inputs. All cases share a limit of 16,384
splits. Repeat with a tenfold tighter gap.

Use one native harness with the same trees, face matching,
corner cache, input layout and floating-point margins. Compare
five variants. The first performs all three corner queries and
the centre and uses only the single-row bound. The second keeps
that bound but adds the previous witness, cached first corner,
triangle inequality and early rejection at the established
lower bound. Then add pair mixtures, triple mixtures and
finally pairs of faces sharing an edge. Try this last step
only when the other tests would leave the face unresolved.
Matching positions gives the same split counts as shared
indices on these inputs and covers duplicated seam vertices
as well. The final variant gives the same endpoints and counts
as the library in a separate call on every input.

| Set | Method | Splits | Point queries | Face visits | Peak additional bytes |
|---|---|---:|---:|---:|---:|
| S6 | Single | 13 | 28,970 | 381,925 | 818,331 |
| S6 | Early rejection | 13 | 2,585 | 32,616 | 818,331 |
| S6 | Pairs | 0 | 2,538 | 31,676 | 816,219 |
| S6 | Triples | 0 | 2,537 | 31,630 | 816,219 |
| S6 | Shared edges | 0 | 2,537 | 31,630 | 816,219 |
| Geometry | Single | 18,892 | 67,870 | 441,139 | 376,990 |
| Geometry | Early rejection | 18,890 | 60,158 | 384,932 | 376,990 |
| Geometry | Pairs | 10,074 | 36,182 | 234,706 | 206,846 |
| Geometry | Triples | 9,812 | 35,424 | 229,858 | 206,846 |
| Geometry | Shared edges | 5,738 | 23,753 | 161,235 | 189,040 |
| Models | Single | 6,082 | 293,325 | 3,632,265 | 2,176,072 |
| Models | Early rejection | 6,079 | 71,860 | 829,818 | 2,176,072 |
| Models | Pairs | 2,312 | 56,345 | 618,952 | 2,066,056 |
| Models | Triples | 2,150 | 53,589 | 585,477 | 2,066,056 |
| Models | Shared edges | 2,141 | 53,575 | 585,266 | 2,066,056 |

Counts sum over each set. Peak storage is the largest live
heap request total above the input baseline in a single call.
The remapped S6 case has the same counts as the original.
The final method saves 69.6% of the splits on the geometric
cases and 64.8% on model reductions. The additional shared
edge test mostly matters for differently triangulated flat
surfaces. At 1 mm, the two difficult squares now use 3,885
and 12,731 splits. The library reaches the requested gap for
all 26 pairs at both tolerances. The old converter ran on
the 24 non-S6 pairs at ordinary precision and on the original
S6 pair at both precisions. All 26 independent intervals
overlap the corresponding native results.

### Effect on actual allocation

On S6 at 10 mm the converter reported 0.18154474270048448
to 0.18766257166862488 m, with an outward f32 upper endpoint.
The native control reaches 0.187662561524085 m before this
rounding. The final method returns 0.181544742698952 to
0.181544742705083 m in f64. Rounding the upper endpoint
outwards to 0.18154475092887878 m gives the same value as
the 1 mm converter run.

Replace only the stored deviation in the D-1275 comparison.
Across 58 camera poses, three resolutions and three ceilings,
one of 2,979 visible placement decisions changes. It occurs
at zero-based pose 42 at 1280×720 with the full triangle
budget. One candidate now measures 0.998889 projected pixels
instead of 1.032550. The chosen total falls from 282,002
to 268,359 triangles. The number of draw calls increases
from one to two.

Replay this pose on CPU Vulkan in A B B A order. Compare
against full detail, with and without merging adjacent draws
and with both vertex origins. Both repetitions agree exactly.
In the changed view, 41 pixels differ, including 17 changes
of occupancy among 10,645 pixels occupied by either picture.
The sum of absolute RGB changes is 1,887 codes, peak 65.
The other six paths keep their original pixels. An error
bound below one pixel cannot guarantee identical images.
Keep image comparisons alongside geometric checks.

## Timings and decision

Repeat in release mode on one logical core of the i5-1335U.
Measure thread CPU and elapsed time around each complete call
including construction, scratch allocation and release, with
inputs already loaded. Keep allocation accounting and two
stage timestamps. Disable the point and face counters in the
timed binary. Warm all methods once, then rotate five methods
through all orders of a cycle and reverse for a second cycle.
All 1,430 records, including warm-up, matched the separate
counted runs in both endpoints, splits and peak live storage.
Use the median across ten measured totals per set. Columns
are independent medians in milliseconds.

| Set | Method | Construction CPU | Initial queries CPU | Refinement CPU | Total CPU | Elapsed |
|---|---|---:|---:|---:|---:|---:|
| S6 | Single | 11.97 | 93.77 | 0.27 | 106.65 | 110.09 |
| S6 | Early rejection | 12.00 | 12.31 | 0.23 | 24.53 | 24.77 |
| S6 | Pairs | 12.73 | 12.65 | 0.13 | 26.17 | 26.48 |
| S6 | Triples | 12.74 | 14.15 | 0.15 | 27.12 | 29.39 |
| S6 | Shared edges | 11.85 | 12.54 | 0.12 | 24.43 | 25.59 |
| Remapped S6 | Single | 15.58 | 115.76 | 0.22 | 131.26 | 135.07 |
| Remapped S6 | Shared edges | 15.92 | 16.42 | 0.00 | 32.14 | 32.50 |
| Geometry | Single | 6.61 | 27.76 | 127.99 | 162.37 | 196.85 |
| Geometry | Early rejection | 6.59 | 24.54 | 118.52 | 149.67 | 187.07 |
| Geometry | Pairs | 6.62 | 24.89 | 72.92 | 104.30 | 148.22 |
| Geometry | Triples | 6.66 | 25.94 | 71.57 | 104.22 | 127.98 |
| Geometry | Shared edges | 6.67 | 26.25 | 48.76 | 81.61 | 99.83 |
| Models | Single | 214.85 | 975.67 | 111.64 | 1,304.04 | 2,199.68 |
| Models | Early rejection | 214.64 | 300.67 | 88.03 | 603.82 | 996.44 |
| Models | Pairs | 213.94 | 283.24 | 35.80 | 533.20 | 796.02 |
| Models | Triples | 215.86 | 280.69 | 31.54 | 527.04 | 800.68 |
| Models | Shared edges | 215.82 | 283.15 | 31.89 | 530.08 | 753.95 |

On this busy machine, the reindexed S6 input has the same
counts as the first but appreciably different times, including
construction. Other jobs shared the processor throughout.
Use the within-case comparisons. Across 26 cases and ten
measured rotations the final method took less thread CPU
than the single-row control on all 260 calls. The main gain
on S6 comes from early rejection. On the other models,
triples save 162 splits compared with pairs. The shared
edge test costs about 0.6% more total model CPU than triples
alone and has a lower median on six of twelve model cases.
Keep it for the large reduction on flat patches and the two
additional tighter gaps achieved within budget. The strongest
local controls use the same Rust machinery and compiler.
These numbers do not rank third-party implementations.

The remaining cost includes building a tree and matching
faces again for every pair. A bake of many levels could
reuse that work. Initial queries on large meshes still make
this unsuitable for every frame. This estimates geometric
error for the renderer. It leaves the original mesh, format,
physics, sound and the selection threshold unchanged.
