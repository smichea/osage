<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 21 — Can a procedural asset cross a language boundary?

28 December 2026. Comparison recorded before porting. This is a separate
experiment. The main rendering programme and its Rust host stay in place.

## Scope and controls

[D-1253](../design/decisions.md#d-1253--let-each-organ-keep-its-shape-across-tessellations)
compares persistent profiles with subdivision and botanical outlines.
The [workshop comparison](trees-leaves.md) still applies. The strongest
reference for this test is the [Rust oak](../assets/procedural/oak/src/oak_leaf.rs)
with nested samples, exact triangle prices and continuous material
coordinates. The workshop uses a different 32-bit stream and profile.
A cross-language mismatch with that separate recipe would tell us nothing
about the compiler.

Start with the exact [64-bit lineage](../crates/osage-procedural/src/lineage.rs)
and Dice contracts. Follow with the real v1 blade from seed to indexed
mesh. Retain the host's choice of detail and authority over history. The
private journal never crosses the boundary. An asset can quote the
output size before writing it. A flat numeric interface permits a
[Blood C export and Wasm build](https://github.com/anomalyco/blood/blob/v0.0.25/docs/guide/ffi.md)
without passing a Bevy object, allocator or Rust layout to a guest.
Compare native and Wasm from the same Blood source. Include host calls
and data movement in the cost analysis. The alternatives are today's
in-process Rust builder and a Rust kernel compiled for both hosts.

Blood v0.0.25 is [pre-alpha](https://github.com/anomalyco/blood/releases/tag/v0.0.25).
The [target matrix](https://github.com/anomalyco/blood/blob/v0.0.25/docs/targets.md)
lists experimental Windows support. Its [performance guide](https://github.com/anomalyco/blood/blob/v0.0.25/docs/guide/perf.md)
describes checked arithmetic and optional traps on excess work. Use
wrapping operations only where the Rust generator wraps. A trap is
not an adaptive renderer. [Published Wasm results](https://github.com/anomalyco/blood/blob/v0.0.25/bench/wasm/README.md)
measure other workloads. The [security policy](https://github.com/anomalyco/blood/blob/v0.0.25/.github/SECURITY.md)
rules out treating this native plug-in mechanism as isolation for
untrusted programs.

## Predeclared test

Use seeds 0 through 63, 1253 and 4294967295, at levels 0 through 5.
Check lineage fixtures, error returns, exact counts, ordered indices,
positions, normals, UVs and tangents against Rust. Report even a
single differing bit and its location. For each of the 396 pairs the
comparison layout is 12 little-endian binary32 values per vertex in
that order, then unsigned 32-bit indices. No recomputation of the
reference in the verifier. Compare cold start and repeated runs
separately. Target full parity and equal or lower end-to-end generation
time and peak memory. A kernel-only result cannot establish an
end-to-end win. Keep results separate from frame times. Only consider
expanding to branches after testing the blade.

## Follow-up controls after the first leaf comparison

The first interleaved C adapter matched all 396 meshes. In an exploratory
16-pair run on a busy machine the median within-pair ratio for Blood
to Rust time was 1.225. It transferred 26,988,192 bytes of interleaved
vertex attributes per pass and then split them back into the four vectors
[Bevy uses here](../assets/procedural/oak/src/oak_leaf.rs). A flat
[Blood slice](https://github.com/anomalyco/blood/blob/v0.0.25/docs/guide/ffi.md)
can also address each final vector separately. Compare the same arithmetic
with disjoint planar outputs to remove that extra copy. Require the same
host mesh and report all three timings and the extra space required.

With bit parity established, test the limits of the same approach
independently on the [quadratic oak axes](../assets/procedural/oak/src/oak.rs)
and on [dated events](../assets/procedural/oak/src/history.rs). The
[D-1253 design](../design/decisions.md#d-1253--let-each-organ-keep-its-shape-across-tessellations)
prefers path evaluation over regenerating the crown. Compare branch
addresses, nested costs and sampled centre lines, isolating floating-point
differences from trigonometry. [D-1254](../design/decisions.md#d-1254--keep-the-developmental-program-in-a-versioned-asset)
keeps the authoritative journal separate. Compare stage changes, stale
requests, cut subtrees and harvests against the existing Rust transitions.
Blood's [typed effects](https://github.com/anomalyco/blood/blob/v0.0.25/docs/guide/effects.md)
and [finite-model tests](https://github.com/anomalyco/blood/blob/v0.0.25/pkg/verify/README.md)
are relevant options. A standalone deterministic replay with exact receipts
is the initial control. No external service or additional library is required.
A discrepancy excludes that implementation as a drop-in replacement.

For the texture trial reuse the [documented bark review](trees-bark.md)
and [material filtering study](../knowledge/algorithms/bark-mip.md).
Compare the existing [oak recipe](../assets/procedural/trees/web/bark.mjs)
and [tile generator](../crates/osage-procedural/web/bark.mjs) with the
same seeded fields and periodic differences in Blood. Preserve the JS
sequence of choices, intermediate precision and byte encoding. Target
identical RGBA8 colour, normal and roughness bytes, and disclose any
differences or preprocessing left on the host. This tests static source
tiles before the individual stem history is applied.

The first dual-layout build produced identical Bevy objects and a
median paired direct/flat time ratio of 0.881 over 30 rounds. Adding
the layout choice also changed code generation. Check whether
[forced inlining](https://github.com/anomalyco/blood/blob/v0.0.25/docs/guide/perf.md#hints-simd-layout)
of the layout switch improves the whole builder. Keep the same data,
host and tests. Accept additional code only if the direct path benefits.

## Rendering control before the frame trial

Can the same visible geometry reach pixels without a runtime Bevy
conversion? Take one [Pinewood](../worlds/kart/components/tracks/tracks/forest.track)
view, using the existing road centre samples and
[kart and driver geometry](../worlds/kart/components/kart-model/src/lib.rs)
prepared once as offline inputs. The strongest product reference remains
the [native renderer](../knowledge/modules/kart-native.md) and its
[frame governor](../knowledge/techniques/frame-pacing.md). Bloodshot's
[rendering architecture](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/ARCHITECTURE.md)
uses a graphics API host and shaders. That remains an option for an
interactive client. For a smaller local control, compare the standalone
CPU path illustrated by [TinyRenderer](https://github.com/ssloy/tinyrenderer)
and [Giesen's edge functions](https://fgiesen.wordpress.com/2013/02/08/triangle-rasterization-in-practice/).
Use a bounding box and inverse depth per sample, keeping shading and
visibility in Blood. Restrict the shot to a known section. Test repeatable
RGB output, nearer surfaces winning independent of draw order, and zero
per-frame calls to Rust or Bevy. Report time separately from the offline
export and encoding. The goal is independence of the drawing path. No
pixel equivalence, simulation parity, or frame rate claim follows from
this reduced fixture. No live hardware or new dependency is needed.

## Results and interpretation

The [reproduction guide](../tools/blood-pilot/README.md) lists the compiler
archive digest and commands. The following measurements are local to an
i5-1335U, Linux x86-64, Rust 1.99.0, Bevy 0.20.1, Blood 0.0.25 and
Node 26.12.0, 28 December 2026. Other jobs shared the machine. The compiler
was isolated with networking disabled. Only trusted, locally built
libraries were loaded into host processes.

| Contract | What ran | Observation |
|---|---|---|
| Lineage and blades | Rust geometry, Blood native and standalone Wasm | 5 lineage fixtures and 396 meshes agree bit for bit. 562,254 vertices, 3,221,064 indices, 39,872,448 bytes. Both native layouts also produce the same ordered Bevy mesh data. |
| [Axes](../tools/blood-pilot/axes/README.md) | 4 complete address trees, 297 axes each | **Strict failure** on 10,284 of 194,352 centres, at most 0.983 µm apart. No mismatches in radii, slots or costs. 72 of 4,736 trigonometric components differ. Supplying the Rust pairs after checking their angles removes every observed centre difference. |
| [History](../tools/blood-pilot/life/README.md) | Native transition against Rust Life | 25,840 matches with 11,074 exact receipts and 14,766 unchanged refusals of the same kind. The authoritative journal, reconstruction and forks still belong to Rust. |
| [Bark](../tools/blood-pilot/bark/README.md) | JS against Blood Wasm, 256² through 1024² | Equal colour, normals and roughness across all 55,050,240 bytes of 16 requests. The short timings include three output copies. Generate off the interactive thread even at the smallest size. |

The combined suite exits 1 on independent trigonometry. The first
mismatch at seed 1253 on branch [0, 0, 1] occurs at t = 0.3. Rust's Z
word is 3d52890e and Blood's is 3d52890f. A shared lookup is a diagnostic
control. Where a simulation promises exact replay, either specify the
same arithmetic or leave those transitions on one authority. A display
contract could instead bound projected error explicitly.

### Does converting to Bevy dominate?

Each timed pass builds and drops 396 actual Bevy meshes. Two warm passes
precede five blocks of all six orders. Check equality before timing.
[The bridge](../tools/blood-pilot/bridge.rs) either splits one interleaved
array or lets Blood fill the four final attribute arrays. Both fill the
final index array. Compute each ratio within a round before taking medians.

| 30 rounds per run | Rust median ms | Split median ms | Direct median ms | Direct / Rust, median [Q1, Q3] | Direct / split, median [Q1, Q3] |
|---|---:|---:|---:|---|---|
| Inline trial | 75.33 | 86.02 | 69.54 | 0.957 [0.819, 1.043] | 0.878 [0.794, 0.932] |
| Full suite rerun | 74.83 | 84.33 | 78.04 | 1.026 [0.893, 1.084] | 0.853 [0.805, 0.933] |

Direct beat split in 27/30 and 25/30 rounds. Direct beat Rust in 18/30
and 13/30. The adapter can eliminate 26,988,192 logical bytes of attribute
repacking per pass and a scratch span of up to 353,328 bytes of live data.
Vector capacity can be higher. We did not measure process peak residency,
GPU copies or total frame cost. These data support choosing a compatible
layout. They cannot establish a speed advantage over Rust or a case for
replacing Bevy.

The original dual-layout module occupied 14,323 bytes (5,677 gzip).
After sharing recipe sources with the batch trial it occupied 14,097
bytes (5,672 gzip) and passed both layouts again.
The Wasm check used a 524,608-byte allocation including a guard in
1,638,400 bytes of linear memory. In the rerun its synchronous compilation,
instantiation and constructors took 8.70 ms. Native loading took 0.48 ms
and the first native quote and fill 0.034 ms. The warm median for the
396 flat requests was 79.86 ms through Node and 57.39 ms through ctypes.
Each includes its host boundary. Neither constructs a Bevy mesh. A
Rust-to-Wasm version of the same blade remains an unmeasured control.

### Why the published speedups differ

The [Blood homepage](https://blood-lang.org/) compares individual searches,
JSON processing, compression and image codecs against specific tools.
Its 1.36× comparison with Rust concerns the compressed size of a
[six-workload Wasm module](https://github.com/anomalyco/blood/blob/v0.0.25/bench/wasm/README.md).
None of these measures blade generation. The [benchmark project](https://github.com/anomalyco/blood-benchmarks)
also reports losses and inconclusive results. Its speed ratios use the
opposite convention from the elapsed-time ratios in this note.

On 28 December 2026 I repeated the 396-mesh comparison on the same
i5-1335U. Pin each process to one logical CPU with `taskset -c 2` or
`taskset -c 6` before the [30-round command](../tools/blood-pilot/README.md#repeat-just-the-30-round-comparison).
Linux lists CPUs 0–3 under cpu_core and 4–11 under cpu_atom on this host.
For the second configuration add `-C target-cpu=x86-64-v3` to the rustc
flags in reference.sh. For the third also add `-C overflow-checks=yes`
as suggested in [Blood's guide](https://github.com/anomalyco/blood/blob/v0.0.25/docs/guide/perf.md).
These options affect the local crates and comparison driver. The cached
Bevy library and Blood release library stayed fixed. All six series
passed the identical-mesh check. Each cell gives the median paired
direct Blood / Rust time [Q1, Q3] and the number of Blood wins in 30.

| Rust build, all at opt-level 3 | CPU 2 (performance) | CPU 6 (efficiency) |
|---|---|---|
| Original | 0.876 [0.853, 0.881], 29 | 0.977 [0.972, 0.979], 29 |
| Same x86-64-v3 target | 0.875 [0.851, 0.882], 29 | 0.973 [0.946, 1.299], 18 |
| Same target and checked integer overflow | 0.829 [0.814, 0.857], 27 | 0.892 [0.887, 0.911], 27 |

With the same target, the two builders took 38.23 ms (Rust) and 33.21 ms
(direct Blood) in median on CPU 2. The split Blood path took 40.14 ms.
This changes the practical conclusion for this builder on this core.
The CPU 6 target-only run was particularly noisy. Affinity cannot
exclude other processes, clock changes or contention. Prior unpinned
runs did not log migrations, so the cause of each outlier is unknown.
The two implementations still have different work at their boundaries.
Blood computes the profile for the quote and again for the fill,
crosses a C ABI, checks for traps and writes preinitialised arrays.
Rust computes the profile once and pushes into vectors with reserved
capacity. The experiment measures those specific implementations.
It cannot attribute the difference solely to the compiler or predict
how often an asset must be rebuilt during gameplay.

## What to take from Bloodshot

Two source studies pin the same MIT revision and distinguish its own
assertions from local observations. No Bloodshot executable was run.

* [Geometry, animation and interchange](bloodshot-geometry.md) traces
  sampled time, identity during growth, skeleton motion and GLB export.
  On Osage's five-ring post, assigning V by ring number implies a
  13.69-fold variation in texels per metre. Cumulative profile distance
  would equalise density at 70.50 texels/m for that example. The post
  was untextured, so a textured image comparison is still needed.
* [Materials, lighting and reference rendering](bloodshot-shading.md)
  proposes retaining the mean normal length before renormalising a mip.
  Test the recovered variance against reference highlight width and
  temporal sparkle. Compare probe leakage on the two sides of a wall
  before adding tracing or denoising. A film renderer can spend several
  samples per output frame. A live client needs a bounded response time.

## A renderer boundary for Osage

Use [Bevy's render stages](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_render/src/lib.rs)
as a checklist. A sibling renderer could implement a much smaller interface.
Keep Bevy as a reference host until a matched route gives a reason to switch.

1. Extract a view at an authoritative tick. Send visible IDs, transforms,
   revision, bounds, asset version, allowed seed and visible state only.
   An observer of an adjacent cell can receive a representation without
   obtaining the generator or the private history.
2. Ask a trusted generator for priced alternatives. Keep the species
   program in the asset. A cut advances the visible revision and
   invalidates dependent geometry, textures and holograms together.
   Never change the clock, contacts or identity to meet an image budget.
3. Choose per view under local time, triangle and residency constraints.
   Count shared resident buffers once and each visible placement's draw.
   An [angular window](../knowledge/algorithms/hologram-window.md) needs
   valid directions and depth coverage. Keep the previous view or geometry
   available until the incoming coverage and revision match. A nearby
   surface with a changing silhouette may need actual triangles.
4. Prepare buffers in the consumer's layout, then submit and present.
   A Blood client could use a [native graphics interface](https://github.com/gfx-rs/wgpu-native)
   plus shaders. Such a client would still depend on the driver and host
   libraries. The CPU control below cannot predict its performance.
5. Replay identical poses, cameras, visible changes and lighting through
   both hosts. Compare image error, popping and occlusion, first usable
   image, uploads, peak memory, p95/p99 intervals and input-to-present
   latency on modest and powerful devices. Reject silent reductions in
   simulation fidelity and distinguish fixed-quality from adaptive runs.

The [Kart inventory](kart-client-boundary.md) identifies concrete places
to test common services with a second world. Start with graphics recovery
and cell coverage. Keep the circuit, scoring and race-specific reactions
in the experience. The total line count is a poor estimate for a port.

## First pixels

The [reproduction and input digests](../tools/blood-pilot/frame/README.md)
cover the first flat bend at Pinewood. Two offline Rust exports provide
the 238 road samples and 100,736 triangles of a single assembled kart.
One Blood library draws three poses per sample, the track, sky and
simplified pines. Python schedules the calls. The first 1080p RGB sample
matched after rebuilding and both depth tests passed. The 96-frame shot
took a median 931.60 ms per CPU frame, excluding encoding. The 4 seconds
of playback were prepared offline. A renderer running on this path would
miss an interactive frame budget by a wide margin. The result establishes
independence from Bevy during drawing only.

A credible next comparison needs the same assets, camera times and
lighting on the current GPU renderer and a second backend. A standalone
interactive client additionally needs input, timing, error recovery,
host integration and prediction. A full rewrite also incurs the cost
of maintaining two implementations during the transition. Keep the
existing client available until those costs can be compared.

## Native batch trial, plan before implementation

Start from [D-1253's nested surfaces](../assets/procedural/oak/src/oak_leaf.rs)
and the [Bloodshot survey](bloodshot-geometry.md). Bloodshot groups
compatible geometry and keeps draw samples separate from construction.
Here each generated blade has stable material coordinates at shared
vertices. Directly generating a selected detail keeps work bounded when
only one level is visible. An offline export or transition requesting
several levels can reuse the finest requested samples. Unlike general
decimation, the nested grid has an exact integer map. All 146,124
lower-level vertices in the existing corpus were independently found
among the 416,130 finest vertices. A retrieval still has a memory cost.

Compare Blood against both the existing ordered Rust byte oracle and
a new matched Rust implementation with preallocated outputs, per-row
invariants and the same sharing opportunities. The previous native bridge
includes a second profile calculation and a Bevy object per request.
Move allocation, generation, level selection by mask and reuse into a
standalone Blood process. Use a structure of arrays for vector work
as in the [Blood performance guide](https://github.com/anomalyco/blood/blob/v0.0.25/docs/guide/perf.md).
Require the same 12 binary32 values and local indices per output, without
fast-math changes. Compare all levels and exactly one level per seed,
including sparse combinations in validation. Never promote a request
to an unrequested finer grid. Reject insufficient capacity before writing.

Targets on this i5-1335U are zero warm generation allocations, a single
profile per input, fewer surface evaluations for multi-level requests
and lower median batch time than the matched baseline. Report initial
storage, repeated measurements, noise, and the cost of copying shared
attributes. Time geometry separately from process startup, verification,
encoding and upload. No frame rate inference. Keep this experiment outside
the production client and retain the independent branch discrepancy.

### Follow-up before changing the representation

The first 12 paired passes per CPU and case passed the logical byte
oracle with zero reported warm Blood heap allocations and zero reported
runtime buffer copies. The explicit gather loop still copies values.
On the six-level corpus, vector generation with gathering cost a median
1.219 times direct vector generation on CPU 2 and 1.053 times on CPU 6.

Test an alternative already supported by the model's nested coordinates.
[Indexed drawing with a base vertex](https://www.w3.org/TR/webgpu/#dom-gpurendercommandsmixin-drawindexed)
can select several subsets of one vertex bank. A fixed grid also permits
sharing an index pattern when interval count, highest requested level
and drawn level coincide. Compare a compact batch on both hosts. Write
the highest requested vertices once per request and one index stream
per distinct pattern in the batch. Include pattern construction in
every timed call. Count live elements separately from reserved storage.
Verify the actual indexed triangle stream, in order, against the original
fully materialised meshes. A byte-exact expanded dump alone would miss
a wrong remap in the index bank. Report the cost and lifetime coupling
of keeping the finest page resident. No GPU submission is implied.

## Native batch results

The [Blood module and commands](../tools/blood-pilot/batch/README.md)
build a standalone executable. Each request supplies a seed and a
six-bit level mask. The matched [Rust control](../tools/blood-pilot/batch/rust.rs)
uses the same v1 arithmetic, planar layout, topology sharing and storage
limits. The two versions have separate loops. Blood uses explicit SIMD,
Rust uses compiler optimisation. Only the external verification scripts
and the Rust reference dumps depend on tooling outside the Blood module.

On 28 December 2026 the following three workloads covered all 63
nonempty masks. All expanded vertices and indices matched the original
Rust dumps. The [compact oracle](../tools/blood-pilot/batch/compact.py)
checked every triangle against an independently constructed mapping from
the twelve original vertex words. The byte counts below include 16 bytes
per compact page and no headers for the separate meshes.

| Workload | Draws | Logical vertices | Physical vertices | Index patterns | Expanded bytes | Compact bytes | Saved |
|---|---:|---:|---:|---:|---:|---:|---:|
| one | 66 | 96,828 | 96,828 | 18 | 6,867,936 | 5,234,448 | 23.8% |
| sparse | 196 | 273,746 | 232,349 | 57 | 19,411,584 | 11,933,488 | 38.5% |
| all | 396 | 562,254 | 416,130 | 18 | 39,872,448 | 20,566,224 | 48.4% |

For the full set the index bank holds 146,412 u32 elements compared
with 3,221,064 across separate meshes. Even single-level requests benefit
because different identities use the same local topology. The two main
vectors in the benchmark reserve 24,099,408 bytes for compact storage
and 47,280,000 for separate meshes. Profiles, in-process descriptors,
the runtime and optional dump buffer are additional. These counts do
not measure process residency or GPU memory.

**Timing.** Intel Core i5-1335U, Linux x86-64, Blood 0.0.25 release,
Rust 1.99.0 opt-level 3, x86-64-v3 with overflow checks. Sixteen
paired rounds per case on each logical CPU, one pinned process per
variant, two warm passes. The middle columns give standalone medians
in milliseconds for the whole batch. Compute every time ratio within
its round before taking medians. Last column includes inclusive quartiles.

| CPU | Case | Blood separate SIMD | Blood compact | Rust separate | Rust compact | Blood compact / separate | Rust compact / separate | Compact Blood / Rust [Q1, Q3] |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 2 | one | 2.509 | 1.870 | 2.232 | 1.702 | 0.760 | 0.760 | 1.099 [0.997, 1.169] |
| 2 | sparse | 7.594 | 3.905 | 6.733 | 3.758 | 0.503 | 0.565 | 1.006 [0.853, 1.052] |
| 2 | all | 14.673 | 5.817 | 12.679 | 5.865 | 0.401 | 0.466 | 1.016 [0.982, 1.025] |
| 6 | one | 4.857 | 4.004 | 4.547 | 4.019 | 0.825 | 0.882 | 0.997 [0.991, 1.000] |
| 6 | sparse | 14.844 | 8.566 | 12.953 | 8.865 | 0.585 | 0.686 | 0.966 [0.954, 0.972] |
| 6 | all | 30.635 | 14.334 | 26.596 | 15.134 | 0.469 | 0.565 | 0.947 [0.936, 0.958] |

In a separate 12-round expanded-output test, SIMD reduced Blood's
direct scalar time by 35.8–47.8% across cases and cores. Gathering
lower levels into separate arrays still cost 1.191 times direct SIMD
on CPU 2 for the full set, and 0.975 times on CPU 6. This is sensitive
to memory traffic. All 480 timed Blood calls across the two studies
reported zero new heap allocations and zero runtime buffer copies.
The explicit element stores are still paid for. Checks on the counters,
request validation and the custom command were tightened after these
runs and both comparison suites were rerun as correctness checks.

**Decision for the pilot.** Shared indexing is the reproducible gain.
The compact implementation benefits both languages. Blood's relative
timing changes with the workload and processor core. The fastest
individual pass on a busy machine would make a poor selection rule.
One high-detail vertex range must stay live while a coarser view
references it. Replan on demand changes and account for that residency.
The native trial establishes CPU geometry and topology parity only.
Buffer preparation for a particular GPU layout, draw cost, visibility,
latency, frame pacing and the separate branch arithmetic remain open.

## Rust integration in Osage

[D-1272](../design/decisions.md#d-1272--share-nested-procedural-draws-before-renderer-upload)
transfers the storage algorithm to [osage-procedural](../crates/osage-procedural/src/indexed.rs).
The asset owns all botanical and grid-specific calculations. A surface
slot represents one visible part and revision. Repeated selections of
that slot can address different subsets of one vertex range. Even
unrelated slots can share a local index range when their topology keys
agree. The two budgets cover the array payload including descriptors
and the sum of submitted triangles. Temporary planning structures,
material data, alignment and GPU allocations remain outside the byte quote.

The [oak](../assets/procedural/oak/src/oak_leaf.rs) emits twelve
interleaved f32 words per sample. Its ordinary Mesh builder now uses
the same rows and triangle writer. The previous native Rust dump was
retained before refactoring. The [integration oracle](../tools/blood-pilot/indexed.rs)
checks the current standalone attributes and indices against those files,
then follows every shared index and compares all twelve words at every
triangle corner, preserving order. The SHA-256 of the concatenation of
the original 396 binary meshes in manifest order is
`f3808a7db7b2140cfe67025bbad45e1965144c8b03a7496ec1a1aab5452c70c4`.
This digest also checks a re-created reference independently of the two
code paths now sharing a sampler.

28 December 2026 on the same Linux i5-1335U, Rust 1.99.0 opt-level 3,
Bevy 0.20.1. Four warm-up pairs then 30 timed pairs per workload and
logical CPU, alternating order. Both paths start with the same resolved
profiles and keep the full output alive through the end timestamp.
The comparison includes allocation and preparation of separate Bevy Mesh
objects on one side and the complete compact Osage arrays and descriptors
on the other. It excludes profile construction, destruction, GPU preparation
and drawing. The comparison measures these two outputs and includes their
different construction costs. It cannot isolate one arithmetic operation.

| Draws | Triangles | Separate bytes | Indexed bytes | CPU 2 indexed / separate [Q1, Q3] | CPU 6 indexed / separate [Q1, Q3] |
|---|---:|---:|---:|---:|---:|
| One level per part, 66 | 185,016 | 6,867,936 | 5,234,448 | 0.819 [0.771, 0.837] | 0.916 [0.912, 0.922] |
| Sparse, 196 | 522,648 | 19,411,584 | 11,933,488 | 0.649 [0.633, 0.664] | 0.751 [0.744, 0.759] |
| All levels, 396 | 1,073,688 | 39,872,448 | 20,566,224 | 0.541 [0.534, 0.557] | 0.631 [0.626, 0.637] |

These are medians of paired elapsed-time ratios on a shared machine.
The six-level selection is a stress case. It does not imply drawing
all levels at once in a game. No live client submits these ranges yet.
A Bevy render command can bind the two arrays and issue an indexed draw
using each local range and base vertex, or bind a vertex subrange at
base zero. Keep transforms, culling, view selection, shadow passes and
resource lifetime with the renderer. Expanding one new Mesh per level
would lose the storage benefit. A GPU consumer will need its own oracle.

## CPU preparation of indexed vertices

28 December 2026. Compare against the D-1272 Rust integration above
using its frozen meshes and both of its output paths. The current
scalar loop computes one transverse coordinate and two unit vectors
per sample. On logical CPU 2 the vertex writer accounts for 93–98%
of preparation time in a separate phase timing experiment. The
planner accounts for less than 1%. Time the entire batch to avoid
selecting a change on the strength of a small isolated loop.

Compare reusing one row of transverse coordinates, grouping independent
samples for [LLVM's SLP vectorizer](https://llvm.org/docs/Vectorizers.html#the-slp-vectorizer)
and explicit four-lane arithmetic. The first strategy retains the
scalar formula with at most 33 floats of stack storage. The second
relies on compiler decisions. The third uses [glam 0.33.12 Vec4](https://docs.rs/glam/0.33.12/glam/f32/struct.Vec4.html)
from Bevy 0.20.1. The local [Vec3](https://docs.rs/glam/0.33.12/glam/f32/struct.Vec3.html)
implementation normalizes by multiplying by the reciprocal length.
Retain the same addition order and rounding for each sample. Adjacent
lanes represent independent vertices. Transposition to interleaved
output and partial groups on short rows can offset arithmetic gains.

Aim to lower median complete CPU preparation time on both logical
CPUs 2 and 6 for the three draw lists without extra heap storage or
any change to ordered words, pattern sharing, budgets or simulation.
Keep separate measurements for scalar and vector variants. Check
coarse-only input before choosing. Use Rust 1.99.0, LLVM 23.1.1 and
the existing release Bevy library throughout. The compiler option
comparison applies to the two Rust crates and the driver only.

### Measured choices

The following comparisons ran on the same shared i5-1335U. Each CPU
number identifies a logical processor on that machine. Time ratios
below divide candidate time by baseline time within the same trial.
The three mixed lists use 66, 196 and 396 selections in that order.

* **Profiling.** In a copy of the indexed builder, bracket planning,
  index reservation, index writing, vertex reservation and vertex
  writing with monotonic timestamps. After five warm-ups, alternate
  instrumented and ordinary calls for 60 pairs per list on CPU 2.
  Median total ratios were 1.002, 0.998 and 0.998. The vertex phase,
  including the first writes to reserved pages, took 92.85%, 95.34%
  and 97.75% of the instrumented totals. The two reservations together
  took less than 0.04%. These are elapsed times, with no claim about
  cache miss counts.
* **Planning.** Compare a dense source table against the ordered map,
  keeping the map when selections are fewer than surfaces. On CPU 4,
  42 rotating trials after six warm-ups gave median plan ratios of
  0.688, 0.739 and 0.711. Each plan sample ran 100 calls. For single
  complete builds the ratios were 1.000, 0.998 and 0.998. With 66
  level-zero requests the ratio was 0.947. With 11 of 66 slots visible
  it was 1.024. Keep the sparse planning contract and single code path.
* **Locality.** A stack array of 33 floats can reuse column coordinates
  across rows. The comparison below includes this alternative. Changing
  the loop also changed inlining, so the timings cannot isolate memory
  locality. Combining a table of vector groups with four-lane evaluation
  increased the median elapsed ratio against the scalar control on every
  mixed list on both CPUs in a separate 30-triplet trial.
* **Allocations.** Recycling the three output vectors saves three heap
  requests per warm call. The original builders already write directly
  into the final arrays. Across 36 alternating pairs after four warm-ups,
  median ratios ranged from 0.996 to 1.007 on CPUs 0 and 6. Every
  interquartile interval included 1. The large-to-small transition kept
  20,566,224 bytes of capacity for 5,234,448 bytes of output. Keep exact
  reservations and release unused capacity with each retired batch.
* **SIMD and workers.** D-1273 uses four independent lanes and emits
  the original interleaved order. As a separate concurrency experiment,
  split the level-five vertices into two disjoint slices of an initialized
  array. The caller and a fresh scoped thread shared the fill on CPUs
  0 and 2. At 416,130 vertices the median parallel/serial time ratio
  changed from 0.695 to 1.018 between two runs of 40 alternating pairs.
  The experiment includes thread start and join, excludes index planning
  and does not establish a threshold for a persistent worker pool.
* **Compilation.** Rebuild the original two crates and the driver with
  the [indexed script](../tools/blood-pilot/indexed.sh) flags. Compare
  the default with adding either `-C codegen-units=1` or
  `-C target-cpu=native`. Keep Bevy fixed. Use all six process orders,
  four warm-up pairs then the median of six timed results per process.
  On CPU 6 one codegen unit took 0.9–2.0% longer and native took
  9.9–10.9% longer. On CPU 0 a single unit saved 2–5% with higher
  variability. Keep portable release settings. These controls preceded
  the sampler change and do not establish an optimum for the workspace.

### Ordered output and complete indexed timings

Link the D-1272 scalar, D-1273 four-lane and scalar column-table versions
of the oak crate into one Rust driver using separate crate names and
the same procedural library. Follow the [integrated cases](../tools/blood-pilot/indexed.rs)
with prebuilt profiles. Check all vertex words, indices and descriptors
against the scalar result before timing. Each block cycles through the
six permutations of the three builders. Discard one block and time five
blocks. Each call includes planning, reservations and writes through
return of the full batch. Drop that batch after the end timestamp.
The time columns are separate medians in milliseconds. The ratio
column gives the median and quartiles for 30 paired comparisons.

| CPU | Draws | Scalar | Four lanes | Cached columns | Four lanes / scalar [Q1, Q3] |
|---|---:|---:|---:|---:|---:|
| 2 | 66 | 2.827 | 1.834 | 2.440 | 0.648 [0.643, 0.660] |
| 2 | 196 | 6.575 | 4.143 | 5.620 | 0.630 [0.624, 0.640] |
| 2 | 396 | 11.368 | 7.082 | 9.698 | 0.614 [0.604, 0.657] |
| 6 | 66 | 7.377 | 4.990 | 5.549 | 0.676 [0.675, 0.677] |
| 6 | 196 | 17.245 | 11.401 | 12.833 | 0.662 [0.661, 0.663] |
| 6 | 396 | 30.517 | 19.937 | 22.477 | 0.653 [0.650, 0.657] |

With all 66 parts at level zero the median ratios on CPUs 2 and 6
were 0.989 [0.934, 1.039] and 0.885 [0.882, 0.900]. CPU 2 showed
no clear gain at this level. The ordinary and indexed samples passed
the frozen comparison of 396 meshes including ordered triangle corners.
The original array sizes and triangle counts are unchanged.

Run the scalar regression and check against an existing frozen dump
from the [pilot guide](../tools/blood-pilot/README.md#check-the-integrated-rust-path)
before timing. Keep a separate copy of the D-1272 source for comparisons.

```sh
cargo test -p osage-asset-oak four_lane_sampler_matches_scalar_words_in_grid_order
bash tools/blood-pilot/indexed.sh check bench/out/blood-pilot/rust-data
for cpu in 2 6; do
    taskset -c "$cpu" bench/out/blood-pilot/indexed/indexed bench bench/out/blood-pilot/rust-data 30
done
```

These last commands compare standalone meshes with indexed output
for the current source. They do not reconstruct the three-builder
trial. The results describe native CPU preparation for this recipe.
No prediction follows for other architectures, GPU work, the S6
crossing, input latency or frame rate.
