<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 25 — Preparing several aggregate levels from one mesh

## Plan before implementation, 28 December 2026

The [resident selector](23-view-detail.md) addresses drawing after
geometry is available. The [scatter module](../knowledge/modules/osage-props.md)
also pays to prepare geometry on scene entry. It requests up to two
lighter levels of each eligible primitive. Both calls weld positions,
find connected pieces and compute their bounds. All three operations
are independent of the requested density.

### Baselines

- [Cook et al., 2007](https://doi.org/10.1145/1276377.1276476)
  provide the stochastic thinning approach reviewed for Osage's
  [aggregate reduction](../knowledge/algorithms/aggregate-thinning.md).
  Osage uses nested subsets and enlarges each surviving small piece
  around its own centre. The selected pieces depend on their ordinal.
  Keep the same seed, order, inclusion test and growth expression.
- [meshoptimizer](https://meshoptimizer.org/#indexing) describes
  binary equality for a vertex remap. For connectivity here only the
  three position words matter. Different UVs and normals at a seam
  must remain available for the output. Preserve Osage's existing
  treatment of signed zero and do no spatial quantisation.
- [Open3D 0.19](https://www.open3d.org/docs/release/python_api/open3d.geometry.TriangleMesh.html#open3d.geometry.TriangleMesh.cluster_connected_triangles)
  returns a label per face with per-component counts and areas.
  [CGAL 6.2](https://doc.cgal.org/latest/Polygon_mesh_processing/group__PMP__keep__connected__components__grp.html)
  supports connected components across unconstrained edges. Osage
  joins triangles even at a single welded corner and includes unused
  vertices in the numbering. Edge-based partitions can change the
  seeded output.
- The strongest exact local control is the existing two-level
  `foliage_levels` in commit `672137f`. It finishes early on a solid
  or empty first level. It already caches the result between placements.
  Measure cold preparation once per primitive. Repeated placements
  should gain no additional cache hits.

### Proposed change

Use the position remap itself as the initial parent forest. Join the
three roots of each triangle at their lowest index. Every non-root
then points to an earlier vertex. In ascending vertex order a root
starts a new piece and any other vertex takes the label already stored
at its parent. Replace parents in place. Accumulate bounds and counts
per label instead of allocating a vertex list per piece. A component's
first source vertex defines its ordinal regardless of triangle order.

Classify the components once per primitive and seed. Extract each
requested density independently from the original mesh. Retain the
single-level interface and keep the existing empty-crown fallback.
Borrow compatible source indices and skip copying a position stream
that the growth calculation immediately replaces.

### Oracle and limits

Compare all output attributes and indices byte for byte with the
control, including topology, order and absence of either level.
Include a seam, vertex-only contact, reverse unions, isolated and
unused vertices, mixed large and small components and non-indexed
input. Check that the ordinary scatter path still resolves fallback
handles, materials and distances the same way. Use only manifest-checked
local meshes for the asset comparison.

Target at least 30% less median preparation time for two-level
aggregates above 100,000 vertices with no increase in peak memory on
the largest case. Report the single-call and non-aggregate cases
separately. The timing excludes decoding, asset transfer and drawing.
There is no claim of a different image, greater frame rate or faster
whole-scene entry from this comparison alone.

## Result, 28 December 2026

The [implementation](../knowledge/algorithms/piece-labels.md) met
both preparation targets. The scatter loader changed no handles,
ranges or material rules. The temporary labels live for one call
to `foliage_levels`. The two levels use independent output meshes.
The early test for fewer than 192 vertices follows from needing
64 disjoint pieces with at least three vertices apiece.

### Geometry

The local corpus contained 21 Poly Haven glTF files and 21 binary
buffers under `assets/polyhaven`. All 42 SHA-256 values matched the
asset manifest. The test read every mesh primitive once, independently
of node count. It kept the accessors' positions, normals, both UV sets
when present, 16-bit or 32-bit indices and original colour data.
Packed colours used custom attributes to compare their raw bytes. This
isolates the reduction from scene import and tangent generation.

Across 576 primitives there were 34,320,149 vertices and 33,629,327
triangles. Both versions declined the same 544 solids, made two
levels for 30 aggregates and left the second level empty for the
same two chain-link fence primitives. The first levels contained
5,010,625 triangles and the nonempty second levels 1,155,263.
The comparison also ran `thin` alone at 0.21 with seed 9876543 on
all 576 inputs. All 1,152 pairs agreed on presence, topology, usage,
attribute IDs, formats and every byte of attributes and indices.

This comparison deliberately preserves the classification of an
imported fence as an aggregate. A structural material can opt out
with `KeepGeometry`. Connectivity alone cannot identify its function.

### Preparation cost

One logical CPU (2) on a Core i5-1335U running Linux. Rust release
libraries, optimisation level three. No GPU or drawing resolution.
Each arm rebuilt its levels from the same decoded mesh. Time started
immediately before the call and ended before inspecting or dropping
the result. This exercises an empty level cache with resident input.
After one warm-up per arm, alternate ABBA BAAB and BAAB ABBA by
primitive. A is the published code, B shares the labels. Compare the
median of four measured calls per arm. Use 16 calls per arm on each
small control. Memory was measured separately.

For all 19 two-level inputs above 100,000 vertices the median
per-primitive reduction in elapsed time was **65.4%**, with a range
of 59.4% to 69.1%. The median reduction in thread CPU time was 65.5%.
Medians across the 19 individual elapsed medians went from 528.31 to
182.60 ms. Representative results follow. Mesh and primitive indices
are zero-based.

| Model, mesh, primitive | Vertices | A ms | B ms | Reduction |
|---|---:|---:|---:|---:|
| pine_sapling_small 0 1 | 124,481 | 70.33 | 22.30 | 68.3% |
| island_tree_02 0 1 | 625,401 | 433.38 | 154.81 | 64.3% |
| fir_sapling_medium 0 1 | 773,792 | 562.10 | 182.60 | 67.5% |
| fir_tree_01 0 2 | 5,368,447 | 5,161.96 | 1,849.42 | 64.2% |
| pine_tree_01 0 2 | 6,784,746 | 5,535.91 | 2,041.88 | 63.1% |

With one call to `thin`, the four measured aggregates (pine sapling
0 1, island tree 02 0 1, fir 2 1 and pine 0 2) had median savings
of 34.1% elapsed and 28.4% thread time. On the largest input the
thread saving was 26.1% against 38.1% elapsed under competing load.
For the solid rock_09 0 0 the aggregate check fell from 2.83 to
1.35 ms. The subsequent clustering is unchanged. For the fence
7 0 with an empty second level, preparation fell from 7.60 to
2.50 ms.

For the largest pine, run one call in each of four fresh processes
in ABBA order. Peak resident sizes from Linux `wait4` were 853,476,
567,712, 568,072 and 854,184 KiB including the decoder, source and
outputs. Their medians were **833.8 and 554.6 MiB**, down 33.5%.
The lookup table reserves space for the source vertex count. Its
footprint can be disproportionate on highly duplicated inputs.

### Reproduction and limits

Use the same manifest files and compiler for both arms. Compile
`crates/osage-props/src/lod.rs` from `672137f` and the candidate as
two modules under a parent defining `KEPT = [0.15, 0.03]`. The
published file's SHA-256 is
`f8273a2ed7caf8e3e3712386a1ed2e057a19f49695ccebe307d7caeec0797ed1`.
Use an equality pass separate from timing. The local comparison
sources and records are in `bench/out/aggregate-cost-20261228/`.
`inventory.py` checks the source hashes. `timing.rs` runs both arms,
`perf.py` sets their order and `results.py` reports medians.

Run `cargo test -p osage-props --lib` for the self-contained tests,
including invalid indices, reversed chains, vertex contacts, unused
copies, signed zero, texture seams, implicit triangles, compact indices
and absent levels. The numbers above compare the local loader with the
published Osage implementation. They omit loading textures, clustering
solids, uploading, rendering and time to the first interactive frame.
The largest call still takes seconds on this PC.
