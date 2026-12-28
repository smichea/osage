<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 37 — Can neighbouring pieces be reduced independently?

## Question before implementation

28 December 2026. R8. Of the 398 additional primitives
in [the closed-surface comparison](33-indexed-reduction.md#independent-checks-and-remaining-cost),
386 have open edges. Many are small parts of larger
structures. Independent levels for adjacent pieces must
not open new cracks, move texture seams or make interior
links non-manifold. A connected component can disappear
even if a triangle counter reaches its goal. Measure the
opportunity first.

- The strongest direct fixed-sample comparison here is
  [meshoptimizer](https://github.com/zeux/meshoptimizer/blob/master/js/README.md)
  with `LockBorder` and the attribute settings of the
  previous comparison. Also try the position-only version
  with the same locks. Hold the original index space and
  prevent discretionary component removal. Check what
  the resulting surfaces retain independently of return
  status and error score.
- [CGAL surface mesh simplification](https://doc.cgal.org/latest/Surface_mesh_simplification/index.html)
  supports oriented two-manifolds with boundary. Marking
  edges as constrained and using [constrained placement](https://doc.cgal.org/latest/Surface_mesh_simplification/classCGAL_1_1Surface__mesh__simplification_1_1Constrained__placement.html)
  retains a common endpoint on adjacent contractions.
  This motivates comparing a frozen neighbourhood with
  allowing an interior sample to contract onto a fixed
  border vertex.
- [Dey et al.](https://graphics.stanford.edu/courses/cs448b-00-winter/papers/dey_edge_contract.pdf)
  give local criteria for topology-preserving contractions.
  Check both vertex and edge links. A used interior point
  must have one cycle of incident faces. An open one must
  have one path. A bow tie fails even with no overfull
  edge. Never remove a boundary sample or contract two
  boundary samples together. Match the oriented boundary
  edges with the original corner numbers. Mere proximity
  of the output to the boundary is insufficient.
- [The existing reducer](33-indexed-reduction.md#outcome)
  has split-attribute and orientation safeguards but
  rejects any open piece. Preserve its contract, queue
  order on closed inputs and acceptance of locked seams.
  A geometry-only reduction cannot prove absence of
  intersections with distant triangles or other objects.

Use the same 398 local static primitives with coordinates,
normals and UVs from the earlier comparison. Separate
invalid inputs from valid surfaces where the border alone
prevents an interior contraction. Count reachable half
and fifth triangle budgets and measure the aggregate
number of triangles retained with fallback. A contraction
of one interior sample removes exactly two faces. Record
the lower bound implied by that restriction before trying
a new queue. Compare with the library controls, record
geometric deviation on feasible examples, and include
validation, CPU and peak allocations. Use independent
checks on all outputs for incident fans, components, Euler
characteristic and directed boundary edges. For candidates
with face ancestry, check source-relative normal and UV
orientation. Add synthetic adjacent pieces, holes and
invalid examples.

Retain a new opt-in mechanism only if the independent
checks pass and it gives meaningful usable reduction
on this set or on an independently measured class of open
surfaces. Keep all existing defaults, simulation and
contacts. An empty or partial result must be explicit.
A negative result is useful for distinguishing pieces
that need a common reduction or a different representation.

## Available contractions and reference outputs

Use the 15 fence, 212 factory and 143 apartment primitives
that pass an independent open-surface check. The three
groups contain 81,904, 168,400 and 260,753 faces. Of the
386 with an open edge, sixteen fail input checks. Six
have zero-area triangles, ten have edges with excessive
incidence or collapsed corners, four have orientation
disagreements and twelve fail a fan check. Categories
overlap. The original closed twelve remain controls.

There are 56,643 locked border positions among 285,374
welded positions on the 370 valid pieces. Sixteen pieces
have no interior position. Comparing the triangle bound
after eliminating every interior position to the requested
budget leaves at most 341 possible halves and 239 possible
fifths. Disconnected components, links, seams and geometric
constraints can all reduce these numbers.

Use local meshoptimizer 1.1.1 with the two settings above.
Every surviving border must have the same directed pair
of original corner indices. Validate manifold fans, positive
face area, no duplicate faces and the component signature
of every piece independently. A collapsed triangle means
zero 3D area, even if its three indices differ. Original
UVs may be singular, so report those separately. The
controls supply no face ancestry for checking orientation
against an original face.

| Control | Limit | Hit | Also passed | Saved triangles with original on failure |
|---|---|---:|---:|---:|
| Attributes | Half | 156 | 92 | 104,044 |
| Positions | Half | 159 | 101 | 123,266 |
| Attributes | Fifth | 84 | 63 | 167,452 |
| Positions | Fifth | 84 | 67 | 189,236 |

The reference can meet a count while retaining a perfectly
collinear triangle. Of 156 half-size attribute outputs, 60
have one or more flat faces. There is substantial opportunity
even under the stricter checks. Aim to exceed the number of
verified halves and fifths and report the saved triangles
on the same inputs. Count an entire original on failure.
A second comparison should allow retaining a verified
half when the fifth is unavailable.

### Candidate constraints

Compare excluding all contacts with fixed vertices against
allowing them as destinations. For each boundary path, keep
the predecessor and the two raw indices of its incoming
edge. Include the missing neighbour of an open fan in the
link check. Validate the two possible new boundary edges
of a changed face against the recorded raw corners. Keep
original limits and mappings on closed inputs. Reject a
premature end or a second link component on an open input.
Explicitly handle a queue exhausted by the last interior
contraction.

### First result and stronger controls to check

Allowing interior points to contract onto a fixed point
meets 163 halves and 89 fifths. Excluding such edges meets
161 and 89. All of these pass the independent checks.
Run the two library controls again with `Regularize`, which
favours more regular triangles and may reduce collinear
output. Also try `Permissive` on the attribute control and
combine it with regularisation. The installed binding
exposes both flags. This relaxes internal seam constraints.
Continue to require the same directed corners at open
edges and preserve components. Report the relaxed control
separately. Compare the union of successes across controls,
as an authoring tool can try more than one setting.
Do not enable pruning, which can deliberately delete
components.

Measure symmetric surface deviation on successful pairs
with a 0.25 mm target gap and up to 262,144 splits. Count
any unresolved intervals. Compare the methods on common
primitive and level pairs, with each algorithm's own count
under that limit. Inspect the tails before choosing whether
to include fixed endpoints. Keep geometric quality and
usable budgets as distinct tests.

### Planar and creased surfaces

On the first pairs, the strict library controls often
preserve coplanar faces within the measurement tolerance,
while the solid ranking can replace the same faces with
millimetres of deviation. Its cost includes 0.0001 times
squared edge length even on exact planes. The normal term
can charge 0.3 times squared edge length when the points
have very different incident plane distributions. A point
can lie on a crease without moving any of its neighbouring
planes when it absorbs an interior point.

Use [Garland and Heckbert's plane metric](https://www.cs.cmu.edu/~garland/quadrics/quadrics.html)
as the alternative, retaining the existing square-root area
weight, endpoint-only placement and all validity checks.
Try the normalised plane cost alone with a small length
term of 10⁻¹⁰ to order near-ties. Compare capping the normal
term at three times the mean squared plane distance, and
leaving the normal term unchanged with only the smaller
length term. Reuse the initial ranking unchanged when all
components are closed.

Measure verified yield, p50, p95 and worst upper endpoint,
and savings below explicit geometric tolerances. Treat the
factory pieces as development inputs and report apartments
and fence separately as checks on transfer. The earlier
measurements have already exposed these assets. They are
not a blind evaluation. Close plane agreement does not
guarantee matching the original texture or light response.

### Matched views, before choosing a variant

Take the intersection of exact check successes for the four
strict library controls and the four native rankings
(initial, plane, capped, short). For each source family
and each budget, sort by original face count and then
identifier. Take the smallest, the middle at index floor(n/2)
and the largest. This gives eighteen component and limit
pairs. Use their actual vertex attributes with the local
material colour, tangent-space normal and metallic and
roughness textures. Compute tangents once on the original
connectivity. Keep the same rows for the smaller lists.

Use the twelve directions and the short camera sweep of the
[closed comparison](33-indexed-reduction.md#what-the-first-pictures-show).
Match framing to the original. Draw off screen on the local
Iris Xe, compare a repeated pose, mask difference and linear
RGB against each original at 384 pixels and after area
reduction to 96 and 24. Sum squared errors and covered area
before division so that grazing views keep their weight.
The study covers individual components under a fixed light.
It cannot measure seams that rely on the depth and material
of another piece or prove the quality of a complete scene.

### Partial results before the image comparison

Across the 370 valid pieces, the union of the four strict library
settings reached 138 checked halves and 83 fifths. Keeping a verified
half when the fifth failed saved 296,350 triangles. Including the
two permissive settings raised the counts to 222 and 123, with
324,874 saved. These unions require trying multiple settings.

In the isolated prototype, ranking by the plane metric with a
1e-10 squared-length tie breaker yielded 166 checked halves and
89 fifths, saving 310,676 triangles with the same fallback. The
median, p95 and maximum symmetric deviation upper bounds were
0.2501, 19.6271 and 40.7616 mm over those 255 outputs. Two intervals
still exceeded the target width at the split limit. Requiring an
upper bound of 1 mm reduced the savings to 227,790 triangles.

The matched image comparison above is still pending. The prototype
remains experimental. The shared reduction API still accepts closed
surfaces only.
