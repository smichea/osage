<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 27 — Work per frame in a populated view

## Native receipts on 28 December 2026

[Run 52279982079](https://github.com/smichea/osage/actions/runs/52279982079)
measured `672137ff9800f1ec5e0a6df738a9a1694cc344ae` on a
NVIDIA L4, NVIDIA 580.178.04, Vulkan and an Intel Xeon at 2.20 GHz.
Use the [render bench](../knowledge/oracles/render-bench.md) to
diagnose the shared renderer. The reference S6 crossing has
[its own qualification](../design/11-roadmap-review.md#first-comparison).

The `bench-receipts` archive (artifact 18044434236) contained
26,826,120 bytes, SHA-256
`9b77ad33a030e0e88d37e94e91edaed47504086d666b0140de1e5c1493bf917f`.
The actual size, hash and ZIP checksums matched. All eight scheduled
PNGs passed signature, chunk checksum and decompression checks at
2560×1440. Replaying the attester from that commit with the tier
argument reproduced both verdicts byte for byte.

Both runs used `kart-lap/3`, Paddock at noon with assets, every
technique for the tier, 2560×1440 internal and output, three grid
steps, 120 warm-up frames and 2,267 timed out of 2,400. The race
hash was `2a62476cae77818b` and the camera path `06abb83af23a03c0`
in both runs. The visual output can differ between these settings.

| Tier | Mean | p50 | p95 | p99 | Worst | Worst warm-up | Budget | Over | Mean verdict |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| T3 | 17.35 | 17.07 | 19.93 | 20.75 | 22.69 | 1608.47 | 16.67 | 66.39% | Fail |
| T4 | 25.20 | 24.60 | 39.27 | 43.80 | 51.85 | 1133.04 | 33.33 | 18.17% | Pass |

Times are in milliseconds. T3 alone explains the failed attestation.
Both p95s exceed the corresponding frame budgets. A pass at the
mean leaves a gap for a regularly paced display. The first useful
picture time, input latency, nearby pose age and memory are absent.

### Where to investigate

At T3 the three highest reported mean GPU pass costs were the
opaque pass (3.38 ms), early prepass (1.86) and SSAO (0.87).
At T4 they were Solari lighting (14.91), the early deferred
prepass (3.74) and Solari world cache (0.73).

| Tier | Slowest three frames | Main interval | Render CPU interval | Reported GPU |
|---|---|---|---|---|
| T3 | 367 / 1455 / 724 | 20.91 / 18.24 / 18.44 | 10.60 / 12.90 / 11.65 | 7.86 / 7.76 / 9.66 |
| T4 | 1922 / 1998 / 910 | 40.85 / 46.04 / 32.59 | 8.08 / 7.44 / 6.30 | 20.78 / 20.38 / 26.52 |

The main interval is elapsed time between the First and Last
systems. The render interval ends before the queue wait. The
GPU counter uses available diagnostic spans. These intervals
can overlap, include scheduling delays and refer to different
submissions. Do not sum them or infer the cause of the p95
from the worst three. The first comparison worth isolating
on the CPU is per-view selection of repeated objects. Both
runs contain 56,126 mesh entities, 53,873 with a distance range
and 45,325 placed levels. Establish its cost against the existing
Bevy system before changing the representation. A shared
camera or a shared mesh does not by itself establish a shared
visibility decision.

## Visibility review and plan before implementation

28 December 2026. R8 and R13. The open-source comparisons are
the [Bevy visibility-range example](https://bevy.org/examples/3d-rendering/visibility-range/),
[Godot's hierarchical visibility ranges](https://docs.godotengine.org/en/stable/tutorials/3d/visibility_ranges.html)
and the two selection paths in the locked Bevy 0.20.1 source
inspected locally.

- In [Bevy's range check](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_camera/src/visibility/range.rs),
  for every eligible mesh a parallel loop finds a mask of cameras
  and shadow origins that pass its distance test. A second loop
  checks layers and frusta. Visible entities feed other systems
  through [per-view lists](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_camera/src/visibility/mod.rs).
  Keeping this path requires no additional features and preserves
  CPU access to visibility results.
- A hierarchy of replacement models can remove groups together.
  It requires parent bounds, replacement content and an overlap
  policy. Activating, removing or changing ranges during motion
  also has a cost. In this version a changed or removed range
  causes the render world to [rebuild its table](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_render/src/view/visibility/range.rs).
  Keep fixed levels and per-placement transforms here.
- The strongest alternative already available is Bevy's per-mesh
  `NoCpuCulling`. [The indirect compute path](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_pbr/src/render/mesh_preprocess.wesl)
  checks bounds and the same half-open distance interval. In the
  main world the view flag then describes inherited visibility.
  [The render world](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_pbr/src/render/mesh.rs)
  maintains a separate set, filtered by render layers. This mode
  changes the information available to consumers of CPU-visible
  lists. A GPU supporting preprocessing without culling, a camera
  using direct drawing or a path that consumes CPU lists can make
  an indiscriminate switch wrong. Use the actual capability
  [reported by Bevy](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_render/src/batching/gpu_preprocessing.rs).
  A nominal hardware tier cannot supply it.

First measure only main-world costs. Reproduce the mesh and range
counts from the receipts in a deterministic synthetic scene of
repeated, overlapping levels. The original transforms and device
are unavailable. Compare the existing CPU system, per-mesh device
culling on the placed levels and, for context, all ranged meshes.
Use the same camera sequence and draw no frames. Report per-update
p50, p95 and the number of entities affected. Verify CPU selections
independently for each pose and preserve nonparticipating meshes.
Aim for a saving of at least 0.5 ms at median at this population
without claiming any gain on the L4. Separately test a small
software-rendered view for geometry, colour, shadows, two levels
in overlap, camera changes and fallback. Count the cost of moving
work to the device. Offer an engine option only with clear evidence,
an explicit scope and a conservative escape for unsupported modes.
Keep defaults, authoritative state and input unchanged.

### Measuring the main world in isolation

The local release probe uses the locked Bevy 0.20.1 visibility,
range and transform plugins with no renderer. There are 56,126 mesh
entities in a 480 m square. Of these, 45,325 have colocated levels
with boundaries at 4% and 15% or 15% and 45% of a cutoff between
80 and 230 m, with a 10% overlap at transitions. A further 8,548
have a single range and 2,253 are unrestricted. One or two cameras
follow an ellipse. For each pose compare each retained range with
the distance test, and the sorted visible lists with the independent
frustum test. Delegated entities must leave the CPU range map and
visible lists, retaining inherited visibility. These checks passed
for all 96 poses in each of the six configurations.

On the Core i5-1335U, cores 0–5, each trial starts a fresh process
and records 96 updates after 16 warm-up updates. Measurements exclude
the independent checks. Use all six permutations of the three modes,
giving 576 timed frames per cell. Values are pooled p50 / p95 / p99
in milliseconds on a shared machine.

| Cameras | CPU for all | Delegate placed levels | Delegate all ranged meshes |
|---|---:|---:|---:|
| 1 | 4.82 / 9.36 / 12.25 | 1.93 / 3.61 / 5.54 | 1.29 / 3.02 / 3.58 |
| 2 | 7.17 / 8.86 / 9.30 | 2.35 / 2.91 / 3.40 | 1.39 / 1.82 / 1.95 |

Both alternatives reduced the median in each permutation. With one
camera and placed levels delegated, only 1,528–1,652 meshes remained
in the CPU list, down from 2,951–3,107. The renderer must now consider
up to 45,325 additional instances per view, plus the associated
shadow work. No rendering, extraction, input or device work is in
these times. The probe and raw rows are local under
`bench/out/visibility-20261228/`. This test does not predict an L4
frame-time saving. In particular it says little about
[the measured T2 workload](24-ground-programs.md) with zero ranged
meshes.

The local SwiftShader Vulkan CPU adapter supports indirect first
instance, immediate data and GPU mesh instance building. Its ten
storage textures per shader stage fall below Bevy's threshold of
twelve. Bevy reports preprocessing available and culling unsupported.
It supplies a real test case for the fallback.

### Device path, adversarial check and acceptance plan

The local Mesa Lavapipe 26.2.5 Vulkan CPU driver exposes 48 storage
textures and 48 buffers per shader stage. Bevy reports culling support
and GPU-built mesh instances. It runs the compute and indirect work
on the CPU. Use it for correctness, never for a hardware timing claim.

Two 256 × 144 readbacks at each of 21 steps compared the ordinary
path against applying `NoCpuCulling` to four meshes, including a
masked mesh. The near and far representations overlap from 5 to 6 m.
The steps include the boundaries, changing the camera, directional
shadows, hiding and restoring a mesh and changing mesh layers. At the
last step the camera gains access to a previously excluded layer.
A 3,862-pixel object was missing in both reads on that step. All
other reads matched. Switching delegation every step, causing the
meshes to be added again when that layer appeared, matched all 42
images. The per-view incremental list above reacts to mesh changes
and new views. Relying on it to reconcile a changed camera layer mask
is unsafe.

Test an opt-in for render-only, batchable standard meshes with
opaque or masked materials, explicit bounds and fixed ranges. Require
indirect raster views with ordinary layers. Keep the CPU route when
a 3D view requests direct drawing or explicit layers, a light uses
layers, traced lighting is enabled, the device changes or capabilities
are missing. Respect existing user-owned culling components. Change
the route before visibility and compare the first rendered frame as
well as the settled image. Check component and material changes,
multiple cameras, hidden parents and fallback in both directions.
Measure the additional CPU work of these guards, including the cost
of a mass transition. No default switch or hardware speed claim.

### Scope and transition budget before integrating the route

A main camera with a second 3D camera produced differences in shading
with device culling, even where colour-coded geometry counts agreed.
A live change to `NoIndirectDrawing` produced a bind group layout
error even on the unmodified CPU-selection control. A camera created
with that flag worked and matched on all 14 reads. Never change that
flag on behalf of an application. Require a single 3D camera. Keep
the CPU route for multiple 3D views, layered views and layered lights.
Restrict shadow work to directional maps for this experiment.

Removing `NoCpuCulling` in the same frame as adding
`NoAutomaticBatching` lost the object on all six reads of three
successive steps. Re-marking its geometry and material as changed
did not repair it. Bevy's [indirect preprocessing](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_render/src/batching/gpu_preprocessing.rs)
can also produce commands for unbatchable entities. Leaving batching
to the renderer restored the object and preserved rejection at a
greater distance. With the single-camera restriction, 98 readbacks
including both views matched. Removing the range itself in the
control also removed a previously visible object. Treat the range
as part of a static placement, test the return of ownership separately
and do not infer correct dynamic range editing from parity alone.

A first release prototype with 45,325 marked levels switched the
entire table at once. Polling the live candidate components reduced
the main-world saving, and both transition directions took about
34 ms at median including the rest of the update (eight changes
per direction on a shared machine). Adding or removing a table
component moves the entity between archetypes. The
[Bevy command API](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_ecs/src/system/commands/mod.rs)
supports batch insertion. Static membership can be matched at the
archetype level and material changes checked independently. Compare
that approach with the full scan. Spread voluntary changes over
several updates. An incompatible view has to reclaim all affected
entries before visibility. Bound that exposure by an explicit limit
on resident delegated instances. Measure both full and limited
populations and report costs even when this misses the frame target.

### Guarded selection, D-1280

The [optional plugin](../crates/osage-render/src/ranges.rs) checks
the actual instance builder and culling capability at plugin finish.
It stays out if either is unavailable. Unsupported view layouts or
loss of the original device take priority over a voluntary budget.
Only entities with `DeviceRange` and the required components are
candidates. The app supplies both the target number of meshes and
the number that can change route in one ordinary update. A mesh
retains its Bevy range and its geometry on either route. Existing
`NoCpuCulling` flags stay under the caller's control.

For the next CPU comparison use the same positions and camera
sequence with a 3D camera and a pool of 128 standard materials.
Every mesh has a material handle, one third of the materials use
alpha masking. Compare five arms with all five cyclic orders and
their reversals. Each starts a new process, uses 16 warm-up updates
and contributes 96 measured updates. All timed visible counts matched
the separately checked rows. A two-camera run retained the complete
CPU lists. No raster work is included in this table.

| Route | Median | p95 | p99 | Worst | Trials with lower median than CPU |
|---|---:|---:|---:|---:|---:|
| CPU | 7.804 | 17.041 | 29.301 | 73.720 | — |
| Unconditional, 45,325 levels | 2.807 | 6.370 | 14.171 | 25.836 | 10/10 |
| Guarded, 45,325 levels | 4.372 | 11.762 | 17.134 | 28.071 | 10/10 |
| Guarded, 16,384 levels | 6.853 | 16.100 | 28.049 | 39.760 | 7/10 |
| Guarded, 8,192 levels | 9.581 | 14.426 | 26.558 | 69.528 | 5/10 |

The full guarded route saved 2.03 to 6.80 ms of median update time
per paired trial. The local CPU criterion is met at that population.
Keeping the eligibility checks costs time. Machine load varied from
the preceding study. Use within-test controls. The 8,192 case shows
why a smaller work budget cannot be assumed to cost less overall.

A separate stress test changed the main-world camera flag every six
updates, without a renderer. The eight forced returns per size took
11.49, 13.77, 20.64 and 49.09 ms at median including the rest of the
update for 4,096, 8,192, 16,384 and 45,325 levels respectively.
Worst cases were 22.11, 24.09, 33.14 and 80.88 ms. Gradual activation
of 45,325 levels at 512, 1,024 and 2,048 per update took 89, 45 and
23 updates. The separate membership checks include each transition
after warm-up and compare remaining CPU selections to the distance
and frustum predicates. In one timing run per rate the observed
maxima during admission after warm-up were 33.19, 47.96 and 12.41 ms.
These samples have different lengths and are unsuitable for choosing
a rate. The budget limits the *count* of ordinary changes. It cannot
guarantee elapsed time. Start voluntary returns well before changing
view layout. Keep CPU selection if immediate changes are expected.
The raw series and harness are in the local `guard2/` directory and
`series.py` next to the first probe.

### Including extraction and a render

Use the same 56,126 placements and a real 3D camera, a 128 × 72
offscreen target and three shared cuboids. This deliberately small
image limits fill cost. It exercises Bevy's standard material,
instance extraction, CPU selection, culling compute and indirect
draws with 128 unlit materials, including masked materials. There
are no shadows or post effects in this probe. Populate all marked
levels at setup. Disable pipelined rendering, wait for the queue on
every update and exclude setup plus 16 initial updates. The first
12 independently read back frames were RGB-identical between CPU
and guarded selection on Lavapipe. The small test with actual
directional lighting and overlapping levels also passed on both
Lavapipe and SwiftShader, the latter taking the fallback.

On the shared host with three Lavapipe workers, run 48 moving
frames in each of six orders for the three paths. A stamp in
`Last` divides the update. The tail includes extraction, rendering
and submission. The total includes a final device poll. Values
in ms are pooled over 288 timed updates per mode. Quantiles of
different columns cannot be added.

| Route | Median to Last | Median from Last to return | Total median | Total p95 | Total p99 | Worst |
|---|---:|---:|---:|---:|---:|---:|
| CPU | 12.22 | 54.17 | 67.28 | 132.18 | 202.30 | 245.44 |
| Unconditional | 13.10 | 77.20 | 90.64 | 209.58 | 285.09 | 330.44 |
| Guarded | 15.88 | 85.09 | 101.75 | 168.41 | 218.60 | 246.07 |

Guarded selection was slower in five of six trials when including
the software render. The earlier visibility-only result does not
carry over to this configuration. Keeping the device route off on
software adapters is warranted for this workload. The raw controls
are in `cost-md/` and `pbr-6/` in the same local experiment folder.

For a separate native comparison, keep the same tiny offscreen
probe. Compare the CPU path against the guarded path using 96
measured frames per observation in A B B A and B A A B order.
Use warm-up for both, then make independent readbacks outside the
timed interval. Require the actual device to support indirect culling
and the actual delegated counts. Record every observation, compare
p50 and p95 in both orders and inspect the first update separately.
This comparison cannot qualify a complete scene or a discrete GPU.

### Native offscreen result, 28 December 2026

One approved synthetic comparison on the integrated Intel Iris Xe
(RPL-U), Vulkan, Mesa 26.2.5. Use the same 128×72 unlit cuboids,
56,126 mesh entities, 53,873 ranged and 45,325 marked in the
guarded arm. No window, game, sound or input device. The device
reported indirect culling support and GPU mesh building. Check
the actual delegated count in every process after warm-up and
at the end. All eight checks at either point gave the expected
0 or 45,325. CPU-visible mesh counts for a given pose and route
were identical across repetitions. Their medians were 2,970
with CPU selection and 1,552 with delegation. The latter count
excludes meshes tested by the device.

Start a fresh process for each line. Keep the driver cache between
lines. Disable pipelining, submit one update and wait for device
completion. Time 96 consecutive poses per observation after 16
warm-up updates. The first update is recorded separately. On the
first two observations return to poses 0–11 after timing and
capture each independently. The 12 distinct images matched between
paths in all 110,592 RGB pixels. Against the corresponding Lavapipe
control some channels differed by one code. No channels differed
by more. A separate local software workload was suspended during
the comparison. Other work continued on this shared host.

| Order | Route | First ms | Median to Last | Median to return from Last | Median wait | Total median | Total p95 | Worst |
|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 1 | CPU | 3,167.15 | 11.56 | 13.48 | 2.25 | 28.06 | 44.83 | 55.69 |
| 2 | Guarded | 1,091.05 | 12.97 | 17.94 | 2.95 | 35.12 | 49.65 | 61.00 |
| 3 | Guarded | 1,104.14 | 12.26 | 18.44 | 3.10 | 35.22 | 49.49 | 60.51 |
| 4 | CPU | 788.79 | 16.00 | 19.13 | 2.49 | 38.45 | 56.49 | 84.70 |
| 5 | Guarded | 1,071.50 | 11.38 | 16.24 | 2.94 | 31.43 | 44.26 | 52.51 |
| 6 | CPU | 719.23 | 15.89 | 19.82 | 2.39 | 37.42 | 52.66 | 60.03 |
| 7 | CPU | 628.45 | 10.69 | 13.64 | 2.30 | 27.99 | 47.73 | 55.87 |
| 8 | Guarded | 1,061.70 | 11.12 | 16.44 | 3.14 | 32.76 | 51.21 | 73.09 |

The first CPU observation also spent 6,015.11 ms on its second
update, with synchronous pipeline creation and an initially empty
driver cache. The other seven second updates took 1,253.77 to
2,008.48 ms. These are startup observations with different cache
states. They do not measure steady frame pacing.

| Window | CPU median | Guarded median | CPU p95 | Guarded p95 |
|---|---:|---:|---:|---:|
| A B B A | 33.03 | 35.19 | 51.75 | 49.49 |
| B A A B | 34.14 | 31.45 | 50.86 | 48.99 |
| All 384 updates per arm | 33.50 | 33.69 | 51.08 | 49.46 |

Pooled p99 was 60.03 ms on CPU and 59.33 ms guarded. The
median to `Last` fell from 13.66 to 12.08 ms. The median from
`Last` to return rose from 16.39 to 17.48 ms, and the final wait
from 2.33 to 3.04 ms. These phases overlap device execution.
They are not exact CPU and GPU costs. In the four adjacent pairs
the guarded median changed by +7.06, −3.23, −5.99 and +4.76 ms.
It also lost two of four paired p95 comparisons. A small change
in a pooled quantile is insufficient evidence of a stable gain.

Keep CPU selection as the default. The opt-in experiment should
only be considered after a full-scene timing with a representative
device and a safe cost for switching back. This serialised probe
does not measure input-to-display latency or S6. Local receipts are
in `bench/out/visibility-20261228/iris/` including the driver checks,
all warm-up and measured updates, image data and analysis.
