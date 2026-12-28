<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Bloodshot geometry, animation and interchange

28 December 2026. Source review of [Bloodshot e5b9d61e](https://github.com/anomalyco/bloodshot/commit/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290)
under its [MIT licence](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/LICENSE). This note distinguishes upstream
source and test assertions, local observations and proposed experiments.
No Bloodshot binary or test was run. The separate [Blood language
experiment](21-blood.md) concerns implementation portability. Every test
below can start in Osage's existing languages.

**Recommendation.** Start with a surface of revolution. The current
Osage example already has a measurable texture distortion even if the
profile and triangle count stay fixed. For trees, first test repeatable
poses on the existing skeleton, then evaluate an alternative generator
for branch structure. Keeping these changes separate lets us attribute
each effect.

## 1. Sample a visible state at a time

**Upstream evidence.** A [scene][scene] holds a timeline, a rig, a geometry
bank and shot boundaries. At each [evaluation][eval] the painter receives
a frame number, a nanosecond time and the viewport. It emits the draws
for that sample. The evaluator checks the deformation data against the
bank. A [mesh handle][instances] identifies stored data. Several draws
can use that data with different placements. Purity is the author's
contract. The type signature alone cannot establish repeatability.

Three mechanisms affect motion in the image.

| Mechanism | Reused data | What changes |
| --- | --- | --- |
| [Rigid motion][motion] | Local mesh | Placement at shutter open and close |
| [Sampled geometry][patch] | Rest topology and UVs | Per-vertex positions and normals at one or two times |
| [Temporal reconstruction][history] | Compatible earlier exposure records | The history window ends at cuts, resets and incompatible draws |

There is an important qualification to the [architecture overview][arch].
Its single final mesh restriction describes `Patch3D`. The current
[dynamic path][dynamic] allows multiple mesh slots, with one writer per
slot and additional instances sharing that pose. Both sampled paths
reject temporal reconstruction. The [history builder][history] carries
transforms and draw parameters, with up to twelve earlier exposures.
It cannot recover prior vertex streams from those records. The
[compatibility check][compatible] also compares lighting and material
state. A stationary surface can change colour because another object
changed. The [dynamic mesh tests][dynamic-tests] include comparing a
direct seek with a run through preceding frames.

**Derived cost.** The [sample buffer][payload] contains eight 32-bit
words per vertex per pose. For 100,000 vertices, two poses require
6.4 MB per sample, or 384 MB/s if rebuilt 60 times a second. These are
payload sizes before optional paint, headers, temporaries and any host
copies. Transfer bandwidth and frame rate still need measurement.

**Osage implication.** Keep three lifetimes separate. A world resolves a
visible state at an admitted tick. An asset computes a rest shape and a
presentation pose at a requested time. The renderer owns short-lived
history and may discard it. The [oak's local journal][oak] already resolves
cuts and seasons without a mesh. [Regional transfer][life] remains a design
proposal. A camera seek must never advance either one. For a live view,
invalidate affected temporal samples on a topology change. Replaying a
dozen past draws on demand would put a burst of scene work on a camera cut.

## 2. A profile is a useful first test for all generators

**Upstream evidence.** [Bloodshot's profile lathe][lathe] can parameterise
V by accumulated distance along a section. It can exclude horizontal
caps, split rings where normals need a crease and skip repeated points.
At a pole it omits the collapsed half of each sector. Adding a sharp
edge can therefore change the vertex count without changing the triangle
count. The [quad modeller][quad] also separates the control cage and
crease weights from subdivision and final triangulation.

**Local calculation.** The [Osage mixed scene][mixed] uses a five-point
post profile. [Three r187][three-lathe] assigns each of its four segments
one quarter of V. With one hypothetical 256-row texture over the
profile, the density is 64 divided by the segment length. The fixture
currently draws the post without a texture. These are predictions for
a UV probe, independent of the number of radial sectors.

| Segment from bottom | Length in metres | Current V, texels/m | Distance-based V, texels/m |
| --- | ---: | ---: | ---: |
| 1 | 0.3000 | 213.3 | 70.5 |
| 2 | 0.2193 | 291.8 | 70.5 |
| 3 | 2.9002 | 22.1 | 70.5 |
| 4 | 0.2119 | 302.0 | 70.5 |

The largest density is 13.69 times the smallest. Dividing 256 by
the total section length of 3.63137 m gives 70.50 texels/m throughout.
Only V changes in this comparison. Density around a taper still varies
with radius. A uniform V also gives up some sampling of the short lip.
Use a close view of that lip as a regression check.

The [Web estimate][lathe-osage] currently prices every ring and both
triangles per sector per interval. Its projected error is the radial
chord deficit. It cannot detect a UV or normal error. The native
[Shape::lathe][native-lathe] uses an adjacent-point tangent for the
profile normal. It has a separate buffer layout. A generator introducing
creases or pole handling must expose the actual topology cost before
the [shared planner][budget] selects a level. Preserve the existing
[scalar Rust generator][generator] contract for irregular levels and
failed builds. Only submit ordered, feasible alternatives to the Web
planner, which expects monotone costs.

**Other modelling options.** [Bloodshot's quadric simplifier][qem]
supports part boundaries and can stop above its target. A safe quote
for imported geometry needs the resulting count and measured
[deviation in metres][projected], even if the simplifier reports a low
quadric cost. [Sparse field meshing][sdf] first finds active blocks of
8³ cells, then extracts and merges them in a defined order. Osage's
[blended solids][sculpt] sample a dense grid. A sparse alternative
would need a conservative bound on how fast the field varies after
deformation. An underestimated bound can erase thin surfaces. Retain
dense sampling as a control wherever that bound is unknown.

## 3. Species, structure and persistent identity

**Upstream evidence.** The [five presets][species] cover oak, maple,
pine, birch and willow. Osage's [Web asset][habit] shares oak, birch
and willow and includes fir and beech. Comparing a pine with a fir as
one species would confound the study. The [growth pipeline][grow]
also accepts a skeleton directly, so branch growth and surface quality
can be evaluated independently.

1. A species supplies the main scaffold and an [envelope of target
   points][targets]. The oak favours an outer lobed crown. Willow adds
   hanging shoots at selected tips. The [colonisation pass][growth]
   assigns each still-active target to a nearby bud, drops captured
   targets and advances the attracted buds together. Persistence, bias
   and seeded variation influence direction.
2. Old bud positions stay fixed. Each site can retain its nearest bud
   and compare only against the newly added batch. A [spatial grid][grid]
   accelerates larger batches. Small batches use a scan. Surviving
   equal-distance ties favour the lower index. The [tests][bot-tests]
   include symmetric ties against a full scan and a 5,000-site case.
   That case checks connectivity and finite values, with no speed target.
3. [Pipe radii][pipe] are accumulated from terminal twigs upwards. Before
   clamping and the foot flare, a parent radius raised to the configured
   exponent equals the sum of child radii raised to that exponent.
   The child with most terminal tips continues the main chain. [Bark
   rings][rings] follow a transported frame on a spline. Base radius
   controls sector count. Fine twigs can use one axial step. The
   tessellation choice here has no camera input.
4. [Leaf placement][leaves] uses shoot eligibility, spacing, branch
   identifiers, ordinal positions and seeded angular variation. Leaf
   records coexist with expanded bark and foliage meshes. A [heat
   mask][mask] maps supplied values to scorch and retention. It has
   no memory of an earlier heat peak. The caller must retain damage
   if a cooling leaf must stay damaged.

**Osage implication.** An index or a dominant continuation can change
when a previous branch disappears. Bloodshot's [chain numbering][chain]
and downstream leaf seeds are suitable for reproducing the same full
input. They do not establish persistent identity under edits. Keep
[Osage's permanent slots][lineage] and world ID. Grow the canonical
skeleton independently of visual detail. Apply a cut to the admitted
structure before [selecting support paths][assembly]. A machine drawing
3% of the foliage must never recompute the trunk from 3% of its tips.
Moving or removing old buds also invalidates the nearest-bud shortcut.
Rebuild the affected assignments before using them again.

One material trade-off matters here. Bloodshot maps U proportionally
to local circumference and V to travelled distance along its sampled
curve [during extrusion][rings]. An arbitrary circumference need not
span an integer number of texture repeats. A seam and sampling-dependent
chord lengths deserve explicit checks. Osage's [stem chart][assembly]
locates a wound by turn and physical height, giving one complete
turn per chart. Keep that durable address even if the surface is remeshed.

**A close-up test.** A separate Bloodshot [trunk builder][scar] changes
the actual radius around a healed scar, located by distance along the
axis and an outward direction. This operation is separate from the
five-species growth path. Osage's [dated wound][wound] changes colour,
normal and roughness. To test geometric relief, derive a lip from that
same accepted event. Map its height to the rest curve before bending.
At grazing angles compare silhouette and shadows against a densely
tessellated control. Across the rear seam and at every level, measure
the displacement between the geometric lip and the mark in the chart.
Require alignment within one source texel and keep only residual fine
relief in the normal map where geometry already accounts for the slope.

For [inverse modelling][fit], treat a crown envelope as a candidate
species parameter and local cuts as individual hypotheses. Fit several
specimens jointly, reserve a second view of each for evaluation and
report competing seeds where hidden structure remains ambiguous.
The reviewed growth code constructs a tree from inputs. It provides
no evidence of uniquely recovering its history from a photograph.

## 4. Animate visible parts without changing their history

[Bloodshot's wind][wind] rotates rest edges relative to posed parents,
with the root fixed. Branch motion depends on radius, order and phase.
Bark follows bindings to adjacent nodes. A [leaf][flutter] follows a
node and adds local flutter. The function emits updated mesh arrays.
Its [loop calculation][loop] quantises frequencies to complete cycles.
The [wind tests][wind-tests] bound segment-length error and the mismatch
between loop endpoints. These are useful kinematic checks. They do not
validate wood stiffness or measured wind response.

For Osage, keep [instanced foliage and existing transition sets][transition].
Evaluate only admitted axes and bind both representations of a switching
shoot to the same parent pose. Derive phase from the full stable path.
The input to the upstream pose is binary32 seconds. At 2¹⁸ seconds the
next representable time is 31.25 ms away. For a long-running world,
reduce the integer clock to a bounded phase before conversion. An
optional local flutter term can disappear on a smaller machine while
attachment, cut time and object identity remain unchanged.

## 5. GLB is a snapshot with a specific interchange contract

**Import.** Bloodshot [stages the primitives][reader] before adding them
to the geometry bank. Matching accessor sets share storage, while
[placed primitives][placement] retain their own materials, node indices
and composed transforms. The reviewed reader expects [one buffer][buffer],
[dense accessors][accessors], triangle primitives and [opaque coverage][alpha].
It [rejects skinned nodes][skin] on the placement path. A separate
character workflow exists in the [architecture document][character].

**Export.** The [CLI][cli] evaluates a requested time. The [scene
writer][writer] visits ordinary instance records and uses the geometry
bank for the mesh. It can share accessors across [material variants][variants].
The reader accepts [rest-space coordinates][paint] alongside vertex
tint. This writer emits linear RGB for painted vertices, omitting
that extra coordinate in its [attribute list][variants]. A sampled
deformation also has a separate pose buffer. Choosing a time alone
does not establish that the exported vertices contain that pose.
Test a visibly bent branch before promising an animated snapshot.

**Osage implication.** The [compact exporter][export-osage] requires
`EXT_mesh_gpu_instancing` and uses per-instance `_COLOR_0`. The
[reviewed node schema][node] has no corresponding placement logic.
Use Osage's portable expansion first. The reader limits each accessor
to 16,777,216 elements, including indices. A single indexed triangle
primitive can therefore carry at most 5,592,405 triangles on this path.
Check the expanded crown before export. A successful parse alone
would miss a collapsed crown, a reversed tangent normal or a lost
material coordinate. Keep the editable recipe and admitted history
separate from any public snapshot.

## 6. Proposed experiments and decision criteria

These are proposed controls and targets. The measurements still need
to be made.

| Priority | Hold fixed | Compare and report |
| --- | --- | --- |
| 1. Profile | [Mixed scene][mixed], same device limits and camera, 8, 16, 32 and 64 sectors | Current V against distance-based V. Require density ratio ≤1.01 along non-flat spans, identical triangle and buffer counts, and no seam drift under retessellation. Inspect the rim under grazing light. Test crease splits separately with exact cost quotes. |
| 2. Pose | Same rest skeleton, history and wind, seeds 17, 42 and 1253 | Direct time queries against ordered playback and a reverse seek through a cut. Require unchanged surviving addresses, root drift below 1 µm and segment-length drift below 0.1 mm. Compare full per-vertex updates with axis transforms and instanced leaves. Report upload bytes, CPU time, frame p95/p99 and cut artefacts. |
| 3. Structure | Matched oak, birch and willow dimensions, common site sets for the two colonisation variants | Compare exhaustive versus incremental ownership at 500 and 5,000 sites. Require identical parent links and site winners for active sites. Record distance tests, generation time and peak memory. Separately compare silhouettes with the current asset at equal triangle counts against held-out observations. Without observations, report differences only. |
| 4. Snapshot | [Wounded birch fixture][glb-test], portable mesh, one static level | Compare a direct Three round trip with a future independent reader. Check placements, triangle counts, positions, UVs, per-vertex linear colours, six bark maps and relief orientation. Require explicit diagnostics for unsupported required extensions and any pose or attribute loss. |

All four experiments can be evaluated without replacing the renderer. Before any claim
of smooth play, repeat the same moving view on the relevant [hardware
tiers][pacing] with measured input latency and frame pacing.

[scene]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/stage/stage_specs.blood#L54-L93
[eval]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/stage/eval.blood#L67-L96
[instances]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/scene/scene3d.blood#L427-L434
[motion]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/scene/scene3d.blood#L478-L494
[patch]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/mesh/patch3d.blood#L1-L31
[history]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/host/ffi/history3d.blood#L1-L32
[arch]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/ARCHITECTURE.md#L306-L314
[dynamic]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/mesh/patch3d.blood#L135-L238
[compatible]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/mac/temporal_packet.h#L13-L42
[dynamic-tests]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/host/tests/pathtrace_dynmesh_tests.blood#L403-L437
[payload]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/mesh/patch3d.blood#L118-L133
[lathe]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/mesh/mesh3d_primitives.blood#L140-L281
[quad]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/mesh/quad_mesh.blood#L237-L262
[qem]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/mesh/decimate.blood#L618-L650
[sdf]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/sdf/sdf_grid.blood#L95-L183
[species]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/sim/organic/tree_species.blood#L10-L65
[grow]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/sim/organic/tree_species.blood#L592-L648
[targets]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/sim/organic/tree_species.blood#L480-L576
[growth]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/sim/organic/growth3d.blood#L454-L542
[grid]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/sim/organic/growth3d.blood#L317-L424
[bot-tests]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/sim/organic/botanical_tests.blood#L143-L262
[pipe]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/sim/organic/tree_pipe.blood#L169-L257
[rings]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/sim/organic/tree_pipe.blood#L357-L481
[leaves]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/sim/organic/tree_foliage.blood#L175-L280
[mask]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/sim/organic/tree_foliage.blood#L138-L161
[chain]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/sim/organic/tree_pipe.blood#L204-L249
[wind]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/sim/organic/tree_wind.blood#L99-L198
[flutter]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/sim/organic/tree_wind.blood#L199-L245
[loop]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/sim/organic/tree_wind.blood#L59-L73
[wind-tests]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/sim/organic/botanical_tests.blood#L604-L692
[reader]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/io/gltf3d.blood#L480-L528
[placement]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/io/gltf3d.blood#L578-L648
[buffer]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/io/gltf3d.blood#L451-L458
[accessors]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/io/gltf3d.blood#L316-L344
[alpha]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/io/gltf3d.blood#L203-L211
[skin]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/io/gltf3d.blood#L530-L547
[character]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/ARCHITECTURE.md#L74-L90
[cli]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/host/commands/cli.blood#L400-L409
[writer]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/io/glb_export.blood#L569-L636
[variants]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/io/glb_export.blood#L536-L550
[paint]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/io/gltf3d.blood#L427-L449
[node]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/io/gltf3d.blood#L110-L127
[oak]: ../knowledge/modules/procedural-oak.md
[life]: ../design/18-living-history.md
[scar]: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/sim/organic/growth3d.blood#L105-L175
[wound]: ../crates/osage-procedural/web/stem-surface.mjs
[fit]: ../knowledge/algorithms/procedural-fit.md
[mixed]: ../tools/asset-studio/trees/measure-detail.mjs
[lathe-osage]: ../crates/osage-procedural/web/lathe-detail.mjs
[native-lathe]: ../crates/osage-procedural/src/lib.rs
[budget]: ../knowledge/algorithms/detail-budget.md
[generator]: ../crates/osage-procedural/src/generator.rs
[projected]: ../knowledge/algorithms/projected-mesh-error.md
[sculpt]: ../crates/osage-procedural/src/sculpt.rs
[habit]: ../assets/procedural/trees/web/habit.mjs
[lineage]: ../knowledge/algorithms/addressed-geometry.md
[assembly]: ../knowledge/algorithms/tree-assembly.md
[transition]: ../knowledge/algorithms/tree-transition.md
[export-osage]: ../knowledge/algorithms/tree-export.md
[glb-test]: ../tools/asset-studio/trees/glb.test.mjs
[pacing]: ../knowledge/techniques/frame-pacing.md
[three-lathe]: https://github.com/mrdoob/three.js/blob/r187/src/geometries/LatheGeometry.js#L139-L161
