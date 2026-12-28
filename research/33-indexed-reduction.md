<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 33 — Reducing a solid mesh while retaining its vertex buffer

## Why examine this

28 December 2026. R8. Imported solids in
[`osage-props`](../crates/osage-props/src/lod.rs) use a spatial
grid and average the vertices in each occupied cell at two
scales. This is fast. However, the grid can combine unrelated
surfaces, average across a cut in texture coordinates and move
both sides of a boundary. Each level requires a separate set
of attributes. The [surface measurements](32-surface-distance.md)
also show that a grid interval gives poor control over the
resulting count and maximum surface deviation.

The [indexed path](23-view-detail.md) allows a different trade.
Keep the source vertices available and express a level as a
list of references to them. The generator or mesh preparation
step needs an option for assets where connected surface detail
and retention of source attributes matter. The local view
selects a resolution. The identity, physical and acoustic
surfaces, history and timing of the object stay unchanged.

## State of the art before implementation

- [Garland and Heckbert](https://www.cs.cmu.edu/~garland/quadrics/quadrics.html)
  aggregate squared distances to supporting planes. This
  local cost can rank contractions but does not measure the
  final surface deviation. [Lindstrom](https://www.cs.princeton.edu/courses/archive/spring2001/cs598b/papers/lindstrom00.pdf)
  uses quadrics in spatial clustering. This gives another
  useful comparison against arithmetic means while keeping
  the spatial grid.
- [CGAL](https://doc.cgal.org/latest/Surface_mesh_simplification/index.html)
  separates edge cost, placement, stopping and the validity
  of a collapse. [Dey et al.](https://graphics.stanford.edu/courses/cs448b-00-winter/papers/dey_edge_contract.pdf)
  give the link conditions for topology-preserving contractions.
  A candidate with the same two common neighbours as a regular
  edge still needs care in a tetrahedron. Normal changes and
  self-intersections are separate questions.
- [meshoptimizer](https://meshoptimizer.org/) offers indexed
  reduction, weighted attributes, optional border locking,
  selective relaxation across seams and vertex updates.
  Use the version already installed for the web renderer,
  1.1.1. Check the actual JavaScript interface in this version.
  Compare position-only and attribute-aware results. Include a
  locked boundary and a relaxed seam control. The latter can
  trade an intentional discontinuity for fewer faces. Treat
  updating vertex data as a different memory choice. The
  [current browser comparison](../knowledge/algorithms/reflection-detail.md)
  and the [S6 study](../knowledge/algorithms/grenelle-tree-reduction.md)
  already use this family.
- The [geometry review](bloodshot-geometry.md) identifies
  quadric simplification as a design reference. Stay in the
  native Rust path. Reusing the existing web implementation
  during preparation is a candidate in its own right. Rewriting
  it would need a demonstrated advantage.

## First experiment

Before choosing an implementation, measure the installed
simplifier against the current two native levels. Use the same
twelve reductions as D-1285. Set the target triangle count to
the actual grid result. Keep the primary positions, normals,
UVs and any vertex colours of each indexed primitive. Use
the strongest applicable result under the requested constraints.
Report actual counts. A result which retains more faces than
requested does not win on error alone. Treat disconnected
foliage as a stress case. Keep the existing thinning policy
separate. Also use analytic cases with duplicate positions,
two close sheets, an open boundary, a UV discontinuity,
a fold and a tetrahedron to expose false connections.

Measure the symmetric deviation from the original triangles,
referenced vertex count, attribute storage, boundary and
component changes, treatment of near-degenerate triangles and
CPU cost. Measure representative pictures with the actual
material data before inferring a visual gain. Check the impact
of repeated reductions when multiple ranges refer to the same
primary vertices. Compare under equal vertex-sharing and
boundary constraints. A local quadric score or a library's
reported error alone is insufficient to set a pixel threshold.

A useful improvement should remove the need for extra vertex
data at the indexed boundary and lower the median upper
surface error by at least 25% against current clustering on
the solids at no more triangles. Compare against meshoptimizer
as well. If it already supplies the better result on the
target domain, prefer integration or retain the existing
path. Record costs and input restrictions separately. Keep
the default unchanged until total loading, memory, image
quality and frame delivery have been checked.

### Six installed controls

Match the glTF position and index buffers of the six primary
lists to the inputs of D-1285 byte for byte. Preserve the
original attribute seams. Use a target error of 10⁸ so the
triangle count or available contractions drive termination.
Compare `simplify`, `simplifyWithAttributes` with and without
`LockBorder`, the same attributes with `Permissive`,
`simplifyWithUpdate` and `simplifySloppy`. Give each normal
and colour channel weight 0.5. Give both texture coordinates
weight one divided by the square root of the total unsigned UV
area. Leave these weights fixed. The following upper endpoints
are in millimetres. Use the same 1 mm request and 16,384
splits for every pair. An asterisk marks a missed triangle
ceiling. A dagger marks an unresolved interval.

| Input | Target | Grid | Position | Attributes | Locked | Relaxed | Update | Sloppy |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Rock | 5,338 | 4.05 | 2.66 | 3.06 | 3.06 | 3.06 | 3.14 | 4.64 |
| Rock | 992 | 10.31 | 4.02 | 5.84 | 5.84 | 5.84 | 5.51 | 8.27 |
| Shrub | 566 | 160.52 | 64.32 | 106.83 | 62.64* | 106.83 | 106.83 | 137.33 |
| Shrub | 96 | 194.17 | 255.04 | 261.66 | 62.64* | 262.14 | 261.66 | 325.29 |
| Barrier | 6,066 | 25.66 | 11.54† | 11.09† | 11.09† | 11.07† | 10.59† | 36.55 |
| Barrier | 1,060 | 76.64 | 15.29 | 17.76 | 17.76 | 17.76 | 15.55 | 80.32 |
| Tyre | 2,800 | 7.35 | 1.17 | 1.16 | 1.16 | 1.16 | 1.23 | 4.21 |
| Tyre | 1,288 | 16.25 | 7.23 | 5.78 | 5.78 | 5.75 | 5.75 | 17.26 |
| Fern | 2,051 | 15.53 | 6.31 | 6.15 | 5.99 | 6.15 | 6.16 | 31.39 |
| Fern | 662 | 41.58 | 16.29 | 18.26 | 33.75* | 17.75 | 18.28 | 80.20 |
| Dandelion | 1,709 | 19.86 | 6.85 | 10.05 | 10.45* | 6.39 | 10.05 | 14.38 |
| Dandelion | 378 | 32.84 | 15.43 | 15.08 | 10.52* | 16.41 | 15.08 | 47.33 |

The position and attribute controls beat the grid in upper
endpoint on all six solid reductions. They reach the requested
counts exactly except for the position-only barrier at 6,064.
On the 146 connected components of the shrub the coarse grid
merges indices from different components at 90 used vertices.
The attribute-aware reduction leaves 128 components without a
face, compared with 69 under the position-only control. With
only 96 triangles it is impossible to keep even one triangle
from every component. Locking borders retained 2,752 faces.
Keep the aggregate path for this class of input.

### Connectivity check

Weld coincident positions exactly, independently of attribute
indices. Count undirected edges used by more than two faces
and compute V−E+F on the referenced surface. Verify the grid
remap and index stream against the Rust implementation before
counting. The three closed source meshes have no boundary or
multiply covered edge. Their Euler characteristics are 2, −2
and 0. The table shows the number of edges used more than
twice. The locked variant coincided with the attribute-aware
one on these inputs.

| Solid | Target | Grid | Position | Attributes | Relaxed |
|---|---:|---:|---:|---:|---:|
| Rock | 5,338 | 137 | 4 | 1 | 1 |
| Rock | 992 | 48 | 1 | 0 | 0 |
| Barrier | 6,066 | 77 | 1 | 0 | 0 |
| Barrier | 1,060 | 49 | 3 | 6 | 9 |
| Tyre | 2,800 | 0 | 0 | 0 | 0 |
| Tyre | 1,288 | 69 | 0 | 0 | 0 |

Counts of zero do not establish manifoldness. For example
the grid tyre at 2,800 has no such edge and Euler characteristic
−8. The issue here is the contract for an optional closed
visual surface. A general rendering simplifier can legitimately
trade connectivity for quality or speed.

## Candidate for closed visual surfaces

There is a specific remaining gap. Try a native contraction
that can provide indexed levels of a closed oriented surface,
preserve its combinatorial topology after exact position
welding, and retain the original attributes. Require positive
area, two opposite uses of every undirected edge, no duplicate
triangle and a single cycle around each vertex in the input.
Decline malformed, pinched, open and inconsistent inputs. Keep
the existing general and aggregate mechanisms.

[Progressive mesh texture mapping](https://hhoppe.com/tmpm.pdf)
tracks distinct representations of a vertex at discontinuities.
Use the two incident faces of a proposed edge to pair raw
indices across the edge. For each occurrence of the removed
point there must be a unique compatible destination on its
own side of the discontinuity. Reject unmatched occurrences
and many-to-one mergers across a seam. Reuse original indices
exactly. Compare optional UV orientation checks. Retain the
position and attribute control from meshoptimizer. Also try
regularised triangles and selective locks before judging
whether native contraction adds value.

For each directed collapse require the common neighbour
condition and exclude a common opposite edge in the two
links, including the tetrahedron. Check the orientation of
surviving faces, following the [bounded normal change
filter](https://doc.cgal.org/6.2/Surface_mesh_simplification/classCGAL_1_1Surface__mesh__simplification_1_1Bounded__normal__change__filter.html).
Local tests do not exclude distant self-intersection. Measure
Euler characteristic, opposite edge uses and vertex links
again independently at every output. Never fill a missed
budget with an invalid mesh.

Try endpoint placement with accumulated face-plane quadrics.
Evaluate costs relative to the retained point, to avoid large
absolute coordinate products on a translated mesh. Compare
area weights and regularisation by edge length. Use stable
ties and preserve source triangle order. Produce all requested
levels from one contraction sequence, retaining the option to
select them independently when rendering. Include build time,
remaining error and memory. Seek the six target counts with
no lost components, boundary, inverted UV or invalid link on
the closed solids. Reject a policy which simply saves storage
at a severe loss of visual fidelity.

## Stronger controls and the first native results

Repeat the five unresolved barrier comparisons with up to
262,144 splits. Their upper endpoints in the order of the
first table reach 5.41, 6.77, 6.77, 6.77 and 5.53 mm. All
now have a gap below one millimetre. Use the same larger
allowance when required by the extra controls.

In addition to the six earlier settings, use `Regularize`
with positions, with attributes, and with attributes plus
a lock on every copy of a split position. Try the same split
locks without regularisation. Count position keys exactly,
including equality of the two signs of zero. Measure duplicate
faces independently of winding, signed edge balance, vertex
link degree and connectivity, component count and Euler
characteristic. The original rock, barrier and tyre have one
component each. Every edge has two opposite uses, every
vertex has one cycle and all triangles have nonzero area in
space and UV.

| Upper endpoint, mm | Rock M | Rock L | Barrier M | Barrier L | Tyre M | Tyre L |
|---|---:|---:|---:|---:|---:|---:|
| Position, regularised | 3.51 | 4.93 | 8.91 | 22.94 | 3.31 | 5.79 |
| Attributes, regularised | 3.38 | 6.10 | 10.02 | 23.11 | 2.58 | 6.53 |
| Split locks | 3.06 | 26.88 | 7.33 | 397.87* | 1.16 | 30.41 |
| Split locks, regularised | 3.38 | 21.08 | 10.82 | 54.61* | 3.46 | 30.17 |

Regularised attributes pass the geometric topology checks
in five cases. On the coarse barrier there are ten multiply
covered edges and sixteen invalid vertex links. Every tested
meshoptimizer setting has multiply covered edges there,
including the split locks which retain 1,206 and 1,222 faces.
This finding concerns this version, these inputs and the
stated constraints. Many uses of mesh simplification do not
require a closed oriented manifold.

For the native prototype use the sum of squared distances to
incident face planes, weighted by 1, the square root of the
doubled area or the doubled area. Compare summation and
division by total weight, optionally adding a small multiple
of squared edge length to the mean. Retain the orientation
test against both the current face and its original normal.
An independent checker receives original face numbers as
well as the resulting indices. Compare each surviving UV
triangle with its own source, including where the same
position has separate texture coordinates. Disabling the
UV test in the first square-root run gave 6 and 2 inversions
on the rock, 6 and 1 on the barrier, and none on the tyre.
Keep the test enabled when the first UV set is available.

### Appearance check, planned before choosing the cost

Compare the original and both reductions of each solid from
a dozen directions using the actual position, normal, UV,
vertex colour where present, and the diffuse, tangent-space
normal and packed material pictures. The indexed controls
only replace the indices. Include the current grid with its
usual attributes and a separate control that restores its
tangents. Use the same Bevy rendering path, transforms and
light at each angle. Hold the full-detail frame as reference.
Resolve the linear colours to smaller footprints as well.
Inspect the occupied area, the remaining colour error on the
surface, and the change in successive views. A good surface
bound can hide an error in material coordinates. Distinguish
rendered error from cost to prepare the levels.

### Reducing priority queue work

A full directed queue in the first prototype temporarily
holds a six-figure number of candidates for a mesh with
only 23,822 faces. Most entries expire. Compare the
[libigl edge queue](https://libigl.github.io/libigl/tutorial/#mesh-decimation)
and the [OpenMesh choice per vertex](https://www.graphics.rwth-aachen.de/media/openflipper_static/Documentation/latest/DecimaterT__impl_8hh_source.html).
The former can update a set of affected edges. The latter
searches the one-ring for a preferred target. Both are useful
controls for the preparation cost. Avoid stale references
without depending on pointer stability or hash iteration
order.

Try a priority for the cheaper direction of each edge and
queue the reverse only on failure. Also try retaining only
the best outgoing candidate from each point. Reconsider
changed costs when absorbing a neighbour. Validate topology,
orientation and seam constraints at the time of contraction
in either case. Compare peak requested bytes and thread time
on both levels together. Aim to save at least 15% of each
relative to the full directed queue. Check whether outputs
agree as well, since refreshing previously invalid edges
at different times can change subsequent choices. Include
the cost of attempting an unattainable target, and check
sensitivity to high degree and equal costs.

### What the first pictures show

The current grid generates tangents when the input has them.
Use it with input tangents as the production control. The
additional case without tangents is an ablation. Check the
bytes of positions, normals, UVs, optional colours, indices
and generated tangents against the buffers used for rendering.

On Iris Xe, render both levels of the three solids from twelve
angles to 384² linear-filtered, single-sample views, then take
eight adjacent views with a yaw increment of 0.015 radians.
Use the actual JPEG textures, including the normal map, and
the glTF factors, a fixed directional light, a contrasting
background and no tone curve. Use the same camera for all
treatments, set from the bounding sphere of the original.
Read back sRGB bytes. Verify all repeated first views. The
first diagnostic blank was black before the camera had been
positioned. Discard its counts. Set the projection before
warm-up and require a uniform blank of (229, 18, 201) before
measurement. The fifteen initial model pictures repeated
exactly.

Resolve linear RGB and coverage in 4×4 and 16×16 squares
for a second and third footprint. These are area averages,
not simulations of the runtime sampler at lower resolution.
Measure the sum of absolute coverage differences per occupied
reference pixel, in percent. RGB is the square root of the
mean linear squared error, multiplied by 100. Include the
background, normalise by the number of reference hits, and
give each of the 72 stills equal weight. For motion, use the
difference between successive errors over the 42 steps.
A separate measure inside fully occupied pixels helps to
identify colour changes apart from the silhouette.

| Method | Coverage at 384 | RGB at 384 | Interior at 384 | Motion at 384 | RGB at 96 | RGB at 24 |
|---|---:|---:|---:|---:|---:|---:|
| Grid without tangents | 2.436 | 14.752 | 12.388 | 11.786 | 10.386 | 6.119 |
| Current grid | 2.436 | 14.316 | 11.863 | 12.214 | 9.560 | 5.501 |
| Position | 0.451 | 9.648 | 8.995 | 8.761 | 6.467 | 4.365 |
| Attributes | 0.704 | 9.078 | 7.984 | 9.106 | 5.233 | 2.987 |
| Attributes, regularised | 0.795 | 9.539 | 8.338 | 9.689 | 5.496 | 3.086 |
| Update | 0.621 | 8.291 | 7.222 | 8.645 | 4.471 | 2.421 |
| Uniform mean | 0.472 | 9.050 | 8.326 | 8.475 | 5.703 | 3.578 |
| Square-root mean, 0.0001 | 0.428 | 8.720 | 8.033 | 8.229 | 5.452 | 3.365 |
| Uniform sum, 0.0001 | 0.484 | 9.122 | 8.377 | 8.593 | 5.776 | 3.682 |
| Square-root mean, 0.001 | 0.477 | 8.906 | 8.159 | 8.403 | 5.542 | 3.434 |

The four native rows use the full directed queue. The numbers
after the weights are coefficients of squared edge length
in the mean. Sum mode multiplies this score by the total
weight. The square-root mean with coefficient 0.0001 improves
on the production grid in 71, 69 and 68 of the 72 stills,
respectively. It still loses to the indexed attribute control
at 96 and 24. Vertex updates improve colour further and
require a distinct attribute buffer.

### Attribute cost to compare next

[Garland and Heckbert](https://publications.ri.cmu.edu/storage/publications/pub_files/pub2/garland_michael_1998_1/garland_michael_1998_1.pdf)
extend the geometry space with attributes.
[Hoppe](https://hhoppe.com/newqem.pdf) instead measures
departures from scalar fields interpolated on each face
and accounts for discontinuities. [Hoppe and Marschner](https://graphics.stanford.edu/~srm/publications/MSR00-qem-abstract.html)
exploit the sparse structure of the metric. Reuse these
ideas with existing endpoints. No new attribute value has
to be solved for.

Compare adding residuals for both texture coordinates.
Accumulate the positional coefficients once for each welded
point and keep the terms involving the two texture coordinates
separate per raw vertex. A collapse must transport each
side into its own destination. Use a length scale from the
ratio of total geometric and texture area. Check whether
steep or nearly singular gradients need less weight. Retain
the original topology, orientation and index checks. Compare
against zero attribute cost, the existing attribute-aware
library, and the vertex-update option. Aim to reduce small
footprint colour error without losing the coverage advantage
or increasing maximum deviation to the grid value. Measure
memory and preparation time. Keep a separate set of assets
for a check after deciding the cost. Include rejection and
missed budgets in that report.

### Texture gradients and normals

Use the single-candidate-per-source queue for this check.
For one texture coordinate with an affine field on a face,
the residual when shifting an endpoint is the actual change
in that coordinate less the face gradient dotted with the
movement. The squared residual contributes a spatial quadric
and terms per raw vertex. Shift their origins on contraction.
Scale UV by a coefficient times the square root of the ratio
of total world area to total absolute texture area. In the
limited case scale down the weight when the sum of squared
scaled gradients exceeds 0.25.

| UV coefficient | Coverage at 384 | RGB at 384 | Motion at 384 | RGB at 96 | RGB at 24 |
|---|---:|---:|---:|---:|---:|
| 0 | 0.427 | 8.749 | 8.269 | 5.491 | 3.401 |
| 0.125 | 0.439 | 8.768 | 8.267 | 5.492 | 3.381 |
| 0.25 | 0.451 | 8.807 | 8.298 | 5.512 | 3.375 |
| 0.5 | 0.466 | 8.860 | 8.354 | 5.519 | 3.308 |
| 1 | 0.463 | 8.925 | 8.375 | 5.573 | 3.387 |
| 2 | 0.507 | 9.417 | 8.630 | 6.099 | 3.995 |
| 0.5, limited | 0.444 | 8.817 | 8.350 | 5.508 | 3.327 |

Texture gradients alone add storage and arithmetic, with
little improvement even on the smallest footprint. Before
retaining that complexity, try three normal components using
the same scalar-field method with and without UV terms. Use
a fraction of the largest side of the bounding box as the
length scale for a unit change. Also try the much simpler
addition of a tangent plane through each corner with that
corner's shading normal. It has no terms per discontinuity.
Compare against the previous screen errors and the same
two-sided deviation check. Use original vertex normals,
without deriving them from a different mesh. Preserve the
UV orientation check independently of the cost.

### Cost and stress checks

Measure the three queues without the diagnostic face-number
lists. Take the median of fifteen rotations after one warm-up,
summing thread CPU time for the three source buffers. Count
peak live bytes requested from the allocator in a single call,
excluding the input. Request both levels at once. Check every
index byte against the corresponding run with face numbers.

| Queue | Rock ms | Barrier ms | Tyre ms | Total ms | Peak MB |
|---|---:|---:|---:|---:|---:|
| Directed | 87.97 | 194.76 | 8.91 | 291.90 | 7.75 |
| Cheaper direction first | 77.13 | 177.43 | 7.77 | 263.14 | 6.56 |
| Per source point | 74.82 | 168.46 | 7.04 | 246.08 | 4.12 |

For context the current grid with tangents took 158.08 ms
and 3.52 MB. Without tangents it took 18.53 ms and 1.10 MB.
The installed WebAssembly build of meshoptimizer, called from
Node, took 152.88 ms with positions and 256.23 ms with the
attributes. These controls ran separately. CPU frequency
and host load varied. The reduction is for preparation.

With the single candidate per source, test an adversarial
high-valence surface. Use bipyramids, first with a continuous
ring, then with one vertex per face corner, as on flat-shaded
geometry. Include a target below four triangles, so a valid
component must stop short. Also try planar patches and a
regular closed ring with a hole. Recheck all results and
exercise exact ties.

A point with more than two distinct raw vertex indices
cannot be removed under the two-sided mapping rule. Check
whether detecting this when choosing its outgoing candidate
saves repeated full traversals of a split fan. Reconsider
the point after any local change. Avoid changing the timing
of other queue rebuilds without checking the results. Reuse
the same plane at the three corners of an original face.
Compare costs against the per-source queue above. Require
no new failed budgets, orientation defects or image changes
on the six controls. Avoid adding a degree limit to the
surface contract.

### Split fans and geometric error

A rejected collapse can otherwise lead to a separate walk
of the fan for every neighbour in turn. On the first retry,
look for a third distinct raw index. If found, stop trying
to remove this point until the neighbourhood changes. Direct
the two sides of the edge as before. The same point can
still be a destination. The index buffers for the six
solid reductions remain byte-identical.

Use a circular ring of radius one, a pole at unit height on
either side and the same triangle order in both runs. Request
half the faces, then four, then two. Median thread CPU time
in milliseconds from three initial and five revised calls
includes rejecting the last budget.

| Faces at each pole | Shared before | Shared after | Split before | Split after |
|---|---:|---:|---:|---:|
| 64 | 0.32 | 0.32 | 0.90 | 0.17 |
| 256 | 1.25 | 1.33 | 10.58 | 0.61 |
| 1,024 | 6.22 | 6.49 | 163.57 | 2.59 |
| 4,096 | 43.04 | 42.61 | 2,793.04 | 12.40 |

Shared inputs reach the first two levels, with the same
indices before and after the shortcut. With distinct indices
at every corner the first budget is infeasible. A fast
refusal matters when preparing a library. The test does not
imply linear cost for arbitrary fans.

Recheck the symmetric surface interval with a gap of 0.25 mm
or less, allowing 262,144 splits. All entries below are upper
endpoints in millimetres. Use the same positions and original
face counts for every comparison.

| Method | Rock M | Rock L | Barrier M | Barrier L | Tyre M | Tyre L |
|---|---:|---:|---:|---:|---:|---:|
| Current grid | 3.313 | 10.083 | 25.108 | 75.918 | 6.890 | 15.500 |
| Position | 1.937 | 3.386 | 4.859 | 14.562 | 0.417 | 6.486 |
| Attributes | 2.311 | 5.091 | 6.022 | 17.012 | 0.417 | 5.035 |
| Update | 2.391 | 4.760 | 5.099 | 14.797 | 0.487 | 5.003 |
| Per source point | 2.104 | 3.684 | 5.205 | 16.054 | 0.417 | 3.666 |

The median per-case ratio of the last row to the grid is
0.224. Even comparing upper endpoints with the grid's lower
endpoints, the largest ratio is 0.677. The position-only
library control often has tighter geometry. Check topology
and appearance separately.

### When the indices save storage

Use 32-bit local indices as in the shared GPU upload.
Count three position floats, three normal floats, four
tangent floats and two texture floats, plus four colour
floats for the rock. This gives 64, 48 and 48 bytes per
vertex. Count submitted rows including unused grid cells.
The comparison excludes texture images, alignment,
descriptors and any extra copies a consumer keeps.

| Solid | Original rows | Grid M / L rows | Referenced M / L rows | Extra grid bytes | Extra index bytes |
|---|---:|---:|---:|---:|---:|
| Rock | 7,914 | 2,608 / 481 | 2,984 / 632 | 273,656 | 75,960 |
| Barrier | 12,499 | 3,003 / 517 | 3,370 / 663 | 254,472 | 85,512 |
| Tyre | 2,090 | 1,392 / 574 | 2,050 / 990 | 143,424 | 49,056 |

With the original buffers resident, the two extra levels
need 210,528 bytes compared with 671,552, a 68.7% saving.
All levels together need 1,915,848 compared with 2,376,872,
a 19.4% saving. If only the reduced levels are needed, packing
each independently with its referenced vertices would take
781,456 bytes. The grid uses fewer vertices in that setting.
This is a layout calculation. The separate Bevy meshes in
the appearance check do not themselves share a GPU buffer.

### Normal fields

The twenty normal settings all passed the topology and
orientation checks. Below, plane means a second plane at
the corner with the shading normal, and field is the
interpolated-attribute approach described above. Include
six strengths for each, six field and UV combinations and
two limited cases. The table shows selected rows.

| Setting | Coverage at 384 | RGB at 384 | Motion at 384 | RGB at 96 | RGB at 24 |
|---|---:|---:|---:|---:|---:|
| Geometry | 0.427 | 8.749 | 8.269 | 5.491 | 3.401 |
| Plane 1 | 0.445 | 8.785 | 8.331 | 5.459 | 3.390 |
| Plane 4 | 0.437 | 8.755 | 8.343 | 5.383 | 3.295 |
| Field 0.01 | 0.538 | 8.618 | 8.786 | 5.084 | 2.993 |
| Field 0.025 | 0.679 | 8.923 | 8.992 | 5.039 | 2.885 |
| Field 0.05 | 0.756 | 9.063 | 9.217 | 4.984 | 2.732 |
| Field 0.1 with UV 0.5, limited | 0.928 | 9.263 | 9.623 | 4.999 | 2.532 |

The normal field improves small-footprint colour in some
cases but loses silhouette and motion accuracy. Before
choosing the simpler geometry cost, check a cheaper way of
favouring a stable shading normal. The Melax-style reduction
in [three.js r185](https://github.com/mrdoob/three.js/blob/r185/examples/jsm/modifiers/SimplifyModifier.js)
combines length with a local change of direction measured
from face normals. In the endpoint setting, try penalising
the squared difference between two local directions in
addition to the plane error. Compare original shading
normals and original face normals averaged at each point.
As a control without auxiliary data, also try the distance
between the two accumulated, weight-normalised quadric
matrices. These contain the second moments of the original
face normals. A change at a seam should not require sharing
the actual shading attributes across it.

Compare scaling by the edge length and by the largest
original box extent. Aim to match the indexed attribute
control on the smaller pictures (5.233 and 2.987) while
retaining at least its silhouette and motion quality at
384, preferably closer to the geometry-only results. If
there is no convincing joint gain, prefer the simpler
geometry cost. Freeze the choice before examining the
other primitives.

### Choice before the remaining models

Try 48 settings. Use unit shading normals or unit face
normals with square-root weights, area-weighted face normals,
or the second moment. For the first three, compare the
squared difference of the two normalised sums. For the last,
take half the squared Frobenius norm of the difference
between A₁/w₁ and A₂/w₂ where A is the accumulated quadratic
part and w is the sum of plane weights. This equals the
squared sine of the angle for two single planes. It remains
defined for an exactly cancelling pair of normals. Multiply
by the squared edge length and a factor in 0.001, 0.003,
0.01, 0.03, 0.1, 0.3. As a control use the squared box
extent times the square of a scale in 0.001, 0.0025, 0.005,
0.01, 0.02, 0.04. All 288 outputs passed the independent
topology and orientation checks.

| Direction cost | Coverage at 384 | RGB at 384 | Motion at 384 | RGB at 96 | RGB at 24 |
|---|---:|---:|---:|---:|---:|
| Indexed attribute reference | 0.704 | 9.078 | 9.106 | 5.233 | 2.987 |
| No direction cost | 0.427 | 8.749 | 8.269 | 5.491 | 3.401 |
| Area, box 0.005 | 0.470 | 8.509 | 8.406 | 5.009 | 2.991 |
| Face, edge 0.3 | 0.509 | 8.549 | 8.554 | 5.066 | 2.914 |
| Shading, edge 0.3 | 0.494 | 8.410 | 8.332 | 4.892 | 2.858 |
| Moment, edge 0.1 | 0.464 | 8.507 | 8.691 | 5.018 | 2.906 |
| Moment, edge 0.3 | 0.470 | 8.423 | 8.452 | 4.904 | 2.829 |

Select the last row. It needs no new data per point and
no shading input. It has the lowest maximum ratio to the
indexed attribute control across the five columns among
the tested fixed-index treatments. Keep the 0.0001 length
term for flat regions. The index lists from the library
implementation match the measured lists byte for byte.
Relative to the grid, colour error improves on 71, 70
and 70 of 72 stills. Relative to the simpler plane cost,
we give up some coverage and motion accuracy. The update
control still has lower average RGB error at all three
sizes. These three objects selected the cost. The numbers
do not establish a general advantage on other models.

With a 0.25 mm interval the final upper endpoints are 1.639,
4.158, 4.968, 19.867, 0.417 and 6.479 mm in the same order
as above. The coarse tyre and barrier lose geometric accuracy
against the simpler plane cost. Every upper endpoint is
below 53% of the corresponding grid lower endpoint. The
final referenced vertex counts are 3,019, 654, 3,373, 673,
2,050 and 971. With the full source present the byte totals
in the storage comparison are unchanged.

For the remaining models, take the other local rock and
the modular kits from the [aggregate inventory](25-aggregate-levels.md).
Use every indexed primitive with UVs and 40 to 60,000 faces.
Ask for half and one fifth of the input count, rounded down.
Keep the selected cost and method fixed. Check every
accepted reduction against its original faces. Report the
scope of the closed-surface contract explicitly.

### Independent checks and remaining cost

The remaining set has 398 primitives and 544,997 faces.
An independent JavaScript walk of exact positions finds
386 inputs with a boundary. Six also have a zero-area face,
and four have a multiply used edge. All 386 are rejected.
Twelve inputs are valid closed surfaces. Seven fence parts
and the rock reach both budgets. Four apartment parts reach
neither, as with both installed controls. The 16 successful
reductions have 9,824 and 3,924 faces at the two levels in
total. Their source lists have 19,648 faces. Each matches
the face-tracing build byte for byte. All 16 pass the link,
edge, orientation, component, Euler and seam checks. Both
library controls return the same counts, with 14 of 16
passing the closed topology and component checks in each
case. The controls supply no surviving face IDs for an
orientation comparison against original faces.

| Method | Median upper endpoint, mm | Largest upper endpoint, mm |
|---|---:|---:|
| Position | 3.288 | 21.545 |
| Attributes | 3.381 | 32.838 |
| Selected | 4.092 | 21.549 |

Each gap is at most 0.25 mm. Against the indexed attribute
control eight of the new intervals lie strictly below their
counterpart, five strictly above and three overlap. Against
position-only the counts are five, seven and four. These
assets show the limit of inferring geometric gains from
the initial three solids. A lower median geometric error
on new inputs is not established.

With the direction cost in the queue, repeat the comparison
for sixteen rotations after one warm-up. Give all queues
the same initial estimates for vertex and adjacency storage.
The directed queue takes 269.88 ms with a 6.98 MB peak,
the cheaper-direction queue 244.57 ms with 5.79 MB, and
the single-choice queue 231.48 ms with 4.12 MB. Removing
the direction term from that queue gives 207.83 ms.
The time saving against directed is 14.2%, short of the
15% objective. Try retaining the priority of the current
choice beside the target index, as only the incident
directions of the surviving endpoint change their cost.
Require the same results, compare against the uncached
choice and include the extra bytes per point.

The retained cost adds eight bytes per point. After another
warm-up and twenty rotations, the four medians were 262.29 ms
directed, 238.47 ms cheaper-direction, 229.47 ms per source
and 220.90 ms per source with cached cost. The latter saves
15.8% of thread time against directed with 4.22 MB peak
against 6.98 MB. Against uncached it wins 16 of 20 rotations.
The extra 95,304 bytes of peak storage correspond to the
largest initial point reservation. Keep the cached priority.
Rechecking all 398 inputs gives the same acceptance decisions
and identical output indices. The library call for this
collection took 244.5 ms of thread time on a separate pass.

The four closed apartment pieces can reduce to 80% of their
face counts, one to 70%. Ignoring UV orientation alone
does not let them halve the counts. In a diagnostic that
also removes the attribute splits, all four reach 20%.
This would discard visible discontinuities. It is not a
fallback. Keep the original data when the contract fails.

## Outcome

Expose `VisualSurface::closed_levels` on the existing
`osage-objects` profile feature. It works during preparation
and adds no renderer dependency. The caller must handle
invalid inputs and a short prefix of successful levels
separately. Check the resulting [surface interval](32-surface-distance.md)
and material appearance. Topological checks do not exclude
distant self-intersections. The existing grid and foliage
defaults stay as they are.

Measurements used the local Iris Xe laptop, 28 December
2026. Local tables and raw receipts are under
`bench/out/indexed-reduction-20261228/`. The final rows
are `qm6e` in the direction comparisons. The independent
checks use the original vertex and triangle arrays of
the repository's installed assets. No additional asset
or runtime dependency is needed.
